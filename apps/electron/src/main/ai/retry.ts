import { setTimeout as sleepFor } from "node:timers/promises";

type Sleep = (ms: number, signal: AbortSignal) => Promise<unknown>;

const RETRIES = 3; // SPEC-040 R5, SPEC-110 R3
const BASE_DELAY_MS = 1000;
const MAX_RETRY_AFTER_MS = 60_000;

// 1, 2, 4 s, or the server's Retry-After (in seconds) up to 60 s
function retryDelayMs(retryAfter: string | null | undefined, attempt: number) {
  const seconds = retryAfter ? Number(retryAfter) : Number.NaN;
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  return BASE_DELAY_MS * 2 ** attempt;
}

// rate limits and server trouble pass; anything else won't change on a retry
function isRetryableStatus(status: number) {
  return status === 429 || status >= 500;
}

// a wait the job's cancel can cut short; tests inject one that returns at once
const realSleep: Sleep = (ms, signal) => sleepFor(ms, undefined, { signal });

export { isRetryableStatus, realSleep, retryDelayMs, RETRIES };
export type { Sleep };
