/** Regression tests from the review of #172: return air is counted from its feeders, no algorithm reads a room's name, and a floor opening is a compiled slab opening. */
import { describe, expect, it } from "vitest";
import { patchBetween, type Doc } from "@hearth/model";
import { checkHvac } from "@hearth/checks";
import { compileFull, compileIncremental } from "./compile";
import { grid, loadDoc } from "./testing";

const point = (x: number, y: number) => ({ x: x * 10, y: y * 10 });
const docGrid = (n = 1): Doc => structuredClone(grid(n, false).head);
function duct(id: string, kind: string, path: ReturnType<typeof point>[], extra: object = {}) {
  return { id, storey: "s0", system: "hvac", kind, path, elevation: 24000, width: 1500, height: 0, material: "sheet-metal", numbers: {}, ...extra };
}
function fitting(id: string, kind: string, x: number, y: number, cfm = 0) {
  return { id, storey: "s0", system: "hvac", kind, at: point(x, y), elevation: 0, rotation: 0, width: 0, depth: 0, numbers: { cfm } };
}

describe("review of the heating port", () => {
  it("counts a return trunk by the grilles that feed it", () => {
    const doc = docGrid();
    doc.fittings.r1 = fitting("r1", "return-wall", 500, 1000, 80) as never;
    doc.fittings.r2 = fitting("r2", "return-wall", 1000, 500, 120) as never;
    doc.fittings.ahu = fitting("ahu", "air-handler", 2000, 1000) as never;
    doc.lines.trunk = duct("trunk", "return", [point(500, 1000), point(2000, 1000)], { from: { fitting: "r1" }, to: { fitting: "ahu" } }) as never;
    doc.lines.branch = duct("branch", "return", [point(1000, 500), point(1000, 1000)], { from: { fitting: "r2" }, to: { line: "trunk" } }) as never;
    const building = compileFull(doc).building;
    // the trunk carries 80 from its own grille and 120 from the branch that ends at it; the branch carries its own 120
    expect(building.hvac.ducts.find((d) => d.line === "trunk")).toMatchObject({ demand: 200, capacity: 160 });
    expect(building.hvac.ducts.find((d) => d.line === "branch")?.demand).toBe(120);
    expect(checkHvac(building).map((i) => i.id)).toContain("hvac.duct.undersized.trunk");
  });

  it("gives the same load and the same walk after a rename as a fresh compile does, because no algorithm reads a name", () => {
    const doc = docGrid();
    const space = Object.values(doc.spaces)[0]!;
    Object.assign(space, { name: "Living Room", use: "living" });
    doc.lines.duct = duct("duct", "supply-branch", [point(500, 1000), point(3500, 1000)]) as never;
    const original = compileFull(doc);
    const next = structuredClone(doc);
    next.spaces[space.id]!.name = "Terrace";
    const incremental = compileIncremental(original, next, patchBetween(doc, next)).building;
    const fresh = compileFull(next).building;
    expect(fresh.hvac).toEqual(original.building.hvac);
    expect(fresh.routes).toEqual(original.building.routes);
    expect(incremental.hvac.heating).toBe(fresh.hvac.heating);
    expect(incremental.hvac.heating).toBeGreaterThan(0);
    expect(incremental).toEqual(fresh);
  });

  it("reads open air from what a space is, and a space named a terrace that is not open to the sky is heated", () => {
    const doc = docGrid();
    const space = Object.values(doc.spaces)[0]!;
    Object.assign(space, { name: "Terrace", use: "living" });
    expect(compileFull(doc).building.hvac.rooms.find((r) => r.room === space.id)).toMatchObject({ conditioned: true });
    Object.assign(space, { name: "Living Room", use: "outdoor", intent: "open-to-sky" });
    const open = compileFull(doc).building;
    expect(open.hvac.rooms.find((r) => r.room === space.id)).toMatchObject({ conditioned: false, cooling: 0 });
  });

  it("takes a floor opening from the compiled slab: a stair that is not built cuts nothing", () => {
    const doc = structuredClone(loadDoc("slice"));
    doc.lines.duct = duct("duct", "supply-branch", [point(6500, 2100), point(8500, 2100)], { storey: "s_ground" }) as never;
    const built = compileFull(doc).building;
    expect(built.floors.filter((f) => f.storey === "s_upper").flatMap((f) => f.openings).length).toBeGreaterThan(0);
    expect(built.routes.runs.find((r) => r.run === "duct")?.flags.map((f) => f.kind)).toContain("opening");
    doc.stairs = {};
    const removed = compileFull(doc).building;
    expect(removed.floors.filter((f) => f.storey === "s_upper").flatMap((f) => f.openings)).toHaveLength(0);
    expect(removed.routes.runs.find((r) => r.run === "duct")?.flags.map((f) => f.kind) ?? []).not.toContain("opening");
  });
});
