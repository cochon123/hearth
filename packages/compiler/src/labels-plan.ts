/**
 * Room names for a plan: the name of each room in capitals, and under it as much as fits: its area, its size when it is a rectangle (a stair says its risers and treads instead).
 *
 * Each room is one request to the annotation engine (priority `room`). Its options are, in order, the way today's plan gives up a little at a time when a room is crowded: the name at
 * 3.4 mm with its area and size, wrapped to the room's width, then wrapped tighter, then with the size left out, then the area, then the name at 2.5 mm and the same again; and for each of
 * these the nearest place to the middle of the room where the whole block is inside the room (not over a wall, not over a hole in it) and clear of every piece of furniture, fixture, figure
 * and tag already on the page. A room with no such place for even the smallest name is reported as one that could not be placed, and nothing is drawn over its furniture to make up for it.
 */
import { PRIORITY, type Box, type Request } from "./annotate";
import { textWidth, wrapText } from "./font";
import { locateIn } from "./geom";
import { areaText, lengthText, rectangleSizeText, type Units } from "./units";
import type { Pt, ResolvedRoom, StairProduct } from "./types";

const NAME = 3.4;
const SMALL = 2.5;
const SUB = 2.5;
const STEP = 1.2;

export interface RoomLabel {
  space: string;
  centre: { x: number; y: number };
  size: number;
  lines: string[];
  under: { role: "room-area" | "room-size" | "room-stair"; text: string }[];
  box: Box;
  /** The name is set bold; the words of a stair are not. */
  bold: boolean;
}

/** A rectangle's size if the outline is one, axis-aligned, in metres: `5.85 x 6.80 m`. */
function rectangleText(ring: readonly Pt[], units: Units): string | null {
  if (ring.length !== 4) return null;
  for (let i = 0; i < 4; i++) {
    const a = ring[i]!, b = ring[(i + 1) % 4]!;
    if (Math.abs(a.x - b.x) > 10 && Math.abs(a.y - b.y) > 10) return null;
  }
  const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
  return rectangleSizeText(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), units);
}

/** What a stair says of itself: its risers and treads (`15 R @ 180 / 13 T @ 255`), and `+ landing` where it turns. */
export function stairSummary(s: StairProduct, units: Units = "metric"): string {
  const treads = s.flights.reduce((n, f) => n + Math.max(0, f.risers - 1), 0);
  return `${s.risers} R @ ${lengthText(s.riser, units)} / ${treads} T @ ${lengthText(s.going, units)}${s.kind === "switchback" ? " + landing" : ""}`;
}

/** The point of the room farthest from its walls (and from the holes in it), on a grid: where a name looks most at home. */
function pole(ring: readonly Pt[], holes: readonly (readonly Pt[])[], K: number): { x: number; y: number } {
  const xs = ring.map((p) => p.x / K), ys = ring.map((p) => p.y / K);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const step = Math.max(1, Math.max(x1 - x0, y1 - y0) / 50);
  const edges: [number, number, number, number][] = [];
  for (const r of [ring, ...holes]) for (let i = 0; i < r.length; i++) edges.push([r[i]!.x / K, r[i]!.y / K, r[(i + 1) % r.length]!.x / K, r[(i + 1) % r.length]!.y / K]);
  const dist = (px: number, py: number) => {
    let d = Infinity;
    for (const [ax, ay, bx, by] of edges) {
      const dx = bx - ax, dy = by - ay;
      const t = dx === 0 && dy === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
      d = Math.min(d, Math.hypot(px - (ax + t * dx), py - (ay + t * dy)));
    }
    return d;
  };
  let best = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, bestD = -1;
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      if (locateIn({ x: x * K, y: y * K }, ring, holes) !== "inside") continue;
      const d = dist(x, y);
      if (d > bestD) {
        bestD = d;
        best = { x, y };
      }
    }
  }
  return best;
}

/**
 * The requests for the rooms of a storey. `ratio` is the drawing's; `stairOf` finds the stair standing in a room (its summary goes under its name).
 */
export function roomRequests(rooms: readonly ResolvedRoom[], names: ReadonlyMap<string, string>, ratio: number, stairOf: (room: ResolvedRoom) => StairProduct | undefined, units: Units = "metric", detail = true): Request<RoomLabel>[] {
  const K = ratio * 10;
  const out: Request<RoomLabel>[] = [];
  for (const room of rooms) {
    const name = (names.get(room.space) || "Room").toUpperCase();
    const area = Math.abs(room.area2) / 2 / 1e8; // square metres: the figures are tenths of a millimetre
    const stair = stairOf(room);
    // a stair says its risers and treads, in a block of its own beside its name; any other room its area and, when it is a plain rectangle, its size
    const size = room.holes.length === 0 ? rectangleText(room.ring, units) : null;
    const sub: RoomLabel["under"] = stair || !detail ? [] : [{ role: "room-area", text: areaText(area, units) }, ...(size ? [{ role: "room-size" as const, text: size }] : [])];
    const xs = room.ring.map((p) => p.x / K), ys = room.ring.map((p) => p.y / K);
    const bounds: Box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
    const maxW = Math.max(8, bounds.w * 0.9);
    const request = (id: string, kind: string, text: string, lines: string[], under: RoomLabel["under"], sizes: number[], bold: boolean): Request<RoomLabel> => ({
      id,
      kind,
      priority: PRIORITY.room,
      text,
      pad: 0.2,
      options: function* () {
        const centre = pole(room.ring, room.holes, K);
        // the variants, as today's plan gives up: sizes, wraps, what goes under the name
        const variants: { size: number; lines: string[]; under: RoomLabel["under"] }[] = [];
        for (const sz of sizes) {
          const full = textWidth(lines.join(" "), sz, bold);
          const longest = Math.max(...lines.join(" ").split(/\s+/).map((w) => textWidth(w, sz, bold)));
          const wraps: string[][] = [];
          for (const width of [maxW, Math.max(longest, full / 2), longest]) {
            const w = bold ? wrapText(lines.join(" "), sz, Math.min(maxW, width), true) : lines;
            if (w.length <= 3 && !wraps.some((o) => o.join("\n") === w.join("\n"))) wraps.push(w);
          }
          // words that are not a name (a stair's `15 R @ 180 / 13 T @ 255`) may break at their slash
          if (!bold && lines.join(" ").includes(" / ")) wraps.push(lines.join(" ").split(" / "));
          for (const u of under.length > 0 ? [under, under.slice(0, 1)] : [under]) for (const ls of wraps) variants.push({ size: sz, lines: ls, under: u });
          if (under.length > 0) for (const ls of wraps) variants.push({ size: sz, lines: ls, under: [] });
        }
        for (const v of variants) {
          const tw = Math.max(...v.lines.map((x) => textWidth(x, v.size, bold)), ...v.under.map((u) => textWidth(u.text, SUB)));
          const th = v.lines.length * v.size * 1.2 + v.under.length * SUB * 1.25;
          const boxAt = (c: { x: number; y: number }): Box => ({ x: c.x - tw / 2 - 0.8, y: c.y - th / 2 - 0.6, w: tw + 1.6, h: th + 1.0 });
          const inside = (bx: Box): boolean => {
            const corners = [{ x: bx.x, y: bx.y }, { x: bx.x + bx.w, y: bx.y }, { x: bx.x + bx.w, y: bx.y + bx.h }, { x: bx.x, y: bx.y + bx.h }];
            if (!corners.every((q) => locateIn({ x: q.x * K, y: q.y * K }, room.ring, room.holes) === "inside")) return false;
            // no corner of the room (or of a hole in it) pokes into the block
            return ![room.ring, ...room.holes].some((r) => r.some((p) => p.x / K > bx.x && p.x / K < bx.x + bx.w && p.y / K > bx.y && p.y / K < bx.y + bx.h));
          };
          const spots: { x: number; y: number }[] = [];
          for (let y = bounds.y + th / 2; y <= bounds.y + bounds.h - th / 2; y += STEP) for (let x = bounds.x + tw / 2; x <= bounds.x + bounds.w - tw / 2; x += STEP) spots.push({ x, y });
          spots.unshift(centre);
          spots.sort((p, q) => Math.hypot(p.x - centre.x, p.y - centre.y) - Math.hypot(q.x - centre.x, q.y - centre.y));
          for (const c of spots) {
            const box = boxAt(c);
            if (!inside(box)) continue;
            yield { boxes: [box], value: { space: room.space, centre: c, size: v.size, lines: v.lines, under: v.under, box, bold } };
          }
        }
      },
    });
    out.push(request(`room-name/${room.space}`, "room-name", name, wrapText(name, NAME, maxW, true), sub, [NAME, SMALL], true));
    // the stair's words: one line, or two where the room is narrow
    if (stair && detail) out.push(request(`stair-summary/${room.space}`, "stair-summary", stairSummary(stair, units), [stairSummary(stair, units)], [], [SUB], false));
  }
  return out;
}
