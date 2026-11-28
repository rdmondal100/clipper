import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { protocol } from "electron";
import { MEDIA_SCHEME } from "@shared/media";
import { contentType, parseRange, resolveMediaPath } from "./mediaPath";

// must run before app "ready": a privileged scheme can stream video and be fetched like http
function registerMediaScheme() {
  protocol.registerSchemesAsPrivileged([
    { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
  ]);
}

function notFound() {
  return new Response("Not found", { status: 404 });
}

// SPEC-130 R5, R6: project files only, with Range support so the player can seek
function registerMediaProtocol(projectDir: (projectId: string) => string | undefined) {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    const path = resolveMediaPath(request.url, projectDir);
    if (!path) return notFound();
    let size: number;
    try {
      const info = await stat(path);
      if (!info.isFile()) return notFound();
      size = info.size;
    } catch {
      return notFound();
    }
    const headers = { "Content-Type": contentType(path), "Accept-Ranges": "bytes", "Cache-Control": "no-cache" };
    const range = parseRange(request.headers.get("Range"), size);
    if (range === "invalid") return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${size}` } });
    const { start, end } = range ?? { start: 0, end: size - 1 };
    const body = size === 0 ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream);
    return new Response(body, {
      status: range ? 206 : 200,
      headers: { ...headers, "Content-Length": String(size === 0 ? 0 : end - start + 1), ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}) },
    });
  });
}

export { registerMediaProtocol, registerMediaScheme };
