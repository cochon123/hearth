/**
 * The house as the studio holds it once the new model is the source of truth (stage 4 of docs/rebuild/step4-switch.md). React-free, and pure: no storage, no clock unless it is given one.
 *
 *   history   the real thing: every edit a person made, as transactions, with undo and redo (`undo`, `redo`) and a file (`saveLive`)
 *   model     today's shape of the head, `toEngine(head)`, for everything that still reads it (the canvas, the rules, drawings, the AI's tools)
 *   shadow    where each element of that shape is in the model, so that the next command can be translated (an element id of the shape is not always an id of the model: a wall of the shape
 *             is a run of the model's pieces, a stack is one element for each storey it crosses)
 *
 * A command is still given meaning by the old reducer (a moved wall drags the walls joined to it; an auto-wiring adds forty elements), applied to `model`; what it did is then translated into
 * one transaction (`shadowStep`, the translator the stage 2 log measured). A command that cannot be followed one operation at a time is never refused: the house as the reducer made it is
 * imported, and the history goes on with a logged break. An old house is opened once, by the importer, best effort (`openOld`); what it could not carry is in `losses`, and one that cannot be
 * imported at all is not opened (`reason`).
 */
import type { Command } from "@hearth/engine/src/core/commands/types";
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { isDoor, isRoof, isRoom, isWindow } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { rememberShapeLosses } from "@hearth/engine/src/core/building-source";
import { isFurnishing } from "@hearth/engine/src/systems/furnishings/elements";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "@hearth/engine/src/systems/plumbing/elements";
import { isBeam, isPost } from "@hearth/engine/src/core/model/guards";
import { canonical, patchBetween, touched as touchedKeys, type Patch } from "../document";
import { docAt, seal, tip, redo as redoEntry, redoStack, undo as undoEntry, undoStack, type Entry, type History, type Loss } from "../history";
import { load, save } from "../file";
import { wallRuns } from "../runs";
import type { Doc } from "../schema/shapes";
import { toEngine } from "./engine";
import { importHouse } from "./import";
import { isService } from "./services";
export { shapeIdsOf, type ShapeIds } from "./shape-ids";
import { nameEntry, shadowStep, type Shadow, type ShadowIds, type StepRecord } from "./shadow";

export interface LiveMeta {
  /** The house's id and the time it was made: the model keeps neither (a document is not a record), the studio does. */
  id: string;
  createdAt: string;
}

export interface Live {
  history: History;
  /** Today's shape of the head. Same object until the head changes. */
  model: HouseModel;
  shadow: Shadow;
  meta: LiveMeta;
}

const derive = (h: History, meta: LiveMeta): HouseModel => {
  const shape = toEngine(h.head, { stamp: meta.createdAt, id: meta.id });
  // (the importer's record goes with the shape, as the document does: the ledger owes what the importer left out)
  rememberShapeLosses(shape, h.losses);
  return shape;
};

/**
 * Where each element of today's shape is in the model. The shape is derived from the head, so its ids are the head's, except where the shape joins or splits what the model keeps apart: a wall is
 * a run (the pieces the model cut at T-junctions are one wall to the shape), and a stack is one element for each storey it crosses (`<stack>@<storey>`).
 */
export function idsOfShape(doc: Doc, shape: HouseModel): { ids: ShadowIds; storeys: Map<string, string> } {
  const walls = new Map<string, string[]>();
  for (const run of wallRuns(doc).runs.values()) walls.set(run.id, run.pieces.map((p) => p.id));
  const ids: ShadowIds = {
    rooms: new Map(),
    walls,
    openings: new Map(),
    fixtures: new Map(),
    furnishings: new Map(),
    roofs: new Map(),
    posts: new Map(),
    beams: new Map(),
    services: new Map(),
    stacks: new Map(),
    runs: new Map(),
  };
  for (const e of Object.values(shape.elements) as HouseElement[]) {
    if (isRoom(e)) {
      if (doc.spaces[e.id]) ids.rooms.set(e.id, e.id);
    } else if (isDoor(e) || isWindow(e)) {
      if (doc.openings[e.id]) ids.openings.set(e.id, e.id);
    } else if (isPlumbingFixture(e)) {
      if (doc.fixtures[e.id]) ids.fixtures.set(e.id, e.id);
    } else if (isFurnishing(e)) {
      if (doc.furnishings[e.id]) ids.furnishings.set(e.id, e.id);
    } else if (isRoof(e)) {
      if (doc.roofs[e.id]) ids.roofs.set(e.id, e.id);
    } else if (isPost(e)) {
      if (doc.posts[e.id]) ids.posts.set(e.id, e.id);
    } else if (isBeam(e)) {
      if (doc.beams[e.id]) ids.beams.set(e.id, e.id);
    } else if (isPlumbingStack(e)) {
      const stack = e.id.split("@")[0]!;
      if (doc.stacks[stack]) ids.stacks.set(e.id, stack);
    } else if (isPlumbingRun(e)) {
      if (doc.runs[e.id]) ids.runs.set(e.id, e.id);
    } else if (isService(e)) {
      if (doc.fittings[e.id] || doc.lines[e.id] || doc.circuits[e.id] || doc.zones[e.id]) ids.services.set(e.id, e.id);
    }
  }
  const storeys = new Map<string, string>();
  for (const lv of shape.levels) if (doc.storeys[lv.id]) storeys.set(lv.id, lv.id);
  return { ids, storeys };
}

/** The studio's view of a history: the shape of its head, and where things are in it. */
export function liveOf(history: History, meta: LiveMeta, seq?: number): Live {
  const model = derive(history, meta);
  const { ids, storeys } = idsOfShape(history.head, model);
  return { history, model, meta, shadow: { history, ids, storeys, seq: seq ?? history.entries.length + 1, segments: 0 } };
}

// ---- Reading the history: what changed since --------------------------------------------------------------------------------

/** The place of a history: the digest of its last entry (of its first document, before any entry). It names the head without hashing it, and changes with every entry. */
export const revisionOf = (live: Pick<Live, "history">): string => live.history.entries.at(-1)?.digest ?? live.history.base;

export interface Changes {
  /** The revision the changes are since, and the revision the head is at. Equal when nothing changed. */
  from: string;
  to: string;
  /** The head, whole: the model's document. */
  head: Doc;
  /**
   * The entries since `from`, oldest first (a transaction, an undo, a break: each carries its `patch`). Null where `from` is not on this history and the changes were found by comparing the
   * document the reader had (`prev`) with the head.
   */
  entries: readonly Entry[] | null;
  /** What changed, as one net patch: each entity once, from what it was before the first of the entries to what it is after the last (an entity made and taken away in the span is no change). */
  patch: Patch;
  /** The entities the patch touches, as `collection/id` (`walls/w1`, `openings/o3`, `names/walls.w1`). */
  touched: ReadonlySet<string>;
}

/** Several patches, one after the other, as the one net patch: each entity once, from what it was before the first to what it is after the last. */
export function netPatch(patches: readonly Patch[]): Patch {
  const byEntity = new Map<string, Patch[number]>();
  for (const patch of patches) {
    for (const change of patch) {
      const key = `${change.c}/${change.id}`;
      const seen = byEntity.get(key);
      byEntity.set(key, seen ? { c: change.c, id: change.id, before: seen.before, after: change.after } : change);
    }
  }
  return [...byEntity.values()].filter((c) => canonical(c.before) !== canonical(c.after));
}

/**
 * What changed in the model since a revision a reader saw: the net patch of the entries after it, the entities it touches, and the head. A history is append-only (an undo is an entry), so the
 * revisions of one house are a line and `since` is a place on it; a house saved and opened again from its file has the same revisions. Where `since` is not on this history (another house, a
 * history that was replaced) the answer is the difference between `prev`, the document the reader built from, and the head (`entries` is then null); with no `prev`, or `since` null, it is null and
 * the reader reads the head whole.
 */
export function changesSince(live: Pick<Live, "history">, since: string | null, prev?: Doc): Changes | null {
  if (since === null) return null;
  const h = live.history;
  const at = since === h.base ? 0 : h.entries.findIndex((e) => e.digest === since) + 1;
  const to = revisionOf(live);
  if (at === 0 && since !== h.base) {
    if (!prev) return null;
    const patch = patchBetween(prev, h.head);
    return { from: since, to, head: h.head, entries: null, patch, touched: new Set(touchedKeys(patch)) };
  }
  const entries = h.entries.slice(at);
  const patch = netPatch(entries.map((e) => e.patch));
  return { from: since, to, head: h.head, entries, patch, touched: new Set(touchedKeys(patch)) };
}

export type Opened = { ok: true; live: Live; losses: readonly Loss[] } | { ok: false; reason: string };

/**
 * Open an old house, once, by the importer. Best effort: what the model cannot carry is listed in `losses` and the house opens without it. A house the importer cannot read at all is not opened,
 * and `reason` says so in words a person can read. Nothing is owed to an old house beyond this: it is saved in the new form from then on.
 */
export function openOld(old: HouseModel): Opened {
  let made: ReturnType<typeof importHouse>;
  try {
    made = importHouse(old, { snapMm: 60 });
  } catch {
    return { ok: false, reason: "This house could not be read." };
  }
  if (!made.ok) return { ok: false, reason: "This house could not be brought across: it has no walls the new model can use." };
  const meta = { id: old.id, createdAt: old.createdAt };
  return { ok: true, live: liveOf(made.history, meta), losses: made.history.losses };
}

export interface ApplyOptions {
  origin?: StepRecord["origin"];
  /** What the transaction is called (what undo shows). */
  label?: string;
  /** The time of the transaction (time is an input). */
  at?: string;
  /** Hold the result against a fresh import of the house the reducer made (default: no). */
  judge?: boolean;
}

export interface Applied {
  live: Live;
  record: StepRecord | null;
  /** The house the reducer made, which the person's command asked for; `live.model` is what the model made of it. */
  asked: HouseModel;
  /**
   * Why the edit is not (all) in the house, as a fixed code, or null where it is: `refused` (the house the commands made could not be imported, so nothing was done), or the code the model gave for
   * what it left out (`opening.overlap`, `fixture.outside-space`...). The studio turns the code into a sentence.
   */
  left: string | null;
}

/**
 * Apply commands to the house: the reducer gives them their meaning on today's shape, and what they did is committed as one transaction. A step the translator cannot follow ends in a logged
 * break (see above); nothing is refused. Where the commands change nothing, the same `Live` comes back.
 */
export function applyCommands(live: Live, commands: readonly Command[], reduce: (m: HouseModel, c: Command) => HouseModel, options: ApplyOptions = {}): Applied {
  let asked = live.model;
  for (const c of commands) asked = reduce(asked, c);
  if (asked === live.model) return { live, record: null, asked, left: null };
  const at = options.at ?? new Date().toISOString();
  const res = shadowStep(live.shadow, live.model, commands, asked, { origin: options.origin ?? "editor", at, note: options.label, judge: options.judge ?? false });
  // The step ended in no shadow only where even the house as the reducer made it cannot be imported: the edit is not applied, and the house stays as it was.
  if (!res.shadow) return { live, record: res.record, asked, left: "refused" };
  const left = res.record.dropped ? (res.record.reason ?? "dropped") : null;
  if (res.shadow.history === live.history) return { live, record: res.record, asked, left };
  return { live: liveOf(res.shadow.history, live.meta, res.shadow.seq), record: res.record, asked, left };
}

export type Stepped = { ok: true; live: Live } | { ok: false; reason: string };

/** Take back the latest edit that stands. Refused (with the reason in words) where a later edit touched the same things. */
export function undoLive(live: Live, at: string = new Date().toISOString()): Stepped {
  const r = undoEntry(live.history, { id: `u${live.history.entries.length + 1}`, at, author: { person: "studio" } });
  return r.ok ? { ok: true, live: liveOf(r.history, live.meta, live.shadow.seq) } : { ok: false, reason: "That edit cannot be taken back: something changed after it touched the same things." };
}

/** Put back the edit that was taken back last. */
export function redoLive(live: Live, at: string = new Date().toISOString()): Stepped {
  const r = redoEntry(live.history, { id: `r${live.history.entries.length + 1}`, at, author: { person: "studio" } });
  return r.ok ? { ok: true, live: liveOf(r.history, live.meta, live.shadow.seq) } : { ok: false, reason: "That edit cannot be put back: something changed after it was taken back." };
}

const noteOf = (e: { kind: string; tx?: { note?: string; id?: string }; note?: string }): string => e.tx?.note || e.note || "Edit";

/** What an undo and a redo would do, for the two buttons: how many steps stand each way, and what the next of each is called. */
export function stacksOf(live: Live): { undo: number; redo: number; undoLabel: string | null; redoLabel: string | null; undoLabels: string[]; redoLabels: string[] } {
  const u = undoStack(live.history);
  const r = redoStack(live.history);
  const undoLabels = u.map((e) => noteOf(e as never));
  // A redo puts back the edit the undo took back.
  const redoLabels = r.map((e) => (e.kind === "undo" ? noteOf((live.history.entries[e.undoes - 1] ?? e) as never) : "Edit"));
  return { undo: u.length, redo: r.length, undoLabel: undoLabels.at(-1) ?? null, redoLabel: redoLabels[0] ?? null, undoLabels, redoLabels };
}

// ---- The file ---------------------------------------------------------------------------------------------------------------

/**
 * The text the studio keeps: a first line with the house's id and the time it was made, then the history file (`hearth.house`), which carries everything else. `copyRev` is the revision of the
 * last derived copy of the house (the old-format file beside it) that is known to be written: a save writes the history first and the copy after, so a save that stops between the two leaves a
 * history ahead of its copy, and this says where the copy stands (see `openKept`).
 */
export function saveLive(live: Live, options: { copyRev?: string } = {}): string {
  // (`tip` is the revision the file is at, in the header, so that something that only moves the file about can read where it stands without reading the history: a snapshot, a backup)
  return `${JSON.stringify({ hearth: "studio-house", v: 1, ...live.meta, tip: revisionOf(live), ...(options.copyRev ? { copyRev: options.copyRev } : {}) })}\n${save(live.history)}`;
}

export type Loaded = { ok: true; live: Live; copyRev?: string } | { ok: false; reason: string };

/**
 * Read what `saveLive` wrote. A file that fails its checks is refused with a plain reason, never loaded part way. `verify: "full"` is for a file that did not come from this app's own storage (brought in,
 * shared, backed up): every entry and every snapshot is replayed from the start and digested, so that a snapshot undo would later start from cannot have been forged.
 */
export function loadLive(text: string, options: { verify?: "window" | "full" } = {}): Loaded {
  const cut = text.indexOf("\n");
  if (cut < 0) return { ok: false, reason: "The saved house is not in a form this version reads." };
  let meta: { hearth?: unknown; v?: unknown; id?: unknown; createdAt?: unknown; copyRev?: unknown };
  try {
    meta = JSON.parse(text.slice(0, cut));
  } catch {
    return { ok: false, reason: "The saved house is not in a form this version reads." };
  }
  if (meta.hearth !== "studio-house" || meta.v !== 1 || typeof meta.id !== "string" || typeof meta.createdAt !== "string") return { ok: false, reason: "The saved house is not in a form this version reads." };
  const file = load(text.slice(cut + 1), options.verify ? { verify: options.verify } : {});
  if (!file.ok) return { ok: false, reason: "The saved house is damaged, or was written by a newer version." };
  return { ok: true, live: liveOf(file.history, { id: meta.id, createdAt: meta.createdAt }), ...(typeof meta.copyRev === "string" ? { copyRev: meta.copyRev } : {}) };
}

/**
 * A house put back to how it stood at an earlier revision of its history. An edit like any other: one entry (a break whose patch is the whole difference, `why: "restore"`) that undo takes
 * back exactly, so that nothing the history held is lost by going back. Null where the revision is not on this history. The same live where the house already is what it was then.
 */
export function restoreLive(live: Live, revision: string, at: string = new Date().toISOString(), note = "Go back to an earlier version"): Live | null {
  const h = live.history;
  const k = revision === h.base ? 0 : h.entries.findIndex((e) => e.digest === revision) + 1;
  if (k === 0 && revision !== h.base) return null;
  const then = docAt(h, k);
  const patch = patchBetween(h.head, then);
  if (patch.length === 0 && then.name === h.head.name) return live;
  const entry = seal({ kind: "break" as const, seq: h.entries.length + 1, parent: tip(h), id: `restore${h.entries.length + 1}`, at, why: "restore", patch, ...(then.name !== h.head.name ? { name: then.name } : {}), note: note.slice(0, 200) });
  return liveOf({ ...h, entries: [...h.entries, entry], head: then, snapshots: [] }, live.meta, live.shadow.seq + 1);
}

/**
 * Rename a house on its history: one entry (a break with no patch, `why: "house.name"`) that names the house after it, which undo takes back exactly like any other edit. The name is not in any
 * collection of the model, so no operation holds it. The same live where the name is the one it has.
 */
export function renameLive(live: Live, rawName: string, at: string = new Date().toISOString(), note = "Rename the house"): Live {
  const name = rawName.slice(0, 80);
  const h = live.history;
  if (h.head.name === name) return live;
  const entry = nameEntry(h, name, at, `name${h.entries.length + 1}`, note);
  return liveOf({ ...h, entries: [...h.entries, entry], head: { ...h.head, name }, snapshots: [] }, live.meta, live.shadow.seq + 1);
}

/** The same history as it stood at an earlier revision (a place on it: `revisionOf`), or null where there is no such place on it. */
export function liveAt(live: Live, revision: string): Live | null {
  const h = live.history;
  const k = revision === h.base ? 0 : h.entries.findIndex((e) => e.digest === revision) + 1;
  if (k === 0 && revision !== h.base) return null;
  if (k === h.entries.length) return live;
  return liveOf({ ...h, entries: h.entries.slice(0, k), head: docAt(h, k), snapshots: [] }, live.meta);
}

/**
 * A house kept on a history, opened against the old-format house offered beside it. The history is the house: it is opened when it derives the offered house, and also when the offered house is
 * the house as it stood at `copyRev`, the revision its last confirmed copy was made at (a save stopped between the history and its copy: the history is ahead, and the copy is derived again, `copyStale`).
 * Null where the history is unreadable, is another house's, or the offered house is neither (it was changed by something else, or restored): the offered house is imported again instead.
 */
export function openKept(offered: HouseModel, text: string, options: { verify?: "window" | "full" } = {}): { live: Live; copyStale: boolean; copyRev: string } | null {
  const read = loadLive(text, options);
  if (!read.ok || read.live.meta.id !== offered.id) return null;
  if (offeredIsLive(offered, read.live)) return { live: read.live, copyStale: false, copyRev: revisionOf(read.live) };
  if (!read.copyRev) return null;
  const earlier = liveAt(read.live, read.copyRev);
  if (earlier && offeredIsLive(offered, earlier)) return { live: read.live, copyStale: true, copyRev: read.copyRev };
  return null;
}

/**
 * Is this history's house the house that was offered? A house kept on the history is opened from its file only if the old-format house that was offered beside it is what the history derives (its
 * elements, levels, settings and name, key order and all aside): a file that changed since, was edited by another tool, or restored from a snapshot is not the house that file holds, and the offered
 * house is imported again instead. Nothing is trusted that was not checked.
 */
export function offeredIsLive(offered: HouseModel, live: Live): boolean {
  const a = offered as unknown as Record<string, unknown>;
  const b = live.model as unknown as Record<string, unknown>;
  if (offered.id !== live.model.id || offered.name !== live.model.name) return false;
  for (const key of ["elements", "levels", "settings"]) if (canonical(a[key] ?? null) !== canonical(b[key] ?? null)) return false;
  return true;
}

/** Is this the same house as the other, edit for edit? (The test of a reload.) */
export const sameLive = (a: Live, b: Live): boolean => a.history.base === b.history.base && a.history.entries.length === b.history.entries.length && canonical(a.history.head) === canonical(b.history.head) && a.meta.id === b.meta.id;
