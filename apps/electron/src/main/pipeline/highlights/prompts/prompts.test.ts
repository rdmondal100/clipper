import { LANGUAGE_CODES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import type { Segment } from "@shared/schemas";
import { describe, expect, it } from "vitest";
import { PROMPT_VERSION, renderMapPrompt, renderRankPrompt } from ".";

const FIXTURE: Record<LanguageCode, string[]> = {
  bn: ["আজ আমরা একটা গল্প বলব।", "গল্পটা আমার দাদির।", "তিনি রোজ ভোরে উঠতেন।"],
  en: ["Today I'll tell you a story.", "It's about my grandmother.", "She got up at dawn every day."],
  hi: ["आज मैं एक कहानी सुनाऊँगा।", "यह मेरी दादी की है।", "वे रोज़ सुबह जल्दी उठती थीं।"],
};

function segments(lang: LanguageCode): Segment[] {
  return FIXTURE[lang].map((text, i) => ({ id: 142 + i, start: i * 6, end: i * 6 + 5.5, text, firstWord: i, lastWord: i }));
}

describe("map prompt", () => {
  // R5: catches accidental prompt edits; a deliberate edit is a new map.vN file and a reviewed snapshot update
  it.each(LANGUAGE_CODES)("matches the stored %s snapshot", async (lang) => {
    const { system, prompt } = renderMapPrompt({ lang, minSec: 20, maxSec: 60, segments: segments(lang) });
    await expect(`${PROMPT_VERSION}\n\n=== system ===\n${system}\n\n=== prompt ===\n${prompt}\n`).toMatchFileSnapshot(`__snapshots__/map.${lang}.txt`);
  });

  it("names the language and keeps instructions in English", () => {
    expect(renderMapPrompt({ lang: "bn", minSec: 20, maxSec: 60, segments: [] }).system).toContain("in Bangla (Bengali script), the language of the video");
    expect(renderMapPrompt({ lang: "hi", minSec: 20, maxSec: 60, segments: [] }).system).toContain("in Hindi (Devanagari script)");
  });

  it("adds the content type, the retry errors and the script reminder only when asked", () => {
    const plain = renderMapPrompt({ lang: "en", minSec: 20, maxSec: 60, segments: segments("en") });
    expect(plain.system).not.toContain("The video is");
    expect(plain.prompt).not.toContain("previous answer");

    const retry = renderMapPrompt({ lang: "bn", minSec: 20, maxSec: 60, contentType: "religious-talk", segments: segments("bn"), errors: ["bad id"], scriptReminder: true });
    expect(retry.system).toContain("The video is a religious talk.");
    expect(retry.prompt).toContain("- bad id");
    expect(retry.prompt).toContain("Reminder: write every \"title\" and \"hook\" in Bangla (Bengali script)");
  });

  // SPEC-085 R13
  it.each(LANGUAGE_CODES)("names a gaming live stream and asks for reactions (%s)", (lang) => {
    const { system } = renderMapPrompt({ lang, minSec: 20, maxSec: 60, contentType: "gaming", segments: segments(lang) });
    expect(system).toContain("The video is a gaming live stream.\nFavour big reactions, wins, fails and funny moments.\n");
    expect(renderMapPrompt({ lang, minSec: 20, maxSec: 60, contentType: "podcast", segments: [] }).system).not.toContain("Favour");
  });
});

describe("rank prompt", () => {
  it("lists one compact line per candidate", () => {
    const { system, prompt } = renderRankPrompt(10, [{ index: 0, title: "শিরোনাম", hook: "হুক", total: 81.4, firstText: "আজ আমরা" }]);
    expect(system).toContain("Pick the best 10 clips");
    expect(prompt).toContain("0 | শিরোনাম | হুক | 81 | আজ আমরা");
  });
});
