import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { broughtInNotice, parseLibraryImport } from "./import";

describe("parseLibraryImport", () => {
  it("reads a bare house", () => {
    const house = { ...createEmptyHouse(), name: "Cabin" };
    const parsed = parseLibraryImport(house);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup).toBe(false);
    expect(parsed.houses).toHaveLength(1);
    expect(parsed.houses[0]?.name).toBe("Cabin");
  });

  it("reads a { v, model } envelope", () => {
    const house = { ...createEmptyHouse(), name: "Shop" };
    const parsed = parseLibraryImport({ v: 1, model: house });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.houses[0]?.name).toBe("Shop");
  });

  it("reads every house in a backup", () => {
    const a = { ...createEmptyHouse(), name: "A" };
    const b = { ...createEmptyHouse(), name: "B" };
    const parsed = parseLibraryImport({
      v: 1,
      exportedAt: "2026-09-19T00:00:00.000Z",
      entries: [
        { id: a.id, model: a, meta: { name: "A" } },
        { id: b.id, model: b, meta: { name: "B" } },
      ],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.backup).toBe(true);
    expect(parsed.houses.map((row) => row.name)).toEqual(["A", "B"]);
  });

  it("skips broken backup rows and still restores the rest", () => {
    const house = { ...createEmptyHouse(), name: "Kept" };
    const parsed = parseLibraryImport({
      v: 1,
      entries: [{ model: { nope: true } }, { model: house }],
    });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.houses).toHaveLength(1);
    expect(parsed.houses[0]?.name).toBe("Kept");
  });

  it("rejects plans that are not Hearth houses", () => {
    const parsed = parseLibraryImport({ svg: "<svg/>" });
    expect(parsed.ok).toBe(false);
  });
});

describe("broughtInNotice", () => {
  it("names the count when more than one house came in", () => {
    expect(broughtInNotice(1)).toMatch(/as a copy/);
    expect(broughtInNotice(3)).toMatch(/3 houses/);
  });
});
