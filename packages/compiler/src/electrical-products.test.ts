import { planFrom, roomEdgesIn, receptacleServesRoomIn, connectedWireIds } from "@hearth/engine/services";
import { describe, expect, it } from "vitest";
import { compileFull, compileIncremental } from "./compile";
import { grid } from "./testing";
import { patchBetween, type Doc } from "@hearth/model";
function fittings(): Doc {
  const doc = structuredClone(grid(2, false).head);
  // A thermostat and receptacle straddle a T-junction in one continuous outside wall.
  for (const [id, system, kind] of [["stat", "hvac", "thermostat"], ["rec", "electrical", "receptacle"], ["panel", "electrical", "panel"]] as const) {
    doc.fittings[id] = { id, system, kind, storey: "s0", at: { x: 40000, y: 0 }, rotation: 90, elevation: kind === "panel" ? 15000 : 12000, width: 0, depth: 0, numbers: kind === "panel" ? { spaces: 20 } : { watts: 600 }, ...(id === "rec" ? { circuit: "c" } : {}) } as never;
  }
  doc.circuits.c = { id: "c", panel: "panel", amps: 15, poles: 1, gauge: 14, protection: "none", label: "Lighting", slot: 1 } as never;
  return doc;
}
describe("compiled placement and electrical measurements", () => {
  it("assigns a short wall only to the part of a room edge it physically covers", () => {
    const room = { id: "r", levelId: "s", roomType: "living", polygon: [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 4000 }, { x: 0, y: 4000 }] };
    const plan = planFrom({ levels: [], rooms: [room], openings: [], walls: [{ id: "short", levelId: "s", a: { x: 0, y: 0 }, b: { x: 1000, y: 0 }, thicknessMm: 150, heightMm: 2700, wallRole: "internal" }] });
    expect(roomEdgesIn(plan, room).filter(e => e.wall?.id === "short").reduce((sum, e) => sum + e.length, 0)).toBe(1000);
  });
  it("does not infer room coverage after placement explicitly found no served room", () => {
    const room = { id: "r", levelId: "s", roomType: "living", polygon: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }] };
    const device = { position: { x: 2000, y: 0 }, levelId: "s" };
    expect(receptacleServesRoomIn(device, room)).toBe(true);
    expect(receptacleServesRoomIn({ ...device, roomId: null }, room)).toBe(false);
  });
  it("supports both trades across a wall's T-junction and rejects an entire back over a wall end", () => {
    const doc = fittings();
    let b = compileFull(doc).building;
    expect(b.placement.placements.filter(p => p.fitting !== "panel").map(p => [p.system, p.support, p.supported])).toEqual([["electrical", "wall", true], ["hvac", "wall", true]]);
    doc.fittings.stat!.at = { x: 0, y: 0 } as never;
    b = compileFull(doc).building;
    expect(b.placement.placements.find(p => p.fitting === "stat")?.supported).toBe(false);
  });
  it("does not split physical support when adjacent wall finishes differ", () => {
    const doc = fittings();
    const wall = Object.values(doc.walls).find(w => w.storey === "s0" && doc.nodes[w.a]!.at.y === 0 && doc.nodes[w.b]!.at.y === 0)!;
    wall.finishes = { left: { material: "paint-white" } } as never;
    const b = compileFull(doc).building;
    expect(b.placement.placements.find(p => p.fitting === "stat")?.supported).toBe(true);
  });
  it("assigns opposite faces of a shared wall to different rooms", () => {
    const doc = fittings();
    doc.fittings.rec!.at = { x: 40000, y: 20000 } as never;
    doc.fittings.rec!.rotation = 0;
    doc.fittings.stat!.at = { x: 40000, y: 20000 } as never;
    doc.fittings.stat!.rotation = 180;
    const placements = compileFull(doc).building.placement.placements;
    const rec = placements.find(p => p.fitting === "rec")!, stat = placements.find(p => p.fitting === "stat")!;
    expect(rec.room).not.toBeNull();
    expect(stat.room).not.toBeNull();
    expect(rec.room).not.toBe(stat.room);
  });
  it("keeps both trade solves when only a wall finish changes", () => {
    const first = fittings(), a = compileFull(first);
    const second = structuredClone(first);
    Object.values(second.walls)[0]!.finishes = { left: { material: "paint-white" } } as never;
    const b = compileIncremental(a, second, patchBetween(first, second));
    expect(b.building.placement).toBe(a.building.placement);
    expect(b.building.electrical).toBe(a.building.electrical);
    expect(b.rebuilt).not.toContain("placements/building");
    expect(b.rebuilt).not.toContain("electrical/building");
    expect(b.building).toEqual(compileFull(second).building);
  });
  it("keeps an outward-facing receptacle outside the room across its wall", () => {
    const doc = fittings();
    doc.fittings.rec!.at = { x: 40000, y: -1000 } as never;
    doc.fittings.rec!.rotation = 270;
    const b = compileFull(doc).building;
    expect(b.placement.placements.find(p => p.fitting === "rec")?.room).toBeNull();
  });
  it("connects an explicit vertical panel feed only through a supported riser", () => {
    const levels = ["g", "u"].map((id, order) => ({ id, order, name: id, elevationMm: order * 3000, heightMm: 3000 }));
    const walls = levels.map(l => ({ id: `w-${l.id}`, levelId: l.id, a: { x: 0, y: 0 }, b: { x: 0, y: 6000 }, thicknessMm: 200, heightMm: 3000, wallRole: "internal" as const }));
    const plan = planFrom({ levels, walls, rooms: [], openings: [] });
    const panel = { id: "panel", levelId: "g", position: { x: 0, y: 3000 } };
    const cable = { id: "up", levelId: "u", fittingEnds: ["panel", "light"], points: [{ x: 0, y: 3000 }, { x: 2000, y: 3000 }] };
    expect([...connectedWireIds(plan, panel, [cable])]).toEqual(["up"]);
    expect([...connectedWireIds(plan, panel, [{ ...cable, fittingEnds: [] }])]).toEqual([]);
    const noRiser = planFrom({ levels, walls: walls.slice(0, 1), rooms: [], openings: [] });
    expect([...connectedWireIds(noRiser, panel, [cable])]).toEqual([]);
  });
  it("measures circuit load and preserves placement when only breaker size changes", () => {
    const first = fittings();
    const a = compileFull(first);
    expect(a.building.electrical.circuits[0]?.load).toBe(600);
    const second = structuredClone(first);
    second.circuits.c!.amps = 20;
    const b = compileIncremental(a, second, patchBetween(first, second));
    expect(b.building.placement).toBe(a.building.placement);
    expect(b.building.electrical.circuits[0]?.amps).toBe(20);
    expect(b.building).toEqual(compileFull(second).building);
  });
  it("updates placement, circuit load and spacing when a fitting changes", () => {
    const first = fittings(), a = compileFull(first);
    const second = structuredClone(first);
    second.fittings.rec!.numbers.watts = 1800;
    second.fittings.rec!.at = { x: 40000, y: 40000 } as never;
    const b = compileIncremental(a, second, patchBetween(first, second));
    expect(b.building.electrical.circuits[0]?.load).toBe(1800);
    expect(b.building.placement).not.toBe(a.building.placement);
    expect(b.changed.has("placements/building")).toBe(true);
    expect(b.changed.has("electrical/building")).toBe(true);
    expect(b.building).toEqual(compileFull(second).building);
    expect(b.building.electrical.spacing.length).toBeGreaterThan(0);
  });
});
