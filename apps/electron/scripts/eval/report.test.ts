import { describe, expect, it } from "vitest";
import { clipTable, transcriptTable } from "./report";
import type { TranscriptResult } from "./report";

describe("transcriptTable", () => {
  it("pools errors and time per language and transcriber, and notes clean audio and failures", () => {
    const results: TranscriptResult[] = [
      { language: "bn", fixture: "monologue", transcriber: "small", metric: "cer", errors: 10, total: 100, durationSec: 200, transcribeSec: 50 },
      { language: "bn", fixture: "noisy", transcriber: "small", metric: "cer", errors: 30, total: 100, durationSec: 200, transcribeSec: 70 },
      { language: "bn", fixture: "podcast", transcriber: "small", metric: "cer", durationSec: 100, transcribeSec: 30 }, // no reference
      { language: "en", fixture: "monologue", transcriber: "small", metric: "wer", errors: 5, total: 100, durationSec: 100, transcribeSec: 10 },
      { language: "hi", fixture: "monologue", transcriber: "small", metric: "cer", error: "whisper-cli exited with code 3" },
    ];
    const table = transcriptTable(results).split("\n");
    expect(table[0]).toBe("| Language | Transcriber | WER/CER | RTF | Notes |");
    expect(table[2]).toBe("| bn | small | 20.0% CER | 0.30 | clean 10.0%; 3 fixtures; no reference: podcast |");
    expect(table[3]).toBe("| en | small | 5.0% WER | 0.10 | clean 5.0%; 1 fixture |");
    expect(table[4]).toBe("| hi | small | – | – | failed: monologue (whisper-cli exited with code 3) |");
  });

  it("escapes pipes in labels", () => {
    const table = transcriptTable([{ language: "en", fixture: "noisy", transcriber: "a|b", metric: "wer", errors: 1, total: 10, durationSec: 10, transcribeSec: 1 }]);
    expect(table).toContain("a\\|b");
  });
});

describe("clipTable", () => {
  it("adds the language check and failed runs to the scores", () => {
    const table = clipTable(
      [
        { language: "bn", llm: "qwen", clips: 10, ratings: 20, wouldPostPct: 35, titleAvg: 3.4 },
        { language: "hi", llm: "qwen", clips: 0, ratings: 0 },
      ],
      {
        schemaVersion: 1,
        llms: [{ label: "qwen", slug: "l1-qwen", languageCheck: { bn: "pass", en: "pass", hi: "fail" } }],
        runs: [
          { language: "bn", fixture: "monologue", llm: "qwen", clips: 10 },
          { language: "hi", fixture: "podcast", llm: "qwen", clips: 0, error: "highlights: invalid output" },
        ],
      },
    ).split("\n");
    expect(table[0]).toBe("| Language | LLM | Would post % | Title 1–5 | Lang check | Notes |");
    expect(table[2]).toBe("| bn | qwen | 35% | 3.4 | pass | 20 ratings of 10 clips |");
    expect(table[3]).toBe("| hi | qwen | – | – | fail | 0 ratings of 0 clips; failed: podcast (highlights: invalid output) |");
  });
});
