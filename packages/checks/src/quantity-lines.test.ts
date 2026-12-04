/**
 * The material list of a house, read off the compiler's building: what each system's lines count, against the building's own numbers (its walls, rooms, pipes, fittings and lines added up here, not by the
 * takeoff), and the prices the build sheet totals. The old lists were counted off the house shape, system by system; these are the tests that were written for them, asked of the building's.
 */
import { describe, expect, it } from "vitest";
import type { RoomType } from "@hearth/engine/src/core/model/defaults";
import type { HouseElement, RoomElement, WallElement } from "@hearth/engine/src/core/model/elements";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { ARCH_RATES_USD, windowUnitCostUsd } from "@hearth/engine/src/systems/architecture/rates";
import { priceBuildSheet } from "@hearth/engine/src/systems/build-sheet/aggregate";
import { BOX_COST_USD, DEVICE_SPECS, WIRE_WASTE } from "@hearth/engine/src/systems/electrical/catalog";
import { finishMaterial } from "@hearth/engine/src/systems/finishes/catalog";
import { FIXTURE_COST_USD } from "@hearth/engine/src/systems/plumbing/catalog";
import { UNIT_COST_USD } from "@hearth/engine/src/systems/hvac/catalog";
import { buildSampleHouse } from "@hearth/engine/src/systems/sample";
import { buildingOfDoc, quantityLines, sourceOf } from "./index";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));
const sample = buildSampleHouse("2026-01-01T00:00:00.000Z");
const lines = quantityLines(sample);
const building = buildingOfDoc(sourceOf(sample)!.doc);
const line = (id: string) => lines.find((l) => l.id === id);
const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
const pathLength = (path: { x: number; y: number }[]) => sum(path.slice(1).map((p, i) => Math.hypot(p.x - path[i]!.x, p.y - path[i]!.y)));

/** A walled box with one room, as the finishes tests drew it. */
function box(roomType: RoomType = "bedroom"): { model: HouseModel; levelId: string } {
  const empty = createEmptyHouse("2026-01-01T00:00:00.000Z");
  const levelId = empty.levels[0]!.id;
  const wall = (id: string, a: { x: number; y: number }, b: { x: number; y: number }): WallElement => ({ id, kind: "wall", systemId: "architecture", levelId, a, b, thicknessMm: 200, heightMm: 2700, isLoadBearing: true, wallRole: "external" });
  const room: RoomElement = { id: "room_1", kind: "room", systemId: "architecture", levelId, name: "Room", roomType, polygon: [{ x: 100, y: 100 }, { x: 3900, y: 100 }, { x: 3900, y: 2900 }, { x: 100, y: 2900 }] };
  const elements: Record<string, HouseElement> = {
    wall_n: wall("wall_n", { x: 0, y: 0 }, { x: 4000, y: 0 }),
    wall_e: wall("wall_e", { x: 4000, y: 0 }, { x: 4000, y: 3000 }),
    wall_s: wall("wall_s", { x: 4000, y: 3000 }, { x: 0, y: 3000 }),
    wall_w: wall("wall_w", { x: 0, y: 3000 }, { x: 0, y: 0 }),
    room_1: room,
  };
  return { model: { ...empty, elements }, levelId };
}

describe("the material list of a house is the building's", () => {
  it("is made once for each shape, and every line is priced once", () => {
    expect(quantityLines(sample)).toBe(lines);
    expect(lines.length).toBeGreaterThan(50);
    expect(lines.some((l) => l.unit === "USD")).toBe(false);
    // a line is priced at its own rate, or listed and priced elsewhere; ids are unique
    expect(lines.filter((l) => l.priced !== false).every((l) => typeof l.unitCostUsd === "number" && l.unitCostUsd > 0)).toBe(true);
    expect(new Set(lines.map((l) => l.id)).size).toBe(lines.length);
    // every element a line names is an element of the shape
    for (const l of lines) for (const id of l.elementIds) expect(sample.elements[id], `${l.id}: ${id}`).toBeDefined();
  });

  it("measures walls by the faces of their solids, net of their openings: the outside face of an outside wall, half of both faces of an inside one", () => {
    const outside = new Set(building.outside);
    const faces = (wallId: string, facing: "room" | "outside") => {
      const wall = building.walls.find((w) => w.wall === wallId)!;
      const [a, b] = wall.axis;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
      let area = 0;
      for (const piece of wall.pieces) {
        for (let i = 0; i < piece.ring.length; i++) {
          const p = piece.ring[i]!, q = piece.ring[(i + 1) % piece.ring.length]!;
          const ex = q.x - p.x, ey = q.y - p.y, l = Math.hypot(ex, ey);
          if (l < 1 || Math.abs(ex * dy - ey * dx) / l > 1e-3) continue;
          const mid = { x: (p.x + q.x) / 2 - a.x, y: (p.y + q.y) / 2 - a.y };
          const side = mid.x * -dy + mid.y * dx >= 0 ? 1 : -1;
          const probe = { x: (p.x + q.x) / 2 + -dy * side * 100, y: (p.y + q.y) / 2 + dx * side * 100 };
          const inside = building.rooms.some((r) => r.part === "own" && r.storey === wall.storey && ringHolds(r.ring, probe));
          if ((inside ? "room" : "outside") === facing) area += l * (piece.z1 - piece.z0);
        }
      }
      return area / 1e8;
    };
    const ext = building.walls.filter((w) => outside.has(w.wall));
    const exterior = line("arch.qty.walls.ext.area")!;
    expect(exterior.unit).toBe("m²");
    expect(exterior.unitCostUsd).toBe(ARCH_RATES_USD.externalWallM2);
    expect(exterior.quantity).toBeGreaterThan(0);
    // (within what rounding to a tenth of a square metre and the sky-open spaces allow)
    expect(Math.abs(exterior.quantity - sum(ext.map((w) => faces(w.wall, "outside") || (faces(w.wall, "room") + faces(w.wall, "outside")) / 2)))).toBeLessThan(Math.max(5, exterior.quantity * 0.05));
    expect(line("arch.qty.walls.int.area")!.unitCostUsd).toBe(ARCH_RATES_USD.internalWallM2);
  });

  it("counts every door and window the building cuts, never bills a cased opening as a door, and groups windows by size priced by glazed area", () => {
    const openings = building.walls.flatMap((w) => w.openings);
    expect(sum(lines.filter((l) => l.kind === "door").map((l) => l.quantity))).toBe(openings.filter((o) => o.kind === "door").length);
    expect(sum(lines.filter((l) => l.kind === "window").map((l) => l.quantity))).toBe(openings.filter((o) => o.kind === "window").length);
    const cased = line("arch.qty.doors.opening");
    if (cased) expect(cased.unitCostUsd).toBeLessThan(ARCH_RATES_USD.door.single);
    expect(windowUnitCostUsd({ widthMm: 2000, heightMm: 1500 })).toBeGreaterThan(windowUnitCostUsd({ widthMm: 600, heightMm: 600 }));
    for (const l of lines.filter((x) => x.kind === "window")) {
      const [, w, h] = /(\d+)x(\d+)$/.exec(l.id)!.map(Number);
      expect(l.unitCostUsd).toBe(windowUnitCostUsd({ widthMm: w!, heightMm: h! }));
    }
  });

  it("counts one flight for each stair the building made, a floor for each storey with rooms, and a roof for each roof", () => {
    expect(line("arch.qty.stairs")?.quantity).toBe(building.stairs.length);
    for (const storey of building.storeys) {
      const area = sum(building.rooms.filter((r) => r.part === "own" && r.storey === storey.id && !building.labels.some((l) => l.space === r.space && l.use === "stair")).map((r) => Math.abs(r.area2) / 2 / 1e8));
      const floor = lines.find((l) => l.id.startsWith("arch.qty.floor.") && l.label.startsWith(`${storey.name}:`));
      if (area > 0) expect(floor?.quantity).toBeCloseTo(area, 0);
    }
    expect(lines.filter((l) => l.kind === "roof").length).toBe(building.roofs.length);
  });

  it("totals a foundation under the outside walls of the lowest storey, in metres", () => {
    const foundation = line("arch.qty.foundation")!;
    expect(foundation.unit).toBe("m");
    expect(foundation.unitCostUsd).toBe(ARCH_RATES_USD.foundationM);
    expect(foundation.quantity).toBeGreaterThan(10);
  });
});

describe("the trades' lines are the building's pipes, fixtures, fittings and lines", () => {
  it("rolls up pipe length by what it carries, its material and size, fixtures by kind, stacks, elbows and tees", () => {
    const metres = sum(lines.filter((l) => l.kind === "plumbing.run").map((l) => l.quantity));
    expect(metres).toBeCloseTo(sum(building.pipes.map((p) => p.length / 1e4)), 0);
    expect(sum(lines.filter((l) => l.kind === "plumbing.fixture").map((l) => l.quantity))).toBe(building.fixtures.length);
    expect(line("plumb.qty.fixture.toilet")?.unitCostUsd).toBe(FIXTURE_COST_USD.toilet);
    expect(line("plumb.qty.elbows")?.quantity).toBe(sum(building.pipes.map((p) => Math.max(0, p.path.length - 2))));
    expect(line("plumb.qty.tees")?.quantity).toBeGreaterThan(0);
    // a stack that runs through two storeys is two stacks to fit
    expect(line("plumb.qty.stacks")?.quantity).toBe(sum(building.stacks.map((k) => Math.max(1, k.storeys.length))));
  });

  it("pluralizes lavatories", () => {
    const lavatory = line("plumb.qty.fixture.lavatory");
    expect(lavatory!.quantity).toBeGreaterThan(1);
    expect(lavatory!.label).toMatch(/^Lavatories/);
  });

  it("counts devices by type, boxes, breakers by circuit and panels, and adds 10 % to the cable", () => {
    const devices = building.fittings.filter((f) => f.system === "electrical" && f.kind !== "panel");
    expect(line("elec.qty.device.receptacle")?.quantity).toBe(devices.filter((d) => d.kind === "receptacle").length);
    expect(line("elec.qty.device.receptacle")?.unitCostUsd).toBe(DEVICE_SPECS.receptacle.unitCostUsd);
    expect(line("elec.qty.boxes")).toMatchObject({ quantity: devices.length, unitCostUsd: BOX_COST_USD });
    expect(sum(lines.filter((l) => l.kind === "electrical.circuit").map((l) => l.quantity))).toBe(building.electrical.circuits.length);
    expect(lines.filter((l) => l.kind === "electrical.panel").length).toBe(building.fittings.filter((f) => f.kind === "panel").length);
    const cable = sum(building.lines.filter((l) => l.system === "electrical").map((l) => pathLength(l.path) / 1e4));
    expect(sum(lines.filter((l) => l.kind === "electrical.wire-run").map((l) => l.quantity))).toBeCloseTo(cable * WIRE_WASTE, 0);
  });

  it("rolls up duct metres by type, size and material with their catalogue prices, and counts registers, equipment and thermostats", () => {
    const ducts = building.lines.filter((l) => l.system === "hvac");
    expect(sum(lines.filter((l) => l.kind === "hvac.duct" && l.unit === "m").map((l) => l.quantity))).toBeCloseTo(sum(ducts.map((d) => pathLength(d.path) / 1e4)), 0);
    const sheet = lines.find((l) => l.id.startsWith("hvac.qty.duct.") && l.id.endsWith("sheet-metal"));
    if (sheet) expect(sheet.unitCostUsd).toBe(UNIT_COST_USD.ductM["sheet-metal"]);
    expect(sum(lines.filter((l) => l.kind === "hvac.register").map((l) => l.quantity))).toBe(building.fittings.filter((f) => f.system === "hvac" && f.kind.includes("-") && /^(supply|return)-/.test(f.kind)).length);
    expect(line("hvac.qty.thermostat")?.quantity).toBe(building.fittings.filter((f) => f.kind === "thermostat").length);
  });

  it("counts every piece of furniture in the catalogue", () => {
    expect(sum(lines.filter((l) => l.kind === "furnishings.object").map((l) => l.quantity))).toBe(building.furniture.length);
  });

  it("lists the walls the building must have carry load, and the beams and posts, with their prices", () => {
    expect(line("struct.qty.lb-walls")).toMatchObject({ priced: false, unit: "m" });
    if (building.beams.length > 0) expect(line("struct.qty.beams")?.quantity).toBeGreaterThan(0);
    if (building.posts.length > 0) expect(line("struct.qty.posts")?.quantity).toBe(building.posts.length);
  });
});

describe("the finish schedule", () => {
  it("measures faces, floors and ceilings, and prices only what the walls do not already include", () => {
    const { model } = box();
    const made = quantityLines(model);
    const floor = made.find((l) => l.id === "finishes.qty.floor.wood-oak");
    const ceiling = made.find((l) => l.id === "finishes.qty.ceiling.paint-matte");
    const inside = made.find((l) => l.id === "finishes.qty.wall.paint-matte");
    const outside = made.find((l) => l.id === "finishes.qty.wall.render-smooth");
    expect(floor).toMatchObject({ quantity: 10.6, unit: "m²", unitCostUsd: finishMaterial("wood-oak").costPerM2Usd, priced: false });
    expect(ceiling).toMatchObject({ quantity: 10.6, unitCostUsd: finishMaterial("paint-matte").costPerM2Usd });
    expect(ceiling?.priced).not.toBe(false);
    expect(inside?.priced).toBe(false);
    expect(outside?.priced).toBe(false);
    // The faces of the walls' solids, 2.7 m high: the room's face is 3.8 x 2.8 m inside the 200 mm walls (13.2 m round), and the outside face is 4.2 x 3.2 m (14.8 m round).
    // (The old list counted the centreline, 14 m, for both: 37.8 m².)
    expect(inside!.quantity).toBe(35.6);
    expect(outside!.quantity).toBe(40);
    expect(made.some((l) => l.id.startsWith("finishes.upgrade"))).toBe(false);

    const marble = reduce(model, { type: "finishes.set", payload: { hostId: "room_1", surface: "floor", materialId: "marble" } });
    const upgrade = quantityLines(marble).find((l) => l.id.startsWith("finishes.upgrade.floor.marble"));
    expect(upgrade).toMatchObject({ quantity: 10.6, unitCostUsd: finishMaterial("marble").costPerM2Usd - finishMaterial("wood-oak").costPerM2Usd });
    expect(upgrade?.priced).not.toBe(false);
  });

  it("subtracts a window from the wall face it is cut in", () => {
    const { model, levelId } = box();
    const windowed = { ...model, elements: { ...model.elements, win_1: { id: "win_1", kind: "window", systemId: "architecture", levelId, wallId: "wall_n", offsetMm: 1000, widthMm: 1200, heightMm: 1200, sillHeightMm: 900 } as unknown as HouseElement } };
    const before = quantityLines(model).find((l) => l.id === "finishes.qty.wall.paint-matte")!.quantity;
    const after = quantityLines(windowed).find((l) => l.id === "finishes.qty.wall.paint-matte")!.quantity;
    expect(before - after).toBeCloseTo(1.2 * 1.2, 1);
  });

  it("does not drop what a chosen finish covers: a chosen ceiling colour is the same area", () => {
    const { model } = box();
    const painted = reduce(model, { type: "finishes.set", payload: { hostId: "room_1", surface: "ceiling", materialId: "paint-matte", color: "#87ceeb" } });
    expect(quantityLines(painted).find((l) => l.id === "finishes.qty.ceiling.paint-matte")?.quantity).toBe(10.6);
  });
});

describe("the build sheet's price of the building's list", () => {
  it("totals what is priced, lists what is not, and adds the contingency", () => {
    const rollup = priceBuildSheet(lines, {}, 10, { currency: "USD" });
    const priced = lines.filter((l) => l.priced !== false);
    expect(rollup.subtotal).toBeCloseTo(sum(priced.map((l) => l.quantity * (l.unitCostUsd ?? 0))), -1);
    expect(rollup.grandTotal).toBeCloseTo(rollup.subtotal * 1.1, 0);
    expect(rollup.priced.filter((p) => p.reference).every((p) => p.total === 0)).toBe(true);
  });

  it("is the same on the same house, whichever way it is asked for", () => {
    const again = quantityLines(createSampleHouse("2026-01-01T00:00:00.000Z"));
    const other = quantityLines(createSampleHouse("2026-01-01T00:00:00.000Z"));
    expect(other.map((l) => [l.id, l.quantity])).toEqual(again.map((l) => [l.id, l.quantity]));
  });
});

function ringHolds(ring: readonly { x: number; y: number }[], p: { x: number; y: number }): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

describe("a finish line names the finishes somebody chose, as the shape draws them", () => {
  it("names the finish element of a floor and of a ceiling chosen, beside the room", () => {
    const { model } = box();
    const chosen = reduce(reduce(model, { type: "finishes.set", payload: { hostId: "room_1", surface: "floor", materialId: "marble" } }), { type: "finishes.set", payload: { hostId: "room_1", surface: "ceiling", materialId: "plaster-lime" } });
    const finish = (surface: string) => Object.values(chosen.elements).find((e) => e.kind === "finishes.finish" && (e as { hostId: string; surface: string }).hostId === "room_1" && (e as { surface: string }).surface === surface)!.id;
    const made = quantityLines(chosen);
    expect(made.find((l) => l.id === "finishes.qty.floor.marble")!.elementIds).toEqual(["room_1", finish("floor")]);
    expect(made.find((l) => l.id === "finishes.qty.ceiling.plaster-lime")!.elementIds).toEqual(["room_1", finish("ceiling")]);
    // what nobody chose is the room's alone
    expect(made.find((l) => l.id === "finishes.qty.wall.paint-matte")!.elementIds.some((id) => chosen.elements[id]?.kind === "finishes.finish")).toBe(false);
  });
});

describe("a space open to the sky has no ceiling, no floor structure and no interior floor", () => {
  it("is paved, and the paving is priced in full; its ceiling and its slab are not on the list", async () => {
    const { loadDoc } = await import("@hearth/compiler/testing");
    const { compile } = await import("@hearth/compiler");
    const { quantityLinesOf } = await import("./quantity-lines");
    const b = compile(loadDoc("courtyard"));
    const sky = b.labels.filter((l) => l.intent === "open-to-sky").map((l) => l.space);
    expect(sky.length).toBeGreaterThan(0);
    // the building says what is on the courtyard: paving, and nothing above it
    for (const space of sky) {
      expect(b.finishes.surfaces.filter((s) => s.host === space && s.surface === "ceiling"), space).toEqual([]);
      expect(b.finishes.surfaces.find((s) => s.host === space && s.surface === "floor")?.material, space).toBe("concrete-polished");
    }
    const lines = quantityLinesOf(b, { back: (id) => id, has: () => true, stacks: () => [], finish: () => undefined });
    const skyArea = b.rooms.filter((r) => r.part === "own" && sky.includes(r.space)).reduce((n, r) => n + Math.abs(r.area2) / 2 / 1e8, 0);
    const inside = b.rooms.filter((r) => r.part === "own" && !sky.includes(r.space) && !b.labels.some((l) => l.space === r.space && l.use === "stair")).reduce((n, r) => n + Math.abs(r.area2) / 2 / 1e8, 0);
    // the floor lines are the rooms under cover, not the court
    expect(lines.filter((l) => l.id.startsWith("arch.qty.floor.")).reduce((n, l) => n + l.quantity, 0)).toBeCloseTo(inside, 0);
    // the ceilings are the rooms under cover too
    const ceilings = lines.filter((l) => l.id.startsWith("finishes.qty.ceiling.")).reduce((n, l) => n + l.quantity, 0);
    expect(ceilings).toBeCloseTo(inside, 0);
    // and the paving of the court is priced, in full, by itself
    const paving = lines.find((l) => l.id === "finishes.qty.floor.concrete-polished")!;
    expect(paving.quantity).toBeGreaterThanOrEqual(Math.floor(skyArea * 10) / 10 - 0.1);
    expect(paving.priced).not.toBe(false);
    expect(paving.unitCostUsd).toBe(finishMaterial("concrete-polished").costPerM2Usd);
  });
});
