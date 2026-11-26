// SPEC-110: facts about a provider config that both main (timeouts) and the renderer (privacy label) need
import type { LlmProviderConfig } from "./schemas";

type Privacy = { local: true } | { local: false; recipient: string }; // recipient: who receives the transcript

const CLOUD_NAMES = { anthropic: "Anthropic", openai: "OpenAI", google: "Google" } as const;

// does this URL point at this computer? 0.0.0.0 connects locally on every OS we ship to
function isLoopbackUrl(url: string) {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || host === "0.0.0.0" || /^127(\.\d{1,3}){3}$/.test(host);
}

// how messages and the settings UI name a provider
function providerLabel(config: LlmProviderConfig) {
  if (config.kind === "ollama") return "Ollama";
  if (config.kind === "openai-compatible") return config.label;
  return CLOUD_NAMES[config.kind];
}

// R8: "local" means the transcript never leaves this computer, so a remote Ollama is not local
function providerPrivacy(config: LlmProviderConfig): Privacy {
  switch (config.kind) {
    case "ollama":
      return isLoopbackUrl(config.baseUrl) ? { local: true } : { local: false, recipient: new URL(config.baseUrl).host };
    case "openai-compatible":
      return isLoopbackUrl(config.baseUrl) ? { local: true } : { local: false, recipient: config.label };
    default:
      return { local: false, recipient: CLOUD_NAMES[config.kind] };
  }
}

export { isLoopbackUrl, providerLabel, providerPrivacy };
export type { Privacy };
