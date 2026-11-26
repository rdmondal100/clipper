import { describe, expect, it } from "vitest";
import { isLoopbackUrl, providerPrivacy } from "./providers";

describe("isLoopbackUrl", () => {
  it("accepts only addresses on this computer", () => {
    for (const url of ["http://localhost:11434", "http://127.0.0.1:1234/v1", "http://127.8.0.1", "http://[::1]:8080", "http://app.localhost", "http://0.0.0.0:11434"]) {
      expect(isLoopbackUrl(url)).toBe(true);
    }
    for (const url of ["http://192.168.1.20:11434", "https://api.groq.com/openai/v1", "http://localhost.example.com", "not a url"]) {
      expect(isLoopbackUrl(url)).toBe(false);
    }
  });
});

describe("providerPrivacy (SPEC-110 R8)", () => {
  it("calls a server on this computer local", () => {
    expect(providerPrivacy({ id: "o", kind: "ollama", baseUrl: "http://localhost:11434", model: "m", contextTokens: 8192 })).toEqual({ local: true });
    expect(providerPrivacy({ id: "l", kind: "openai-compatible", label: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", model: "m", contextTokens: 8192 })).toEqual({ local: true });
  });

  it("names who gets the transcript for everything else", () => {
    expect(providerPrivacy({ id: "a", kind: "anthropic", model: "m", contextTokens: 200000 })).toEqual({ local: false, recipient: "Anthropic" });
    expect(providerPrivacy({ id: "b", kind: "openai", model: "m", contextTokens: 128000 })).toEqual({ local: false, recipient: "OpenAI" });
    expect(providerPrivacy({ id: "c", kind: "google", model: "m", contextTokens: 1000000 })).toEqual({ local: false, recipient: "Google" });
    expect(providerPrivacy({ id: "d", kind: "openai-compatible", label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "m", contextTokens: 8192 })).toEqual({
      local: false,
      recipient: "Groq",
    });
    // Ollama on another machine: the text leaves this computer, so it gets the cloud label
    expect(providerPrivacy({ id: "e", kind: "ollama", baseUrl: "http://192.168.1.20:11434", model: "m", contextTokens: 8192 })).toEqual({
      local: false,
      recipient: "192.168.1.20:11434",
    });
  });
});
