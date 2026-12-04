import { describe, expect, it } from "vitest";
import { wallBoxesMinusOpenings } from "./geometry";

describe("wallBoxesMinusOpenings", () => {
  it("returns a single full-height box when there are no openings", () => {
    const boxes = wallBoxesMinusOpenings(4000, 2700, []);
    expect(boxes).toEqual([{ startMm: 0, endMm: 4000, bottomMm: 0, topMm: 2700 }]);
  });

  it("splits around a window, keeping sill and lintel", () => {
    const boxes = wallBoxesMinusOpenings(4000, 2700, [
      { kind: "window", offsetMm: 1000, widthMm: 900, heightMm: 1200, sillHeightMm: 900 },
    ]);
    const full = boxes.filter((b) => b.bottomMm === 0 && b.topMm === 2700);
    expect(full).toEqual([
      { startMm: 0, endMm: 1000, bottomMm: 0, topMm: 2700 },
      { startMm: 1900, endMm: 4000, bottomMm: 0, topMm: 2700 },
    ]);
    expect(boxes).toContainEqual({ startMm: 1000, endMm: 1900, bottomMm: 0, topMm: 900 });
    expect(boxes).toContainEqual({ startMm: 1000, endMm: 1900, bottomMm: 2100, topMm: 2700 });
  });

  it("cuts a door to the floor and keeps a lintel", () => {
    const boxes = wallBoxesMinusOpenings(5000, 2700, [
      { kind: "door", offsetMm: 1200, widthMm: 910, heightMm: 2100, sillHeightMm: 0 },
    ]);
    expect(boxes.some((b) => b.startMm === 0 && b.endMm === 1200 && b.topMm === 2700)).toBe(true);
    expect(boxes.some((b) => b.startMm === 2110 && b.endMm === 5000)).toBe(true);
    expect(boxes).toContainEqual({ startMm: 1200, endMm: 2110, bottomMm: 2100, topMm: 2700 });
    expect(boxes.some((b) => b.startMm === 1200 && b.endMm === 2110 && b.bottomMm === 0 && b.topMm === 2100)).toBe(
      false,
    );
  });

  it("merges overlapping openings via the underlying run splitter", () => {
    const boxes = wallBoxesMinusOpenings(4000, 2700, [
      { kind: "window", offsetMm: 800, widthMm: 600, heightMm: 1200, sillHeightMm: 900 },
      { kind: "window", offsetMm: 1200, widthMm: 600, heightMm: 1200, sillHeightMm: 900 },
    ]);
    const full = boxes.filter((b) => b.bottomMm === 0 && b.topMm === 2700);
    expect(full[0]?.endMm).toBe(800);
    expect(full[1]?.startMm).toBe(1800);
  });
});
