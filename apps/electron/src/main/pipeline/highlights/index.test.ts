import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { LanguageCode } from "@shared/languages";
import { CandidatesSchema, MapResponseSchema, SegmentSchema } from "@shared/schemas";
import type { LlmCandidate, Segment } from "@shared/schemas";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { AiErrorKind, StructuredAI } from "../../ai/types";
import { silentLogger } from "../log";
import { createProject, readJsonFile, writeJsonAtomic } from "../project";
import type { ProjectPaths } from "../project";
import { createRunner } from "../runner";
import { createHighlightsStage, MESSAGES } from ".";
import { FILLER_REASON } from "./fill";
import { PROMPT_VERSION, renderMapPrompt } from "./prompts";
import { validateCandidates } from "./validate";
import { estimateTokens, segmentLine } from "./windows";

const RECORDED = resolve(import.meta.dirname, "../../../../fixtures/recorded/llm");
const SCORES = { hook: 7, standalone: 7, payoff: 7, emotion: 7, clarity: 7 };

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "clipper-highlights-"));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type Request = Parameters<StructuredAI["generate"]>[0];
type Reply = { value: unknown; inputTokens?: number; outputTokens?: number } | { error: AiErrorKind; message?: string };

// a fake StructuredAI: each call is answered by `answer`, then parsed with the request's schema like the real one
function fakeAi(answer: (request: Request, call: number) => Reply, contextTokens = 32_000) {
  const requests: Request[] = [];
  const ai: StructuredAI = {
    id: "fake:test",
    model: "fake-7b",
    contextTokens,
    generate: async <T,>(request: Request & { schema: z.ZodType<T> }) => {
      requests.push(request);
      const reply = answer(request, requests.length);
      if ("error" in reply) return { ok: false as const, kind: reply.error, message: reply.message ?? `fake ${reply.error}` };
      const parsed = request.schema.safeParse(reply.value);
      if (!parsed.success) return { ok: false as const, kind: "invalid-output" as const, message: "fake-7b answered in the wrong format" };
      return { ok: true as const, value: parsed.data, usage: { inputTokens: reply.inputTokens ?? 100, outputTokens: reply.outputTokens ?? 10 } };
    },
  };
  return { ai, requests };
}

// 10 s segments with plain English text
function segmentsOf(count: number, text = (id: number) => `Sentence number ${id} is here, and it runs on for a while so that every line costs real tokens.`): Segment[] {
  return Array.from({ length: count }, (_, id) => ({ id, start: id * 10, end: id * 10 + 10, text: text(id), firstWord: id, lastWord: id }));
}

async function projectWith(language: LanguageCode, segments: Segment[], settings: { clipCount?: number; minSec?: number; maxSec?: number; manualClips?: { start: number; end: number; title?: string }[] } = {}) {
  const sourcePath = join(root, `source-${language}.mp4`);
  await writeFile(sourcePath, "not really a video");
  const { paths } = await createProject({
    root: join(root, "projects"),
    sourcePath,
    language,
    settings: { clipCount: settings.clipCount ?? 10, minSec: settings.minSec ?? 20, maxSec: settings.maxSec ?? 60, presets: ["youtube-shorts"], ...(settings.manualClips ? { manualClips: settings.manualClips } : {}) },
  });
  await writeJsonAtomic(paths.segments, { schemaVersion: 1, segments });
  const seconds = segments.at(-1)?.end ?? 0;
  await writeJsonAtomic(paths.loudness, { schemaVersion: 1, windowSec: 0.5, dbfs: Array<number>(Math.ceil(seconds * 2)).fill(-20) });
  return paths;
}

async function highlights(paths: ProjectPaths, ai: StructuredAI | undefined) {
  const runner = createRunner({ stages: [createHighlightsStage({ ai })], log: silentLogger });
  const result = await runner.run(paths.dir, { signal: new AbortController().signal });
  const file = await readJsonFile(paths.candidates, CandidatesSchema, silentLogger);
  // SPEC-200 fillers are tested on their own below; these tests look at what the LLM picked
  const filled = file?.warnings.find((warning) => warning.includes("lower-scoring"));
  const candidates = file && {
    ...file,
    candidates: file.candidates.filter((candidate) => candidate.reason !== FILLER_REASON),
    warnings: file.warnings.filter((warning) => warning !== filled),
  };
  return { result, candidates, file };
}

function idsIn(prompt: string) {
  return [...prompt.matchAll(/^\[(\d+)\]/gm)].map((match) => Number(match[1]));
}

function pick(start: number, end: number, overrides: Partial<LlmCandidate> = {}): LlmCandidate {
  return { startSegmentId: start, endSegmentId: end, title: `Clip ${start}`, hook: `Hook ${start}`, reason: "Works.", scores: SCORES, ...overrides };
}

const isRank = (request: Request) => request.system.includes("choose which short clips");

// a context size whose window budget holds about `perWindow` of the 10 s English segments below (over the 300-token floor)
function contextFor(perWindow: number) {
  const empty = renderMapPrompt({ lang: "en", minSec: 20, maxSec: 60, segments: [] });
  const line = estimateTokens(segmentLine(segmentsOf(50)[49] as Segment), "en") + 1;
  return 2 * (estimateTokens(empty.system + empty.prompt, "en") + line * perWindow);
}

describe("highlights stage", () => {
  it("writes candidates.json with times from segment IDs", async () => {
    const paths = await projectWith("en", segmentsOf(20));
    const { ai, requests } = fakeAi(() => ({ value: { candidates: [pick(2, 4, { scores: { ...SCORES, hook: 9 } }), pick(10, 13)] } }));
    const { result, candidates } = await highlights(paths, ai);

    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.temperature).toBe(0.2);
    expect(candidates).toMatchObject({ schemaVersion: 1, promptVersion: PROMPT_VERSION, provider: "fake:test", model: "fake-7b", warnings: [] });
    expect(candidates?.candidates.map((c) => [c.id, c.start, c.end, c.windowIndex])).toEqual([
      ["c01", 20, 50, 0],
      ["c02", 100, 140, 0],
    ]);
    expect(candidates?.candidates[0]?.total).toBeCloseTo(76);
  });

  it("retries once with the errors when every candidate is invalid, then keeps the valid answer", async () => {
    const paths = await projectWith("en", segmentsOf(20));
    const { ai, requests } = fakeAi((_, call) => ({ value: { candidates: call === 1 ? [pick(2, 99)] : [pick(2, 4)] } }));
    const { result, candidates } = await highlights(paths, ai);

    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.prompt).toContain("Your previous answer had these problems:\n- Clip 1 (2-99): segment 99 is not in this transcript part");
    expect(candidates?.candidates.map((c) => [c.startSegmentId, c.endSegmentId])).toEqual([[2, 4]]);
    expect(candidates?.warnings).toEqual([]);
  });

  it("gives up on a window after one retry, with a warning, and the job continues", async () => {
    const paths = await projectWith("en", segmentsOf(20));
    const { ai, requests } = fakeAi(() => ({ value: { candidates: [pick(0, 0)] } })); // always too short
    const { result, candidates } = await highlights(paths, ai);

    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(2);
    expect(candidates?.warnings).toEqual([MESSAGES.windowInvalid(1)]);
    expect(candidates?.candidates).toEqual([]);
  });

  it("retries a wrong-format answer once", async () => {
    const paths = await projectWith("en", segmentsOf(20));
    const { ai, requests } = fakeAi((_, call) => ({ value: call === 1 ? { clips: [] } : { candidates: [pick(2, 4)] } }));
    const { candidates } = await highlights(paths, ai);
    expect(requests).toHaveLength(2);
    expect(requests[1]?.prompt).toContain("answered in the wrong format");
    expect(candidates?.candidates).toHaveLength(1);
  });

  it("succeeds with a warning when no clips are found", async () => {
    const paths = await projectWith("hi", segmentsOf(20));
    const { ai, requests } = fakeAi(() => ({ value: { candidates: [] } }));
    const { result, candidates } = await highlights(paths, ai);
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(1); // an empty answer is valid, no retry
    expect(candidates?.warnings).toEqual([]);
  });

  // SPEC-200 R2, R3: the asked-for count is always delivered, fillers titled in the video's script
  it.each([
    ["en", (id: number) => `Sentence number ${id} is here.`],
    ["bn", (id: number) => `এটা বাক্য নম্বর ${id}।`],
    ["hi", (id: number) => `यह वाक्य संख्या ${id} है।`],
  ] as const)("tops up to clipCount with low-score fillers (%s)", async (language, text) => {
    const paths = await projectWith(language, segmentsOf(40, text), { clipCount: 5 });
    const { ai } = fakeAi(() => ({ value: { candidates: [pick(2, 4, { title: text(2), hook: text(2) })] } }));
    const { file } = await highlights(paths, ai);
    expect(file?.candidates).toHaveLength(5);
    expect(file?.candidates[0]?.startSegmentId).toBe(2);
    const fillers = file?.candidates.slice(1) ?? [];
    expect(fillers.every((c) => c.reason === FILLER_REASON && c.total < 20 && c.end - c.start >= 20 && c.end - c.start <= 60)).toBe(true);
    expect(fillers.every((c) => c.end <= 20 || c.start >= 50)).toBe(true); // never overlaps the LLM clip
    const first = fillers[0]?.startSegmentId ?? -1;
    expect(fillers[0]?.title.startsWith(text(first).normalize("NFC"))).toBe(true);
    expect(file?.warnings).toContain(MESSAGES.filled(4));
  });

  // SPEC-200 R4, R6: user timestamps come first; overlapping LLM picks lose
  it("puts manual timestamps first and drops LLM picks that overlap them", async () => {
    const paths = await projectWith("en", segmentsOf(40), { clipCount: 3, manualClips: [{ start: 105, end: 135, title: "Mine" }, { start: 900, end: 950 }] });
    const { ai } = fakeAi(() => ({ value: { candidates: [pick(11, 13), pick(30, 32)] } }));
    const { file } = await highlights(paths, ai);
    expect(file?.candidates.map((c) => [c.startSegmentId, c.endSegmentId, c.total])).toEqual([[10, 13, 100], [30, 32, 70], expect.anything()]);
    expect(file?.candidates[0]?.title).toBe("Mine");
    expect(file?.warnings).toContain(MESSAGES.manualSkipped(1));
  });

  // SPEC-200 R4: a segment straddling two back-to-back ranges goes to the first; the second keeps the rest
  it("keeps back-to-back manual timestamps as separate clips", async () => {
    const paths = await projectWith("en", segmentsOf(40), { clipCount: 2, manualClips: [{ start: 0, end: 25 }, { start: 25, end: 50 }, { start: 22, end: 28 }] });
    const { result, file } = await highlights(paths, undefined);
    expect(result.ok).toBe(true);
    expect(file?.candidates.slice(0, 2).map((c) => [c.startSegmentId, c.endSegmentId, c.total])).toEqual([[0, 2, 100], [3, 4, 100]]);
    expect(file?.warnings).toContain(MESSAGES.manualSkipped(1));
  });

  // SPEC-200 R5
  it("skips the LLM when manual timestamps already reach clipCount", async () => {
    const paths = await projectWith("en", segmentsOf(40), { clipCount: 1, manualClips: [{ start: 0, end: 30 }] });
    const { result, file } = await highlights(paths, undefined);
    expect(result.ok).toBe(true);
    expect(file?.candidates).toHaveLength(1);
    expect(file?.usage.calls).toBe(0);
  });

  it("retries a Bangla window once when titles aren't in Bengali script, then keeps them with a warning", async () => {
    const paths = await projectWith("bn", segmentsOf(20, () => "এটা একটা বাক্য।"));
    const english = fakeAi(() => ({ value: { candidates: [pick(2, 4, { title: "In English" })] } }));
    const first = await highlights(paths, english.ai);
    expect(english.requests).toHaveLength(2);
    expect(english.requests[1]?.prompt).toContain("Reminder: write every \"title\" and \"hook\" in Bangla (Bengali script)");
    expect(first.candidates?.candidates.map((c) => c.title)).toEqual(["In English"]);
    expect(first.candidates?.warnings).toEqual([MESSAGES.windowScript(1, "Bangla (Bengali script)")]);

    const paths2 = await projectWith("bn", segmentsOf(20, () => "এটা একটা বাক্য।"));
    const fixed = fakeAi((_, call) => ({ value: { candidates: [pick(2, 4, { title: call === 1 ? "In English" : "বাংলা শিরোনাম" })] } }));
    const second = await highlights(paths2, fixed.ai);
    expect(second.candidates?.candidates.map((c) => c.title)).toEqual(["বাংলা শিরোনাম"]);
    expect(second.candidates?.warnings).toEqual([]);
  });

  it("removes duplicates from overlapping windows", async () => {
    // small context: several windows that overlap by ~60 s; every window proposes the same clip when it can
    const paths = await projectWith("en", segmentsOf(60));
    const { ai, requests } = fakeAi((request) => {
      const ids = idsIn(request.prompt);
      return { value: { candidates: ids.includes(20) && ids.includes(23) ? [pick(20, 23)] : [] } };
    }, contextFor(12));
    const { candidates } = await highlights(paths, ai);
    expect(requests.filter((request) => idsIn(request.prompt).includes(23)).length).toBeGreaterThan(1);
    expect(candidates?.candidates.map((c) => c.startSegmentId)).toEqual([20]);
  });

  describe("ranking", () => {
    // 25 three-segment blocks; each window proposes up to 3 blocks no earlier window proposed
    function blockAi(rankReply: (request: Request) => Reply) {
      const given = new Set<number>();
      return fakeAi((request) => {
        if (isRank(request)) return rankReply(request);
        const ids = new Set(idsIn(request.prompt));
        const blocks: LlmCandidate[] = [];
        for (let block = 0; block < 25 && blocks.length < 3; block += 1) {
          const start = block * 3;
          if (!given.has(block) && ids.has(start) && ids.has(start + 2)) {
            given.add(block);
            blocks.push(pick(start, start + 2, { scores: { ...SCORES, hook: (block % 10) + 1 } }));
          }
        }
        return { value: { candidates: blocks } };
      }, contextFor(12));
    }

    it("makes a rank call with 25 candidates and clipCount 10, and follows it", async () => {
      const paths = await projectWith("en", segmentsOf(75));
      const { ai, requests } = blockAi(() => ({ value: { picks: [24, 0, 12, 3, 4, 5, 6, 7, 8, 9] } }));
      const { candidates } = await highlights(paths, ai);

      const rankCalls = requests.filter(isRank);
      expect(rankCalls).toHaveLength(1);
      expect(rankCalls[0]?.prompt.trim().split("\n")).toHaveLength(26); // header + 25 lines
      expect(candidates?.candidates).toHaveLength(10);
      expect(candidates?.candidates.map((c) => c.id)).toEqual(["c01", "c02", "c03", "c04", "c05", "c06", "c07", "c08", "c09", "c10"]);
      expect(candidates?.warnings).toEqual([]);
    });

    it("falls back to sorting by total when the rank answer is bad", async () => {
      const paths = await projectWith("en", segmentsOf(75));
      const { ai, requests } = blockAi(() => ({ value: { picks: [99, 1] } }));
      const { candidates } = await highlights(paths, ai);

      expect(requests.filter(isRank)).toHaveLength(1);
      const totals = candidates?.candidates.map((c) => c.total) ?? [];
      expect(totals).toHaveLength(10);
      expect(totals).toEqual([...totals].sort((a, b) => b - a));
      expect(candidates?.warnings).toEqual([MESSAGES.rankFallback]);
    });

    it("sums usage over every call", async () => {
      const paths = await projectWith("en", segmentsOf(75));
      const { ai, requests } = blockAi(() => ({ value: { picks: [0] }, inputTokens: 1000, outputTokens: 50 }));
      const { candidates } = await highlights(paths, ai);
      const mapCalls = requests.length - 1;
      expect(candidates?.usage).toEqual({ calls: requests.length, inputTokens: mapCalls * 100 + 1000, outputTokens: mapCalls * 10 + 50 });
    });

    it("skips the rank call with 2 × clipCount or fewer", async () => {
      const paths = await projectWith("en", segmentsOf(75), { clipCount: 15 });
      const { ai, requests } = blockAi(() => ({ value: { picks: [0] } }));
      const { candidates } = await highlights(paths, ai);
      expect(requests.filter(isRank)).toHaveLength(0);
      expect(candidates?.candidates).toHaveLength(15);
    });
  });

  it("shrinks a window by 30% on a context overflow and retries its pieces", async () => {
    const paths = await projectWith("en", segmentsOf(40));
    const { ai, requests } = fakeAi((request, call) => (call === 1 ? { error: "context-overflow" } : { value: { candidates: idsIn(request.prompt).includes(5) ? [pick(5, 7)] : [] } }));
    const { result, candidates } = await highlights(paths, ai);

    expect(result.ok).toBe(true);
    expect(requests.length).toBeGreaterThan(2);
    expect(idsIn(requests[1]?.prompt ?? "").length).toBeLessThan(idsIn(requests[0]?.prompt ?? "").length);
    expect(candidates?.candidates.map((c) => c.startSegmentId)).toEqual([5]);
  });

  it("gives up on a window after two shrinks, with a warning", async () => {
    const paths = await projectWith("en", segmentsOf(40));
    const { ai } = fakeAi(() => ({ error: "context-overflow" }));
    const { result, candidates } = await highlights(paths, ai);
    expect(result.ok).toBe(true);
    expect(candidates?.warnings).toContain(MESSAGES.windowOverflow(1));
    expect(candidates?.candidates).toEqual([]);
  });

  it("fails with the provider's message when it is unreachable", async () => {
    const paths = await projectWith("en", segmentsOf(20));
    const { ai } = fakeAi(() => ({ error: "unreachable", message: "Ollama isn't running. Start it and try again." }));
    const { result, candidates } = await highlights(paths, ai);
    expect(result).toMatchObject({ ok: false, stage: "highlights", message: "Ollama isn't running. Start it and try again." });
    expect(candidates).toBeUndefined();
  });

  it("fails clearly without an LLM or without segments", async () => {
    const paths = await projectWith("en", segmentsOf(5));
    expect((await highlights(paths, undefined)).result).toMatchObject({ ok: false, message: MESSAGES.noAi });
    await writeFile(paths.segments, "{}");
    expect((await highlights(paths, fakeAi(() => ({ value: { candidates: [] } })).ai)).result).toMatchObject({ ok: false, message: MESSAGES.noSegments });
  });

  it("keys its cache on settings, prompt version and model", () => {
    const one = createHighlightsStage({ ai: fakeAi(() => ({ value: {} })).ai });
    const project = { language: "bn", settings: { clipCount: 10, minSec: 20, maxSec: 60, presets: ["youtube-shorts"] } } as Parameters<typeof one.settingsKey>[0];
    expect(one.settingsKey(project)).toMatchObject({ promptVersion: PROMPT_VERSION, model: "fake-7b", provider: "fake:test", clipCount: 10 });
    expect(one.settingsKey(project)).not.toEqual(one.settingsKey({ ...project, settings: { ...project.settings, clipCount: 5 } }));
  });
});

describe("recorded responses", () => {
  const RecordedSchema = z.object({ language: z.enum(["bn", "en", "hi"]), minSec: z.number(), maxSec: z.number(), segments: z.array(SegmentSchema), response: z.unknown() });

  it.each(["bn", "en", "hi"] as const)("the %s response parses and validates", async (lang) => {
    const recorded = RecordedSchema.parse(JSON.parse(await readFile(join(RECORDED, `map-${lang}.json`), "utf8")));
    const response = MapResponseSchema.parse(recorded.response);
    const { valid, errors } = validateCandidates({ candidates: response.candidates, segments: recorded.segments, windowIndex: 0, minSec: recorded.minSec, maxSec: recorded.maxSec, lang });
    expect(errors).toEqual([]);
    expect(valid.length).toBe(response.candidates.length);
    expect(valid.length).toBeGreaterThan(0);
  });
});
