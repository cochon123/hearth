import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/**
 * Object-space solids, cached by size and quality. Callers clone and bake the
 * element transform themselves — the cache must stay unmoved so the next
 * chair of the same size is free.
 *
 * Dimensions are metres. Geometries are centred on the origin, Y up.
 */

const cache = new Map<string, THREE.BufferGeometry>();
const CACHE_LIMIT = 1024;

function q(metres: number): number {
  return Math.round(metres * 1000) / 1000;
}

function strip(input: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = input.index ? input.toNonIndexed() : input;
  if (geometry !== input) input.dispose();
  for (const name of Object.keys(geometry.attributes)) {
    if (name !== "position" && name !== "normal") geometry.deleteAttribute(name);
  }
  if (!geometry.getAttribute("normal")) geometry.computeVertexNormals();
  geometry.morphAttributes = {};
  const position = geometry.getAttribute("position");
  const kept: number[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < position.count; i += 3) {
    a.fromBufferAttribute(position, i); b.fromBufferAttribute(position, i + 1); c.fromBufferAttribute(position, i + 2);
    if (b.sub(a).cross(c.sub(a)).lengthSq() > 1e-24) kept.push(i, i + 1, i + 2);
  }
  if (kept.length !== position.count) for (const [name, attribute] of Object.entries(geometry.attributes)) {
    const array = new Float32Array(kept.length * attribute.itemSize);
    for (let i = 0; i < kept.length; i++) for (let k = 0; k < attribute.itemSize; k++) array[i * attribute.itemSize + k] = attribute.array[kept[i]! * attribute.itemSize + k]!;
    geometry.setAttribute(name, new THREE.BufferAttribute(array, attribute.itemSize));
  }
  return geometry;
}

function cached(key: string, build: () => THREE.BufferGeometry): THREE.BufferGeometry {
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const geometry = strip(build());
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) { cache.get(oldest)?.dispose(); cache.delete(oldest); }
  }
  cache.set(key, geometry);
  return geometry;
}

/**
 * Three's RoundedBoxGeometry silhouette and normals, without its curved UV
 * calculation: compose supplies our metre-scale UVs. Round indexed vertices
 * before expanding triangles so shared vertices are calculated only once.
 * Adapted from Three.js; see THIRD_PARTY_NOTICES.md.
 */
function bevelledBox(width: number, height: number, depth: number, segments: number, radius: number): THREE.BufferGeometry {
  const total = segments * 2 + 1;
  const geometry = new THREE.BoxGeometry(1, 1, 1, total, total, total);
  const position = geometry.getAttribute("position"), normal = geometry.getAttribute("normal");
  const inner = new THREE.Vector3(width / 2 - radius, height / 2 - radius, depth / 2 - radius);
  const point = new THREE.Vector3(), direction = new THREE.Vector3();
  const halfSegment = 0.5 / total;
  for (let i = 0; i < position.count; i++) {
    point.fromBufferAttribute(position, i);
    direction.copy(point);
    direction.x -= Math.sign(direction.x) * halfSegment;
    direction.y -= Math.sign(direction.y) * halfSegment;
    direction.z -= Math.sign(direction.z) * halfSegment;
    direction.normalize();
    position.setXYZ(i, inner.x * Math.sign(point.x) + direction.x * radius, inner.y * Math.sign(point.y) + direction.y * radius, inner.z * Math.sign(point.z) + direction.z * radius);
    normal.setXYZ(i, direction.x, direction.y, direction.z);
  }
  geometry.deleteAttribute("uv");
  return geometry;
}

function puff(
  geometry: THREE.BufferGeometry,
  axis: "x" | "y" | "z",
  span: number,
  amount: number,
): void {
  if (amount <= 0) return;
  const position = geometry.getAttribute("position");
  const half = Math.max(span / 2, 1e-4);
  geometry.computeBoundingBox();
  const size = geometry.boundingBox!.getSize(new THREE.Vector3());
  const spans = [size.x / 2, size.y / 2, size.z / 2];
  const ax = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  const u = (ax + 1) % 3;
  const v = (ax + 2) % 3;
  for (let i = 0; i < position.count; i += 1) {
    const p = [position.getX(i)!, position.getY(i)!, position.getZ(i)!];
    const n = (p[ax] ?? 0) / half;
    if (Math.abs(n) < 0.35) continue;
    const a = (p[u] ?? 0) / spans[u]!;
    const b = (p[v] ?? 0) / spans[v]!;
    const dome = Math.max(0, 1 - a * a - b * b);
    const lift = amount * dome * Math.min(1, (Math.abs(n) - 0.35) / 0.65);
    p[ax] = (p[ax] ?? 0) + Math.sign(n) * lift;
    position.setXYZ(i, p[0]!, p[1]!, p[2]!);
  }
  position.needsUpdate = true;
}

/** Soft rectangular solid. `bulge` domes both faces along Y (or `puffAxis`) so cushions are not boxes. */
export function roundedBox(
  width: number,
  height: number,
  depth: number,
  radius: number,
  segments: number,
  bulge = 0,
  puffAxis: "x" | "y" | "z" = "y",
): THREE.BufferGeometry {
  const w = Math.max(q(width), 0.004);
  const h = Math.max(q(height), 0.004);
  const d = Math.max(q(depth), 0.004);
  const seg = Math.max(1, Math.round(segments));
  const puffM = q(bulge);
  const key = `rb:${w}:${h}:${d}:${q(radius)}:${seg}:${puffM}:${puffAxis}`;
  return cached(key, () => {
    const rad = Math.min(Math.max(radius, 0.001), w / 2, h / 2, d / 2) * 0.96;
    let geometry: THREE.BufferGeometry;
    if (puffM > 0) {
      // RoundedBoxGeometry only tessellates the bevels: its face is one quad.
      // A uniform face grid gives the cushion a centre that can actually dome.
      const grid = seg + 2;
      geometry = new THREE.BoxGeometry(w, h, d, grid, grid, grid);
      const position = geometry.getAttribute("position");
      const inner = new THREE.Vector3(w / 2 - rad, h / 2 - rad, d / 2 - rad);
      const p = new THREE.Vector3(), clamp = new THREE.Vector3(), normal = new THREE.Vector3();
      for (let i = 0; i < position.count; i += 1) {
        p.fromBufferAttribute(position, i);
        clamp.set(Math.max(-inner.x, Math.min(inner.x, p.x)), Math.max(-inner.y, Math.min(inner.y, p.y)), Math.max(-inner.z, Math.min(inner.z, p.z)));
        normal.subVectors(p, clamp).normalize();
        p.copy(clamp).addScaledVector(normal, rad);
        position.setXYZ(i, p.x, p.y, p.z);
      }
    } else geometry = bevelledBox(w, h, d, seg, rad);
    const span = puffAxis === "x" ? w : puffAxis === "y" ? h : d;
    puff(geometry, puffAxis, span, puffM);
    if (puffM > 0) {
      geometry.deleteAttribute("normal"); geometry.deleteAttribute("uv");
      const welded = mergeVertices(geometry, 0.00001);
      geometry.dispose(); geometry = welded;
    }
    if (puffM > 0) geometry.computeVertexNormals();
    return geometry;
  });
}

/** Hard-edged slab. Flat panels (doors, shelves, screens) stay crisp and cheap. */
export function box(width: number, height: number, depth: number): THREE.BufferGeometry {
  const w = Math.max(q(width), 0.001);
  const h = Math.max(q(height), 0.001);
  const d = Math.max(q(depth), 0.001);
  return cached(`box:${w}:${h}:${d}`, () => {
    // A tiny arris catches light on joinery, appliances and tabletops.
    // Thin screens and grille slots keep their inexpensive sharp silhouette.
    const narrow = Math.min(w, h, d);
    return narrow >= 0.012 && Math.max(w, h, d) >= 0.08
      ? bevelledBox(w, h, d, 1, Math.min(0.003, narrow * 0.12))
      : new THREE.BoxGeometry(w, h, d);
  });
}

export function planPrism(points: readonly [number, number][], height: number): THREE.BufferGeometry {
  return cached(`prism:${points.map(p => p.map(q).join(",")).join(";")}:${q(height)}`, () => {
    const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
    shape.closePath();
    return new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false, steps: 1 }).rotateX(-Math.PI / 2).translate(0, -height / 2, 0);
  });
}

export function curvedPanel(radius: number, width: number, height: number, depth: number): THREE.BufferGeometry {
  return cached(`curved:${q(radius)}:${q(width)}:${q(height)}:${q(depth)}`, () => {
    const geometry = new THREE.BoxGeometry(width, height, depth, 8, 1, 1);
    const p = geometry.getAttribute("position");
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + Math.sqrt(Math.max(0, radius * radius - p.getX(i) ** 2)) - radius);
    geometry.computeVertexNormals();
    return geometry;
  });
}

/** Cylinder or cone. `axis` is baked in so a star base can spin with yaw alone. */
export function cylinder(
  radiusTop: number,
  radiusBottom: number,
  length: number,
  radial: number,
  axis: "x" | "y" | "z" = "y",
): THREE.BufferGeometry {
  const rt = Math.max(q(radiusTop), 0.001);
  const rb = Math.max(q(radiusBottom), 0.001);
  const len = Math.max(q(length), 0.001);
  const seg = Math.max(3, Math.round(radial));
  const key = `cyl:${rt}:${rb}:${len}:${seg}:${axis}`;
  return cached(key, () => {
    const geometry = new THREE.CylinderGeometry(rt, rb, len, seg);
    if (axis === "x") geometry.rotateZ(Math.PI / 2);
    if (axis === "z") geometry.rotateX(Math.PI / 2);
    geometry.computeVertexNormals();
    return geometry;
  });
}

/** Leg that narrows toward the floor. */
export function taperedLeg(
  height: number,
  radiusTop: number,
  radiusBottom: number,
  radial: number,
): THREE.BufferGeometry {
  return cylinder(radiusTop, radiusBottom, height, radial, "y");
}

export function sphere(radius: number, widthSeg: number, heightSeg: number): THREE.BufferGeometry {
  const r = Math.max(q(radius), 0.001);
  const ws = Math.max(3, Math.round(widthSeg));
  const hs = Math.max(2, Math.round(heightSeg));
  return cached(`sph:${r}:${ws}:${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
}

export function torus(radius: number, tube: number, radial: number, tubular: number): THREE.BufferGeometry {
  const r = Math.max(q(radius), 0.002);
  const t = Math.max(q(tube), 0.001);
  const rs = Math.max(3, Math.round(radial));
  const ts = Math.max(3, Math.round(tubular));
  return cached(`tor:${r}:${t}:${rs}:${ts}`, () => new THREE.TorusGeometry(r, t, rs, ts).rotateX(Math.PI / 2));
}

/** Straight or bent rail. Few segments — towel bars and footrests, not ropes. */
export function tube(points: readonly [number, number, number][], radius: number, radial: number): THREE.BufferGeometry {
  const r = Math.max(q(radius), 0.001);
  const seg = Math.max(3, Math.round(radial));
  const key = `tube:${points.map((p) => `${q(p[0])},${q(p[1])},${q(p[2])}`).join(";")}:${r}:${seg}`;
  return cached(key, () => {
    const curve = new THREE.CatmullRomCurve3(
      points.map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      false,
      "catmullrom",
      0.5,
    );
    const tubular = Math.max(points.length * 5, 12);
    const geometry = new THREE.TubeGeometry(curve, tubular, r, seg, false);
    const position = geometry.getAttribute("position");
    const capPositions: number[] = [], capNormals: number[] = [];
    for (const end of [0, 1]) {
      const center = curve.getPointAt(end), normal = curve.getTangentAt(end).multiplyScalar(end ? 1 : -1);
      const offset = end * tubular * (seg + 1);
      for (let i = 0; i < seg; i++) {
        const a = new THREE.Vector3().fromBufferAttribute(position, offset + i);
        const b = new THREE.Vector3().fromBufferAttribute(position, offset + i + 1);
        const corners = a.clone().sub(center).cross(b.clone().sub(center)).dot(normal) > 0 ? [center, a, b] : [center, b, a];
        for (const point of corners) { capPositions.push(...point.toArray()); capNormals.push(...normal.toArray()); }
      }
    }
    const caps = new THREE.BufferGeometry();
    caps.setAttribute("position", new THREE.Float32BufferAttribute(capPositions, 3));
    caps.setAttribute("normal", new THREE.Float32BufferAttribute(capNormals, 3));
    const side = strip(geometry), closed = mergeGeometries([side, caps], false)!;
    side.dispose(); caps.dispose();
    return closed;
  });
}

/** Lampshade: a thick truncated cone, open enough to read as fabric. */
export function shade(radiusBottom: number, radiusTop: number, height: number, radial: number): THREE.BufferGeometry {
  const rb = Math.max(q(radiusBottom), 0.01);
  const rt = Math.max(q(radiusTop), 0.008);
  const h = Math.max(q(height), 0.02);
  const seg = Math.max(6, Math.round(radial));
  return cached(`shade:${rb}:${rt}:${h}:${seg}`, () => {
    const wall = Math.min(rb, rt) * 0.12;
    const points = [
      new THREE.Vector2(rb, -h / 2),
      new THREE.Vector2(rt, h / 2),
      new THREE.Vector2(Math.max(rt - wall, 0.004), h / 2),
      new THREE.Vector2(Math.max(rb - wall, 0.004), -h / 2),
      new THREE.Vector2(rb, -h / 2),
    ];
    const geometry = new THREE.LatheGeometry(points, seg).toNonIndexed();
    const position = geometry.getAttribute("position"), normal = geometry.getAttribute("normal");
    for (let i = 0; i < position.count; i += 3) {
      const y = position.getY(i);
      if (Math.abs(y - position.getY(i + 1)) > 1e-6 || Math.abs(y - position.getY(i + 2)) > 1e-6) continue;
      for (let k = 0; k < 3; k++) normal.setXYZ(i + k, 0, y > 0 ? 1 : -1, 0);
    }
    return geometry;
  });
}

/** How round and how busy a tier is allowed to be. */
export function qualityDetail(quality: "smooth" | "beautiful", lite = false): {
  cushion: number;
  radial: number;
  decor: boolean;
} {
  if (lite) return { cushion: 1, radial: 8, decor: false };
  if (quality === "smooth") return { cushion: 2, radial: 12, decor: false };
  return { cushion: 3, radial: 16, decor: true };
}

/** Release reusable templates when Explore is torn down or a benchmark needs a cold build. */
export function clearPropGeometryCache(): void {
  for (const geometry of cache.values()) geometry.dispose();
  cache.clear();
}

/** Closed ceramic shell with an open recess; the inside normals face the water. */
export function basin(width: number, depth: number, height: number, radial: number): THREE.BufferGeometry {
  const w = q(width), d = q(depth), h = q(height);
  return cached(`basin:${w}:${d}:${h}:${radial}`, () => {
    const profile = [
      new THREE.Vector2(0, 0), new THREE.Vector2(0.50, 0),
      new THREE.Vector2(0.66, h * .035), new THREE.Vector2(0.80, h * .14),
      new THREE.Vector2(0.91, h * .35), new THREE.Vector2(0.975, h * .65),
      new THREE.Vector2(1, h * .92), new THREE.Vector2(.995, h * .985),
      new THREE.Vector2(.965, h), new THREE.Vector2(.89, h),
      new THREE.Vector2(.86, h * .97), new THREE.Vector2(.85, h * .86),
      new THREE.Vector2(.79, h * .59), new THREE.Vector2(.66, h * .38),
      new THREE.Vector2(.48, h * .27), new THREE.Vector2(0, h * .25),
      new THREE.Vector2(0, 0),
    ];
    return new THREE.LatheGeometry(profile, radial).scale(w / 2, 1, d / 2);
  });
}

/** Successive contours of a soft or moulded shell, with smooth normals around its perimeter. */
function loft(rows: number, sides: number, point: (row: number, angle: number) => [number, number, number], loop = false): THREE.BufferGeometry {
  const positions: number[] = [], indices: number[] = [];
  for (let row = 0; row < rows; row++) {
    for (let i = 0; i < sides; i++) {
      positions.push(...point(row, 2 * Math.PI * i / sides));
      if (!loop && row === rows - 1) continue;
      const a = row * sides + i, b = row * sides + (i + 1) % sides;
      const c = ((row + 1) % rows) * sides + i, d = ((row + 1) % rows) * sides + (i + 1) % sides;
      indices.push(a, b, d, a, d, c);
    }
  }
  const shell = new THREE.BufferGeometry();
  shell.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  shell.setIndex(indices);
  shell.computeVertexNormals();
  return shell;
}

/** A wall-hung pan and its low-profile seat. Flat backed, rounded only towards the front. */
export function toiletShell(w: number, d: number, h: number, radial: number, seat = false): THREE.BufferGeometry {
  return cached(`toilet:${q(w)}:${q(d)}:${q(h)}:${radial}:${seat}`, () => {
    // Height, width, rear and front extents in fractions of the fixture size.
    const rows = seat ? [
      [.952, .72, -.27, .39], [.951, .91, -.40, .474], [.972, .95, -.41, .482],
      [.999, .91, -.40, .472], [1, .76, -.29, .410], [.98, .72, -.27, .39],
    ] : [
      [.37, 0, -.19, -.19], [.37, .60, -.50, .12], [.45, .73, -.50, .34],
      [.61, .89, -.50, .438], [.84, .99, -.50, .495], [.924, 1, -.50, .50],
      [.948, .96, -.49, .489], [.948, .78, -.32, .419], [.88, .72, -.27, .39],
      [.64, .53, -.205, .22], [.55, .31, -.17, .06], [.55, 0, -.055, -.055],
    ];
    // A wall-hung pan projects about 540 mm: the fixture's depth also holds the clearance in front.
    const reach = (z: number) => -.5 + (z + .5) * .77;
    return loft(rows.length, radial, (i, angle) => {
      const [y, width, rear, front] = rows[i]!;
      const c = Math.cos(angle), s = Math.sin(angle);
      // A superellipse in plan: a round front and a squared back that sits flat on the wall.
      const x = Math.sign(s) * Math.abs(s) ** (c < 0 ? .45 : .9);
      const along = Math.sign(c) * Math.abs(c) ** (c < 0 ? .35 : .9);
      const back = reach(rear!), nose = reach(front!), mid = (back + nose) / 2;
      return [w * width! * x * .497, h * y!, d * (mid + (nose - mid) * along)];
    }, seat);
  });
}

/** Soft seat pads keep a welt at their perimeter. Scatter cushions taper to a thin sewn edge. */
export function upholstery(width: number, height: number, depth: number, radial: number, pillow = false): THREE.BufferGeometry {
  const w = q(width), h = q(height), d = q(depth);
  return cached(`upholstery:${w}:${h}:${d}:${radial}:${pillow}`, () => {
    const profile = pillow
      ? [[0, -.44], [.52, -.48], [.82, -.34], [.96, -.13], [1, 0], [.96, .13], [.82, .34], [.52, .48], [0, .50]]
      : [[0, -.50], [.78, -.48], [.93, -.35], [.995, -.21], [1, -.17], [.995, -.10], [.99, .16], [.90, .40], [.64, .48], [0, .50]];
    const rounded = (n: number) => Math.sign(n) * Math.abs(n) ** (pillow ? .47 : .34);
    return loft(profile.length, radial, (i, angle) => {
      const [scale, z] = profile[i]!;
      return [w * .5 * scale! * rounded(Math.cos(angle)), h * .5 * scale! * rounded(Math.sin(angle)), z! * d];
    });
  });
}

/** A thin piece of cloth folded around a bar, with deeper folds at the loose ends. */
export function foldedTowel(width: number, drop: number): THREE.BufferGeometry {
  const w = q(width), h = q(drop);
  return cached(`towel:${w}:${h}`, () => {
    // Run from the front hem over the bar and down to the shorter back hem.
    const path = [[-1, .042], [-.96, .037], [-.52, .022], [-.10, .018], [0, .016],
      [.014 / h, .010], [.018 / h, 0], [.014 / h, -.010], [0, -.016], [-.24, -.022], [-.61, -.032]];
    const across = 12, length = path.length;
    const p: number[] = [], indices: number[] = [];
    for (let i = 0; i <= across; i++) {
      const t = i / across, x = t - .5;
      const fold = .006 * Math.cos(t * Math.PI * 4) + .004 * Math.sin(t * Math.PI * 2);
      for (const [rise, out] of path) {
        const lift = Math.max(0, Math.min(1, -rise! * 1.6));
        // The cut hem stays straight: a gentle sag only, never a ragged edge.
        const hem = Math.sin(t * Math.PI) * -.004 * lift;
        p.push(x * w * (1 + lift * .041), rise! * h + hem, out! + lift * fold);
      }
      if (i === across) continue;
      for (let j = 1; j < length; j++) {
        const a = i * length + j, b = (i + 1) * length + j;
        indices.push(a - 1, b - 1, b, a - 1, b, a);
      }
    }
    const cloth = new THREE.BufferGeometry();
    cloth.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    cloth.setIndex(indices);
    cloth.computeVertexNormals();
    const n = cloth.getAttribute("normal"), count = p.length / 3;
    const front = [...indices], normals: number[] = Array.from(n.array);
    // The back sheet is the front pushed inwards, with its own reversed normals.
    for (let i = 0; i < count; i++) {
      p.push(p[i * 3]! - n.getX(i) * .002, p[i * 3 + 1]! - n.getY(i) * .002, p[i * 3 + 2]! - n.getZ(i) * .002);
      normals.push(-n.getX(i), -n.getY(i), -n.getZ(i));
    }
    for (let i = 0; i < front.length; i += 3) indices.push(front[i + 2]! + count, front[i + 1]! + count, front[i]! + count);
    // Each cut edge is a flat strip on vertices of its own, so the sheets' smooth normals stay clean.
    const edge = (a: number, b: number) => {
      const at = (k: number) => new THREE.Vector3(p[k * 3], p[k * 3 + 1], p[k * 3 + 2]);
      const strip = [b, a, a + count, b + count];
      const flat = at(a).sub(at(b)).cross(at(a + count).sub(at(b))).normalize();
      const first = p.length / 3;
      for (const k of strip) { p.push(p[k * 3]!, p[k * 3 + 1]!, p[k * 3 + 2]!); normals.push(flat.x, flat.y, flat.z); }
      indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
    };
    for (let j = 1; j < length; j++) { edge(j, j - 1); edge(across * length + j - 1, across * length + j); }
    for (let i = 0; i < across; i++) { edge(i * length, (i + 1) * length); edge((i + 2) * length - 1, (i + 1) * length - 1); }
    cloth.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
    cloth.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
    cloth.setIndex(indices);
    return cloth;
  });
}

/** Shaker front: four raised rails surround a recessed panel, all within its depth. */
export function insetPanel(width: number, height: number, depth: number): THREE.BufferGeometry {
  const w = q(width), h = q(height), d = q(depth);
  return cached(`panel:${w}:${h}:${d}`, () => {
    const rail = Math.min(0.035, w * 0.12, h * 0.12);
    const parts = [
      new THREE.BoxGeometry(w, rail, d).translate(0, h / 2 - rail / 2, 0),
      new THREE.BoxGeometry(w, rail, d).translate(0, -h / 2 + rail / 2, 0),
      new THREE.BoxGeometry(rail, h - rail * 2, d).translate(-w / 2 + rail / 2, 0, 0),
      new THREE.BoxGeometry(rail, h - rail * 2, d).translate(w / 2 - rail / 2, 0, 0),
      new THREE.BoxGeometry(w - rail * 2, h - rail * 2, d * 0.65).translate(0, 0, -d * 0.175),
    ];
    const geometry = mergeGeometries(parts, false)!;
    for (const part of parts) part.dispose();
    return geometry;
  });
}

/** A low tapered hood or plinth, cheaper than a bevelled mesh. */
export function taperedBox(width: number, height: number, depth: number, topScale: number, backAligned = false): THREE.BufferGeometry {
  const w = q(width), h = q(height), d = q(depth);
  return cached(`taper:${w}:${h}:${d}:${topScale}:${backAligned}`, () => {
    const geometry = new THREE.BoxGeometry(w, h, d);
    const p = geometry.getAttribute("position");
    for (let i = 0; i < p.count; i += 1) {
      const scale = p.getY(i) > 0 ? topScale : 1;
      p.setXYZ(i, p.getX(i) * scale, p.getY(i), p.getZ(i) * scale - (backAligned && p.getY(i) > 0 ? d * (1 - topScale) / 2 : 0));
    }
    geometry.computeVertexNormals();
    return geometry;
  });
}

export interface SlabHole { x: number; z: number; rx: number; rz: number; yaw: number }

/** A counter's curved cut edges match the ceramic shell instead of leaving open corners. */
export function slabWithHoles(w: number, d: number, thickness: number, holes: readonly SlabHole[], radial: number): THREE.BufferGeometry {
  const key = `slab:${q(w)}:${q(d)}:${q(thickness)}:${radial}:${holes.map((h) => [h.x, h.z, h.rx, h.rz, h.yaw].map(q).join(",")).join(";")}`;
  return cached(key, () => {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, -d / 2); shape.lineTo(w / 2, -d / 2); shape.lineTo(w / 2, d / 2); shape.lineTo(-w / 2, d / 2); shape.closePath();
    for (const hole of holes) {
      const path = new THREE.Path();
      const cos = Math.cos(hole.yaw), sin = Math.sin(hole.yaw);
      for (let i = 0; i < radial; i += 1) {
        const angle = i / radial * Math.PI * 2;
        const x = hole.rx * Math.cos(angle), z = hole.rz * Math.sin(angle);
        const px = hole.x + cos * x + sin * z, py = -(hole.z - sin * x + cos * z);
        if (i === 0) path.moveTo(px, py); else path.lineTo(px, py);
      }
      path.closePath(); shape.holes.push(path);
    }
    return new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, steps: 1 }).rotateX(-Math.PI / 2).translate(0, -thickness / 2, 0);
  });
}

/** A thin, closed, cupped leaf; both faces are real geometry for shadows. */
export function leafBlade(length: number, width: number): THREE.BufferGeometry {
  const l = q(length), w = q(width);
  return cached(`leaf:${l}:${w}`, () => {
    const positions: number[] = [], indices: number[] = [];
    const steps = 6;
    for (const side of [-1, 1]) for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const half = Math.max(.001, Math.sin(Math.PI * t) ** .8 * w / 2);
      for (const across of [-1, 0, 1]) positions.push(across * half, .055 * l * Math.sin(Math.PI * t) - Math.abs(across) * .09 * l + side * .0007, t * l);
    }
    const layer = (steps + 1) * 3;
    for (let side = 0; side < 2; side++) for (let i = 0; i < steps; i++) for (let j = 0; j < 2; j++) {
      const a = side * layer + i * 3 + j, b = a + 1, c = a + 3, d = c + 1;
      if (side === 1) indices.push(a, c, b, b, c, d); else indices.push(a, b, c, b, d, c);
    }
    for (let i = 0; i < steps; i++) for (const edge of [0, 2]) {
      const a = i * 3 + edge, b = (i + 1) * 3 + edge;
      if (edge === 0) indices.push(a, b, a + layer, b, b + layer, a + layer);
      else indices.push(a, a + layer, b, b, a + layer, b + layer);
    }
    for (const row of [0, steps * 3]) for (let j = 0; j < 2; j++) {
      const a = row + j, b = a + 1;
      if (row === 0) indices.push(a, a + layer, b, b, a + layer, b + layer);
      else indices.push(a, b, a + layer, b, b + layer, a + layer);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(indices); geometry.computeVertexNormals();
    const expanded = geometry.toNonIndexed(); geometry.dispose();
    const p = expanded.getAttribute("position"), n = expanded.getAttribute("normal");
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = steps * 24; i < p.count; i += 3) {
      a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1); c.fromBufferAttribute(p, i + 2);
      const normal = b.sub(a).cross(c.sub(a)).normalize();
      for (let k = 0; k < 3; k++) n.setXYZ(i + k, normal.x, normal.y, normal.z);
    }
    return expanded;
  });
}

/** Hollow tapered planter with a softly rolled rim, rather than a capped cone. */
export function planterPot(radius: number, height: number, radial: number): THREE.BufferGeometry {
  return cached(`pot:${q(radius)}:${q(height)}:${radial}`, () => {
    const r = radius, h = height;
    return new THREE.LatheGeometry([
      new THREE.Vector2(0, 0), new THREE.Vector2(r * .76, 0),
      new THREE.Vector2(r * .82, .012), new THREE.Vector2(r * .985, h - .02),
      new THREE.Vector2(r, h - .008), new THREE.Vector2(r * .985, h),
      new THREE.Vector2(r * .92, h), new THREE.Vector2(r * .90, h - .018),
      new THREE.Vector2(r * .74, .025), new THREE.Vector2(0, .025),
    ], radial);
  });
}

/** Soft duvet with shallow, uneven folds and a turned edge; no rigid slab. */
export function clothCover(width: number, height: number, depth: number): THREE.BufferGeometry {
  return cached(`cloth:${q(width)}:${q(height)}:${q(depth)}`, () => {
    let geometry = roundedBox(width, height, depth, .025, 5, .006).clone();
    const positions = geometry.getAttribute("position");
    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
      const top = Math.max(0, Math.min(1, y / (height / 2)));
      const envelope = Math.max(0, 1 - (x / (width / 2)) ** 4);
      const fold = .005 * Math.sin(x * 17 + z * 4) + .004 * Math.sin(z * 21 - x * 3);
      positions.setY(i, y + top * envelope * fold);
    }
    geometry.deleteAttribute("normal");
    const welded = mergeVertices(geometry, .00001); geometry.dispose(); geometry = welded;
    geometry.computeVertexNormals(); return geometry;
  });
}
