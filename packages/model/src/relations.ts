/**
 * What refers to what, declared once. Three readers use it: the structural check (does every reference resolve), the merge
 * (what does a change reach, "indirectly" included) and the invalidation map (what derived product must be rebuilt).
 *
 * There are two kinds of dependency:
 *  - REFERENCES: a stored id. Declared in `RELATIONS`.
 *  - PLACE: a thing stands in a room, or a wall bounds one. Nothing stores that; it is found from the faces. `placeRefs`.
 */
import { facesFor, inFace, type StoreyFaces } from "./faces";
import type { Patch } from "./document";
import type { CollectionName, Doc, RunEnd, Space, StoreyId } from "./schema/shapes";
import { postStoreys, restingChain, restingOn } from "./structure";
import { runStorey, tapsOf } from "./pipes";

export type Ref = readonly [CollectionName, string];

type Relation = (e: never) => Ref[];

const R = <T>(f: (e: T) => Ref[]): Relation => f as unknown as Relation;

export const RELATIONS: Record<CollectionName, Relation> = {
  datums: R<never>(() => []),
  storeys: R<{ floor: string; top: string }>((e) => [["datums", e.floor], ["datums", e.top]]),
  wallTypes: R<never>(() => []),
  nodes: R<{ storey: string }>((e) => [["storeys", e.storey]]),
  walls: R<{ storey: string; a: string; b: string; type: string }>((e) => [["storeys", e.storey], ["nodes", e.a], ["nodes", e.b], ["wallTypes", e.type]]),
  openings: R<{ wall: string }>((e) => [["walls", e.wall]]),
  // A void stands up into a second storey, which has to be there too.
  spaces: R<{ storey: string; span?: string }>((e) => [["storeys", e.storey], ...(e.span ? [["storeys", e.span] as Ref] : [])]),
  // History (retired spaces, lineage rows) names the storey it happened on but does not hold it alive: a storey with nothing on it can be removed.
  retired: R<never>(() => []),
  // Lineage is history: it names spaces that may have been retired since, and stays valid. Only its storey is a live reference.
  lineage: R<never>(() => []),
  stairs: R<{ lower: string; upper: string; lowerSpace: string; upperSpace: string }>((e) => [["datums", e.lower], ["datums", e.upper], ["spaces", e.lowerSpace], ["spaces", e.upperSpace]]),
  roofs: R<{ storey: string; spaces: string[] }>((e) => [["storeys", e.storey], ...e.spaces.map((s): Ref => ["spaces", s])]),
  fixtures: R<{ storey: string }>((e) => [["storeys", e.storey]]),
  stacks: R<{ from: string; to: string }>((e) => [["datums", e.from], ["datums", e.to]]),
  runs: R<{ from: PortLike; to: PortLike; storey?: string }>((e) => [...portRefs(e.from), ...portRefs(e.to), ...(e.storey ? [["storeys", e.storey] as Ref] : [])]),
  posts: R<{ storey: string; to: string }>((e) => [["storeys", e.storey], ["datums", e.to]]),
  furnishings: R<{ storey: string }>((e) => [["storeys", e.storey]]),
  // v1.6. A circuit and its panel name each other through a fitting; a zone names its rooms and its equipment.
  fittings: R<{ storey: string; circuit?: string; controls?: string[]; zone?: string }>((e) => [
    ["storeys", e.storey],
    ...(e.circuit ? [["circuits", e.circuit] as Ref] : []),
    ...(e.controls ?? []).map((c): Ref => ["fittings", c]),
    ...(e.zone ? [["zones", e.zone] as Ref] : []),
  ]),
  lines: R<{ storey: string; from?: { fitting?: string; line?: string }; to?: { fitting?: string; line?: string }; circuit?: string }>((e) => [
    ["storeys", e.storey],
    ...[e.from, e.to].flatMap((end): Ref[] => (end ? [end.fitting !== undefined ? (["fittings", end.fitting] as Ref) : (["lines", end.line!] as Ref)] : [])),
    ...(e.circuit ? [["circuits", e.circuit] as Ref] : []),
  ]),
  circuits: R<{ panel: string }>((e) => [["fittings", e.panel]]),
  zones: R<{ spaces: string[]; equipment?: string }>((e) => [...e.spaces.map((s): Ref => ["spaces", s]), ...(e.equipment ? [["fittings", e.equipment] as Ref] : [])]),
  house: R<never>(() => []),
  // v1.10: a name names a thing, which has to be there.
  names: R<{ of: string; target: string }>((e) => [[e.of as CollectionName, e.target]]),
  // What a beam rests on is a reference: a moved wall or post is reached through it.
  beams: R<{ storey: string; supports: { wall?: string; post?: string; beam?: string }[] }>((e) => [
    ["storeys", e.storey],
    ...e.supports.map((s): Ref => (s.wall !== undefined ? ["walls", s.wall] : s.post !== undefined ? ["posts", s.post] : ["beams", s.beam!])),
  ]),
};

type PortLike = { fixture: string; port: string } | { stack: string; storey: string } | { run: string } | { open: true };

function portRefs(p: PortLike): Ref[] {
  return "fixture" in p ? [["fixtures", p.fixture]] : "stack" in p ? [["stacks", p.stack], ["storeys", p.storey]] : "run" in p ? [["runs", p.run]] : [];
}

export function refsOf(c: CollectionName, entity: unknown): Ref[] {
  return (RELATIONS[c] as unknown as (e: unknown) => Ref[])(entity);
}

export function entityOf(doc: Doc, c: CollectionName, id: string): unknown {
  return (doc[c] as Record<string, unknown>)[id];
}

// ---- Place -------------------------------------------------------------------------------------------------------------

/** The ids of the spaces standing in the faces that satisfy `wanted`. */
function spacesOf(doc: Doc, storey: StoreyId, wanted: (face: StoreyFaces["faces"][number]) => boolean): Ref[] {
  const out: Ref[] = [];
  for (const face of facesFor(doc, storey).faces) {
    if (!wanted(face)) continue;
    // A space stands in a face by its anchor, and a void on the storey above by its span anchor too.
    for (const s of Object.values(doc.spaces)) {
      if ((s.storey === storey && inFace(face, s.anchor)) || (s.span === storey && s.spanAnchor && inFace(face, s.spanAnchor))) out.push(["spaces", s.id]);
    }
  }
  return out;
}

/** Is a point on, or within the thickness of, a wall? */
function nearWall(doc: Doc, wall: string, p: { x: number; y: number }): boolean {
  const w = doc.walls[wall];
  const a = w && doc.nodes[w.a]?.at;
  const b = w && doc.nodes[w.b]?.at;
  if (!w || !a || !b) return false;
  const len2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  if (len2 === 0) return false;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / len2));
  const d = Math.hypot(a.x + (b.x - a.x) * t - p.x, a.y + (b.y - a.y) * t - p.y);
  return d <= (doc.wallTypes[w.type]?.thickness ?? 0) / 2 + 10;
}

/**
 * Dependencies that are a matter of place. A fixture reaches the room it stands in; a wall reaches the rooms it bounds; a corner
 * reaches the rooms it is a corner of. A pipe is reached through its fixture.
 */
export function placeRefs(doc: Doc, c: CollectionName, id: string): Ref[] {
  if (c === "fixtures") {
    const f = doc.fixtures[id];
    return f ? spacesOf(doc, f.storey, (face) => inFace(face, f.at)) : [];
  }
  if (c === "fittings") {
    // A fitting reaches the room it serves: the faces its place is in or touches (a switch on a wall is on the line between two).
    const f = doc.fittings[id];
    return f ? spacesOf(doc, f.storey, (face) => inFace(face, f.at) || face.walls.some((w) => nearWall(doc, w, f.at))) : [];
  }
  if (c === "walls") {
    const w = doc.walls[id];
    if (!w) return [];
    const onRing = spacesOf(doc, w.storey, (face) => face.walls.includes(w.id));
    if (onRing.length > 0) return onRing;
    // A wall on no ring (a half wall, a counter, a free-standing wall) lies inside a face and reaches the space standing in it.
    const a = doc.nodes[w.a]?.at;
    const b = doc.nodes[w.b]?.at;
    if (!a || !b) return [];
    const mid = { x: Math.floor((a.x + b.x) / 2), y: Math.floor((a.y + b.y) / 2) };
    return spacesOf(doc, w.storey, (face) => inFace(face, mid));
  }
  if (c === "nodes") {
    const n = doc.nodes[id];
    if (!n) return [];
    const onRing = spacesOf(doc, n.storey, (face) => face.cycle.nodes.includes(n.id) || face.holes.some((h) => h.cycle.nodes.includes(n.id)));
    if (onRing.length > 0) return onRing;
    // A corner on no ring (the free end of a half wall) lies inside a face.
    return spacesOf(doc, n.storey, (face) => inFace(face, n.at));
  }
  return [];
}

/**
 * Everything a set of changed entities reaches, the entities themselves included, by following references and place. Reads
 * `docs` in order and takes the first that still holds the entity (so a deleted entity is followed through the document that
 * had it).
 */
export function reach(keys: Iterable<string>, ...docs: Doc[]): Set<string> {
  const out = new Set<string>();
  const stack = [...keys];
  while (stack.length > 0) {
    const key = stack.pop()!;
    if (out.has(key)) continue;
    out.add(key);
    const slash = key.indexOf("/");
    const c = key.slice(0, slash) as CollectionName;
    const id = key.slice(slash + 1);
    for (const d of docs) {
      const e = entityOf(d, c, id);
      if (!e) continue;
      // Being on the same storey is not a shared fact: every wall of a storey refers to it. What is shared is the storey's heights: its two datums, so a
      // changed datum meets whatever either side did on a storey standing on it.
      for (const [rc, rid] of [...refsOf(c, e), ...placeRefs(d, c, id)]) {
        if (rc !== "storeys") stack.push(`${rc}/${rid}`);
        else {
          const st = entityOf(d, "storeys", rid) as { floor: string; top: string } | undefined;
          if (st) stack.push(`datums/${st.floor}`, `datums/${st.top}`);
        }
      }
      break;
    }
  }
  return out;
}

// ---- Invalidation ------------------------------------------------------------------------------------------------------

/**
 * What a patch makes out of date, as keys of derived products. This is the map the incremental compiler (PLAN D3) reads: it
 * rebuilds only these. A product is named `<kind>/<id>`:
 *   faces/<storey>   the rooms found in a storey's walls
 *   solid/<wall>     the wall's solid, with its openings cut
 *   join/<node>      the cap where the walls at a corner meet (the corner's points are worked out from every wall that ends there)
 *   roof/<id>        a roof's planes and gable crowns (the crowns stop where the floor above covers them)
 *   stairwell/<id>   a stair's flights and the hole above it
 *   floor/<storey>   the floor plate of a storey (the faces with a floor: not the footprint of a void that rises from below)
 *   labels/<storey>  what the spaces of a storey are called and for (name, use, intent): the small product a reader that writes names reads, so that a rename rebuilds no plate
 *   void/<space>     a void's two footprints and the relation between them (checked from both storeys, as a stair's are)
 *   run/<id>         a pipe's route and fall
 *   post/<id>        a post's solid (its place and section, from the floor of its storey up to its head)
 *   fixture/<id>     a plumbing fixture's product: its kind, place, turn, the floor of its storey and the space it stands in (v1.6.1)
 *   furniture/<id>   a piece of furniture's solid (its kind, place, turn, size and elevation, on the floor of its storey)
 *   finishes/<storey> every finish of a storey as it is painted: the surfaces of its spaces, walls, openings, roofs and objects, found from the walls and spaces they sit on
 *   beam/<id>        a beam's solid, with its seats on what it rests on (the walls', posts' and beams' places and sections, and the storey's top)
 *   adapter/engine   today's derived engine shape. This is the adapter's product, not a compiler product: the step 5 compiler ignores it.
 * What a space is called, what it is for (`use`) and its floor finish invalidate no geometric key: they reach `labels/<storey>` (as does a space made or ended). Its `intent`, `span` and `spanAnchor` do reach geometry: they decide what the roof
 * covers and where the floor is, so they reach `roof/<id>` and `floor/<storey>` for its own storey and the storey it stands up into (both before and after), and the
 * `void/<space>` key. A change to the walls or corners of a storey reaches its roof, its floor and every void that touches it, from either storey.
 *
 * Neighbours (the first rules are the step 5 compiler's, which measured the gaps on 13 real edits: 66 of 93 changed products were missed without them; the rest were found by the random-walk proof in
 * `invalidation.test.ts`, which compares full compiles. The claim is completeness, not tightness: a key may be announced that did not change, never the other way):
 *  1. A corner that moves reaches the solid of every wall that ends in it and the join cap there; the walls turn, so the joins and solids at their far ends change too (two hops).
 *  2. A wall's solid depends on every wall at its corners (the points are worked out from all of them): a wall that changes, or a wall type that does, reaches the solids and the joins
 *     at both ends of every wall it touches (two hops).
 *  3. A wall made, removed, given other ends or another kind (wall, half wall, guard) changes which loops the walls close and which side of each is inside, and that runs the length of the walls:
 *     it reaches every solid and join of the whole connected part of the storey's wall graph, as it was and as it is.
 *  4. A datum reaches the solids and joins of the storeys that stand on it, and of any storey whose top or floor is at the same height (a wall stops under the slab above). A storey made, removed or
 *     moved to other datums reaches the storeys at its heights the same way.
 *  5. An opening reaches the stairwells of the storeys round it (the stair turns its feet towards the doors); a stairwell reaches the floor above it (its hole is a hole of that plate).
 *  6. A solid that is rebuilt rebuilds the rooms of its storey (they are drawn from the same end points).
 *  8. Finishes and furniture (v1.5). A finish put on, changed or taken off anything reaches `finishes/<storey>` of the thing's storey (an opening's is its wall's); so does any change to the walls or
 *     corners of the storey (a room's walls and a wall's faces are found from them), and any space made, ended or changed (a room cut from another inherits its finishes). A piece of furniture
 *     reaches `furniture/<id>`, and a storey whose heights change reaches the furniture on its floor.
 *  7. Members (v1.4). What rests on something is reached through the reference: a changed post reaches `post/<id>` and the beams on it, a changed beam `beam/<id>` and the beams on it, and a
 *     rebuilt wall solid the beams that rest on that wall; a beam on a beam sits on its depth, so the chain is followed to its end. A storey whose heights change reaches its posts (and the
 *     posts that pass through it) and its beams.
 */
export function invalidated(after: Doc, before: Doc, patch: Patch): Set<string> {
  const out = new Set<string>();
  const geometric = new Set<string>();
  const storeysOfSpace = new Set<string>();
  const docs = [after, before];
  const wallsAt = (node: string): string[] => {
    const ids = new Set<string>();
    for (const d of docs) for (const w of Object.values(d.walls)) if (w.a === node || w.b === node) ids.add(w.id);
    return [...ids];
  };
  const nodesOf = (wall: string): string[] => {
    const ids = new Set<string>();
    for (const d of docs) {
      const w = d.walls[wall];
      if (w) ids.add(w.a).add(w.b);
    }
    return [...ids];
  };
  /** A corner changed: its cap, and the solid of every wall that ends in it. */
  const touchNode = (node: string): void => {
    out.add(`join/${node}`);
    for (const w of wallsAt(node)) out.add(`solid/${w}`);
  };
  /** Every corner joined to this one by walls, in either document: the whole connected part of the storey's wall graph. */
  const reachableNodes = (start: string): Set<string> => {
    const seen = new Set([start]);
    const queue = [start];
    for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
      for (const w of wallsAt(n)) for (const m of nodesOf(w)) if (!seen.has(m)) { seen.add(m); queue.push(m); }
    }
    return seen;
  };
  const storeyOfWall = (wall: string): string | undefined => (after.walls[wall] ?? before.walls[wall])?.storey;
  /** Whatever stands on a storey: all its walls' solids, and the corners they end in. */
  const touchStorey = (storey: string): void => {
    for (const d of docs) for (const w of Object.values(d.walls)) if (w.storey === storey) { out.add(`solid/${w.id}`); for (const n of nodesOf(w.id)) touchNode(n); }
    // (7) its posts, the posts that pass through it, and its beams.
    for (const d of docs) {
      for (const p of Object.values(d.posts)) if (p.storey === storey || postStoreys(d, p).includes(storey as StoreyId)) out.add(`post/${p.id}`);
      for (const b of Object.values(d.beams)) if (b.storey === storey) beam(b.id);
      // (8) the furniture standing on its floor.
      for (const f of Object.values(d.furnishings)) if (f.storey === storey) out.add(`furniture/${f.id}`);
      for (const f of Object.values(d.fixtures)) if (f.storey === storey) out.add(`fixture/${f.id}`);
      for (const r of Object.values(d.runs)) if (runStorey(d, r) === storey) { out.add(`run/${r.id}`); for (const t of tapsOf(d, r.id)) out.add(`run/${t}`); }
      for (const f of Object.values(d.fittings)) if (f.storey === storey) out.add(`fitting/${f.id}`);
      for (const l of Object.values(d.lines)) if (l.storey === storey) out.add(`line/${l.id}`);
    }
  };
  const rests = [restingOn(after), restingOn(before)];
  /** A beam is rebuilt, and so is every beam that rests on it. */
  const seated = new Set<string>();
  const beam = (id: string): void => {
    out.add(`beam/${id}`);
    for (const index of rests) for (const b of restingChain(index, `beam:${id}`)) out.add(`beam/${b}`);
    // a post stands up to the beams it carries, and a beam on a post that a deeper one shares has no seat on it: the posts it rests on, and the beams on those, are settled again
    for (const d of docs) for (const s of d.beams[id]?.supports ?? []) if ("post" in s && !seated.has(s.post)) {
      seated.add(s.post);
      out.add(`post/${s.post}`);
      supporting(`post:${s.post}`);
    }
  };
  /** Something a beam rests on is rebuilt: the beams on it, and the beams on those. */
  const supporting = (key: string): void => {
    for (const index of rests) for (const b of index.get(key) ?? []) beam(b);
  };
  const storeyOf = (c: CollectionName, id: string): StoreyId | undefined => {
    const e = (entityOf(after, c, id) ?? entityOf(before, c, id)) as { storey?: StoreyId; wall?: string } | undefined;
    if (!e) return undefined;
    if (c === "openings" && e.wall) return ((entityOf(after, "walls", e.wall) ?? entityOf(before, "walls", e.wall)) as { storey: StoreyId } | undefined)?.storey;
    return e.storey;
  };
  for (const ch of patch) {
    const storey = storeyOf(ch.c, ch.id);
    // (8) a finish put on, changed or taken off anything: the finishes of its storey.
    const finishesOf = (v: unknown): string => JSON.stringify((v as { finishes?: unknown } | null)?.finishes ?? null);
    if (storey && finishesOf(ch.before) !== finishesOf(ch.after)) out.add(`finishes/${storey}`);
    switch (ch.c) {
      case "nodes":
      case "walls": {
        if (storey) geometric.add(storey);
        if (ch.c === "walls") {
          out.add(`solid/${ch.id}`);
          const was = ch.before as { a: string; b: string; role: { kind: string } } | null;
          const now = ch.after as { a: string; b: string; role: { kind: string } } | null;
          if (!was || !now || was.a !== now.a || was.b !== now.b || was.role.kind !== now.role.kind) {
            // A wall made, removed, given other ends or another kind (a wall, a half wall, a guard) changes which loops the walls close and which side of each is inside, and that
            // runs along the walls: all the walls and corners joined to it, on either side of it, as they were and as they are.
            for (const n of nodesOf(ch.id)) for (const m of reachableNodes(n)) touchNode(m);
          } else {
            // (2) the points at both its corners are worked out from every wall that ends there, and (as for a moved corner) the walls there turn their far ends too.
            for (const n of nodesOf(ch.id)) {
              touchNode(n);
              for (const w of wallsAt(n)) for (const far of nodesOf(w)) touchNode(far);
            }
          }
        } else {
          // (1) the walls at a moved corner turn, so the joins at their far ends change as well.
          touchNode(ch.id);
          for (const w of wallsAt(ch.id)) for (const far of nodesOf(w)) touchNode(far);
        }
        break;
      }
      case "storeys": {
        // (3) a storey made, removed or moved to other datums: the storey below it stops under its slab, and the storey itself stands on other heights.
        geometric.add(ch.id);
        touchStorey(ch.id);
        for (const d of docs) {
          const elevation = (id: string): number | undefined => d.datums[id]?.elevation;
          for (const row of [ch.before, ch.after] as ({ floor: string; top: string } | null)[]) {
            if (!row) continue;
            const levels = [elevation(row.floor), elevation(row.top)];
            for (const s of Object.values(d.storeys)) if (levels.includes(elevation(s.top)) || levels.includes(elevation(s.floor))) touchStorey(s.id);
          }
        }
        break;
      }
      case "openings": {
        const wall = ((ch.after ?? ch.before) as { wall: string }).wall;
        out.add(`solid/${wall}`);
        // (4) the stairs of the storey turn their feet towards the doors round them.
        const st = storeyOfWall(wall);
        // (8) where an opening is on its wall is part of how the wall's faces are finished.
        if (st) out.add(`finishes/${st}`);
        if (st) for (const d of docs) for (const k of Object.values(d.stairs)) if (d.spaces[k.lowerSpace]?.storey === st || d.spaces[k.upperSpace]?.storey === st) out.add(`stairwell/${k.id}`);
        break;
      }
      case "wallTypes":
        for (const w of Object.values(after.walls)) if (w.type === ch.id) { geometric.add(w.storey); out.add(`solid/${w.id}`); }
        // (2) and so does every wall of the type, at both of its corners.
        for (const d of docs) for (const w of Object.values(d.walls)) if (w.type === ch.id) for (const n of nodesOf(w.id)) touchNode(n);
        break;
      case "spaces":
      case "retired": {
        const was = ch.before as Space | null;
        const now = ch.after as Space | null;
        const same = was && now && was.intent === now.intent && was.span === now.span && was.spanAnchor?.x === now.spanAnchor?.x && was.spanAnchor?.y === now.spanAnchor?.y;
        // What the spaces of the storey are called and for: the labels, whatever changed (a name, a use, an intent, a space made or ended).
        // (a space that rises through the storey above is read there too)
        // (a space made or ended, or one that stands elsewhere or is meant otherwise, changes where its walls' finishes go)
        if (!was || !now || was.anchor.x !== now.anchor.x || was.anchor.y !== now.anchor.y || was.intent !== now.intent) for (const sp of [was, now]) if (sp) out.add(`finishes/${sp.storey}`);
        for (const sp of [was, now]) if (sp) { out.add(`labels/${sp.storey}`); if (sp.span) out.add(`labels/${sp.span}`); }
        // Made or ended spaces change what is covered and what has a floor; so does a changed intent or void. A name, a use or a finish does not.
        if (ch.c === "spaces" && !same) {
          for (const sp of [was, now]) {
            if (!sp) continue;
            storeysOfSpace.add(sp.storey);
            if (sp.span) storeysOfSpace.add(sp.span);
            if (sp.span || sp.intent === "void") out.add(`void/${sp.id}`);
          }
        }
        break;
      }
      case "datums":
        for (const s of Object.values(after.storeys)) if (s.floor === ch.id || s.top === ch.id) geometric.add(s.id);
        // (3) the heights of every wall on a storey that stands on it, and of the walls that stop under the slab at its height.
        for (const d of docs) {
          const at = (id: string): number | undefined => d.datums[id]?.elevation;
          const level = at(ch.id);
          for (const s of Object.values(d.storeys)) {
            const stands = s.floor === ch.id || s.top === ch.id;
            const sameHeight = level !== undefined && (at(s.top) === level || at(s.floor) === level);
            if (stands || sameHeight) touchStorey(s.id);
          }
        }
        for (const k of Object.values(after.stairs)) if (k.lower === ch.id || k.upper === ch.id) out.add(`stairwell/${k.id}`);
        break;
      case "furnishings":
        out.add(`furniture/${ch.id}`);
        break;
      // v1.6: a fitting and a line are products when the compiler draws them (it does not yet); a circuit, a zone and the house's own record are read by the ledger, not drawn.
      case "fittings":
        out.add(`fitting/${ch.id}`);
        break;
      case "lines":
        out.add(`line/${ch.id}`);
        break;
      case "posts":
        out.add(`post/${ch.id}`);
        supporting(`post:${ch.id}`);
        break;
      case "beams":
        beam(ch.id);
        break;
      case "roofs":
        out.add(`roof/${ch.id}`);
        break;
      case "stairs":
        out.add(`stairwell/${ch.id}`);
        break;
      case "fixtures":
      case "stacks":
      case "runs":
        // a fixture added, moved, turned, retyped or removed is its own product (v1.6.1)
        if (ch.c === "fixtures") out.add(`fixture/${ch.id}`);
        // a pipe is out of date when anything it ends at changes (a fixture, a stack, a pipe it taps), as it was and as it is, and so is every pipe that taps it, to the end (v1.7)
        for (const d of docs) {
          for (const r of Object.values(d.runs)) {
            const at = (e: RunEnd): boolean => (ch.c === "fixtures" && "fixture" in e && e.fixture === ch.id) || (ch.c === "stacks" && "stack" in e && e.stack === ch.id) || (ch.c === "runs" && "run" in e && e.run === ch.id);
            if (at(r.from) || at(r.to)) {
              out.add(`run/${r.id}`);
              for (const t of tapsOf(d, r.id)) out.add(`run/${t}`);
            }
          }
          if (ch.c === "runs") for (const t of tapsOf(d, ch.id)) out.add(`run/${t}`);
        }
        if (ch.c === "runs") out.add(`run/${ch.id}`);
        break;
      default:
        break;
    }
  }
  // a fixture stands in a space: when the spaces of its storey change (a room cut, joined, ended, reshaped) or its walls do (a wall moved: the face it stands in is another, or none), its product is out of date
  for (const storey of new Set([...storeysOfSpace, ...geometric])) {
    for (const d of docs) for (const f of Object.values(d.fixtures)) if (f.storey === storey) out.add(`fixture/${f.id}`);
  }
  for (const storey of storeysOfSpace) {
    out.add(`floor/${storey}`);
    for (const r of Object.values(after.roofs)) if (r.storey === storey) out.add(`roof/${r.id}`);
  }
  for (const storey of geometric) {
    out.add(`faces/${storey}`);
    out.add(`finishes/${storey}`);
    out.add(`floor/${storey}`);
    for (const sp of Object.values(after.spaces)) if (sp.span && (sp.storey === storey || sp.span === storey)) out.add(`void/${sp.id}`);
    for (const r of Object.values(after.roofs)) if (r.storey === storey) out.add(`roof/${r.id}`);
    for (const k of Object.values(after.stairs)) {
      const lo = after.spaces[k.lowerSpace];
      const up = after.spaces[k.upperSpace];
      if (lo?.storey === storey || up?.storey === storey) out.add(`stairwell/${k.id}`);
    }
    for (const d of docs) for (const r of Object.values(d.runs)) if (runStorey(d, r) === storey || [r.from, r.to].some((e) => "fixture" in e && d.fixtures[e.fixture]?.storey === storey)) { out.add(`run/${r.id}`); for (const t of tapsOf(d, r.id)) out.add(`run/${t}`); }
  }
  // (4) a stair that is rebuilt rebuilds the floor above it: its hole is a hole of that plate.
  for (const k of [...out]) {
    if (!k.startsWith("stairwell/")) continue;
    for (const d of docs) {
      const stair = d.stairs[k.slice("stairwell/".length)];
      const up = stair && d.spaces[stair.upperSpace];
      if (up) out.add(`floor/${up.storey}`);
    }
  }
  // A floor can cover or uncover a gable crown on the storey below. Match by elevation, just as the compiler does.
  for (const d of docs) {
    const floorHeights = new Set<number>();
    for (const storey of Object.values(d.storeys)) {
      const floor = d.datums[storey.floor];
      if (floor && out.has(`floor/${storey.id}`)) floorHeights.add(floor.elevation);
    }
    if (floorHeights.size === 0) continue;
    for (const roof of Object.values(d.roofs)) {
      const storey = d.storeys[roof.storey];
      const plate = storey && d.datums[storey.top];
      if (plate && floorHeights.has(plate.elevation)) out.add(`roof/${roof.id}`);
    }
  }
  // (7) a wall whose solid is rebuilt: the beams that rest on it.
  for (const k of [...out]) if (k.startsWith("solid/")) supporting(`wall:${k.slice("solid/".length)}`);
  // (5) a solid that is rebuilt rebuilds the rooms of its storey: they are drawn from the same end points.
  for (const k of [...out]) {
    if (!k.startsWith("solid/")) continue;
    const st = storeyOfWall(k.slice("solid/".length));
    if (st) out.add(`faces/${st}`);
  }
  if (out.size > 0 || patch.some((ch) => ch.c === "spaces" || ch.c === "retired")) out.add("adapter/engine");
  return out;
}
