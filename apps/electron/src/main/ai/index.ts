// SPEC-110: createStructuredAI(config, key) using the Vercel AI SDK (generateText + Output.object), not
// built yet; install the AI SDK packages when you start SPEC-110. createTranscriber (SPEC-040) is built.
// No Electron imports here: the worker and the CLI both use it.

export { isTranscribeError, TranscribeError } from "./transcribeError";
export type { TranscribeErrorCode } from "./transcribeError";
export { attachPunctuation, createOpenAiTranscriber, createTranscriber } from "./transcription";
export type { OpenAiTranscriberDeps, TranscriberDeps } from "./transcription";
export type { AiErrorKind, LlmProviderConfig, StructuredAI, TranscriptionProviderConfig, Transcriber } from "./types";
