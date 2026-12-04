/**
 * The annotation engine: a small layout in paper space for what is written on a drawing (dimensions, room names with their areas, door and window tags), with explicit priorities.
 *
 * Everything that must be read is a **request**: a priority, and a list of options, best first, each the boxes it would take on the page. The engine takes the requests in order of
 * priority and gives each its first option whose boxes are free of everything already on the page; those boxes are then taken. A request that has no option left is **not placed and is
 * said so** (`Unplaced`, "could not place"): a label is never drawn over another, over a symbol or over a wall to make it fit. What was drawn first (walls, symbols, a stair) is on the page
 * before any request is made, and keeps its place whatever is asked after.
 *
 * Priorities (the lower, the sooner): what other things are read against comes first.
 *   stair      the stair's own words (UP, DN), which sit in fixed places
 *   level      the marker and name of a level on an elevation or a section (the drawing's frame of reference)
 *   structure  the tags of beams and posts, which belong at the member
 *   dimension  the figures on the dimension strings: a dimension without its figure says nothing
 *   height     the height of a room in a section, over the room it measures
 *   opening    the tags of doors and windows, which belong at their opening
 *   room       the room names, which go in whatever floor is left, with as much as fits under them
 *
 * All boxes are in paper millimetres: model millimetres over the drawing's ratio.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const PRIORITY = { stair: 10, level: 12, structure: 15, dimension: 20, height: 22, opening: 30, room: 40 } as const;

export const boxesOverlap = (a: Box, b: Box, pad = 0): boolean => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

export const around = (pts: readonly { x: number; y: number }[]): Box => {
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** What is on the page: the boxes taken so far. */
export class Occupancy {
  private readonly taken: Box[] = [];

  add(b: Box): void {
    this.taken.push(b);
  }

  /** Whether `b` is clear of everything taken, with `pad` millimetres to spare. */
  free(b: Box, pad = 0.4): boolean {
    return !this.taken.some((o) => boxesOverlap(o, b, pad));
  }

  get boxes(): readonly Box[] {
    return this.taken;
  }
}

/** One way a request can be placed: the boxes it takes, and what is drawn if it is chosen. */
export interface Option<T> {
  boxes: readonly Box[];
  value: T;
}

export interface Request<T> {
  /** Unique, and what the drawing names it by (`room-name/<space>`, `dim/N/2/1200`...). */
  id: string;
  kind: string;
  priority: number;
  /** What it says, for the report. */
  text?: string;
  /** Millimetres of clear paper kept round the boxes. Default 0.4. */
  pad?: number;
  /** The options, best first; made as they are tried, so a long list of positions costs nothing when the first is free. */
  options: () => Iterable<Option<T>>;
}

export interface Placed<T> {
  request: Request<T>;
  option: Option<T>;
  /** Which option it took (0: the best one). */
  rank: number;
}

export interface Unplaced {
  id: string;
  kind: string;
  text?: string;
  reason: "could not place";
  /** How many options were tried. */
  tried: number;
}

/** The most options tried for one request: a bound, not a rule (a room is searched on a grid a millimetre or so apart). */
const MAX_TRIED = 40000;

/** Places the requests in order of priority (then in the order given); what is placed is added to `occ`. */
export function layout<T>(occ: Occupancy, requests: readonly Request<T>[]): { placed: Placed<T>[]; unplaced: Unplaced[] } {
  const placed: Placed<T>[] = [];
  const unplaced: Unplaced[] = [];
  const ordered = requests.map((r, i) => ({ r, i })).sort((a, b) => a.r.priority - b.r.priority || a.i - b.i);
  for (const { r } of ordered) {
    const pad = r.pad ?? 0.4;
    let tried = 0;
    let taken: Placed<T> | null = null;
    for (const option of r.options()) {
      if (tried++ >= MAX_TRIED) break;
      if (option.boxes.every((b) => occ.free(b, pad))) {
        taken = { request: r, option, rank: tried - 1 };
        break;
      }
    }
    if (taken) {
      for (const b of taken.option.boxes) occ.add(b);
      placed.push(taken);
    } else unplaced.push({ id: r.id, kind: r.kind, ...(r.text !== undefined ? { text: r.text } : {}), reason: "could not place", tried });
  }
  return { placed, unplaced };
}
