// SPEC-040: transcription failures the stage treats differently from a plain error
type TranscribeErrorCode =
  | "model-missing" // whisper model file not downloaded: no retry
  | "auth" // cloud key rejected: no retry
  | "too-large" // cloud 413: the stage splits the piece and tries again
  | "failed"; // anything else, retries already spent

class TranscribeError extends Error {
  readonly code: TranscribeErrorCode;

  constructor(code: TranscribeErrorCode, message: string) {
    super(message);
    this.name = "TranscribeError";
    this.code = code;
  }
}

function isTranscribeError(error: unknown, code?: TranscribeErrorCode): error is TranscribeError {
  return error instanceof TranscribeError && (code === undefined || error.code === code);
}

export { isTranscribeError, TranscribeError };
export type { TranscribeErrorCode };
