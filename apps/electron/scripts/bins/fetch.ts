// SPEC-170 (M5): download the pinned binaries the installer ships, verify SHA-256, patch whisper-cli.
// Pure plan + orchestration; scripts/fetch-binaries.ts passes in the network, disk and spawn.
import { join } from "node:path";

type Pin = {
  name: string;
  url: string;
  sha256: string; // the digest GitHub publishes for the asset
  archive: "zip" | "none";
  files: Record<string, string>; // path inside the archive (or the download itself) → name in the output folder
};

const FFMPEG_ROOT = "ffmpeg-n9.1-7-gb19b76de55-win64-lgpl-9.1";

// R5/ADR-0006: the shipped build is LGPL (OpenH264 instead of libx264); dev keeps the GPL full_build
const PINS: Pin[] = [
  {
    name: "ffmpeg",
    url: `https://github.com/FFmpeg-Builds/FFmpeg-Builds/releases/download/autobuild-2026-11-29-12-41/${FFMPEG_ROOT}.zip`,
    sha256: "91bfd1ef9040ec7b7b867e546168f17014f5afc58b8633150dbea3df314a8a90",
    archive: "zip",
    files: { [`${FFMPEG_ROOT}/bin/ffmpeg.exe`]: "ffmpeg.exe", [`${FFMPEG_ROOT}/bin/ffprobe.exe`]: "ffprobe.exe" },
  },
  {
    name: "whisper-cli",
    url: "https://github.com/ggml-org/whisper.cpp/releases/download/b5454/whisper-bin-x64.zip",
    sha256: "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb",
    archive: "zip",
    // the CPU backends load at runtime by CPU type; llama/parakeet/SDL2 belong to the zip's other tools
    files: Object.fromEntries(
      [
        "whisper-cli.exe", "whisper.dll", "ggml.dll", "ggml-base.dll",
        ...["alderlake", "cannonlake", "cascadelake", "haswell", "icelake", "sandybridge", "skylakex", "sse42", "x64"].map((cpu) => `ggml-cpu-${cpu}.dll`),
      ].map((file) => [`Release/${file}`, file]),
    ),
  },
  {
    name: "yt-dlp",
    url: "https://github.com/yt-dlp/yt-dlp/releases/download/2026.11.23/yt-dlp.exe",
    sha256: "622ed48023cac1daa52a3bf3a6ac38f03514de214b5f0fa069389fd0f6d17e5c",
    archive: "none",
    files: { "yt-dlp.exe": "yt-dlp.exe" },
  },
];

// R11 (SPEC-040): whisper-cli reads argv in the ANSI code page; this makes Bangla/Hindi args arrive intact
const UTF8_MANIFEST = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
</assembly>
`;

type ToolRun = { status: number | null; stdout: string; stderr: string };

type FetchDeps = {
  outDir: string; // resources/bin/dist-win-x64
  cacheDir: string; // downloads kept between runs
  exists: (path: string) => boolean;
  sha256: (path: string) => Promise<string>;
  download: (url: string, to: string) => Promise<void>;
  extract: (archive: string, toDir: string) => void;
  copy: (from: string, to: string) => void;
  writeText: (path: string, text: string) => void;
  mkdir: (path: string) => void;
  run: (file: string, args: string[]) => ToolRun;
  mtExe: string | undefined;
  log: (line: string) => void;
};

// Windows SDK folders are named by version; the newest x64 mt.exe wins
function pickMtExe(sdkBin: string, versions: string[], exists: (path: string) => boolean) {
  const candidates = versions
    .filter((version) => /^\d+(\.\d+)*$/.test(version))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map((version) => join(sdkBin, version, "x64", "mt.exe"));
  return candidates.find(exists);
}

function fileName(url: string) {
  return url.slice(url.lastIndexOf("/") + 1);
}

// R5: a cached file is reused only if its hash still matches; a fresh one must match or nothing is copied
async function ensureDownload(pin: Pin, deps: FetchDeps) {
  const path = join(deps.cacheDir, fileName(pin.url));
  if (deps.exists(path) && (await deps.sha256(path)) === pin.sha256) return path;
  deps.log(`Downloading ${pin.name}...`);
  await deps.download(pin.url, path);
  const actual = await deps.sha256(path);
  if (actual !== pin.sha256) throw new Error(`${pin.name}: SHA-256 mismatch (expected ${pin.sha256}, got ${actual})`);
  return path;
}

function patchWhisperManifest(deps: FetchDeps) {
  if (!deps.mtExe) throw new Error("mt.exe not found: install the Windows SDK (it patches whisper-cli for UTF-8 arguments)");
  const manifest = join(deps.cacheDir, "whisper-utf8.manifest");
  deps.writeText(manifest, UTF8_MANIFEST);
  const exe = join(deps.outDir, "whisper-cli.exe");
  const result = deps.run(deps.mtExe, ["-nologo", "-manifest", manifest, `-outputresource:${exe};#1`]);
  if (result.status !== 0) throw new Error(`mt.exe failed: ${(result.stderr || result.stdout).trim()}`);
}

async function fetchBinaries(deps: FetchDeps) {
  deps.mkdir(deps.cacheDir);
  deps.mkdir(deps.outDir);
  for (const pin of PINS) {
    const downloaded = await ensureDownload(pin, deps);
    let root = deps.cacheDir;
    if (pin.archive === "zip") {
      root = join(deps.cacheDir, pin.name);
      deps.mkdir(root);
      deps.extract(downloaded, root);
    }
    for (const [from, to] of Object.entries(pin.files)) deps.copy(join(root, from), join(deps.outDir, to));
    deps.log(`${pin.name}: ${Object.keys(pin.files).length} file(s) ready`);
  }
  patchWhisperManifest(deps);
  deps.log(`whisper-cli.exe patched for UTF-8, SHA-256 ${await deps.sha256(join(deps.outDir, "whisper-cli.exe"))}`);
}

export { fetchBinaries, PINS, pickMtExe, UTF8_MANIFEST };
export type { FetchDeps, Pin };
