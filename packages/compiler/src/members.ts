/**
 * Posts and beams as products (model contract v1.4): `post/<id>` and `beam/<id>`, each a solid, and, for a beam, the **bearing** it has on what it rests on, measured.
 *
 * A post stands on the floor of its storey and reaches the datum it is given; its solid is its square section between the two. A beam runs between its two ends at the top of its storey,
 * its section `width` by `depth` hanging from there. What a beam rests on is named, not placed (`supports`: walls, posts, beams); here each support is put where it stands, as a plan
 * footprint (a wall: its centreline with its half thickness; a post: its square; a beam: its section), and the beam's axis is clipped to it. Each such stretch is a **seat**: the
 * distance along the beam from where it starts to where it ends, and how long it is. A seat that reaches an end of the beam is that end's bearing; one in the middle of the beam
 * is a support it passes over. The length is measured, never typed: a smaller or larger wall, a moved post, changes it.
 *
 * Everything here is read from what the model says a member depends on (`memberInputs`): the member's own fields, its storey's heights, and each support as it stands.
 */
import type { Beam, Doc, Post } from "@hearth/model";
import { area2, pt } from "./geom";
import type { BeamSolid, Pt, PostSolid, Ring, Seat } from "./types";

const elevation = (doc: Doc, datum: string): number | undefined => doc.datums[datum]?.elevation;

const ccw = (ring: Ring): Ring => (area2(ring) < 0 ? [...ring].reverse() : ring);

/** A section of width `2 * half` along a segment, as a plan ring. */
function strip(a: Pt, b: Pt, half: number): Ring {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len === 0) return ccw([pt(a.x - half, a.y - half), pt(a.x + half, a.y - half), pt(a.x + half, a.y + half), pt(a.x - half, a.y + half)]);
  const nx = (-(b.y - a.y) / len) * half;
  const ny = ((b.x - a.x) / len) * half;
  return ccw([pt(a.x + nx, a.y + ny), pt(b.x + nx, b.y + ny), pt(b.x - nx, b.y - ny), pt(a.x - nx, a.y - ny)]);
}

export function compilePost(doc: Doc, post: Post): PostSolid | undefined {
  const storey = doc.storeys[post.storey];
  const z0 = storey && elevation(doc, storey.floor);
  const z1 = elevation(doc, post.to);
  if (!storey || z0 === undefined || z1 === undefined) return undefined;
  const h = post.size / 2;
  const ring = ccw([pt(post.at.x - h, post.at.y - h), pt(post.at.x + h, post.at.y - h), pt(post.at.x + h, post.at.y + h), pt(post.at.x - h, post.at.y + h)]);
  return { id: `post/${post.id}`, key: `post/${post.id}`, source: [`posts/${post.id}`], post: post.id, storey: post.storey, at: post.at, size: post.size, material: post.material, ring, z0, z1, head: z1 };
}

/** The longest seat at each end: the bearing length there (0: nothing under that end). */
function bearingOf(seats: readonly Seat[]): { a: number; b: number } {
  const at = (end: "a" | "b"): number => seats.filter((x) => x.end === end).reduce((m, x) => Math.max(m, x.length), 0);
  return { a: at("a"), b: at("b") };
}

/**
 * Posts and the beams they carry, settled together once, for everything that reads the building. A post that carries a beam stands up to the underside of that beam, not to the storey's top,
 * which the beam fills: its `head` is that length, the one length the picture, the takeoff, the schedules and the checks all read. Where beams of different depths share a post it stands to the
 * deepest, and a shallower beam is then clear of it. Its seat on the post stays (it is over it in plan, and the checks say how far short the post stops), but it bears nothing there: its
 * `bearing` leaves that seat out. The post is never stretched through the other beam to hide the gap.
 */
export function seatMembers(posts: readonly PostSolid[], beams: readonly BeamSolid[]): { posts: PostSolid[]; beams: BeamSolid[] } {
  const heads = new Map<string, number>();
  const byKey = new Map(posts.map((p) => [`post:${p.post}`, p]));
  for (const beam of beams) for (const seat of beam.seats) {
    const post = byKey.get(seat.support);
    if (post && seat.length > 0 && post.z0 < beam.z0 && beam.z0 < post.z1 && post.z1 <= beam.z1) heads.set(post.key, Math.min(heads.get(post.key) ?? post.z1, beam.z0));
  }
  const stands = posts.map((p) => (heads.has(p.key) ? { ...p, head: heads.get(p.key)! } : p));
  const head = new Map(stands.map((p) => [`post:${p.post}`, p.head]));
  return {
    posts: stands,
    beams: beams.map((beam) => {
      const touching = beam.seats.filter((seat) => (head.get(seat.support) ?? Infinity) >= beam.z0);
      return touching.length === beam.seats.length ? beam : { ...beam, bearing: bearingOf(touching) };
    }),
  };
}

/** The footprint of a support as it stands, for the clip: a convex plan ring, and the depth it has where it is a beam (a beam on a beam rests on that beam's depth). */
function footprint(doc: Doc, key: string): { ring: Ring; depth: number | null } | undefined {
  const [kind, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (kind === "wall") {
    const w = doc.walls[id];
    const a = w && doc.nodes[w.a];
    const b = w && doc.nodes[w.b];
    const t = w && doc.wallTypes[w.type];
    return w && a && b && t ? { ring: strip(a.at, b.at, t.thickness / 2), depth: null } : undefined;
  }
  if (kind === "post") {
    const p = doc.posts[id];
    return p ? { ring: strip(p.at, p.at, p.size / 2), depth: null } : undefined;
  }
  const q = doc.beams[id];
  return q ? { ring: strip(q.a, q.b, q.width / 2), depth: q.depth } : undefined;
}

/** The stretch of a segment inside a convex ring (counter-clockwise), as parameters from 0 to 1, or null. Cyrus-Beck, in doubles. */
function clip(a: Pt, b: Pt, ring: Ring): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    // the inside is to the left of p -> q
    const ex = q.x - p.x;
    const ey = q.y - p.y;
    const num = ex * (a.y - p.y) - ey * (a.x - p.x);
    const den = ex * dy - ey * dx;
    if (den === 0) {
      if (num < 0) return null;
      continue;
    }
    const t = -num / den;
    if (den > 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return null;
  }
  return [t0, t1];
}

export function compileBeam(doc: Doc, beam: Beam, slack: number): BeamSolid | undefined {
  const storey = doc.storeys[beam.storey];
  const top = storey && elevation(doc, storey.top);
  if (!storey || top === undefined) return undefined;
  const length = Math.round(Math.hypot(beam.b.x - beam.a.x, beam.b.y - beam.a.y));
  const seats: Seat[] = [];
  for (const s of beam.supports) {
    const key = "wall" in s ? `wall:${s.wall}` : "post" in s ? `post:${s.post}` : `beam:${s.beam}`;
    const f = footprint(doc, key);
    if (!f) continue;
    const c = clip(beam.a, beam.b, f.ring);
    if (!c) continue;
    const from = Math.round(c[0] * length);
    const to = Math.round(c[1] * length);
    // an end: the seat starts within the slack of the beam's first end, or ends within it of the second
    const end: Seat["end"] = from <= slack ? "a" : to >= length - slack ? "b" : "along";
    seats.push({ support: key, end, from, to, length: to - from, depth: f.depth === null ? null : Math.min(f.depth, beam.depth) });
    // a seat long enough to reach both ends (a short beam on one big support) is the bearing of both
    if (from <= slack && to >= length - slack) seats.push({ support: key, end: "b", from, to, length: to - from, depth: f.depth === null ? null : Math.min(f.depth, beam.depth) });
  }
  seats.sort((p, q) => (p.support < q.support ? -1 : p.support > q.support ? 1 : p.end < q.end ? -1 : p.end > q.end ? 1 : p.from - q.from));
  const sources = beam.supports.map((s) => ("wall" in s ? `walls/${s.wall}` : "post" in s ? `posts/${s.post}` : `beams/${s.beam}`));
  return {
    id: `beam/${beam.id}`,
    key: `beam/${beam.id}`,
    source: [`beams/${beam.id}`, ...sources],
    beam: beam.id,
    storey: beam.storey,
    a: beam.a,
    b: beam.b,
    width: beam.width,
    depth: beam.depth,
    material: beam.material,
    length,
    ring: strip(beam.a, beam.b, beam.width / 2),
    z0: top - beam.depth,
    z1: top,
    seats,
    bearing: bearingOf(seats),
  };
}
