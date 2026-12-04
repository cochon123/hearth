/** The pieces the walkthrough places on its own, and the words used to pick them out. */
export const DRESSING_LABELS = {
  plant: { "floor-plant": "Floor plant", "sill-plant": "Windowsill plant", "hanging-plant": "Hanging plant", planter: "Planter" },
  rug: { rug: "Rug", "bath-mat": "Bath mat", doormat: "Doormat" },
  lamp: { "floor-lamp": "Floor lamp", "table-lamp": "Table lamp", lantern: "Lantern" },
  picture: { picture: "Picture" },
  curtain: { curtain: "Curtains" },
  dishes: { "shelf-dishes": "Shelf of dishes", "counter-things": "Counter accessories" },
  towels: { "towel-rail": "Towel rail" },
  books: { books: "Stack of books" },
  cushion: { cushion: "Cushion" },
  blanket: { blanket: "Throw blanket" },
  fruit: { "fruit-bowl": "Fruit bowl" },
} as const;

export type DressingKind = keyof typeof DRESSING_LABELS;
export const DRESSING_KINDS = Object.keys(DRESSING_LABELS) as [DressingKind, ...DressingKind[]];

export interface DressingExclusions {
  all?: boolean;
  kinds?: string[];
  pieces?: string[];
}

export interface DressingPiece {
  id: string;
  roomId: string | null;
  kind: DressingKind;
  label: string;
  /** Scoped to the room (or front entrance). No dimensions or coordinates. */
  key: string;
}

type DressingType = { [K in DressingKind]: [kind: K, type: keyof typeof DRESSING_LABELS[K]] }[DressingKind];
type DressingIdentity = [roomId: string | null, type: DressingType, ...slot: (string | number)[]];

const prefix = "decor_";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function dressingPiece(...[roomId, [kind, type], ...slot]: DressingIdentity): DressingPiece {
  const key = JSON.stringify([kind, type, ...slot]);
  // Use the same URL-safe identifier form as the other selectable objects.
  const id = prefix + Array.from(encoder.encode(JSON.stringify([roomId, key])), b => b.toString(16).padStart(2, "0")).join("");
  return { id, roomId, kind, label: (DRESSING_LABELS[kind] as Record<string, string>)[type]!, key };
}

export function readDressingPick(id: string): DressingPiece | null {
  if (!id.startsWith(prefix)) return null;
  try {
    const hex = id.slice(prefix.length);
    if (!/^(?:[0-9a-f]{2})+$/.test(hex)) return null;
    const [roomId, key] = JSON.parse(decoder.decode(Uint8Array.from(hex.match(/../g)!, byte => Number.parseInt(byte, 16))));
    const [kind, type] = JSON.parse(key) as [DressingKind, string];
    if ((roomId !== null && typeof roomId !== "string") || !Object.hasOwn(DRESSING_LABELS, kind)) return null;
    const labels = DRESSING_LABELS[kind] as Record<string, string>;
    if (!Object.hasOwn(labels, type)) return null;
    return { id, roomId, kind, label: labels[type]!, key };
  } catch {
    return null;
  }
}

/** Two pieces of the same kind that stand this close on the plan are the same piece, mm. The house's own copy of this rule is `sameDressingPiece` (the engine's `core/model/dressing.ts`); a test holds the two equal. */
export const SAME_SPOT_MM = 150;

/** The slot of a piece that is named by where it stands on the plan: the place, to 10 mm. It does not depend on any wall or count, so it stays the same when other things change. */
export function dressingSpot(at: { x: number; y: number }): [number, number] {
  return [Math.round(at.x / 10) * 10, Math.round(at.y / 10) * 10];
}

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

export function isSameDressingPiece(stored: string, key: string): boolean {
  if (stored === key) return true;
  const a = spotOf(stored), b = spotOf(key);
  return a !== null && b !== null && a.head === b.head && Math.hypot(a.x - b.x, a.y - b.y) <= SAME_SPOT_MM;
}

export function isDressingHidden(piece: DressingPiece, exclusions: DressingExclusions | undefined): boolean {
  return Boolean(exclusions?.all || exclusions?.kinds?.includes(piece.kind) || exclusions?.pieces?.some(stored => isSameDressingPiece(stored, piece.key)));
}

export type DressingTarget = { piece: DressingPiece } | { kind: DressingKind } | { all: true };
