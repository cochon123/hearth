/**
 * The structural checks: what must be true of any house that exists. They run inside the transaction on the result of
 * its operations, so a document that breaks one is never stored. They are facts about shape and reference (does it exist,
 * is it a positive size, does it fit, do the walls cross); whether the house is good enough to build is the ledger's.
 *
 * Two modes, one set of rules.
 *  - FULL: every entity, every storey, every pair of walls and corners. It is the definition, and the oracle.
 *  - INCREMENTAL: given what the transaction changed (`scope`), only what that can have changed: the changed entities, whatever
 *    refers to them or stands next to them, and the rooms and openings they reach. Pairs of walls and corners are found through a
 *    grid, so a change is compared with its neighbours and not with the whole storey. It relies on one fact: the document the
 *    transaction started from passes every check (an invariant of every history), so a violation in the result must involve
 *    something that changed. The random-walk test checks that the two modes give the same reasons on every result.
 */
import { furnishingStandsOutside, portOf, specOf, standsOutside } from "./catalogue";
import type { Patch } from "./document";
import { facesFor, inFace, locateFace, netHoles, netOutline, type Face, type StoreyFaces } from "./faces";
import { collinearOverlap, dist, locate, projectOnSegment, properCross, type P } from "./geometry";
import { reason, type Reason, type ReasonCode } from "./reasons";
import { refsOf } from "./relations";
import type { CollectionName, Doc, NodeId, Opening, Point, Space, StoreyId, Wall, WallId } from "./schema/shapes";
import { COLLECTIONS } from "./schema/shapes";
import { Grid } from "./spatial";
import { IDENTITY, VALIDITY } from "./tolerances";
import { bearing, beamCycle, beamLength, supportStorey } from "./structure";
import { runStorey } from "./pipes";
import { HEIGHT_SURFACES, supportKey } from "./schema/shapes";

export type FaceProvider = (storey: StoreyId) => StoreyFaces;

/** What a transaction changed, for the incremental mode. `base` is the document it started from. */
export interface Scope {
  base: Doc;
  patch: Patch;
  /** The faces of a storey of the base (kept from the transaction before). */
  baseFaces: FaceProvider;
}

export interface CheckOptions {
  /** Where faces come from; for a draft, the transaction's own memo. Defaults to the cache for finished documents. */
  faces?: FaceProvider;
  scope?: Scope;
}

type Add = (code: ReasonCode, at: string | null, params?: Reason["params"]) => void;

/** How many pairs the geometric checks have looked at. For tests: the incremental mode is the one that looks at few. */
export const counters = { cornerPairs: 0, cornerAndWall: 0, wallPairs: 0 };
export const resetCounters = (): void => {
  counters.cornerPairs = counters.cornerAndWall = counters.wallPairs = 0;
};

/** The order reasons are reported in, so that they do not depend on how the checks went about finding them. */
/**
 * Does a duct or a cable go anywhere? A path whose points are all one place is not a line (`line.path`). The importer leaves such a line out and says so; the translator leaves it out too, by
 * asking this, so that the two agree about which lines a house has.
 */
export function pathMoves(path: readonly { x: number; y: number }[]): boolean {
  for (let i = 1; i < path.length; i++) if (path[i]!.x !== path[i - 1]!.x || path[i]!.y !== path[i - 1]!.y) return true;
  return false;
}

export function sortReasons(reasons: readonly Reason[]): Reason[] {
  const key = (r: Reason) => `${r.code}\u0000${r.at ?? ""}\u0000${r.op ?? ""}\u0000${JSON.stringify(r.params, Object.keys(r.params).sort())}`;
  const seen = new Set<string>();
  return [...reasons]
    .sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0))
    .filter((r) => {
      const k = key(r);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
}

const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : 1);
const NEAR = VALIDITY.nearMiss + 10;

/** What the patch touched, worked out once. Only for the incremental mode. */
class Touch {
  readonly keys = new Set<string>();
  readonly changed = new Map<CollectionName, Set<string>>();
  readonly deleted: { c: CollectionName; id: string }[] = [];
  readonly nodes = new Set<NodeId>();
  readonly walls = new Set<WallId>();
  readonly heightStoreys = new Set<StoreyId>();
  /** Storeys a changed space stands up into (a void): the face it had there is changed too, though no wall of that storey was. */
  readonly spanStoreys = new Set<StoreyId>();
  /** Walls that hold (or held) a changed opening. */
  readonly openingWalls = new Set<string>();
  datums = false;

  constructor(readonly doc: Doc, readonly scope: Scope) {
    for (const ch of scope.patch) {
      this.keys.add(`${ch.c}/${ch.id}`);
      if (ch.after !== null) {
        const set = this.changed.get(ch.c) ?? new Set<string>();
        set.add(ch.id);
        this.changed.set(ch.c, set);
      } else this.deleted.push({ c: ch.c, id: ch.id });
      if (ch.c === "datums") this.datums = true;
      if (ch.c === "openings") for (const o of [ch.before, ch.after]) if (o) this.openingWalls.add((o as Opening).wall);
      if (ch.c === "spaces" || ch.c === "retired") for (const sp of [ch.before, ch.after]) if (sp && (sp as Space).span) this.spanStoreys.add((sp as Space).span!);
    }
    for (const id of this.ids("nodes")) this.nodes.add(id as NodeId);
    for (const id of this.ids("walls")) this.walls.add(id as WallId);
    // A moved corner changes every wall that ends in it.
    if (this.nodes.size > 0) for (const w of Object.values(doc.walls)) if (this.nodes.has(w.a) || this.nodes.has(w.b)) this.walls.add(w.id);
    for (const id of this.ids("storeys")) this.heightStoreys.add(id as StoreyId);
    if (this.datums) for (const s of Object.values(doc.storeys)) if (this.changed.get("datums")?.has(s.floor) || this.changed.get("datums")?.has(s.top)) this.heightStoreys.add(s.id);
  }

  ids(c: CollectionName): Set<string> {
    return this.changed.get(c) ?? new Set();
  }
  touched(c: CollectionName, id: string): boolean {
    return this.keys.has(`${c}/${id}`);
  }
}

export function check(doc: Doc, storeys: ReadonlySet<StoreyId>, stage: "graph" | "rest" | "final" = "final", options: CheckOptions = {}): Reason[] {
  const out: Reason[] = [];
  const add: Add = (code, at, params = {}) => out.push(reason(code, null, at, params));
  const faces: FaceProvider = options.faces ?? ((s) => facesFor(doc, s));
  const touch = options.scope ? new Touch(doc, options.scope) : null;

  if (stage === "graph" || stage === "final") {
    references(doc, touch, add);
    if (out.length > 0) return sortReasons(out); // nothing below can be asked of a document with dangling references
    sizes(doc, touch, add);
    for (const storey of [...storeys].sort()) if (doc.storeys[storey]) graph(doc, storey, touch, add);
  }
  if (stage === "graph") return sortReasons(out);

  if (stage === "final" && out.length > 0) return sortReasons(out);
  if (stage === "rest") {
    // Attaching spaces to faces retires some and makes others: what refers to them has to be looked at again.
    references(doc, touch, add);
    if (out.length > 0) return sortReasons(out);
  }
  rest(doc, touch ? new Set([...storeys, ...touch.spanStoreys]) : storeys, touch, faces, add);
  return sortReasons(out);
}

// ---- 1. References ------------------------------------------------------------------------------------------------------

function references(doc: Doc, touch: Touch | null, add: Add): void {
  const one = (c: CollectionName, id: string, e: unknown) => {
    for (const [rc, rid] of refsOf(c, e)) {
      if (!(doc[rc as CollectionName] as Record<string, unknown>)[rid]) add(rc === "spaces" && doc.retired[rid] ? "ref.retired" : "ref.missing", `${c}/${id}`, { target: `${rc}/${rid}` });
    }
  };
  if (!touch) {
    for (const c of COLLECTIONS) for (const [id, e] of Object.entries(doc[c] as Record<string, unknown>)) one(c, id, e);
  } else {
    for (const [c, ids] of touch.changed) for (const id of ids) one(c, id, (doc[c] as Record<string, unknown>)[id]);
    // Something that was taken away may still be pointed at: look at everything, but only when something was taken away.
    if (touch.deleted.length > 0) {
      const gone = new Set(touch.deleted.map((d) => `${d.c}/${d.id}`));
      for (const c of COLLECTIONS) {
        for (const [id, e] of Object.entries(doc[c] as Record<string, unknown>)) {
          if (touch.changed.get(c)?.has(id)) continue;
          if (refsOf(c, e).some(([rc, rid]) => gone.has(`${rc}/${rid}`))) one(c, id, e);
        }
      }
    }
  }
  if (touch) {
    // Things that stand on a storey stand on the storey of what they join; pipes join ports that exist.
    for (const id of new Set([...touch.ids("walls")])) {
      const w = doc.walls[id];
      if (w) for (const n of [w.a, w.b]) if (doc.nodes[n] && doc.nodes[n]!.storey !== w.storey) add("ref.wrong-storey", `walls/${w.id}`, { node: n });
    }
    // A pipe is looked at when it changed, and when a fixture it ends at did (a kind changed under it: the port it names may no longer be there; `fixture.set`, v1.7).
    const runIds = new Set<string>(touch.ids("runs"));
    const fixturesTouched = new Set<string>(touch.ids("fixtures"));
    if (fixturesTouched.size > 0) for (const r of Object.values(doc.runs)) if ([r.from, r.to].some((e) => "fixture" in e && fixturesTouched.has(e.fixture))) runIds.add(r.id);
    for (const id of runIds) {
      const r = doc.runs[id];
      if (r) for (const end of [r.from, r.to]) if ("fixture" in end && doc.fixtures[end.fixture] && specOf(doc.fixtures[end.fixture]!.kind) && !portOf(doc.fixtures[end.fixture]!.kind, end.port)) add("ref.missing", `runs/${r.id}`, { port: end.port });
    }
    return;
  }
  for (const w of Object.values(doc.walls)) for (const n of [w.a, w.b]) if (doc.nodes[n] && doc.nodes[n]!.storey !== w.storey) add("ref.wrong-storey", `walls/${w.id}`, { node: n });
  for (const r of Object.values(doc.runs)) for (const end of [r.from, r.to]) if ("fixture" in end && doc.fixtures[end.fixture] && specOf(doc.fixtures[end.fixture]!.kind) && !portOf(doc.fixtures[end.fixture]!.kind, end.port)) add("ref.missing", `runs/${r.id}`, { port: end.port });
}

// ---- 2. Sizes -----------------------------------------------------------------------------------------------------------

const storeyHeight = (doc: Doc, storey: StoreyId): number => {
  const s = doc.storeys[storey];
  const top = s && doc.datums[s.top];
  const floor = s && doc.datums[s.floor];
  return top && floor ? top.elevation - floor.elevation : 0;
};

function sizes(doc: Doc, touch: Touch | null, add: Add): void {
  const wantedType = (id: string) => !touch || touch.touched("wallTypes", id);
  for (const t of Object.values(doc.wallTypes)) if (wantedType(t.id) && t.thickness < VALIDITY.minWallThickness) add("wall.thickness", `wallTypes/${t.id}`, { thickness: t.thickness, least: VALIDITY.minWallThickness });
  for (const s of Object.values(doc.storeys)) {
    if (touch && !touch.heightStoreys.has(s.id)) continue;
    const h = storeyHeight(doc, s.id);
    if (h < VALIDITY.minStoreyHeight) add("storey.height", `storeys/${s.id}`, { height: h, least: VALIDITY.minStoreyHeight });
  }
  for (const w of Object.values(doc.walls)) {
    if (touch && !touch.walls.has(w.id) && !touch.heightStoreys.has(w.storey)) continue;
    const storey = storeyHeight(doc, w.storey);
    if ((w.role.kind === "half" || w.role.kind === "counter" || w.role.kind === "guard") && !(w.role.height > 0 && w.role.height < storey)) add("role.height", `walls/${w.id}`, { height: w.role.height });
    // A wall's own height is for full walls, is positive, and is at most a couple of storeys (a gable end); a half wall, counter or guard has its role's.
    if (w.height !== undefined) {
      const fullWall = w.role.kind === "wall" || w.role.kind === "soft" || w.role.kind === "outdoor-edge";
      if (!fullWall || !(w.height > 0 && w.height <= storey * VALIDITY.maxWallHeightRatio)) add("wall.height", `walls/${w.id}`, { height: w.height, storey, role: w.role.kind });
    }
  }
  for (const r of Object.values(doc.roofs)) {
    if (touch && !touch.touched("roofs", r.id)) continue;
    if (r.pitch > VALIDITY.maxPitchPermille) add("roof.pitch", `roofs/${r.id}`, { pitch: r.pitch });
    if (r.overhang < 0) add("roof.overhang", `roofs/${r.id}`, { overhang: r.overhang });
  }
  for (const k of Object.values(doc.stacks)) {
    if (touch && !touch.touched("stacks", k.id) && !touch.datums) continue;
    if (doc.datums[k.to]!.elevation <= doc.datums[k.from]!.elevation) add("stack.order", `stacks/${k.id}`);
  }
  // Furniture and finishes (v1.5): a piece has a size, and a finish has a height only where it is a wall's.
  const biggest = 200_000;
  for (const f of Object.values(doc.furnishings)) {
    if (touch && !touch.touched("furnishings", f.id)) continue;
    if (![f.width, f.depth, f.height].every((n) => n > 0 && n <= biggest)) add("furnishing.size", `furnishings/${f.id}`, { width: f.width, depth: f.depth, height: f.height, most: biggest });
  }
  // Services, the rest (v1.6): a fitting has a footprint that is not negative; a line has a path that goes somewhere and a section; a circuit hangs on a panel; a layer has a thickness.
  for (const f of Object.values(doc.fittings)) {
    if (touch && !touch.touched("fittings", f.id)) continue;
    if (![f.width, f.depth].every((n) => n >= 0 && n <= biggest)) add("fitting.size", `fittings/${f.id}`, { width: f.width, depth: f.depth, most: biggest });
    if (f.controls?.includes(f.id as never)) add("fitting.self-control", `fittings/${f.id}`);
  }
  for (const l of Object.values(doc.lines)) {
    if (touch && !touch.touched("lines", l.id)) continue;
    if (!(l.width > 0 && l.width <= biggest && l.height >= 0 && l.height <= biggest)) add("line.size", `lines/${l.id}`, { width: l.width, height: l.height, most: biggest });
    if (!pathMoves(l.path)) add("line.path", `lines/${l.id}`, { points: l.path.length });
  }
  for (const c of Object.values(doc.circuits)) {
    if (touch && !touch.touched("circuits", c.id) && !touch.touched("fittings", c.panel)) continue;
    const panel = doc.fittings[c.panel];
    if (panel && !(panel.system === "electrical" && panel.kind === "panel")) add("circuit.panel", `circuits/${c.id}`, { panel: c.panel });
  }
  for (const h of Object.values(doc.house)) {
    if (touch && !touch.touched("house", h.id)) continue;
    for (const [side, n] of Object.entries(h.site?.setbacks ?? {})) if (n !== undefined && n < 0) add("house.setback", `house/${h.id}`, { side });
    for (const part of ["wall", "roof", "floor"] as const) {
      if (h.envelope?.[part]?.layers.some((l) => !(l.thickness >= 0))) add("house.layer", `house/${h.id}`, { part });
    }
  }
  const heightOk = (c: CollectionName, id: string, finishes: Record<string, { upTo?: number } | undefined> | undefined): void => {
    if (!finishes) return;
    for (const [surface, f] of Object.entries(finishes)) if (f && f.upTo !== undefined && (!(HEIGHT_SURFACES as readonly string[]).includes(surface) || !(f.upTo > 0))) add("finish.height", `${c}/${id}`, { surface, upTo: f.upTo });
  };
  for (const [c, items] of [["spaces", doc.spaces], ["walls", doc.walls], ["openings", doc.openings], ["roofs", doc.roofs], ["fixtures", doc.fixtures], ["furnishings", doc.furnishings]] as const) {
    for (const e of Object.values(items as Record<string, { id: string; finishes?: Record<string, { upTo?: number } | undefined> }>)) {
      if (e.finishes && (!touch || touch.touched(c, e.id))) heightOk(c, e.id, e.finishes);
    }
  }
  // Structure (v1.4): the size of a member, and a post's head.
  const heights = !touch || touch.datums || touch.changed.has("storeys");
  const section = (n: number): boolean => n >= VALIDITY.minMemberSize && n <= VALIDITY.maxMemberSize;
  for (const p of Object.values(doc.posts)) {
    if (touch && !touch.touched("posts", p.id) && !heights) continue;
    if (!section(p.size)) add("post.size", `posts/${p.id}`, { size: p.size, least: VALIDITY.minMemberSize, most: VALIDITY.maxMemberSize });
    const own = doc.storeys[p.storey]!;
    const base = doc.datums[own.floor]!.elevation;
    const head = doc.datums[p.to]!.elevation;
    if (head <= base) add("post.order", `posts/${p.id}`, { from: base, to: head });
    // It reaches the top of a storey: its own, or one above it.
    else if (!Object.values(doc.storeys).some((t) => t.top === p.to && doc.datums[t.floor]!.elevation >= base)) add("post.reach", `posts/${p.id}`, { to: p.to });
  }
  for (const b of Object.values(doc.beams)) {
    if (touch && !touch.touched("beams", b.id)) continue;
    if (!section(b.width) || !section(b.depth)) add("beam.size", `beams/${b.id}`, { width: b.width, depth: b.depth, least: VALIDITY.minMemberSize, most: VALIDITY.maxMemberSize });
    if (beamLength(b) < VALIDITY.minBeamLength) add("beam.too-short", `beams/${b.id}`, { length: Math.round(beamLength(b)), least: VALIDITY.minBeamLength });
  }
}

// ---- 3. The wall graph of a storey --------------------------------------------------------------------------------------

/** Two corners: the same corner, or too near to be told apart from it. */
function cornerPair(a: { id: string; at: Point }, b: { id: string; at: Point }, add: Add): void {
  counters.cornerPairs++;
  const [lo, hi] = a.id < b.id ? [a, b] : [b, a];
  const d = dist(lo.at, hi.at);
  if (d <= IDENTITY.samePoint) add("node.coincident", `nodes/${lo.id}`, { other: hi.id });
  else if (d < VALIDITY.nearMiss) add("wall.near-miss", `nodes/${lo.id}`, { other: hi.id, distance: Math.round(d * 10) / 10 });
}

/** A corner against a wall it does not end: on it (it should split it) or only just off it (a near miss). */
function cornerAndWall(doc: Doc, w: Wall, n: { id: string; at: Point }, add: Add): void {
  counters.cornerAndWall++;
  if (n.id === w.a || n.id === w.b) return;
  const pa = doc.nodes[w.a]!.at;
  const pb = doc.nodes[w.b]!.at;
  const { distance, along } = projectOnSegment(n.at, pa, pb);
  if (distance <= IDENTITY.onWall && along > IDENTITY.samePoint && along < dist(pa, pb) - IDENTITY.samePoint) add("wall.node-on-wall", `walls/${w.id}`, { node: n.id });
  else if (distance > IDENTITY.onWall && distance < VALIDITY.nearMiss && along > 0 && along < dist(pa, pb)) add("wall.near-miss", `nodes/${n.id}`, { wall: w.id, distance: Math.round(distance * 10) / 10 });
}

/** Two walls: crossing, or lying along each other. */
function wallPair(doc: Doc, x: Wall, y: Wall, add: Add): void {
  counters.wallPairs++;
  const [a, b] = x.id < y.id ? [x, y] : [y, x];
  const pa = doc.nodes[a.a]!.at;
  const pb = doc.nodes[a.b]!.at;
  const qa = doc.nodes[b.a]!.at;
  const qb = doc.nodes[b.b]!.at;
  const share = a.a === b.a || a.a === b.b || a.b === b.a || a.b === b.b;
  if (!share && properCross(pa, pb, qa, qb)) add("wall.crosses", `walls/${a.id}`, { other: b.id });
  else if (collinearOverlap(pa, pb, qa, qb)) add("wall.overlaps", `walls/${a.id}`, { other: b.id });
}

function tooShort(doc: Doc, w: Wall, add: Add): void {
  const length = dist(doc.nodes[w.a]!.at, doc.nodes[w.b]!.at);
  if (length < VALIDITY.minWallLength) add("wall.too-short", `walls/${w.id}`, { length: Math.round(length), least: VALIDITY.minWallLength });
}

function graph(doc: Doc, storey: StoreyId, touch: Touch | null, add: Add): void {
  const walls = Object.values(doc.walls).filter((w) => w.storey === storey).sort(byId);
  const nodes = Object.values(doc.nodes).filter((n) => n.storey === storey).sort(byId);
  if (!touch) {
    // The definition: every wall, every corner, every pair.
    for (const w of walls) tooShort(doc, w, add);
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) cornerPair(nodes[i]!, nodes[j]!, add);
    for (let i = 0; i < walls.length; i++) {
      for (const n of nodes) cornerAndWall(doc, walls[i]!, n, add);
      for (let j = i + 1; j < walls.length; j++) wallPair(doc, walls[i]!, walls[j]!, add);
    }
    return;
  }

  // What changed on this storey, against what stands near it.
  const touchedWalls = walls.filter((w) => touch.walls.has(w.id));
  const touchedNodes = nodes.filter((n) => touch.nodes.has(n.id));
  if (touchedWalls.length === 0 && touchedNodes.length === 0) return;
  const wallGrid = new Grid();
  const nodeGrid = new Grid();
  const wallById = new Map<string, Wall>();
  const nodeById = new Map<string, (typeof nodes)[number]>();
  for (const w of walls) {
    const a = doc.nodes[w.a]!.at;
    const b = doc.nodes[w.b]!.at;
    wallGrid.insert(w.id, a.x, a.y, b.x, b.y);
    wallById.set(w.id, w);
  }
  for (const n of nodes) {
    nodeGrid.insert(n.id, n.at.x, n.at.y, n.at.x, n.at.y);
    nodeById.set(n.id, n);
  }
  const seen = new Set<string>();
  const once = (kind: string, x: string, y: string): boolean => {
    const k = `${kind}|${x < y ? x : y}|${x < y ? y : x}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };

  for (const w of touchedWalls) tooShort(doc, w, add);
  for (const n of touchedNodes) {
    for (const id of nodeGrid.query(n.at.x - NEAR, n.at.y - NEAR, n.at.x + NEAR, n.at.y + NEAR)) {
      if (id !== n.id && once("nn", n.id, id)) cornerPair(n, nodeById.get(id)!, add);
    }
  }
  for (const w of touchedWalls) {
    const a = doc.nodes[w.a]!.at;
    const b = doc.nodes[w.b]!.at;
    for (const id of nodeGrid.query(Math.min(a.x, b.x) - NEAR, Math.min(a.y, b.y) - NEAR, Math.max(a.x, b.x) + NEAR, Math.max(a.y, b.y) + NEAR)) {
      if (once("wn", w.id, id)) cornerAndWall(doc, w, nodeById.get(id)!, add);
    }
    for (const id of wallGrid.query(Math.min(a.x, b.x) - 1, Math.min(a.y, b.y) - 1, Math.max(a.x, b.x) + 1, Math.max(a.y, b.y) + 1)) {
      if (id !== w.id && once("ww", w.id, id)) wallPair(doc, w, wallById.get(id)!, add);
    }
  }
  for (const n of touchedNodes) {
    for (const id of wallGrid.query(n.at.x - NEAR, n.at.y - NEAR, n.at.x + NEAR, n.at.y + NEAR)) {
      if (once("wn", id, n.id)) cornerAndWall(doc, wallById.get(id)!, n, add);
    }
  }
}

// ---- 4. Everything that needs the faces ---------------------------------------------------------------------------------

function rest(doc: Doc, storeys: ReadonlySet<StoreyId>, touch: Touch | null, faces: FaceProvider, add: Add): void {
  const faceAt = (storey: StoreyId, p: P): Face | undefined => faces(storey).faces.find((f) => inFace(f, p));
  const spaces = Object.values(doc.spaces).sort(byId);

  // What changed, in the faces of each storey, for the incremental mode: faces that are new or reshaped, and old ones that went.
  const changedFaces: { storey: StoreyId; face: Face }[] = [];
  const vanished: { storey: StoreyId; face: Face }[] = [];

  // 4a. Every face has exactly one space, and every space sits on a face. A space stands on its own storey by its anchor, and a void on the
  // storey above by its span anchor too.
  const standing = (s: Space, storey: StoreyId): { at: Point | undefined; here: boolean }[] => [
    { at: s.storey === storey ? s.anchor : undefined, here: s.storey === storey },
    { at: s.span === storey ? s.spanAnchor : undefined, here: s.span === storey },
  ];
  for (const storey of [...storeys].sort()) {
    if (!doc.storeys[storey]) continue;
    const sf = faces(storey);
    // A broken wall graph says nothing about faces (and the graph stage has refused it already).
    const mineOn = (f: Face) => spaces.filter((s) => standing(s, storey).some((x) => x.at && inFace(f, x.at)));
    const faceCheck = (f: Face) => {
      // A face too small to be a room cannot take a permanent id: a retired id is never reused, so a sliver given one is a sliver for good.
      if (f.area2 / 2 < VALIDITY.minFaceArea) add("space.sliver", `faces/${f.key}`, { storey, area: Math.round(f.area2 / 2), least: VALIDITY.minFaceArea });
      // The walls round a room must leave a room inside them: a wall type thick enough to erase the clear space is refused as one too thin is.
      if (netOutline(doc, f) === null || netHoles(doc, f) === null) add("space.clear-outline", `faces/${f.key}`, { storey });
      const mine = mineOn(f);
      if (mine.length === 0) add("space.unattached", `faces/${f.key}`, { storey });
      else if (mine.length > 1) add("space.shared-face", `faces/${f.key}`, { spaces: mine.map((s) => s.id).join(",") });
    };
    const spaceCheck = (s: Space) => {
      for (const x of standing(s, storey)) if (x.here && !(x.at && sf.faces.some((f) => inFace(f, x.at!)))) add("space.unattached", `spaces/${s.id}`, { storey });
    };
    if (!touch) {
      for (const f of sf.faces) faceCheck(f);
      for (const s of spaces) spaceCheck(s);
      continue;
    }
    const before = touch.scope.baseFaces(storey).faces;
    // Unchanged means the same corners in the same places: a corner moved is a face reshaped, though its name (its shape) is the same.
    const beforeShapes = new Set(before.map((f) => f.geometry));
    const afterShapes = new Set(sf.faces.map((f) => f.geometry));
    const fresh = sf.faces.filter((f) => !beforeShapes.has(f.geometry));
    const gone = before.filter((f) => !afterShapes.has(f.geometry));
    for (const f of fresh) changedFaces.push({ storey, face: f });
    for (const f of gone) vanished.push({ storey, face: f });
    // Faces a touched space is in, now or before, are looked at too: it may have left one empty or crowded another.
    const touchedSpaces = [...touch.ids("spaces"), ...touch.scope.patch.filter((c) => c.c === "spaces" && c.after === null).map((c) => c.id)];
    const reach = new Set<Face>(fresh);
    for (const id of touchedSpaces) {
      for (const s of [doc.spaces[id], touch.scope.base.spaces[id]]) {
        if (!s) continue;
        for (const x of standing(s, storey)) if (x.at) for (const f of sf.faces) if (inFace(f, x.at)) reach.add(f);
      }
    }
    for (const f of reach) faceCheck(f);
    // Spaces to look at: touched ones, and any that stood in a face that went (the base's spaces, as the base held them).
    const lost = new Set<string>(touch.ids("spaces"));
    for (const g of gone) for (const s of Object.values(touch.scope.base.spaces)) if (standing(s, storey).some((x) => x.at && inFace(g, x.at))) lost.add(s.id);
    for (const id of [...lost].sort()) if (doc.spaces[id]) spaceCheck(doc.spaces[id]!);
  }

  // 4b. Openings: on a wall that stands, and fitting it.
  const wanted = (wallId: string): boolean => {
    if (!touch) return true;
    const w = doc.walls[wallId]!;
    return touch.walls.has(w.id) || touch.heightStoreys.has(w.storey) || touch.openingWalls.has(wallId);
  };
  const byWall = new Map<string, Opening[]>();
  for (const o of Object.values(doc.openings)) byWall.set(o.wall, [...(byWall.get(o.wall) ?? []), o]);
  for (const [wallId, list] of [...byWall.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!wanted(wallId)) continue;
    const w = doc.walls[wallId]!;
    const length = Math.round(dist(doc.nodes[w.a]!.at, doc.nodes[w.b]!.at));
    const height = w.height ?? storeyHeight(doc, w.storey);
    const sorted = [...list].sort((a, b) => a.from - b.from || (a.id < b.id ? -1 : 1));
    sorted.forEach((o, i) => {
      if (w.role.kind !== "wall") add("opening.host-role", `openings/${o.id}`, { role: w.role.kind });
      if (o.to - o.from < VALIDITY.minOpeningWidth) add("opening.too-narrow", `openings/${o.id}`, { width: o.to - o.from, least: VALIDITY.minOpeningWidth });
      if (o.from < 0 || o.to > length) add("opening.outside-wall", `openings/${o.id}`, { from: o.from, to: o.to, length });
      if (!(o.sill >= 0 && o.head > o.sill && o.head <= height)) add("opening.height", `openings/${o.id}`, { sill: o.sill, head: o.head, height });
      // (a header of the house's own to specify: a depth and a bearing are lengths a person could build, not more than two metres)
      if (o.lintel && !(o.lintel.depth >= 0 && o.lintel.depth <= VALIDITY.maxLintelDimension && o.lintel.bearing >= 0 && o.lintel.bearing <= VALIDITY.maxLintelDimension)) add("opening.lintel-size", `openings/${o.id}`, { depth: o.lintel.depth, bearing: o.lintel.bearing });
      const next = sorted[i + 1];
      if (next && next.from < o.to) add("opening.overlap", `openings/${o.id}`, { other: next.id });
    });
  }

  // What the faces' changes reach, for the checks that stand in faces below.
  const dirtyStoreys = new Set<StoreyId>(storeys);
  const spaceTouched = (id: string) => !touch || touch.touched("spaces", id);

  // 5. A stair joins two datums and stands in a stairwell on each storey, one above the other.
  for (const st of Object.values(doc.stairs).sort(byId)) {
    const lo = doc.spaces[st.lowerSpace]!;
    const up = doc.spaces[st.upperSpace]!;
    if (touch && !(touch.touched("stairs", st.id) || touch.datums || spaceTouched(lo.id) || spaceTouched(up.id) || dirtyStoreys.has(lo.storey) || dirtyStoreys.has(up.storey))) continue;
    const lowerDatum = doc.datums[st.lower]!;
    const upperDatum = doc.datums[st.upper]!;
    if (upperDatum.elevation <= lowerDatum.elevation) add("stair.order", `stairs/${st.id}`);
    if (doc.storeys[lo.storey]!.floor !== st.lower) add("stair.space-storey", `stairs/${st.id}`, { space: lo.id });
    if (doc.storeys[up.storey]!.floor !== st.upper) add("stair.space-storey", `stairs/${st.id}`, { space: up.id });
    for (const s of [lo, up]) if (s.use !== "stair") add("stair.space-use", `stairs/${st.id}`, { space: s.id, use: s.use });
    const fl = faceAt(lo.storey, lo.anchor);
    const fu = faceAt(up.storey, up.anchor);
    if (fl && fu) {
      // One stair stands in both: every corner of each footprint lies inside the other or on its edge.
      const within = (p: P[], q: P[]) => p.every((v) => locate(v, q) !== "outside");
      if (!(within(fl.outline, fu.outline) && within(fu.outline, fl.outline))) add("stair.footprint-misaligned", `stairs/${st.id}`);
    }
  }

  // 5b. A void stands up through the storey directly above it, in a footprint inside its own, and is a void exactly when it says so.
  for (const sp of spaces) {
    if (touch && !(spaceTouched(sp.id) || touch.datums || touch.heightStoreys.size > 0 || dirtyStoreys.has(sp.storey) || (sp.span !== undefined && dirtyStoreys.has(sp.span)))) continue;
    const void_ = sp.span !== undefined;
    if (void_ !== (sp.intent === "void") || void_ !== (sp.spanAnchor !== undefined)) {
      add("space.void-span", `spaces/${sp.id}`, { intent: sp.intent, span: sp.span ?? "" });
      continue;
    }
    if (!void_) continue;
    const own = doc.storeys[sp.storey]!;
    const above = doc.storeys[sp.span!]!;
    if (above.floor !== own.top) {
      add("void.span-order", `spaces/${sp.id}`, { storey: sp.storey, span: sp.span! });
      continue;
    }
    const lower = faceAt(sp.storey, sp.anchor);
    const upper = faceAt(above.id, sp.spanAnchor!);
    if (lower && upper && !upper.outline.every((v) => locateFace(lower, v) !== "outside")) add("void.footprint-misaligned", `spaces/${sp.id}`, { storey: sp.storey, span: above.id });
  }

  // 5c. A roof covers spaces that stand on its storey (or stand up into it) and are not open to the sky, and no two roofs of a storey cover the same space.
  const owner = new Map<string, string>();
  for (const r of Object.values(doc.roofs).sort(byId)) {
    for (const id of r.spaces) {
      const s = doc.spaces[id];
      if (!s) continue; // a space that is not there is the reference check's
      if (!(s.storey === r.storey || s.span === r.storey)) add("roof.space", `roofs/${r.id}`, { space: id, why: "storey" });
      else if (s.intent === "open-to-sky") add("roof.space", `roofs/${r.id}`, { space: id, why: "sky" });
      const key = `${r.storey}/${id}`;
      const other = owner.get(key);
      if (other) add("roof.shared-space", `roofs/${r.id}`, { space: id, other });
      else owner.set(key, r.id);
    }
  }

  // 6. Services: a fixture stands in a space; a pipe joins two ports of the same type.
  for (const f of Object.values(doc.fixtures).sort(byId)) {
    // On a storey whose walls or corners changed, every fixture is looked at: a face keeps its name (its corner ids) when the corners move, so
    // "the face is unchanged" says nothing about whether a basin still stands in it.
    if (touch && !(touch.touched("fixtures", f.id) || touch.datums || dirtyStoreys.has(f.storey))) continue;
    if (!standsOutside(f.kind) && !faceAt(f.storey, f.at)) add("fixture.outside-space", `fixtures/${f.id}`);
  }
  for (const f of Object.values(doc.furnishings).sort(byId)) {
    // As for a fixture: looked at again when its storey's walls changed, since a face keeps its name when its corners move.
    if (touch && !(touch.touched("furnishings", f.id) || touch.datums || dirtyStoreys.has(f.storey))) continue;
    if (!furnishingStandsOutside(f.kind) && !faceAt(f.storey, f.at)) add("furnishing.outside-space", `furnishings/${f.id}`);
  }
  const PORT_OF_SYSTEM: Record<string, string> = { drain: "drain", vent: "vent", "supply-cold": "water-cold", "supply-hot": "water-hot" };
  for (const r of Object.values(doc.runs).sort(byId)) {
    if (touch) {
      const ends = [r.from, r.to];
      const mine = touch.touched("runs", r.id) || touch.datums || ends.some((e) => ("fixture" in e ? touch.touched("fixtures", e.fixture) : "stack" in e ? touch.touched("stacks", e.stack) : "run" in e ? touch.touched("runs", e.run) : false));
      if (!mine) continue;
    }
    // Another system's pipe (one the catalogue does not know) is stored, and its network is not judged.
    const wanted = PORT_OF_SYSTEM[r.system];
    if (!wanted) continue;
    // A pipe says what storey it is on, or its ends do.
    if (!runStorey(doc, r)) add("run.no-storey", `runs/${r.id}`);
    // A pipe that taps another that taps it back is a loop.
    {
      const visiting = new Set<string>();
      const loops = (id: string): boolean => {
        if (visiting.has(id)) return id === r.id;
        const t = doc.runs[id];
        if (!t) return false;
        visiting.add(id);
        const hit = [t.from, t.to].some((e) => "run" in e && (e.run === r.id || loops(e.run)));
        return hit;
      };
      if ([r.from, r.to].some((e) => "run" in e && (e.run === r.id || loops(e.run)))) add("run.cycle", `runs/${r.id}`);
    }
    // (a drain from a stack to the sewer connection runs the other way, and is judged by its ports and nothing more)
    for (const end of [r.from, r.to]) {
      if ("fixture" in end) {
        const spec = doc.fixtures[end.fixture] && specOf(doc.fixtures[end.fixture]!.kind);
        // A fixture the catalogue does not know has no ports to judge a pipe against.
        const port = spec?.ports.find((p) => p.name === end.port);
        if (port && port.type !== wanted) add("run.port-type", `runs/${r.id}`, { port: port.name, type: port.type });
      } else if ("stack" in end && r.system !== "drain" && r.system !== "vent") add("run.end-kind", `runs/${r.id}`, { end: "stack" });
    }
    if (r.system !== "drain" || !("fixture" in r.from) || !("stack" in r.to)) continue;
    const fx = doc.fixtures[r.from.fixture]!;
    const spec = specOf(fx.kind);
    if (!spec) continue;
    const port = spec.ports.find((p) => p.name === (r.from as { port: string }).port)!;
    if (!port) continue;
    const stack = doc.stacks[r.to.stack]!;
    const floor = doc.datums[doc.storeys[fx.storey]!.floor]!.elevation;
    const end = floor + port.elevation - r.drop;
    const lo = doc.datums[stack.from]!.elevation;
    const hi = doc.datums[stack.to]!.elevation;
    if (end < lo || end > hi) add("run.outside-stack", `runs/${r.id}`, { end, from: lo, to: hi });
    if (r.to.storey !== fx.storey) add("run.outside-stack", `runs/${r.id}`, { storey: r.to.storey });
  }

  structure(doc, dirtyStoreys, touch, add);
}

/**
 * 7. Structure (v1.4). A post stands within reach of its storey's corners, a beam rests on things of its storey (or posts that reach it) and bears on at least one under each end, and what beams rest on
 * is not a loop. Looked at again when the member changed, when anything it rests on changed, or when its storey's walls did (a wall moved may leave a beam in the air).
 */
function structure(doc: Doc, storeys: ReadonlySet<StoreyId>, touch: Touch | null, add: Add): void {
  const dirty = (s: StoreyId): boolean => !touch || storeys.has(s) || touch.datums || touch.heightStoreys.has(s);
  const boxes = new Map<StoreyId, { x0: number; y0: number; x1: number; y1: number } | null>();
  const boxOf = (s: StoreyId) => {
    if (!boxes.has(s)) {
      const ns = Object.values(doc.nodes).filter((n) => n.storey === s);
      boxes.set(s, ns.length === 0 ? null : { x0: Math.min(...ns.map((n) => n.at.x)), y0: Math.min(...ns.map((n) => n.at.y)), x1: Math.max(...ns.map((n) => n.at.x)), y1: Math.max(...ns.map((n) => n.at.y)) });
    }
    return boxes.get(s)!;
  };
  for (const p of Object.values(doc.posts).sort(byId)) {
    if (touch && !(touch.touched("posts", p.id) || dirty(p.storey))) continue;
    // Inside the storey: within the reach of its corners (a porch post stands beyond the walls, a post far off the house is a slip). A storey with no corners yet has no outside.
    const box = boxOf(p.storey);
    if (box && (p.at.x < box.x0 - VALIDITY.postMargin || p.at.x > box.x1 + VALIDITY.postMargin || p.at.y < box.y0 - VALIDITY.postMargin || p.at.y > box.y1 + VALIDITY.postMargin)) add("post.outside-storey", `posts/${p.id}`, { storey: p.storey });
  }
  const resting = (b: Doc["beams"][string]): boolean =>
    b.supports.some((s) => {
      if ("wall" in s) return touch!.walls.has(s.wall) || touch!.touched("walls", s.wall) || touch!.touched("wallTypes", doc.walls[s.wall]?.type ?? "");
      return touch!.touched(("post" in s ? "posts" : "beams") as CollectionName, "post" in s ? s.post : s.beam);
    });
  const listed = new Set<string>();
  const wanted = (b: Doc["beams"][string]): boolean => !touch || listed.has(b.id) || touch.touched("beams", b.id) || dirty(b.storey) || resting(b);
  // A beam resting on a beam that is looked at is looked at too.
  if (touch) {
    let grew = true;
    while (grew) {
      grew = false;
      for (const b of Object.values(doc.beams)) {
        if (listed.has(b.id)) continue;
        if (touch.touched("beams", b.id) || dirty(b.storey) || resting(b) || b.supports.some((s) => "beam" in s && listed.has(s.beam))) {
          listed.add(b.id);
          grew = true;
        }
      }
    }
  }
  const cycle = beamCycle(doc, touch ? [...listed] : undefined);
  if (cycle) add("beam.cycle", `beams/${cycle}`);
  for (const b of Object.values(doc.beams).sort(byId)) {
    if (!wanted(b)) continue;
    let a = false;
    let e = false;
    for (const s of b.supports) {
      if (("beam" in s && s.beam === b.id)) {
        add("beam.cycle", `beams/${b.id}`);
        continue;
      }
      if (!supportStorey(doc, s).includes(b.storey)) {
        add("ref.wrong-storey", `beams/${b.id}`, { support: supportKey(s) });
        continue;
      }
      if ("wall" in s && doc.walls[s.wall]!.role.kind !== "wall") {
        add("beam.support-role", `beams/${b.id}`, { support: supportKey(s), role: doc.walls[s.wall]!.role.kind });
        continue;
      }
      const at = bearing(doc, b, s)!;
      if (!at.line) add("beam.support-off", `beams/${b.id}`, { support: supportKey(s) });
      a ||= at.a;
      e ||= at.b;
    }
    if (!a) add("beam.end-unsupported", `beams/${b.id}`, { end: "a" });
    if (!e) add("beam.end-unsupported", `beams/${b.id}`, { end: "b" });
  }
}

/** Every structural check, on every storey, with no help from what changed: what a document must satisfy to be the head of a history. */
export function checkEverything(doc: Doc, faces?: FaceProvider): Reason[] {
  return check(doc, new Set(Object.keys(doc.storeys) as StoreyId[]), "final", faces ? { faces } : {});
}
