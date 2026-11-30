import { spawn, spawnSync } from "node:child_process";
import { basename } from "node:path";

type ToolOptions = {
  signal?: AbortSignal; // aborting kills the process (SPEC-030 R8)
  onStdoutLine?: (line: string) => void; // stdout is streamed instead of kept
  onStderrLine?: (line: string) => void; // stderr is streamed too (whisper-cli reports progress there), and still kept
  stderrLimit?: number; // characters of stderr to keep, from the end
  cwd?: string; // whisper-cli gets relative ASCII names from here (SPEC-040 R11)
  env?: NodeJS.ProcessEnv; // added to the parent's environment
  killTree?: boolean; // abort kills the child's children too (yt-dlp.exe unpacks into a second process, SPEC-190 R2)
};

type ToolResult = { exitCode: number | null; stdout: string; stderr: string };

const DEFAULT_STDERR_LIMIT = 16_000;

function errorCode(error: unknown) {
  return error instanceof Error && "code" in error ? String(error.code) : "unknown error";
}

// text arrives in arbitrary pieces; hand it over a whole line at a time, the last one on flush
function lineSplitter(onLine: (line: string) => void) {
  let pending = "";
  return {
    push(text: string) {
      const lines = (pending + text).split(/\r?\n/);
      pending = lines.pop() ?? "";
      for (const line of lines) onLine(line);
    },
    flush() {
      if (pending !== "") onLine(pending);
      pending = "";
    },
  };
}

// Windows has no process groups; taskkill /T walks the tree while the parent still exists
function killProcessTree(pid: number) {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    return;
  }
  try {
    process.kill(-pid, "SIGKILL"); // detached, so the child leads its own group
  } catch {
    process.kill(pid, "SIGKILL");
  }
}

// runs a command-line tool; resolves with its exit code, rejects only when it can't start or is aborted
function runTool(bin: string, args: string[], options: ToolOptions = {}): Promise<ToolResult> {
  const { signal, onStdoutLine, onStderrLine } = options;
  const limit = options.stderrLimit ?? DEFAULT_STDERR_LIMIT;

  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const tree = options.killTree === true;
    const env = options.env ? { ...process.env, ...options.env } : undefined;
    // with killTree we kill on abort ourselves: spawn's own kill would orphan the children first
    const child = spawn(bin, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      signal: tree ? undefined : signal,
      cwd: options.cwd,
      env,
      detached: tree && process.platform !== "win32",
    });
    const onAbort = () => {
      if (child.pid !== undefined && child.exitCode === null) killProcessTree(child.pid);
    };
    if (tree) signal?.addEventListener("abort", onAbort, { once: true });
    let stdout = "";
    let stderr = "";
    let failure: Error | undefined;
    const outLines = onStdoutLine ? lineSplitter(onStdoutLine) : undefined;
    const errLines = onStderrLine ? lineSplitter(onStderrLine) : undefined;

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (text: string) => {
      if (outLines) outLines.push(text);
      else stdout += text;
    });
    child.stderr.on("data", (text: string) => {
      stderr = (stderr + text).slice(-limit);
      errLines?.push(text);
    });

    child.on("error", (error) => {
      // the message would carry the full binary path; logs must not (SPEC-020 R9)
      failure = error.name === "AbortError" ? error : new Error(`Could not start ${basename(bin)} (${errorCode(error)})`);
      if (child.pid === undefined) reject(failure); // never started, so no "close" is guaranteed
    });

    // "close" comes after the process has exited, so its files are unlocked before anyone cleans up
    child.on("close", (exitCode) => {
      if (tree) signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) return reject(signal.reason instanceof Error ? signal.reason : failure);
      if (failure) return reject(failure);
      outLines?.flush();
      errLines?.flush();
      resolve({ exitCode, stdout, stderr });
    });
  });
}

export { runTool };
export type { ToolOptions, ToolResult };
