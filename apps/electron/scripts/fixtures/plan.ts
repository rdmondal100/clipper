// SPEC-180 fixtures from Google FLEURS (CC-BY-4.0): which sentences go where, and the exact
// reference transcript for each video. Pure: no files, no processes.
import type { LanguageCode } from "@shared/languages";

type FleursRow = { id: string; file: string; text: string; samples: number; gender: string };
type Voice = "a" | "b"; // b is pitch-shifted when rendered: FLEURS has no speaker IDs, so a "second person" is made
type Utterance = { file: string; text: string; start: number; sec: number; voice: Voice; source: "native" | "other" };
type FixtureName = "short" | "monologue" | "podcast" | "noisy" | "code-mixed" | "lecture-music";
type FixturePlan = {
  language: LanguageCode;
  name: FixtureName;
  durationSec: number;
  utterances: Utterance[];
  musicIntroSec: number;
  noise: boolean;
  reference: { start: number; end: number; text: string };
};

const SAMPLE_RATE = 16_000; // FLEURS audio
const REFERENCE_SEC = 120; // SPEC-180: a 2-minute reference per fixture
const LEAD_IN_SEC = 0.6;

type Recipe = {
  name: FixtureName;
  targetSec: number;
  gap: [number, number]; // pause between sentences, seconds
  musicIntroSec?: number;
  noise?: boolean;
  voices?: "turns"; // two voices taking turns of 1–2 sentences
  otherEvery?: number; // every n-th sentence comes from the other language
};

const RECIPES: readonly Recipe[] = [
  { name: "short", targetSec: 80, gap: [0.4, 0.8] },
  { name: "monologue", targetSec: 215, gap: [0.4, 0.9] },
  { name: "podcast", targetSec: 215, gap: [0.15, 0.5], voices: "turns" },
  { name: "noisy", targetSec: 215, gap: [0.4, 0.9], noise: true },
  { name: "code-mixed", targetSec: 215, gap: [0.3, 0.8], otherEvery: 3 },
  { name: "lecture-music", targetSec: 225, gap: [1.5, 3.2], musicIntroSec: 25 },
];

// stray ZWJ/ZWNJ at the very start or end of a FLEURS line draw nothing and would count as errors
function cleanText(text: string) {
  return text.normalize("NFC").replace(/^[‌‍\s]+|[‌‍\s]+$/gu, "");
}

// test.tsv: id, file, raw transcription, normalized transcription, characters, samples, gender
function parseFleursTsv(content: string): FleursRow[] {
  return content.split(/\r?\n/u).flatMap((line) => {
    const cells = line.split("\t");
    if (cells.length < 7) return [];
    const [id = "", file = "", raw = "", , , samples = "", gender = ""] = cells;
    const text = cleanText(raw);
    const count = Number(samples);
    if (!/\.wav$/iu.test(file) || text === "" || !(count > 0)) return [];
    return [{ id, file, text, samples: count, gender }];
  });
}

function shuffle<T>(items: readonly T[], random: () => number) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

// each sentence ID is used once per language, so no fixture repeats a sentence another one has
function createPool(rows: readonly FleursRow[], random: () => number) {
  const queue = shuffle(rows, random);
  const used = new Set<string>();
  return {
    take(maxSec: number) {
      const index = queue.findIndex((row) => !used.has(row.id) && row.samples / SAMPLE_RATE <= maxSec);
      if (index < 0) return undefined;
      const [row] = queue.splice(index, 1);
      if (row) used.add(row.id);
      return row;
    },
  };
}

const between = (range: [number, number], random: () => number) => range[0] + (range[1] - range[0]) * random();
const round2 = (value: number) => Math.round(value * 100) / 100;

// whole sentences only, from the first sentence on, up to REFERENCE_SEC; the range ends inside the
// following pause so wordsInRange (midpoints) takes exactly these words
function referenceFor(utterances: readonly Utterance[]) {
  const first = utterances[0];
  if (!first) return { start: 0, end: REFERENCE_SEC, text: "" };
  const start = first.start;
  const inside = utterances.filter((item) => item.start + item.sec <= start + REFERENCE_SEC);
  const last = inside[inside.length - 1] ?? first;
  const next = utterances[utterances.indexOf(last) + 1];
  const end = next ? (last.start + last.sec + next.start) / 2 : last.start + last.sec + 0.1;
  return { start: round2(Math.max(0, start - 0.05)), end: round2(end), text: inside.map((item) => item.text).join("\n") };
}

function planOne(language: LanguageCode, recipe: Recipe, native: ReturnType<typeof createPool>, other: ReturnType<typeof createPool>, random: () => number): FixturePlan {
  const musicIntroSec = recipe.musicIntroSec ?? 0;
  const utterances: Utterance[] = [];
  let time = musicIntroSec + LEAD_IN_SEC;
  let voice: Voice = "a";
  let turnLeft = 1;
  for (;;) {
    const fromOther = recipe.otherEvery !== undefined && (utterances.length + 1) % recipe.otherEvery === 0;
    const row = (fromOther ? other : native).take(recipe.targetSec - time);
    if (!row) break;
    const sec = row.samples / SAMPLE_RATE;
    utterances.push({ file: row.file, text: row.text, start: round2(time), sec, voice, source: fromOther ? "other" : "native" });
    time = round2(time + sec + between(recipe.gap, random));
    if (recipe.voices === "turns" && --turnLeft === 0) {
      voice = voice === "a" ? "b" : "a";
      turnLeft = random() < 0.5 ? 1 : 2;
    }
  }
  const last = utterances[utterances.length - 1];
  const durationSec = round2((last ? last.start + last.sec : time) + LEAD_IN_SEC);
  return { language, name: recipe.name, durationSec, utterances, musicIntroSec, noise: recipe.noise ?? false, reference: referenceFor(utterances) };
}

// all six fixtures for one language; `other` is the language mixed into code-mixed
function planFixtures(language: LanguageCode, nativeRows: readonly FleursRow[], otherRows: readonly FleursRow[], random: () => number) {
  const native = createPool(nativeRows, random);
  const other = createPool(otherRows, random);
  return RECIPES.map((recipe) => planOne(language, recipe, native, other, random));
}

function referenceFile(plan: FixturePlan) {
  return `# range ${plan.reference.start}-${plan.reference.end}\n${plan.reference.text}\n`;
}

export { parseFleursTsv, planFixtures, RECIPES, REFERENCE_SEC, referenceFile, SAMPLE_RATE };
export type { FixtureName, FixturePlan, FleursRow, Utterance, Voice };
