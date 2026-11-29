import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EVAL_FIXTURES, findFixtures, parseLanguages, parseMatrix, resultsSuffix } from "./matrix";

describe("parseMatrix", () => {
  it("labels entries and keeps the CLI options", () => {
    const matrix = parseMatrix({
      transcribers: [{ args: ["--whisper-model", "small"] }, { args: ["--whisper-model", "small"], prompt: false }],
      llms: [{ args: ["--llm", "ollama:qwen3:8b"], label: "qwen3 8b" }],
      clipArgs: ["--clips", "5"],
    });
    expect(matrix.transcribers.map((entry) => entry.label)).toEqual(["--whisper-model small", "--whisper-model small (no prompt)"]);
    expect(matrix.transcribers.map((entry) => entry.slug)).toEqual(["t1-whisper-model-small", "t2-whisper-model-small-no-prompt"]);
    expect(matrix.llms[0]).toMatchObject({ label: "qwen3 8b", slug: "l1-qwen3-8b", prompt: true });
    expect(matrix.clipArgs).toEqual(["--clips", "5"]);
    expect(matrix.clipTranscriber).toBeUndefined();
  });

  it("rejects options the CLI parser rejects", () => {
    expect(() => parseMatrix({ transcribers: [{ args: ["--whisper-model", "huge"] }] })).toThrow(/transcribers\[0\].*huge/);
    expect(() => parseMatrix({ llms: [{ args: ["--llm", "nope:model"] }] })).toThrow(/llms\[0\]/);
  });

  it("rejects options the eval sets itself", () => {
    expect(() => parseMatrix({ transcribers: [{ args: ["--to", "render"] }] })).toThrow(/--to/);
    expect(() => parseMatrix({ clipArgs: ["--lang", "bn"] })).toThrow(/--lang/);
  });

  it("keeps transcriber and LLM options apart", () => {
    expect(() => parseMatrix({ transcribers: [{ args: ["--llm", "ollama:x"] }] })).toThrow(/transcribers\[0\].*--llm/);
    expect(() => parseMatrix({ llms: [{ args: ["--whisper-model", "small"] }] })).toThrow(/llms\[0\].*--llm/);
  });

  it("accepts the committed fixtures/eval/matrix.json", async () => {
    const json: unknown = JSON.parse(await readFile(join(import.meta.dirname, "..", "..", "fixtures", "eval", "matrix.json"), "utf8"));
    const matrix = parseMatrix(json);
    expect(matrix.transcribers.length).toBeGreaterThan(0);
    expect(matrix.llms.length).toBeGreaterThan(0);
  });

  it("rejects an unknown shape", () => {
    expect(() => parseMatrix({ transcribers: "small" })).toThrow();
  });
});

describe("findFixtures", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "clipper-eval-"));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("finds the videos and references per language and lists what is missing", async () => {
    await mkdir(join(dir, "bn"));
    await mkdir(join(dir, "hi"));
    await writeFile(join(dir, "bn", "monologue.mp4"), "");
    await writeFile(join(dir, "bn", "monologue.reference.txt"), "আমি");
    await writeFile(join(dir, "hi", "podcast.mp4"), "");

    const { found, missing } = await findFixtures(dir);
    expect(found).toEqual([
      { language: "bn", name: "monologue", video: join(dir, "bn", "monologue.mp4"), reference: join(dir, "bn", "monologue.reference.txt") },
      { language: "hi", name: "podcast", video: join(dir, "hi", "podcast.mp4") },
    ]);
    expect(missing).toHaveLength(3 * EVAL_FIXTURES.length - 2);
    expect(missing).toContain("en/monologue.mp4");
  });

  it("looks only in the chosen languages", async () => {
    await mkdir(join(dir, "bn"));
    await mkdir(join(dir, "en"));
    await writeFile(join(dir, "bn", "monologue.mp4"), "");
    await writeFile(join(dir, "en", "monologue.mp4"), "");

    const { found, missing } = await findFixtures(dir, ["en"]);
    expect(found.map((fixture) => `${fixture.language}/${fixture.name}`)).toEqual(["en/monologue"]);
    expect(missing).toHaveLength(EVAL_FIXTURES.length - 1);
    expect(missing.every((name) => name.startsWith("en/"))).toBe(true);
  });
});

describe("parseLanguages", () => {
  it("defaults to all three languages", () => {
    expect(parseLanguages(undefined)).toEqual(["bn", "en", "hi"]);
  });

  it("takes one or a comma list in registry order, without repeats", () => {
    expect(parseLanguages("en")).toEqual(["en"]);
    expect(parseLanguages("hi, en,hi")).toEqual(["en", "hi"]);
  });

  it("rejects an unknown code", () => {
    expect(() => parseLanguages("en,fr")).toThrow(/fr/);
    expect(() => parseLanguages("")).toThrow();
  });
});

describe("resultsSuffix", () => {
  it("is empty for all languages and names a subset otherwise", () => {
    expect(resultsSuffix(["bn", "en", "hi"])).toBe("");
    expect(resultsSuffix(["en"])).toBe("-en");
    expect(resultsSuffix(["en", "hi"])).toBe("-en-hi");
  });
});
