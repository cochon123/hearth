/** Physical members, derived from the resolved structure. Tenths of mm throughout.
 * Defaults describe an assumed layout, never a strength or construction-readiness proof.
 */
import { LINTEL_MIN_BEARING_MM } from "@hearth/engine/structure";
import type { Product, Pt, Pt3, ResolvedBuilding, Ring } from "./types";
import { locateIn, rnd } from "./geom";
import type { StructuralSpan } from "./structure";
import { roofGradient, roofSeams, type RoofSeam } from "./physical-roof";
import { stairFrame, type StairTrimmer } from "./physical-stair";
import { spanSection } from "./span-sizing";
import { foundationMembers } from "./physical-foundation";
export type MemberKind = "joist" | "rafter" | "hip-rafter" | "valley-rafter" | "ridge-board" |
  "stud" | "king-stud" | "jack-stud" | "plate" | "header" | "stair-header" | "stair-trimmer" |
  "beam" | "post" | "pier" | "strip-footing" | "pad-footing";
type SupportCrossing = { from: number; to: number; half: number; a: string; b: string; kind: MemberBearing["kind"] };
export interface MemberBearing { kind: "hanger" | "seat" | "fastened"; member: string; sharedWith?: string[] }

export interface MemberAssumption { code: string; reason: string }
export interface PhysicalMember {
  id: string; source: string[]; storey: string; kind: MemberKind; material: string;
  /** Centreline endpoints; width is transverse, depth is the other section dimension. */
  a: Pt3; b: Pt3; width: number; depth: number; assumed: MemberAssumption[];
  plies?: number;
  /** A header’s built jack-stud seat length at each end, in tenths of a millimetre. */
  headerSeats?: { a: number; b: number; required: number };
  bearings?: { a?: MemberBearing; b?: MemberBearing };
}
export interface PhysicalStructure extends Product { members: PhysicalMember[] }
export interface MemberPolicy { spacing: number; timberWidth: number; joistDepth?: number; rafterDepth?: number; headerDepth: number }
export const DEFAULT_MEMBERS: MemberPolicy = { spacing: 4000, timberWidth: 450, headerDepth: 2400 };
export const emptyPhysicalStructure = (): PhysicalStructure => ({ id: "members/building", key: "members/building", source: [], members: [] });
const assumption = (code: string, reason: string): MemberAssumption => ({ code, reason });
const MATERIAL = assumption("material.default", "Timber framing assumed; no member material specification is recorded.");
const SIZE = assumption("size.default", "Default section; member capacity and connections remain to be checked.");
const SPACING = assumption("spacing.default", "400 mm centres until a framing specification supplies spacing.");
const spanAssumptions = (spans: StructuralSpan[]) => spans.filter(s => s.overrun > 0).map(s =>
  assumption("span.overrun", `${s.span / 10} mm span exceeds the solve limit of ${s.limit / 10} mm by ${s.overrun / 10} mm. Add support or use an engineered section.`));
const sectionAssumption = (width: number, depth: number, override: boolean) =>
  assumption("section.assumed", `${width / 10} × ${depth / 10} mm from the ${override ? "framing policy override" : "governing span estimate"}; confirm member capacity.`);
const DIRECTION = assumption("direction.shortest-clear-span", "Direction chosen by the existing shortest clear span rule.");
const overlapLength = (a: number, b: number, c: number, d: number) => Math.max(0, Math.min(b, d) - Math.max(a, c));
const extremes = (ring: Ring, axis: "x" | "y"): [number, number] =>
  [Math.min(...ring.map(p => p[axis])), Math.max(...ring.map(p => p[axis]))];
function roomDistance(p: Pt, ring: Ring): number {
  if (locateIn(p, ring, []) !== "outside") return 0;
  return Math.min(...ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length]!, dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx ** 2 + dy ** 2 || 1)));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  }));
}
const p3 = (p: Pt, z: number): Pt3 => ({ x: rnd(p.x), y: rnd(p.y), z: rnd(z) });

/** Clip one axis-aligned member to a polygon and holes. Midpoint classification handles concavity and overlapping holes. */
export function memberIntervals(ring: Ring, holes: Ring[], axis: "x" | "y", across: number): [number, number][] {
  const other = axis === "x" ? "y" : "x";
  const cuts: number[] = [];
  for (const r of [ring, ...holes]) for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    if ((a[other] <= across) === (b[other] <= across)) continue;
    cuts.push(a[axis] + (b[axis] - a[axis]) * (across - a[other]) / (b[other] - a[other]));
  }
  cuts.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 1; i < cuts.length; i++) {
    const lo = cuts[i - 1]!, hi = cuts[i]!;
    const p = axis === "x" ? { x: (lo + hi) / 2, y: across } : { x: across, y: (lo + hi) / 2 };
    if (hi - lo > 1 && locateIn(p, ring, holes) !== "outside") out.push([rnd(lo), rnd(hi)]);
  }
  return out;
}

function seamSeat(point: Pt, direction: Pt, edges: (RoofSeam & { id: string; width: number })[]) {
  for (const { a, b, id, width } of edges) {
    const dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    const along = ((point.x - a.x) * dx + (point.y - a.y) * dy) / length;
    const offset = ((point.y - a.y) * dx - (point.x - a.x) * dy) / length;
    if (Math.abs(offset) > 3 || along < -3 || along > length + 3) continue;
    const cross = Math.abs(direction.y * dx - direction.x * dy) / length;
    if (cross > 1e-6) return { trim: width / 2 / cross, bearing: { kind: "fastened" as const, member: id } };
  }
  return undefined;
}

export function resolvePhysicalStructure(b: ResolvedBuilding, overrides: Partial<MemberPolicy> = {}): PhysicalStructure {
  const policy = { ...DEFAULT_MEMBERS, ...overrides }, out = emptyPhysicalStructure();
  if (Object.values(policy).some(n => n !== undefined && (!Number.isInteger(n) || n <= 0))) throw new Error("Member dimensions must be positive integer tenths of a millimetre");
  const add = (m: PhysicalMember) => { if (m.width > 0 && m.depth > 0 && Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y, m.b.z - m.a.z) > 1) out.members.push(m); };
  const base = (id: string, source: string[], storey: string, kind: MemberKind, material = "timber", assumed: MemberAssumption[] = []): Omit<PhysicalMember, "a" | "b" | "width" | "depth"> => ({ id, source, storey, kind, material, assumed });
  const spacing = { ...SPACING, reason: `${policy.spacing / 10} mm centres from the compiler framing policy; no authored spacing is recorded.` };
  const defaults = [SIZE, MATERIAL, spacing];
  const lintels = new Map(b.structure.lintels.map(h => [h.opening, h]));
  const headerBearings = new Map<string, { ends: string[][]; seats: [number, number] }>();
  for (const wall of b.walls.filter(w => w.role === "wall" || w.role === "half")) {
    const [a, c] = wall.axis, len = Math.hypot(c.x - a.x, c.y - a.y);
    if (!len || wall.z1 - wall.z0 < policy.timberWidth * 3) continue;
    const at = (s: number) => ({ x: a.x + (c.x - a.x) * s / len, y: a.y + (c.y - a.y) * s / len });
    for (const [i, z] of [wall.z0 + policy.timberWidth / 2, wall.z1 - policy.timberWidth * 1.5, wall.z1 - policy.timberWidth / 2].entries()) {
      const cuts: [number, number][] = i === 0 ? wall.openings.filter(o => o.sill <= wall.z0 + policy.timberWidth).map(o => [Math.hypot(o.a.x - a.x, o.a.y - a.y), Math.hypot(o.b.x - a.x, o.b.y - a.y)]) : [];
      let start = 0;
      for (const [j, [lo, hi]] of [...cuts.sort((a, c) => a[0] - c[0]), [len, len] as [number, number]].entries()) {
        if (lo > start) add({ ...base(`${wall.id}/plate/${i}/${j}`, wall.source, wall.storey, "plate", "timber", [SIZE, MATERIAL]), a: p3(at(start), z), b: p3(at(lo), z), width: wall.thickness, depth: policy.timberWidth });
        start = Math.max(start, hi);
      }
    }
    const stations = new Set<number>([policy.timberWidth / 2, len - policy.timberWidth / 2]);
    for (let s = policy.spacing; s < len - policy.timberWidth; s += policy.spacing) stations.add(s);
    const along = (p: Pt) => ((p.x - a.x) * (c.x - a.x) + (p.y - a.y) * (c.y - a.y)) / len;
    const bottom = wall.z0 + policy.timberWidth, top = wall.z1 - policy.timberWidth * 2;
    const half = policy.timberWidth / 2;
    const jambs: [number, number][] = [];
    const openings = wall.openings.map(o => ({
      o, lo: along(o.a), hi: along(o.b), h: lintels.get(o.id),
    }));
    const stud = (id: string, s: number, lo: number, hi: number, kind: MemberKind, source: string[], assumed: MemberAssumption[]) => {
      if (hi <= lo) return;
      add({ ...base(id, source, wall.storey, kind, "timber", assumed), a: p3(at(s), lo), b: p3(at(s), hi),
        width: policy.timberWidth, depth: wall.thickness });
    };
    for (const { o, lo, hi, h } of openings) {
      const bearing = { ends: [[], []] as string[][], seats: [0, 0] as [number, number] };
      if (h) headerBearings.set(h.id, bearing);
      for (const [side, sign] of [-1, 1].entries()) {
        const edge = sign < 0 ? lo : hi;
        const available = Math.max(0, Math.min(sign < 0 ? edge : len - edge, ...openings.filter(other => other.o !== o &&
          other.o.head >= bottom && other.o.sill <= top && (sign < 0 ? other.lo < lo : other.hi > hi))
          .map(other => sign < 0 ? edge - other.hi : other.lo - edge)));
        const seat = h ? along(side === 0 ? h.a : h.b) : edge;
        const measured = Math.abs(edge - seat);
        // (the points are whole tenths of a millimetre, so on a wall at an angle the clearance can come out a fraction of a tenth short of what was drawn: it must not cost a stud)
        const packs = h ? Math.min(Math.floor((available + 1) / policy.timberWidth), Math.ceil(measured / policy.timberWidth)) : 0;
        const source = [...wall.source, `openings/${o.id}`];
        const reason = assumption("jamb.layout", "Jamb framing from the resolved rough opening and header end seat.");
        const headerTop = h ? h.z0 + (h.depth ?? Math.max(policy.headerDepth, h.minimumDepth)) : o.head;
        const reserved = (s: number) => jambs.push([s - half, s + half]);
        for (let j = 0; j < packs; j++) {
          const s = edge + sign * (policy.timberWidth * j + half);
          const id = `${wall.id}/jack/${o.id}/${side}/${j}`;
          reserved(s);
          // A stud counts as a seat only on the solid wall measured beside the opening: the tenth allowed when laying the packs must not prove a seat that is short.
          const solid = sign < 0 ? [edge - available, edge] : [edge, edge + available];
          const supported = overlapLength(Math.max(s - half, solid[0]!), Math.min(s + half, solid[1]!), Math.min(seat, edge), Math.max(seat, edge));
          if (bottom < h!.z0 && supported > 0) {
            bearing.ends[side]!.push(id);
            bearing.seats[side]! += supported;
          }
          stud(id, s, bottom, h!.z0, "jack-stud", source, [SIZE, MATERIAL, reason]);
          stud(`${id}/above`, s, headerTop, top, "stud", source, [SIZE, MATERIAL, reason]);
        }
        const kingAt = edge + sign * (Math.max(measured, packs * policy.timberWidth) + half);
        const kingEnd = Math.abs(kingAt - edge) + half;
        if (kingEnd <= available + 1) {
          reserved(kingAt);
          stud(`${wall.id}/king/${o.id}/${side}`, kingAt, bottom, top, "king-stud", source, [SIZE, MATERIAL, reason]);
        }
      }
    }
    for (const [i, s] of [...stations].sort((a, c) => a - c).entries()) {
      if (jambs.some(([lo, hi]) => overlapLength(s - half, s + half, lo, hi) > 1)) continue;
      const gaps = openings.flatMap(({ o, lo, hi, h }) => {
        const ranges: [number, number][] = [];
        if (overlapLength(s - half, s + half, lo, hi) > 1) ranges.push([o.sill, o.head]);
        if (h && overlapLength(s - half, s + half, along(h.a), along(h.b)) > 1) {
          ranges.push([h.z0, h.z0 + (h.depth ?? Math.max(policy.headerDepth, h.minimumDepth))]);
        }
        return ranges;
      }).sort((a, c) => a[0] - c[0]);
      let start = bottom;
      for (const [j, [lo, hi]] of [...gaps, [top, top] as [number, number]].entries()) {
        stud(`${wall.id}/stud/${i}/${j}`, s, start, Math.min(lo, top), "stud", wall.source, defaults);
        start = Math.max(start, hi);
      }
    }
  }
  for (const h of b.structure.lintels) {
    const wall = b.walls.find(w => w.wall === h.wall)!;
    const depth = h.depth ?? Math.max(policy.headerDepth, h.minimumDepth);
    const assumed = [assumption("header.width", "Header width follows the host wall thickness; no transverse section dimension is recorded.")];
    if (h.depth === null) assumed.push(assumption("header.unsized", "Provisional header section from the structural sizing rule; not an authored or checked section."));
    const bearings = headerBearings.get(h.id);
    const ends = bearings?.ends ?? [[], []];
    // Whole tenths of a millimetre, as the digest stores. Rounding down keeps the comparison with the whole `required` exactly as before.
    const [seatA, seatB] = (bearings?.seats ?? [0, 0]).map(Math.floor) as [number, number];
    const required = Math.max(h.bearing, LINTEL_MIN_BEARING_MM * 10);
    if (seatA < required || seatB < required) assumed.unshift(assumption("bearing.short",
      `Jack-stud seats A ${seatA / 10} mm, B ${seatB / 10} mm; ${required / 10} mm required at each end.`));
    add({ ...base(h.id, h.source, h.storey, "header", h.material ?? "lvl", assumed),
      headerSeats: { a: seatA, b: seatB, required },
      bearings: {
        ...(ends[0]!.length ? { a: { kind: "seat", member: ends[0]![0]!, sharedWith: ends[0]!.slice(1) } } : {}),
        ...(ends[1]!.length ? { b: { kind: "seat", member: ends[1]![0]!, sharedWith: ends[1]!.slice(1) } } : {}),
      }, a: p3(h.a, h.z0 + depth / 2), b: p3(h.b, h.z0 + depth / 2), width: wall.thickness, depth });
  }
  for (const beam of b.beams) add({ ...base(beam.id, beam.source, beam.storey, "beam", beam.material), a: p3(beam.a, (beam.z0 + beam.z1) / 2), b: p3(beam.b, (beam.z0 + beam.z1) / 2), width: beam.width, depth: beam.depth });
  const foundations = foundationMembers(b);
  const foundationIds = new Set(foundations.map(m => m.id));
  for (const post of b.posts) {
    const pier = `foundation/pier/${post.post}`, pad = `foundation/pad/${post.post}`;
    const support = foundationIds.has(pier) ? pier : foundationIds.has(pad) ? pad : null;
    add({ ...base(post.id, post.source, post.storey, "post", post.material),
      ...(support ? { bearings: { a: { kind: "seat", member: support } } } : {}),
      a: p3(post.at, post.z0), b: p3(post.at, post.head), width: post.size, depth: post.size });
  }
  // The structure product chooses direction. Room finishes only nominate loaded bays;
  // they are not joist endpoints. A nonbearing partition does not split a bay.
  const storeys = [...b.storeys].sort((a, c) => a.floor - c.floor);
  const roomById = new Map(b.rooms.map(r => [r.id, r]));
  for (const [index, storey] of storeys.entries()) {
    const above = storeys[index + 1];
    if (!above || above.floor <= storey.floor) continue;
    const regions = b.structure.spans.filter(s => s.kind === "floor" && s.storey === storey.id).flatMap(span => {
      const room = roomById.get(span.region);
      const section = span.section.spacing === policy.spacing ? span.section : spanSection(span.section.span, span.section.limit, policy.spacing);
      return room ? [{ span, room, section }] : [];
    });
    if (!regions.length) continue;
    const supports = [
      ...b.beams.filter(v => v.z1 >= above.floor - (policy.joistDepth ?? 2400) && v.z0 < above.floor)
        .map(v => ({ id: v.id, a: v.a, b: v.b, width: v.width, top: v.z1, ring: v.ring })),
      ...b.walls.filter(w => w.storey === storey.id && w.z1 >= above.slabBottom && b.bearing.includes(w.wall))
        .map(w => ({ id: w.id, a: w.axis[0], b: w.axis[1], width: w.thickness, top: null, ring: null })),
    ];
    const uncertainBearing = assumption("bearing.unresolved", "A floor or direction boundary ends this run without a resolved crossing; verify end bearing.");
    for (const plate of b.floors.filter(f => f.storey === above.id)) for (const axis of ["x", "y"] as const) {
      const axisRegions = regions.filter(r => r.span.axis === axis);
      if (!axisRegions.length) continue;
      const other = axis === "x" ? "y" : "x";
      const at = (along: number, across: number): Pt => axis === "x" ? { x: along, y: across } : { x: across, y: along };
      const min = Math.min(...plate.outer.map(p => p[other])), max = Math.max(...plate.outer.map(p => p[other]));
      const width = overrides.timberWidth ?? axisRegions[0]!.section.width;
      const frameDepth = Math.max(...axisRegions.map(r => policy.joistDepth ?? r.section.depth));
      const stairFrames = plate.openings.filter(o => o.kind === "stairwell").flatMap(opening => {
        const centre = { x: opening.ring.reduce((sum, p) => sum + p.x, 0) / opening.ring.length,
          y: opening.ring.reduce((sum, p) => sum + p.y, 0) / opening.ring.length };
        const closest = [...regions].sort((a, c) => roomDistance(centre, a.room.ring) - roomDistance(centre, c.room.ring) ||
          c.span.span - a.span.span || (a.span.axis < c.span.axis ? -1 : Number(a.span.axis !== c.span.axis)))[0]!;
        if (axis !== closest.span.axis) return [];
        return [{ ...stairFrame(`${plate.id}/${opening.source}`, opening, axis, width), span: closest.span }];
      });
      const trimmers = stairFrames.flatMap(f => f.trimmers);
      const placedTrimmers = new Map<string, PhysicalMember[]>();
      const stations: { across: number; key: string; trimmer?: StairTrimmer }[] =
        trimmers.map((trimmer, i) => ({ across: trimmer.across, key: `t${i}`, trimmer }));
      for (let across = min + policy.spacing / 2, station = 0; across < max; across += policy.spacing, station++) {
        stations.push({ across, key: String(station) });
      }
      for (const { across, key, trimmer } of stations) {
        const roomRuns = regions.flatMap(({ span, room, section }) =>
          memberIntervals(room.ring, room.holes, axis, across).map(([lo, hi]) => ({ span, section, lo, hi })));
        const matching = roomRuns.filter(r => r.span.axis === axis);
        if (!matching.length && !trimmer) continue;
        const stationDepth = trimmer ? frameDepth : policy.joistDepth ?? Math.max(...matching.map(r => r.section.depth));
        const crossings = supports.flatMap<SupportCrossing>(support => {
          const { a, b: c, width } = support;
          if (support.top !== null && support.top < above.floor - stationDepth) return [];
          if (support.ring && support.top! > above.floor - stationDepth) {
            return memberIntervals(support.ring, [], axis, across).map(([from, to]) =>
              ({ from, to, half: 0, a: support.id, b: support.id, kind: "hanger" as const }));
          }
          const delta = c[other] - a[other], length = Math.hypot(c.x - a.x, c.y - a.y);
          if (Math.abs(delta) < 1 || across < Math.min(a[other], c[other]) - width / 2 || across > Math.max(a[other], c[other]) + width / 2) return [];
          const t = Math.max(0, Math.min(1, (across - a[other]) / delta));
          const middle = rnd(a[axis] + (c[axis] - a[axis]) * t);
          const half = width / 2 * length / Math.abs(delta);
          return [{ from: middle, to: middle, half, a: support.id, b: support.id, kind: "seat" as const }];
        });
        if (!trimmer) for (const { headers, orthogonal, lo, hi, lowSide, highSide } of stairFrames) {
          for (const header of headers) {
            if (across + width / 2 <= header.from || across - width / 2 >= header.to) continue;
            const face = header.along * 2 - header.clear;
            crossings.push({ from: Math.min(header.clear, face), to: Math.max(header.clear, face), half: 0,
              a: header.id, b: header.id, kind: "hanger" });
          }
          if (!orthogonal && across > lowSide && across < highSide) crossings.push({
            from: lo, to: hi, half: 0, a: "", b: "", kind: "hanger",
          });
        }
        const bearingAt = (end: number, side: "a" | "b"): MemberBearing | undefined => {
          const support = crossings.find(c => c.kind === "hanger" ? end === (side === "a" ? c.to : c.from) : Math.abs(c.from - end) <= c.half + 1);
          const member = support && (side === "a" ? support.b : support.a);
          return support && member ? { kind: support.kind, member } : undefined;
        };
        const excluded = roomRuns.filter(r => r.span.axis !== axis);
        const reserved = !trimmer ? [...placedTrimmers.values()].flat().filter(m => Math.abs(m.a[other] - across) < width * 1.5)
          .map(m => ({ lo: m.a[axis], hi: m.b[axis] })) : [];
        let piece = 0;
        for (const [lo, hi] of memberIntervals(plate.outer, plate.holes, axis, across)) {
          const cuts = [...new Set([lo, hi, ...crossings.flatMap(c => [c.from, c.to]).filter(c => c > lo && c < hi),
            ...[...excluded, ...reserved].flatMap(r => [r.lo, r.hi]).filter(c => c > lo && c < hi)])].sort((a, c) => a - c);
          for (let i = 1; i < cuts.length; i++) {
            const start = cuts[i - 1]!, end = cuts[i]!;
            const middle = (start + end) / 2;
            const inTrimmerBay = !!trimmer && overlapLength(start, end, trimmer.from, trimmer.to) > 1;
            if ([...(!inTrimmerBay ? excluded : []), ...reserved].some(r => middle > r.lo && middle < r.hi) ||
              crossings.some(c => middle > c.from && middle < c.to)) continue;
            const loaded = matching.filter(r => r.lo < end && r.hi > start);
            if (trimmer ? !inTrimmerBay : !loaded.length) continue;
            const source = [...new Set([...loaded.flatMap(r => r.span.source), ...(trimmer ? [trimmer.source] : [])])].sort();
            const a = bearingAt(start, "a"), b = bearingAt(end, "b");
            const assumed = [...spanAssumptions([...new Set(loaded.map(r => r.span))]),
              DIRECTION, MATERIAL, spacing, sectionAssumption(width, stationDepth, policy.joistDepth !== undefined),
              ...(stationDepth > above.floor - above.slabBottom ? [assumption("assembly.clearance", "Member depth exceeds the nominal slab; verify assembly fit.")] : []),
              ...(!a || !b ? [uncertainBearing] : []),
              ...(trimmer ? [assumption("stairwell.trimmer", "Double the trimmer from support to support; confirm its concentrated header loads and connections.")] : [])];
            const z = above.floor - stationDepth / 2;
            const pieceId = trimmer ? `${trimmer.id}/${piece++}` : `${plate.id}/joist/${axis}/${key}/${piece++}`;
            const member: PhysicalMember = { ...base(pieceId,
              source, storey.id, trimmer ? "stair-trimmer" : "joist", "timber", assumed),
              a: p3(at(start, across), z), b: p3(at(end, across), z), width: width * (trimmer ? 2 : 1), depth: stationDepth,
              ...(trimmer ? { plies: 2 } : {}), ...(a || b ? { bearings: { ...(a ? { a } : {}), ...(b ? { b } : {}) } } : {}) };
            add(member);
            if (trimmer) {
              const placed = placedTrimmers.get(trimmer.id);
              if (placed) placed.push(member);
              else placedTrimmers.set(trimmer.id, [member]);
            }
          }
        }
      }
      for (const frame of stairFrames) for (const header of frame.headers) {
        const z = above.floor - frameDepth / 2;
        const hanger = (key: string): MemberBearing | undefined => {
          const trimmer = placedTrimmers.get(key)?.find(m => m.a[axis] <= header.along && m.b[axis] >= header.along);
          return trimmer && { kind: "hanger", member: trimmer.id };
        };
        const a = hanger(header.trimmers[0]), b = hanger(header.trimmers[1]);
        const assumed = [...spanAssumptions([frame.span]), MATERIAL, sectionAssumption(width, frameDepth, policy.joistDepth !== undefined),
          assumption("stairwell.header", "Doubled rough-opening header. Confirm connections and concentrated loads."),
          ...(!frame.orthogonal ? [assumption("stairwell.skew", "Square rough framing encloses the skew stair. Detail blocking at the remaining deck edges.")] : []),
          ...(!a || !b ? [uncertainBearing] : [])];
        add({ ...base(header.id, [frame.source], storey.id, "stair-header", "timber", assumed),
          a: p3(at(header.along, header.from), z), b: p3(at(header.along, header.to), z), width: width * 2, depth: frameDepth, plies: 2,
          ...(a || b ? { bearings: { ...(a ? { a } : {}), ...(b ? { b } : {}) } } : {}) });
      }
    }
  }
  for (const roof of b.roofs) {
    const spans = b.structure.spans.filter(s => s.kind === "roof" && s.region.startsWith(`${roof.roof}/`));
    const span = [...spans].sort((a, c) => c.section.span / c.section.limit - a.section.span / a.section.limit)[0];
    const gradients = roof.planes.map(roofGradient);
    const slope = Math.max(0, ...gradients.map(g => g ? Math.hypot(g.x, g.y) : 0));
    const roofRun = span ? span.section.span * Math.hypot(1, slope) : 0;
    const section = span ? spanSection(roofRun, span.section.limit, policy.spacing) : null;
    const depth = policy.rafterDepth ?? section?.depth ?? 2400;
    const assumed = [...spanAssumptions(spans), MATERIAL, sectionAssumption(policy.timberWidth, depth, policy.rafterDepth !== undefined)];
    if (!section) assumed.push(assumption("span.unresolved", "No roof span was resolved. The rafter section is provisional."));
    else if (roofRun > section.limit) assumed.push(assumption("rafter.overrun", `Sloping run ${rnd(roofRun / 10)} mm exceeds the ${section.limit / 10} mm reference joist limit. Specify a rafter support or engineered system.`));
    const seams = roofSeams(roof.planes).map((seam, i) => {
      const id = `${roof.id}/${seam.kind}/${i}`, plies = seam.kind === "ridge-board" ? 1 : 2;
      const width = policy.timberWidth * plies;
      add({ ...base(id, roof.source, roof.storey, seam.kind, "timber", [...assumed,
        assumption("roof.seam-section", seam.kind === "ridge-board"
          ? "Ridge board at the resolved ridge. Specify a structural ridge and supports where rafter ties do not resolve thrust."
          : "Doubled seam rafter carries jack rafters. Confirm compound cuts, end connections and concentrated loads.")]),
        a: p3(seam.a, seam.a.z - depth / 2), b: p3(seam.b, seam.b.z - depth / 2), width, depth, plies });
      return { ...seam, id, width };
    });
    for (const [pi, plane] of roof.planes.entries()) {
      const gradient = gradients[pi];
      if (!gradient) continue;
      const p = plane.ring[0]!, slope = Math.hypot(gradient.x, gradient.y);
      const u = slope < 1e-8 ? (span?.axis === "y" ? { x: 0, y: 1 } : { x: 1, y: 0 })
        : { x: gradient.x / slope, y: gradient.y / slope };
      const project = (q: Pt): Pt => ({ x: q.x * u.x + q.y * u.y, y: -q.x * u.y + q.y * u.x });
      const restore = (x: number, y: number): Pt => ({ x: x * u.x - y * u.y, y: x * u.y + y * u.x });
      const ring = plane.ring.map(project), holes = plane.holes.map(h => h.map(project));
      const [min, max] = extremes(ring, "y");
      const height = (q: Pt) => p.z + gradient.x * (q.x - p.x) + gradient.y * (q.y - p.y) - depth / 2;
      const direction = slope < 1e-8 ? (span ? DIRECTION : assumption("direction.unresolved", "No roof span resolved; alignment defaults to the plan x axis."))
        : assumption("direction.roof-slope", "Rafters follow the resolved plane's slope.");
      const edges = seams.filter(seam => seam.planes.includes(pi));
      for (let cross = min + policy.spacing / 2, i = 0; cross < max; cross += policy.spacing, i++) for (const [j, [lo, hi]] of memberIntervals(ring, holes, "x", cross).entries()) {
        const start = seamSeat(restore(lo, cross), u, edges), end = seamSeat(restore(hi, cross), u, edges);
        const a = restore(lo + (start?.trim ?? 0), cross), c = restore(hi - (end?.trim ?? 0), cross);
        if (hi - lo <= (start?.trim ?? 0) + (end?.trim ?? 0)) continue;
        add({ ...base(`${roof.id}/rafter/${pi}/${i}/${j}`, roof.source, roof.storey, "rafter", "timber", [direction, spacing, ...assumed]),
          a: p3(a, height(a)), b: p3(c, height(c)), width: policy.timberWidth, depth,
          ...(start || end ? { bearings: { ...(start ? { a: start.bearing } : {}), ...(end ? { b: end.bearing } : {}) } } : {}) });
      }
    }
  }

  out.members.push(...foundations);
  out.members.sort((a, c) => a.id < c.id ? -1 : a.id > c.id ? 1 : 0);
  out.source = [...new Set(out.members.flatMap(m => m.source))].sort();
  return out;
}
