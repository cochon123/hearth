/**
 * The importer: an old house (a bag of elements) becomes a genesis of the new model, with a loss report in `losses`.
 *
 * The rule of the whole file: **the genesis that remains passes every check**, and **nothing is changed or left out without a line in the loss list**.
 *  1. Each storey's old walls are cleaned into a valid wall graph. Cleaning is deliberate, never silent: corners within `snapMm` are joined, a corner near another wall is
 *     moved onto it and the wall split, walls that cross are split where they cross, and every one of these is a loss with its distance.
 *     (Float noise under the model's own identity tolerance, 0.5 mm, is the model's rule, not a snap; it is counted in one line per storey.)
 *  2. A document is assembled from the cleaned pieces and judged by the model's own `checkEverything`. Whatever it refuses is removed and listed, and the document is assembled
 *     again, until it passes. The importer never forces a house through the checks.
 *  3. Rooms are attached to the face they overlap, by the identity rule of lineage (at least half the smaller of the two). The room's id, name and use are the space's.
 *     A room with no face of its own, or standing in a face another room has, is a loss.
 *  4. Everything the model has no operation for yet (finishes, furniture, ducts, devices, circuits, settings, the site) is a loss, one line per element.
 *  6. Finishes and furniture (v1.5) come across onto the things they cover: a room's finishes onto its space, a wall's onto each of its pieces, an opening's, a roof's, a fixture's and a piece
 *     of furniture's onto their own; a finish on something the model does not hold (a device, a duct) is a loss under its own code. Furniture that stands in no room is a loss, as a fixture is.
 *  5. Posts and beams (v1.4) come across as members: a post reaches the storey top nearest to its height, a beam names what it rests on, found by the old house's own rule (a wall the old
 *     engine counted as load bearing, a post, another beam), and a beam end that stood within the old reach but not on the support is moved onto it, with a loss line. A member that cannot
 *     come across is a loss with its reason (`post.outside-storey`, `beam.end-unsupported`, ...), never left out silently.
 *
 * Old ids are kept where they are legal ids; a wall cut in two keeps its id on the first piece and `<id>.2` on the next.
 */
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { isBeam, isDoor, isPost, isRoof, isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import { pointAlongSegment } from "@hearth/engine/src/core/geometry/segments";
import { isFinish } from "@hearth/engine/src/systems/finishes/elements";
import { isFurnishing } from "@hearth/engine/src/systems/furnishings/elements";
import { OPEN_TO_SKY_TAG } from "@hearth/engine/src/systems/services/open-air";
import type { ImportLossCode } from "./import-losses";
import { isService, parseServices, parseSettings, whereIs, type ParsedServices } from "./services";
import { analyzeFraming } from "@hearth/engine/src/core/structure/framing";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack, type PlumbingRunElement } from "@hearth/engine/src/systems/plumbing/elements";
import { portOf, specOf } from "../catalogue";
import { checkEverything, pathMoves } from "../check";
import { roofPlates } from "../derive";
import { runLength, runStorey } from "../pipes";
import { wallRuns } from "../runs";
import { emptyDoc } from "../document";
import { overlapArea, q, cmp } from "../exact";
import { facesOf, inFace, netHoles, netOutline, type Face } from "../faces";
import { area2, dist, intersectLines, interiorPoints, projectOnSegment, properCross, roundHalfAway, type P } from "../geometry";
import { createHistory, type History, type Loss } from "../history";
import { clearanceOf, fitOpening, movedDetail, type Around } from "./opening-fit";
import type { Reason } from "../reasons";
import { Doc as DocShape, LINTEL_MATERIALS, nameKey, type Doc, type Lintel, type Named, type Run, type RunEnd, type Space } from "../schema/shapes";
import { IDENTITY, VALIDITY } from "../tolerances";
import { bearing, outsideWalls, postStoreys, thickOf } from "../structure";
import { FINISH_SURFACES, HEIGHT_SURFACES, ID_GRAMMAR, supportKey, type Finish, type Support } from "../schema/shapes";

export interface ImportOptions {
  /** Corners this close (millimetres) are one corner; a corner this close to another wall is put on it. Default 60. */
  snapMm?: number;
}

export interface ImportReport {
  ok: boolean;
  failure?: string;
  /** What the old house had. */
  old: Record<string, number>;
  /** What came across, as [came, of]. */
  came: Record<string, [number, number]>;
  /** Losses by code. */
  losses: Record<string, number>;
  /** How many times the checks refused the assembled house and something was taken out. */
  repairs: number;
}

export type ImportResult = { ok: true; history: History; report: ImportReport; ids: IdMaps } | { ok: false; report: ImportReport };

/** Old id to new id, by kind, for comparing the old house with what the new one derives. */
export interface IdMaps {
  rooms: Map<string, string>;
  walls: Map<string, string[]>;
  openings: Map<string, string>;
  /** Old fixture id to the fixture it became (a fixture the checks left out is not here). */
  fixtures: Map<string, string>;
  /** Old furniture ids to the piece each became (v1.5). */
  furnishings: Map<string, string>;
  /** Old roof ids to the roof each became (a roof with nothing under it is not here). */
  roofs: Map<string, string>;
  /** Old post and beam ids to the member each became (one the checks left out, or that had nothing to rest on, is not here). */
  posts: Map<string, string>;
  beams: Map<string, string>;
  /** Old pipes to the pipe each became, exactly as the importer named them (two old ids that differ only by case are two pipes with two ids) (v1.7). */
  runs: Map<string, string>;
  /** Old fittings (devices, panels, equipment, registers, thermostats), lines (ducts, wires), circuits and zones to what each became (v1.6). */
  services: Map<string, string>;
  /** Old stack ids to the stack each became (the stacks of one vertical line, one on each storey, are one stack of the model). */
  stacks: Map<string, string>;
}

const mm = (v: number): number => roundHalfAway(v * 10);
const pt = (p: { x: number; y: number }): P => ({ x: mm(p.x), y: mm(p.y) });

class Ids {
  used = new Set<string>();
  renamed = 0;
  snapshot(): { used: Set<string>; renamed: number } {
    return { used: new Set(this.used), renamed: this.renamed };
  }
  restore(s: { used: Set<string>; renamed: number }): void {
    this.used = new Set(s.used);
    this.renamed = s.renamed;
  }
  make(raw: string, prefix = "x"): string {
    let id = raw.toLowerCase().replace(/[^a-z0-9._-]/g, "_");
    if (!/^[a-z]/.test(id)) id = `${prefix}${id}`;
    id = id.slice(0, 58);
    let out = id;
    for (let k = 2; this.used.has(out); k++) out = `${id.slice(0, 54)}_${k}`;
    this.used.add(out);
    if (out !== raw) this.renamed++;
    return out;
  }
}

export const USE: Record<string, Space["use"]> = {
  living: "living", dining: "dining", kitchen: "kitchen", bedroom: "bedroom", bathroom: "bathroom", powder: "powder", laundry: "laundry", study: "study", office: "study", hall: "hall",
  stair: "stair", elevator: "elevator", lobby: "hall", garage: "garage", pantry: "pantry", closet: "closet", other: "other",
};

// ---- The intermediate form ---------------------------------------------------------------------------------------------

interface SWall { id: string; old: string; storey: string; a: string; b: string; type: string; height?: number; soft?: boolean }
interface SNode { id: string; storey: string; at: P }
interface RawWall { old: string; id: string; storey: string; a: P; b: P; type: string; height?: number }
interface ROpening { id: string; old: string; storey: string; oldWall: string; kind: "door" | "window"; style: string; centre: P; width: number; sill: number; head: number; swing: "left" | "right"; lintel?: Lintel }
export interface RRoom { id: string; old: string; storey: string; name: string; use: Space["use"]; intent: "covered" | "open-to-sky"; ring: P[]; area2: number; dressing?: Space["dressing"] }
interface RRoof { id: string; old: string; storey: string; ring: P[]; pitch: number; form: "gable" | "hip" | "shed" | "flat" }
interface RFixture { elevation?: number; id: string; old: string; storey: string; kind: string; at: P; rotation: number; traits?: Record<string, string> }
interface RStack { id: string; at: P; from: string; to: string; diameter: number; members: string[] }
interface RFurn { openStorage?: boolean; id: string; old: string; storey: string; kind: string; at: P; rotation: number; width: number; depth: number; height: number; elevation: number }
interface RFinish { old: string; host: string; surface: string; finish: Finish }
type RPost = PostSpec;
type RBeam = BeamSpec;
/** What an old pipe's end was, once its id is the new one: a fixture, a stack, another pipe, or nothing. */
export interface REnd { kind: "fixture" | "stack" | "run" | "open"; ref?: string }
/** An old pipe, in the model's terms and before it is placed: its points are all of the old points (the ends that are a port or a stack have their place from the catalogue and the stack, and lose theirs when placed). */
export interface RRun { id: string; old: string; storey: string; system: string; from: REnd; to: REnd; pts: P[]; drop: number; diameter: number; material: string; elevation?: number; slope: boolean; /** The old fall, as a percentage of the old length: the model stores the drop, worked out against the pipe as the model has it (its ends are the catalogue's ports), so that the derived pipe has the fall the old one had. */ slopePct: number }

interface Spec {
  name: string;
  datums: { id: string; name: string; elevation: number }[];
  storeys: { id: string; name: string; floor: string; top: string; index: number }[];
  wallTypes: { id: string; thickness: number }[];
  nodes: SNode[];
  walls: SWall[];
  rawWalls: Map<string, RawWall>;
  /** A wall left out because another joins the same two corners, to that other: its openings go with it. */
  wallAlias: Map<string, string>;
  openings: ROpening[];
  rooms: RRoom[];
  roofs: RRoof[];
  fixtures: RFixture[];
  stacks: RStack[];
  runs: RRun[];
  posts: RPost[];
  beams: RBeam[];
  furnishings: RFurn[];
  finishes: RFinish[];
  /** Services, the rest (v1.6), and the house record. */
  services: ParsedServices;
  house: ReturnType<typeof parseSettings>["house"];
  /** Old id to new id of every service that came across, filled as the document is assembled. */
  serviceIds: Map<string, string>;
  /** Old fixture and roof ids to the ids they were given (they may not come across). */
  fixtureOld: Map<string, string>;
  roofOld: Map<string, string>;
  /** Old wall ids the old house’s own engine counts as load bearing. */
  bearingOld: Set<string>;
  losses: Loss[];
  /** The dividing lines drawn between open-plan rooms, to be listed once the checks have left some of them standing. */
  softLines: { old: string; storey: string; room: string }[];
  ids: Ids;
}

const loss = (list: Loss[], code: ImportLossCode, at: string, detail: string) => list.push({ code, at, detail });
const mmOf = (tenths: number): string => `${Math.round(tenths / 10)} mm`;

// ---- Cleaning the walls of one storey ---------------------------------------------------------------------------------

function cleanStorey(spec: Spec, storey: string, index: number, raws: { old: string; a: { x: number; y: number }; b: { x: number; y: number }; type: string; height?: number; soft?: boolean }[], snap: number): void {
  const L = spec.losses;
  let rounded = 0;
  let roundedMax = 0;
  const floatNoise = (v: number) => {
    const d = Math.abs(v * 10 - Math.round(v * 10));
    if (d > 0.01) {
      rounded++;
      roundedMax = Math.max(roundedMax, d);
    }
  };
  // 1. Endpoints, as grid points; clusters of endpoints within the snap distance become one corner.
  const ends: { w: number; end: "a" | "b"; p: P }[] = [];
  raws.forEach((r, w) => {
    floatNoise(r.a.x); floatNoise(r.a.y); floatNoise(r.b.x); floatNoise(r.b.y);
    ends.push({ w, end: "a", p: pt(r.a) }, { w, end: "b", p: pt(r.b) });
  });
  const order = [...ends].sort((x, y) => x.p.x - y.p.x || x.p.y - y.p.y || x.w - y.w);
  const clusters: { rep: P; members: P[]; id: string }[] = [];
  const clusterOf = new Map<string, number>();
  for (const e of order) {
    let k = clusters.findIndex((c) => dist(c.rep, e.p) <= snap * 10);
    if (k < 0) {
      k = clusters.length;
      clusters.push({ rep: e.p, members: [], id: `n${index}x${k}` });
    }
    clusters[k]!.members.push(e.p);
    clusterOf.set(`${e.w}${e.end}`, k);
  }
  for (const c of clusters) {
    const far = Math.max(...c.members.map((m) => dist(m, c.rep)));
    if (far > IDENTITY.samePoint) loss(L, "snap.corner", `storeys/${storey}`, `${c.members.length} wall ends within ${mmOf(far)} of each other were joined into one corner at (${mmOf(c.rep.x)}, ${mmOf(c.rep.y)})`);
  }
  if (rounded > 0) loss(L, "coordinate.rounded", `storeys/${storey}`, `${rounded} wall coordinates were not on the tenth-of-a-millimetre grid and were rounded (the model's own identity rule; largest ${(roundedMax / 10).toFixed(3)} mm)`);

  const nodes = new Map<string, SNode>(clusters.map((c) => [c.id, { id: c.id, storey, at: c.rep }]));
  const walls: SWall[] = [];
  const next = new Map<string, number>();
  const nameFor = (old: string): string => spec.ids.make(old, "w");
  const firstId = new Map<string, string>();
  raws.forEach((r, w) => {
    const a = `n${index}x${clusterOf.get(`${w}a`)}`;
    const b = `n${index}x${clusterOf.get(`${w}b`)}`;
    if (a === b) {
      loss(L, "wall.too-short", `elements/${r.old}`, `the wall's two ends joined into one corner; it is ${mmOf(dist(pt(r.a), pt(r.b)))} long`);
      return;
    }
    const twin = walls.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
    if (twin) {
      // The wall drawn twice is one wall: what was set in the one that is left out is set in the one that stays.
      spec.wallAlias.set(r.old, twin.old);
      loss(L, "wall.duplicate", `elements/${r.old}`, "another wall already joins the same two corners; its doors and windows are set in that wall");
      return;
    }
    const id = nameFor(r.old);
    firstId.set(r.old, id);
    walls.push({ id, old: r.old, storey, a, b, type: r.type, ...(r.height !== undefined ? { height: r.height } : {}), ...(r.soft ? { soft: true } : {}) });
    next.set(r.old, 1);
  });
  const at = (n: string): P => nodes.get(n)!.at;
  const split = (w: SWall, n: string): SWall => {
    const k = (next.get(w.old) ?? 1) + 1;
    next.set(w.old, k);
    const piece: SWall = { ...w, id: spec.ids.make(`${w.old}.${k}`, "w"), a: n };
    w.b = n;
    walls.push(piece);
    return piece;
  };

  // 2. A corner near another wall is put on it, and the wall is split there; walls that cross are split where they cross.
  for (let round = 0; round < 8; round++) {
    let changed = false;
    for (const n of [...nodes.values()].sort((x, y) => (x.id < y.id ? -1 : 1))) {
      for (const w of [...walls].sort((x, y) => (x.id < y.id ? -1 : 1))) {
        if (w.a === n.id || w.b === n.id) continue;
        const pa = at(w.a);
        const pb = at(w.b);
        const { distance, along } = projectOnSegment(n.at, pa, pb);
        const length = dist(pa, pb);
        if (distance > snap * 10 || along <= snap * 10 || along >= length - snap * 10) continue;
        if (distance > IDENTITY.onWall) {
          const t = along / length;
          const moved = { x: roundHalfAway(pa.x + (pb.x - pa.x) * t), y: roundHalfAway(pa.y + (pb.y - pa.y) * t) };
          loss(L, "snap.t-junction", `elements/${w.old}`, `a wall end ${mmOf(distance)} from this wall was moved onto it, and the wall was split there`);
          n.at = moved;
        }
        split(w, n.id);
        changed = true;
      }
    }
    // Crossings.
    const list = [...walls].sort((x, y) => (x.id < y.id ? -1 : 1));
    for (let i = 0; i < list.length && !changed; i++) {
      for (let j = i + 1; j < list.length && !changed; j++) {
        const x = list[i]!;
        const y = list[j]!;
        if (x.a === y.a || x.a === y.b || x.b === y.a || x.b === y.b) continue;
        if (!properCross(at(x.a), at(x.b), at(y.a), at(y.b))) continue;
        const hit = intersectLines(at(x.a), at(x.b), at(y.a), at(y.b));
        if (!hit) continue;
        const id = `n${index}x${nodes.size}`;
        nodes.set(id, { id, storey, at: hit });
        loss(L, "wall.crossing", `elements/${x.old}`, `crosses the wall ${y.old}; both were split at the crossing (${mmOf(hit.x)}, ${mmOf(hit.y)})`);
        split(x, id);
        split(y, id);
        changed = true;
      }
    }
    if (!changed) break;
  }
  for (const n of nodes.values()) spec.nodes.push(n);
  for (const w of walls) spec.walls.push(w);
}

// ---- Open plan: a line where rooms meet inside one space ----------------------------------------------------------------

/** The face a room belongs to, by the identity rule of lineage: the face it shares most with, if that is at least half the smaller of the two. */
export function bestFace(r: RRoom, faces: Face[]): { f: Face; shared: number } | null {
  let best: { f: Face; shared: number } | null = null;
  for (const f of faces) {
    const shared = shareOf(r.ring, f);
    if (shared > 0 && (!best || shared > best.shared)) best = { f, shared };
  }
  // `shared` and `area2` are both twice the area, so this is: overlap >= half the smaller.
  return best && cmp(q(best.shared * 2), q(Math.min(r.area2, best.f.area2))) >= 0 ? best : null;
}

/**
 * Where two or more rooms stand in one enclosed space (an open-plan living room and kitchen), the old house told them apart only by their outlines. Each outline edge that
 * runs through the space, away from every wall, is carried on to the walls either side of it and becomes a `soft` line: the model's own boundary between open-plan zones.
 * Returned in millimetres, for the cleaning to put in its place (joining corners, splitting the walls they end on).
 */
function softLines(spec: Spec, storey: string): { old: string; a: { x: number; y: number }; b: { x: number; y: number }; room: string }[] {
  const nodes = spec.nodes.filter((n) => n.storey === storey);
  const walls = spec.walls.filter((w) => w.storey === storey && !w.soft);
  if (walls.length === 0) return [];
  const at = new Map(nodes.map((n) => [n.id, n.at]));
  const skeleton = {
    nodes: Object.fromEntries(nodes.map((n) => [n.id, { id: n.id, storey, at: n.at }])),
    walls: Object.fromEntries(walls.map((w) => [w.id, { id: w.id, storey, a: w.a, b: w.b, type: w.type, role: { kind: "wall" } }])),
  } as unknown as Doc;
  const faces = facesOf(skeleton, storey as never).faces;
  const rooms = spec.rooms.filter((r) => r.storey === storey);
  const reach = Math.max(...spec.wallTypes.map((t) => t.thickness)) / 2 + 2500;
  const segs = dividingSegments(walls.map((w) => ({ a: at.get(w.a)!, b: at.get(w.b)!, id: w.id })), rooms, faces, reach);
  return segs.map((s, k) => ({ old: `soft_${storey}_${k}`, a: { x: s.a.x / 10, y: s.a.y / 10 }, b: { x: s.b.x / 10, y: s.b.y / 10 }, room: s.room }));
}

/**
 * The lines that divide an enclosed space between the rooms standing in it, in tenths of a millimetre: each outline edge of a room that runs through the space, away from every
 * wall (`reach` is how far from a wall an edge still counts as on it), carried on in both directions to the walls it meets. `faces` are the spaces the walls (not the lines) enclose.
 */
export function dividingSegments(walls: readonly { a: P; b: P }[], rooms: readonly RRoom[], faces: Face[], reach: number): { a: P; b: P; room: string }[] {
  const groups = new Map<string, RRoom[]>();
  for (const r of rooms) {
    const b = bestFace(r, faces);
    if (b) groups.set(b.f.key, [...(groups.get(b.f.key) ?? []), r]);
  }
  const segs: { a: P; b: P; room: string }[] = [];
  const ray = (from: P, dir: P): P | null => {
    let best: { t: number; p: P } | null = null;
    for (const w of walls) {
      const pa = w.a;
      const pb = w.b;
      // An angled room edge gives a fractional point; the exact line maths takes whole tenths of a millimetre.
      const far = { x: roundHalfAway(from.x + dir.x * 1e7), y: roundHalfAway(from.y + dir.y * 1e7) };
      const hit = intersectLines(from, far, pa, pb);
      if (!hit) continue;
      // The hit has to be on the wall, and ahead.
      const onWall = projectOnSegment(hit, pa, pb).distance <= 1;
      const t = (hit.x - from.x) * dir.x + (hit.y - from.y) * dir.y;
      if (onWall && t > 1 && (!best || t < best.t)) best = { t, p: hit };
    }
    return best?.p ?? null;
  };
  for (const [, group] of groups) {
    if (group.length < 2) continue;
    for (const r of group) {
      for (let i = 0; i < r.ring.length; i++) {
        const a = r.ring[i]!;
        const b = r.ring[(i + 1) % r.ring.length]!;
        const len = dist(a, b);
        if (len < VALIDITY.minWallLength) continue;
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const nearWall = (p: P) => walls.some((w) => projectOnSegment(p, w.a, w.b).distance <= reach);
        if (nearWall(mid) && nearWall(a) && nearWall(b)) continue;
        const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
        const ha = ray(a, { x: -u.x, y: -u.y }) ?? a;
        const hb = ray(b, u) ?? b;
        if (dist(ha, hb) < VALIDITY.minWallLength) continue;
        // The same line seen from the room on its other side is one line.
        if (segs.some((s) => (dist(s.a, ha) <= 600 && dist(s.b, hb) <= 600) || (dist(s.a, hb) <= 600 && dist(s.b, ha) <= 600))) continue;
        segs.push({ a: ha, b: hb, room: r.old });
      }
    }
  }
  return segs;
}


// ---- Assembling a document from the cleaned pieces ---------------------------------------------------------------------

interface Assembled {
  doc: Doc;
  losses: Loss[];
  came: ImportReport["came"];
  spaceOfRoom: Map<string, string>;
  openingIds: Map<string, string>;
  /** How many surfaces carry a finish in the document (a wall's two faces count once for each piece of it). */
  finishSlots: number;
  finishPlaced: number;
}

function assemble(spec: Spec): Assembled {
  const L: Loss[] = [];
  const doc = emptyDoc(spec.name.slice(0, 80) || "House") as unknown as Record<string, Record<string, unknown>> & { name: string };
  for (const d of spec.datums) doc.datums![d.id] = { id: d.id, name: d.name.slice(0, 80), elevation: d.elevation };
  for (const s of spec.storeys) doc.storeys![s.id] = { id: s.id, name: s.name.slice(0, 80), floor: s.floor, top: s.top };
  for (const t of spec.wallTypes) doc.wallTypes![t.id] = { id: t.id, name: `${Math.round(t.thickness / 10)} mm`, thickness: t.thickness };
  const used = new Set<string>();
  for (const w of spec.walls) {
    used.add(w.a);
    used.add(w.b);
  }
  for (const n of spec.nodes) if (used.has(n.id)) doc.nodes![n.id] = { id: n.id, storey: n.storey, at: n.at };
  for (const w of spec.walls) doc.walls![w.id] = { id: w.id, storey: w.storey, a: w.a, b: w.b, type: w.type, role: w.soft ? { kind: "soft" } : { kind: "wall" }, ...(w.height !== undefined ? { height: w.height } : {}) };
  const storeyHeight = (s: string): number => {
    const st = spec.storeys.find((x) => x.id === s)!;
    return spec.datums.find((d) => d.id === st.top)!.elevation - spec.datums.find((d) => d.id === st.floor)!.elevation;
  };

  // Openings: each is put on the piece of its old wall that holds its centre.
  const openingIds = new Map<string, string>();
  const byPiece = new Map<string, { from: number; to: number; o: ROpening }[]>();
  for (const o of spec.openings) {
    const home = spec.wallAlias.get(o.oldWall) ?? o.oldWall;
    const pieces = spec.walls.filter((w) => w.old === home);
    let best: { w: SWall; d: number; along: number; length: number } | null = null;
    for (const w of pieces) {
      const a = doc.nodes![w.a] as { at: P } | undefined;
      const b = doc.nodes![w.b] as { at: P } | undefined;
      if (!a || !b) continue;
      const { distance, along } = projectOnSegment(o.centre, a.at, b.at);
      if (!best || distance < best.d) best = { w, d: distance, along, length: dist(a.at, b.at) };
    }
    if (!best || best.d > 1500) {
      loss(L, "opening.no-wall", `elements/${o.old}`, "the wall it was set in did not come across, or does not reach it any more");
      continue;
    }
    // The wall may be a little shorter or longer than it was (corners joined): the centre is projected, not the offset copied.
    const a = (doc.nodes![best.w.a] as { at: P }).at;
    const b = (doc.nodes![best.w.b] as { at: P }).at;
    const dir = { x: (b.x - a.x) / best.length, y: (b.y - a.y) / best.length };
    const centre = (o.centre.x - a.x) * dir.x + (o.centre.y - a.y) * dir.y;
    let from = roundHalfAway(centre - o.width / 2);
    let width = o.width;
    if (width < VALIDITY.minOpeningWidth) {
      loss(L, "opening.clamped", `elements/${o.old}`, `${mmOf(width)} wide, raised to the least the model allows (${mmOf(VALIDITY.minOpeningWidth)})`);
      width = VALIDITY.minOpeningWidth;
    }
    const length = Math.round(best.length);
    // An opening that runs past an end of its piece (the old house let one stand across the place another wall meets it, and the wall was split there) is moved onto the piece, however far;
    // and clear of the solid of the wall that meets that end; one that does not fit cannot be kept. See `fitOpening`.
    const piece = best.w;
    const around: Around = {
      walls: () => spec.walls.map((w) => ({ id: w.id, a: w.a, b: w.b, thickness: spec.wallTypes.find((t) => t.id === w.type)?.thickness ?? 0 })),
      at: (n) => (doc.nodes![n] as { at: P } | undefined)?.at,
    };
    const fitted = fitOpening(from, width, length, () => clearanceOf(piece, around));
    if (!fitted) {
      loss(L, "opening.dropped", `elements/${o.old}`, `does not fit its wall (${mmOf(width)} wide on a wall piece ${mmOf(length)} long)`);
      continue;
    }
    if (fitted.moved > 0) loss(L, "opening.clamped", `elements/${o.old}`, movedDetail(fitted.moved, from < 0));
    from = fitted.from;
    const list = byPiece.get(best.w.id) ?? [];
    list.push({ from, to: from + width, o });
    byPiece.set(best.w.id, list);
  }
  for (const [wall, list] of byPiece) {
    const w = spec.walls.find((x) => x.id === wall)!;
    const height = w.height ?? storeyHeight(w.storey);
    let last = -Infinity;
    for (const { from, to, o } of list.sort((x, y) => x.from - y.from || (x.o.id < y.o.id ? -1 : 1))) {
      if (from < last) {
        loss(L, "opening.dropped", `elements/${o.old}`, "overlaps another opening in the same wall");
        continue;
      }
      let head = o.head;
      const sill = o.sill;
      if (head > height) {
        loss(L, "opening.clamped", `elements/${o.old}`, `${mmOf(head)} high on a wall ${mmOf(height)} high: its head was lowered to the wall's top`);
        head = height;
      }
      if (!(sill >= 0 && head > sill)) {
        loss(L, "opening.dropped", `elements/${o.old}`, "its sill and head do not make an opening");
        continue;
      }
      last = to;
      doc.openings![o.id] = { id: o.id, wall, kind: o.kind, style: o.style, from, to, sill, head, swing: o.swing, ...(o.lintel ? { lintel: o.lintel } : {}) };
      openingIds.set(o.old, o.id);
    }
  }

  // Faces, and the rooms that stand in them.
  const skeleton = doc as unknown as Doc;
  const spaceOfRoom = new Map<string, string>();
  const faceOfSpace = new Map<string, Face>();
  const usedSpace = new Set<string>();
  for (const s of spec.storeys) {
    const faces = facesOf(skeleton, s.id as never).faces;
    const rooms = spec.rooms.filter((r) => r.storey === s.id);
    const take = new Map<string, { room: RRoom; shared: number }[]>();
    for (const r of rooms) {
      const best = bestFace(r, faces);
      if (!best) {
        loss(L, "room.no-face", `elements/${r.old}`, `no space enclosed by walls matches this room (${(r.area2 / 2 / 1e8).toFixed(1)} m2)`);
        continue;
      }
      const list = take.get(best.f.key) ?? [];
      list.push({ room: r, shared: best.shared });
      take.set(best.f.key, list);
    }
    let unnamed = 0;
    for (const f of faces) {
      const got = (take.get(f.key) ?? []).sort((x, y) => y.shared - x.shared || (x.room.old < y.room.old ? -1 : 1));
      if (got.length === 0) {
        const id = uniqueId(usedSpace, `u${s.index}x${unnamed++}`);
        const anchor = f.samples[0];
        if (!anchor) continue; // a face with no interior point: the checks name it a sliver
        doc.spaces![id] = { id, storey: s.id, name: "", use: "unassigned", intent: "covered", floorFinish: null, anchor, derivedFrom: null };
        faceOfSpace.set(id, f);
        loss(L, "face.no-room", `storeys/${s.id}`, `a space enclosed by walls (${(f.area2 / 2 / 1e8).toFixed(1)} m2) had no room in the old house; it begins as an unassigned space`);
        continue;
      }
      const main = got[0]!.room;
      const anchor = interiorPoints(main.ring).find((p) => inFace(f, p)) ?? f.samples[0];
      if (!anchor) continue;
      usedSpace.add(main.id);
      doc.spaces![main.id] = { id: main.id, storey: s.id, name: main.name.slice(0, 80), use: main.use, intent: main.intent, floorFinish: null, anchor, derivedFrom: null, ...(main.dressing ? { dressing: main.dressing } : {}) };
      spaceOfRoom.set(main.old, main.id);
      faceOfSpace.set(main.id, f);
      // The drawn outline against the clear space the walls enclose. A few percent is drawing slack; the model takes the walls' space, and says so.
      const net = netOutline(skeleton, f);
      if (net) {
        const clear = Math.abs(area2(net)) - (netHoles(skeleton, f) ?? []).reduce((t, h) => t + Math.abs(area2(h)), 0);
        const apart = (Math.abs(clear - main.area2) / (main.area2 || 1)) * 100;
        if (apart >= 5) loss(L, "room.polygon-off", `elements/${main.old}`, `the room is drawn ${(main.area2 / 2 / 1e8).toFixed(1)} m2 and the walls enclose ${(clear / 2 / 1e8).toFixed(1)} m2 (${apart.toFixed(0)}% apart); the room is the space its walls enclose`);
        else if (apart >= 0.5) loss(L, "room.polygon-slack", `elements/${main.old}`, `drawn ${apart.toFixed(1)}% off the space its walls enclose; the room is the space its walls enclose`);
      }
      for (const other of got.slice(1)) loss(L, "room.shares-face", `elements/${other.room.old}`, `stands in the same enclosed space as the room ${main.old}; the model keeps one room to a space (a line between them would have to be drawn)`);
    }
  }

  const drawnRoom = new Map([...spaceOfRoom].map(([old, space]) => [space, old]));
  // Stairs: a stair room on one storey and one above it whose footprints contain each other are one stair.
  const stairs: Record<string, unknown> = {};
  const ordered = [...spec.storeys].sort((x, y) => x.index - y.index);
  for (let i = 0; i + 1 < ordered.length; i++) {
    const lo = ordered[i]!;
    const hi = ordered[i + 1]!;
    const lows = Object.values(doc.spaces!).filter((s) => (s as Space).storey === lo.id && (s as Space).use === "stair") as Space[];
    const highs = Object.values(doc.spaces!).filter((s) => (s as Space).storey === hi.id && (s as Space).use === "stair") as Space[];
    const taken = new Set<string>();
    for (const a of lows) {
      const fa = faceOfSpace.get(a.id)!;
      const match = highs.find((b) => !taken.has(b.id) && withinEach(fa, faceOfSpace.get(b.id)!));
      if (match) {
        taken.add(match.id);
        const id = uniqueId(new Set(Object.keys(stairs)), `stair_${a.id}`.slice(0, 58));
        stairs[id] = { id, lower: lo.floor, upper: hi.floor, lowerSpace: a.id, upperSpace: match.id };
      } else if (highs.length > 0) {
        const nearest = highs.map((b) => ({ b, d: centroidDistance(fa, faceOfSpace.get(b.id)!) })).sort((x, y) => x.d - y.d)[0]!;
        loss(L, "stair.not-stacked", `elements/${drawnRoom.get(a.id) ?? a.id}`, `the stair rooms on two storeys are ${mmOf(nearest.d)} apart (their footprints do not contain each other): they are rooms, and not one stair`);
      } else loss(L, "stair.no-partner", `elements/${drawnRoom.get(a.id) ?? a.id}`, "a stair room with no stair room on the storey above");
    }
    for (const b of highs) if (!taken.has(b.id) && lows.length === 0) loss(L, "stair.no-partner", `elements/${drawnRoom.get(b.id) ?? b.id}`, "a stair room with no stair room on the storey below");
  }
  doc.stairs = stairs;

  // Roofs: each space of a storey is covered by the roof whose outline holds most of it.
  const roofs: Record<string, unknown> = {};
  for (const s of spec.storeys) {
    const mine = spec.roofs.filter((r) => r.storey === s.id);
    if (mine.length === 0) continue;
    const spaces = Object.values(doc.spaces!).filter((sp) => (sp as Space).storey === s.id) as Space[];
    const { claimed, uncovered } = claimRoofs(mine, (id) => faceOfSpace.get(id), spaces.map((sp) => sp.id));
    if (uncovered > 0) loss(L, "roof.space-uncovered", `storeys/${s.id}`, `${uncovered} spaces have no roof over most of them in the old house`);
    for (const r of mine) {
      const names = claimed.get(r.id);
      if (!names || names.length === 0) {
        loss(L, "roof.nothing-to-cover", `elements/${r.old}`, "no space of its storey lies mostly under this roof");
        continue;
      }
      roofs[r.id] = { id: r.id, storey: s.id, form: r.form, pitch: r.pitch, overhang: 4500, spaces: names.sort() };
      loss(L, "roof.outline-rederived", `elements/${r.old}`, "its outline is the union of the spaces it covers, with an overhang of 450 mm (the old roof was its own polygon and had no overhang)");
    }
  }
  doc.roofs = roofs;

  // Structure: posts reach the storey top nearest to their height; beams name what they rest on.
  structureOf(spec, doc as unknown as Doc, L);

  // Services.
  for (const f of spec.fixtures) doc.fixtures![f.id] = { id: f.id, storey: f.storey, kind: f.kind, at: f.at, rotation: f.rotation, ...(f.elevation !== undefined ? { elevation: f.elevation } : {}), ...(f.traits ? { traits: f.traits } : {}) };
  for (const k of spec.stacks) doc.stacks![k.id] = { id: k.id, at: k.at, from: k.from, to: k.to, diameter: k.diameter };
  const runIds = new Set(spec.runs.map((r) => r.id));
  const runStoreyOf = new Map(spec.runs.map((r) => [r.id, r.storey]));
  for (const r of spec.runs) {
    const placed = placeRun(doc as unknown as Doc, r, runIds, (code, detail) => loss(L, code, `elements/${r.old}`, detail), (id) => runStoreyOf.get(id));
    if (placed) doc.runs![r.id] = placed;
    else loss(L, "run.not-modelled", `elements/${r.old}`, "its storey did not come across");
  }

  // Furniture and finishes (v1.5).
  const furn = doc.furnishings as Record<string, unknown>;
  for (const f of spec.furnishings) furn[f.id] = { id: f.id, storey: f.storey, kind: f.kind, at: f.at, rotation: f.rotation, width: f.width, depth: f.depth, height: f.height, elevation: f.elevation, ...(f.openStorage !== undefined ? { openStorage: f.openStorage } : {}) };
  const finishCount = finishesOf(spec, doc as unknown as Doc, spaceOfRoom, openingIds, L);
  const finishSlots = finishCount.slots;
  const finishPlaced = finishCount.placed;
  addServices(spec, doc as unknown as Doc, spaceOfRoom, L);

  const came: ImportReport["came"] = {};
  return { doc: doc as unknown as Doc, losses: L, came, spaceOfRoom, openingIds, finishSlots, finishPlaced };
}

/**
 * Put the old house's finishes on the things they cover, in the document being assembled. Returns how many surfaces carry one. A finish whose host did not come across, or is a kind the model
 * does not hold, is a loss under a code of its own.
 */
/**
 * Put the old house's services in the document being assembled: fittings, circuits, lines, zones, and the house record. Each reference is made to the new id of what it names, and one that names
 * something that did not come across is left off, with a loss; the wall a thing hangs on and the room it serves are found by the model, and where the old house said otherwise it is a loss.
 */
function addServices(spec: Spec, doc: Doc, spaceOfRoom: Map<string, string>, L: Loss[], piecesOf: (old: string) => string[] = (old) => (spec.walls ?? []).filter((w) => w.old === old && !w.soft).map((w) => w.id)): void {
  const sv = spec.services;
  spec.serviceIds = new Map();
  const out = doc as unknown as Record<string, Record<string, unknown>>;
  const fit = sv.fittings.filter((f) => doc.storeys[f.fitting.storey]);
  const fitNew = new Map(fit.map((f) => [f.old, f.fitting.id]));
  const panels = new Set(fit.filter((f) => f.fitting.system === "electrical" && f.fitting.kind === "panel").map((f) => f.old));
  const circuits = new Map<string, string>();
  for (const c of sv.circuits) {
    if (!panels.has(c.panel)) {
      loss(L, "circuit.no-panel", `elements/${c.old}`, "its panel did not come across (or is not a panel)");
      continue;
    }
    circuits.set(c.old, c.id);
    out["circuits"]![c.id] = { id: c.id, panel: fitNew.get(c.panel), amps: c.amps, poles: c.poles, gauge: c.gauge, protection: c.protection, label: c.label, slot: c.slot };
    spec.serviceIds.set(c.old, c.id);
  }
  const zones = new Map<string, string>();
  for (const z of sv.zones) {
    const rooms = [...new Set(z.rooms.map((r) => spaceOfRoom.get(r)).filter((x): x is string => !!x))].sort();
    if (rooms.length < z.rooms.length) loss(L, "zone.room-lost", `elements/${z.old}`, `${z.rooms.length - rooms.length} of its ${z.rooms.length} rooms did not come across`);
    if (rooms.length === 0) {
      loss(L, "zone.no-rooms", `elements/${z.old}`, "none of its rooms came across");
      continue;
    }
    const equipment = z.equipment ? fitNew.get(z.equipment) : undefined;
    if (z.equipment && !equipment) loss(L, "service.ref-lost", `elements/${z.old}`, "its equipment did not come across");
    zones.set(z.old, z.id);
    out["zones"]![z.id] = { id: z.id, name: z.name, spaces: rooms, ...(equipment ? { equipment } : {}) };
    spec.serviceIds.set(z.old, z.id);
  }
  const faces = new Map<string, ReturnType<typeof facesOf>>();
  for (const f of fit) {
    const x = f.fitting;
    const circuit = f.circuit ? circuits.get(f.circuit) : undefined;
    const zone = f.zone ? zones.get(f.zone) : undefined;
    // the wall the old house named, as the piece of it nearest the place (a hint, see `Fitting.host`)
    let host: string | undefined;
    if (f.said.wallId) {
      let least = Infinity;
      for (const id of piecesOf(f.said.wallId)) {
        const w = doc.walls[id];
        if (!w) continue;
        const a = doc.nodes[w.a]?.at;
        const b = doc.nodes[w.b]?.at;
        if (!a || !b) continue;
        const d = projectOnSegment(x.at, a, b).distance;
        if (d < least) {
          least = d;
          host = id;
        }
      }
    }
    const controls = (f.controls ?? []).map((c) => fitNew.get(c)).filter((c): c is string => !!c && c !== x.id);
    if ((f.circuit && !circuit) || (f.zone && !zone) || controls.length < (f.controls ?? []).length) loss(L, "service.ref-lost", `elements/${f.old}`, "something it was wired to, or controls, did not come across");
    const fin = (n: number, most: number): number => Math.max(0, Math.min(most, Math.round(n)));
    out["fittings"]![x.id] = {
      id: x.id,
      storey: x.storey,
      system: x.system,
      kind: x.kind,
      at: x.at,
      rotation: x.rotation,
      elevation: Math.max(-2_000_000, Math.min(2_000_000, Math.round(x.elevation))),
      width: fin(x.width, 200_000),
      depth: fin(x.depth, 200_000),
      numbers: x.numbers,
      ...(x.label ? { label: x.label } : {}),
      ...(circuit ? { circuit } : {}),
      ...(controls.length ? { controls } : {}),
      ...(zone ? { zone } : {}),
      ...(host ? { host } : {}),
    };
    spec.serviceIds.set(f.old, x.id);
  }
  for (const f of fit) {
    const x = doc.fittings[f.fitting.id];
    if (!x) continue;
    if (!faces.has(x.storey)) faces.set(x.storey, facesOf(doc, x.storey as never));
    const w = whereIs(doc, x, faces.get(x.storey)!);
    if (f.said.wallId && !w.wall) loss(L, "fitting.wall-lost", `elements/${f.old}`, "it hung on a wall in the old house; no wall of the new one is at its place, so it stands free");
    // (a thing the old house hung on no wall stands where it stood and is not handed a wall: not a loss)
    const expected = f.said.roomId ? spaceOfRoom.get(f.said.roomId) : undefined;
    if (f.said.roomId && w.room !== expected) loss(L, "fitting.room-differs", `elements/${f.old}`, "the room that is in front of it is not the room the old house named for it");
    // (a device the old house named no room for is found one by the engine from its place: not a loss, and not handed back)
  }
  const lineNew = new Map(sv.lines.filter((l) => doc.storeys[l.line.storey]).map((l) => [l.old, l.line.id]));
  for (const l of sv.lines) {
    if (!doc.storeys[l.line.storey]) continue;
    const end = (old: string | undefined): { fitting: string } | { line: string } | undefined => {
      if (!old) return undefined;
      const f = fitNew.get(old);
      if (f) return { fitting: f };
      const ln = lineNew.get(old);
      return ln ? { line: ln } : undefined;
    };
    const from = end(l.from);
    const to = end(l.to);
    const circuit = l.circuit ? circuits.get(l.circuit) : undefined;
    if ((l.from && !from) || (l.to && !to) || (l.circuit && !circuit)) loss(L, "service.ref-lost", `elements/${l.old}`, "an end of it, or the circuit it is on, did not come across");
    const x = l.line;
    out["lines"]![x.id] = { id: x.id, storey: x.storey, system: x.system, kind: x.kind, path: x.path, elevation: Math.max(-2_000_000, Math.min(2_000_000, Math.round(x.elevation))), width: Math.max(1, Math.min(200_000, Math.round(x.width))), height: Math.max(0, Math.min(200_000, Math.round(x.height))), material: x.material.slice(0, 30) || "unknown", numbers: x.numbers, ...(from ? { from } : {}), ...(to ? { to } : {}), ...(circuit ? { circuit } : {}) };
    spec.serviceIds.set(l.old, x.id);
  }
  if (spec.house) {
    const h = JSON.parse(JSON.stringify(spec.house)) as NonNullable<Spec["house"]> & { site?: { setbacks?: Record<string, number> }; envelope?: Record<string, { layers: { thickness: number }[] } | string | undefined> };
    let clamped = 0;
    for (const k of Object.keys(h.site?.setbacks ?? {})) if (h.site!.setbacks![k]! < 0) { h.site!.setbacks![k] = 0; clamped++; }
    for (const part of ["wall", "roof", "floor"]) { const a = h.envelope?.[part]; if (a && typeof a === "object") for (const ly of a.layers) if (!(ly.thickness >= 0)) { ly.thickness = 0; clamped++; } }
    if (clamped) loss(L, "house.clamped", "house", `${clamped} negative lengths in the site or the envelope were made zero`);
    out["house"]!["house"] = { id: "house", ...h };
  }
}

/**
 * The services the old house `after` has, as the importer would put them in the document `made` (spaces, walls and all): the collections as they should be, and old id to new id. An element
 * that already has a new id in `ids.services` keeps it; a new one is given an id not taken. The shadow compares this with what `made` has and says the difference in operations.
 */
export function wantedServices(after: HouseModel, made: Doc, ids: { rooms: Map<string, string>; services: Map<string, string>; walls?: Map<string, string[]> }, storeyOf: Map<string, string>): { doc: Doc; serviceIds: Map<string, string> } {
  const els = Object.values(after.elements) as HouseElement[];
  const taken = new Set<string>([...Object.keys(made.fittings), ...Object.keys(made.lines), ...Object.keys(made.circuits), ...Object.keys(made.zones), ...ids.services.values()]);
  const make = (raw: string, prefix: string): string => {
    const known = ids.services.get(raw);
    if (known) return known;
    let id = raw.toLowerCase().replace(/[^a-z0-9._-]/g, "_");
    if (!/^[a-z]/.test(id)) id = `${prefix}${id}`;
    id = id.slice(0, 58);
    let out = id;
    for (let k = 2; taken.has(out); k++) out = `${id.slice(0, 54)}_${k}`;
    taken.add(out);
    return out;
  };
  const services = parseServices(els, {
    storeyOf: (lv) => storeyOf.get(lv),
    make,
    wallNormal: (wallId, side) => {
      const w = after.elements[wallId];
      if (!w || !isWall(w)) return undefined;
      return (Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI + (side === 1 ? 90 : -90);
    },
    wallPoint: (wallId, offsetMm) => {
      const w = after.elements[wallId];
      return w && isWall(w) ? pointAlongSegment(w.a, w.b, offsetMm) : undefined;
    },
  });
  // A line that goes nowhere (every point in one place) is not a line the model holds: the importer leaves it out (`line.path`), so the house the translator wants has none either, or it would be
  // asked for at every step and refused at every step.
  services.lines = services.lines.filter((l) => pathMoves(l.line.path));
  const settings = parseSettings(after.settings);
  settings.house ??= {} as NonNullable<typeof settings.house>;
  const scratch = { ...made, fittings: {}, lines: {}, circuits: {}, zones: {}, house: {} } as Doc;
  const spec = { services, house: settings.house, serviceIds: new Map<string, string>() } as unknown as Spec;
  addServices(spec, scratch, ids.rooms, [], (old) => ids.walls?.get(old) ?? []);
  return { doc: scratch, serviceIds: spec.serviceIds };
}

/**
 * What the old house called its things (v1.10), as the model keeps it: `name` of a wall, an opening, a fixture, a stack, a pipe, a post, a beam, a roof, a piece of furniture, a duct or a cable,
 * set on what each became. A thing the importer left out has no name here. (A room, a fitting, a zone and a circuit carry theirs in the entity.)
 */
function namesOfOld(els: readonly HouseElement[], spec: Spec, assembled: { openingIds: Map<string, string> }, fixtureIds: Map<string, string>, doc: Doc): Doc["names"] {
  const oldName = new Map<string, string>();
  for (const e of els) {
    const n = (e as { name?: unknown }).name;
    if (typeof n === "string" && n.trim()) oldName.set(e.id, n.trim().slice(0, 80));
  }
  const out: Doc["names"] = {};
  const put = (of: Named, id: string | undefined, old: string): void => {
    const name = oldName.get(old);
    if (!name || !id || !(doc[of] as Record<string, unknown>)[id]) return;
    out[nameKey(of, id)] = { id: nameKey(of, id), of, target: id, name } as never;
  };
  for (const w of spec.walls) if (!w.soft) put("walls", w.id, w.old);
  for (const [old, id] of assembled.openingIds) put("openings", id, old);
  for (const [old, id] of fixtureIds) put("fixtures", id, old);
  for (const k of spec.stacks) {
    const first = k.members.find((m) => oldName.has(m));
    if (first) put("stacks", k.id, first);
  }
  for (const r of spec.runs) put("runs", r.id, r.old);
  for (const p of spec.posts) put("posts", p.id, p.old);
  for (const b of spec.beams) put("beams", b.id, b.old);
  for (const f of spec.furnishings) put("furnishings", f.id, f.old);
  for (const [old, id] of spec.roofOld) put("roofs", id, old);
  for (const [old, id] of spec.serviceIds) put("lines", id, old);
  return out;
}

function finishesOf(spec: Spec, doc: Doc, spaceOfRoom: Map<string, string>, openingIds: Map<string, string>, L: Loss[]): { slots: number; placed: number } {
  const bag = new Map<string, Record<string, Finish>>();
  let placed = 0;
  let landed = false;
  const put = (c: string, id: string, surface: string, finish: Finish): void => {
    landed = true;
    const key = `${c}/${id}`;
    bag.set(key, { ...(bag.get(key) ?? {}), [surface]: finish });
  };
  for (const f of spec.finishes) {
    const at = `elements/${f.old}`;
    const wallish = (HEIGHT_SURFACES as readonly string[]).includes(f.surface);
    const asRoom = spaceOfRoom.get(f.host);
    const pieces = spec.walls.filter((w) => w.old === f.host && !w.soft && doc.walls[w.id]);
    const opening = openingIds.get(f.host);
    const roof = spec.roofOld.get(f.host);
    const fixture = spec.fixtureOld.get(f.host);
    const piece = spec.furnishings.find((x) => x.old === f.host);
    let finish = f.finish;
    landed = false;
    if (finish.upTo !== undefined && !wallish) {
      const { upTo: _drop, ...rest } = finish;
      void _drop;
      finish = rest;
      loss(L, "finish.height-dropped", at, "a height on a surface that is not a wall's: the model keeps a height only for wall faces");
    }
    if (asRoom !== undefined && (FINISH_SURFACES.space as readonly string[]).includes(f.surface)) {
      put("spaces", asRoom, f.surface, finish);
    } else if (pieces.length > 0 && (f.surface === "left" || f.surface === "right")) {
      const raw = spec.rawWalls.get(f.host);
      for (const w of pieces) {
        const a = doc.nodes[w.a]!.at;
        const b = doc.nodes[w.b]!.at;
        // A piece drawn the other way round has its left and right the other way round.
        const flipped = !!raw && (b.x - a.x) * (raw.b.x - raw.a.x) + (b.y - a.y) * (raw.b.y - raw.a.y) < 0;
        put("walls", w.id, flipped ? (f.surface === "left" ? "right" : "left") : f.surface, finish);
        }
    } else if (opening !== undefined && doc.openings[opening] && (f.surface === "leaf" || f.surface === "frame")) {
      put("openings", opening, f.surface, finish);
    } else if (roof !== undefined && doc.roofs[roof] && f.surface === "covering") {
      put("roofs", roof, f.surface, finish);
    } else if (fixture !== undefined && doc.fixtures[fixture] && specOf(doc.fixtures[fixture]!.kind) && (f.surface === "body" || f.surface === "accent")) {
      put("fixtures", fixture, f.surface, finish);
    } else if (piece && doc.furnishings[piece.id] && (f.surface === "body" || f.surface === "accent")) {
      put("furnishings", piece.id, f.surface, finish);
    } else {
      loss(L, "finish.host-not-carried", at, "what this finish covers did not come across, or is something the model does not hold yet (a device, a duct), or the surface is not one that thing has");
    }
    // (an old finish counts once, however many pieces of a wall it was put on)
    if (landed) placed++;
  }
  for (const [key, finishes] of bag) {
    const cut = key.indexOf("/");
    const entity = (doc as unknown as Record<string, Record<string, Record<string, unknown>>>)[key.slice(0, cut)]![key.slice(cut + 1)]!;
    entity.finishes = finishes;
  }
  // (two old rooms that came to one space finish it once)
  // (a wall's finishes are its run's: the pieces of one run are finished alike, and the derived shape has one finish element per surface of the run)
  const runs = wallRuns(doc);
  let slots = 0;
  for (const [key, f] of bag) {
    if (key.startsWith("walls/")) {
      const run = runs.of.get(key.slice(6) as never);
      if (!run || run.id !== key.slice(6)) continue;
    }
    slots += Object.keys(f).length;
  }
  return { slots, placed };
}

/** Which roof covers which space of a storey: the old roof that shares most with the space's face, if it covers most of it. Spaces no roof covers are counted. */
export function claimRoofs(roofs: readonly { id: string; ring: P[] }[], faceOf: (space: string) => Face | undefined, spaces: readonly string[]): { claimed: Map<string, string[]>; uncovered: number } {
  const claimed = new Map<string, string[]>();
  let uncovered = 0;
  for (const sp of spaces) {
    const f = faceOf(sp);
    if (!f) continue;
    let best: { r: { id: string; ring: P[] }; shared: number } | null = null;
    for (const r of roofs) {
      const shared = shareOf(r.ring, f);
      if (shared > 0 && (!best || shared > best.shared)) best = { r, shared };
    }
    if (best && cmp(q(best.shared * 2), q(f.area2)) >= 0) claimed.set(best.r.id, [...(claimed.get(best.r.id) ?? []), sp]);
    else uncovered++;
  }
  return { claimed, uncovered };
}

function uniqueId(used: Set<string>, base: string): string {
  let id = base;
  for (let k = 2; used.has(id); k++) id = `${base.slice(0, 54)}_${k}`;
  used.add(id);
  return id;
}

const rings = (f: Face): P[][] => [f.outline, ...f.holes.map((h) => h.outline)];
/** Twice the area (in the grid's square units, as a whole number) shared by a polygon and a face; 0 when they do not meet. */
function shareOf(ring: P[], f: Face): number {
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const fx = f.outline.map((p) => p.x);
  const fy = f.outline.map((p) => p.y);
  if (Math.max(...xs) <= Math.min(...fx) || Math.max(...fx) <= Math.min(...xs) || Math.max(...ys) <= Math.min(...fy) || Math.max(...fy) <= Math.min(...ys)) return 0;
  const a = overlapArea([ring], rings(f));
  return Number((a.n * BigInt(2)) / a.d);
}
const withinEach = (a: Face, b: Face): boolean => a.outline.every((v) => insideOrOn(b, v)) && b.outline.every((v) => insideOrOn(a, v));
function insideOrOn(f: Face, p: P): boolean {
  return inFace(f, p) || f.outline.some((q1, i) => {
    const q2 = f.outline[(i + 1) % f.outline.length]!;
    return projectOnSegment(p, q1, q2).distance < 1;
  });
}
const centroid = (f: Face): P => ({ x: f.outline.reduce((s, p) => s + p.x, 0) / f.outline.length, y: f.outline.reduce((s, p) => s + p.y, 0) / f.outline.length });
const centroidDistance = (a: Face, b: Face): number => dist(centroid(a), centroid(b));

// ---- Taking out what the checks refuse ---------------------------------------------------------------------------------

/** Remove, from the spec, what a reason is about; false when the reason is about something that cannot be removed. */
function repair(spec: Spec, r: Reason, doc: Doc): boolean {
  const L = spec.losses;
  const [coll, id = ""] = (r.at ?? "").split("/");
  const dropWall = (wid: string, code: Extract<ImportLossCode, `wall.${string}`>, kept?: SWall): boolean => {
    const w = spec.walls.find((x) => x.id === wid);
    if (!w) return false;
    spec.walls = spec.walls.filter((x) => x.id !== wid);
    // Where a line the importer drew gave way to a wall that was drawn, the wall that stays is named.
    const keeps = kept ? `; the drawn wall ${kept.old} is kept` : "";
    loss(L, w.soft ? "wall.synthetic-discarded" : code, `elements/${w.old}`, `${r.code}${r.params.other ? ` with ${String(r.params.other)}` : ""}: this wall (or this piece of it) was left out${keeps}`);
    return true;
  };
  switch (r.code) {
    case "wall.crosses":
    case "wall.overlaps":
    case "wall.duplicate": {
      // Two walls that cannot both stay: if one is a dividing line the importer drew itself and the other a wall the person drew, the line goes, never the wall.
      const mine = spec.walls.find((x) => x.id === id);
      const other = spec.walls.find((x) => x.id === String(r.params.other ?? ""));
      const lineGivesWay = !!mine && !mine.soft && !!other?.soft;
      const lineNamed = !!mine?.soft && !!other && !other.soft;
      return coll === "walls" && (lineGivesWay ? dropWall(other!.id, r.code, mine) : lineNamed ? dropWall(id, r.code, other) : dropWall(id, r.code));
    }
    case "wall.too-short":
    case "wall.degenerate":
      return coll === "walls" && dropWall(id, r.code);
    case "wall.node-on-wall": {
      // A corner lies on a wall it does not end: split the wall there.
      const w = spec.walls.find((x) => x.id === id);
      const n = String(r.params.node);
      if (!w) return false;
      const piece: SWall = { ...w, id: spec.ids.make(`${w.old}.s${spec.walls.length}`, "w"), a: n };
      w.b = n;
      spec.walls.push(piece);
      loss(L, "snap.t-junction", `elements/${w.old}`, "a corner lay on this wall and the wall was split there");
      return true;
    }
    case "node.coincident":
    case "wall.near-miss": {
      // Two corners too close, or a corner too close to a wall: join the corners; a corner near a wall is put on the wall.
      if (coll !== "nodes") return false;
      const other = r.params.other ? String(r.params.other) : "";
      if (other) {
        const keep = id < other ? id : other;
        const gone = id < other ? other : id;
        for (const w of spec.walls) { if (w.a === gone) w.a = keep; if (w.b === gone) w.b = keep; }
        spec.walls = spec.walls.filter((w) => w.a !== w.b);
        loss(L, "snap.corner", `storeys/${spec.nodes.find((n) => n.id === keep)?.storey ?? "?"}`, `two corners ${mmOf(Number(r.params.distance ?? 0))} apart were joined`);
        return true;
      }
      const wid = String(r.params.wall ?? "");
      const w = spec.walls.find((x) => x.id === wid);
      const n = spec.nodes.find((x) => x.id === id);
      if (!w || !n) return false;
      const a = spec.nodes.find((x) => x.id === w.a)!.at;
      const b = spec.nodes.find((x) => x.id === w.b)!.at;
      const { along } = projectOnSegment(n.at, a, b);
      const t = along / dist(a, b);
      n.at = { x: roundHalfAway(a.x + (b.x - a.x) * t), y: roundHalfAway(a.y + (b.y - a.y) * t) };
      const piece: SWall = { ...w, id: spec.ids.make(`${w.old}.s${spec.walls.length}`, "w"), a: n.id };
      w.b = n.id;
      spec.walls.push(piece);
      loss(L, "snap.t-junction", `elements/${w.old}`, `a corner ${mmOf(Number(r.params.distance ?? 0))} from this wall was put on it`);
      return true;
    }
    case "wall.height":
    case "role.height": {
      const w = spec.walls.find((x) => x.id === id);
      if (!w) return false;
      delete w.height;
      loss(L, "wall.height-dropped", `elements/${w.old}`, "its own height is not one the model accepts; it takes its storey's");
      return true;
    }
    case "space.sliver":
    case "space.clear-outline": {
      // A face too small to be a room, or one the walls round it leave no room inside: take out the shortest wall that bounds it.
      const key = String(r.at ?? "").slice("faces/".length).split(">");
      const walls = spec.walls.filter((w) => key.includes(w.a) && key.includes(w.b));
      const length = (w: SWall) => dist(spec.nodes.find((n) => n.id === w.a)!.at, spec.nodes.find((n) => n.id === w.b)!.at);
      const shortest = walls.sort((x, y) => length(x) - length(y))[0];
      // A face the walls leave no room in is not a sliver: it is filed under its own reason.
      return shortest ? dropWall(shortest.id, r.code === "space.clear-outline" ? "wall.clear-outline" : "wall.sliver") : false;
    }
    case "opening.outside-wall":
    case "opening.too-narrow":
    case "opening.overlap":
    case "opening.host-role":
    case "opening.height":
    case "opening.straddles-split": {
      const o = spec.openings.find((x) => x.id === id);
      if (!o) return false;
      spec.openings = spec.openings.filter((x) => x.id !== id);
      loss(L, "opening.dropped", `elements/${o.old}`, r.code);
      return true;
    }
    case "fixture.outside-space": {
      const f = spec.fixtures.find((x) => x.id === id);
      if (!f) return false;
      spec.fixtures = spec.fixtures.filter((x) => x.id !== id);
      loss(L, "fixture.outside-space", `elements/${f.old}`, "stands outside every room");
      return true;
    }
    case "furnishing.size":
    case "furnishing.outside-space": {
      const f = spec.furnishings.find((x) => x.id === id);
      if (!f) return false;
      spec.furnishings = spec.furnishings.filter((x) => x.id !== id);
      loss(L, r.code, `elements/${f.old}`, r.code === "furnishing.outside-space" ? "stands outside every room" : r.code);
      return true;
    }
    case "fitting.size":
    case "fitting.self-control": {
      const f = spec.services.fittings.find((x) => x.fitting.id === id);
      if (!f) return false;
      spec.services.fittings = spec.services.fittings.filter((x) => x.fitting.id !== id);
      loss(L, r.code, `elements/${f.old}`, r.code);
      return true;
    }
    case "line.size":
    case "line.path": {
      const l = spec.services.lines.find((x) => x.line.id === id);
      if (!l) return false;
      spec.services.lines = spec.services.lines.filter((x) => x.line.id !== id);
      loss(L, r.code, `elements/${l.old}`, r.code);
      return true;
    }
    case "circuit.panel": {
      const c = spec.services.circuits.find((x) => x.id === id);
      if (!c) return false;
      spec.services.circuits = spec.services.circuits.filter((x) => x.id !== id);
      loss(L, r.code, `elements/${c.old}`, "its panel is not an electrical panel");
      return true;
    }
    case "house.setback":
    case "house.layer": {
      if (!spec.house) return false;
      spec.house = null;
      loss(L, r.code, "house", "the site or the envelope has a value the model refuses; the house record is left out");
      return true;
    }
    case "post.size":
    case "post.order":
    case "post.reach":
    case "post.outside-storey": {
      const p = spec.posts.find((x) => x.id === id);
      if (!p) return false;
      spec.posts = spec.posts.filter((x) => x.id !== id);
      loss(L, r.code, `elements/${p.old}`, r.code === "post.outside-storey" ? "stands outside every room and wall of its storey" : r.code);
      return true;
    }
    case "beam.size":
    case "beam.too-short":
    case "beam.end-unsupported":
    case "beam.support-off":
    case "beam.support-role":
    case "beam.cycle":
    case "ref.wrong-storey": {
      const b = spec.beams.find((x) => x.id === id);
      if (coll !== "beams" || !b) return false;
      spec.beams = spec.beams.filter((x) => x.id !== id);
      loss(L, r.code === "ref.wrong-storey" ? "beam.support-off" : r.code, `elements/${b.old}`, r.code);
      return true;
    }
    case "run.port-type":
    case "run.same-owner":
    case "run.end-kind":
    case "run.cycle":
    case "run.no-storey":
    case "run.outside-stack": {
      const run = spec.runs.find((x) => x.id === id);
      spec.runs = spec.runs.filter((x) => x.id !== id);
      loss(L, "run.not-modelled", `elements/${run?.old ?? id}`, r.code);
      return true;
    }
    default:
      void doc;
      return false;
  }
}


/** The reach of the old engine: a beam end counted as resting on a wall, post or beam this near (millimetres, in tenths). */
const OLD_END_REACH = 4000;
/** A post within this of a beam's line stood under it, in the old engine's gaps (200 mm). */
const OLD_LINE_REACH = 2000;

export interface PostSpec { id: string; old: string; storey: string; at: P; size: number; material: "timber" | "steel"; height: number }
export interface BeamSpec { id: string; old: string; storey: string; a: P; b: P; width: number; depth: number; material: "timber" | "steel" | "lvl" }

/** The datum a post reaches: the top of the storey nearest to its height above its floor. Says so where the nearest is more than a millimetre from the height. */
export function postHead(doc: Doc, p: PostSpec, L: Loss[]): string | null {
  const own = doc.storeys[p.storey];
  if (!own) return null;
  const elev = (d: string): number => doc.datums[d]!.elevation;
  const base = elev(own.floor);
  const want = base + p.height;
  const tops = Object.values(doc.storeys).filter((t) => elev(t.top) > base && elev(t.floor) >= base).sort((x, y) => Math.abs(elev(x.top) - want) - Math.abs(elev(y.top) - want) || elev(x.top) - elev(y.top) || (x.id < y.id ? -1 : 1));
  const to = tops[0] ?? own;
  const off = Math.abs(elev(to.top) - want);
  if (off > 10) loss(L, "post.height-snapped", `elements/${p.old}`, `${mmOf(p.height)} high; it reaches ${mmOf(elev(to.top) - base)}, the top of the storey nearest to its height (${mmOf(off)} away)`);
  return to.top;
}

/**
 * Put beams on what the old house rested them on, in rounds (a beam that rests on another comes after it), into `doc.beams`. A load bearing wall is one `isBearing` says is. The ones that are
 * placed are in `doc.beams` after; the ones that are not are listed in `L` with the reason, and returned.
 */
export function placeBeams(doc: Doc, beamSpecs: readonly BeamSpec[], isBearing: (wall: Doc["walls"][string]) => boolean, L: Loss[]): BeamSpec[] {
  const beams = doc.beams as Record<string, Doc["beams"][string]>;
  const bearingWalls = Object.values(doc.walls).filter((w) => w.role.kind === "wall" && isBearing(w));
  let pending = [...beamSpecs];
  for (let progress = true; progress && pending.length > 0; ) {
    progress = false;
    for (const b of [...pending]) {
      const placed = restBeam(doc, b, bearingWalls.filter((w) => w.storey === b.storey), Object.values(doc.posts), Object.values(beams));
      if (!placed) continue;
      beams[b.id] = placed.beam;
      for (const m of placed.moved) loss(L, "beam.end-moved", `elements/${b.old}`, m);
      pending = pending.filter((x) => x !== b);
      progress = true;
    }
  }
  for (const b of pending) loss(L, "beam.end-unsupported", `elements/${b.old}`, "an end of this beam bears on no post, no beam and no load-bearing wall within the reach the old house allowed (400 mm), so the beam has nothing to rest on in the model");
  return pending;
}

function structureOf(spec: Spec, doc: Doc, L: Loss[]): void {
  const posts = doc.posts as Record<string, Doc["posts"][string]>;
  for (const p of spec.posts) {
    const to = postHead(doc, p, L);
    if (to) posts[p.id] = { id: p.id, storey: p.storey, at: p.at, size: p.size, material: p.material, to } as Doc["posts"][string];
  }
  placeBeams(doc, spec.beams, (w) => {
    const sw = spec.walls.find((x) => x.id === w.id);
    return !!sw && !sw.soft && spec.bearingOld.has(sw.old);
  }, L);
}

/** The supports of a beam and its ends, as the old rule found them; null when an end has none. */
function restBeam(doc: Doc, b: BeamSpec, walls: Doc["walls"][string][], posts: Doc["posts"][string][], beams: Doc["beams"][string][]): { beam: Doc["beams"][string]; moved: string[] } | null {
  const candidates: { s: Support; reach: number }[] = [
    ...walls.map((w) => ({ s: { wall: w.id } as Support, reach: OLD_END_REACH })),
    ...posts.filter((p) => p.storey === b.storey || (doc.storeys[p.storey] && spansStorey(doc, p, b.storey))).map((p) => ({ s: { post: p.id } as Support, reach: OLD_END_REACH - p.size / 2 })),
    ...beams.filter((q) => q.storey === b.storey).map((q) => ({ s: { beam: q.id } as Support, reach: OLD_END_REACH })),
  ];
  const moved: string[] = [];
  const ends: P[] = [b.a, b.b];
  const supports: Support[] = [];
  for (let i = 0; i < 2; i++) {
    let best: { s: Support; d: number; to: P } | null = null;
    for (const c of candidates) {
      const t = thickOf(doc, c.s);
      if (!t) continue;
      const near = projectOnSegment(ends[i]!, t.a, t.b);
      const d = near.distance;
      if (d > t.half + c.reach) continue;
      if (!best || d - t.half < best.d || (d - t.half === best.d && JSON.stringify(c.s) < JSON.stringify(best.s))) {
        const c0 = near.along / (dist(t.a, t.b) || 1);
        best = { s: c.s, d: d - t.half, to: { x: roundHalfAway(t.a.x + (t.b.x - t.a.x) * c0), y: roundHalfAway(t.a.y + (t.b.y - t.a.y) * c0) } };
      }
    }
    if (!best) return null;
    supports.push(best.s);
    // An end that stood within the old reach but not within the model's is put on the support's centreline.
    if (best.d > VALIDITY.bearingSlack) {
      moved.push(`the ${i === 0 ? "first" : "second"} end stood ${mmOf(best.d)} from what it rests on; it was moved onto it`);
      ends[i] = best.to;
    }
  }
  const beam = { a: ends[0]!, b: ends[1]! };
  // Along its length: the posts under it, and the load bearing walls it crosses.
  for (const p of posts) {
    if (!(p.storey === b.storey || spansStorey(doc, p, b.storey))) continue;
    if (projectOnSegment(p.at, beam.a, beam.b).distance <= OLD_LINE_REACH) supports.push({ post: p.id } as Support);
  }
  for (const w of walls) if (bearing(doc, { a: beam.a as never, b: beam.b as never, width: b.width as never }, { wall: w.id } as Support)?.line) supports.push({ wall: w.id } as Support);
  const unique = new Map(supports.map((s) => [supportKey(s), s]));
  const list = [...unique.values()].sort((x, y) => (supportKey(x) < supportKey(y) ? -1 : 1)).slice(0, 16);
  const out = { id: b.id, storey: b.storey, a: beam.a, b: beam.b, width: b.width, depth: b.depth, material: b.material, supports: list } as Doc["beams"][string];
  // The two end supports must be among those kept, and under their ends.
  const ok = (end: "a" | "b") => list.some((s) => bearing({ ...doc, beams: { ...doc.beams, [b.id]: out } } as Doc, out, s)?.[end]);
  return ok("a") && ok("b") ? { beam: out, moved } : null;
}

function spansStorey(doc: Doc, p: Doc["posts"][string], storey: string): boolean {
  return postStoreys(doc, p).includes(storey as never);
}

// ---- The importer --------------------------------------------------------------------------------------------------------

export interface RunContext {
  storeyOf: (level: string) => string | undefined;
  fixtureOf: (old: string) => string | undefined;
  stackOf: (old: string) => string | undefined;
  runOf: (old: string) => string | undefined;
  id: string;
  say: (code: ImportLossCode, detail: string) => void;
}

/** An old pipe as the model's terms before it is placed (see `placeRun`); null (with the loss said) when it cannot be one: no storey, fewer than two points, a system the model does not know. */
export function runSpecOf(e: PlumbingRunElement, c: RunContext): RRun | null {
  const storey = c.storeyOf(e.levelId);
  if (!storey || e.points.length < 2 || !(RUN_SYSTEMS as readonly string[]).includes(e.runType)) {
    c.say("run.not-modelled", !storey ? "it is on a level the house does not have" : e.points.length < 2 ? "a pipe with fewer than two points" : `a ${e.runType} pipe: the model has no such system`);
    return null;
  }
  const endOf = (id: string | undefined): REnd => {
    if (!id) return { kind: "open" };
    const f = c.fixtureOf(id);
    if (f) return { kind: "fixture", ref: f };
    const k = c.stackOf(id);
    if (k) return { kind: "stack", ref: k };
    const r = c.runOf(id);
    if (r) return { kind: "run", ref: r };
    c.say("run.end-lost", "an end of it named something that is not in the house; it is open");
    return { kind: "open" };
  };
  const pts = e.points.map(pt);
  let length = 0;
  for (let i = 0; i + 1 < pts.length; i++) length += dist(pts[i]!, pts[i + 1]!);
  const slope = e.slopePercent;
  if (slope === undefined && e.runType === "drain") c.say("run.slope-missing", "the old drain had no fall recorded; it comes across with none");
  return {
    id: c.id,
    old: e.id,
    storey,
    system: e.runType,
    from: endOf(e.fromId),
    to: endOf(e.toId),
    pts,
    drop: roundHalfAway(((slope ?? 0) / 100) * length),
    slopePct: slope ?? 0,
    diameter: mm(e.diameterMm),
    material: PIPE_ID(e.material),
    // an old run's height is from its own storey's floor (the engine adds the level's elevation to it, and routes a vent at the level's height less 250), as the model's is
    ...(e.runType !== "drain" ? { elevation: mm(e.elevationMm) } : {}),
    slope: slope !== undefined,
  };
}

/**
 * The header over an old opening as the model holds it (v1.9): the material the model knows, the depth and the bearing in tenths of a millimetre, each within what a header can be. What cannot be
 * read (a material the model has no name for, a number that is not one) is left out and said; a number past the limit is brought to it and said.
 */
export function lintelOf(raw: unknown, say: (code: ImportLossCode, detail: string) => void = () => {}): Lintel | undefined {
  if (raw == null) return undefined;
  const l = (typeof raw === "object" ? raw : {}) as { material?: unknown; depthMm?: unknown; bearingMm?: unknown };
  if (typeof l.material !== "string" || !(LINTEL_MATERIALS as readonly string[]).includes(l.material) || typeof l.depthMm !== "number" || typeof l.bearingMm !== "number" || !Number.isFinite(l.depthMm) || !Number.isFinite(l.bearingMm)) {
    say("opening.lintel-unread", "its header is made of something the model has no name for, or has a size that is not a number; it is left out");
    return undefined;
  }
  const most = VALIDITY.maxLintelDimension;
  const fit = (mmValue: number): number => Math.max(0, Math.min(most, mm(mmValue)));
  const depth = fit(l.depthMm);
  const bearing = fit(l.bearingMm);
  if (depth !== mm(l.depthMm) || bearing !== mm(l.bearingMm)) say("opening.lintel-clamped", `its header's depth or bearing was outside what the model holds (0 to ${most / 10} mm) and was brought to the nearest limit`);
  return { material: l.material as Lintel["material"], depth: depth as never, bearing: bearing as never };
}

/** The points of a route reduced to `max`, the first and the last kept, dropping each time the interior point nearest to the line between its two neighbours. */
export function simplifyRoute(pts: readonly P[], max: number): P[] {
  const out = [...pts];
  const off = (i: number): number => {
    const a = out[i - 1]!;
    const b = out[i + 1]!;
    const p = out[i]!;
    const len = dist(a, b);
    return len === 0 ? dist(a, p) : Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / len;
  };
  while (out.length > Math.max(2, max)) {
    let best = 1;
    let least = Infinity;
    for (let i = 1; i + 1 < out.length; i++) {
      const d = off(i);
      if (d < least) {
        least = d;
        best = i;
      }
    }
    out.splice(best, 1);
  }
  return out;
}

export const RUN_SYSTEMS = ["drain", "vent", "supply-cold", "supply-hot"] as const;
const PORT_TYPE: Record<string, string> = { drain: "drain", vent: "vent", "supply-cold": "water-cold", "supply-hot": "water-hot" };
/** The port a fixture offers a pipe of a system: the catalogue's first of that type; a kind the catalogue lacks is given the conventional name. */
export function portFor(kind: string, system: string): string | undefined {
  const spec = specOf(kind);
  if (!spec) return { drain: "drain", vent: "vent", "supply-cold": "cold", "supply-hot": "hot" }[system];
  return spec.ports.find((p) => p.type === PORT_TYPE[system])?.name;
}

/**
 * An old pipe set in the document: its ends as ends of the model, its path trimmed of the points a port or a stack gives, and the fall as the drop. A pipe whose end cannot be what it was (a fixture
 * that did not come across, a fixture with no port of the water it carries, a stack where only a drain or a vent can go, a pipe that did not come across) has an open end there, with its point kept and a
 * loss said. Null when its storey is not in the document. Shared by the importer and the shadow, so that both place a pipe the same way.
 */
export function placeRun(doc: Doc, r: RRun, runs: ReadonlySet<string>, say: (code: ImportLossCode, detail: string) => void = () => {}, storeyOfRun: (id: string) => string | undefined = (id) => (doc.runs[id] ? runStorey(doc, doc.runs[id]!) : undefined)): Run | null {
  if (!doc.storeys[r.storey]) return null;
  // A pipe keeps the direction the old house gave it: a drain from a stack to the sewer connection runs away from the stack, and the ledger counts what drains into each end.
  const from = r.from;
  const to = r.to;
  let pts = [...r.pts];
  const resolve = (e: REnd): { end: RunEnd; trim: boolean } => {
    if (e.kind === "fixture") {
      const fx = doc.fixtures[e.ref!];
      if (!fx) {
        say("run.end-lost", "its fixture did not come across; the end is open");
        return { end: { open: true }, trim: false };
      }
      const port = portFor(fx.kind, r.system);
      if (!port) {
        say("run.end-lost", `its fixture has no port for a ${r.system} pipe; the end is open`);
        return { end: { open: true }, trim: false };
      }
      return { end: { fixture: fx.id, port }, trim: true };
    }
    if (e.kind === "stack") {
      const k = doc.stacks[e.ref!];
      if (!k || (r.system !== "drain" && r.system !== "vent")) {
        say("run.end-lost", !k ? "its stack did not come across; the end is open" : `a ${r.system} pipe cannot end at a stack; the end is open`);
        return { end: { open: true }, trim: false };
      }
      const other = from.kind === "fixture" ? doc.fixtures[from.ref!] : undefined;
      return { end: { stack: k.id, storey: (other?.storey ?? r.storey) as never }, trim: true };
    }
    if (e.kind === "run") {
      if (!runs.has(e.ref!) || e.ref === r.id) {
        say("run.end-lost", "the pipe it joined did not come across; the end is open");
        return { end: { open: true }, trim: false };
      }
      return { end: { run: e.ref! as never }, trim: false };
    }
    return { end: { open: true }, trim: false };
  };
  const a = resolve(from);
  const b = resolve(to);
  if (a.trim) pts = pts.slice(1);
  if (b.trim) pts = pts.slice(0, -1);
  // A pipe keeps at most 64 points between its ends. A longer route is simplified, never cut: the points that deviate least from the line between their neighbours go first, so the first and the last
  // stay where they were (an open end is the first or the last point), and the loss says how many went.
  if (pts.length > 64) {
    const before = pts.length;
    pts = simplifyRoute(pts, 64);
    say("run.route-simplified", `its route had ${before} points between its ends and the model keeps at most 64: ${before - 64} of the points that bend it least were left out; both ends are where they were`);
  }
  const out: Record<string, unknown> = { id: r.id, system: r.system, from: a.end, to: b.end, path: pts, drop: r.drop, diameter: r.diameter, material: r.material };
  // The fall is the old one's, over the pipe as the model has it: its ends are the ports and the stack, not the old points.
  if (r.slopePct !== 0) {
    const length = runLength({ ...doc, runs: { ...doc.runs, [r.id]: out as unknown as Run } } as Doc, out as unknown as Run);
    // (rounded up: the derived pipe must not fall less than the old one, which a half-tenth of a millimetre could make it)
    out["drop"] = r.slopePct > 0 ? Math.ceil((r.slopePct / 100) * length) : Math.floor((r.slopePct / 100) * length);
  }
  if (r.elevation !== undefined) out["elevation"] = r.elevation;
  // A pipe says its storey when its ends do not give it, or give another. What its ends give is read against the pipes as they are to be (`storeyOfRun`), never against the document before: a main that
  // moved to another storey carries its branches only if they are to say nothing of their own.
  const inherited = ((): string | undefined => {
    for (const e of [a.end, b.end]) {
      if ("fixture" in e) {
        const f = doc.fixtures[e.fixture];
        if (f) return f.storey;
      } else if ("stack" in e) return e.storey;
      else if ("run" in e) {
        const s = storeyOfRun(e.run);
        if (s) return s;
      }
    }
    return undefined;
  })();
  if (inherited !== r.storey) out["storey"] = r.storey;
  return out as unknown as Run;
}

const PIPE_ID = (m: string): string => (/^[A-Za-z0-9._-]{1,30}$/.test(m) ? m : "PVC");

export function importHouse(old: HouseModel, options: ImportOptions = {}): ImportResult {
  const snap = options.snapMm ?? 60;
  const els = Object.values(old.elements) as HouseElement[];
  const report: ImportReport = { ok: false, old: {}, came: {}, losses: {}, repairs: 0 };
  const count = (k: string, n = 1) => (report.old[k] = (report.old[k] ?? 0) + n);
  for (const e of els) count(e.kind);
  count("levels", old.levels.length);

  const ids = new Ids();
  const L: Loss[] = [];
  const spec: Spec = { name: old.name, datums: [], storeys: [], wallTypes: [], nodes: [], walls: [], rawWalls: new Map(), wallAlias: new Map(), openings: [], rooms: [], roofs: [], fixtures: [], stacks: [], runs: [], posts: [], beams: [], furnishings: [], finishes: [], services: { fittings: [], lines: [], circuits: [], zones: [], skipped: [], notes: [] }, house: null, serviceIds: new Map(), fixtureOld: new Map(), roofOld: new Map(), bearingOld: new Set(), losses: L, softLines: [], ids };

  // Levels: datums at the floor and at the top; two storeys that meet share the datum.
  const levels = [...old.levels].sort((a, b) => a.elevationMm - b.elevationMm || a.order - b.order);
  const datumAt = new Map<number, string>();
  const datum = (elev: number, name: string): string => {
    let id = datumAt.get(elev);
    if (!id) {
      id = `d${datumAt.size}`;
      datumAt.set(elev, id);
      spec.datums.push({ id, name, elevation: elev });
    }
    return id;
  };
  const storeyOf = new Map<string, string>();
  levels.forEach((lv, i) => {
    let h = mm(lv.heightMm);
    if (h < VALIDITY.minStoreyHeight) {
      loss(L, "storey.height-raised", `levels/${lv.id}`, `${mmOf(h)} high, raised to the least the model allows (${mmOf(VALIDITY.minStoreyHeight)})`);
      h = VALIDITY.minStoreyHeight;
    }
    const floorElev = mm(lv.elevationMm);
    const id = ids.make(lv.id, "s");
    storeyOf.set(lv.id, id);
    spec.storeys.push({ id, name: lv.name, floor: datum(floorElev, lv.name || `Level ${i}`), top: datum(floorElev + h, `Top of ${lv.name || `level ${i}`}`), index: i });
  });
  const storeyHeights = new Map(spec.storeys.map((s) => [s.id, spec.datums.find((d) => d.id === s.top)!.elevation - spec.datums.find((d) => d.id === s.floor)!.elevation]));

  // Walls.
  const typeOf = (t: number): string => {
    const tenths = Math.max(mm(t), VALIDITY.minWallThickness);
    const id = `wt_${tenths}`;
    if (!spec.wallTypes.some((x) => x.id === id)) spec.wallTypes.push({ id, thickness: tenths });
    return id;
  };
  let structure = 0;
  let heightClamped = 0;
  const wallsByLevel = new Map<string, Parameters<typeof cleanStorey>[3]>();
  for (const e of els.filter(isWall)) {
    const storey = storeyOf.get(e.levelId);
    if (!storey) {
      loss(L, "element.no-storey", `elements/${e.id}`, "stands on a level the house does not have");
      continue;
    }
    if (e.isLoadBearing || e.wallRole !== "internal") structure++;
    let height: number | undefined;
    const sh = storeyHeights.get(storey)!;
    const h = mm(e.heightMm);
    if (Math.abs(h - sh) > 10) {
      if (h > 0 && h <= sh * VALIDITY.maxWallHeightRatio) height = h;
      else {
        heightClamped++;
        loss(L, "wall.height-dropped", `elements/${e.id}`, `${mmOf(h)} high on a storey ${mmOf(sh)} high; it takes its storey's height`);
      }
    }
    const list = wallsByLevel.get(storey) ?? [];
    list.push({ old: e.id, a: e.a, b: e.b, type: typeOf(e.thicknessMm), ...(height !== undefined ? { height } : {}) });
    wallsByLevel.set(storey, list);
  }
  void heightClamped;
  if (structure > 0) loss(L, "wall.structure", "house", `${structure} walls carried a load-bearing flag or an external/partition role; the model stores none of it: whether a wall carries a load is found from what rests on it`);
  // What the old engine counts as bearing, for the beams to rest on.
  try {
    for (const id of analyzeFraming(old).bearingWallIds) spec.bearingOld.add(id);
  } catch {
    for (const e of els.filter(isWall)) if (e.isLoadBearing || e.wallRole === "external") spec.bearingOld.add(e.id);
  }
  for (const e of els.filter(isPost)) {
    const storey = storeyOf.get(e.levelId);
    if (!storey) {
      loss(L, "element.no-storey", `elements/${e.id}`, "stands on a level the house does not have");
      continue;
    }
    spec.posts.push({ id: ids.make(e.id, "p"), old: e.id, storey, at: pt(e.position), size: mm(e.sizeMm), material: e.material, height: mm(e.heightMm) });
  }
  for (const e of els.filter(isBeam)) {
    const storey = storeyOf.get(e.levelId);
    if (!storey) {
      loss(L, "element.no-storey", `elements/${e.id}`, "stands on a level the house does not have");
      continue;
    }
    spec.beams.push({ id: ids.make(e.id, "b"), old: e.id, storey, a: pt(e.a), b: pt(e.b), width: mm(e.widthMm), depth: mm(e.depthMm), material: e.material });
  }
  // Rooms come before the walls are cleaned: where rooms share one enclosed space they say where lines have to be drawn.
  for (const e of els.filter(isRoom)) {
    const storey = storeyOf.get(e.levelId);
    if (!storey) {
      loss(L, "element.no-storey", `elements/${e.id}`, "stands on a level the house does not have");
      continue;
    }
    const ring = e.polygon.map(pt).filter((p, i, a) => i === 0 || dist(p, a[i - 1]!) > 0);
    const a2 = Math.abs(area2(ring));
    if (ring.length < 3 || a2 < VALIDITY.minFaceArea * 2) {
      loss(L, "room.degenerate", `elements/${e.id}`, "its outline has no area");
      continue;
    }
    if (USE[e.roomType] !== e.roomType && e.roomType !== "other") loss(L, "room.use-mapped", `elements/${e.id}`, `the use ${e.roomType} is carried as ${USE[e.roomType]}`);
    spec.rooms.push({ id: ids.make(e.id, "r"), old: e.id, storey, name: e.name ?? "", use: USE[e.roomType] ?? "other", dressing: e.dressing ? e.dressing : undefined, intent: e.tags?.includes(OPEN_TO_SKY_TAG) ? "open-to-sky" : "covered", ring, area2: a2 });
  }
  for (const s of spec.storeys) {
    const raws = wallsByLevel.get(s.id) ?? [];
    const before = ids.snapshot();
    const nodes0 = spec.nodes.length;
    const walls0 = spec.walls.length;
    const losses0 = L.length;
    cleanStorey(spec, s.id, s.index, raws, snap);
    const softs = softLines(spec, s.id);
    if (softs.length > 0) {
      // Clean again with the lines in: the first pass is thrown away (its ids, its corners, its walls and what it said).
      spec.nodes.length = nodes0;
      spec.walls.length = walls0;
      L.length = losses0;
      ids.restore(before);
      const type = spec.wallTypes[0]?.id ?? typeOf(100);
      cleanStorey(spec, s.id, s.index, [...raws, ...softs.map((x) => ({ old: x.old, a: x.a, b: x.b, type, soft: true }))], snap);
      for (const x of softs) spec.softLines.push({ old: x.old, storey: s.id, room: x.room });
    }
  }
  // Old wall geometry, for placing openings (tenths).
  for (const e of els.filter(isWall)) {
    const storey = storeyOf.get(e.levelId);
    if (storey) spec.rawWalls.set(e.id, { old: e.id, id: e.id, storey, a: pt(e.a), b: pt(e.b), type: "" });
  }

  // Openings.
  let windowDefault = 0;
  for (const e of els.filter((x) => isDoor(x) || isWindow(x))) {
    const raw = spec.rawWalls.get((e as { wallId: string }).wallId);
    const storey = storeyOf.get(e.levelId);
    if (!raw || !storey) {
      loss(L, "opening.no-wall", `elements/${e.id}`, "the wall it was set in is not in the house");
      continue;
    }
    const oe = e as { offsetMm: number; widthMm: number; heightMm: number; lintel?: unknown };
    // The header over it (v1.9): carried; one the model cannot read or hold as it is is said, never dropped quietly.
    const lintel = lintelOf(oe.lintel, (code, detail) => loss(L, code, `elements/${e.id}`, detail));
    const width = mm(oe.widthMm);
    const len = dist(raw.a, raw.b) || 1;
    const dir = { x: (raw.b.x - raw.a.x) / len, y: (raw.b.y - raw.a.y) / len };
    const along = mm(oe.offsetMm) + width / 2;
    const centre = { x: raw.a.x + dir.x * along, y: raw.a.y + dir.y * along };
    if (isDoor(e)) {
      spec.openings.push({ id: ids.make(e.id, "o"), old: e.id, storey, oldWall: raw.old, kind: "door", style: e.doorType === "double" ? "double" : e.doorType === "sliding" ? "sliding" : e.doorType === "opening" ? "opening" : "single", ...(lintel ? { lintel } : {}), centre, width, sill: 0, head: mm(e.heightMm), swing: e.swing });
    } else {
      windowDefault++;
      const w = e as { sillHeightMm: number; heightMm: number };
      spec.openings.push({ id: ids.make(e.id, "o"), old: e.id, storey, oldWall: raw.old, kind: "window", style: "fixed", ...(lintel ? { lintel } : {}), centre, width, sill: mm(w.sillHeightMm), head: mm(w.sillHeightMm + w.heightMm), swing: "left" });
    }
  }
  if (windowDefault > 0) loss(L, "window.style-default", "house", `${windowDefault} windows have no style in the old house; they are given the neutral one (fixed)`);

  // Roofs.
  for (const e of els.filter(isRoof)) {
    const storey = storeyOf.get(e.levelId);
    if (!storey) {
      loss(L, "element.no-storey", `elements/${e.id}`, "stands on a level the house does not have");
      continue;
    }
    const pitch = Math.max(0, Math.min(VALIDITY.maxPitchPermille, roundHalfAway(Math.tan((e.pitchDeg * Math.PI) / 180) * 1000)));
    const rid = ids.make(e.id, "r");
    spec.roofOld.set(e.id, rid);
    spec.roofs.push({ id: rid, old: e.id, storey, ring: e.polygon.map(pt), pitch, form: e.roofType });
  }

  // Plumbing: fixtures, stacks (one per storey in the old house, one in the new) and drains from a fixture to a stack.
  const fixtureIds = new Map<string, string>();
  for (const e of els.filter(isPlumbingFixture)) {
    const storey = storeyOf.get(e.levelId);
    if (!storey) continue;
    const id = ids.make(e.id, "f");
    fixtureIds.set(e.id, id);
    spec.fixtureOld.set(e.id, id);
    let rotation = Math.round(e.rotation) % 360;
    if (rotation < 0) rotation += 360;
    const kind = e.fixtureType.toLowerCase().replace(/[^a-z0-9._-]/g, "_");
    if (!specOf(kind)) loss(L, "catalogue.unknown", `elements/${e.id}`, `the kind ${kind} is not in the catalogue: stored, with nothing known of its ports or demand`);
    const traits: Record<string, string> = {};
    for (const [name, v] of [["fuel", e.fuel], ["venting", e.venting]] as const) if (v && ID_GRAMMAR.test(String(v))) traits[name] = String(v);
    // a fixture the old house gave no height (the catalogue places it) keeps none: `elevation` is for a height somebody chose
    spec.fixtures.push({ id, old: e.id, storey, kind, at: pt(e.position), rotation, ...(Number.isFinite(e.elevationMm) ? { elevation: mm(e.elevationMm) } : {}), ...(Object.keys(traits).length ? { traits } : {}) });
  }
  const stackOf = new Map<string, string>();
  const sortedFloors = spec.storeys.map((s) => spec.datums.find((d) => d.id === s.floor)!.elevation);
  const stackEls = els.filter(isPlumbingStack).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (stackEls.length > 0) {
    const low = Math.min(...sortedFloors) - 18000;
    const high = Math.max(...spec.storeys.map((s) => spec.datums.find((d) => d.id === s.top)!.elevation)) + 28000;
    const dLow = datum(low, "Below the lowest floor");
    const dHigh = datum(high, "Above the roof");
    loss(L, "datum.synthetic", "house", "two datums were made, one 1 800 mm below the lowest floor and one 2 800 mm above the highest plate, for the ends of stacks (the old stacks were per storey and had no such heights)");
    for (const e of stackEls) {
      const at = pt(e.position);
      const home = spec.stacks.find((k) => dist(k.at, at) <= 4000);
      if (home) {
        home.members.push(e.id);
        stackOf.set(e.id, home.id);
      } else {
        const id = ids.make(`stack_${e.id}`, "k");
        spec.stacks.push({ id, at, from: dLow, to: dHigh, diameter: mm(e.diameterMm), members: [e.id] });
        stackOf.set(e.id, id);
      }
    }
  }
  // A stack is one pipe from the lowest floor to the roof, whatever floors the drawing put it on: a floor it was not drawn on is a floor the importer ran it through. The network needs the whole stack, so it
  // is kept whole; what the drawing did not say is owed, once for each floor and each stack that was added (`stack.extended`), and an extended floor never counts as drawn.
  for (const k of spec.stacks) {
    const drawn = new Set(k.members.map((m) => storeyOf.get((stackEls.find((e) => e.id === m) as { levelId: string }).levelId)));
    for (const s of spec.storeys) {
      if (!drawn.has(s.id)) loss(L, "stack.extended", `storeys/${s.id}`, `the stack at ${mmOf(k.at.x)}, ${mmOf(k.at.y)} was drawn on ${k.members.length === 1 ? "one floor" : `${k.members.length} floors`} and not on ${s.name || "this one"}; it runs through it all the same`);
    }
  }
  // Pipes of every system (v1.7): each is an edge between ends (a port, a stack, another pipe, or open) with its route attached.
  const runIdOf = new Map<string, string>();
  const runEls = els.filter(isPlumbingRun);
  for (const e of runEls) runIdOf.set(e.id, ids.make(e.id, "p"));
  for (const e of runEls) {
    const made = runSpecOf(e, {
      storeyOf: (lv) => storeyOf.get(lv),
      fixtureOf: (old) => fixtureIds.get(old),
      stackOf: (old) => stackOf.get(old),
      runOf: (old) => runIdOf.get(old),
      id: runIdOf.get(e.id)!,
      say: (code, detail) => loss(L, code, `elements/${e.id}`, detail),
    });
    if (made) spec.runs.push(made);
  }

  // Furniture and finishes (v1.5).
  for (const e of els.filter(isFurnishing)) {
    const storey = storeyOf.get(e.levelId);
    if (!storey) {
      loss(L, "element.no-storey", `elements/${e.id}`, "stands on a level the house does not have");
      continue;
    }
    const kind = String(e.objectType).toLowerCase().replace(/[^a-z0-9._-]/g, "_");
    let rotation = Math.round(e.rotation) % 360;
    if (rotation < 0) rotation += 360;
    if (Math.round(e.rotation) !== e.rotation) loss(L, "furnishing.rotation-rounded", `elements/${e.id}`, `turned ${e.rotation} degrees; the model keeps whole degrees`);
    if (e.wallId) loss(L, "furnishing.wall-attachment", `elements/${e.id}`, "it was attached to a wall; the model keeps its place and its height, not the attachment");
    spec.furnishings.push({ id: ids.make(e.id, "f"), old: e.id, storey, kind, at: pt(e.position), rotation, width: mm(e.widthMm), depth: mm(e.depthMm), height: mm(e.heightMm), elevation: mm(e.elevationMm), ...(e.tags?.includes("open-storage") ? { openStorage: true } : {}) });
  }
  for (const e of els.filter(isFinish)) {
    let rotation: number | undefined;
    if (e.rotationDeg !== undefined) {
      rotation = Math.round(e.rotationDeg) % 360;
      if (rotation < 0) rotation += 360;
      if (Math.round(e.rotationDeg) !== e.rotationDeg) loss(L, "finish.rotation-rounded", `elements/${e.id}`, `laid at ${e.rotationDeg} degrees; the model keeps whole degrees`);
    }
    if (!ID_GRAMMAR.test(e.materialId)) {
      loss(L, "finish.material", `elements/${e.id}`, "its material has no legal id in the model");
      continue;
    }
    spec.finishes.push({ old: e.id, host: e.hostId, surface: e.surface, finish: { material: e.materialId, ...(e.color ? { color: e.color.toLowerCase() } : {}), ...(e.upToMm !== undefined ? { upTo: mm(e.upToMm) } : {}), ...(rotation !== undefined ? { rotation } : {}) } as Finish });
  }

  // What the model has no operations for.
  const known = new Set<string>(["wall", "door", "window", "room", "roof", "plumbing.fixture", "plumbing.stack", "plumbing.run", "post", "beam", "furnishings.object", "finishes.finish"]);
  // Services, the rest (v1.6): electrical, HVAC, and the house record.
  spec.services = parseServices(els, {
    storeyOf: (lv) => storeyOf.get(lv),
    make: (raw, prefix) => ids.make(raw, prefix),
    wallNormal: (wallId, side) => {
      const w = old.elements[wallId];
      if (!w || !isWall(w)) return undefined;
      return (Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI + (side === 1 ? 90 : -90);
    },
    wallPoint: (wallId, offsetMm) => {
      const w = old.elements[wallId];
      return w && isWall(w) ? pointAlongSegment(w.a, w.b, offsetMm) : undefined;
    },
  });
  for (const s of [...spec.services.skipped, ...spec.services.notes]) loss(L, s.code, `elements/${s.old}`, s.detail);
  const settings = parseSettings(old.settings);
  // (an imported house always has a record, empty when the old house said nothing: the derived house then names no place, as the old one did not)
  spec.house = settings.house ?? ({} as NonNullable<typeof settings.house>);
  for (const k of settings.unkept) loss(L, "house.unkept", "house", `${k}: ${k === "location.city" ? "the model keeps the country and the region" : k === "site.boundary" ? "a lot corner is further than 200 m from the origin, the most a coordinate can be" : "a sign-off holds a fingerprint of the old house and is made again for the new one"}`);
  for (const e of els.filter((x) => !known.has(x.kind) && !isService(x))) loss(L, "element.unsupported", `elements/${e.id}`, `a ${e.kind}: the model has no operation for it yet`);

  // Assemble, and take out whatever the checks refuse, until they are satisfied.
  let assembled = assemble(spec);
  for (let round = 0; round < 200; round++) {
    let reasons: Reason[];
    try {
      reasons = checkEverything(assembled.doc);
    } catch (e) {
      return { ok: false, report: { ...report, failure: `the checks could not read the assembled house: ${(e as Error).message}` } };
    }
    if (reasons.length === 0) break;
    const first = reasons.find((r) => repair(spec, r, assembled.doc));
    if (!first) return { ok: false, report: { ...report, failure: `the checks refuse the house and nothing can be left out to satisfy them: ${reasons.slice(0, 3).map((r) => r.code).join(", ")}` } };
    report.repairs++;
    assembled = assemble(spec);
  }
  if (checkEverything(assembled.doc).length > 0) return { ok: false, report: { ...report, failure: "the checks still refuse the house after 200 repairs" } };
  // A line between open-plan rooms is listed only if some of it stands after the checks: a line that gave way to a drawn wall is not a line the house has.
  for (const x of spec.softLines) {
    if (spec.walls.some((w) => w.old === x.old && w.soft)) loss(L, "soft.line", `storeys/${x.storey}`, `a line between rooms was drawn where the outline of the room ${x.room} runs through an enclosed space: the old house had no wall there`);
  }
  // The names of things the model keeps no name for (v1.10), once the house is what it will be: a name goes to the thing the old element became, and to every piece of a wall cut in two.
  (assembled.doc as unknown as { names: Doc["names"] }).names = namesOfOld(els, spec, assembled, fixtureIds, assembled.doc as unknown as Doc);
  const parsed = DocShape.safeParse(assembled.doc);
  if (!parsed.success) return { ok: false, report: { ...report, failure: `the assembled house is not a document: ${parsed.error.issues[0]?.path.join(".")}` } };

  // The loss list: what cleaning and repairing said, and what assembling said last.
  const losses = [...L, ...assembled.losses];
  if (ids.renamed > 0) loss(losses, "id.renamed", "house", `${ids.renamed} ids were not legal ids (or were taken) and were changed`);
  const doc = parsed.data;
  // The model stores no role for a wall: whether it is outside is found from what is round it (`outsideWalls`). Where the old house drew a wall as an outside wall and the house finds it inside, or the
  // other way, a wall is priced and built as the other kind (an outside door is an inside door, a footing is gone): the importer says so, wall by wall.
  const outside = outsideWalls(doc);
  for (const old of els.filter(isWall)) {
    const pieces = spec.walls.filter((x) => x.old === old.id && !x.soft && doc.walls[x.id]).map((x) => x.id);
    if (pieces.length === 0) continue;
    const found = pieces.some((p) => outside.has(p));
    if ((old.wallRole === "external") !== found) loss(losses, "wall.role-differs", `elements/${old.id}`, found ? "drawn as an inside wall; the house finds it on the outside" : "drawn as an outside wall; the house finds it inside (what is round it is a room)");
  }
  const have = (n: number, of: number): [number, number] => [n, of];
  const oldWalls = els.filter(isWall).length;
  const keptWalls = new Set(Object.values(doc.walls).map((w) => spec.walls.find((x) => x.id === w.id)).filter((w) => w && !w.soft).map((w) => w!.old)).size;
  report.came = {
    walls: have(keptWalls, oldWalls),
    rooms: have(assembled.spaceOfRoom.size, report.old.room ?? 0),
    openings: have(Object.keys(doc.openings).length, (report.old.door ?? 0) + (report.old.window ?? 0)),
    roofs: have(Object.keys(doc.roofs).length, report.old.roof ?? 0),
    fixtures: have(Object.keys(doc.fixtures).length, report.old["plumbing.fixture"] ?? 0),
    runs: have(Object.keys(doc.runs).length, report.old["plumbing.run"] ?? 0),
    posts: have(Object.keys(doc.posts).length, report.old["post"] ?? 0),
    beams: have(Object.keys(doc.beams).length, report.old["beam"] ?? 0),
    furnishings: have(Object.keys(doc.furnishings).length, report.old["furnishings.object"] ?? 0),
    // (an old finish that landed, of the old finishes; the derived shape has one element per surface of each run: `finishSlots`, which the cross-check holds the derived house to)
    finishes: have(assembled.finishPlaced, report.old["finishes.finish"] ?? 0),
    finishSlots: have(assembled.finishSlots, assembled.finishSlots),
    fittings: have(Object.keys(doc.fittings).length, ["electrical.panel", "electrical.device", "hvac.equipment", "hvac.register", "hvac.thermostat"].reduce((n, k) => n + (report.old[k] ?? 0), 0)),
    lines: have(Object.keys(doc.lines).length, (report.old["hvac.duct"] ?? 0) + (report.old["electrical.wire-run"] ?? 0)),
    circuits: have(Object.keys(doc.circuits).length, report.old["electrical.circuit"] ?? 0),
    zones: have(Object.keys(doc.zones).length, report.old["hvac.zone"] ?? 0),
    stairs: have(new Set(Object.values(doc.stairs).flatMap((x) => [x.lowerSpace, x.upperSpace])).size, els.filter((e) => isRoom(e) && e.roomType === "stair").length),
  };
  for (const l of losses) report.losses[l.code] = (report.losses[l.code] ?? 0) + 1;
  report.ok = true;
  void roofPlates;
  void portOf;
  const walls = new Map<string, string[]>();
  for (const w of spec.walls) if (doc.walls[w.id] && !w.soft) walls.set(w.old, [...(walls.get(w.old) ?? []), w.id]);
  return { ok: true, history: createHistory(doc, losses), report, ids: { rooms: assembled.spaceOfRoom, walls, openings: assembled.openingIds, fixtures: new Map([...fixtureIds].filter(([, id]) => doc.fixtures[id])), posts: new Map(spec.posts.filter((p) => doc.posts[p.id]).map((p) => [p.old, p.id])), beams: new Map(spec.beams.filter((b) => doc.beams[b.id]).map((b) => [b.old, b.id])), furnishings: new Map(spec.furnishings.filter((f) => doc.furnishings[f.id]).map((f) => [f.old, f.id])), roofs: new Map([...spec.roofOld].filter(([, id]) => doc.roofs[id])), services: new Map(spec.serviceIds), runs: new Map(spec.runs.filter((r) => doc.runs[r.id]).map((r) => [r.old, r.id])), stacks: new Map(spec.stacks.filter((k) => doc.stacks![k.id]).flatMap((k) => k.members.map((m): [string, string] => [m, k.id]))) } };
}
