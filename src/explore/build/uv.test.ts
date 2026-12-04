import { describe, expect, it } from "vitest";
import { BufferGeometry, Float32BufferAttribute } from "three";
import { applyWorldUVs } from "./uv";

describe("metre-scale textures", () => {
  it("preserves edge lengths on a sloping face", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 3, 0, 0, 0, 4, 3], 3));
    const mapped = applyWorldUVs(geometry);
    const uv = mapped.getAttribute("uv");
    const distance = (a: number, b: number) => Math.hypot(uv.getX(a) - uv.getX(b), uv.getY(a) - uv.getY(b));
    expect(distance(0, 1)).toBeCloseTo(3);
    expect(distance(0, 2)).toBeCloseTo(5);
    expect(distance(1, 2)).toBeCloseTo(Math.sqrt(34));
    mapped.dispose();
  });

  it("rotates the floor's grain without stretching it", () => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute([0, 2, 0, 0, 2, 4, 3, 2, 0], 3));
    const mapped = applyWorldUVs(geometry, { rotationRad: Math.PI / 2 });
    const uv = mapped.getAttribute("uv");
    expect(uv.getX(1)).toBeCloseTo(4);
    expect(uv.getY(1)).toBeCloseTo(0);
    expect(uv.getX(2)).toBeCloseTo(0);
    expect(uv.getY(2)).toBeCloseTo(-3);
    mapped.dispose();
  });

  it("keeps tiny and degenerate faces finite in both projection modes", () => {
    for (const mode of ["planar", "box"] as const) {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute([0, 0, 0, 1e-12, 0, 0, 2e-12, 0, 0], 3));
      const mapped = applyWorldUVs(geometry, { mode });
      expect(Array.from(mapped.getAttribute("uv").array).every(Number.isFinite)).toBe(true);
      mapped.dispose();
    }
  });
});
