/**
 * What each kind of product measures: physical facts, from the product's own solid and nothing else (a wall also reads the rooms of its storey, to say what each of its faces looks at).
 * Every measure is a group name and a number with a unit; no price, no stock length, no waste. The group names are `<kind>/<what>...` and are the line names of the takeoff.
 *
 * Lengths, areas and volumes come out in metres, square metres and cubic metres, from the building's tenths of a millimetre, so a number here is the same number the picture is drawn from.
 */
import type { BeamSolid, Crown, FloorPlate, JoinCap, PostSolid, ResolvedRoom, RoofSolid, StairProduct, WallSolid } from "@hearth/compiler";
import { area3, areaOf, areaUnder, inside, M, M2, M3, perimeter } from "./geometry";

export type Unit = "m" | "m²" | "m³" | "ea";

export interface Measure {
  group: string;
  unit: Unit;
  quantity: number;
}

const m = (group: string, unit: Unit, quantity: number): Measure => ({ group, unit, quantity });

/** How far past a wall's face a face is looked at to see what is there: 10 mm, tenths. */
const PROBE = 100;

/** A wall's kind in the takeoff: its type, and its role when it is not a plain wall (a half wall, a guard). */
export const wallKind = (w: WallSolid): string => (w.role === "wall" ? w.type : `${w.type}:${w.role}`);

/** What a face of a wall looks at: a room, or not a room (outdoors, or a void that is no room). */
type Facing = "room" | "outside";

function facingAt(p: { x: number; y: number }, rooms: readonly ResolvedRoom[]): Facing {
  for (const r of rooms) if (inside(p, r.ring) && !r.holes.some((h) => inside(p, h))) return "room";
  return "outside";
}

/**
 * A wall: the area of its two faces net of its openings (each face of each piece of the solid, so the sill and head pieces of an opening and the gap between them are what they are), split by what
 * the face looks at (a room, or not: outdoors, a void that is no room, or a space open to the sky, which is outside whatever walls stand round it); the volume of the solid; the length of its
 * centreline; and every opening in it by kind, style and size.
 */
export function measureWall(w: WallSolid, rooms: readonly ResolvedRoom[], openToSky: ReadonlySet<string> = new Set()): Measure[] {
  // a face that looks at a space open to the sky looks outside: only the spaces under a roof are rooms to a face
  rooms = rooms.filter((r) => r.part === "upper" || !openToSky.has(r.space));
  const kind = wallKind(w);
  const [a, b] = w.axis;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const out: Measure[] = [];
  if (len > 0) {
    const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
    // the normal to the left, looking from the first corner to the second (the side the compiler calls left)
    const nx = -dy, ny = dx;
    const area: Record<Facing, number> = { room: 0, outside: 0 };
    let volume = 0;
    for (const piece of w.pieces) {
      const h = piece.z1 - piece.z0;
      volume += areaOf(piece.ring) * h;
      for (let i = 0; i < piece.ring.length; i++) {
        const p = piece.ring[i]!, q = piece.ring[(i + 1) % piece.ring.length]!;
        const ex = q.x - p.x, ey = q.y - p.y;
        const l = Math.hypot(ex, ey);
        // a side runs along the wall's axis; the ends of a piece (a jamb, a mitre) do not
        if (l < 1 || Math.abs(ex * dy - ey * dx) / l > 1e-3) continue;
        const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        const off = (mid.x - a.x) * nx + (mid.y - a.y) * ny;
        const s = off >= 0 ? 1 : -1;
        area[facingAt({ x: mid.x + nx * s * PROBE, y: mid.y + ny * s * PROBE }, rooms)] += l * h;
      }
    }
    for (const f of ["room", "outside"] as const) if (area[f] > 0) out.push(m(`wall.area/${kind}/${f}`, "m²", area[f] * M2));
    out.push(m(`wall.volume/${kind}`, "m³", volume * M3));
  }
  out.push(m(`wall.length/${kind}`, "m", len * M), m(`wall.count/${kind}`, "ea", 1));
  for (const o of w.openings) {
    const width = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
    const height = o.head - o.sill;
    // the size is named in whole millimetres, as a door or a window is ordered
    out.push(m(`opening/${o.kind}/${o.style}/${Math.round(width / 10)}x${Math.round(height / 10)}`, "ea", 1), m(`opening.area/${o.kind}`, "m²", width * height * M2));
  }
  return out;
}

/** The cap where walls meet: the volume of what no wall owns. */
export function measureCap(c: JoinCap): Measure[] {
  return [m("cap.volume", "m³", areaOf(c.ring) * (c.z1 - c.z0) * M3), m("cap.count", "ea", 1)];
}

/** What a gable end adds over a wall: the area of the gable on each face, between the plate and the line of the roof. A corner's crown has no face of its own, and is counted as a crown. */
export function measureCrown(c: Crown): Measure[] {
  if (c.kind !== "wall" || !c.faces || !c.axis) return [m("crown.corner", "ea", 1)];
  const [a, b] = c.axis;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  return [m("wall.gable-area", "m²", (areaUnder(c.faces.left, c.z0, len) + areaUnder(c.faces.right, c.z0, len)) * M2)];
}

/** A floor plate: its area net of the holes, its volume, the length of its edge and the area of each hole by what it is. */
export function measureFloor(f: FloorPlate): Measure[] {
  const net = areaOf(f.outer) - f.holes.reduce((n, h) => n + areaOf(h), 0);
  const out = [m(`floor.area/${f.storey}`, "m²", net * M2), m(`floor.volume/${f.storey}`, "m³", net * (f.z1 - f.z0) * M3), m(`floor.edge/${f.storey}`, "m", perimeter(f.outer) * M)];
  for (const o of f.openings) out.push(m(`floor.opening/${o.kind}`, "m²", areaOf(o.ring) * M2));
  return out;
}

/** A roof: the area of its planes in space (what is covered) and in plan (what is under it), by form. A plane the compiler could not resolve is counted and not measured. */
export function measureRoof(r: RoofSolid): Measure[] {
  let surface = 0, plan = 0, unresolved = 0;
  for (const p of r.planes) {
    if (p.kind === "unresolved") {
      unresolved++;
      continue;
    }
    surface += area3(p.ring) - p.holes.reduce((n, h) => n + area3(h), 0);
    plan += areaOf(p.ring) - p.holes.reduce((n, h) => n + areaOf(h), 0);
  }
  const out = [m(`roof.surface/${r.form}`, "m²", surface * M2), m(`roof.plan/${r.form}`, "m²", plan * M2)];
  if (unresolved > 0) out.push(m("roof.unresolved", "ea", unresolved));
  return out;
}

/** A stair: flights, risers, treads, landings, the length of the run, and the rise. */
export function measureStair(s: StairProduct): Measure[] {
  let run = 0;
  for (const f of s.flights) {
    const u = Math.hypot(f.up.x, f.up.y) || 1;
    const along = f.ring.map((p) => (p.x * f.up.x + p.y * f.up.y) / u);
    run += Math.max(...along) - Math.min(...along);
  }
  return [
    m(`stair.flight/${s.kind}`, "ea", s.flights.length),
    m("stair.riser", "ea", s.risers),
    m("stair.tread", "ea", s.flights.reduce((n, f) => n + f.treads.length, 0)),
    m("stair.landing", "ea", s.landings.length),
    m("stair.run", "m", run * M),
    m("stair.rise", "m", (s.upper - s.lower) * M),
  ];
}

export function measureBeam(x: BeamSolid): Measure[] {
  return [m(`beam.count/${x.material}`, "ea", 1), m(`beam.length/${x.material}`, "m", x.length * M), m(`beam.volume/${x.material}`, "m³", areaOf(x.ring) * (x.z1 - x.z0) * M3)];
}

/** A post as long as it is built: up to the beam it carries (`head`). */
export function measurePost(p: PostSolid): Measure[] {
  return [m(`post.count/${p.material}`, "ea", 1), m(`post.length/${p.material}`, "m", (p.head - p.z0) * M), m(`post.volume/${p.material}`, "m³", areaOf(p.ring) * (p.head - p.z0) * M3)];
}

/** A room: its floor area (holes out) by room and by storey; the footprint of a void on the storey above is no new floor and is kept apart. */
export function measureRoom(r: ResolvedRoom): Measure[] {
  const area = (Math.abs(r.area2) / 2) * M2;
  if (r.part === "upper") return [m(`room.void-footprint/${r.space}`, "m²", area)];
  return [m(`room.area/${r.space}`, "m²", area), m(`room.area-of-storey/${r.storey}`, "m²", area)];
}

