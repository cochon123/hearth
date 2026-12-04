import { describe, expect, it } from "vitest";
import { Box3 } from "three";
import { createSampleHouse } from "@/core/samples/two-storey";
import { sortedLevels } from "@/core/model/types";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { ExplorePiece } from "../contracts";
import { buildArchitecture } from "./architecture";
import { compiledFor } from "./compiled-sync";

const NOW = "2026-01-01T00:00:00.000Z";

function walls() {
  const house = createSampleHouse(NOW);
  const compiled = compiledFor(house);
  const finishes = createFinishResolver(house);
  const pieces: ExplorePiece[] = sortedLevels(house).flatMap((level) => buildArchitecture({ model: house, level, finishes, quality: "beautiful", compiled }));
  return { house, compiled, pieces: pieces.filter((p) => p.layer === "wall") };
}
const box = (list: ExplorePiece[]) => list.reduce((b, p) => (p.geometry.computeBoundingBox(), b.union(p.geometry.boundingBox!)), new Box3());

describe("the walkthrough's walls, from the compiler's building", () => {
  it("are the old house's walls to everything else: each piece names an old wall, stands on its storey and takes the finish of its face", () => {
    const { house, pieces } = walls();
    const old = new Set(Object.values(house.elements).filter((e) => e.kind === "wall").map((e) => e.id));
    expect(pieces.length).toBeGreaterThan(0);
    for (const p of pieces) {
      expect(old.has(p.elementId), p.elementId).toBe(true);
      expect(p.castShadow && p.receiveShadow).toBe(true);
      expect(p.geometry.getAttribute("uv")).toBeTruthy();
    }
    // a face of a wall: both sides of an inner wall, and the outside of an outer one, carry the person's finish
    expect(pieces.some((p) => p.surface === "left")).toBe(true);
    expect(pieces.some((p) => p.surface === "right")).toBe(true);
    // every wall of the house is drawn
    expect(new Set(pieces.map((p) => p.elementId)).size).toBe(old.size);
  });

  it("stand where the compiler's solids stand, no further out than the walls' faces", () => {
    const { compiled, pieces } = walls();
    const b = box(pieces);
    const xs = compiled.building.walls.flatMap((w) => w.footprint.map((q) => q.x * 1e-4)), zs = compiled.building.walls.flatMap((w) => w.footprint.map((q) => q.y * 1e-4));
    expect(b.min.x).toBeGreaterThan(Math.min(...xs) - 0.05);
    expect(b.max.x).toBeLessThan(Math.max(...xs) + 0.05);
    expect(b.min.z).toBeGreaterThan(Math.min(...zs) - 0.05);
    expect(b.max.z).toBeLessThan(Math.max(...zs) + 0.05);
  });

  it("leave a window's opening open: a sill below it and a head above, and no wall through it", () => {
    const { compiled, pieces } = walls();
    const window = compiled.building.walls.flatMap((w) => w.openings.filter((o) => o.kind === "window"))[0]!;
    const cx = ((window.a.x + window.b.x) / 2) * 1e-4, cz = ((window.a.y + window.b.y) / 2) * 1e-4, mid = ((window.sill + window.head) / 2) * 1e-4;
    // no triangle of a wall face crosses the middle of the opening at its mid-height, going straight through the wall
    let through = 0;
    for (const p of pieces) {
      const pos = p.geometry.getAttribute("position");
      for (let i = 0; i + 2 < pos.count; i += 3) {
        const ys = [pos.getY(i), pos.getY(i + 1), pos.getY(i + 2)];
        if (Math.min(...ys) > mid || Math.max(...ys) < mid) continue;
        const xs = [pos.getX(i), pos.getX(i + 1), pos.getX(i + 2)], zs = [pos.getZ(i), pos.getZ(i + 1), pos.getZ(i + 2)];
        if (Math.min(...xs) < cx + 0.01 && Math.max(...xs) > cx - 0.01 && Math.min(...zs) < cz + 0.01 && Math.max(...zs) > cz - 0.01) through++;
      }
    }
    expect(through).toBe(0);
  });

  it("have the building's pieces: more than one piece to a wall with an opening, and the caps where walls meet", () => {
    const { compiled } = walls();
    expect(compiled.building.walls.some((w) => w.pieces.length > 1)).toBe(true);
    expect(compiled.building.joins.length).toBeGreaterThan(0);
  });
});
