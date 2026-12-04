/**
 * The history file travels with its house (stage 6 of docs/rebuild/step4-switch.md): when a house is duplicated, brought in, restored, shared or backed up, the file that is the house goes with
 * it. Pure, text in and text out, so that the desktop's main process, the browser library and a test all do it the same way. None of them trusts a history it was handed: every function here
 * checks that the history derives the old-format house it travels with (`openKept`), and gives back null where it does not, so the caller brings that house in the old way, imported once.
 *
 * A history file is the text `saveLive` writes: a first line (the house's id, the time it was made, `tip`: the revision the file is at, and `copyRev`), then the history.
 */
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { offeredIsLive, openKept, renameLive, restoreLive, revisionOf, saveLive } from "./live";

export interface HistoryHeader {
  id: string;
  createdAt: string;
  tip?: string;
  copyRev?: string;
}

/** The header of a history file, read from its first line only; null where the text is not one. */
export function headerOf(text: string): HistoryHeader | null {
  const cut = text.indexOf("\n");
  if (cut < 0 || cut > 4096) return null;
  try {
    const h = JSON.parse(text.slice(0, cut)) as Record<string, unknown>;
    if (h["hearth"] !== "studio-house" || h["v"] !== 1 || typeof h["id"] !== "string" || typeof h["createdAt"] !== "string") return null;
    return { id: h["id"], createdAt: h["createdAt"], ...(typeof h["tip"] === "string" ? { tip: h["tip"] } : {}), ...(typeof h["copyRev"] === "string" ? { copyRev: h["copyRev"] } : {}) };
  } catch {
    return null;
  }
}

/** The same file for another house: only the id in the header changes (a chain does not cover it, so every digest holds). */
export function rekeyHistory(text: string, id: string): string | null {
  const header = headerOf(text);
  if (!header) return null;
  const cut = text.indexOf("\n");
  const first = JSON.parse(text.slice(0, cut)) as Record<string, unknown>;
  return `${JSON.stringify({ ...first, id })}\n${text.slice(cut + 1)}`;
}

/** The same file with the revision its copy of the house stands at changed (the header only: no digest covers it). Null where the text is not a history file. */
export function withCopyRev(text: string, copyRev: string): string | null {
  if (!headerOf(text)) return null;
  const cut = text.indexOf("\n");
  const first = JSON.parse(text.slice(0, cut)) as Record<string, unknown>;
  return `${JSON.stringify({ ...first, copyRev })}\n${text.slice(cut + 1)}`;
}

/** A copy of a house made from its history: the house the copy is (derived from the history, named as the copy is), and the history for it once its id is known. */
export interface HistoryCopy {
  model: HouseModel;
  forId(id: string): string;
}

/**
 * A copy of a house made from its history, named as the copy is (an entry of its own, which undo takes back, if the name differs). `offered` is the house the copy is made from, as the library
 * holds it: the history must derive it, or be ahead of it by a save that was cut off. The copy's house is **the history's** (derived again from its head), never the offered one: where the history
 * is ahead of its copy, a copy that kept the older house beside the newer history would be rejected at its first open, and what the history holds beyond it would be lost. Null where the history
 * does not derive the house offered (the copy is then made the old way).
 */
export function copyOfHistory(offered: HouseModel, text: string, name: string): HistoryCopy | null {
  const opened = openKept(offered, text);
  if (!opened) return null;
  const renamed = renameLive(opened.live, name);
  const file = saveLive(renamed, { copyRev: revisionOf(renamed) });
  return { model: renamed.model, forId: (id) => rekeyHistory(file, id)! };
}

/**
 * A history to bring in with a house that was shared or backed up: it must derive the house it came with. Null where it does not (a copy that was edited by something else, a file from
 * another version): the house is then brought in the old way. The result is for the new house `id`. A history is only as good as the proof, and this one did not come from the app's own storage:
 * every entry and every snapshot is replayed and digested (`verify: "full"`), so a snapshot undo would start from cannot be one that was put there.
 */
export function historyForImport(model: HouseModel, text: unknown, id: string): string | null {
  if (typeof text !== "string" || !text) return null;
  const opened = openKept(model, text, { verify: "full" });
  if (!opened) return null;
  // (a history that is ahead of the copy it came with is brought in whole, and its copy derived again at the first open: `copyRev` is kept)
  return rekeyHistory(text, id);
}

/**
 * A history put back to a revision (a restore point of the house file, which names the revision it was taken at): an entry of its own, so nothing is lost. `current` is the house file as the
 * library holds it before the restore, `restored` the one that is put back; the history must derive `current` (or be ahead of it), and derive `restored` after the entry. Null where the revision
 * is not on this history, or the result does not derive the house put back.
 *
 * The copy revision the file records is the revision **the copy stands at now** (`current`'s), not the history's tip: the house file is put back after the history, and a restore that stops between
 * the two leaves the copy where it was, which is behind the history when an earlier save was cut off. The caller records the new one (`withCopyRev`) once the house file is written.
 */
export function historyRestoredTo(current: HouseModel, restored: HouseModel, text: string, revision: string): string | null {
  const kept = openKept(current, text);
  if (!kept) return null;
  const back = restoreLive(kept.live, revision);
  if (!back || !offeredIsLive(restored, back)) return null;
  return saveLive(back, { copyRev: kept.copyRev });
}
