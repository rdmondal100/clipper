import { describe, expect, it } from "vitest";
import { detectOllama } from "./ollama";

function fakeFetch(answer: () => Promise<Response>) {
  const urls: string[] = [];
  const doFetch = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return answer();
  }) as typeof fetch;
  return { doFetch, urls };
}

describe("detectOllama (SPEC-155 R19)", () => {
  it("lists the models from a valid answer", async () => {
    const fake = fakeFetch(async () => Response.json({ models: [{ name: "qwen3:4b", size: 1 }, { name: "gemma3:12b" }] }));
    expect(await detectOllama("http://localhost:11434", { fetch: fake.doFetch })).toEqual({ running: true, models: ["qwen3:4b", "gemma3:12b"] });
    expect(fake.urls).toEqual(["http://localhost:11434/api/tags"]);
  });

  it("is not running when the connection is refused", async () => {
    const fake = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
    expect(await detectOllama("http://localhost:11434", { fetch: fake.doFetch })).toEqual({ running: false, models: [] });
  });

  it("is not running on an invalid answer", async () => {
    const fake = fakeFetch(async () => new Response("<html>not ollama</html>"));
    expect(await detectOllama("http://localhost:11434", { fetch: fake.doFetch })).toEqual({ running: false, models: [] });
  });

  it("is not running when the request is aborted (timeout)", async () => {
    const abort = new AbortController();
    const doFetch = ((_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("timeout", "TimeoutError"))))) as typeof fetch;
    const pending = detectOllama("http://localhost:11434", { fetch: doFetch, signal: abort.signal });
    abort.abort();
    expect(await pending).toEqual({ running: false, models: [] });
  });
});
