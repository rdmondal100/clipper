import { LANGUAGES } from "@shared/languages";
import { describe, expect, it } from "vitest";
import { RIVER_ID, testConnection } from "./testConnection";
import type { AiErrorKind, StructuredAI } from "./types";

type Request = Parameters<StructuredAI["generate"]>[0];
type Answer = { ok: true; value: unknown; outputTokens?: number } | { ok: false; kind: AiErrorKind; message: string };

// a model that answers through `respond`; every call takes 100 ms on the fake clock
function fakeAi(respond: (request: Request) => Answer) {
  const requests: Request[] = [];
  let clock = 0;
  const generate: StructuredAI["generate"] = async (request) => {
    requests.push(request);
    clock += 100;
    const answer = respond(request);
    if (!answer.ok) return answer;
    return { ok: true as const, value: request.schema.parse(answer.value), usage: { inputTokens: 50, outputTokens: answer.outputTokens ?? 10 } };
  };
  const ai: StructuredAI = { id: "fake", model: "fake-model", contextTokens: 8192, generate };
  return { ai, requests, now: () => clock };
}

const isLanguageCheck = (request: Request) => request.prompt.includes("[4]");
const writtenIn = (request: Request, script: RegExp) => script.test(request.prompt);

// right everywhere, except where `wrong` says otherwise
function answers(wrong: (request: Request) => boolean = () => false) {
  return (request: Request): Answer => {
    if (!isLanguageCheck(request)) return { ok: true, value: { answer: 5 } };
    return { ok: true, value: { id: wrong(request) ? 0 : RIVER_ID } };
  };
}

describe("testConnection (SPEC-110 R7)", () => {
  it("passes every check for a model that gets everything right, with latency and speed", async () => {
    const fake = fakeAi(answers());
    const report = await testConnection(fake.ai, { signal: new AbortController().signal, now: fake.now });
    expect(report).toEqual({
      reachable: { status: "pass" },
      structuredOutput: { status: "pass" },
      languages: { bn: { status: "pass" }, en: { status: "pass" }, hi: { status: "pass" } },
      averageLatencyMs: 100,
      outputTokensPerSecond: 100,
    });
    expect(fake.requests).toHaveLength(4);
  });

  it("fails only Bangla for a model that answers Bangla wrong", async () => {
    const fake = fakeAi(answers((request) => writtenIn(request, /\p{Script=Bengali}/u)));
    const report = await testConnection(fake.ai, { signal: new AbortController().signal, now: fake.now });
    expect(report.languages.bn).toMatchObject({ status: "fail" });
    expect(report.languages.en).toEqual({ status: "pass" });
    expect(report.languages.hi).toEqual({ status: "pass" });
    expect(report.reachable).toEqual({ status: "pass" });
  });

  it("asks about the registry's sentences, numbered like segments, with the question in English", async () => {
    const fake = fakeAi(answers());
    await testConnection(fake.ai, { signal: new AbortController().signal, now: fake.now });
    const hindi = fake.requests.find((request) => isLanguageCheck(request) && writtenIn(request, /\p{Script=Devanagari}/u));
    LANGUAGES.hi.connectionCheck.forEach((sentence, index) => expect(hindi?.prompt).toContain(`[${index}] ${sentence}`));
    expect(hindi?.prompt).toContain("Which sentence mentions a river?");
    expect(hindi?.prompt).toContain(LANGUAGES.hi.promptName);
  });

  it.each(["unreachable", "auth"] as const)("fails reachable on %s and skips the other checks", async (kind) => {
    const fake = fakeAi(() => ({ ok: false, kind, message: kind === "auth" ? "Anthropic rejected the API key (HTTP 401)" : "Ollama isn't running" }));
    const report = await testConnection(fake.ai, { signal: new AbortController().signal, now: fake.now });
    expect(report).toEqual({
      reachable: { status: "fail", message: kind === "auth" ? "Anthropic rejected the API key (HTTP 401)" : "Ollama isn't running" },
      structuredOutput: { status: "skipped" },
      languages: { bn: { status: "skipped" }, en: { status: "skipped" }, hi: { status: "skipped" } },
    });
    expect(fake.requests).toHaveLength(1);
  });

  it("reports a model that is reachable but can't produce structured output", async () => {
    const fake = fakeAi((request) => (isLanguageCheck(request) ? { ok: true, value: { id: RIVER_ID } } : { ok: false, kind: "invalid-output", message: "fake-model answered in the wrong format" }));
    const report = await testConnection(fake.ai, { signal: new AbortController().signal, now: fake.now });
    expect(report.reachable).toEqual({ status: "pass" });
    expect(report.structuredOutput).toEqual({ status: "fail", message: "fake-model answered in the wrong format" });
    expect(report.languages.en).toEqual({ status: "pass" });
  });

  it("fails a language whose call errors, with that error", async () => {
    const fake = fakeAi((request) =>
      isLanguageCheck(request) && writtenIn(request, /\p{Script=Devanagari}/u) ? { ok: false, kind: "context-overflow", message: "too long" } : answers()(request),
    );
    const report = await testConnection(fake.ai, { signal: new AbortController().signal, now: fake.now });
    expect(report.languages.hi).toEqual({ status: "fail", message: "too long" });
  });
});
