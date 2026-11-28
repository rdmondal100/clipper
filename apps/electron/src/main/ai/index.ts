// SPEC-110: the LLM (createStructuredAI, AI SDK generateText + Output.object), test connection and
// transcription (createTranscriber, SPEC-040). No Electron imports here: the worker and the CLI both use it.

export { createStructuredAI, defaultTimeoutMs } from "./llm";
export { createReplayAI, REPLAY_MESSAGES, requestHash } from "./replay";
export type { LlmDeps } from "./llm";
export { createScrubbingLogger, scrubSecrets } from "./scrub";
export { languagePrompt, RIVER_ID, testConnection } from "./testConnection";
export type { Check, ConnectionReport } from "./testConnection";
export { isTranscribeError, TranscribeError } from "./transcribeError";
export type { TranscribeErrorCode } from "./transcribeError";
export { attachPunctuation, createOpenAiTranscriber, createTranscriber } from "./transcription";
export type { OpenAiTranscriberDeps, TranscriberDeps } from "./transcription";
export type { AiErrorKind, LlmProviderConfig, StructuredAI, TranscriptionProviderConfig, Transcriber } from "./types";
