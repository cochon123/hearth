/**
 * Where an opening of the old house goes on the piece of wall that holds its centre. The old house let a window or a door stand across a point where another wall meets its wall; the
 * model's walls are split there, and an opening belongs to one piece and lies wholly on it. So an opening is placed on the piece that holds its centre and, where it runs past an end of
 * that piece, moved along the piece until it is on it: the same size, the nearest place it fits, however far that is, and clear of the solid of the wall that meets that end (a piece ends
 * at the middle of the wall that meets it, whose solid reaches half its thickness along the piece). An opening is never made narrower (a window keeps its width, a door a door's), so one
 * that does not fit between the walls at its ends is left out.
 *
 * What was moved, and what was left out, is the caller's to list (`movedDetail` is the importer's own sentence for it). Tenths of a millimetre, as everywhere in the model. Pure: the
 * importer and the adapter's step translation (which follows the importer) both place openings through this one function.
 */
import type { P } from "../geometry";

/** How far along a piece the solid of the walls that meet it takes from each end. */
export interface Clearance {
  start: number;
  end: number;
}

export interface Fitted {
  from: number;
  /** How far it was moved along the piece (0 if it was not), tenths. */
  moved: number;
}

/**
 * `from` and `width` are where the opening stands on its piece and how wide it is, `length` how long the piece is; `clear` is what the walls at the ends take (asked for only if the opening
 * has to be moved). Null where it cannot be kept: it is wider than the piece, or than the room the walls at its ends leave.
 */
export function fitOpening(from: number, width: number, length: number, clear?: Clearance | (() => Clearance)): Fitted | null {
  if (width > length) return null;
  if (from >= 0 && from + width <= length) return { from, moved: 0 };
  const { start, end } = typeof clear === "function" ? clear() : clear ?? { start: 0, end: 0 };
  if (width > length - start - end) return null;
  const placed = from < 0 ? start : length - end - width;
  return { from: placed, moved: Math.abs(placed - from) };
}

/** The importer's sentence for an opening that was moved onto its piece (`opening.clamped`), by where it ran off: before the start of its piece, or past the end. */
export function movedDetail(moved: number, ranOffStart: boolean): string {
  return `${Math.round(moved / 10)} mm ${ranOffStart ? "past the start" : "past the end"} of its wall; moved onto it`;
}

/** The walls round a piece: every wall's id, its two corners and its thickness, and where a corner is. */
export interface Around {
  walls(): Iterable<{ id: string; a: string; b: string; thickness: number }>;
  at(node: string): P | undefined;
}

/**
 * What the walls that meet the two ends of a piece take from it: at an end, half the thickness of the thickest wall that meets it other than head on (a wall that carries on straight is
 * not a solid end), longer for a wall that meets at a slant. Corners are the middle of the walls, so the solid of a wall that meets the end reaches that far along the piece.
 */
export function clearanceOf(piece: { id: string; a: string; b: string }, around: Around): Clearance {
  const at = (n: string) => around.at(n);
  const reach = (node: string, other: string): number => {
    const here = at(node), there = at(other);
    if (!here || !there) return 0;
    const d = { x: there.x - here.x, y: there.y - here.y };
    const dl = Math.hypot(d.x, d.y);
    if (dl < 1) return 0;
    let most = 0;
    for (const w of around.walls()) {
      if (w.id === piece.id || (w.a !== node && w.b !== node)) continue;
      const far = at(w.a === node ? w.b : w.a);
      if (!far) continue;
      const v = { x: far.x - here.x, y: far.y - here.y };
      const vl = Math.hypot(v.x, v.y);
      if (vl < 1) continue;
      const sin = Math.abs(v.x * d.y - v.y * d.x) / (vl * dl);
      if (sin < 0.01) continue;
      most = Math.max(most, w.thickness / 2 / Math.max(sin, 0.5));
    }
    return most;
  };
  return { start: Math.round(reach(piece.a, piece.b)), end: Math.round(reach(piece.b, piece.a)) };
}
