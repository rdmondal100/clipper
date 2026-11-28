import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, DEFAULT_TRANSCRIBE_MODEL, DEFAULT_TRANSCRIBE_URL, parseClipArgs } from "./args";
import type { ClipArgs } from "./args";

function ok(argv: string[]): ClipArgs {
  const parsed = parseClipArgs(argv);
  if (parsed.kind !== "run") throw new Error(`expected run, got ${JSON.stringify(parsed)}`);
  return parsed.args;
}

function error(argv: string[]) {
  const parsed = parseClipArgs(argv);
  if (parsed.kind !== "error") throw new Error(`expected error, got ${JSON.stringify(parsed)}`);
  return parsed.message;
}

describe("parseClipArgs", () => {
  it("creates a new project with the default settings", () => {
    expect(ok(["talk.mp4", "--lang", "en"])).toEqual({
      target: { kind: "new", video: "talk.mp4", language: "en", settings: DEFAULT_SETTINGS },
      projectsDir: undefined,
      to: undefined,
      force: [],
      transcriber: "whisper-local",
      whisperModel: undefined,
      transcribeUrl: DEFAULT_TRANSCRIBE_URL,
      transcribeModel: DEFAULT_TRANSCRIBE_MODEL,
      llm: undefined,
      replayLlm: undefined,
      json: false,
    });
  });

  it.each(["bn", "en", "hi"] as const)("accepts --lang %s and a video name in any script", (lang) => {
    const video = { bn: "আলোচনা.mp4", en: "talk.mp4", hi: "चर्चा.mp4" }[lang];
    expect(ok([video, "--lang", lang]).target).toMatchObject({ kind: "new", video, language: lang });
  });

  it("needs --lang for a new project and lists the three languages", () => {
    expect(error(["talk.mp4"])).toMatch(/--lang is required: one of bn, en, hi/);
  });

  it("rejects an unknown language and lists the three languages", () => {
    expect(error(["talk.mp4", "--lang", "fr"])).toMatch(/Unknown language "fr"\. Use one of bn, en, hi/);
  });

  it("reuses a project without --lang, and keeps --lang to check it", () => {
    expect(ok(["--project", "20261125-101500-abc123"]).target).toEqual({
      kind: "existing",
      projectId: "20261125-101500-abc123",
      language: undefined,
    });
    expect(ok(["--project", "20261125-101500-abc123", "--lang", "bn"]).target).toMatchObject({ language: "bn" });
  });

  it("needs exactly one of a video or --project", () => {
    expect(error(["--lang", "en"])).toMatch(/Give a video file or --project/);
    expect(error(["talk.mp4", "--project", "x", "--lang", "en"])).toMatch(/not both/);
    expect(error(["my", "talk.mp4", "--lang", "en"])).toMatch(/Give one video, got 2/);
  });

  it("refuses settings flags on an existing project (they are fixed at creation)", () => {
    expect(error(["--project", "x", "--clips", "5", "--max", "40"])).toMatch(/--clips, --max only apply when creating a project/);
  });

  it("reads the project settings", () => {
    const args = ok(["talk.mp4", "--lang", "hi", "--clips", "5", "--min", "15.5", "--max", "45", "--preset", "tiktok, youtube-shorts,tiktok"]);
    expect(args.target).toMatchObject({
      settings: { clipCount: 5, minSec: 15.5, maxSec: 45, presets: ["tiktok", "youtube-shorts"] },
    });
  });

  it("reads --caption-style for a new project only (SPEC-090 R9)", () => {
    expect(ok(["talk.mp4", "--lang", "bn", "--caption-style", "boxed"]).target).toMatchObject({ settings: { captionStyle: "boxed" } });
    expect(ok(["talk.mp4", "--lang", "bn"]).target).not.toHaveProperty("settings.captionStyle");
    expect(error(["talk.mp4", "--lang", "bn", "--caption-style", "Bold Pop!"])).toMatch(/--caption-style takes a style id/);
    expect(error(["--project", "x", "--caption-style", "clean"])).toMatch(/--caption-style only apply when creating a project/);
  });

  it.each([["0"], ["31"], ["2.5"], ["five"]])("rejects --clips %s", (value) => {
    expect(error(["talk.mp4", "--lang", "en", "--clips", value])).toMatch(/--clips must be a whole number from 1 to 30/);
  });

  it("rejects bad durations", () => {
    expect(error(["talk.mp4", "--lang", "en", "--min", "0"])).toMatch(/--min must be a number of seconds above 0/);
    expect(error(["talk.mp4", "--lang", "en", "--max", "-5"])).toMatch(/--max/);
    expect(error(["talk.mp4", "--lang", "en", "--min", "60", "--max", "30"])).toMatch(/--min \(60\) must be shorter than --max \(30\)/);
    expect(error(["talk.mp4", "--lang", "en", "--min", "70"])).toMatch(/--min \(70\) must be shorter than --max \(60\)/);
  });

  it("rejects an unknown preset and lists the valid ones", () => {
    expect(error(["talk.mp4", "--lang", "en", "--preset", "snapchat"])).toMatch(/Unknown --preset value "snapchat"\. Use: youtube-shorts, facebook-reels/);
    expect(error(["talk.mp4", "--lang", "en", "--preset", ","])).toMatch(/--preset needs at least one value/);
  });

  it("reads --to and --force as stage names", () => {
    const args = ok(["talk.mp4", "--lang", "en", "--to", "transcribe", "--force", "ingest,transcribe"]);
    expect(args.to).toBe("transcribe");
    expect(args.force).toEqual(["ingest", "transcribe"]);
    expect(error(["talk.mp4", "--lang", "en", "--to", "upload"])).toMatch(/Unknown --to value "upload"\. Use one of: ingest, transcribe/);
    expect(error(["talk.mp4", "--lang", "en", "--to", "ingest,render"])).toMatch(/Unknown --to value/);
    expect(error(["talk.mp4", "--lang", "en", "--force", "ingest,upload"])).toMatch(/Unknown --force value "upload"/);
  });

  it("checks --transcriber", () => {
    expect(ok(["talk.mp4", "--lang", "en", "--transcriber", "openai-compatible-transcription"]).transcriber).toBe("openai-compatible-transcription");
    expect(error(["talk.mp4", "--lang", "en", "--transcriber", "whisper"])).toMatch(/Unknown --transcriber value "whisper"/);
  });

  it("reads --whisper-model from the five models Clipper offers", () => {
    expect(ok(["talk.mp4", "--lang", "bn", "--whisper-model", "large-v3"]).whisperModel).toBe("large-v3");
    expect(error(["talk.mp4", "--lang", "bn", "--whisper-model", "tiny"])).toBe('Unknown --whisper-model value "tiny". Use one of: base, small, medium, large-v3-turbo, large-v3.');
  });

  it("reads the cloud transcription URL and model, defaulting to Groq's whisper-large-v3", () => {
    const cloud = ["talk.mp4", "--lang", "hi", "--transcriber", "openai-compatible-transcription"];
    expect(ok(cloud)).toMatchObject({ transcribeUrl: "https://api.groq.com/openai/v1", transcribeModel: "whisper-large-v3" });
    expect(ok([...cloud, "--transcribe-url", "https://api.openai.com/v1", "--transcribe-model", "whisper-1"])).toMatchObject({
      transcribeUrl: "https://api.openai.com/v1",
      transcribeModel: "whisper-1",
    });
    expect(error([...cloud, "--transcribe-url", "api.openai.com"])).toMatch(/--transcribe-url must be a full URL/);
    expect(error([...cloud, "--transcribe-url", "ftp://x"])).toContain("must start with https:// or http://");
  });

  it("refuses the other transcriber's options", () => {
    expect(error(["talk.mp4", "--lang", "en", "--transcribe-model", "whisper-1"])).toBe("--transcribe-model only applies to --transcriber openai-compatible-transcription.");
    expect(error(["talk.mp4", "--lang", "en", "--transcriber", "openai-compatible-transcription", "--whisper-model", "small"])).toBe(
      "--whisper-model only applies to --transcriber whisper-local.",
    );
  });

  it("keeps --replay-llm as typed (R7)", () => {
    expect(ok(["talk.mp4", "--lang", "bn", "--replay-llm", "recorded/llm"]).replayLlm).toBe("recorded/llm");
  });

  it("reads --llm as kind:model, keeping colons in the model name (SPEC-110)", () => {
    expect(ok(["talk.mp4", "--lang", "bn", "--llm", "ollama:qwen3:8b"]).llm).toEqual({ kind: "ollama", model: "qwen3:8b", baseUrl: "http://localhost:11434", contextTokens: 8192 });
    expect(ok(["talk.mp4", "--lang", "en", "--llm", "anthropic:claude-sonnet-4-5"]).llm).toEqual({ kind: "anthropic", model: "claude-sonnet-4-5", contextTokens: 128000 });
    expect(ok(["talk.mp4", "--lang", "hi", "--llm", "google:gemini-2.5-flash", "--context", "1000000"]).llm).toMatchObject({ contextTokens: 1000000 });
  });

  it("reads --llm-url for ollama and openai-compatible only, and needs it for openai-compatible", () => {
    expect(ok(["talk.mp4", "--lang", "en", "--llm", "openai-compatible:local-model", "--llm-url", "http://localhost:1234/v1"]).llm).toEqual({
      kind: "openai-compatible",
      model: "local-model",
      baseUrl: "http://localhost:1234/v1",
      contextTokens: 8192,
    });
    expect(ok(["talk.mp4", "--lang", "en", "--llm", "ollama:m", "--llm-url", "http://192.168.1.5:11434"]).llm).toMatchObject({ baseUrl: "http://192.168.1.5:11434" });
    expect(error(["talk.mp4", "--lang", "en", "--llm", "openai-compatible:m"])).toMatch(/--llm-url is required/);
    expect(error(["talk.mp4", "--lang", "en", "--llm", "openai:gpt-4.1", "--llm-url", "http://x"])).toMatch(/--llm-url only applies to ollama and openai-compatible/);
    expect(error(["talk.mp4", "--lang", "en", "--llm", "ollama:m", "--llm-url", "localhost:11434"])).toMatch(/--llm-url must start with https:\/\/ or http:\/\//);
    expect(error(["talk.mp4", "--lang", "en", "--llm", "ollama:m", "--llm-url", "not a url"])).toMatch(/--llm-url must be a full URL/);
  });

  it("rejects a bad --llm, --context, or either option without --llm", () => {
    expect(error(["talk.mp4", "--lang", "en", "--llm", "mistral:large"])).toBe(
      'Unknown --llm kind "mistral". Use one of: ollama, openai-compatible, anthropic, openai, google (as kind:model).',
    );
    expect(error(["talk.mp4", "--lang", "en", "--llm", "ollama"])).toMatch(/kind:model/);
    expect(error(["talk.mp4", "--lang", "en", "--llm", "ollama:"])).toMatch(/kind:model/);
    expect(error(["talk.mp4", "--lang", "en", "--llm", "ollama:m", "--context", "8k"])).toMatch(/--context must be a whole number/);
    expect(error(["talk.mp4", "--lang", "en", "--context", "8192"])).toBe("--context only applies with --llm.");
    expect(error(["talk.mp4", "--lang", "en", "--llm-url", "http://localhost:11434"])).toBe("--llm-url only applies with --llm.");
  });

  it("rejects unknown options and missing values", () => {
    expect(error(["talk.mp4", "--lang", "en", "--fast"])).toMatch(/--fast/);
    expect(error(["talk.mp4", "--lang"])).toMatch(/--lang/);
  });

  it("returns help for --help and -h, before checking anything else", () => {
    expect(parseClipArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseClipArgs(["-h", "--lang", "fr"])).toEqual({ kind: "help" });
  });

  it("reads --json and --projects-dir", () => {
    const args = ok(["talk.mp4", "--lang", "en", "--json", "--projects-dir", "D:/clips"]);
    expect(args.json).toBe(true);
    expect(args.projectsDir).toBe("D:/clips");
  });
});
