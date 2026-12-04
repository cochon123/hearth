/**
 * The search for walls that must bear tries every candidate against the same strips of the floor above and of the roof; what a strip carries does not depend on the wall tried, so it is worked
 * out once. A house of a hundred or so walls on two storeys used to take seconds to import (3.8 s to derive the shape, 5.7 s to import, for one 233-element house of this laptop's); it takes a
 * fraction of that.
 */
import { describe, expect, it } from "vitest";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { analyzeFraming } from "@hearth/engine/src/core/structure/framing";
import { importHouse, toEngine } from "./adapter";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;

/**
 * A large two-storey house (60 m by 37 m) cut into rooms of 7.5 m: every room is over the joist limit, so the search for walls that must bear goes on for many steps, trying every candidate wall
 * against every strip of every room, and each strip of the floor below is cut by every room of the floor above. This is the shape of the slowest house of this laptop.
 */
function grid(cols: number, rows: number): HouseModel {
  let h = createEmptyHouse("2026-01-01T00:00:00.000Z");
  h = reduce(h, { type: "level.add", payload: { level: { id: "up", name: "Upper", elevationMm: 2700, heightMm: 2700, order: 1 } } } as Command);
  if (h.levels.length !== 2) throw new Error("the upper storey was not made");
  const cell = 7500;
  for (const level of [h.levels[0]!.id, "up"]) {
    for (let i = 0; i <= cols; i++) h = reduce(h, { type: "architecture.addWall", payload: { id: `${level}-v${i}`, levelId: level, a: { x: i * cell, y: 0 }, b: { x: i * cell, y: rows * cell }, thicknessMm: i === 0 || i === cols ? 300 : 120 } });
    for (let j = 0; j <= rows; j++) h = reduce(h, { type: "architecture.addWall", payload: { id: `${level}-h${j}`, levelId: level, a: { x: 0, y: j * cell }, b: { x: cols * cell, y: j * cell }, thicknessMm: j === 0 || j === rows ? 300 : 120 } });
  }
  return h;
}

describe("the span search does the work of a strip once", () => {
  it("derives the shape of a 160-room house, and runs the engine's framing on it, in a fraction of the time the repeated strips cost (main: about 1,300 ms; here about 300 ms)", () => {
    const house = grid(16, 10);
    const r = importHouse(house, { snapMm: 60 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t0 = performance.now();
    const shape = toEngine(r.history.head, { stamp: house.createdAt, id: house.id });
    const deriveMs = performance.now() - t0;
    const t1 = performance.now();
    analyzeFraming(shape);
    const framingMs = performance.now() - t1;
    process.stdout.write(`grid house: derive ${Math.round(deriveMs)} ms, framing ${Math.round(framingMs)} ms\n`);
    // (the bound sits between the two, with room for a busy machine on either side)
    expect(deriveMs + framingMs).toBeLessThan(800);
  });
});
