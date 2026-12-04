/**
 * Where an opening goes when a wall is split under it: the importer and the step translation place it through `fitOpening`, and neither leaves it out where it can be kept.
 */
import { describe, expect, it } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { checkEverything } from "../index";
import { fitOpening } from "./opening-fit";
import { importHouse } from "./import";
import { checkShadow, shadowStep, startShadow, type Shadow } from "./shadow";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));
const AT = "2026-01-01T00:00:00.000Z";

describe("fitOpening", () => {
  it("leaves an opening that is on its piece where it is", () => {
    expect(fitOpening(500, 1200, 4000)).toEqual({ from: 500, moved: 0 });
    expect(fitOpening(0, 4000, 4000)).toEqual({ from: 0, moved: 0 });
  });

  it("moves one that runs past an end onto the piece, the same size, however far", () => {
    expect(fitOpening(-500, 1200, 4000)).toEqual({ from: 0, moved: 500 });
    expect(fitOpening(3500, 1200, 4000)).toEqual({ from: 2800, moved: 700 });
    // 1300 mm over (the ten-storey's windows on a 4 m piece): the old rule left these out
    expect(fitOpening(25000, 28000, 40000)).toEqual({ from: 12000, moved: 13000 });
  });

  it("leaves out one that is wider than its piece: an opening is never made narrower", () => {
    expect(fitOpening(0, 9000, 8000)).toBeNull();
  });

  it("keeps a moved opening clear of the wall that meets the end it is moved to", () => {
    // the end at 40000 has a partition 1000 thick meeting it: its solid reaches 500 along the piece
    expect(fitOpening(25000, 28000, 40000, { start: 0, end: 500 })).toEqual({ from: 11500, moved: 13500 });
    expect(fitOpening(-5000, 12000, 40000, { start: 500, end: 0 })).toEqual({ from: 500, moved: 5500 });
  });

  it("leaves out a moved opening that fits the piece but not between the walls that meet its ends", () => {
    expect(fitOpening(25000, 39500, 40000, { start: 500, end: 500 })).toBeNull();
  });

  it("does not move an opening that is already on its piece, whatever stands at its ends", () => {
    expect(fitOpening(0, 4000, 40000, { start: 500, end: 500 })).toEqual({ from: 0, moved: 0 });
  });
});

/** How far along a piece its end is taken by the solid of the walls that meet it there (half their thickness), from the document. */
function solidAtEnd(doc: import("../schema/shapes").Doc, piece: string, end: "a" | "b"): number {
  const w = doc.walls[piece]!;
  const node = w[end];
  const at = (n: string) => doc.nodes[n]!.at;
  const dir = { x: at(w.b).x - at(w.a).x, y: at(w.b).y - at(w.a).y };
  let reach = 0;
  for (const [id, other] of Object.entries(doc.walls)) {
    if (id === piece || (other.a !== node && other.b !== node)) continue;
    const far = other.a === node ? other.b : other.a;
    const v = { x: at(far).x - at(node).x, y: at(far).y - at(node).y };
    // a wall that carries on straight is not a solid end
    if (Math.abs(v.x * dir.y - v.y * dir.x) < 1e-6 * Math.hypot(v.x, v.y) * Math.hypot(dir.x, dir.y)) continue;
    reach = Math.max(reach, doc.wallTypes[other.type]!.thickness / 2);
  }
  return reach;
}

/** An 8 m by 6 m ring of walls, as the assistant makes a new house. */
function ring(): { house: HouseModel; level: string } {
  let house = createEmptyHouse(AT);
  const level = house.levels[0]!.id;
  const corners = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
  corners.forEach((a, i) => {
    house = reduce(house, { type: "architecture.addWall", payload: { id: `w${i}`, levelId: level, a, b: corners[(i + 1) % 4]! } } as Command);
  });
  return { house, level };
}
const window_ = (level: string, id: string, offsetMm: number, widthMm: number): Command => ({ type: "architecture.addWindow", payload: { id, levelId: level, wallId: "w0", offsetMm, widthMm } }) as Command;
const partition = (level: string, x: number): Command => ({ type: "architecture.addWall", payload: { id: "p", levelId: level, a: { x, y: 0 }, b: { x, y: 6000 } } }) as Command;

describe("a window across the place another wall meets its wall", () => {
  it("is kept by the importer, moved onto the piece that holds its centre, with the move listed", () => {
    // the old house let this stand: a window 1300 mm into the next piece. (Made by the reducer without the partition, then the partition added to the data: the old reducer refuses it the other way.)
    const start = ring();
    let house = reduce(start.house, window_(start.level, "win", 2500, 2800));
    house = reduce(house, partition(start.level, 4000));
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(checkEverything(r.history.head)).toEqual([]);
    expect(r.ids.openings.has("win")).toBe(true);
    const o = Object.values(r.history.head.openings)[0]!;
    expect(o.to - o.from).toBe(28000);
    const loss = r.history.losses.find((l) => l.code === "opening.clamped");
    expect(loss?.detail).toMatch(/moved onto it/);
    expect(r.history.losses.some((l) => l.code === "opening.dropped")).toBe(false);
  });

  it("is kept clear of the partition's solid: its glass does not run into the junction's end", () => {
    const start = ring();
    let house = reduce(start.house, window_(start.level, "win", 2500, 2800));
    house = reduce(house, partition(start.level, 4000));
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const doc = r.history.head;
    const o = Object.values(doc.openings)[0]!;
    const piece = doc.walls[o.wall]!;
    const length = Math.hypot(doc.nodes[piece.b]!.at.x - doc.nodes[piece.a]!.at.x, doc.nodes[piece.b]!.at.y - doc.nodes[piece.a]!.at.y);
    const solid = Math.max(solidAtEnd(doc, o.wall, "a"), solidAtEnd(doc, o.wall, "b"));
    expect(solid).toBeGreaterThan(0);
    expect(o.to).toBeLessThanOrEqual(Math.round(length) - solidAtEnd(doc, o.wall, "b"));
    expect(o.from).toBeGreaterThanOrEqual(solidAtEnd(doc, o.wall, "a"));
  });

  it("is left out, and listed, where it is wider than every piece it could stand on", () => {
    const start = ring();
    let house = reduce(start.house, window_(start.level, "wide", 500, 7000));
    house = reduce(house, partition(start.level, 4000));
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.ids.openings.has("wide")).toBe(false);
    expect(r.history.losses.find((l) => l.code === "opening.dropped")?.detail).toMatch(/does not fit its wall/);
  });
});

describe("a window the assistant places, and a wall it draws through it afterwards", () => {
  function follow(live: HouseModel, shadow: Shadow, command: Command) {
    const after = reduce(live, command);
    const res = shadowStep(shadow, live, [command], after, { at: AT });
    if (!res.shadow) throw new Error("the shadow ended");
    return { live: after, shadow: res.shadow, record: res.record };
  }

  for (const [label, offset, width] of [["500 mm into the next piece", 3500, 1200], ["1300 mm into it", 2500, 2800]] as const) {
    it(`keeps the window when the partition falls ${label}, moved onto its piece (it used to vanish from the new model)`, () => {
      const start = ring();
      let live = reduce(start.house, window_(start.level, "win", offset, width));
      let shadow = startShadow(live)!;
      const r = follow(live, shadow, partition(start.level, 4000));
      live = r.live;
      shadow = r.shadow;
      expect(r.record.dropped ?? 0).toBe(0);
      expect(Object.keys(shadow.history.head.openings)).toHaveLength(1);
      expect([...shadow.ids.openings.keys()]).toEqual(["win"]);
      expect(checkShadow(shadow, live)).toEqual([]);
    });
  }

  it("records the move as a loss, as a fresh import does, and keeps the window clear of the partition's solid", () => {
    const start = ring();
    const live = reduce(start.house, window_(start.level, "win", 2500, 2800));
    const r = follow(live, startShadow(live)!, partition(start.level, 4000));
    const doc = r.shadow.history.head;
    const loss = r.shadow.history.losses.find((l) => l.code === "opening.clamped" && l.at === "elements/win");
    expect(loss?.detail).toMatch(/1300 mm past the end of its wall; moved onto it|\d+ mm past the end of its wall; moved onto it/);
    // the same loss a fresh import of the same house makes
    const fresh = importHouse(r.live, { snapMm: 60 });
    expect(fresh.ok && fresh.history.losses.filter((l) => l.code === "opening.clamped").map((l) => l.at)).toEqual(r.shadow.history.losses.filter((l) => l.code === "opening.clamped").map((l) => l.at));
    const o = Object.values(doc.openings)[0]!;
    const piece = doc.walls[o.wall]!;
    const length = Math.hypot(doc.nodes[piece.b]!.at.x - doc.nodes[piece.a]!.at.x, doc.nodes[piece.b]!.at.y - doc.nodes[piece.a]!.at.y);
    expect(solidAtEnd(doc, o.wall, "b")).toBeGreaterThan(0);
    expect(o.to).toBeLessThanOrEqual(Math.round(length) - solidAtEnd(doc, o.wall, "b"));
  });
});
