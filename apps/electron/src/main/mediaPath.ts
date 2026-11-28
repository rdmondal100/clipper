import { isAbsolute, relative, resolve, sep } from "node:path";

// SPEC-130 R5: a project-relative path from outside, or undefined when it could leave the folder.
// Rejected outright rather than normalized: a legitimate caller never sends any of these
function resolveProjectFile(projectDir: string, relativePath: string): string | undefined {
  if (relativePath === "" || relativePath.includes("\\") || relativePath.includes("\0")) return undefined;
  if (isAbsolute(relativePath) || /^[a-zA-Z]:/.test(relativePath)) return undefined;
  const segments = relativePath.split("/");
  if (segments.some((segment) => segment === ".." || segment === "." || segment === "")) return undefined;
  const root = resolve(projectDir);
  const target = resolve(root, ...segments);
  const inside = relative(root, target);
  if (inside === "" || inside.startsWith(`..${sep}`) || inside === ".." || isAbsolute(inside)) return undefined;
  return target;
}

// SPEC-130 R5: media://project/<projectId>/<path> → the file, when the project is known
function resolveMediaPath(url: string, projectDir: (projectId: string) => string | undefined): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "media:" || parsed.hostname !== "project") return undefined;
  const [, encodedId, ...rest] = parsed.pathname.split("/");
  if (!encodedId || rest.length === 0) return undefined;
  let projectId: string;
  let path: string;
  try {
    projectId = decodeURIComponent(encodedId);
    path = rest.map((segment) => decodeURIComponent(segment)).join("/");
  } catch {
    return undefined; // malformed %-escapes
  }
  // a decoded segment must not smuggle in a separator
  if (rest.some((segment) => /%2f|%5c/i.test(segment))) return undefined;
  const dir = projectDir(projectId);
  return dir ? resolveProjectFile(dir, path) : undefined;
}

type ByteRange = { start: number; end: number }; // inclusive

// SPEC-130 R6: one range of "bytes=a-b", "bytes=a-" or "bytes=-n"; "invalid" means 416
function parseRange(header: string | null, size: number): ByteRange | "invalid" | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return "invalid";
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix === 0) return "invalid";
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(match[1]);
  if (start >= size) return "invalid";
  const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (end < start) return "invalid";
  return { start, end };
}

const CONTENT_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  json: "application/json",
};

function contentType(path: string) {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return CONTENT_TYPES[ext] ?? "application/octet-stream";
}

export { contentType, parseRange, resolveMediaPath, resolveProjectFile };
export type { ByteRange };
