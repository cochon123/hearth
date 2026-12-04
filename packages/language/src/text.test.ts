import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { modelToDoc } from "./doc";
import { houseToText, textToHouse } from "./text";
import { TextError } from "./value";

const BENCH_HOUSES = path.resolve(__dirname, "../../../tools/bench/houses");

function roundTrips(house: HouseModel): string {
  const text = houseToText(house);
  expect(textToHouse(text)).toEqual(house);
  expect(houseToText(textToHouse(text))).toBe(text);
  return text;
}

function bigHouse(walls: number): HouseModel {
  const house = buildSampleHouse("2026-01-01T00:00:00.000Z");
  const level = house.levels[0]!;
  for (let i = 0; i < walls; i++) {
    const id = `wall_${(0x1000000000 + i * 7919).toString(16)}`;
    house.elements[id] = { id, kind: "wall", systemId: "architecture", levelId: level.id, a: { x: i * 100, y: 0 }, b: { x: i * 100 + 90, y: 0 }, thicknessMm: 100, heightMm: 2700, isLoadBearing: false, wallRole: "partition" };
  }
  return house;
}

describe("house text", () => {
  it("round-trips the sample house, and the text names every piece", () => {
    const house = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const text = roundTrips(house);
    for (const id of Object.keys(house.elements)) expect(text.includes(` ${id} `) || text.includes(`id="${id}"`)).toBe(true);
  });

  it("round-trips every house the bench starts from", () => {
    const files = readdirSync(BENCH_HOUSES).filter((f) => f.endsWith(".json"));
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const raw = JSON.parse(readFileSync(path.join(BENCH_HOUSES, file), "utf8")) as { model?: HouseModel } & HouseModel;
      roundTrips(raw.model ?? raw);
    }
  });

  it("loses nothing at 250 and at 1,500 walls, and lists every one", () => {
    for (const n of [250, 1500]) {
      const house = bigHouse(n);
      const text = roundTrips(house);
      expect(text.split("\n").filter((line) => line.startsWith("wall ")).length).toBe(Object.values(house.elements).filter((e) => e.kind === "wall").length);
    }
  });

  it("gives readable names that do not move when something else changes", () => {
    const house = bigHouse(30);
    const before = modelToDoc(house).pieces.map((p) => [p.id, p.handle] as const);
    const after = structuredClone(house);
    delete after.elements[Object.keys(after.elements).find((id) => id.startsWith("wall_"))!];
    const next = new Map(modelToDoc(after).pieces.map((p) => [p.id, p.handle] as const));
    for (const [id, handle] of before) if (next.has(id)) expect(next.get(id)).toBe(handle);
    expect(new Set(before.map(([, h]) => h)).size).toBe(before.length);
  });

  it("keeps odd values exactly: negative zero, quotes, line breaks, unicode, stray ids, empty lists", () => {
    const house = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const room = Object.values(house.elements).find((e) => e.kind === "room")!;
    Object.assign(room, { name: 'Cuisine "été"\nsecond line é #1 ☃', tags: [], notes: { empty: {}, zero: -0, big: 1e21, small: 5e-324, ids: ["nothing_here"] }, materialId: "oak" });
    const wall = Object.values(house.elements).find((e) => e.kind === "wall")!;
    Object.assign(wall, { name: "Oak", 'odd key"': 1 });
    house.settings = { ...house.settings, site: { soil: "clay" } } as never;
    const back = textToHouse(houseToText(house));
    expect(back).toEqual(house);
    expect(Object.is((back.elements[room.id] as unknown as { notes: { zero: number } }).notes.zero, -0)).toBe(true);
    expect(houseToText(back)).toBe(houseToText(house));
  });

  it("names a piece that has the same text as a catalogue code differently, so the two cannot be mistaken", () => {
    const house = buildSampleHouse("2026-01-01T00:00:00.000Z");
    const [first, second] = Object.values(house.elements).filter((e) => e.kind === "room");
    Object.assign(first!, { materialId: "oak" });
    Object.assign(second!, { name: "Oak" });
    const text = roundTrips(house);
    expect(text).toContain('materialId="oak"');
  });

  it("says which line is wrong", () => {
    const text = houseToText(buildSampleHouse("2026-01-01T00:00:00.000Z")).replace("heightMm=2700", "heightMm=");
    expect(() => textToHouse(text)).toThrow(TextError);
    expect(() => textToHouse(text)).toThrow(/Line \d+, column \d+/);
  });
});
