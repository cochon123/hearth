/**
 * Structure, as the model holds it (contract v1.4): posts, beams, and what rests on what. Pure functions of a document, read by the checks, the operations, the invalidation map and
 * the adapter. Nothing here is stored: whether a wall carries a load is worked out from what rests on it.
 */
import { dist, projectOnSegment, properCross, type P } from "./geometry";
import { VALIDITY } from "./tolerances";
import { furnishInputs } from "./furnish";
import { SPAN_LIMITS, spanWalls, type SpanLimits } from "./span";
import { exteriorWalls } from "./runs";
import { supportKey, type Beam, type Doc, type Post, type StoreyId, type Support, type Wall } from "./schema/shapes";

/** A support seen from above: a segment with a half width (a post is a segment of no length). */
export interface Thick {
  a: P;
  b: P;
  half: number;
}

export function thickOf(doc: Doc, s: Support): Thick | undefined {
  if ("wall" in s) {
    const w = doc.walls[s.wall];
    const a = w && doc.nodes[w.a];
    const b = w && doc.nodes[w.b];
    const t = w && doc.wallTypes[w.type];
    return w && a && b && t ? { a: a.at, b: b.at, half: t.thickness / 2 } : undefined;
  }
  if ("post" in s) {
    const p = doc.posts[s.post];
    return p ? { a: p.at, b: p.at, half: p.size / 2 } : undefined;
  }
  const q = doc.beams[s.beam];
  return q ? { a: q.a, b: q.b, half: q.width / 2 } : undefined;
}

/** The distance between two segments: nothing if they cross, else the least of the four end-to-segment distances. */
export function segmentDistance(a: P, b: P, c: P, d: P): number {
  if (properCross(a, b, c, d)) return 0;
  return Math.min(projectOnSegment(a, c, d).distance, projectOnSegment(b, c, d).distance, projectOnSegment(c, a, b).distance, projectOnSegment(d, a, b).distance);
}

/** Where a beam meets a support: under its first end, under its second end, or somewhere along its length (the last includes the first two). */
export interface Bearing {
  a: boolean;
  b: boolean;
  line: boolean;
}

export function bearing(doc: Doc, beam: Pick<Beam, "a" | "b" | "width">, s: Support): Bearing | undefined {
  const t = thickOf(doc, s);
  if (!t) return undefined;
  const reach = t.half + VALIDITY.bearingSlack;
  const a = projectOnSegment(beam.a, t.a, t.b).distance <= reach;
  const b = projectOnSegment(beam.b, t.a, t.b).distance <= reach;
  const line = a || b || segmentDistance(beam.a, beam.b, t.a, t.b) <= reach + beam.width / 2;
  return { a, b, line };
}

export const beamLength = (b: Pick<Beam, "a" | "b">): number => dist(b.a, b.b);

/** The elevation of a datum, or undefined. */
const elevation = (doc: Doc, datum: string): number | undefined => doc.datums[datum]?.elevation;

/** The storeys a post stands in: its own, and every storey above it that it reaches the top of or passes through (between its floor and its head). */
export function postStoreys(doc: Doc, post: Post): StoreyId[] {
  const own = doc.storeys[post.storey];
  const from = own && elevation(doc, own.floor);
  const to = elevation(doc, post.to);
  if (!own || from === undefined || to === undefined) return [];
  return Object.values(doc.storeys)
    .filter((s) => {
      const f = elevation(doc, s.floor);
      const t = elevation(doc, s.top);
      return s.id === post.storey || (f !== undefined && t !== undefined && f >= from && t <= to);
    })
    .map((s) => s.id)
    .sort();
}

/** A beam rests on something on its own storey: a wall of it, a beam of it, or a post that stands in it. */
export function supportStorey(doc: Doc, s: Support): readonly StoreyId[] {
  if ("wall" in s) return doc.walls[s.wall] ? [doc.walls[s.wall]!.storey] : [];
  if ("beam" in s) return doc.beams[s.beam] ? [doc.beams[s.beam]!.storey] : [];
  const p = doc.posts[s.post];
  return p ? postStoreys(doc, p) : [];
}

/** `wall:id`, `post:id` or `beam:id` to the beams that rest on it, from the document as it is. */
export function restingOn(doc: Doc): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const b of Object.values(doc.beams)) {
    for (const s of b.supports) {
      const k = supportKey(s);
      const list = out.get(k);
      if (list) list.push(b.id);
      else out.set(k, [b.id]);
    }
  }
  for (const list of out.values()) list.sort();
  return out;
}

/** The beams that rest on a support, and (the beams that rest on those, and so on) the ones that rest on them. */
export function restingChain(index: Map<string, string[]>, start: string): string[] {
  const seen = new Set<string>();
  const stack = [start];
  for (let k = stack.pop(); k !== undefined; k = stack.pop()) {
    for (const id of index.get(k) ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(`beam:${id}`);
    }
  }
  return [...seen].sort();
}

/** A cycle of beams resting on each other: the first beam found on one, or undefined. */
export function beamCycle(doc: Doc, from: readonly string[] = Object.keys(doc.beams)): string | undefined {
  const done = new Set<string>();
  const visit = (id: string, path: Set<string>): string | undefined => {
    if (path.has(id)) return id;
    if (done.has(id)) return undefined;
    const b = doc.beams[id];
    if (!b) return undefined;
    path.add(id);
    for (const s of b.supports) if ("beam" in s) {
      const hit = visit(s.beam, path);
      if (hit) return hit;
    }
    path.delete(id);
    done.add(id);
    return undefined;
  };
  for (const id of [...from].sort()) {
    const hit = visit(id, new Set());
    if (hit) return hit;
  }
  return undefined;
}

/**
 * The walls of the outside, found each time: a wall with nothing enclosed on one side, and the walls round a space that is open to the sky (a courtyard: roof and floor edges rest on those too).
 * The first argument of `bearingWalls`.
 */
export function outsideWalls(doc: Doc): Set<string> {
  return exteriorWalls(doc);
}

/**
 * The walls that carry a load, found and not stored: a wall of the outside (roof and floor edges rest on the outside walls of any house; `outside` is the caller's, because what is
 * outside is the faces'), a wall a beam rests on, and a wall **under a load**: under a wall of the storey above that itself carries one, or under a post of the storey above.
 *
 * A wall above that carries nothing (a partition of the upper floor) puts nothing on the wall under it: its weight goes into the floor, which the joists carry. So the stacking follows the
 * load down: a wall bears when what stands on it bears, storey by storey from the top, until nothing more is added. (The first version counted any wall above, and greyed or blackened
 * walls by where partitions happened to line up: on the bench house b02-family two ground-floor partitions under two upper partitions were taken for bearing.)
 *
 * And a wall **promoted to hold a span** (span.ts): a full wall that, being a support, shortens a floor or roof that would otherwise reach further than it may (4.5 m for a floor joist) is
 * bearing too, by the same rule today's analysis uses; it is found each time, from the rooms and what already bears, and stored nowhere. A wall promoted on an upper storey is a load for the
 * storey below it, so the stacking is settled again after it. `limits` null leaves the span rule out (what step 5's first compiler read).
 */
export function bearingWalls(doc: Doc, outside: ReadonlySet<string> = new Set(), limits: SpanLimits | null = SPAN_LIMITS): Set<string> {
  const out = new Set<string>(outside);
  for (const b of Object.values(doc.beams)) for (const s of b.supports) if ("wall" in s) out.add(s.wall);
  const byStorey = new Map<string, Wall[]>();
  for (const w of Object.values(doc.walls)) byStorey.set(w.storey, [...(byStorey.get(w.storey) ?? []), w]);
  // What stands on what: a wall (or a post) of a storey over a wall of the storey under it (that storey's top is this one's floor): the centrelines lie on each other within the thicker half.
  const standingOn: { over: string | null; under: string }[] = [];
  for (const upper of Object.values(doc.storeys)) {
    const below = Object.values(doc.storeys).filter((s) => s.top === upper.floor || (elevation(doc, s.top) !== undefined && elevation(doc, s.top) === elevation(doc, upper.floor)));
    for (const lowerStorey of below) {
      const unders = (byStorey.get(lowerStorey.id) ?? []).filter((w) => w.role.kind === "wall");
      for (const over of byStorey.get(upper.id) ?? []) {
        if (over.role.kind !== "wall") continue;
        const o = thickOf(doc, { wall: over.id });
        if (!o) continue;
        for (const under of unders) {
          const u = thickOf(doc, { wall: under.id });
          if (!u) continue;
          const mid = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
          if (projectOnSegment(o.a, u.a, u.b).distance <= u.half && projectOnSegment(o.b, u.a, u.b).distance <= u.half && projectOnSegment(mid, u.a, u.b).distance <= u.half) standingOn.push({ over: over.id, under: under.id });
        }
      }
      // a post of the storey above is a load wherever it stands
      for (const post of Object.values(doc.posts)) {
        if (post.storey !== upper.id) continue;
        for (const under of unders) {
          const u = thickOf(doc, { wall: under.id });
          if (u && projectOnSegment(post.at, u.a, u.b).distance <= u.half) standingOn.push({ over: null, under: under.id });
        }
      }
    }
  }
  // the load goes down: until nothing more is added (a stack of storeys settles in as many rounds as it has storeys)
  const settle = (from: Set<string>): Set<string> => {
    const set = new Set(from);
    for (let changed = true; changed; ) {
      changed = false;
      for (const s of standingOn) {
        if (set.has(s.under) || (s.over !== null && !set.has(s.over))) continue;
        set.add(s.under);
        changed = true;
      }
    }
    return set;
  };
  const base = settle(out);
  if (!limits) return base;
  const promoted = spanWalls(doc, base, outside, settle, limits);
  return settle(new Set([...base, ...promoted]));
}

/**
 * What a compiler reads to make each member's solid, as canonical text per product key (`post/<id>`, `beam/<id>`). It is the dependence the invalidation map is held to: when this
 * text differs between two documents (or a member is made or gone), the key must be announced for the patch between them. A post is its place, section and material, the heights
 * of its foot and head, and the beams that rest on it (it stands up to the underside of the deepest, which fills the top of its storey, and a shallower one is then clear of it). A beam is its ends, section and material, the top of its storey, and, for each thing it rests on, that thing as it stands (a wall's centreline and
 * thickness, a post's place and section, another beam all over again: it sits on that beam's depth, and that beam on its own supports).
 */
export function memberInputs(doc: Doc): Map<string, string> {
  const out = new Map<string, string>();
  const level = (datum: string): number | null => doc.datums[datum]?.elevation ?? null;
  const supportInput = (s: Support, seen: Set<string>): unknown => {
    if ("wall" in s) {
      const t = thickOf(doc, s);
      const w = doc.walls[s.wall];
      return t && w ? { wall: s.wall, a: t.a, b: t.b, half: t.half, role: w.role.kind } : { wall: s.wall, gone: true };
    }
    if ("post" in s) {
      const p = doc.posts[s.post];
      return p ? { post: s.post, at: p.at, size: p.size, ...postStands(p), carries: carried(p.id) } : { post: s.post, gone: true };
    }
    return beamInput(s.beam, seen);
  };
  const postStands = (p: Post): { from: number | null; to: number | null } => {
    const storey = doc.storeys[p.storey];
    return { from: storey ? level(storey.floor) : null, to: level(p.to) };
  };
  /** The beams that rest on a post, as far as they decide how far it stands (they hang from the top of their storey): the post is settled with them, so are the beams that share it. */
  const carried = (post: string): unknown[] => Object.values(doc.beams).filter((b) => b.supports.some((s) => "post" in s && s.post === post)).sort((x, y) => (x.id < y.id ? -1 : 1))
    .map((b) => ({ beam: b.id, a: b.a, b: b.b, width: b.width, depth: b.depth, top: doc.storeys[b.storey] ? level(doc.storeys[b.storey]!.top) : null }));
  const beamInput = (id: string, seen: Set<string>): unknown => {
    const b = doc.beams[id];
    if (!b) return { beam: id, gone: true };
    if (seen.has(id)) return { beam: id, loop: true };
    const next = new Set(seen).add(id);
    const storey = doc.storeys[b.storey];
    return { beam: id, a: b.a, b: b.b, width: b.width, depth: b.depth, material: b.material, top: storey ? level(storey.top) : null, on: b.supports.map((s) => supportInput(s, next)) };
  };
  for (const p of Object.values(doc.posts)) {
    const storey = doc.storeys[p.storey];
    out.set(`post/${p.id}`, JSON.stringify({ at: p.at, size: p.size, material: p.material, from: storey ? level(storey.floor) : null, to: level(p.to), carries: carried(p.id) }));
  }
  for (const b of Object.values(doc.beams)) out.set(`beam/${b.id}`, JSON.stringify(beamInput(b.id, new Set())));
  // Furniture and finishes (v1.5).
  for (const [k, v] of furnishInputs(doc)) out.set(k, v);
  return out;
}

/** The member products (posts, beams, furniture and the finishes of each storey) whose inputs differ between two documents, made or gone included. */
export function changedMembers(before: Doc, after: Doc): Set<string> {
  const a = memberInputs(before);
  const b = memberInputs(after);
  const out = new Set<string>();
  for (const [k, v] of b) if (a.get(k) !== v) out.add(k);
  for (const k of a.keys()) if (!b.has(k)) out.add(k);
  return out;
}
