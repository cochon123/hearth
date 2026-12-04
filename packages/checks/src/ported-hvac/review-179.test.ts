/** Regression tests from the review of #179: the reroute offered is the very path the product judged, and the product is made again when what its re-lay reads changes. */
import { describe, expect, it } from "vitest";
import { compileFull, compileIncremental } from "@hearth/compiler";
import { grid } from "@hearth/compiler/testing";
import { patchBetween } from "@hearth/model";
import { toEngine } from "@hearth/model/adapter";
import { createReduce } from "@/core/commands/reducer";
import { electricalCommands } from "@/systems/electrical/commands";
import { isElectricalWireRun } from "@/systems/electrical/elements";
import { checkElectrical } from "../index";

const p = (x: number, y: number) => ({ x: 10 * x, y: 10 * y });

describe("review of the routing port", () => {
  it("offers a wire reroute that clears the outside finding it was offered for", () => {
    const doc = structuredClone(grid(3, false).head);
    doc.roofs = {};
    const lightWell = Object.values(doc.spaces).find(({ anchor: { x, y } }) => x > 40000 && x < 80000 && y > 40000 && y < 80000)!;
    Object.assign(lightWell, { intent: "open-to-sky", name: "Light well" });
    doc.lines.wire = { id: "wire", storey: "s0", system: "electrical", kind: "nm-b-14-2", path: [p(2000, 6000), p(2000, -2500), p(10000, -2500), p(10000, 6000)], elevation: 24000, width: 0, height: 0, material: "copper", numbers: {} } as never;
    const outside = (d: typeof doc) => checkElectrical(compileFull(d).building).find((issue) => issue.id === "electrical.wire.route.outside.wire");
    const fix = outside(doc)?.fix;
    expect(fix?.type).toBe("electrical.rerouteWire");
    // the fix carries the path the building judged lawful: the editor does not work a path out again on a shape that has lost the open sky
    expect((fix!.payload as { points?: unknown[] }).points?.length).toBeGreaterThan(1);
    const house = toEngine(doc, { stamp: "2026-01-01T00:00:00.000Z" });
    const wire = createReduce(electricalCommands)(house, fix!).elements.wire!;
    if (!isElectricalWireRun(wire)) throw new Error("Expected the editor's wire");
    const edited = structuredClone(doc);
    edited.lines.wire!.path = wire.points.map(({ x, y }) => p(x, y)) as never;
    // the editor laid the run on exactly the path the product computed, and that path is lawful
    expect(wire.points).toEqual((fix!.payload as { points: unknown[] }).points);
    expect(wire.points).not.toEqual([{ x: 2000, y: 6000 }, { x: 2000, y: -2500 }, { x: 10000, y: -2500 }, { x: 10000, y: 6000 }]);
    expect(outside(edited)).toBeUndefined();
  });

  it("makes the routes again when a fixture moves around its port, since the re-lay reads where the fixture stands", () => {
    const doc = structuredClone(grid(2, false).head);
    doc.roofs = {};
    doc.house.house = { id: "house", climate: "hot-dry" } as never;
    Object.values(doc.spaces).find((s) => s.anchor.x < 40000 && s.anchor.y < 40000)!.intent = "open-to-sky";
    doc.fixtures.shower = { id: "shower", kind: "shower", storey: "s0", at: p(2950, 2050), rotation: 90 } as never;
    doc.runs.cold = { id: "cold", system: "supply-cold", from: { fixture: "shower", port: "cold" }, to: { open: true }, path: [p(2500, -2500), p(6000, -2500), p(6000, 2000)], drop: 0, diameter: 200, material: "PEX" } as never;
    const first = compileFull(doc);
    const edited = structuredClone(doc);
    Object.assign(edited.fixtures.shower!, { at: p(2050, 1950), rotation: 270 });
    const full = compileFull(edited);
    const incremental = compileIncremental(first, edited, patchBetween(doc, edited));
    const run = (c: typeof first) => c.building.routes.runs.find((r) => r.run === "cold");
    // the port stays where it was: the pipes are the same, the fixture is not
    expect(full.building.pipes).toEqual(first.building.pipes);
    expect(incremental.building.routes).toEqual(full.building.routes);
    expect(run(incremental)?.clears).toEqual(run(full)?.clears);
    expect(incremental.building).toEqual(full.building);
  });
});
