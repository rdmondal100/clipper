import { describe, expect, it } from "vitest";
import { keyStatus } from "./keyStore";
import { rendererProviders } from "./serialize";

const KEYS: Record<string, string> = {
  anthropic: "sk-ant-api03-REALLYSECRET-9f3a",
  groq: "gsk_live_SECRETSECRETSECRET_77aa",
};

const keys = { status: async (id: string) => keyStatus(KEYS[id]) };

describe("rendererProviders (SPEC-110 R6)", () => {
  it("gives the renderer key status and privacy, never key material", async () => {
    const settings = {
      llm: [
        { id: "anthropic", kind: "anthropic", model: "claude-sonnet-4-5", contextTokens: 200000, apiKey: KEYS.anthropic }, // smuggled in
        { id: "ollama", kind: "ollama", baseUrl: "http://localhost:11434", model: "qwen3:8b", contextTokens: 8192 },
      ],
      transcription: [
        { id: "groq", kind: "openai-compatible-transcription", label: "api.groq.com", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3", key: KEYS.groq },
        { id: "whisper-local", kind: "whisper-local", model: "large-v3-turbo" },
      ],
    };

    const view = await rendererProviders(settings, keys);
    const json = JSON.stringify(view);
    for (const secret of Object.values(KEYS)) expect(json).not.toContain(secret);

    expect(view.llm).toEqual([
      { id: "anthropic", kind: "anthropic", model: "claude-sonnet-4-5", contextTokens: 200000, key: { hasKey: true, last4: "9f3a" }, privacy: { local: false, recipient: "Anthropic" } },
      { id: "ollama", kind: "ollama", baseUrl: "http://localhost:11434", model: "qwen3:8b", contextTokens: 8192, key: { hasKey: false }, privacy: { local: true } },
    ]);
    expect(view.transcription).toEqual([
      { id: "groq", kind: "openai-compatible-transcription", label: "api.groq.com", baseUrl: "https://api.groq.com/openai/v1", model: "whisper-large-v3", key: { hasKey: true, last4: "77aa" } },
      { id: "whisper-local", kind: "whisper-local", model: "large-v3-turbo", key: { hasKey: false } },
    ]);
  });

  it("drops a stored provider that doesn't match its schema", async () => {
    const view = await rendererProviders({ llm: [{ id: "x", kind: "mystery" }], transcription: [] }, keys);
    expect(view).toEqual({ llm: [], transcription: [] });
  });
});
