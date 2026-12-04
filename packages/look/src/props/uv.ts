import * as THREE from "three";

/**
 * World-scale texture coordinates. Every explore material tiles at real size
 * (a 600 mm tile repeats every 0.6 world units), so geometry carries UVs in
 * metres instead of 0–1 per face.
 *
 * Call after the geometry is in its final world position.
 *
 * - `planar` (walls, floors, ceilings, roofs, anything faceted): per triangle,
 *   horizontal faces map world x/z; every other face maps the horizontal
 *   distance along the face and the height (or the distance up a slope), so a
 *   diagonal wall or a pitched roof is never stretched.
 * - `box` (curved props): per triangle, project on the dominant world axis.
 *   Cheaper to read on rounded shapes; at most 1.41× stretch on diagonals.
 *
 * Returns a non-indexed geometry (each triangle needs its own UVs). The input
 * is disposed when a new geometry is created.
 */
export function applyWorldUVs(
  geometry: THREE.BufferGeometry,
  options: { mode?: "planar" | "box"; rotationRad?: number } = {},
): THREE.BufferGeometry {
  const mode = options.mode ?? "planar";
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  if (source !== geometry) geometry.dispose();
  const position = source.getAttribute("position") as THREE.BufferAttribute;
  const count = position.count;
  const uv = new Float32Array(count * 2);
  const cos = Math.cos(options.rotationRad ?? 0);
  const sin = Math.sin(options.rotationRad ?? 0);

  for (let i = 0; i + 2 < count; i += 3) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const abx = position.getX(i + 1) - x, aby = position.getY(i + 1) - y, abz = position.getZ(i + 1) - z;
    const acx = position.getX(i + 2) - x, acy = position.getY(i + 2) - y, acz = position.getZ(i + 2) - z;
    let nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    let lengthSq = nx * nx + ny * ny + nz * nz;
    if (lengthSq < 1e-20) { nx = 0; ny = 1; nz = 0; lengthSq = 1; }
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
    const horizontal = mode !== "box" && ay > 0.92 * Math.sqrt(lengthSq);
    // A face has one texture basis, shared by all three corners. Box
    // projection only needs the dominant axis and never normalizes it.
    let tx = 0, tz = 0, bx = 0, by = 0, bz = 0;
    if (mode !== "box" && !horizontal) {
      const inverseLength = 1 / Math.sqrt(lengthSq);
      nx *= inverseLength; ny *= inverseLength; nz *= inverseLength;
      const h = Math.sqrt(nx * nx + nz * nz);
      tx = nz / h; tz = -nx / h;
      bx = ny * tz; by = h; bz = -ny * tx;
    }

    for (let k = 0; k < 3; k += 1) {
      const px = position.getX(i + k), py = position.getY(i + k), pz = position.getZ(i + k);
      let u: number;
      let v: number;
      if (mode === "box") {
        if (ay >= ax && ay >= az) {
          u = px;
          v = pz;
        } else if (ax >= az) {
          u = pz;
          v = py;
        } else {
          u = px;
          v = py;
        }
      } else if (horizontal) {
        // Floors, ceilings, flat roofs: plan-aligned, optionally rotated.
        u = px * cos + pz * sin;
        v = -px * sin + pz * cos;
      } else {
        // Tangent runs horizontally along the face; bitangent goes up it.
        u = px * tx + pz * tz;
        v = px * bx + py * by + pz * bz;
      }
      uv[(i + k) * 2] = u;
      uv[(i + k) * 2 + 1] = v;
    }
  }

  source.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  if (!source.getAttribute("normal")) source.computeVertexNormals();
  return source;
}

/** Drop every attribute except position, normal and uv so pieces merge cleanly. */
export function keepMergeAttributes(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== "position" && name !== "normal" && name !== "uv") geometry.deleteAttribute(name);
  }
  geometry.morphAttributes = {};
  return geometry;
}

/** Roof tile rows follow each slope, including shallow pitches treated as floors by planar UVs. */
export function applyRoofUVs(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  if (source !== geometry) geometry.dispose();
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  const uv = source.getAttribute("uv");
  const n = new THREE.Vector3(); const t = new THREE.Vector3(); const b = new THREE.Vector3(); const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 3) {
    n.fromBufferAttribute(normal, i).normalize();
    if (Math.hypot(n.x, n.z) < 1e-6) continue;
    t.set(n.z, 0, -n.x).normalize(); b.crossVectors(n, t).normalize();
    for (let k = 0; k < 3; k++) {
      p.fromBufferAttribute(position, i + k);
      uv.setXY(i + k, p.dot(t), p.dot(b));
    }
  }
  return source;
}
