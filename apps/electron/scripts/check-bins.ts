// SPEC-170 (M0): npm run check:bins. Exit 0 = everything present, 2 = something missing.
// The checks live in scripts/bins/ (tested); this file only touches the disk and the process.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveBinDir } from "./bins/binDir";
import { checkBins, formatReport } from "./bins/check";
import type { CheckDeps } from "./bins/check";

const appDir = resolve(import.meta.dirname, "..");

// same CLIPPER_BIN_DIR as `npm run clip` sees: .env.local first, real env vars win (SPEC-160 R2)
const envFile = join(appDir, ".env.local");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const deps: CheckDeps = {
  // npm runs scripts from apps/electron; INIT_CWD is where the user typed the command
  binDir: resolveBinDir({ env: process.env, cwd: process.env.INIT_CWD || process.cwd(), appDir }),
  fontsDir: join(appDir, "resources", "fonts"),
  presetsPath: join(appDir, "resources", "presets.json"),
  exe: process.platform === "win32" ? ".exe" : "",
  exists: existsSync,
  run: (file, args) => {
    // yt-dlp.exe unpacks itself on first run, so allow it a while
    const result = spawnSync(file, args, { encoding: "utf8", timeout: 60_000, windowsHide: true });
    return { error: result.error, status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
  },
};

const report = checkBins(deps);
for (const line of formatReport(report)) console.log(line);
process.exit(report.exitCode);
