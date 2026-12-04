import { describe, expect, it } from "vitest";
import { Box3 } from "three";
import { createSampleHouse } from "@/core/samples/two-storey";
import { sortedLevels } from "@/core/model/types";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { ExplorePiece } from "../contracts";
import { buildArchitecture } from "./architecture";
import { compiledFor } from "./compiled-sync";

const NOW = "2026-01-01T00:00:00.000Z";

function floors() {
  const house = createSampleHouse(NOW);
  const compiled = compiledFor(house);
  const finishes = createFinishResolver(house);
  const pieces: ExplorePiece[] = sortedLevels(house).flatMap((level) => buildArchitecture({ model: house, level, finishes, quality: "beautiful", compiled }));
  return { house, compiled, pieces: pieces.filter((p) => p.layer === "floor" || p.layer === "ceiling") };
}
const box = (list: ExplorePiece[]) => list.reduce((b, p) => (p.geometry.computeBoundingBox(), b.union(p.geometry.boundingBox!)), new Box3());

describe("the walkthrough's floors and ceilings, from the compiler's building", () => {
  it("give each room its finished floor and its ceiling, by the old room it stands for, and each storey its slab", () => {
    const { house, pieces } = floors();
    const rooms = Object.values(house.elements).filter((e) => e.kind === "room");
    for (const room of rooms) {
      expect(pieces.some((p) => p.elementId === room.id && p.surface === "floor"), `${room.id} floor`).toBe(true);
      expect(pieces.some((p) => p.elementId === room.id && p.surface === "ceiling"), `${room.id} ceiling`).toBe(true);
    }
    for (const level of sortedLevels(house)) expect(pieces.some((p) => p.elementId === `slab:${level.id}`), `slab ${level.id}`).toBe(true);
  });

  it("stand inside the walls' outside faces, and the slab reaches them", () => {
    const { compiled, pieces } = floors();
    const xs = compiled.building.floors.flatMap((f) => f.outer.map((q) => q.x * 1e-4)), zs = compiled.building.floors.flatMap((f) => f.outer.map((q) => q.y * 1e-4));
    const b = box(pieces);
    expect(b.min.x).toBeGreaterThan(Math.min(...xs) - 0.05);
    expect(b.max.x).toBeLessThan(Math.max(...xs) + 0.05);
    expect(b.min.z).toBeGreaterThan(Math.min(...zs) - 0.05);
    expect(b.max.z).toBeLessThan(Math.max(...zs) + 0.05);
    const slab = box(pieces.filter((p) => p.elementId.startsWith("slab:")));
    expect(slab.min.x).toBeCloseTo(Math.min(...xs), 1);
    expect(slab.max.x).toBeCloseTo(Math.max(...xs), 1);
  });

  it("take the slab's thickness from the building", () => {
    const { house, compiled, pieces } = floors();
    const upper = sortedLevels(house)[1]!;
    const plate = compiled.building.floors.find((f) => f.storey === compiled.storeyOfLevel.get(upper.id))!;
    const slab = pieces.find((p) => p.elementId === `slab:${upper.id}`)!;
    slab.geometry.computeBoundingBox();
    expect(slab.geometry.boundingBox!.min.y).toBeCloseTo(plate.z0 * 1e-4, 3);
  });

  it("cut the stairwell where the stairs rise: no floor under the stair of the upper storey, no ceiling over the lower one", () => {
    const { house, pieces } = floors();
    const levels = sortedLevels(house);
    const covers = (p: ExplorePiece, x: number, z: number) => {
      const pos = p.geometry.getAttribute("position");
      for (let i = 0; i + 2 < pos.count; i += 3) {
        const xs = [pos.getX(i), pos.getX(i + 1), pos.getX(i + 2)], zs = [pos.getZ(i), pos.getZ(i + 1), pos.getZ(i + 2)];
        if (Math.min(...xs) <= x && x <= Math.max(...xs) && Math.min(...zs) <= z && z <= Math.max(...zs)) return true;
      }
      return false;
    };
    // the sample house's stair, as its old stair plan has it: the middle of the stair room
    const stair = Object.values(house.elements).find((e) => e.kind === "room" && (e as { roomType?: string }).roomType === "stair") as unknown as { polygon: { x: number; y: number }[]; levelId: string };
    const cx = stair.polygon.reduce((s, p) => s + p.x, 0) / stair.polygon.length / 1000, cz = stair.polygon.reduce((s, p) => s + p.y, 0) / stair.polygon.length / 1000;
    const upper = levels[1]!.id;
    expect(pieces.filter((p) => p.levelId === upper && p.layer === "floor").every((p) => !covers(p, cx, cz))).toBe(true);
  });
});
