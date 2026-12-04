import { describe, expect, it } from "vitest";
import { BufferAttribute, BufferGeometry } from "three";
import { planarUv, splitFacing } from "./surface";

describe("laying a face with a look", () => {
  it("lays texture coordinates in metres along a wall face and down a slope", () => {
    const wall = new Float32Array([0, 0, 2, 4, 0, 2, 4, 3, 2]);
    const n = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]);
    expect([...planarUv(wall, n, 3)].map((v) => Math.round(v * 100) / 100)).toEqual([0, 0, 4, 0, 4, 3]);
    // A 45° slope facing +x and up: one metre of run and one of rise is √2 m up the slope.
    const slope = new Float32Array([0, 0, 0, 0, 0, 1, -1, 1, 0]);
    const sn = new Float32Array(9).map((_, i) => [Math.SQRT1_2, Math.SQRT1_2, 0][i % 3]!);
    const uv = planarUv(slope, sn, 3);
    expect(uv[5]).toBeCloseTo(Math.SQRT2);
  });

  it("splits the outdoor-facing triangles from the rest", () => {
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1]), 3));
    g.setAttribute("normal", new BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0]), 3));
    const { facing, rest } = splitFacing(g, { x: 0, y: 1 });
    expect(facing!.getAttribute("position").count).toBe(3);
    expect(facing!.getAttribute("uv")).toBeDefined();
    expect(rest!.getAttribute("position").count).toBe(3);
    expect(rest!.getAttribute("uv")).toBeUndefined();
  });
});
