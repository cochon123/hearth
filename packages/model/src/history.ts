/**
 * The document is its history: an append-only list of entries, each holding what it changed (the patch) and, for
 * transactions, what was asked (the operations). The head document is the fold of the patches over the genesis.
 * Nothing here reads a clock or makes an id: the author supplies both.
 */
import { checkEverything } from "./check";
import { applyPatch, canonical, invert, touched, type Patch } from "./document";
import { digest } from "./hash";
import { reason, type Effect, type Reason } from "./reasons";
import { applyTransaction, type ApplyOptions } from "./transaction";
import { Transaction, type Author, type TransactionInput } from "./schema/operations";
import type { Doc } from "./schema/shapes";

/**
 * An entry is chained to the one before: `parent` is the previous entry's digest (the genesis's digest for the first), and `digest` covers the whole entry
 * but itself: parent, seq, kind, author, time, note, the transaction, the patch, the effects and where it was merged from. Change any of it, or insert,
 * drop or reorder an entry, and the chain breaks. `seq` is the entry's place, from 1, with no gaps.
 */
export interface MergedFrom {
  branch: string;
  baseSeq: number;
  /** The design pass may have continued under these turn ids before it was merged. */
  turns?: string[];
}

export type Entry =
  | { kind: "tx"; seq: number; parent: string; tx: Transaction; patch: Patch; effects: Effect[]; digest: string; mergedFrom?: MergedFrom }
  | { kind: "undo"; seq: number; parent: string; id: string; at: string; author: Author; undoes: number; patch: Patch; digest: string; mergedFrom?: MergedFrom; name?: string }
  /**
   * A logged break (contract v1.8): the house was imported again from the one the person is editing, because an edit could not be followed one operation at a time. The patch is the whole difference
   * between the house before and the house after, so that replay, snapshots and every digest hold; `why` is a code from a closed list (what could not be followed). It is never undone by an undo (an
   * undo takes it back, exactly: its patch is the whole difference), and it is where the history says honestly that it did not follow here (where no old house stands behind the edit, a break is the person's own edit). `note` is what the edit is called (what undo shows). `name` is the house's name after the break, present when it is not the name before: a name is
   * not an entity of any collection, so no patch holds it, and without it a replay, a saved file and a snapshot would give the house the name it had before.
   */
  | { kind: "break"; seq: number; parent: string; id: string; at: string; why: string; patch: Patch; digest: string; mergedFrom?: MergedFrom; name?: string; note?: string };

/** The whole document after the first `seq` entries, with its checksum: where a load can start without replaying what came before. */
export interface Snapshot {
  seq: number;
  doc: Doc;
  digest: string;
}

/** Something a house could not carry, or was changed to carry: what, where, and in words. Written by importers; kept with the history. */
export interface Loss {
  code: string;
  at: string;
  detail: string;
}

export interface History {
  genesis: Doc;
  /** The genesis's digest: the `parent` of the first entry. */
  base: string;
  entries: Entry[];
  head: Doc;
  losses: Loss[];
  /** Snapshots known so far (a loaded file has its own); `save` adds the ones the file policy asks for. */
  snapshots: Snapshot[];
}

export function createHistory(genesis: Doc, losses: Loss[] = []): History {
  return { genesis, base: digest(genesis), entries: [], head: genesis, losses, snapshots: [] };
}

/** An entry with its digest, from everything else in it. */
export function seal<E extends Omit<Entry, "digest">>(e: E): E & { digest: string } {
  return { ...e, digest: digest(e) };
}

export const entryDigest = (e: Entry): string => {
  const { digest: _digest, ...rest } = e;
  void _digest;
  return digest(rest);
};

/** The parent the next entry of a history has. */
export const tip = (h: Pick<History, "base" | "entries">): string => h.entries.at(-1)?.digest ?? h.base;

export const headSeq = (h: History): number => h.entries.length;

export type Committed = { ok: true; history: History; entry: Entry } | { ok: false; reasons: Reason[] };

/** Transaction entries by transaction id, kept for each list of entries so that finding one does not mean reading them all. */
const txIndex = new WeakMap<readonly Entry[], Map<string, Entry>>();
export function txById(entries: readonly Entry[]): Map<string, Entry> {
  let m = txIndex.get(entries);
  if (!m) {
    m = new Map();
    for (const e of entries) if (e.kind === "tx") m.set(e.tx.id, e);
    txIndex.set(entries, m);
  }
  return m;
}

/**
 * Accept a transaction onto the history. A transaction id is unique in one history: the same id with the same operations is an idempotent success (a retry, a
 * second window sending it again, a branch merged twice) and changes nothing; the same id with different operations is `tx.id-in-use`.
 */
export function commit(h: History, input: TransactionInput | Transaction, mergedFrom?: MergedFrom, options: ApplyOptions = {}): Committed {
  const parsed = Transaction.safeParse(input);
  const seen = parsed.success ? txById(h.entries).get(parsed.data.id) : undefined;
  if (parsed.success && seen && seen.kind === "tx") {
    if (canonical(seen.tx.ops) === canonical(parsed.data.ops)) return { ok: true, history: h, entry: seen };
    return { ok: false, reasons: [reason("tx.id-in-use", null, `tx/${seen.tx.id}`, { seq: seen.seq })] };
  }
  const applied = applyTransaction(h.head, input, options);
  if (!applied.ok) return applied;
  const entry: Entry = seal({ kind: "tx" as const, seq: h.entries.length + 1, parent: tip(h), tx: applied.tx, patch: applied.patch, effects: applied.effects, ...(mergedFrom ? { mergedFrom } : {}) });
  const entries = [...h.entries, entry];
  txIndex.set(entries, new Map(txById(h.entries)).set(applied.tx.id, entry));
  return { ok: true, history: { ...h, entries, head: applied.doc }, entry };
}

/**
 * The entries whose effect is not in force, by place. An entry is in force when it is made; an undo takes back what it undoes, and an undo that is itself taken back (a redo) puts that back: an
 * undo's own target flips with it, so that an edit taken back and put back stands again, and can be taken back again.
 */
export function undone(h: History): Set<number> {
  const gone = new Set<number>();
  const flip = (seq: number): void => {
    if (gone.has(seq)) gone.delete(seq);
    else gone.add(seq);
    const e = h.entries[seq - 1];
    if (e && e.kind === "undo") flip(e.undoes);
  };
  for (const e of h.entries) if (e.kind === "undo") flip(e.undoes);
  return gone;
}

/** Every structural check, on every storey: what a document must satisfy to be the head of a history. */
export function checkAll(doc: Doc): Reason[] {
  return checkEverything(doc);
}

export interface UndoInput {
  id: string;
  at: string;
  author: Author;
  /** Which entry to undo. Default: the latest that stands. */
  seq?: number;
  /** Set when the undo is replayed from a branch. */
  mergedFrom?: MergedFrom;
}

/**
 * Undo an entry by appending its inverse. It applies only if every entity it changed is still as that entry left it;
 * otherwise a later edit has touched the same things and the undo is refused, naming them. The result is then checked as
 * any transaction's is, on every storey, and refused with the reasons if it breaks a rule. Applying the undo of an undo is redo.
 */
export function undo(h: History, input: UndoInput): Committed {
  const target = input.seq !== undefined ? h.entries[input.seq - 1] : lastEntryToUndo(h);
  if (!target) return { ok: false, reasons: [reason("undo.nothing", null, null)] };
  const result = applyPatch(h.head, invert(target.patch));
  if (!result.ok) {
    return { ok: false, reasons: result.conflicts.map((c) => reason("undo.conflict", null, `${c.c}/${c.id}`, { entry: target.seq })) };
  }
  // The inverse fits the document, but the document has moved on since: an opening may now hang off the wall it is put back to the
  // length of, two walls may now cross. A house that breaks a structural rule never becomes the head, by undo or by anything else.
  // The house's name is not an entity of any collection, so no patch holds it: an entry that changed it says so (`name`), and taking that entry back, or putting it back, restores the name the house had before it.
  const restored = (target.kind === "break" || target.kind === "undo") && target.name !== undefined ? docAt(h, target.seq - 1).name : undefined;
  const doc = restored !== undefined ? { ...result.doc, name: restored } : result.doc;
  const broken = checkAll(doc);
  if (broken.length > 0) return { ok: false, reasons: broken };
  const entry: Entry = seal({ kind: "undo" as const, seq: h.entries.length + 1, parent: tip(h), id: input.id, at: input.at, author: input.author, undoes: target.seq, patch: invert(target.patch), ...(restored !== undefined ? { name: restored } : {}), ...(input.mergedFrom ? { mergedFrom: input.mergedFrom } : {}) });
  return { ok: true, history: { ...h, entries: [...h.entries, entry], head: doc }, entry };
}

/** The latest edit that stands: a transaction, or a logged break (where no old house stands behind an edit, a break is the person's own edit, and is taken back as exactly). Undo markers are skipped: after an undo, the next undo goes one step further back. */
function lastEntryToUndo(h: History): Entry | undefined {
  const gone = undone(h);
  for (let i = h.entries.length - 1; i >= 0; i--) {
    const e = h.entries[i]!;
    if ((e.kind === "tx" || e.kind === "break") && !gone.has(e.seq)) return e;
  }
  return undefined;
}

/** The transactions that stand, oldest first: what a person sees as the undo stack (an undo takes back the last of them). */
export function undoStack(h: History): Entry[] {
  const gone = undone(h);
  return h.entries.filter((e) => (e.kind === "tx" || e.kind === "break") && !gone.has(e.seq));
}

/**
 * The undos a redo would put back, the latest first: the undos that stand since the last transaction that stands. A new edit ends them (it is a transaction that stands), as in any editor.
 */
export function redoStack(h: History): Entry[] {
  const gone = undone(h);
  const out: Entry[] = [];
  for (let i = h.entries.length - 1; i >= 0; i--) {
    const e = h.entries[i]!;
    if (isTakingBack(h, e) && !gone.has(e.seq)) out.push(e);
    if ((e.kind === "tx" || e.kind === "break") && !gone.has(e.seq)) break;
  }
  return out;
}

/** An undo of an edit (not the undo of an undo, which is a redo and is not itself put back by a redo: that would take the edit away again). */
const isTakingBack = (h: History, e: Entry): boolean => e.kind === "undo" && (h.entries[e.undoes - 1]?.kind === "tx" || h.entries[e.undoes - 1]?.kind === "break");

/** Redo: undo the most recent undo that stands. */
export function redo(h: History, input: Omit<UndoInput, "seq">): Committed {
  const gone = undone(h);
  for (let i = h.entries.length - 1; i >= 0; i--) {
    const e = h.entries[i]!;
    if (isTakingBack(h, e) && !gone.has(e.seq)) return undo(h, { ...input, seq: e.seq });
    if ((e.kind === "tx" || e.kind === "break") && !gone.has(e.seq)) break;
  }
  return { ok: false, reasons: [reason("undo.nothing", null, null)] };
}

/** Rebuild a document from another and the entries after it, by their patches alone. */
export function replay(from: Doc, entries: readonly Entry[]): { ok: true; doc: Doc } | { ok: false; seq: number; why: "patch" } {
  let doc = from;
  for (const e of entries) {
    const next = applyPatch(doc, e.patch);
    if (!next.ok) return { ok: false, seq: e.seq, why: "patch" };
    doc = (e.kind === "break" || e.kind === "undo") && e.name !== undefined ? { ...next.doc, name: e.name } : next.doc;
  }
  return { ok: true, doc };
}

/** Is the chain whole: places contiguous from 1, each entry's parent the digest before it, each digest what the entry says it is? */
export function verifyChain(base: string, entries: readonly Entry[]): { ok: true } | { ok: false; seq: number; why: "seq" | "parent" | "digest" } {
  let parent = base;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (e.seq !== i + 1) return { ok: false, seq: i + 1, why: "seq" };
    if (e.parent !== parent) return { ok: false, seq: e.seq, why: "parent" };
    if (entryDigest(e) !== e.digest) return { ok: false, seq: e.seq, why: "digest" };
    parent = e.digest;
  }
  return { ok: true };
}

/** The document after the first `seq` entries, from the nearest snapshot at or before it. */
export function docAt(h: History, seq: number): Doc {
  const from = [...h.snapshots].filter((s) => s.seq <= seq).sort((a, b) => b.seq - a.seq)[0];
  const r = replay(from ? from.doc : h.genesis, h.entries.slice(from ? from.seq : 0, seq));
  if (!r.ok) throw new Error(`history is broken at entry ${r.seq}: ${r.why}`);
  return r.doc;
}

/** The entities an entry changed. */
export const touchedBy = (e: Entry): Set<string> => touched(e.patch);

export const sameDoc = (a: Doc, b: Doc): boolean => canonical(a) === canonical(b);
