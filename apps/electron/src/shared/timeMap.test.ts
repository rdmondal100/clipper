import { describe, expect, it } from "vitest";
import type { MainSegment, Word } from "./schemas";
import { editedDuration, toEdited, toSource, wordsToEdited, wordsToSource } from "./timeMap";

const seg = (id: string, srcStart: number, srcEnd: number): MainSegment => ({ id, srcStart, srcEnd });
const ONE = [seg("a", 10, 20)];
const TWO = [seg("a", 10, 20), seg("b", 30, 35)];
const FIVE = [seg("a", 0, 1), seg("b", 2, 3), seg("c", 5, 6.5), seg("d", 8, 9), seg("e", 10, 12)];

describe("timeMap (SPEC-210)", () => {
  it("sums segment lengths", () => {
    expect(editedDuration(ONE)).toBe(10);
    expect(editedDuration(TWO)).toBe(15);
    expect(editedDuration(FIVE)).toBe(6.5);
  });

  it("maps edges and joins both ways", () => {
    expect(toSource(TWO, 0)).toBe(10);
    expect(toSource(TWO, 9.999)).toBe(19.999);
    expect(toSource(TWO, 10)).toBe(30); // a join belongs to the next segment
    expect(toSource(TWO, 15)).toBe(35); // the clip's end
    expect(toSource(TWO, 15.5)).toBeUndefined();
    expect(toEdited(TWO, 25)).toBeUndefined(); // cut out
    expect(toEdited(TWO, 32)).toBe(12);
  });

  it("round-trips every 0.1 s for 1, 2 and 5 segments", () => {
    for (const main of [ONE, TWO, FIVE]) {
      const total = editedDuration(main);
      for (let t = 0; t <= total; t = Math.round((t + 0.1) * 10) / 10) {
        const s = toSource(main, t);
        expect(s).toBeDefined();
        expect(toEdited(main, s ?? -1)).toBeCloseTo(t, 3);
      }
    }
  });

  it("drops words in cut-out parts and keeps bn/en/hi text untouched (R4)", () => {
    const words: Word[] = [
      { w: "ক্ষমা", s: 10.5, e: 11 },
      { w: "hello", s: 22, e: 23 }, // in the cut
      { w: "स्वप्न", s: 31, e: 32 },
      { w: "র‍্যাব", s: 19.8, e: 20.6 }, // midpoint 20.2: after segment a, dropped
    ];
    const edited = wordsToEdited(TWO, words);
    expect(edited).toEqual([
      { w: "ক্ষমা", s: 0.5, e: 1 },
      { w: "स्वप्न", s: 11, e: 12 },
    ]);
    expect(wordsToSource(TWO, edited)).toEqual([words[0], words[2]]);
  });
});
