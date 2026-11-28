import { describe, expect, it } from "vitest";
import { seededRandom } from "../eval/ratings";
import { parseReference, wordsInRange } from "../eval/score";
import { parseFleursTsv, planFixtures, REFERENCE_SEC, referenceFile, SAMPLE_RATE } from "./plan";
import type { FleursRow } from "./plan";

const SAMPLES = { bn: "আমি ভাত খাই।", en: "The cat sat on the mat.", hi: "मैं घर जा रहा हूँ।" };

// 400 sentences of 6–14 s each, every sentence read twice (as in FLEURS)
function rows(language: keyof typeof SAMPLES, count = 400): FleursRow[] {
  return Array.from({ length: count }, (_value, index) => ({
    id: String(Math.floor(index / 2)),
    file: `${language}-${index}.wav`,
    text: `${SAMPLES[language]} ${index}`,
    samples: (6 + (index % 9)) * SAMPLE_RATE,
    gender: "MALE",
  }));
}

describe("parseFleursTsv", () => {
  it("reads the raw transcript and drops stray ZWNJ at the ends", () => {
    const line = ["1923", "1498.wav", "‌গুরুত্বপূর্ণ কৌশল।", "গুরুত্বপূর্ণ কৌশল", "গ ু", "160000", "MALE"].join("\t");
    expect(parseFleursTsv(`${line}\nbroken line\n`)).toEqual([{ id: "1923", file: "1498.wav", text: "গুরুত্বপূর্ণ কৌশল।", samples: 160000, gender: "MALE" }]);
  });

  it("keeps a ZWNJ inside a word", () => {
    const line = ["1", "a.wav", "র‌্যাব", "x", "x", "16000", "FEMALE"].join("\t");
    expect(parseFleursTsv(line)[0]?.text).toBe("র‌্যাব");
  });
});

describe("planFixtures", () => {
  const plans = {
    bn: planFixtures("bn", rows("bn"), rows("en"), seededRandom(1)),
    en: planFixtures("en", rows("en"), rows("hi"), seededRandom(2)),
    hi: planFixtures("hi", rows("hi"), rows("en"), seededRandom(3)),
  };

  it.each(["bn", "en", "hi"] as const)("makes the six fixtures for %s, each long enough for ingest", (language) => {
    const list = plans[language];
    expect(list.map((plan) => plan.name)).toEqual(["short", "monologue", "podcast", "noisy", "code-mixed", "lecture-music"]);
    for (const plan of list) {
      expect(plan.durationSec).toBeGreaterThanOrEqual(65); // SPEC-030 refuses videos under 60 s
      expect(plan.language).toBe(language);
    }
    expect(list.find((plan) => plan.name === "monologue")?.durationSec).toBeGreaterThan(180);
  });

  it("never repeats a sentence within a language, and never overlaps sentences", () => {
    for (const list of Object.values(plans)) {
      const files = list.flatMap((plan) => plan.utterances.map((item) => item.file));
      expect(new Set(files).size).toBe(files.length);
      for (const plan of list) {
        plan.utterances.forEach((item, index) => {
          const next = plan.utterances[index + 1];
          if (next) expect(next.start).toBeGreaterThan(item.start + item.sec);
        });
      }
    }
  });

  it("gives the podcast two voices and the lecture a music intro with long pauses", () => {
    const podcast = plans.hi.find((plan) => plan.name === "podcast");
    expect(new Set(podcast?.utterances.map((item) => item.voice))).toEqual(new Set(["a", "b"]));
    const lecture = plans.bn.find((plan) => plan.name === "lecture-music");
    expect(lecture?.musicIntroSec).toBe(25);
    expect(lecture?.utterances[0]?.start).toBeGreaterThan(25);
    expect(lecture?.reference.start).toBeGreaterThan(25);
    expect(plans.en.find((plan) => plan.name === "noisy")?.noise).toBe(true);
  });

  it("mixes every third sentence from the other language into code-mixed", () => {
    const mixed = plans.bn.find((plan) => plan.name === "code-mixed");
    const sources = mixed?.utterances.map((item) => item.source) ?? [];
    expect(sources.slice(0, 6)).toEqual(["native", "native", "other", "native", "native", "other"]);
    expect(mixed?.utterances[2]?.text).toMatch(/^The cat/);
  });

  it("writes a reference that covers exactly the sentences in its range", () => {
    const plan = plans.bn.find((item) => item.name === "monologue");
    if (!plan) throw new Error("no plan");
    const reference = parseReference(referenceFile(plan));
    expect(reference.end - reference.start).toBeLessThanOrEqual(REFERENCE_SEC + 1);
    // pretend each sentence came back as one word per token, spread over its time
    const words = plan.utterances.flatMap((item) => {
      const tokens = item.text.split(" ");
      return tokens.map((w, index) => ({ w, s: item.start + (index * item.sec) / tokens.length, e: item.start + ((index + 1) * item.sec) / tokens.length }));
    });
    expect(wordsInRange(words, reference)).toBe(reference.text.split("\n").join(" "));
  });
});
