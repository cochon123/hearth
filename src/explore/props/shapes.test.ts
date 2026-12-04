import { expect, it } from "vitest";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Vector3, type BufferGeometry } from "three";
import { basin, box, clearPropGeometryCache, clothCover, curvedPanel, cylinder, foldedTowel, leafBlade, planPrism, planterPot, roundedBox, shade, slabWithHoles, sphere, taperedBox, toiletShell, torus, tube, upholstery } from "@hearth/look/props/shapes";

it.each([1, 2, 5])("keeps Three's rounded silhouette and smooth normals at detail %i", (segments) => {
  clearPropGeometryCache();
  const actual = roundedBox(0.83, 0.47, 0.021, 0.015, segments);
  const radius = Math.min(0.015, 0.83 / 2, 0.47 / 2, 0.021 / 2) * 0.96;
  const expected = new RoundedBoxGeometry(0.83, 0.47, 0.021, segments, radius);
  try {
    expect(Array.from(actual.getAttribute("position").array)).toEqual(Array.from(expected.getAttribute("position").array));
    expect(Array.from(actual.getAttribute("normal").array)).toEqual(Array.from(expected.getAttribute("normal").array));
  } finally {
    expected.dispose();
    clearPropGeometryCache();
  }
});

function solidStats(geometry: BufferGeometry) {
  const p = geometry.getAttribute("position"), n = geometry.getAttribute("normal");
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), cross = new Vector3(), normal = new Vector3();
  const edges = new Map<string, { count: number; winding: number }>();
  let degenerate = 0, reversed = 0, volume = 0;
  for (let i = 0; i < p.count; i += 3) {
    a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
    cross.crossVectors(b.clone().sub(a), c.clone().sub(a));
    if (cross.lengthSq() < 1e-24) degenerate++;
    normal.fromBufferAttribute(n, i).add(new Vector3().fromBufferAttribute(n, i + 1)).add(new Vector3().fromBufferAttribute(n, i + 2));
    if (cross.dot(normal) < -1e-12) reversed++;
    volume += a.dot(b.clone().cross(c)) / 6;
    const points = [a, b, c].map(v => v.toArray().map(x => Math.round(x * 1e6)).join(","));
    for (let k = 0; k < 3; k++) {
      const a = points[k]!, b = points[(k + 1) % 3]!, key = [a, b].sort().join("|");
      const edge = edges.get(key) ?? { count: 0, winding: 0 };
      edge.count++; edge.winding += a < b ? 1 : -1; edges.set(key, edge);
    }
  }
  return { degenerate, reversed, volume, open: [...edges.values()].filter(e => e.count !== 2 || e.winding !== 0).length };
}

it.each([12, 16, 24])("closes every prop primitive and keeps its faces outward at radial detail %i", radial => {
  const geometries = [box(.8, .04, .5), roundedBox(.6, .12, .5, .03, 3, .012), clothCover(1.2, .075, 1.4), curvedPanel(.3, .18, .25, .012), taperedBox(.9, .15, .5, .46, true), cylinder(.02, .03, .4, radial), sphere(.08, radial, 8), torus(.15, .008, 5, radial), tube([[0, 0, 0], [0, .2, 0], [0, .2, .12]], .009, radial), shade(.13, .04, .11, radial), basin(.55, .45, .16, radial), planterPot(.14, .3, radial), leafBlade(.3, .2), planPrism([[0, 0], [1, 0], [1, 2], [.6, 2], [.6, 1], [0, 1]], .2), slabWithHoles(1.2, .7, .036, [{ x: .2, z: .08, rx: .16, rz: .12, yaw: .4 }], radial)];
  try {
    for (const geometry of geometries) {
      const stats = solidStats(geometry);
      expect(stats.degenerate).toBe(0); expect(stats.reversed).toBe(0); expect(stats.open).toBe(0); expect(stats.volume).toBeGreaterThan(0);
    }
  } finally { clearPropGeometryCache(); }
});

it("keeps the shaped upholstery, pan, seat and folded cloth closed and light", () => {
  const models = [upholstery(.63, .61, .16, 20), upholstery(.39, .39, .12, 16, true),
    toiletShell(.38, .70, .40, 24), toiletShell(.38, .70, .40, 24, true), foldedTowel(.29, .55)];
  try {
    for (const model of models) {
      const stats = solidStats(model);
      expect(stats.degenerate).toBe(0);
      expect(stats.reversed).toBe(0);
      expect(stats.open).toBe(0);
      expect(stats.volume).toBeGreaterThan(0);
      expect(model.getAttribute("position").count / 3).toBeLessThan(600);
    }
  } finally { clearPropGeometryCache(); }
});
