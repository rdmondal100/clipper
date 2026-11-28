import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createReplayAI, REPLAY_MESSAGES, requestHash } from "./replay";
import type { AiErrorKind, StructuredAI } from "./types";

let dir: string;

beforeEach(async () => {
  dir = join(await mkdtemp(join(tmpdir(), "clipper-replay-")), "recorded llm");
});

afterEach(async () => {
  await rm(join(dir, ".."), { recursive: true, force: true });
});

const Answer = z.object({ title: z.string() });
const signal = new AbortController().signal;

function request(prompt: string) {
  return { system: "You pick clips.", prompt, schema: Answer, temperature: 0.2, maxOutputTokens: 100, signal };
}

// answers with a different title on every call, so a replay is visibly not a fresh call
function fakeAi(fail?: AiErrorKind) {
  let calls = 0;
  const ai: StructuredAI = {
    id: "fake:test",
    model: "fake-7b",
    contextTokens: 8192,
    generate: async (req) => {
      calls += 1;
      if (fail) return { ok: false, kind: fail, message: `fake ${fail}` };
      const value = req.schema.parse({ title: `answer ${calls}` });
      return { ok: true, value, usage: { inputTokens: 10, outputTokens: calls } };
    },
  };
  return { ai, calls: () => calls };
}

describe("createReplayAI (SPEC-160 R7)", () => {
  it("records what's missing with --llm, then replays it without one", async () => {
    const fake = fakeAi();
    const recording = await createReplayAI(dir, fake.ai);
    expect(await recording.generate(request("part 1"))).toEqual({ ok: true, value: { title: "answer 1" }, usage: { inputTokens: 10, outputTokens: 1 } });
    expect(await recording.generate(request("part 1"))).toMatchObject({ value: { title: "answer 1" } }); // a hit isn't sent again
    expect(fake.calls()).toBe(1);

    const replay = await createReplayAI(dir);
    expect([replay.id, replay.model, replay.contextTokens]).toEqual(["fake:test", "fake-7b", 8192]);
    expect(await replay.generate(request("part 1"))).toEqual({ ok: true, value: { title: "answer 1" }, usage: { inputTokens: 10, outputTokens: 1 } });
    expect((await readdir(dir)).sort()).toEqual([`${requestHash(request("part 1"))}.json`, "provider.json"].sort());
  });

  it("reports a request with no recording as a failure that says how to record it", async () => {
    await createReplayAI(dir, fakeAi().ai);
    const replay = await createReplayAI(dir);
    expect(await replay.generate(request("never seen"))).toEqual({ ok: false, kind: "other", message: REPLAY_MESSAGES.miss });
  });

  it("refuses an empty folder without --llm, and a folder recorded with another provider", async () => {
    await expect(createReplayAI(dir)).rejects.toThrow(REPLAY_MESSAGES.noProvider(dir));
    await createReplayAI(dir, fakeAi().ai);
    const other = { ...fakeAi().ai, model: "other-model" };
    await expect(createReplayAI(dir, other)).rejects.toThrow("recorded with fake:test fake-7b, not fake:test other-model");
  });

  it("records invalid answers too, so retries replay the same way, but not unreachable ones", async () => {
    const invalid = fakeAi("invalid-output");
    await (await createReplayAI(dir, invalid.ai)).generate(request("bad"));
    expect(await (await createReplayAI(dir)).generate(request("bad"))).toEqual({ ok: false, kind: "invalid-output", message: "fake invalid-output" });

    const down = fakeAi("unreachable");
    await (await createReplayAI(dir, { ...down.ai, id: "fake:test", model: "fake-7b" })).generate(request("down"));
    expect(await (await createReplayAI(dir)).generate(request("down"))).toMatchObject({ ok: false, message: REPLAY_MESSAGES.miss });
  });

  it("checks a recorded answer against the request's schema", async () => {
    await createReplayAI(dir, fakeAi().ai);
    await writeFile(join(dir, `${requestHash(request("edited"))}.json`), JSON.stringify({ schemaVersion: 1, response: { ok: true, value: { name: 1 }, usage: { inputTokens: 1, outputTokens: 1 } } }));
    expect(await (await createReplayAI(dir)).generate(request("edited"))).toMatchObject({ ok: false, kind: "invalid-output" });
  });

  it("keys on everything that shapes the answer", () => {
    expect(requestHash(request("a"))).not.toBe(requestHash(request("b")));
    expect(requestHash(request("a"))).not.toBe(requestHash({ ...request("a"), temperature: 0.5 }));
    expect(requestHash(request("a"))).not.toBe(requestHash({ ...request("a"), schema: z.object({ name: z.string() }) }));
    expect(requestHash(request("a"))).toBe(requestHash({ ...request("a"), signal: new AbortController().signal }));
  });
});
