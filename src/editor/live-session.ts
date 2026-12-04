"use client";

/**
 * The studio's side of the house on the history (`@hearth/model/live`, stage 4 of docs/rebuild/step4-switch.md). The model code is a lazy chunk: it is requested once,
 * before the first house is opened (`loadLiveParts`); until then nothing here does anything, and a house offered to the store is not opened.
 */
import type { Command } from "@/core/commands/types";
import { plainCommandLabel } from "./command-labels";
import type { HistoryState } from "@/core/commands/history";
import type { HouseModel } from "@/core/model/types";

type Parts = typeof import("@hearth/model/live");
export type Live = import("@hearth/model/live").Live;

type TurnParts = typeof import("@hearth/model/turn");
type ModelRoot = typeof import("@hearth/model");
type Entry = import("@hearth/model").Entry;
export type Turn = import("@hearth/model/turn").Turn;
export type TurnStepLog = import("@hearth/model/turn").TurnStepLog;

let parts: Parts | null = null;
let turnParts: TurnParts | null = null;
let modelRoot: ModelRoot | null = null;
let loading: Promise<void> | null = null;

/** Request the model code (once). Resolves when it is there; the mode being off, resolves at once and loads nothing. */
export function loadLiveParts(): Promise<void> {
  if (parts) return Promise.resolve();
  loading ??= Promise.all([import("@hearth/model/live"), import("@hearth/model/turn"), import("@hearth/model")]).then(([p, t, m]) => {
    parts = p;
    turnParts = t;
    modelRoot = m;
  });
  return loading;
}

/** Is the studio running on the history now (the mode is on and the model code is loaded)? */
export function liveReady(): boolean {
  return parts !== null;
}

/**
 * The house on the history behind a shape: the store holds `live.model` as its `model`, so the shape *is* the version and a `WeakMap` on it finds the history it was derived from. A reader that
 * is given the shape (the compiled building, the plan, the 3D view) asks here, and when there is a history it reads the model directly instead of importing the shape again.
 */
const liveOfShape = new WeakMap<HouseModel, Live>();
function known(live: Live): Live {
  liveOfShape.set(live.model, live);
  return live;
}
/** For tests: a history made outside the store, made known as the store makes one known. */
export function registerLiveForTests(live: Live): Live {
  return known(live);
}

export function liveForModel(model: HouseModel): Live | null {
  return liveOfShape.get(model) ?? null;
}

/**
 * What a shape is checked from: the document of the history it was derived from, and the ids between the two (`@hearth/checks`). Null for a shape no history stands behind. Plain data, so it can be
 * sent to the analysis worker with the shape: the worker checks the exact revision the editor holds.
 */
export function checkSourceOf(model: HouseModel): { doc: Live["history"]["head"]; ids: Live["shadow"]["ids"]; storeys: Live["shadow"]["storeys"]; losses: Live["history"]["losses"] } | null {
  const live = liveOfShape.get(model);
  // (the history's losses: what the importer left out when the house was opened; the readiness ledger owes each one)
  return live ? { doc: live.history.head, ids: live.shadow.ids, storeys: live.shadow.storeys, losses: live.history.losses } : null;
}

/**
 * The place of a history: the digest of its last entry (of its first document, before any entry). It names the head without hashing it, and changes with every entry, an undo included. Pure
 * (it reads a digest the history already holds), so a reader may call it without the model code being loaded.
 */
export function revisionOf(live: Pick<Live, "history">): string {
  return live.history.entries.at(-1)?.digest ?? live.history.base;
}

export type Changes = import("@hearth/model/live").Changes;

/**
 * What changed since a revision the reader saw (`changesSince` in the model): the head, the net `patch` of the entries after it (the same shape `compileIncremental` takes), the entities it touches
 * and the entries themselves. Where `since` is not on this history it compares `prev`, the document the reader built from, with the head (`entries` is then null); with no `prev` it is null, and so
 * it is for `since` null: read the head whole. A reader keeps the `to` it was given and asks again with it.
 */
export function changesSince(live: Live, since: string | null, prev?: Changes["head"]): Changes | null {
  return parts ? parts.changesSince(live, since, prev) : null;
}

export type Adopted = { ok: true; live: Live; model: HouseModel } | { ok: false; reason: string };

/** Open an old house, once, on the history. `null` where the mode is off. A house the importer cannot read is not opened and says why. */
export function adoptOld(old: HouseModel): Adopted | null {
  if (!liveReady()) return null;
  const o = parts!.openOld(old);
  return o.ok ? { ok: true, live: known(o.live), model: o.live.model } : { ok: false, reason: o.reason };
}

/**
 * What was left out of an edit, in words for the person: the model gives a fixed code for what it would not carry (the same things the importer leaves out of an old house), and nothing here
 * names a part of the program.
 */
export function plainLeftOut(code: string): string {
  if (code === "refused") return "That change could not be made.";
  if (code === "opening.overlap") return "That door or window would sit on top of another one on the same wall, so it was left out.";
  if (code === "opening.outside-wall") return "That door or window does not fit on its wall, so it was left out.";
  if (code === "fixture.outside-space") return "That fixture has to stand inside a room, so it was left out.";
  if (code === "wall.overlaps" || code === "wall.duplicate") return "A wall is already there, so that one was left out.";
  if (code === "opening.no-wall") return "That door or window has no wall to stand in, so it was left out.";
  if (code === "room.no-face") return "That room has no walls all round it, so it was left out. Draw its walls and the room is there.";
  if (code === "roof.nothing-to-cover") return "That roof has nothing under it to cover, so it was left out.";
  if (code === "beam.unsupported") return "That beam has nothing at its ends to rest on, so it was left out.";
  if (code.startsWith("post.")) return "That post is not where it can be held up, so it was left out.";
  if (code.startsWith("furnishing.")) return "That piece of furniture has to stand inside a room, so it was left out.";
  return "Part of that change could not be kept, so it was left out.";
}

/** Apply commands to the house on the history: one transaction. The same `Live` comes back where nothing changed; `notice` says, in words, what was left out of the edit (null where nothing was). */
export function applyLive(live: Live, commands: readonly Command[], reduce: (m: HouseModel, c: Command) => HouseModel, label?: string, origin: "editor" | "agent" = "editor"): { live: Live; notice: string | null } {
  const r = parts!.applyCommands(live, commands, reduce, { label: label ?? plainCommandLabel(commands), origin });
  return { live: known(r.live), notice: r.left ? plainLeftOut(r.left) : null };
}

export function undoOnLive(live: Live): { ok: true; live: Live } | { ok: false; reason: string } {
  const r = parts!.undoLive(live);
  return r.ok ? { ok: true, live: known(r.live) } : r;
}

export function redoOnLive(live: Live): { ok: true; live: Live } | { ok: false; reason: string } {
  const r = parts!.redoLive(live);
  return r.ok ? { ok: true, live: known(r.live) } : r;
}

/**
 * What the buttons and the command bar ask of the old undo stack (is there something to undo, what is it called), answered from the history: one entry for each step that stands each way. The
 * entries are placeholders (the house as it is): nothing reads them, and an undo is the history's.
 */
export function historyView(live: Live): HistoryState {
  const s = parts!.stacksOf(live);
  return {
    past: s.undoLabels.map(() => live.model),
    pastLabels: s.undoLabels,
    present: live.model,
    future: s.redoLabels.map(() => live.model),
    futureLabels: s.redoLabels,
  };
}

/** Does this history derive the house that was offered? (See `offeredIsLive` in the model.) */
export function offeredIsLive(offered: HouseModel, live: Live): boolean {
  return parts!.offeredIsLive(offered, live);
}

/** Who is writing a house on the history to the file: its id, the tip of its history, and every digest of the chain it holds. */
export function writerOf(live: Live): { houseId: string; tip: string; chain: ReadonlySet<string> } {
  const entries = live.history.entries;
  return { houseId: live.meta.id, tip: entries.at(-1)?.digest ?? live.history.base, chain: new Set([live.history.base, ...entries.map((e) => e.digest)]) };
}

/**
 * The text the studio keeps for a house on the history, and what reads it. `copyRev` is the revision of the last derived copy known to be written (`copyRevOf` in `kept-history.ts`): a save
 * writes the history first and the copy after, so the file says where the copy stands, and a save that stopped between the two can be told from a copy that was changed by something else.
 */
export function saveLiveText(live: Live, copyRev?: string): string {
  return parts!.saveLive(live, copyRev ? { copyRev } : {});
}

export function loadLiveText(text: string): { ok: true; live: Live; copyRev?: string } | { ok: false; reason: string } {
  if (!parts) return { ok: false, reason: "The saved house cannot be read yet." };
  const r = parts.loadLive(text);
  return r.ok ? { ok: true, live: known(r.live), ...(r.copyRev ? { copyRev: r.copyRev } : {}) } : r;
}

/** A house renamed on its history (`renameLive` in the model): one entry, which undo takes back. The same live where the name is the one it has. */
export function renameOnLive(live: Live, name: string): Live {
  return known(parts!.renameLive(live, name));
}

/** A house kept on a history, opened against the old-format house offered beside it (`openKept` in the model): null where the offered house is to be imported instead. */
export function openKeptText(offered: HouseModel, text: string): { live: Live; copyStale: boolean; copyRev: string } | null {
  if (!parts) return null;
  const r = parts.openKept(offered, text);
  return r ? { ...r, live: known(r.live) } : null;
}


// ---- An AI turn is a branch (stage 5: `@hearth/model/turn`) -------------------------------------------------------------------

/** One step of a turn that is run somewhere else (the house service), applied to this window's copy of its branch exactly as it was made there: the same commands, time and ids. */
export function replayStepOn(turn: Turn, step: TurnStepLog, reduce: (m: HouseModel, c: Command) => HouseModel): Turn {
  const r = turnParts!.replayStep(turn, step, reduce);
  known(r.turn.branch);
  return r.turn;
}

/**
 * A turn that was stored as its commands and the place it began from (a reload in the middle of it): begun again where it began, with the ids its steps made. A conflict the person made with it before the
 * reload is still there at the merge; only a base that is gone is begun again from the head (`baseLost`).
 */
export function resumeTurnOn(main: Live, id: string, log: readonly TurnStepLog[], base: { seq: number; revision: string }, reduce: (m: HouseModel, c: Command) => HouseModel): { turn: Turn; notApplied: string[]; baseLost: boolean } {
  const r = turnParts!.resumeTurn(main, id, log, base, reduce);
  known(r.turn.branch);
  return r;
}

/**
 * The house the person sees while the turn works: the turn's work as it would stand on the main line now (replayed on it), or the turn's own line where the main line has not moved since the turn began
 * (the same house, and the branch is already it), or where the replay cannot be done (the person changed what the turn touched: the merge would stop, and the preview stays the turn's own line until
 * the AI repairs or the turn is thrown away).
 */
export function previewOf(main: Live, turn: Turn): Live {
  if (main.history.entries.length === turn.baseSeq) return turn.branch;
  const r = turnParts!.mergeTurn(main, turn);
  return r.ok ? known(r.live) : turn.branch;
}

// ---- Keeping the house with the house service (`house-sync.ts`) -------------------------------------------------------------

/** Where `acked` is on a history: the number of entries up to and including it (0 for the genesis); null where it is not on it. */
function placeOf(history: Live["history"], acked: string): number | null {
  if (acked === history.base) return 0;
  const at = history.entries.findIndex((e) => e.digest === acked);
  return at < 0 ? null : at + 1;
}

/** The entries of this house the service has not been given (those after the tip it last acknowledged); null where that tip is not on this history at all. */
export function unsentEntries(live: Live, acked: string): Entry[] | null {
  const at = placeOf(live.history, acked);
  return at === null ? null : live.history.entries.slice(at);
}

/** The same house with entries that another window made added to it (they must follow its last entry); null where they do not apply. */
export function extendLive(live: Live, entries: readonly Entry[]): Live | null {
  if (!modelRoot || !parts || entries.length === 0) return live;
  const h = live.history;
  const tip = h.entries.at(-1)?.digest ?? h.base;
  if (entries[0]!.parent !== tip) return null;
  const applied = modelRoot.replay(h.head, entries);
  if (!applied.ok) return null;
  return known(parts.liveOf({ ...h, entries: [...h.entries, ...entries], head: applied.doc, snapshots: [] }, live.meta));
}

/**
 * The house as the service has it (this window's history up to `acked`, then the entries `remote` that another window made), with what this window did meanwhile done again on top of it where it
 * still can be. What cannot be done again (an undo, a rename, a change to a part the other window changed) is counted in `dropped`, and the person is told.
 */
export function rebaseLive(live: Live, acked: string, remote: readonly Entry[]): { live: Live; dropped: number } | null {
  if (!modelRoot || !parts) return null;
  const at = placeOf(live.history, acked);
  if (at === null) return null;
  const h = live.history;
  const mine = h.entries.slice(at);
  const base = at === 0 ? h.genesis : modelRoot.docAt(h, at);
  const applied = modelRoot.replay(base, remote);
  if (!applied.ok) return null;
  let history: Live["history"] = { ...h, entries: [...h.entries.slice(0, at), ...remote], head: applied.doc, snapshots: [] };
  let dropped = 0;
  for (const entry of mine) {
    if (entry.kind !== "tx") {
      dropped += 1;
      continue;
    }
    // (a transaction's id is its place in the window that made it, so two windows that edited at the same moment made the same id: this one is made again under an id of its own)
    const done = modelRoot.commit(history, { ...entry.tx, id: `${entry.tx.id}.${(remote.at(-1)?.digest ?? "").replace(/[^a-z0-9]/gi, "").slice(0, 8)}` });
    if (done.ok) history = done.history;
    else dropped += 1;
  }
  return { live: known(parts.liveOf(history, live.meta)), dropped };
}
