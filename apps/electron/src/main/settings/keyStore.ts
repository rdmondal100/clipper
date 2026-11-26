import { readFile, rm, writeFile } from "node:fs/promises";
import { KeyFileSchema } from "@shared/schemas";
import { silentLogger } from "../pipeline/log";
import type { Logger } from "../pipeline/log";
import { errorCode, replaceFile } from "../pipeline/project";

// the parts of Electron's safeStorage we use; main passes the real one, tests a fake
type SafeStorageLike = {
  isEncryptionAvailable: () => boolean;
  encryptString: (text: string) => Buffer;
  decryptString: (data: Buffer) => string;
};

type KeyStoreDeps = { safeStorage: SafeStorageLike; file: string; log?: Logger }; // file: keysFilePath()
type KeyStatus = { hasKey: boolean; last4?: string }; // R6: all the renderer ever learns about a key
type SaveResult = { ok: true } | { ok: false; message: string };

const MIN_LENGTH_FOR_LAST4 = 12; // on a shorter key four characters give away too much

const MESSAGES = {
  noEncryption: "Windows can't encrypt data for this account right now, so Clipper won't save the key. Nothing was stored.",
  empty: "The key is empty.",
  unreadable: "The saved API keys can't be decrypted (a different Windows account or a reinstalled system?). Please enter the API keys again.",
};

function keyStatus(key: string | undefined): KeyStatus {
  if (!key) return { hasKey: false };
  return key.length >= MIN_LENGTH_FOR_LAST4 ? { hasKey: true, last4: key.slice(-4) } : { hasKey: true };
}

// SPEC-110 R5: API keys in one safeStorage-encrypted file (<userData>/keys.bin)
function createKeyStore(deps: KeyStoreDeps) {
  const { safeStorage, file } = deps;
  const log = deps.log ?? silentLogger;
  let queue: Promise<unknown> = Promise.resolve(); // writes go one at a time, so none is lost

  async function readKeys(): Promise<Record<string, string>> {
    let data: Buffer;
    try {
      data = await readFile(file);
    } catch (error) {
      if (errorCode(error) === "ENOENT") return {};
      throw error;
    }
    if (!safeStorage.isEncryptionAvailable()) return {};
    try {
      const parsed = KeyFileSchema.safeParse(JSON.parse(safeStorage.decryptString(data)));
      if (parsed.success) return parsed.data.keys;
    } catch {
      // not ours to read any more: fall through
    }
    log.warn(MESSAGES.unreadable); // never the content: it may be a key
    return {};
  }

  async function writeKeys(keys: Record<string, string>) {
    if (Object.keys(keys).length === 0) {
      await rm(file, { force: true });
      return;
    }
    const tmp = `${file}.tmp`;
    await writeFile(tmp, safeStorage.encryptString(JSON.stringify({ schemaVersion: 1, keys })), { flush: true });
    await replaceFile(tmp, file);
  }

  function serial<T>(work: () => Promise<T>) {
    const run = queue.then(work, work);
    queue = run.catch(() => {});
    return run;
  }

  return {
    // main and the job worker only; never sent to the renderer (R6)
    get: async (providerId: string) => (await serial(readKeys))[providerId],
    status: async (providerId: string) => keyStatus((await serial(readKeys))[providerId]),
    set(providerId: string, key: string): Promise<SaveResult> {
      const trimmed = key.trim();
      if (trimmed === "") return Promise.resolve({ ok: false, message: MESSAGES.empty });
      if (!safeStorage.isEncryptionAvailable()) return Promise.resolve({ ok: false, message: MESSAGES.noEncryption });
      return serial(async () => {
        const keys = await readKeys();
        await writeKeys({ ...keys, [providerId]: trimmed });
        return { ok: true as const };
      });
    },
    remove: (providerId: string) =>
      serial(async () => {
        const { [providerId]: _removed, ...rest } = await readKeys();
        await writeKeys(rest);
      }),
  };
}

type KeyStore = ReturnType<typeof createKeyStore>;

export { createKeyStore, keyStatus, MESSAGES };
export type { KeyStatus, KeyStore, KeyStoreDeps, SafeStorageLike, SaveResult };
