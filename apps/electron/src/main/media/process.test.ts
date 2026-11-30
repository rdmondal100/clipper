import { describe, expect, it } from "vitest";
import { runTool } from "./process";

// node itself stands in for ffmpeg, so these run on every machine
const NODE = process.execPath;

describe("runTool", () => {
  it("returns stdout, stderr and the exit code", async () => {
    const result = await runTool(NODE, ["-e", "process.stdout.write('আলোচনা out'); process.stderr.write('err'); process.exit(3)"]);
    expect(result).toEqual({ exitCode: 3, stdout: "আলোচনা out", stderr: "err" });
  });

  it("hands stdout over line by line when asked, including a last line without a newline", async () => {
    const lines: string[] = [];
    const result = await runTool(NODE, ["-e", "process.stdout.write('a=1\\r\\nb=2\\nc=3')"], { onStdoutLine: (line) => lines.push(line) });
    expect(lines).toEqual(["a=1", "b=2", "c=3"]);
    expect(result.stdout).toBe("");
  });

  it("hands stderr over line by line when asked and still returns it", async () => {
    const lines: string[] = [];
    const result = await runTool(NODE, ["-e", "process.stderr.write('progress =  5%\\r\\nprogress = 10%\\nবাংলা')"], { onStderrLine: (line) => lines.push(line) });
    expect(lines).toEqual(["progress =  5%", "progress = 10%", "বাংলা"]);
    expect(result.stderr).toBe("progress =  5%\r\nprogress = 10%\nবাংলা");
  });

  it("runs in the given working directory", async () => {
    const dir = import.meta.dirname;
    const result = await runTool(NODE, ["-e", "process.stdout.write(process.cwd())"], { cwd: dir });
    expect(result.stdout.toLowerCase()).toBe(dir.toLowerCase());
  });

  it("keeps only the tail of stderr", async () => {
    const result = await runTool(NODE, ["-e", "process.stderr.write('x'.repeat(5000) + 'END')"], { stderrLimit: 10 });
    expect(result.stderr).toBe("xxxxxxxEND");
  });

  it("kills the process on abort and rejects only after it has exited", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const running = runTool(NODE, ["-e", "setInterval(() => {}, 1000)"], { signal: controller.signal });
    setTimeout(() => controller.abort(), 200);
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("kills the children too with killTree (SPEC-190 R2)", async () => {
    const controller = new AbortController();
    let grandchild = 0;
    const script = `const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" }); console.log(c.pid); setInterval(() => {}, 1000);`;
    const started = Date.now();
    const running = runTool(NODE, ["-e", script], {
      signal: controller.signal,
      killTree: true,
      onStdoutLine: (line) => {
        grandchild = Number(line);
        controller.abort();
      },
    });
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(grandchild).toBeGreaterThan(0);
    expect(() => process.kill(grandchild, 0)).toThrow(); // gone
  });

  it("passes extra environment variables", async () => {
    const result = await runTool(NODE, ["-e", "process.stdout.write(process.env.CLIPPER_TEST_VAR ?? '')"], { env: { CLIPPER_TEST_VAR: "হ্যাঁ" } });
    expect(result.stdout).toBe("হ্যাঁ");
  });

  it("rejects at once when the signal is already aborted", async () => {
    await expect(runTool(NODE, ["-e", ""], { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("names a binary that can't start without its full path", async () => {
    const error = await runTool("C:/nowhere/ffprobe-missing.exe", []).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("Could not start ffprobe-missing.exe (ENOENT)");
  });
});
