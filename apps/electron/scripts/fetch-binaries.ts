// SPEC-170 (M5): npm run fetch:bins, before dist:win. Writes resources/bin/dist-win-x64 for the installer.
// The plan and checks live in scripts/bins/fetch.ts (tested); this file only touches the network and disk.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fetchBinaries, pickMtExe } from "./bins/fetch";

const appDir = resolve(import.meta.dirname, "..");
const binRoot = join(appDir, "resources", "bin");
const sdkBin = "C:\\Program Files (x86)\\Windows Kits\\10\\bin";

function sha256(path: string) {
  return new Promise<string>((done, fail) => {
    const hash = createHash("sha256");
    createReadStream(path).on("data", (chunk) => hash.update(chunk)).on("error", fail).on("end", () => done(hash.digest("hex")));
  });
}

async function download(url: string, to: string) {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`);
  await writeFile(to, Buffer.from(await response.arrayBuffer()));
}

function run(file: string, args: string[]) {
  const result = spawnSync(file, args, { encoding: "utf8", windowsHide: true });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? result.error?.message ?? "" };
}

// Windows' own bsdtar reads zip; Git Bash's GNU tar can't
function extract(archive: string, toDir: string) {
  const result = run("C:\\Windows\\System32\\tar.exe", ["-xf", archive, "-C", toDir]);
  if (result.status !== 0) throw new Error(`Extract failed: ${result.stderr.trim()}`);
}

await fetchBinaries({
  outDir: join(binRoot, "dist-win-x64"),
  cacheDir: join(binRoot, ".cache"),
  exists: existsSync,
  sha256,
  download,
  extract,
  copy: copyFileSync,
  writeText: (path, text) => writeFileSync(path, text, "utf8"),
  mkdir: (path) => mkdirSync(path, { recursive: true }),
  run,
  mtExe: existsSync(sdkBin) ? pickMtExe(sdkBin, readdirSync(sdkBin), existsSync) : undefined,
  log: (line) => console.log(line),
});
