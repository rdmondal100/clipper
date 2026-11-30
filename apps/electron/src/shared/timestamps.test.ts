import { describe, expect, it } from "vitest";
import { parseTimestamps } from "./timestamps";

describe("parseTimestamps", () => {
  it("reads m:ss and h:mm:ss ranges with separators and titles", () => {
    const result = parseTimestamps("1:05 - 1:50 The big reveal\n\n1. 1:02:03 to 1:03:00\n[0:10–0:40] - আজকের কথা");
    expect(result).toEqual({
      ok: true,
      clips: [
        { start: 65, end: 110, title: "The big reveal" },
        { start: 3723, end: 3780 },
        { start: 10, end: 40, title: "আজকের কথা" },
      ],
    });
  });

  it("names the first bad line", () => {
    expect(parseTimestamps("0:10-0:40\nhello")).toEqual({ ok: false, line: 2, text: "hello" });
    expect(parseTimestamps("0:40-0:10")).toMatchObject({ ok: false, line: 1 });
    expect(parseTimestamps("0:70-0:80")).toMatchObject({ ok: false, line: 1 });
  });
});
