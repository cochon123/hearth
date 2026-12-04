import { describe, expect, it } from "vitest";
import { patchBetween, type Doc } from "@hearth/model";
import { compileFull, compileIncremental } from "./compile";
import { grid } from "./testing";

/** A grid of rooms with two registers, a duct that feeds them through a branch, a thermostat in a zone, and a cable and a duct laid out in the open. */
function heating(): Doc {
  const doc = structuredClone(grid(2, false).head);
  const space = Object.values(doc.spaces).find((s) => s.storey === "s0")!;
  const fit = (id: string, kind: string, at: { x: number; y: number }, numbers: Record<string, number> = {}, extra: object = {}) => {
    doc.fittings[id] = { id, system: "hvac", kind, storey: "s0", at, rotation: 0, elevation: 0, width: 3000, depth: 1500, numbers, ...extra } as never;
  };
  fit("sup1", "supply-floor", { x: 20000, y: 20000 }, { cfm: 120 });
  fit("sup2", "supply-floor", { x: 60000, y: 20000 }, { cfm: 80 });
  fit("ahu", "air-handler", { x: 20000, y: 40000 }, { "capacity-w": 9000 });
  fit("stat", "thermostat", { x: 40000, y: 0 }, {}, { zone: "z" });
  const line = (id: string, path: { x: number; y: number }[], width: number, height: number, extra: object = {}) => {
    doc.lines[id] = { id, storey: "s0", system: "hvac", kind: "supply-branch", path, elevation: 24000, width, height, material: "sheet-metal", numbers: {}, ...extra } as never;
  };
  line("trunk", [{ x: 20000, y: 40000 }, { x: 20000, y: 20000 }], 2000, 0, { kind: "supply-trunk", from: { fitting: "ahu" }, to: { line: "b1" } });
  line("b1", [{ x: 20000, y: 20000 }, { x: 60000, y: 20000 }], 1000, 0, { to: { fitting: "sup2" } });
  line("b2", [{ x: 20000, y: 20000 }, { x: 20000, y: 21000 }], 1000, 0, { from: { line: "trunk" }, to: { fitting: "sup1" } });
  doc.zones.z = { id: "z", name: "Main", spaces: [space.id] } as never;
  return doc;
}

describe("the compiled heating analyses", () => {
  it("loads every room and the house from the rooms, the outside edges and the windows", () => {
    const hvac = compileFull(heating()).building.hvac;
    expect(hvac.rooms.length).toBeGreaterThan(0);
    expect(hvac.rooms.every((r) => Number.isInteger(r.cooling) && Number.isInteger(r.heating) && Number.isInteger(r.area))).toBe(true);
    expect(hvac.cooling).toBe(hvac.rooms.reduce((s, r) => s + r.cooling, 0));
    expect(hvac.cooling).toBeGreaterThan(0);
  });

  it("walks the duct graph for the air each duct carries and sizes it by its section", () => {
    const hvac = compileFull(heating()).building.hvac;
    const duct = (id: string) => hvac.ducts.find((d) => d.line === id)!;
    // the trunk feeds b1 (80) and, as the duct b2 starts from it, b2 (120)
    expect(duct("trunk").demand).toBe(200);
    expect(duct("b1").demand).toBe(80);
    expect(duct("b2").demand).toBe(120);
    expect(duct("trunk").capacity).toBeGreaterThan(0);
    expect(duct("b1").length).toBe(40000);
  });

  it("names the thermostats of each zone", () => {
    const zone = compileFull(heating()).building.hvac.zones[0]!;
    expect(zone.thermostats).toEqual(["stat"]);
    expect(zone.storey).toBe("s0");
  });

  it("keeps the analyses when only a wall finish or a name changes, and makes them again when a register moves", () => {
    const first = heating(), a = compileFull(first);
    const finished = structuredClone(first);
    Object.values(finished.walls)[0]!.finishes = { left: { material: "paint-white" } } as never;
    const b = compileIncremental(a, finished, patchBetween(first, finished));
    expect(b.building.hvac).toBe(a.building.hvac);
    expect(b.building.routes).toBe(a.building.routes);
    expect(b.rebuilt).not.toContain("hvac/building");
    expect(b.rebuilt).not.toContain("routes/building");
    const moved = structuredClone(first);
    moved.fittings.sup1!.numbers = { cfm: 300 } as never;
    const c = compileIncremental(a, moved, patchBetween(first, moved));
    expect(c.rebuilt).toContain("hvac/building");
    expect(c.building.hvac.ducts.find((d) => d.line === "trunk")!.demand).toBe(380);
    expect(c.building).toEqual(compileFull(moved).building);
  });
});

describe("the compiled walk of the runs", () => {
  it("finds a duct laid out in the open and one inside the outside wall, and leaves a clean run out", () => {
    const doc = heating();
    doc.lines.out = { id: "out", storey: "s0", system: "hvac", kind: "supply-branch", path: [{ x: 20000, y: 30000 }, { x: 20000, y: -60000 }, { x: 60000, y: -60000 }, { x: 60000, y: 30000 }], elevation: 24000, width: 1500, height: 0, material: "sheet-metal", numbers: {} } as never;
    const routes = compileFull(doc).building.routes;
    const out = routes.runs.find((r) => r.run === "out");
    expect(out?.flags.map((f) => f.kind)).toContain("outside");
    expect(out?.trade).toBe("duct");
    expect(routes.runs.find((r) => r.run === "b1")).toBeUndefined();
  });

  it("says which findings laying a run out again would clear: a duct out in the open can be brought in, one with both ends outside cannot", () => {
    const doc = heating();
    doc.lines.out = { id: "out", storey: "s0", system: "hvac", kind: "supply-branch", path: [{ x: 20000, y: 30000 }, { x: 20000, y: -60000 }, { x: 60000, y: -60000 }, { x: 60000, y: 30000 }], elevation: 24000, width: 1500, height: 0, material: "sheet-metal", numbers: {} } as never;
    doc.lines.away = { id: "away", storey: "s0", system: "hvac", kind: "supply-branch", path: [{ x: -300000, y: -300000 }, { x: -300000, y: -200000 }], elevation: 24000, width: 1500, height: 0, material: "sheet-metal", numbers: {} } as never;
    const routes = compileFull(doc).building.routes;
    expect(routes.runs.find((r) => r.run === "out")?.clears).toContain("outside");
    const away = routes.runs.find((r) => r.run === "away");
    expect(away?.flags.map((f) => f.kind)).toContain("outside");
    expect(away?.clears).toEqual([]);
  });
});
