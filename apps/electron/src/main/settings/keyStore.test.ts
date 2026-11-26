import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Logger } from "../pipeline/log";
import { createKeyStore, keyStatus } from "./keyStore";
import type { SafeStorageLike } from "./keyStore";

const KEY = "sk-ant-api03-REALLYSECRET-9f3a";

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "clipper-keys-"));
  file = join(dir, "keys.bin");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

// stands in for Electron's safeStorage: reversible, and the plain text never appears in the bytes
function fakeSafeStorage(available = true): SafeStorageLike & { available: boolean } {
  return {
    available,
    isEncryptionAvailable() {
      return this.available;
    },
    encryptString: (text) => Buffer.from(`enc:${Buffer.from(text, "utf8").toString("base64")}`),
    decryptString: (data) => {
      const text = data.toString("utf8");
      if (!text.startsWith("enc:")) throw new Error("Error while decrypting the ciphertext provided to safeStorage.decryptString.");
      return Buffer.from(text.slice(4), "base64").toString("utf8");
    },
  };
}

function recordingLog() {
  const lines: string[] = [];
  const at = (message: string, data?: unknown) => lines.push(`${message} ${JSON.stringify(data ?? "")}`);
  const log: Logger = { debug: at, info: at, warn: at, error: at };
  return { log, lines };
}

describe("createKeyStore (SPEC-110 R5)", () => {
  it("saves, reads, reports and removes a key, encrypted on disk", async () => {
    const store = createKeyStore({ safeStorage: fakeSafeStorage(), file });
    expect(await store.set("anthropic", `  ${KEY}\n`)).toEqual({ ok: true });

    expect(await store.get("anthropic")).toBe(KEY); // trimmed: pasted keys often carry a newline
    expect(await store.status("anthropic")).toEqual({ hasKey: true, last4: "9f3a" });
    expect(await store.status("openai")).toEqual({ hasKey: false });
    expect((await readFile(file)).toString("utf8")).not.toContain(KEY);

    // a new store over the same file sees it: this is what survives an app restart
    const again = createKeyStore({ safeStorage: fakeSafeStorage(), file });
    expect(await again.get("anthropic")).toBe(KEY);

    await again.remove("anthropic");
    expect(await again.status("anthropic")).toEqual({ hasKey: false });
  });

  it("refuses to save without encryption, and says why", async () => {
    const store = createKeyStore({ safeStorage: fakeSafeStorage(false), file });
    const result = await store.set("openai", KEY);
    expect(result).toMatchObject({ ok: false });
    expect(result.ok ? "" : result.message).toMatch(/encrypt/i);
    expect(existsSync(file)).toBe(false);
  });

  it("refuses an empty key", async () => {
    const store = createKeyStore({ safeStorage: fakeSafeStorage(), file });
    expect(await store.set("openai", "   ")).toMatchObject({ ok: false });
  });

  it("keeps both keys when two are saved at once", async () => {
    const store = createKeyStore({ safeStorage: fakeSafeStorage(), file });
    await Promise.all([store.set("openai", "sk-openai-0000000001"), store.set("google", "AIza-google-000000002")]);
    expect(await store.get("openai")).toBe("sk-openai-0000000001");
    expect(await store.get("google")).toBe("AIza-google-000000002");
  });

  it("treats a file it can't decrypt as no keys, with a warning that carries no key", async () => {
    await writeFile(file, "garbage from another Windows user");
    const { log, lines } = recordingLog();
    const store = createKeyStore({ safeStorage: fakeSafeStorage(), file, log });
    expect(await store.get("anthropic")).toBeUndefined();
    expect(await store.status("anthropic")).toEqual({ hasKey: false });
    expect(lines.join("\n")).toMatch(/enter the API keys again/);

    // saving a new key replaces the unreadable file
    expect(await store.set("anthropic", KEY)).toEqual({ ok: true });
    expect(await store.get("anthropic")).toBe(KEY);
  });

  it("treats a decrypted file that fails its schema as no keys", async () => {
    const safeStorage = fakeSafeStorage();
    await writeFile(file, safeStorage.encryptString(JSON.stringify({ schemaVersion: 9, keys: "nope" })));
    const store = createKeyStore({ safeStorage, file });
    expect(await store.get("anthropic")).toBeUndefined();
  });
});

describe("keyStatus (SPEC-110 R6)", () => {
  it("shows the last four characters only for keys long enough to keep the rest secret", () => {
    expect(keyStatus(undefined)).toEqual({ hasKey: false });
    expect(keyStatus("sk-proj-abcdefgh1234")).toEqual({ hasKey: true, last4: "1234" });
    expect(keyStatus("short-key")).toEqual({ hasKey: true });
  });
});
