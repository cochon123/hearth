import { siteHull, type LandscapePiece } from "@hearth/look";

/** Upward site triangles let visitors and objects share the same physical surface. */
export function buildGroundTriangles(pieces: readonly LandscapePiece[]): Float32Array {
  const vertices: number[] = [];
  for (const piece of pieces) {
    if (piece.material.look === "foliage") continue;
    const positions = piece.geometry.getAttribute("position");
    const normals = piece.geometry.getAttribute("normal");
    const index = piece.geometry.index;
    const count = index?.count ?? positions.count;
    const grateTop: { x: number; y: number }[] = [];
    let grateY = -Infinity;
    const grate = piece.elementId.startsWith("site:well-bridge-");
    for (let i = 0; i < count; i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      if (normals.getY(a) < .6 || normals.getY(b) < .6 || normals.getY(c) < .6) continue;
      for (const v of [a, b, c]) {
        const x = positions.getX(v), y = positions.getY(v), z = positions.getZ(v);
        vertices.push(x, y, z);
        if (grate) {
          grateTop.push({ x: x * 1000, y: z * 1000 });
          grateY = Math.max(grateY, y);
        }
      }
    }
    // A grate supports weight across its slots while admitting daylight.
    if (grateTop.length) {
      const hull = siteHull(grateTop);
      for (let i = 1; i + 1 < hull.length; i++) {
        for (const p of [hull[0]!, hull[i]!, hull[i + 1]!]) vertices.push(p.x * .001, grateY, p.y * .001);
      }
    }
  }
  return new Float32Array(vertices);
}

/** Barycentric interpolation avoids a raycast and allocates nothing while walking. */
export function sampleGroundHeight(x: number, z: number, triangles: Float32Array | undefined, fallback: number, maxHeight = Infinity): number {
  let height = -Infinity;
  let covered = false;
  if (triangles) for (let i = 0; i < triangles.length; i += 9) {
    const ax = triangles[i]!, az = triangles[i + 2]!;
    const bx = triangles[i + 3]!, bz = triangles[i + 5]!;
    const cx = triangles[i + 6]!, cz = triangles[i + 8]!;
    const determinant = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(determinant) < 1e-8) continue;
    const a = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / determinant;
    const b = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / determinant;
    const c = 1 - a - b;
    if (a < -1e-6 || b < -1e-6 || c < -1e-6) continue;
    covered = true;
    const surface = a * triangles[i + 1]! + b * triangles[i + 4]! + c * triangles[i + 7]!;
    if (surface <= maxHeight) height = Math.max(height, surface);
  }
  return Number.isFinite(height) ? height : covered ? Infinity : fallback;
}
