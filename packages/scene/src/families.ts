/**
 * What becomes of each kind of product: its geometry, its material role, and the document entities it stands for. A family is a list of products of the building, and a way to make
 * meshes of one. The scene is these families run over the building; a new kind of product (the beams and posts the model is about to hold) is one more family in `FAMILIES`, with
 * its key, and nothing else in this package changes.
 */
import { drainageOf } from "./drainage";
import { outsideFaces, type Crown, type FloorPlate, type JoinCap, type ResolvedBuilding, type RoofSolid, type StairProduct, type WallSolid } from "@hearth/compiler";
import { OPENING, PLINTH } from "@hearth/look";
import { doorOf } from "./doors";
import { flightRails, stairBoards } from "./stair-mesh";
import { area2, Geo, TENTH, type P2, type P3 } from "./geo";

export type Role = "wall" | "plinth" | "frame" | "doorFrame" | "metal" | "rail" | "lowWall" | "guard" | "floor" | "roof" | "roofFlat" | "fascia" | "gutter" | "stair" | "glass" | "door" | "beam" | "post";

/** What is made of a product: one mesh. `id` is unique in the scene, `key` is the key the compiler rebuilds the product under, `source` the document entities it comes from. */
export interface Part {
  id: string;
  key: string;
  /** The storey it stands on (a stair: the one it climbs from): what a view that shows one floor at a time hides by. */
  storey: string;
  kind: string;
  role: Role;
  source: string[];
  geo: Geo;
  /** The plan normals of the faces of this part that look outdoors, where it has any: the faces a finish on the outside of the house covers. */
  outdoors?: readonly { x: number; y: number }[];
}

/** Every way a face can look along the ground, for the edge of a slab: all of its sides are the outside. */
export const SIDES: readonly { x: number; y: number }[] = Array.from({ length: 16 }, (_, i) => ({ x: Math.cos((i * Math.PI) / 8), y: Math.sin((i * Math.PI) / 8) }));

export interface Family {
  kind: string;
  parts(b: ResolvedBuilding, only?: ReadonlySet<string>): Part[];
}

export interface SceneSizes {
  /** The thickness of a roof under its surface, tenths of a millimetre. */
  roofThickness: number;
  /** A tread, a landing: how thick, tenths. */
  landing: number;
  /** The thickness of the glass of a window and of a door leaf, tenths. */
  pane: number;
  leaf: number;
}

export const DEFAULT_SIZES: SceneSizes = { roofThickness: 1800, landing: 1500, pane: 400, leaf: 400 };

const wanted = (only: ReadonlySet<string> | undefined, key: string): boolean => !only || only.has(key);

// ---- walls and what is in them ------------------------------------------------------------------------------------------------

const outdoorsMemo = new WeakMap<ResolvedBuilding, Map<string, { x: number; y: number }[]>>();

/**
 * The plan normals of the outside faces of every wall of the building (`outsideFaces` of the compiler, open air included, by storey), by the id of the wall's solid and by the id of the wall itself:
 * a crown (the gable end above a wall) names the wall it stands on, not the solid.
 */
function outdoorsOf(b: ResolvedBuilding): Map<string, { x: number; y: number }[]> {
  let hit = outdoorsMemo.get(b);
  if (!hit) {
    hit = new Map();
    for (const storey of b.storeys) {
      // `openAir`: the faces round a courtyard look at the sky and are clad like the rest of the outside (the compiler's default, the envelope, is for dimension strings)
      for (const face of outsideFaces(b, storey.id, b.rooms.filter((r) => r.storey === storey.id), { openAir: true })) {
        for (const w of face.walls) {
          for (const id of [w.id, w.wall]) {
            const list = hit.get(id) ?? [];
            list.push(face.normal);
            hit.set(id, list);
          }
        }
      }
    }
    outdoorsMemo.set(b, hit);
  }
  return hit;
}

const wallRole = (role: string): Role => (role === "half" || role === "counter" ? "lowWall" : role === "guard" ? "guard" : "wall");

function wallParts(w: WallSolid, sizes: SceneSizes, outdoors: readonly { x: number; y: number }[] | undefined): Part[] {
  const geo = new Geo();
  for (const p of w.pieces) geo.prism(p.ring, p.z0, p.z1);
  const out: Part[] = [{ id: w.id, key: w.key, storey: w.storey, kind: "wall", role: wallRole(w.role), source: w.source.filter((s) => s.startsWith("walls/")), geo, ...(outdoors ? { outdoors } : {}) }];
  // What stands in the openings: the glass of a window, the leaf of a door (an opening with no leaf has none), the glazed leaf of a sliding door.
  for (const o of w.openings) {
    if (o.kind === "door") {
      const door = doorOf(o);
      if (!door) continue;
      const made = door.leaf.triangles ? { geo: door.leaf, role: "door" as const } : { geo: door.glass, role: "glass" as const };
      if (made.geo.triangles) out.push({ id: `opening/${o.id}`, key: w.key, storey: w.storey, kind: "opening", role: made.role, source: [`openings/${o.id}`], geo: made.geo });
      continue;
    }
    const leaf = sizes.pane;
    const dx = o.b.x - o.a.x, dy = o.b.y - o.a.y;
    const len = Math.hypot(dx, dy);
    if (len === 0) continue;
    const nx = (-dy / len) * (leaf / 2), ny = (dx / len) * (leaf / 2);
    const ring: P2[] = [
      { x: o.a.x + nx, y: o.a.y + ny },
      { x: o.b.x + nx, y: o.b.y + ny },
      { x: o.b.x - nx, y: o.b.y - ny },
      { x: o.a.x - nx, y: o.a.y - ny },
    ];
    const g = new Geo();
    g.prism(ring, o.sill, o.head);
    out.push({ id: `opening/${o.id}`, key: w.key, storey: w.storey, kind: "opening", role: "glass", source: [`openings/${o.id}`], geo: g });
  }
  return out;
}

const walls: Family = {
  kind: "wall",
  parts: (b, only) => b.walls.filter((w) => wanted(only, w.key)).flatMap((w) => wallParts(w, DEFAULT_SIZES, outdoorsOf(b).get(w.id))),
};

const caps: Family = {
  kind: "cap",
  parts: (b, only) =>
    b.joins.filter((c: JoinCap) => wanted(only, c.key)).map((c) => {
      const geo = new Geo();
      geo.prism(c.ring, c.z0, c.z1);
      return { id: c.id, key: c.key, storey: c.storey, kind: "cap", role: "wall" as const, source: c.source, geo };
    }),
};

/**
 * What each wall and crown is dressed for by the faces of the walls round it: its outside faces, and whether it stands on the lowest storey. These come from the neighbours, not from the
 * product, so an edit to a neighbour can change them while the product's own key stays the same; the scene compares these between buildings to rebuild what they changed.
 */
export function surroundings(b: ResolvedBuilding): Map<string, string> {
  const out = new Map<string, string>();
  const ground = lowestStorey(b);
  const faces = outdoorsOf(b);
  const sign = (id: string): string => (faces.get(id) ?? []).map((n) => `${n.x.toFixed(3)},${n.y.toFixed(3)}`).sort().join(";");
  for (const w of b.walls) out.set(w.key, `${sign(w.id)}|${w.storey === ground ? "ground" : "up"}`);
  for (const c of b.crowns) out.set(c.key, c.kind === "wall" ? sign(c.of) : "");
  // a roof's downpipes come down to the ground, which is the lowest storey's floor, not anything of the roof
  for (const r of b.roofs) out.set(r.key, String(groundOf(b)));
  // a stair's rails are fixed to the walls beside it, which can change without the stair
  for (const s of b.stairs) {
    const p = flightRails(b, s).positions;
    let sum = 0;
    for (let i = 0; i < p.length; i++) sum += p[i]! * ((i % 7) + 1);
    out.set(s.key, `${p.length}:${sum.toFixed(3)}`);
  }
  return out;
}

// ---- frames: what a window or a door is dressed in ---------------------------------------------------------------------------------

/**
 * The frame, glazing bars, casing and sill of every window of a wall, and the frame of every door with a leaf: two meshes for the wall at most, one light and one dark, however many
 * openings it has. The numbers are the look package's (`OPENING`), the walkthrough's own.
 */
function frameParts(w: WallSolid): Part[] {
  const light = new Geo(), dark = new Geo(), metal = new Geo();
  const mm = (n: number) => n * 10;
  for (const o of w.openings) {
    const dx = o.b.x - o.a.x, dy = o.b.y - o.a.y;
    const len = Math.hypot(dx, dy);
    if (len < 1) continue;
    const ux = dx / len, uy = dy / len;
    // a box from `s0` to `s1` along the opening (from its first end) and `t0` to `t1` across the wall (from its centreline), between two heights
    const box = (geo: Geo, s0: number, s1: number, t0: number, t1: number, z0: number, z1: number): void => {
      const at = (s: number, t: number): P2 => ({ x: o.a.x + ux * s - uy * t, y: o.a.y + uy * s + ux * t });
      geo.prism([at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)], z0, z1);
    };
    const T = w.thickness;
    if (o.kind === "window") {
      const f = mm(OPENING.windowFrameMm), bar = mm(OPENING.barMm), height = o.head - o.sill;
      const depth = Math.max(T * 0.45, mm(40)) / 2;
      box(light, 0, len, -depth, depth, o.head - f, o.head);
      box(light, 0, len, -depth, depth, o.sill, o.sill + f);
      box(light, 0, f, -depth, depth, o.sill + f, o.head - f);
      box(light, len - f, len, -depth, depth, o.sill + f, o.head - f);
      const transom = height > mm(OPENING.transomAboveMm);
      const mid = (o.sill + o.head) / 2;
      const bars = Math.max(1, Math.round(len / mm(OPENING.barEveryMm)));
      for (let i = 1; i < bars; i++) {
        const s = (len * i) / bars;
        if (transom) {
          box(light, s - bar / 2, s + bar / 2, -depth, depth, o.sill + f, mid - bar / 2);
          box(light, s - bar / 2, s + bar / 2, -depth, depth, mid + bar / 2, o.head - f);
        } else box(light, s - bar / 2, s + bar / 2, -depth, depth, o.sill + f, o.head - f);
      }
      if (transom) box(light, f, len - f, -depth, depth, mid - bar / 2, mid + bar / 2);
      // casing round the opening and a sill carried past it, both standing out of the faces of the wall
      const casing = T / 2 + mm(OPENING.casingProudMm), side = mm(OPENING.casingSideMm), extra = mm(OPENING.casingHeadExtraMm) / 2;
      box(light, -extra, len + extra, -casing, casing, o.head, o.head + mm(OPENING.casingHeadMm));
      box(light, -side, 0, -casing, casing, o.sill, o.head);
      box(light, len, len + side, -casing, casing, o.sill, o.head);
      const sillOut = T / 2 + mm(OPENING.sillProudMm), sillExtra = mm(OPENING.sillExtraMm) / 2;
      box(light, -sillExtra, len + sillExtra, -sillOut, sillOut, o.sill - mm(OPENING.sillBelowMm + OPENING.sillMm), o.sill - mm(OPENING.sillBelowMm));
    } else if (o.style !== "opening") {
      const f = mm(OPENING.doorFrameMm), depth = Math.max(T * 0.55, mm(50)) / 2;
      box(dark, 0, len, -depth, depth, o.head - f, o.head);
      box(dark, 0, f, -depth, depth, o.sill, o.head - f);
      box(dark, len - f, len, -depth, depth, o.sill, o.head - f);
      // the leaf's own stiles and rails (a sliding door's) and its handles
      const door = doorOf(o);
      if (door) {
        light.positions.push(...door.rails.positions);
        light.normals.push(...door.rails.normals);
        metal.positions.push(...door.handles.positions);
        metal.normals.push(...door.handles.normals);
      }
    }
  }
  const source = w.source.filter((s) => s.startsWith("walls/"));
  const out: Part[] = [];
  if (light.triangles) out.push({ id: `${w.id}/frames`, key: w.key, storey: w.storey, kind: "frame", role: "frame", source, geo: light });
  if (dark.triangles) out.push({ id: `${w.id}/doorframes`, key: w.key, storey: w.storey, kind: "frame", role: "doorFrame", source, geo: dark });
  if (metal.triangles) out.push({ id: `${w.id}/hardware`, key: w.key, storey: w.storey, kind: "frame", role: "metal", source, geo: metal });
  return out;
}

const frames: Family = { kind: "frame", parts: (b, only) => b.walls.filter((w) => wanted(only, w.key)).flatMap((w) => frameParts(w)) };

// ---- plinths: the concrete band at the foot of the outside walls ----------------------------------------------------------------

/** The height of the ground the house stands on: the finished floor of its lowest storey. */
const groundOf = (b: ResolvedBuilding): number => b.storeys.reduce((low, s) => Math.min(low, s.floor), b.storeys[0]?.floor ?? 0);

const lowestStorey = (b: ResolvedBuilding): string | undefined => b.storeys.reduce<ResolvedBuilding["storeys"][number] | undefined>((low, s) => (!low || s.floor < low.floor ? s : low), undefined)?.id;

/**
 * A ledge along the outside of every piece of an outside wall that stands on the floor: it is broken where a door is cut, which leaves no piece at the floor, and it passes under a window,
 * whose sill is one. Its outer corners are pushed out along the line the walls are mitred on, so the ledges of two walls meet exactly on it, whatever the angle.
 */
function plinthPart(w: WallSolid, outdoors: readonly { x: number; y: number }[]): Part | undefined {
  const geo = new Geo();
  // tenths of a millimetre
  const proud = PLINTH.proudMm * 10;
  const low = w.z0 - PLINTH.heightMm * 10;
  const top = w.z0 + 10;
  for (const piece of w.pieces) {
    if (piece.z0 > w.z0 + 1) continue;
    const ring = piece.ring, n = ring.length, turn = Math.sign(area2(ring)) || 1;
    for (let i = 0; i < n; i++) {
      const a = ring[i]!, b = ring[(i + 1) % n]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1) continue;
      const normal = { x: (turn * (b.y - a.y)) / len, y: (-turn * (b.x - a.x)) / len };
      if (!outdoors.some((o) => o.x * normal.x + o.y * normal.y > 0.9)) continue;
      // `from` is the corner on the other end of the edge that meets this one at `p`
      const out = (p: P2, from: P2): P2 => {
        const el = Math.hypot(p.x - from.x, p.y - from.y);
        const cos = el < 1 ? 0 : ((p.x - from.x) * normal.x + (p.y - from.y) * normal.y) / el;
        if (cos < 0.2) return { x: p.x + normal.x * proud, y: p.y + normal.y * proud };
        return { x: p.x + ((p.x - from.x) / el) * (proud / cos), y: p.y + ((p.y - from.y) / el) * (proud / cos) };
      };
      geo.prism([a, b, out(b, ring[(i + 2) % n]!), out(a, ring[(i + n - 1) % n]!)], low, top);
    }
  }
  if (geo.triangles === 0) return undefined;
  return { id: `${w.id}/plinth`, key: w.key, storey: w.storey, kind: "plinth", role: "plinth", source: w.source.filter((s) => s.startsWith("walls/")), geo };
}

const plinths: Family = {
  kind: "plinth",
  parts: (b, only) => {
    const ground = lowestStorey(b);
    return b.walls.filter((w) => w.storey === ground && w.role === "wall" && wanted(only, w.key)).flatMap((w) => {
      const outdoors = outdoorsOf(b).get(w.id);
      const part = outdoors && plinthPart(w, outdoors);
      return part ? [part] : [];
    });
  },
};

// ---- crowns: what a gable end adds ---------------------------------------------------------------------------------------------

/** The height of a line (piecewise straight, from the start) at `s`; past an end it goes on along its last stretch. */
function lineAt(top: readonly { s: number; z: number }[], s: number): number {
  if (top.length === 1) return top[0]!.z;
  const first = top[0]!, second = top[1]!, last = top[top.length - 1]!, before = top[top.length - 2]!;
  if (s <= first.s) return first.z + ((second.z - first.z) * (s - first.s)) / (second.s - first.s || 1);
  if (s >= last.s) return last.z + ((last.z - before.z) * (s - last.s)) / (last.s - before.s || 1);
  for (let i = 0; i + 1 < top.length; i++) {
    const a = top[i]!, b = top[i + 1]!;
    if (s <= b.s) return b.s === a.s ? b.z : a.z + ((b.z - a.z) * (s - a.s)) / (b.s - a.s);
  }
  return last.z;
}

/** A convex ring kept to the stretch of a wall between two distances along it (from `a` towards `b`). */
function between(ring: readonly P2[], a: P2, b: P2, s0: number, s1: number): P2[] {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const along = (p: P2) => ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len;
  const keep = (poly: P2[], inside: (p: P2) => boolean, at: number): P2[] => {
    const out: P2[] = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
      const ip = inside(p), iq = inside(q);
      if (ip) out.push(p);
      if (ip !== iq) {
        const t = (at - along(p)) / (along(q) - along(p));
        out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
      }
    }
    return out;
  };
  return keep(keep([...ring], (p) => along(p) >= s0, s0), (p) => along(p) <= s1, s1);
}

/**
 * A crown reaches the roof's surface in the building (the plan's cut and the quantities want the surface). In the scene it stops half a roof's thickness under it, inside the slab of the roof
 * the roof's mesh has under its surface: where a wall's top is the very surface of the roof, two faces in one plane fight for the pixel and the wall's top shows through as a white streak.
 */
function crownParts(c: Crown, outdoors: readonly { x: number; y: number }[] | undefined, sizes: SceneSizes = DEFAULT_SIZES): Part[] {
  const geo = new Geo();
  const sink = sizes.roofThickness / 2;
  if (c.kind === "corner") {
    geo.prism(c.ring, c.z0, c.z1 - sink, c.heights?.map((h) => Math.max(c.z0, h - sink)));
  } else {
    const [a, b] = c.axis!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    // the stretches between the places the roof line bends, each a prism whose top is the line of the face each of its corners is on
    const cuts = [...new Set([0, len, ...c.faces!.left.map((p) => p.s), ...c.faces!.right.map((p) => p.s), ...c.top!.map((p) => p.s)].filter((s) => s >= 0 && s <= len))].sort((p, q) => p - q);
    const nx = -(b.y - a.y), ny = b.x - a.x;
    for (let i = 0; i + 1 < cuts.length; i++) {
      if (cuts[i + 1]! - cuts[i]! < 1) continue;
      const strip = between(c.ring, a, b, cuts[i]!, cuts[i + 1]!);
      if (strip.length < 3) continue;
      const tops = strip.map((p) => {
        const s = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len;
        const left = (p.x - a.x) * nx + (p.y - a.y) * ny > 0;
        return Math.max(c.z0, lineAt(left ? c.faces!.left : c.faces!.right, s) - sink);
      });
      geo.prism(strip, c.z0, c.z1 - sink, tops);
    }
  }
  return [{ id: c.id, key: c.key, storey: c.storey, kind: "crown", role: "wall", source: c.source, geo, ...(c.kind === "wall" && outdoors ? { outdoors } : {}) }];
}

const crowns: Family = { kind: "crown", parts: (b, only) => b.crowns.filter((c) => wanted(only, c.key)).flatMap((c) => crownParts(c, outdoorsOf(b).get(c.of))) };

// ---- floors, roofs, stairs -------------------------------------------------------------------------------------------------------

const floors: Family = {
  kind: "floor",
  parts: (b, only) =>
    b.floors.filter((f: FloorPlate) => wanted(only, f.key)).flatMap((f) => {
      // The top and the bottom of a slab, and the sides of its holes, are floor. The edge of its outline is flush with the outside faces of the walls and shows between the storeys: on a house
      // cladding covers it, so it is a part of its own with the role of the exterior wall above and below it, and takes the wall's material.
      const geo = new Geo();
      const edge = new Geo();
      geo.slab(f.outer, f.holes, f.z0, f.z1, edge);
      return [
        { id: f.id, key: f.key, storey: f.storey, kind: "floor", role: "floor" as const, source: f.source, geo },
        { id: `${f.id}/edge`, key: f.key, storey: f.storey, kind: "floor-edge", role: "wall" as const, source: f.source, geo: edge, outdoors: SIDES },
      ];
    }),
};

const roofs: Family = {
  kind: "roof",
  parts: (b, only) =>
    b.roofs.filter((r: RoofSolid) => wanted(only, r.key)).flatMap((r) => {
      const geo = new Geo();
      // A flat roof is level at the height of the top plate: its slab sits ON the walls (its underside is the plate), as today's does, and not sunk into them, where the wall tops and the
      // roof's surface would be one plane and fight. A pitched roof rises from the plate along its slope and its slab under the surface clears the wall tops except at the very eaves.
      const lift = DEFAULT_SIZES.roofThickness;
      for (const p of r.planes) {
        if (p.kind === "slope") geo.plane(p.ring as P3[], p.holes as P3[][], lift);
        else geo.plane(p.ring.map((q) => ({ ...q, z: q.z + lift })), p.holes.map((h) => h.map((q) => ({ ...q, z: q.z + lift }))), lift);
      }
      const flat = r.planes.length > 0 && r.planes.every((p) => p.kind !== "slope");
      const roof: Part = { id: r.id, key: r.key, storey: r.storey, kind: "roof", role: (flat ? "roofFlat" : "roof") as Role, source: r.source, geo };
      // the board along the edge of a pitched roof, the gutter on its eaves and the pipes down from them; shown and hidden with the roof, made again with it
      const edge = drainageOf(r, groundOf(b));
      if (!edge) return [roof];
      const of = (suffix: string, role: Role, geo: Geo): Part[] => (geo.triangles ? [{ id: `${r.id}/${suffix}`, key: r.key, storey: r.storey, kind: "roof-edge", role, source: r.source, geo }] : []);
      return [roof, ...of("fascia", "fascia", edge.fascia), ...of("gutter", "gutter", edge.gutter), ...of("pipes", "gutter", edge.pipes)];
    }),
};

/** Rails on the same flights used for steps and navigation. */
export function railPart(b: ResolvedBuilding, s: StairProduct): Part | undefined {
  const geo = flightRails(b, s);
  if (!geo.triangles) return undefined;
  return { id: `${s.id}/rails`, key: s.key, storey: s.lowerStorey, kind: "stair-rail", role: "rail", source: s.source, geo };
}

const stairs: Family = {
  kind: "stair",
  parts: (b, only) =>
    b.stairs.filter((s: StairProduct) => wanted(only, s.key)).flatMap((s) => {
      const geo = new Geo();
      stairBoards(s, DEFAULT_SIZES.landing, geo, geo, geo);
      const rails = railPart(b, s);
      return [{ id: s.id, key: s.key, storey: s.lowerStorey, kind: "stair", role: "stair" as const, source: s.source, geo }, ...(rails ? [rails] : [])];
    }),
};

// ---- structure: posts and beams ------------------------------------------------------------------------------------------------

const structure: Family = {
  kind: "structure",
  parts: (b, only) => [
    ...b.posts.filter((p) => wanted(only, p.key)).map((p) => {
      const geo = new Geo();
      geo.prism(p.ring, p.z0, p.head);
      return { id: p.id, key: p.key, storey: p.storey, kind: "post", role: "post" as const, source: p.source, geo };
    }),
    ...b.beams.filter((m) => wanted(only, m.key)).map((m) => {
      const geo = new Geo();
      geo.prism(m.ring, m.z0, m.z1);
      return { id: m.id, key: m.key, storey: m.storey, kind: "beam", role: "beam" as const, source: m.source, geo };
    }),
  ],
};

/**
 * Every family, in the order a scene is made. Each is a kind of product with its key, its geometry and its role; nothing below the families knows about the kinds, so a new kind of product is
 * one more entry here (the structure family was added this way, for the posts and beams of the model's v1.4).
 */
export const FAMILIES: readonly Family[] = [walls, frames, plinths, caps, crowns, floors, roofs, stairs, structure];

export { TENTH };
