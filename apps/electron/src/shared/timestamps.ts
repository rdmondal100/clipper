type ManualClip = { start: number; end: number; title?: string };

type ParseResult = { ok: true; clips: ManualClip[] } | { ok: false; line: number; text: string };

const TIME = String.raw`(\d{1,2}(?::\d{1,2}){1,2}(?:\.\d+)?)`;
const RANGE = new RegExp(String.raw`^\s*\[?${TIME}\s*(?:-|–|—|to)\s*${TIME}\]?\s*[-–—:|.)]*\s*(.*)$`, "i");

// "1:02:03.5" → seconds; minutes/seconds parts must be < 60
function toSeconds(text: string) {
  const parts = text.split(":").map(Number);
  if (parts.some((part) => !Number.isFinite(part))) return undefined;
  if (parts.slice(1).some((part) => part >= 60)) return undefined;
  return parts.reduce((sum, part) => sum * 60 + part, 0);
}

// SPEC-200: one range per line, optional title after it; blank lines are ignored
function parseTimestamps(text: string): ParseResult {
  const clips: ManualClip[] = [];
  const lines = text.split(/\r?\n/);
  for (const [index, raw] of lines.entries()) {
    const line = raw.trim().replace(/^[-*•\d]+[.)]\s+/, ""); // list markers like "1. " or "- "
    if (!line) continue;
    const match = RANGE.exec(line);
    const start = match ? toSeconds(match[1] ?? "") : undefined;
    const end = match ? toSeconds(match[2] ?? "") : undefined;
    if (start === undefined || end === undefined || end <= start) return { ok: false, line: index + 1, text: raw.trim() };
    const title = (match?.[3] ?? "").trim().replace(/^["“]|["”]$/g, "").normalize("NFC");
    clips.push({ start, end, ...(title ? { title } : {}) });
  }
  return { ok: true, clips };
}

export { parseTimestamps };
export type { ManualClip };
