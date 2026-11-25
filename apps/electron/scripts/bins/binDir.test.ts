import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveBinDir } from "./binDir";

const appDir = resolve("app");
const cwd = resolve("where-the-user-typed");

describe("resolveBinDir", () => {
  it("defaults to resources/bin/win-x64 in the app folder", () => {
    expect(resolveBinDir({ env: {}, cwd, appDir })).toBe(join(appDir, "resources", "bin", "win-x64"));
    expect(resolveBinDir({ env: { CLIPPER_BIN_DIR: "" }, cwd, appDir })).toBe(join(appDir, "resources", "bin", "win-x64"));
  });

  it("resolves a relative CLIPPER_BIN_DIR against where the user typed the command", () => {
    expect(resolveBinDir({ env: { CLIPPER_BIN_DIR: "tools" }, cwd, appDir })).toBe(join(cwd, "tools"));
  });

  it("keeps an absolute CLIPPER_BIN_DIR", () => {
    const absolute = resolve("elsewhere", "bin");
    expect(resolveBinDir({ env: { CLIPPER_BIN_DIR: absolute }, cwd, appDir })).toBe(absolute);
  });
});
