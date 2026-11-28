import { strings } from "./strings";

const MIN_PROGRESS = 0.03;
const MIN_ELAPSED_MS = 10_000;

// SPEC-140 R7: a straight-line guess, shown only once there is enough to go on
function etaText(overall: number, elapsedMs: number): string | undefined {
  if (overall < MIN_PROGRESS || elapsedMs < MIN_ELAPSED_MS || overall >= 1) return undefined;
  const remainingMs = (elapsedMs * (1 - overall)) / overall;
  const minutes = Math.round(remainingMs / 60_000);
  return minutes < 1 ? strings.eta.underMinute : strings.eta.minutes(minutes);
}

// 75 s → "1:15", 3725 s → "1:02:05"
function formatDuration(seconds: number) {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return `${h > 0 ? `${h}:` : ""}${mm}:${String(s).padStart(2, "0")}`;
}

export { etaText, formatDuration };
