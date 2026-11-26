import type { Logger } from "../pipeline/log";

type Secrets = ReadonlyArray<string | undefined>;

// SPEC-110 R6: no key may reach a message or a log line; longest first, so a key containing
// another key is replaced whole
function scrubSecrets(text: string, secrets: Secrets) {
  const present = secrets.filter((secret): secret is string => typeof secret === "string" && secret !== "").sort((a, b) => b.length - a.length);
  return present.reduce((scrubbed, secret) => scrubbed.split(secret).join("***"), text);
}

// structured data is scrubbed through JSON, so a key nested in headers or an error body goes too
function scrubData(data: unknown, secrets: Secrets): unknown {
  if (data === undefined) return undefined;
  if (typeof data === "string") return scrubSecrets(data, secrets);
  try {
    return JSON.parse(scrubSecrets(JSON.stringify(data), secrets));
  } catch {
    return "[unprintable data]";
  }
}

// wraps a logger; `secrets` is read per line, so keys loaded after creation are covered
function createScrubbingLogger(log: Logger, secrets: () => Secrets): Logger {
  const wrap =
    (write: Logger["info"]) =>
    (message: string, data?: unknown) => {
      const current = secrets();
      write(scrubSecrets(message, current), scrubData(data, current));
    };
  return { debug: wrap(log.debug), info: wrap(log.info), warn: wrap(log.warn), error: wrap(log.error) };
}

export { createScrubbingLogger, scrubSecrets };
