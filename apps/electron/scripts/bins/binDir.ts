// Where ffmpeg/ffprobe/whisper-cli/yt-dlp live for the CLI and check:bins (SPEC-160 R2, SPEC-170).
import { join, resolve } from "node:path";

type BinDirInput = {
  env: Record<string, string | undefined>;
  cwd: string; // where the user typed the command; a relative CLIPPER_BIN_DIR is theirs
  appDir: string; // apps/electron
};

function resolveBinDir({ env, cwd, appDir }: BinDirInput) {
  return env.CLIPPER_BIN_DIR ? resolve(cwd, env.CLIPPER_BIN_DIR) : join(appDir, "resources", "bin", "win-x64");
}

export { resolveBinDir };
export type { BinDirInput };
