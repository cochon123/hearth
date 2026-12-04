import { describe, expect, it } from "vitest";
import { Box3 } from "three";
import { createSampleHouse } from "@/core/samples/two-storey";
import { sortedLevels } from "@/core/model/types";
import { createFinishResolver } from "@/systems/finishes/resolve";
import type { ExplorePiece } from "../contracts";
import { materialKeyString } from "../contracts";
import { buildArchitecture } from "./architecture";
import { compiledFor } from "./compiled-sync";

const NOW = "2026-01-01T00:00:00.000Z";

function roofs() {
  const house = createSampleHouse(NOW);
  const compiled = compiledFor(house);
  const finishes = createFinishResolver(house);
  const pieces: ExplorePiece[] = sortedLevels(house).flatMap((level) => buildArchitecture({ model: house, level, finishes, quality: "beautiful", compiled }));
  return { house, compiled, pieces: pieces.filter((p) => p.layer === "roof") };
}

describe("the walkthrough's roof, from the compiler's building", () => {
  it("is the roof the old house names: its element, the person's finish on the covering, the metal of the gutters, fascia and slab", () => {
    const { house, pieces } = roofs();
    const roof = Object.values(house.elements).find((e) => e.kind === "roof")!;
    expect(new Set(pieces.map((p) => p.elementId))).toEqual(new Set([roof.id]));
    expect(pieces.some((p) => p.surface === "covering")).toBe(true);
    expect(pieces.some((p) => materialKeyString(p.material).includes("aluminium"))).toBe(true);
    expect(pieces.some((p) => materialKeyString(p.material).includes("skirting"))).toBe(true);
    expect(pieces.some((p) => materialKeyString(p.material).includes("wall-core"))).toBe(true);
    for (const p of pieces) expect(p.geometry.getAttribute("uv")).toBeTruthy();
  });

  it("covers the roof as the compiler's planes do: the covering's triangles stand on its planes and hang over the walls", () => {
    const { compiled, pieces } = roofs();
    const solid = compiled.building.roofs[0]!;
    const xs = solid.planes.flatMap((p) => p.ring.map((q) => q.x * 1e-4)), zs = solid.planes.flatMap((p) => p.ring.map((q) => q.y * 1e-4));
    const covering = pieces.find((p) => p.surface === "covering")!;
    covering.geometry.computeBoundingBox();
    const box = covering.geometry.boundingBox as Box3;
    expect(box.min.x).toBeCloseTo(Math.min(...xs), 2);
    expect(box.max.x).toBeCloseTo(Math.max(...xs), 2);
    expect(box.min.z).toBeCloseTo(Math.min(...zs), 2);
    expect(box.max.z).toBeCloseTo(Math.max(...zs), 2);
    // as many planes of covering as the roof has slopes
    const normals = covering.geometry.getAttribute("normal");
    const planes = new Set(Array.from({ length: normals.count }, (_, i) => [normals.getX(i), normals.getY(i), normals.getZ(i)].map((x) => x.toFixed(3)).join(",")));
    expect(planes.size).toBe(solid.planes.filter((p) => p.kind === "slope").length);
  });

  it("brings each downpipe back to the wall under an overhanging roof, and down to the ground", () => {
    const { pieces } = roofs();
    const metal = pieces.filter((p) => materialKeyString(p.material).includes("aluminium"));
    const low = metal.flatMap((p) => {
      const pos = p.geometry.getAttribute("position");
      const out: [number, number][] = [];
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0.3) out.push([pos.getX(i), pos.getZ(i)]);
      return out;
    });
    expect(low.length).toBeGreaterThan(0);
    // the walls of the sample house stand at 0 to 12 m by 0 to 8.5 m; a pipe's foot is within a hand of one
    for (const [x, z] of low) expect(Math.min(Math.abs(x), Math.abs(x - 12), Math.abs(z), Math.abs(z - 8.5))).toBeLessThan(0.3);
  });
});
