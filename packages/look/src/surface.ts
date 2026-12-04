import { BufferAttribute, BufferGeometry, type InterleavedBufferAttribute } from "three";

/**
 * How a face is laid with a look: texture coordinates in metres, and the split
 * of a wall's solid into the faces that look outdoors and the rest. Plain
 * geometry on plain arrays: any renderer takes it.
 */

/** The outdoor face of a wall: which side, and the plan-space unit normal it looks along (x right, y down; world z is plan y). */
export interface OutdoorFace {
  side: "left" | "right";
  normal: { x: number; y: number };
}

/** The top band of a stack is what reaches the eaves; plinth bands sit below it. */
export function topBand<T>(stack: readonly T[]): T | undefined {
  return stack[stack.length - 1];
}

/**
 * Texture coordinates in metres, laid in the face's own plane: along the
 * horizontal edge of the face, and up the slope. Walls get (along the wall, up),
 * a pitched roof gets (across the slope, down the slope), flat roofs and floors
 * get (x, z). Every texture in the library is laid out in metres, so a brick is
 * a brick wherever the wall is.
 */
export function planarUv(positions: ArrayLike<number>, normals: ArrayLike<number>, vertexCount: number): Float32Array {
  const uv = new Float32Array(vertexCount * 2);
  for (let i = 0; i < vertexCount; i += 1) {
    const x = positions[i * 3]!, y = positions[i * 3 + 1]!, z = positions[i * 3 + 2]!;
    const nx = normals[i * 3]!, ny = normals[i * 3 + 1]!, nz = normals[i * 3 + 2]!;
    const flat = Math.hypot(nx, nz);
    if (flat < 0.02) {
      uv[i * 2] = x;
      uv[i * 2 + 1] = z;
      continue;
    }
    // t = up × n, normalised: horizontal, along the face. b = n × t: up the slope.
    const tx = nz / flat, tz = -nx / flat;
    const bx = ny * tz, by = nz * tx - nx * tz, bz = -ny * tx;
    uv[i * 2] = x * tx + z * tz;
    uv[i * 2 + 1] = x * bx + y * by + z * bz;
  }
  return uv;
}

/** Adds metre texture coordinates to a geometry that has normals and none yet. */
export function withPlanarUv(geometry: BufferGeometry): BufferGeometry {
  const position = geometry.getAttribute("position");
  if (!position || geometry.getAttribute("uv")) return geometry;
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const uv = planarUv(
    (position as BufferAttribute).array,
    (normal as BufferAttribute).array,
    position.count,
  );
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  return geometry;
}

/**
 * Splits a non-indexed world-space wall solid into the triangles that face
 * `normal` (plan space) and all the rest. Faces are told apart by their own
 * normal, so a mitered corner still counts its long face and nothing else.
 * The first geometry carries texture coordinates; the second is the remainder.
 */
export function splitFacing(
  source: BufferGeometry,
  normal: { x: number; y: number },
): { facing: BufferGeometry | null; rest: BufferGeometry | null } {
  const position = source.getAttribute("position") as BufferAttribute | undefined;
  const norm = source.getAttribute("normal") as BufferAttribute | undefined;
  if (!position || !norm || source.index) return { facing: null, rest: source };
  const count = position.count;
  const facingIdx: number[] = [];
  const restIdx: number[] = [];
  for (let t = 0; t + 2 < count; t += 3) {
    // The first vertex's normal stands for the flat triangle.
    const dot = norm.getX(t) * normal.x + norm.getZ(t) * normal.y;
    (dot > 0.9 ? facingIdx : restIdx).push(t);
  }
  if (facingIdx.length === 0) return { facing: null, rest: source };
  const pick = (starts: number[], withUv: boolean): BufferGeometry => {
    const pos = new Float32Array(starts.length * 9);
    const nrm = new Float32Array(starts.length * 9);
    starts.forEach((start, n) => {
      for (let v = 0; v < 3; v += 1) {
        pos[n * 9 + v * 3] = position.getX(start + v);
        pos[n * 9 + v * 3 + 1] = position.getY(start + v);
        pos[n * 9 + v * 3 + 2] = position.getZ(start + v);
        nrm[n * 9 + v * 3] = norm.getX(start + v);
        nrm[n * 9 + v * 3 + 1] = norm.getY(start + v);
        nrm[n * 9 + v * 3 + 2] = norm.getZ(start + v);
      }
    });
    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("normal", new BufferAttribute(nrm, 3));
    if (withUv) g.setAttribute("uv", new BufferAttribute(planarUv(pos, nrm, starts.length * 3), 2));
    return g;
  };
  return {
    facing: pick(facingIdx, true),
    rest: restIdx.length === 0 ? null : pick(restIdx, false),
  };
}

/**
 * Puts the triangles that look up (a roof's skin) first and everything else
 * (the underside under the eaves, the edge round the slab) after, as two draw
 * groups: group 0 takes the covering, group 1 the soffit and fascia paint.
 */
export function withSkinGroup(geometry: BufferGeometry): BufferGeometry {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute("position");
  if (!position) return geometry;
  if (!source.getAttribute("normal")) source.computeVertexNormals();
  const normal = source.getAttribute("normal");
  const up: number[] = [], rest: number[] = [];
  for (let i = 0; i + 2 < position.count; i += 3) (normal.getY(i) > 0.2 ? up : rest).push(i);
  const out = regroup(source, up, rest);
  if (source !== geometry) source.dispose();
  geometry.dispose();
  return out;
}

/**
 * A wall's solid with the triangles that face any of the outdoor normals (plan
 * space) first, as group 0 with texture coordinates in metres, and the rest as
 * group 1. One geometry, two materials: the cladding on the outside, the cheap
 * flat one everywhere else. Null when nothing faces outdoors.
 */
export function withOutdoorGroup(geometry: BufferGeometry, outdoors: readonly { x: number; y: number }[]): BufferGeometry | null {
  const source = geometry.index ? geometry.toNonIndexed() : geometry;
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  if (!position || !normal) return null;
  const facing: number[] = [], rest: number[] = [];
  for (let t = 0; t + 2 < position.count; t += 3) {
    const looksOut = outdoors.some((n) => normal.getX(t) * n.x + normal.getZ(t) * n.y > 0.9);
    (looksOut ? facing : rest).push(t);
  }
  if (facing.length === 0) {
    if (source !== geometry) source.dispose();
    return null;
  }
  const out = regroup(source, facing, rest);
  const uv = planarUv((out.getAttribute("position") as BufferAttribute).array, (out.getAttribute("normal") as BufferAttribute).array, out.getAttribute("position").count);
  out.setAttribute("uv", new BufferAttribute(uv, 2));
  if (source !== geometry) source.dispose();
  return out;
}

/** The triangles starting at each index of `first`, then those of `second`, as groups 0 and 1. */
function regroup(source: BufferGeometry, first: readonly number[], second: readonly number[]): BufferGeometry {
  const position = source.getAttribute("position");
  const normal = source.getAttribute("normal");
  const out = new BufferGeometry();
  const gather = (attribute: BufferAttribute | InterleavedBufferAttribute) => {
    const array = new Float32Array((first.length + second.length) * 3 * attribute.itemSize);
    let k = 0;
    for (const start of [...first, ...second]) for (let v = 0; v < 3; v += 1) for (let c = 0; c < attribute.itemSize; c += 1) array[k++] = attribute.getComponent(start + v, c);
    return new BufferAttribute(array, attribute.itemSize);
  };
  out.setAttribute("position", gather(position));
  out.setAttribute("normal", gather(normal));
  out.addGroup(0, first.length * 3, 0);
  out.addGroup(first.length * 3, second.length * 3, 1);
  return out;
}
