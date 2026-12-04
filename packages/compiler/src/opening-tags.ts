/**
 * The tags of doors and windows for a plan: a circle with its number at a door, a hexagon with its letter at a window, each beside its opening.
 *
 * A door's tag goes on the room side (where the leaf swings, unless the other side is a room more than twice as big: a small room keeps its floor for its name); a window's on the outside.
 * Each is a request (priority `opening`) with its places in order: along the wall beside the opening, nearest the wall first, on its own side and then on the other. A tag that finds none
 * is reported; it is not put on top of something.
 */
import { PRIORITY, type Box, type Request } from "./annotate";
import { locateIn } from "./geom";
import type { CutOpening } from "./cut";
import type { Pt, ResolvedRoom } from "./types";

export interface OpeningTag {
  opening: string;
  kind: "door" | "window";
  tag: string;
  /** Centre and radius, paper millimetres. */
  at: { x: number; y: number };
  r: number;
}

const R_DOOR = 3.1;
const R_WINDOW = 2.8;

/** The places a tag of radius `r` may take: three distances from the wall, five stops along it at each. */
function candidates(c: { x: number; y: number }, normal: { x: number; y: number }, along: { x: number; y: number }, d: number, r: number): { x: number; y: number }[] {
  const step = r * 2.3;
  const out: { x: number; y: number }[] = [];
  for (const k of [d, d + step, d + step * 2]) for (const s of [0, step, -step, step * 2, -step * 2]) out.push({ x: c.x + normal.x * k + along.x * s, y: c.y + normal.y * k + along.y * s });
  return out;
}

export function openingRequests(openings: readonly CutOpening[], tags: ReadonlyMap<string, string>, thickness: ReadonlyMap<string, number>, rooms: readonly ResolvedRoom[], ratio: number): Request<OpeningTag>[] {
  const K = ratio * 10;
  const roomAt = (p: Pt): ResolvedRoom | undefined => rooms.find((r) => locateIn(p, r.ring, r.holes) !== "outside");
  const area = (r: ResolvedRoom | undefined) => (r ? Math.abs(r.area2) / 2 : 0);
  const out: Request<OpeningTag>[] = [];
  const ordered = [...openings.filter((o) => o.kind === "door"), ...openings.filter((o) => o.kind === "window")];
  for (const o of ordered) {
    const tag = tags.get(o.id);
    if (!tag) continue;
    const t = thickness.get(o.wall) ?? 2000;
    const mid = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    const n = { x: -o.dir.y / 1000, y: o.dir.x / 1000 };
    const along = { x: o.dir.x / 1000, y: o.dir.y / 1000 };
    const probe = (s: 1 | -1, reach: number) => ({ x: Math.round(mid.x + n.x * s * reach), y: Math.round(mid.y + n.y * s * reach) });
    const plus = roomAt(probe(1, t / 2 + 100));
    const minus = roomAt(probe(-1, t / 2 + 100));
    const door = o.kind === "door";
    const r = door ? R_DOOR : R_WINDOW;
    // `side` is the way the tag goes from the wall
    let side: { x: number; y: number };
    if (door) {
      const swing = o.swing === "left" ? 1 : -1;
      side = { x: n.x * swing, y: n.y * swing };
      if (plus && !minus) side = n;
      else if (minus && !plus) side = { x: -n.x, y: -n.y };
      else {
        // between two rooms: the roomier side
        const inward = swing === 1 ? plus : minus;
        const away = swing === 1 ? minus : plus;
        if (area(away) > area(inward) * 2) side = { x: -side.x, y: -side.y };
      }
    } else side = plus && !minus ? { x: -n.x, y: -n.y } : minus && !plus ? n : n;
    const d = t / 2 / K + r + (door ? 0.6 : 1.0);
    const c = { x: mid.x / K, y: mid.y / K };
    const alongP = { x: along.x, y: along.y };
    out.push({
      id: `${door ? "door" : "window"}-tag/${o.id}`,
      kind: `${door ? "door" : "window"}-tag`,
      priority: PRIORITY.opening,
      text: tag,
      options: function* () {
        for (const s of [side, { x: -side.x, y: -side.y }]) {
          for (const at of candidates(c, s, alongP, d, r)) yield { boxes: [{ x: at.x - r, y: at.y - r, w: r * 2, h: r * 2 } as Box], value: { opening: o.id, kind: o.kind, tag, at, r } };
        }
      },
    });
  }
  return out;
}

/** The ground a door's leaf sweeps, as a box in paper millimetres: names and figures keep off it. */
export function swingBox(o: CutOpening, ratio: number): Box | null {
  if (o.kind !== "door" || o.style === "opening" || o.style === "fixed" || o.style === "sliding") return null;
  const K = ratio * 10;
  const width = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
  const dir = { x: o.dir.x / 1000, y: o.dir.y / 1000 };
  const n = { x: -dir.y, y: dir.x };
  const side = o.swing === "left" ? 1 : -1;
  const leaf = o.style === "double" ? width / 2 : width;
  const hinge = o.a;
  const tip = { x: hinge.x + dir.x * leaf + n.x * side * leaf, y: hinge.y + dir.y * leaf + n.y * side * leaf };
  const pts = [hinge, { x: hinge.x + dir.x * leaf, y: hinge.y + dir.y * leaf }, { x: hinge.x + n.x * side * leaf, y: hinge.y + n.y * side * leaf }, tip];
  if (o.style === "double") {
    const hinge2 = o.b;
    pts.push(hinge2, { x: hinge2.x - dir.x * leaf, y: hinge2.y - dir.y * leaf }, { x: hinge2.x + n.x * side * leaf, y: hinge2.y + n.y * side * leaf }, { x: hinge2.x - dir.x * leaf + n.x * side * leaf, y: hinge2.y - dir.y * leaf + n.y * side * leaf });
  }
  const xs = pts.map((p) => p.x / K), ys = pts.map((p) => p.y / K);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}
