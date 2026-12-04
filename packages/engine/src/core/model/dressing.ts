/**
 * What the person (or the AI for them) has taken out of the automatic dressing of a room, or of the front entrance: everything, a kind of thing,
 * or single pieces. The dressing rules themselves live in `packages/look`; the house only remembers what was left out. A piece is named by a key the
 * rules make (`["picture","picture",x,y]`: its kind, its type and, for what hangs on a wall or stands in a corner, the place on the plan it has).
 */
export interface DressingExclusions {
  all?: boolean;
  kinds?: string[];
  pieces?: string[];
}

/** What a removal or a return is about. */
export type DressingChoice = { piece: string } | { kind: string } | { all: true };

/** Two pieces of the same kind that stand this close on the plan are the same piece (mm). Real pieces are at least twice this far apart. */
export const SAME_SPOT_MM = 150;

function spotOf(key: string): { head: string; x: number; y: number } | null {
  try {
    const value: unknown = JSON.parse(key);
    if (!Array.isArray(value) || value.length < 4) return null;
    const x = value[value.length - 2], y = value[value.length - 1];
    if (typeof x !== "number" || typeof y !== "number") return null;
    return { head: JSON.stringify(value.slice(0, -2)), x, y };
  } catch {
    return null;
  }
}

/** Is `stored` (a key left in a house) the piece `key` names now? The same text, or the same kind standing in the same place. */
export function sameDressingPiece(stored: string, key: string): boolean {
  if (stored === key) return true;
  const a = spotOf(stored), b = spotOf(key);
  return a !== null && b !== null && a.head === b.head && Math.hypot(a.x - b.x, a.y - b.y) <= SAME_SPOT_MM;
}

/**
 * The exclusions after hiding (or showing again) one choice. It is worked out on the list as it stands, so two people (or the person and the AI) each
 * leaving something out add up: nothing here replaces a list.
 */
export function changeDressingExclusions(exclusions: DressingExclusions | undefined, choice: DressingChoice, hide: boolean): DressingExclusions {
  const next: DressingExclusions = { ...exclusions };
  if ("all" in choice) {
    if (hide) next.all = true;
    else delete next.all;
    return next;
  }
  const field = "piece" in choice ? "pieces" : "kinds";
  const key = "piece" in choice ? choice.piece : choice.kind;
  const kept = (next[field] ?? []).filter((stored) => !(field === "pieces" ? sameDressingPiece(stored, key) : stored === key));
  const values = hide ? [...kept, key] : kept;
  if (values.length) next[field] = [...new Set(values)].sort();
  else delete next[field];
  return next;
}
