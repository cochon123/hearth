import * as THREE from "three";
import { closePolygon, distanceToPolygonBoundary, signedPolygonArea } from "@/core/geometry/polygons";
import type { RoofElement } from "@/core/model/elements";

/** Solid slab depth so a flat roof does not z-fight or self-shadow as a paper plane. */
export const FLAT_ROOF_THICKNESS_M = 0.18;
/** Embed the underside into wall tops so the roof perimeter stays sealed. */
export const FLAT_ROOF_LIFT_M = -.002;
/** Cap faces larger than this interpolate depth badly and pop while orbiting. */
export const ROOF_MAX_EDGE_M = 3.5;
const PITCHED_ROOF_TARGET_EDGE_M = 3.2;
const PITCHED_ROOF_MAX_SUBDIVISIONS = 3;

type Vec3 = [number, number, number];

function distSq(a: Vec3, b: Vec3): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return dx * dx + dy * dy + dz * dz;
}

function mid(a: Vec3, b: Vec3): Vec3 {
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
}

function subdivideTri(a: Vec3, b: Vec3, c: Vec3, maxEdgeSq: number, out: number[], depth: number) {
  if (depth > 12) {
    out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    return;
  }
  const ab = distSq(a, b);
  const bc = distSq(b, c);
  const ca = distSq(c, a);
  const longest = Math.max(ab, bc, ca);
  if (longest <= maxEdgeSq) {
    out.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    return;
  }
  if (ab >= bc && ab >= ca) {
    const m = mid(a, b);
    subdivideTri(a, m, c, maxEdgeSq, out, depth + 1);
    subdivideTri(m, b, c, maxEdgeSq, out, depth + 1);
    return;
  }
  if (bc >= ca) {
    const m = mid(b, c);
    subdivideTri(a, b, m, maxEdgeSq, out, depth + 1);
    subdivideTri(a, m, c, maxEdgeSq, out, depth + 1);
    return;
  }
  const m = mid(c, a);
  subdivideTri(a, b, m, maxEdgeSq, out, depth + 1);
  subdivideTri(m, b, c, maxEdgeSq, out, depth + 1);
}

/** Break giant triangles so GPU depth stays stable while the camera moves. */
function tessellateGeometry(geom: THREE.BufferGeometry, maxEdgeM = ROOF_MAX_EDGE_M): THREE.BufferGeometry {
  const pos = geom.getAttribute("position");
  if (!pos || pos.count < 3) return geom;
  const maxEdgeSq = maxEdgeM * maxEdgeM;
  const out: number[] = [];
  const read = (i: number): Vec3 => [pos.getX(i), pos.getY(i), pos.getZ(i)];
  const index = geom.index;
  const vertCount = index ? index.count : pos.count;
  for (let i = 0; i + 2 < vertCount; i += 3) {
    const ia = index ? index.getX(i) : i;
    const ib = index ? index.getX(i + 1) : i + 1;
    const ic = index ? index.getX(i + 2) : i + 2;
    subdivideTri(read(ia), read(ib), read(ic), maxEdgeSq, out, 0);
  }
  const next = new THREE.BufferGeometry();
  next.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  next.computeVertexNormals();
  return next;
}

export function extrudePlanPolygon(
  polygon: readonly { x: number; y: number }[],
  elevationMm: number,
  thicknessM: number,
  liftM = 0,
): THREE.BufferGeometry {
  if (polygon.length < 3) return new THREE.BufferGeometry();
  const shape = new THREE.Shape();
  shape.moveTo(polygon[0]!.x * 0.001, -polygon[0]!.y * 0.001);
  for (let i = 1; i < polygon.length; i += 1) {
    shape.lineTo(polygon[i]!.x * 0.001, -polygon[i]!.y * 0.001);
  }
  shape.closePath();
  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessM,
    bevelEnabled: false,
  });
  geom.rotateX(-Math.PI / 2);
  geom.translate(0, elevationMm * 0.001 + liftM, 0);
  const tessellated = tessellateGeometry(geom);
  geom.dispose();
  return tessellated;
}

function flatRoofGeometry(roof: RoofElement, elevationMm: number): THREE.BufferGeometry {
  return extrudePlanPolygon(roof.polygon, elevationMm, FLAT_ROOF_THICKNESS_M, FLAT_ROOF_LIFT_M);
}

type Triangle = [number, number, number];

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}:${b}` : `${b}:${a}`;
}

function midpointIndex(
  a: number,
  b: number,
  points: { x: number; y: number }[],
  cache: Map<string, number>,
): number {
  const key = edgeKey(a, b);
  const existing = cache.get(key);
  if (existing !== undefined) return existing;
  const pa = points[a]!;
  const pb = points[b]!;
  const index = points.length;
  points.push({ x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 });
  cache.set(key, index);
  return index;
}

function refineRoofMesh(points: { x: number; y: number }[], triangles: Triangle[], depth: number): Triangle[] {
  let refined = triangles;
  for (let step = 0; step < depth; step += 1) {
    const midpoints = new Map<string, number>();
    const next: Triangle[] = [];
    for (const [a, b, c] of refined) {
      const ab = midpointIndex(a, b, points, midpoints);
      const bc = midpointIndex(b, c, points, midpoints);
      const ca = midpointIndex(c, a, points, midpoints);
      next.push([a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]);
    }
    refined = next;
  }
  return refined;
}

function principalAxes(points: readonly { x: number; y: number }[]) {
  const centerX = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const centerY = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const point of points) {
    const dx = point.x - centerX;
    const dy = point.y - centerY;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  const angle = Math.abs(xy) < 1e-8 && Math.abs(xx - yy) < 1e-8
    ? 0
    : 0.5 * Math.atan2(2 * xy, xx - yy);
  const long = { x: Math.cos(angle), y: Math.sin(angle) };
  return { long, cross: { x: -long.y, y: long.x } };
}

type Plan = { x: number; y: number };

/** True when every turn of the outline goes the same way: a rectangle, a trapezoid, a hexagon. */
function isConvex(polygon: readonly Plan[]): boolean {
  let sign = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!, b = polygon[(i + 1) % polygon.length]!, c = polygon[(i + 2) % polygon.length]!;
    const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(turn) < 1e-6) continue;
    if (sign !== 0 && Math.sign(turn) !== sign) return false;
    sign = Math.sign(turn);
  }
  return sign !== 0;
}

/** Keeps the part of a convex outline where `normal · p ≤ offset` (Sutherland–Hodgman against one line). */
function clipHalfPlane(ring: readonly Plan[], normal: Plan, offset: number): Plan[] {
  const out: Plan[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const da = normal.x * a.x + normal.y * a.y - offset, db = normal.x * b.x + normal.y * b.y - offset;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const t = da / (da - db);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/**
 * The flat faces of a roof over a convex outline, as plan polygons: a hip roof's
 * are the parts of the outline nearest each edge, a gable's its two halves, a
 * shed's the whole. Triangulating each face on its own puts a mesh edge along
 * every ridge and hip, so the refined mesh follows them exactly instead of
 * cutting across them in triangular facets.
 */
function convexRoofFaces(roof: RoofElement, polygon: readonly Plan[]): Plan[][] | null {
  if (!isConvex(polygon)) return null;
  if (roof.roofType === "hip") {
    const inward = signedPolygonArea(polygon) > 0 ? 1 : -1;
    // Inward unit normal and offset of each edge's line: distance to the edge is `n · p - c`.
    const lines = polygon.map((a, i) => {
      const b = polygon[(i + 1) % polygon.length]!;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const n = { x: -(b.y - a.y) / length * inward, y: (b.x - a.x) / length * inward };
      return { n, c: n.x * a.x + n.y * a.y };
    });
    return lines.map((mine, i) => {
      let ring: Plan[] = [...polygon];
      lines.forEach((other, j) => {
        if (j === i || ring.length < 3) return;
        // Nearer to this edge than to the other: (n_i − n_j) · p ≤ c_i − c_j.
        const n = { x: mine.n.x - other.n.x, y: mine.n.y - other.n.y };
        const c = mine.c - other.c;
        if (Math.hypot(n.x, n.y) < 1e-9) {
          if (c < 0) ring = [];
          return;
        }
        ring = clipHalfPlane(ring, n, c);
      });
      return ring;
    }).filter((ring) => ring.length >= 3);
  }
  if (roof.roofType === "shed") return [[...polygon]];
  if (roof.roofType !== "gable") return null;
  const { cross } = principalAxes(polygon);
  const values = polygon.map((p) => p.x * cross.x + p.y * cross.y);
  const mid = (Math.min(...values) + Math.max(...values)) / 2;
  return [clipHalfPlane(polygon, cross, mid), clipHalfPlane(polygon, { x: -cross.x, y: -cross.y }, -mid)].filter((ring) => ring.length >= 3);
}

/** Unique plan points and fan triangles of a set of face polygons. */
function fanTriangles(rings: readonly Plan[][]): { points: Plan[]; triangles: Triangle[] } {
  const points: Plan[] = [];
  const index = new Map<string, number>();
  const at = (p: Plan): number => {
    const key = `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
    let found = index.get(key);
    if (found === undefined) {
      found = points.length;
      points.push({ x: p.x, y: p.y });
      index.set(key, found);
    }
    return found;
  };
  const triangles: Triangle[] = [];
  for (const ring of rings) {
    for (let i = 1; i + 1 < ring.length; i += 1) {
      const a = at(ring[0]!), b = at(ring[i]!), c = at(ring[i + 1]!);
      if (a !== b && b !== c && a !== c) triangles.push([a, b, c]);
    }
  }
  return { points, triangles };
}

function pitchedRoofGeometry(roof: RoofElement, polygon: { x: number; y: number }[], elevationMm: number): THREE.BufferGeometry {
  const faces = convexRoofFaces(roof, polygon);
  let points: { x: number; y: number }[];
  let triangles: Triangle[];
  if (faces && faces.length > 0) {
    ({ points, triangles } = fanTriangles(faces));
  } else {
    const contour = polygon.map((point) => new THREE.Vector2(point.x, point.y));
    const faceIndices = THREE.ShapeUtils.triangulateShape(contour, []);
    if (faceIndices.length === 0) return new THREE.BufferGeometry();
    points = polygon.map((point) => ({ x: point.x, y: point.y }));
    triangles = faceIndices.map((face) => [face[0]!, face[1]!, face[2]!] as Triangle);
  }
  if (triangles.length === 0) return new THREE.BufferGeometry();
  const xs = polygon.map((point) => point.x);
  const ys = polygon.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const diagonalM = Math.hypot(maxX - minX, maxY - minY) * 0.001;
  const depth = Math.max(0, Math.min(
    PITCHED_ROOF_MAX_SUBDIVISIONS,
    Math.ceil(Math.log2(Math.max(1, diagonalM / PITCHED_ROOF_TARGET_EDGE_M))),
  ));
  const refined = refineRoofMesh(points, triangles, depth);
  const { cross } = principalAxes(polygon);
  const projections = polygon.map((point) => point.x * cross.x + point.y * cross.y);
  const crossMin = Math.min(...projections);
  const crossMax = Math.max(...projections);
  const pitchRad = (Math.max(0, Math.min(roof.pitchDeg, 75)) * Math.PI) / 180;
  const pitchRise = Math.tan(pitchRad);
  const baseY = elevationMm * 0.001;
  const positions: number[] = [];
  const indices: number[] = [];

  for (const point of points) {
    let riseMm = 0;
    if (roof.roofType === "gable") {
      const across = point.x * cross.x + point.y * cross.y;
      riseMm = Math.max(0, Math.min(across - crossMin, crossMax - across)) * pitchRise;
    } else if (roof.roofType === "shed") {
      const across = point.x * cross.x + point.y * cross.y;
      riseMm = Math.max(0, across - crossMin) * pitchRise;
    } else {
      riseMm = distanceToPolygonBoundary(point, polygon) * pitchRise;
    }
    positions.push(point.x * 0.001, baseY + riseMm * 0.001, point.y * 0.001);
  }

  for (const [a, b, c] of refined) {
    const pa = points[a]!;
    const pb = points[b]!;
    const pc = points[c]!;
    // Plan y maps to world +z, so a clockwise plan triangle faces world +y.
    const area2 = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x);
    if (area2 <= 0) indices.push(a, b, c);
    else indices.push(a, c, b);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  return geometry;
}

export function buildRoofTopGeometry(roof: RoofElement, elevationMm: number): THREE.BufferGeometry {
  const polygon = closePolygon(roof.polygon).filter((point, index, points) => {
    const previous = points[(index + points.length - 1) % points.length]!;
    return Math.hypot(point.x - previous.x, point.y - previous.y) > 0.01;
  });
  if (polygon.length < 3 || Math.abs(signedPolygonArea(polygon)) < 1) return new THREE.BufferGeometry();
  if (roof.roofType === "flat" || roof.pitchDeg <= 0) {
    return flatRoofGeometry({ ...roof, polygon }, elevationMm);
  }
  return pitchedRoofGeometry(roof, polygon, elevationMm);
}

export function buildRoofGeometry(roof: RoofElement, elevationMm: number): THREE.BufferGeometry {
  const top = buildRoofTopGeometry(roof, elevationMm);
  if (roof.roofType === "flat" || roof.pitchDeg <= 0 || !top.getAttribute("position")) return top;
  const positions: number[] = [], edges = new Map<string, { a: Vec3; b: Vec3; count: number }>();
  const p = top.getAttribute("position"), index = top.index;
  const read = (i: number): Vec3 => [p.getX(i), p.getY(i), p.getZ(i)];
  const lower = (a: Vec3): Vec3 => [a[0], a[1] - FLAT_ROOF_THICKNESS_M, a[2]];
  const tri = (a: Vec3, b: Vec3, c: Vec3) => positions.push(...a, ...b, ...c);
  const keyPoint = (a: Vec3) => a.map(x => Math.round(x * 1e5)).join(",");
  for (let i = 0; i < (index?.count ?? p.count); i += 3) {
    const corners = [0, 1, 2].map(k => read(index ? index.getX(i + k) : i + k));
    tri(corners[0]!, corners[1]!, corners[2]!);
    tri(lower(corners[0]!), lower(corners[2]!), lower(corners[1]!));
    for (let k = 0; k < 3; k++) {
      const a = corners[k]!, b = corners[(k + 1) % 3]!;
      const key = [keyPoint(a), keyPoint(b)].sort().join("|");
      const edge = edges.get(key);
      if (edge) edge.count++; else edges.set(key, { a, b, count: 1 });
    }
  }
  for (const { a, b, count } of edges.values()) if (count === 1) {
    tri(a, lower(a), lower(b)); tri(a, lower(b), b);
    const base = elevationMm * .001 - .002;
    const ha = Math.max(0, lower(a)[1] - base), hb = Math.max(0, lower(b)[1] - base);
    const length = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (Math.max(ha, hb) < 1e-6 || length < 1e-6) continue;
    const points = [new THREE.Vector2(0, 0), new THREE.Vector2(length, 0)];
    if (hb > 1e-6) points.push(new THREE.Vector2(length, hb));
    if (ha > 1e-6) points.push(new THREE.Vector2(0, ha));
    const shape = new THREE.Shape(points); shape.closePath();
    const end = new THREE.ExtrudeGeometry(shape, { depth: .12, bevelEnabled: false, steps: 1 });
    const along = new THREE.Vector3((b[0] - a[0]) / length, 0, (b[2] - a[2]) / length);
    const out = new THREE.Vector3(-along.z, 0, along.x);
    end.applyMatrix4(new THREE.Matrix4().makeBasis(along, new THREE.Vector3(0, 1, 0), out).setPosition(a[0] - out.x * .12, base, a[2] - out.z * .12));
    for (const value of end.getAttribute("position").array) positions.push(value);
    end.dispose();
  }
  top.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export { withSkinGroup as withSoffitGroup } from "@hearth/look";
