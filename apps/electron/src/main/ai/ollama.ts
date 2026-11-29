import { z } from "zod";

type OllamaStatus = { running: boolean; models: string[] };

const DETECT_TIMEOUT_MS = 3000;

// the part of GET /api/tags we use
const TagsSchema = z.object({ models: z.array(z.object({ name: z.string().min(1) })) });

// SPEC-155 R19: is Ollama answering at baseUrl, and which models does it have?
async function detectOllama(baseUrl: string, deps: { fetch?: typeof fetch; signal?: AbortSignal } = {}): Promise<OllamaStatus> {
  const doFetch = deps.fetch ?? fetch;
  const timeout = AbortSignal.timeout(DETECT_TIMEOUT_MS);
  const signal = deps.signal ? AbortSignal.any([deps.signal, timeout]) : timeout;
  try {
    const response = await doFetch(new URL("/api/tags", baseUrl), { signal });
    if (!response.ok) return { running: false, models: [] };
    const parsed = TagsSchema.safeParse(await response.json());
    return parsed.success ? { running: true, models: parsed.data.models.map((model) => model.name) } : { running: false, models: [] };
  } catch {
    return { running: false, models: [] };
  }
}

export { detectOllama };
export type { OllamaStatus };
