/**
 * The text a house is kept as: a header line (`id`, the time it was made, `tip`, and `copyRev`), then the history file the model writes. The same text `saveLive` makes in the studio (the studio
 * reads what the service keeps with `loadLive`), made here from a history alone, so the service never needs the old shape of a house to keep one.
 */
import { load, save, type History } from "@hearth/model";

export interface HouseHeader {
  id: string;
  createdAt: string;
  /** The revision the old-format copy of the house is known to be written at. */
  copyRev?: string;
}

/** The place a history is at: the digest of its last entry, or of its genesis before any entry. */
export const tipOf = (history: Pick<History, "base" | "entries">): string => history.entries.at(-1)?.digest ?? history.base;

/** The tip a kept text says it is at (its header), without reading the history; null where the text has none. For a store that checks, before it writes, that nothing was written under it. */
export function tipOfText(text: string | null | undefined): string | null {
  if (!text) return null;
  const cut = text.indexOf("\n");
  if (cut < 0) return null;
  try {
    const tip = (JSON.parse(text.slice(0, cut)) as { tip?: unknown }).tip;
    return typeof tip === "string" ? tip : null;
  } catch {
    return null;
  }
}

export function houseText(header: HouseHeader, history: History): string {
  return `${JSON.stringify({ hearth: "studio-house", v: 1, id: header.id, createdAt: header.createdAt, tip: tipOf(history), ...(header.copyRev ? { copyRev: header.copyRev } : {}) })}\n${save(history)}`;
}

export type ReadHouse = { ok: true; header: HouseHeader; history: History } | { ok: false; reason: string };

export function readHouseText(text: string): ReadHouse {
  const cut = text.indexOf("\n");
  if (cut < 0) return { ok: false, reason: "The saved house is not in a form this version reads." };
  let first: Record<string, unknown>;
  try {
    first = JSON.parse(text.slice(0, cut)) as Record<string, unknown>;
  } catch {
    return { ok: false, reason: "The saved house is not in a form this version reads." };
  }
  if (first.hearth !== "studio-house" || first.v !== 1 || typeof first.id !== "string" || typeof first.createdAt !== "string") {
    return { ok: false, reason: "The saved house is not in a form this version reads." };
  }
  const loaded = load(text.slice(cut + 1));
  if (!loaded.ok) return { ok: false, reason: "The saved house is damaged, or was written by a newer version." };
  return { ok: true, header: { id: first.id, createdAt: first.createdAt, ...(typeof first.copyRev === "string" ? { copyRev: first.copyRev } : {}) }, history: loaded.history };
}

/** How many things a house holds, for the library's listing (a count, not a measure: the head's collections added up). */
export function elementCountOf(history: Pick<History, "head">): number {
  let n = 0;
  for (const value of Object.values(history.head as unknown as Record<string, unknown>)) {
    if (value && typeof value === "object" && !Array.isArray(value)) n += Object.keys(value).length;
  }
  return n;
}
