import { LANGUAGE_CODES, LANGUAGES } from "@shared/languages";
import type { LanguageCode } from "@shared/languages";
import { z } from "zod";
import type { StructuredAI } from "./types";

type Check = { status: "pass" } | { status: "fail"; message: string } | { status: "skipped" };

type ConnectionReport = {
  reachable: Check;
  structuredOutput: Check;
  languages: Record<LanguageCode, Check>;
  averageLatencyMs?: number; // over the calls that answered
  outputTokensPerSecond?: number;
};

type TestOptions = { signal: AbortSignal; now?: () => number };

const RIVER_ID = 2; // the registry's connectionCheck: only sentence [2] mentions a river
const TinySchema = z.object({ answer: z.number() });
const PickSchema = z.object({ id: z.number().int() });
const SYSTEM = "You answer with JSON only.";

// R7: numbered like segments (SPEC-050), the question in English (SPEC-001 R15)
function languagePrompt(language: LanguageCode) {
  const info = LANGUAGES[language];
  const lines = info.connectionCheck.map((sentence, index) => `[${index}] ${sentence}`).join("\n");
  return `The sentences below are in ${info.promptName}.\n\n${lines}\n\nWhich sentence mentions a river? Put its number in "id".`;
}

const skipped = (): Check => ({ status: "skipped" });

// SPEC-110 R7: reachable, structured output, then one comprehension check per language
async function testConnection(ai: StructuredAI, options: TestOptions): Promise<ConnectionReport> {
  const { signal } = options;
  const now = options.now ?? (() => performance.now());
  const timings = { ms: 0, outputTokens: 0, calls: 0 };

  async function timed<T>(schema: z.ZodType<T>, prompt: string) {
    const started = now();
    const result = await ai.generate({ system: SYSTEM, prompt, schema, temperature: 0, signal });
    if (result.ok) {
      timings.ms += now() - started;
      timings.outputTokens += result.usage.outputTokens;
      timings.calls += 1;
    }
    return result;
  }

  // checks 1 and 2 share the tiny call: only a dead server or a rejected key means "not reachable"
  const tiny = await timed(TinySchema, 'What is 2 + 3? Put the number in "answer".');
  if (!tiny.ok && (tiny.kind === "unreachable" || tiny.kind === "auth")) {
    return {
      reachable: { status: "fail", message: tiny.message },
      structuredOutput: skipped(),
      languages: { bn: skipped(), en: skipped(), hi: skipped() },
    };
  }
  const structuredOutput: Check = tiny.ok ? { status: "pass" } : { status: "fail", message: tiny.message };

  // one at a time: a local model serves one request at once, and the timings stay honest
  const languages = {} as Record<LanguageCode, Check>;
  for (const language of LANGUAGE_CODES) {
    const result = await timed(PickSchema, languagePrompt(language));
    if (!result.ok) languages[language] = { status: "fail", message: result.message };
    else if (result.value.id === RIVER_ID) languages[language] = { status: "pass" };
    else languages[language] = { status: "fail", message: `Picked sentence [${result.value.id}] instead of [${RIVER_ID}]` };
  }

  const seconds = timings.ms / 1000;
  return {
    reachable: { status: "pass" },
    structuredOutput,
    languages,
    averageLatencyMs: timings.calls > 0 ? Math.round(timings.ms / timings.calls) : undefined,
    outputTokensPerSecond: seconds > 0 ? Math.round(timings.outputTokens / seconds) : undefined,
  };
}

export { languagePrompt, RIVER_ID, testConnection };
export type { Check, ConnectionReport };
