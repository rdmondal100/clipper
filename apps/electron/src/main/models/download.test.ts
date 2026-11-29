import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WhisperModel } from "@shared/languages";
import type { ModelDownloadState, ModelFile } from "@shared/whisperModels";
import { createModelDownloader, MESSAGES } from "./download";

const CONTENT = Buffer.from("0123456789abcdefghijklmnopqrstuvwxyz".repeat(100));
const GOOD: ModelFile = { url: "https://models.test/ggml-base.bin", sizeBytes: CONTENT.length, sha256: createHash("sha256").update(CONTENT).digest("hex") };

let dir: string;
let states: ModelDownloadState[];
let requests: { url: string; range?: string }[];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "clipper-models-"));
  states = [];
  requests = [];
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

type Answer = (range: number | undefined) => Response | Promise<Response>;

// serves CONTENT, honouring Range unless told not to
function server(options: { ignoreRange?: boolean; body?: Buffer } = {}): Answer {
  const body = options.body ?? CONTENT;
  return (from) => {
    if (from !== undefined && !options.ignoreRange) return new Response(body.subarray(from), { status: 206 });
    return new Response(body, { status: 200 });
  };
}

function downloader(answer: Answer, extra: { file?: ModelFile; free?: number; now?: () => number } = {}) {
  const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const range = new Headers(init?.headers).get("range") ?? undefined;
    requests.push({ url: String(url), range });
    const from = range ? Number(/bytes=(\d+)-/.exec(range)?.[1]) : undefined;
    return answer(from);
  }) as typeof fetch;
  return createModelDownloader({
    modelsDir: dir,
    fetch: fakeFetch,
    freeBytes: async () => extra.free ?? 10 * 1024 ** 3,
    onChange: (state) => states.push(state),
    files: { base: extra.file ?? GOOD } as Record<WhisperModel, ModelFile>,
    now: extra.now,
  });
}

const finalPath = () => join(dir, "ggml-base.bin");
const partPath = () => join(dir, "ggml-base.bin.part");

describe("model downloads (SPEC-155 R12–R17)", () => {
  it("downloads to .part, verifies and renames", async () => {
    const result = await downloader(server()).start("base");
    expect(result).toEqual({ model: "base", status: "done" });
    expect(await readFile(finalPath())).toEqual(CONTENT);
    expect(existsSync(partPath())).toBe(false);
    expect(states.map((state) => state.status)).toEqual(expect.arrayContaining(["downloading", "verifying", "done"]));
    expect(requests).toEqual([{ url: GOOD.url, range: undefined }]);
  });

  it("throttles progress to 4 per second", async () => {
    // a chunked body: many chunks arrive at the same fake time
    const chunks = Array.from({ length: 36 }, (_, index) => CONTENT.subarray(index * 100, index * 100 + 100));
    const stream = () =>
      new Response(
        new ReadableStream({
          start(controller) {
            for (const chunk of chunks) controller.enqueue(new Uint8Array(chunk));
            controller.close();
          },
        }),
        { status: 200 },
      );
    await downloader(() => stream(), { now: () => 1000 }).start("base");
    expect(states.filter((state) => state.status === "downloading").length).toBe(1);
  });

  it("resumes a .part with Range and appends a 206", async () => {
    await writeFile(partPath(), CONTENT.subarray(0, 1000));
    expect((await downloader(server()).start("base")).status).toBe("done");
    expect(requests[0]?.range).toBe("bytes=1000-");
    expect(await readFile(finalPath())).toEqual(CONTENT);
  });

  it("restarts from zero when the server answers 200 to a Range", async () => {
    await writeFile(partPath(), Buffer.from("garbage that must not stay"));
    expect((await downloader(server({ ignoreRange: true })).start("base")).status).toBe("done");
    expect(await readFile(finalPath())).toEqual(CONTENT);
  });

  it("restarts when the .part is not smaller than the model", async () => {
    await writeFile(partPath(), Buffer.concat([CONTENT, Buffer.from("extra")]));
    expect((await downloader(server()).start("base")).status).toBe("done");
    expect(requests[0]?.range).toBeUndefined();
  });

  it("deletes the .part and fails on a wrong hash", async () => {
    const damaged = Buffer.from(CONTENT);
    damaged[5] = 0;
    const result = await downloader(server({ body: damaged })).start("base");
    expect(result).toEqual({ model: "base", status: "failed", message: MESSAGES.damaged });
    expect(existsSync(partPath())).toBe(false);
    expect(existsSync(finalPath())).toBe(false);
  });

  it("deletes the .part and fails on a short download", async () => {
    const result = await downloader(server({ body: CONTENT.subarray(0, 500) })).start("base");
    expect(result).toEqual({ model: "base", status: "failed", message: MESSAGES.damaged });
    expect(existsSync(partPath())).toBe(false);
  });

  it("fails before any request when space is short", async () => {
    const result = await downloader(server(), { free: 100 }).start("base");
    expect(result.status).toBe("failed");
    expect(result.status === "failed" && result.message).toBe(MESSAGES.noSpace("base", CONTENT.length + 200 * 1024 ** 2 - 100));
    expect(requests).toEqual([]);
  });

  it("says a network error continues where it stopped", async () => {
    const result = await downloader(() => Promise.reject(new TypeError("fetch failed"))).start("base");
    expect(result).toEqual({ model: "base", status: "failed", message: MESSAGES.network("base", "fetch failed") });
    expect(MESSAGES.network("base", "x")).toContain("continues where it stopped");
  });

  it("cancel keeps the .part, and a second start doesn't start another", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const answer: Answer = () =>
      new Response(
        new ReadableStream({
          async pull(controller) {
            controller.enqueue(new Uint8Array(CONTENT.subarray(0, 1000)));
            await gate;
          },
        }),
        { status: 200 },
      );
    const models = downloader(answer);
    const first = models.start("base");
    const second = models.start("base");
    // let the first chunk reach the file
    while (!states.some((state) => state.status === "downloading")) await new Promise((resolve) => setTimeout(resolve, 5));
    await new Promise((resolve) => setTimeout(resolve, 20));
    models.cancel("base");
    release();
    expect(await first).toEqual({ model: "base", status: "cancelled" });
    expect(await second).toEqual({ model: "base", status: "cancelled" });
    expect(requests.length).toBe(1);
    expect(existsSync(partPath())).toBe(true);
    expect(models.states()).toEqual([{ model: "base", status: "cancelled" }]);
  });
});
