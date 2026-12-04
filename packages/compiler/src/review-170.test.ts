/** Regression tests from the review of #170: a doorway breaks the wall line for receptacle coverage, and a GFCI breaker protects the receptacles on its circuit. */
import { describe, expect, it } from "vitest";
import { checkElectrical } from "@hearth/checks";
import { planFrom, receptacleSpacingGapsIn } from "@hearth/engine/services";
import { compileFull } from "./compile";
import { grid } from "./testing";
import type { Doc } from "@hearth/model";

const point = (x: number, y: number) => ({ x: x * 10, y: y * 10 });

describe("review of the electrical port", () => {
  it("does not credit a receptacle across a doorway", () => {
    const a = { x: 0, y: 0 }, b = { x: 3000, y: 0 };
    const room = { id: "room", levelId: "s0", roomType: "living", polygon: [a, b, { x: 3000, y: 3000 }, { x: 0, y: 3000 }] };
    const wall = { id: "wall", levelId: "s0", a, b, thicknessMm: 150, heightMm: 2700, wallRole: "external" as const };
    const plan = planFrom({ levels: [], rooms: [room], walls: [wall], openings: [{ id: "door", wallId: "wall", levelId: "s0", kind: "door", offsetMm: 600, widthMm: 900, heightMm: 2100, sillHeightMm: 0 }] });
    const position = { x: 1600, y: 0 };
    const gaps = receptacleSpacingGapsIn(plan, room, [{ deviceType: "receptacle", levelId: "s0", roomId: room.id, position, worldPosition: position }], [{ a, b, length: 3000, wall }]);
    // the 600 mm of wall before the door has no receptacle of its own; the one beyond the door covers only its own side
    expect(gaps.map((g) => [g.startMm, g.endMm])).toEqual([[0, 600]]);
  });

  it("does not flag a kitchen receptacle protected at the breaker, and does flag it on an unprotected one", () => {
    const build = (protection: string) => {
      const doc: Doc = structuredClone(grid(1, false).head);
      Object.assign(Object.values(doc.spaces)[0]!, { use: "kitchen" });
      doc.fittings.rec = { id: "rec", storey: "s0", system: "electrical", kind: "receptacle", at: point(2000, 0), rotation: 90, elevation: 3000, width: 0, depth: 0, circuit: "c", numbers: { watts: 180 } } as never;
      doc.fittings.panel = { id: "panel", storey: "s0", system: "electrical", kind: "panel", at: point(500, 0), rotation: 0, elevation: 0, width: 0, depth: 0, numbers: { spaces: 20 } } as never;
      doc.circuits.c = { id: "c", panel: "panel", amps: 20, poles: 1, gauge: 12, protection, label: "Kitchen", slot: 1 } as never;
      return checkElectrical(compileFull(doc).building).map((i) => i.id);
    };
    expect(build("none")).toContain("electrical.gfci.missing.rec");
    for (const protection of ["gfci", "dual"]) expect(build(protection)).not.toContain("electrical.gfci.missing.rec");
    expect(build("afci")).toContain("electrical.gfci.missing.rec");
  });
});
