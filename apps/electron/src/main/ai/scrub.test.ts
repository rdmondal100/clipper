import { describe, expect, it } from "vitest";
import type { Logger } from "../pipeline/log";
import { createScrubbingLogger, scrubSecrets } from "./scrub";

const KEY = "sk-ant-api03-SECRETSECRETSECRET-wxyz";

describe("scrubSecrets", () => {
  it("replaces every copy of every secret", () => {
    expect(scrubSecrets(`bad key ${KEY}; again ${KEY}`, [KEY])).toBe("bad key ***; again ***");
    expect(scrubSecrets("a gsk_one b gsk_two", ["gsk_one", "gsk_two"])).toBe("a *** b ***");
  });

  it("ignores empty and missing secrets", () => {
    expect(scrubSecrets("nothing here", ["", undefined])).toBe("nothing here");
  });

  it("replaces the longer secret first when one contains another", () => {
    expect(scrubSecrets("abcdef", ["abc", "abcdef"])).toBe("***");
  });
});

describe("createScrubbingLogger (SPEC-110 R6)", () => {
  it("scrubs keys from log lines and their data", () => {
    const lines: Array<[string, string, unknown]> = [];
    const record = (level: string) => (message: string, data?: unknown) => lines.push([level, message, data]);
    const inner: Logger = { debug: record("debug"), info: record("info"), warn: record("warn"), error: record("error") };
    const log = createScrubbingLogger(inner, () => [KEY]);

    log.info(`calling with ${KEY}`);
    log.warn("request failed", { headers: { authorization: `Bearer ${KEY}` } });
    log.error("plain", undefined);
    log.debug("text", `raw ${KEY}`);

    expect(JSON.stringify(lines)).not.toContain(KEY);
    expect(lines).toEqual([
      ["info", "calling with ***", undefined],
      ["warn", "request failed", { headers: { authorization: "Bearer ***" } }],
      ["error", "plain", undefined],
      ["debug", "text", "raw ***"],
    ]);
  });

  it("reads the secrets on every line, so a key added later is scrubbed too", () => {
    const seen: string[] = [];
    const secrets: string[] = [];
    const inner: Logger = { debug: () => {}, info: (message) => seen.push(message), warn: () => {}, error: () => {} };
    const log = createScrubbingLogger(inner, () => secrets);
    secrets.push("late-key-1234");
    log.info("using late-key-1234");
    expect(seen).toEqual(["using ***"]);
  });
});
