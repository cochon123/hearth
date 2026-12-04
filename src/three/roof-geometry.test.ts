import { describe, expect, it } from "vitest";
import { Box3, Vector3 } from "three";
import type { RoofElement } from "@/core/model/elements";
import { buildRoofGeometry, buildRoofTopGeometry, extrudePlanPolygon, FLAT_ROOF_LIFT_M, FLAT_ROOF_THICKNESS_M, ROOF_MAX_EDGE_M } from "./roof-geometry";

function roof(over: Partial<RoofElement> = {}): RoofElement {
  return {
    id: "r1",
    kind: "roof",
    systemId: "architecture",
    levelId: "lvl",
    name: "Roof",
    polygon: [
      { x: 0, y: 0 },
      { x: 8000, y: 0 },
      { x: 8000, y: 6000 },
      { x: 0, y: 6000 },
    ],
    pitchDeg: 0,
    roofType: "flat",
    ...over,
  };
}

describe("buildRoofGeometry", () => {
  it("gives a flat roof real thickness so it does not flicker as a paper plane", () => {
    const geom = buildRoofGeometry(roof(), 2700);
    geom.computeBoundingBox();
    const box = geom.boundingBox ?? new Box3();
    expect(box.max.y - box.min.y).toBeCloseTo(FLAT_ROOF_THICKNESS_M, 5);
    geom.dispose();
  });

  it("follows the roof outline instead of a bounding rectangle", () => {
    const geom = buildRoofGeometry(
      roof({
        polygon: [
          { x: 0, y: 0 },
          { x: 4000, y: 0 },
          { x: 2000, y: 4000 },
        ],
      }),
      0,
    );
    geom.computeBoundingBox();
    const box = geom.boundingBox ?? new Box3();
    expect(box.max.x - box.min.x).toBeCloseTo(4, 5);
    expect(box.max.z - box.min.z).toBeCloseTo(4, 5);
    geom.dispose();
  });

  it("places a pitched roof over its plan outline with faces lit from above", () => {
    for (const roofType of ["hip", "gable", "shed"] as const) {
      const geom = buildRoofGeometry(
        roof({
          roofType,
          pitchDeg: 30,
          polygon: [
            { x: 2000, y: 1000 },
            { x: 10000, y: 1000 },
            { x: 10000, y: 7000 },
            { x: 2000, y: 7000 },
          ],
        }),
        2700,
      );
      geom.computeBoundingBox();
      const box = geom.boundingBox ?? new Box3();
      expect(box.min.x).toBeCloseTo(2, 5);
      expect(box.max.x).toBeCloseTo(10, 5);
      expect(box.min.z).toBeCloseTo(1, 5);
      expect(box.max.z).toBeCloseTo(7, 5);
      const normals = geom.getAttribute("normal");
      const ys = Array.from({ length: normals.count }, (_, i) => normals.getY(i));
      expect(Math.max(...ys)).toBeGreaterThan(.5); expect(Math.min(...ys)).toBeLessThan(-.5);
      geom.dispose();
    }
  });

  it("breaks a large flat roof into small faces so patches do not pop while orbiting", () => {
    const geom = buildRoofGeometry(
      roof({
        polygon: [
          { x: 0, y: 0 },
          { x: 40000, y: 0 },
          { x: 40000, y: 30000 },
          { x: 0, y: 30000 },
        ],
      }),
      0,
    );
    const pos = geom.getAttribute("position");
    expect(pos).toBeTruthy();
    expect(pos!.count / 3).toBeGreaterThan(40);
    let maxEdge = 0;
    for (let i = 0; i + 2 < pos!.count; i += 3) {
      const ax = pos!.getX(i);
      const ay = pos!.getY(i);
      const az = pos!.getZ(i);
      const bx = pos!.getX(i + 1);
      const by = pos!.getY(i + 1);
      const bz = pos!.getZ(i + 1);
      const cx = pos!.getX(i + 2);
      const cy = pos!.getY(i + 2);
      const cz = pos!.getZ(i + 2);
      maxEdge = Math.max(
        maxEdge,
        Math.hypot(bx - ax, by - ay, bz - az),
        Math.hypot(cx - bx, cy - by, cz - bz),
        Math.hypot(ax - cx, ay - cy, az - cz),
      );
    }
    expect(maxEdge).toBeLessThanOrEqual(ROOF_MAX_EDGE_M + 0.05);
    geom.dispose();
  });

  it("seals a flat roof into the wall tops", () => {
    const geom = buildRoofGeometry(roof(), 2700);
    geom.computeBoundingBox();
    const box = geom.boundingBox ?? new Box3();
    expect(box.min.y).toBeCloseTo(2.7 + FLAT_ROOF_LIFT_M, 5);
    geom.dispose();
  });

  it.each(["hip", "gable", "shed"] as const)("closes the %s roof skin and end panels", roofType => {
    const geometry = buildRoofGeometry(roof({ roofType, pitchDeg: 30 }), 2700);
    const p = geometry.getAttribute("position"), edges = new Map<string, number>();
    for (let i = 0; i < p.count; i += 3) {
      const points = [0, 1, 2].map(k => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)].map(x => Math.round(x * 1e5)).join(","));
      for (let k = 0; k < 3; k++) { const key = [points[k]!, points[(k + 1) % 3]!].sort().join("|"); edges.set(key, (edges.get(key) ?? 0) + 1); }
    }
    expect([...edges.values()].filter(count => count === 1)).toHaveLength(0);
    geometry.dispose();
  });

  it.each([
    ["hip", 4],
    ["gable", 2],
    ["shed", 1],
  ] as const)("keeps every triangle of a %s roof on one of its %i true faces, so no facets cross a ridge", (roofType, faceCount) => {
    const geometry = buildRoofTopGeometry(roof({ roofType, pitchDeg: 30, polygon: [{ x: 0, y: 0 }, { x: 12000, y: 0 }, { x: 12000, y: 8500 }, { x: 0, y: 8500 }] }), 2700);
    const p = geometry.getAttribute("position"), index = geometry.index!;
    const planes = new Set<string>();
    const a = new Vector3(), b = new Vector3(), c = new Vector3();
    for (let i = 0; i < index.count; i += 3) {
      a.fromBufferAttribute(p, index.getX(i)); b.fromBufferAttribute(p, index.getX(i + 1)); c.fromBufferAttribute(p, index.getX(i + 2));
      const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
      planes.add([normal.x, normal.y, normal.z].map((v) => Math.round(v * 200) / 200 + 0).join(","));
    }
    expect(planes.size).toBe(faceCount);
    geometry.dispose();
  });

  it("extrudes a floor slab with the same stable faces", () => {
    const geom = extrudePlanPolygon(
      [
        { x: 0, y: 0 },
        { x: 20000, y: 0 },
        { x: 20000, y: 20000 },
        { x: 0, y: 20000 },
      ],
      0,
      0.08,
    );
    expect((geom.getAttribute("position")?.count ?? 0) / 3).toBeGreaterThan(20);
    geom.dispose();
  });
});
