/**
 * What the trades' products measure: the pipes, the stacks, the fixtures, the electrical and heating fittings, the cables and ducts, and the furniture. Physical facts again, from each product's own
 * numbers and nothing else: a length of pipe by what it carries, its material and its size; a count of fixtures, fittings and pieces by what they are; a length of cable or duct by what it is, its
 * material and its section. No price, no waste, no count of fittings nobody drew (`trade.ts` says how a trade estimates those).
 *
 * These products are not keyed (the compiler makes them again on every compile and keeps the ones that come out the same), so the takeoff measures them every time: they are counted, not solved.
 */
import type { FaceFact, FittingSolid, FixtureSolid, FurnitureSolid, LineSolid, PipeSolid, Pt, ResolvedRoom, RoofSolid, SurfaceFact, WallSolid } from "@hearth/compiler";
import { M, M2 } from "./geometry";
import type { Measure } from "./measure";

const m = (group: string, unit: Measure["unit"], quantity: number): Measure => ({ group, unit, quantity });

/** A size in whole millimetres from tenths, with a decimal only where there is one (12.7). */
export const sizeMm = (tenths: number): string => {
  const mm = tenths / 10;
  return Number.isInteger(mm) ? String(mm) : mm.toFixed(1);
};

/** A pipe: its length by what it carries, its material and its diameter, and the bends in its path (a pipe's elbows are where its path turns). */
export function measurePipe(p: PipeSolid): Measure[] {
  const out = [m(`pipe.length/${p.system}/${p.material}/${sizeMm(p.diameter)}`, "m", p.length * M)];
  if (p.path.length > 2) out.push(m("pipe.bend", "ea", p.path.length - 2));
  return out;
}

/** A stack is one piece however many storeys it crosses (it is counted once, by the takeoff, for the storeys it stands on). */
export const measureStack = (): Measure[] => [m("stack.count", "ea", 1)];

export const measureFixture = (f: FixtureSolid): Measure[] => [m(`fixture.count/${f.kind}`, "ea", 1)];

/** A fitting by system and kind; one with a footprint (a register, a piece of equipment) by its size too, in whole millimetres. */
export function measureFitting(f: FittingSolid): Measure[] {
  const size = f.width > 0 || f.depth > 0 ? `/${Math.round(f.width / 10)}x${Math.round(f.depth / 10)}` : "";
  return [m(`fitting.count/${f.system}/${f.kind}${size}`, "ea", 1)];
}

/** A cable or a duct: its length by system, kind (the cable's type, the duct's), material and section (a round duct has no height; a cable's section is not measured). */
export function measureLine(l: LineSolid): Measure[] {
  let length = 0;
  for (let i = 1; i < l.path.length; i++) length += Math.hypot(l.path[i]!.x - l.path[i - 1]!.x, l.path[i]!.y - l.path[i - 1]!.y);
  const section = l.system === "hvac" ? (l.height === 0 ? `/${Math.round(l.width / 10)}` : `/${Math.round(l.width / 10)}x${Math.round(l.height / 10)}`) : "";
  return [m(`line.length/${l.system}/${l.kind}/${l.material}${section}`, "m", length * M)];
}

export const measureFurniture = (f: FurnitureSolid): Measure[] => [m(`furniture.count/${f.kind}`, "ea", 1)];

/**
 * Where pipes meet three at a point: a tee. Two pipes meeting end to end are a coupling; a pipe whose path passes through a point that another ends at is a tee too (three arms at the point). The
 * points of every pipe's path within 80 mm of one another are one point (a cluster is every point that can be reached from another by steps of 80 mm, so the count does not depend on the order the
 * pipes are listed in), and the points with three arms or more are counted, each with the pipes that meet there.
 */
export function pipeJunctions(pipes: readonly Pick<PipeSolid, "id" | "pipe" | "path">[]): { count: number; pipes: string[] } {
  const near = 800; // 80 mm, tenths
  const points: { p: Pt; pipe: number; at: number }[] = [];
  pipes.forEach((pipe, k) => pipe.path.forEach((p, at) => points.push({ p, pipe: k, at })));
  const root = points.map((_, i) => i);
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i]!)));
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      if (Math.hypot(points[i]!.p.x - points[j]!.p.x, points[i]!.p.y - points[j]!.p.y) <= near) root[find(i)] = find(j);
    }
  }
  const clusters = new Map<number, typeof points>();
  points.forEach((point, i) => clusters.set(find(i), [...(clusters.get(find(i)) ?? []), point]));
  let count = 0;
  const met = new Set<string>();
  for (const members of clusters.values()) {
    const ids = new Set(members.map((x) => x.pipe));
    // the arms at the point: a pipe's path leaves it in each direction it has a neighbour in
    let arms = 0;
    for (const x of members) {
      const path = pipes[x.pipe]!.path;
      if (x.at > 0) arms++;
      if (x.at < path.length - 1) arms++;
    }
    if (ids.size >= 3 || (ids.size === 2 && arms >= 3)) {
      count++;
      for (const k of ids) met.add(pipes[k]!.pipe);
    }
  }
  return { count, pipes: [...met] };
}

// ---- Finishes ---------------------------------------------------------------------------------------------------------------

/** A finish's group: `finish.<surface>/<material>/<what it would be with nothing chosen>`; the second material is what a chosen finish is an upgrade on. */
const finish = (surface: string, material: string, base: string, area: number): Measure => m(`finish.${surface}/${material}/${base}`, "m²", area);

type Band = { material: string; upTo: number | null };

/** The material of a stack at a height, tenths above the floor: the first band that has not run out. */
const materialAt = (stack: readonly Band[], y: number): string => {
  for (const band of stack) if (band.upTo === null || y < band.upTo) return band.material;
  return stack[stack.length - 1]!.material;
};

/** Every height a stack or its base changes at, within the wall. */
const cutsOf = (stack: readonly Band[], base: readonly Band[], height: number): number[] => {
  const points = [0, height];
  for (const band of [...stack, ...base]) if (band.upTo !== null && band.upTo > 0 && band.upTo < height) points.push(band.upTo);
  points.sort((a, b) => a - b);
  return points.filter((p, i) => i === 0 || p - points[i - 1]! > 5);
};

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/**
 * What a wall wears: for each stretch of each face the finishes laid up it, by height, the area of each material (net of the openings), with what it would be with nothing chosen. The height is the
 * wall's, floor to top plate; a stretch runs along the piece from its first corner, as an opening does.
 */
export function measureWallFinishes(w: WallSolid, faces: readonly FaceFact[]): Measure[] {
  const [a, b] = w.axis;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) return [];
  const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
  const height = w.z1 - w.z0;
  const holes = w.openings.map((o) => {
    const s = [(o.a.x - a.x) * dx + (o.a.y - a.y) * dy, (o.b.x - a.x) * dx + (o.b.y - a.y) * dy].sort((p, q) => p - q);
    return { from: s[0]!, to: s[1]!, bottom: o.sill - w.z0, top: o.head - w.z0 };
  });
  // A stretch is found along the centreline, and the face it lies on is longer or shorter than that where the wall meets another (a corner takes half the thickness off an inside face and puts it on an
  // outside one): each side's stretches are scaled by how long the solid's own face is against the centreline, so that the finishes are laid on the faces the wall's area is measured on.
  const along = { left: faceLength(w, "left"), right: faceLength(w, "right") };
  const out: Measure[] = [];
  for (const face of faces) {
    const scale = along[face.side] / len;
    const cuts = cutsOf(face.stack, face.base, height);
    for (let i = 0; i < cuts.length - 1; i++) {
      const from = cuts[i]!, to = cuts[i + 1]!;
      let area = (face.to - face.from) * scale * (to - from);
      for (const h of holes) area -= overlap(face.from, face.to, h.from, h.to) * overlap(from, to, h.bottom, h.top);
      if (area <= 0) continue;
      const mid = (from + to) / 2;
      out.push(finish("wall", materialAt(face.stack, mid), materialAt(face.base, mid), area * M2));
    }
  }
  return out;
}

/** The length of the face of a wall's solid on one side (looking from its first corner): the edges of its footprint that run along its axis on that side, tenths of a millimetre. */
function faceLength(w: WallSolid, side: "left" | "right"): number {
  const [a, b] = w.axis;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
  const ring = w.footprint;
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!, q = ring[(i + 1) % ring.length]!;
    const ex = q.x - p.x, ey = q.y - p.y, l = Math.hypot(ex, ey);
    if (l < 1 || Math.abs(ex * dy - ey * dx) / l > 1e-3) continue;
    // which side of the axis the edge lies on: the cross product of the axis and the edge's middle
    const cross = dx * ((p.y + q.y) / 2 - a.y) - dy * ((p.x + q.x) / 2 - a.x);
    if ((side === "left") === cross < 0) sum += l;
  }
  return sum > 0 ? sum : len;
}

/** A room's floor and ceiling: the room's area (holes out) in the material each is. */
export function measureRoomFinishes(r: ResolvedRoom, surfaces: readonly SurfaceFact[]): Measure[] {
  if (r.part !== "own") return [];
  const area = (Math.abs(r.area2) / 2) * M2;
  return surfaces.filter((s) => s.of === "spaces" && s.host === r.space).map((s) => finish(s.surface, s.material, s.base, area));
}

/** A roof's covering: the planes in space, in the material it is. */
export function measureRoofFinish(roof: RoofSolid, surface: SurfaceFact | undefined, planes: number): Measure[] {
  return surface ? [finish("roof", surface.material, surface.base, planes)] : [];
}
