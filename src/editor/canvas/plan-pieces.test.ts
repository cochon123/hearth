import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { sortedLevels } from "@/core/model/types";
import { pieceForKey, planPieces } from "./plan-pieces";

const house = buildSampleHouse();
const level = sortedLevels(house)[0]!;

describe("picking with the keyboard alone", () => {
  const pieces = planPieces(house, level.id, new Set(), []);

  it("lists the rooms, then the openings, then the walls of the floor on show, each with words for a screen reader", () => {
    expect(pieces.length).toBeGreaterThan(10);
    const kinds = pieces.map((p) => house.elements[p.id]!.kind);
    expect(kinds.indexOf("room")).toBe(0);
    expect(kinds.lastIndexOf("room")).toBeLessThan(kinds.indexOf("wall"));
    expect(pieces.every((p) => p.label.length > 0)).toBe(true);
    expect(pieces.some((p) => /^Wall, [\d.]+ m$/.test(p.label))).toBe(true);
    expect(pieces.every((p) => house.elements[p.id]!.levelId === level.id)).toBe(true);
  });

  it("goes to the next piece with ] and the one before with [, wrapping round, and starts at the first or the last when nothing is picked", () => {
    expect(pieceForKey(pieces, undefined, "]")).toBe(pieces[0]!.id);
    expect(pieceForKey(pieces, undefined, "[")).toBe(pieces[pieces.length - 1]!.id);
    expect(pieceForKey(pieces, pieces[0]!.id, "]")).toBe(pieces[1]!.id);
    expect(pieceForKey(pieces, pieces[1]!.id, "[")).toBe(pieces[0]!.id);
    expect(pieceForKey(pieces, pieces[pieces.length - 1]!.id, "]")).toBe(pieces[0]!.id);
    expect(pieceForKey(pieces, pieces[0]!.id, "[")).toBe(pieces[pieces.length - 1]!.id);
    expect(pieceForKey(pieces, undefined, "x")).toBeNull();
    expect(pieceForKey([], undefined, "]")).toBeNull();
  });

  it("leaves out what the person hid, and the trades whose layer is hidden", () => {
    const first = pieces[0]!.id;
    expect(planPieces(house, level.id, new Set([first]), []).some((p) => p.id === first)).toBe(false);
    expect(planPieces(house, level.id, new Set(), ["architecture", "structure"]).length).toBe(0);
  });
});
