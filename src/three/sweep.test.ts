import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { SweepCurve, sweepSegments, sweepTubeGeometry } from "./sweep";

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe("sweepSegments", () => {
  it("passes a straight run through untouched", () => {
    const segs = sweepSegments([V(0, 0, 0), V(3, 0, 0)], 0.05);
    expect(segs).toHaveLength(1);
    expect(segs[0]!.kind).toBe("line");
  });

  it("trims one arc per corner and keeps collinear joints straight", () => {
    const segs = sweepSegments([V(0, 0, 0), V(2, 0, 0), V(4, 0, 0), V(4, 0, 2)], 0.05);
    expect(segs.filter((s) => s.kind === "arc")).toHaveLength(1);
    expect(segs.filter((s) => s.kind === "line")).toHaveLength(2);
  });

  it("returns nothing for degenerate input", () => {
    expect(sweepSegments([V(1, 1, 1)], 0.05)).toHaveLength(0);
    expect(sweepSegments([V(1, 1, 1), V(1, 1, 1)], 0.05)).toHaveLength(0);
  });
});

describe("SweepCurve", () => {
  it("keeps tangents continuous through 90° and 45° bends", () => {
    const cases: THREE.Vector3[][] = [
      [V(0, 0, 0), V(2, 0, 0), V(2, 0, 2)], // 90°
      [V(0, 0, 0), V(2, 0, 0), V(2 + Math.SQRT1_2, 0, Math.SQRT1_2)], // 45°
    ];
    for (const pts of cases) {
      const curve = new SweepCurve(sweepSegments(pts, 0.05));
      // Endpoints land exactly on the input nodes.
      expect(curve.getPoint(0).distanceTo(pts[0]!)).toBeLessThan(1e-9);
      expect(curve.getPoint(1).distanceTo(pts[pts.length - 1]!)).toBeLessThan(1e-9);
      // Final straight runs true to the outgoing direction.
      const out = V(0, 0, 0).subVectors(pts[2]!, pts[1]!).normalize();
      expect(curve.getTangent(1 - 1e-9).dot(out)).toBeGreaterThan(1 - 1e-9);
      // Arc leaves the corner tangent to the incoming direction (0.5°).
      const firstLine = (curve.segments[0] as { len: number }).len;
      expect(curve.getTangent(firstLine / curve.total).dot(V(1, 0, 0))).toBeGreaterThan(
        Math.cos(THREE.MathUtils.degToRad(0.5)),
      );
      // No sample-to-sample kink beyond quantization: each step can turn at
      // most stepLen/Rmin (plus slack). A real kink would add on top.
      const RMIN = 0.1;
      let minDot = 1;
      let prev = curve.getTangent(0);
      for (let i = 1; i <= 800; i += 1) {
        const cur = curve.getTangent(i / 800);
        minDot = Math.min(minDot, prev.dot(cur));
        prev = cur;
      }
      expect(minDot).toBeGreaterThan(Math.cos(curve.total / 800 / RMIN + 0.003));
    }
  });
});

describe("sweepTubeGeometry", () => {
  it("builds one merged mesh with finite bounds", () => {
    const geom = sweepTubeGeometry([V(0, 0, 0), V(2, 0, 0), V(2, 0, 2)], { radiusM: 0.05 });
    expect(geom).not.toBeNull();
    geom!.computeBoundingBox();
    const box = geom!.boundingBox!;
    expect(box.min.x).toBeLessThanOrEqual(0);
    expect(box.max.x).toBeGreaterThanOrEqual(2);
    expect(Number.isFinite(box.min.y + box.max.y + box.min.z + box.max.z)).toBe(true);
    const tris = (geom!.index ? geom!.index.count : geom!.attributes.position.count) / 3;
    expect(tris).toBeGreaterThan(100);
    geom!.dispose();
  });

  it("returns null for degenerate input", () => {
    expect(sweepTubeGeometry([V(0, 0, 0)], { radiusM: 0.05 })).toBeNull();
    expect(sweepTubeGeometry([V(0, 0, 0), V(0, 0, 0)], { radiusM: 0.05 })).toBeNull();
    expect(sweepTubeGeometry([V(0, 0, 0), V(1, 0, 0)], { radiusM: 0 })).toBeNull();
  });

  it("survives U-turns without NaNs", () => {
    const geom = sweepTubeGeometry([V(0, 0, 0), V(2, 0, 0), V(0.01, 0, 0)], { radiusM: 0.05 });
    expect(geom).not.toBeNull();
    const pos = geom!.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      expect(Number.isFinite(pos.getX(i) + pos.getY(i) + pos.getZ(i))).toBe(true);
    }
    geom!.dispose();
  });
});
