import type { Logger } from "../pipeline/log";
import { isDev } from "./isDev";

// the main process's own log: the terminal in development; jobs keep their own files (SPEC-020 R9)
function createConsoleLogger(scope: string): Logger {
  const line = (message: string, data?: unknown) => (data === undefined ? [`[${scope}] ${message}`] : [`[${scope}] ${message}`, data]);
  return {
    debug: (message, data) => {
      if (isDev()) console.debug(...line(message, data));
    },
    info: (message, data) => console.info(...line(message, data)),
    warn: (message, data) => console.warn(...line(message, data)),
    error: (message, data) => console.error(...line(message, data)),
  };
}

export { createConsoleLogger };
