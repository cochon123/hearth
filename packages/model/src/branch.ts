/**
 * An AI turn is a branch. It starts from a revision of the main line, works on its own history, and either merges or is
 * thrown away. The person keeps editing the main line meanwhile.
 *
 * The merge rule (DRAFT, deliberately conservative, no CRDT):
 *  1. Replay every entry of the branch, in order, on the CURRENT main line: its transactions, fallback patches, and the undos it made inside itself (an undo of a
 *     transaction the turn replayed, so a rename that was taken back is not published). The structural checks run again. A transaction that is
 *     rejected there, or an undo that does not apply, stops the merge.
 *  2. Collect what the person changed on the main line since the branch began, and what the branch changed (both as it
 *     was made and as it replays). Widen both by following references and place (a fixture reaches the room it stands in, a
 *     wall the rooms it bounds). If one side's changes are in the other's widened set, or both reach the same room, the merge
 *     stops and names the entities: the AI is told and repairs, or the person chooses.
 *     With `keepPerson`, a meeting does not stop the merge: the pass lands, and on every part the person changed that it also reached, the person's values are put back (field by field: what the person
 *     did not change stays as the pass made it), in one entry the history keeps (`why: "kept.person"`). The merge still stops where the replay itself is rejected or the result breaks a rule.
 *  3. If a gate is given (the ledger: "no new failures against the start"), it runs on the merged result; a refusal
 *     stops the merge.
 *  Nothing is partly merged. Undoing a turn is `undoTurn`: the inverse of its entries, applied on top of the history, which
 *  is refused if the person has since edited what the turn changed.
 */
import { applyPatch, canonical, invert, type Change, type Patch } from "./document";
import { checkAll, commit, createHistory, docAt, seal, tip, txById, undo, type Entry, type History } from "./history";
import { reason, type Reason } from "./reasons";
import { reach } from "./relations";
import type { Author, Transaction, TransactionInput } from "./schema/operations";
import type { Doc } from "./schema/shapes";

export interface Branch {
  name: string;
  /** The main line's revision this branch began from. */
  baseSeq: number;
  history: History;
}

export function openBranch(main: History, name: string): Branch {
  const seq = main.entries.length;
  return { name, baseSeq: seq, history: createHistory(main.head) };
}

export function branchCommit(b: Branch, tx: TransactionInput | Transaction): { ok: true; branch: Branch } | { ok: false; reasons: Reason[] } {
  const r = commit(b.history, tx);
  return r.ok ? { ok: true, branch: { ...b, history: r.history } } : r;
}

export type MergeStop =
  | { code: "merge.rejected"; tx: string; reasons: Reason[] }
  | { code: "merge.touched"; entities: string[] }
  | { code: "merge.gate"; reasons: Reason[] }
  | { code: "merge.empty" };

/** `kept`: with `keepPerson`, the parts (`collection/id`, and `house/name`) whose values the person changed that were put back over the pass's. */
export type Merged = { ok: true; history: History; entries: Entry[]; kept?: string[] } | { ok: false; stop: MergeStop };

const keys = (p: Patch): string[] => p.map((c) => `${c.c}/${c.id}`);

export function mergeBranch(main: History, b: Branch, options: { gate?: (merged: Doc, before: Doc) => Reason[]; turns?: string[]; keepPerson?: boolean } = {}): Merged {
  if (b.history.entries.length === 0) return { ok: false, stop: { code: "merge.empty" } };
  const previous = main.entries.filter((e) => e.mergedFrom?.branch === b.name && e.mergedFrom.baseSeq === b.baseSeq);
  if (previous.length === b.history.entries.length && b.history.entries.every((e, i) => {
    const saved = previous[i]!;
    if (e.kind === "tx") return saved.kind === "tx" && e.tx.id === saved.tx.id && canonical(e.tx.ops) === canonical(saved.tx.ops);
    return saved.kind === e.kind && saved.id === e.id && canonical(e.patch) === canonical(saved.patch) && e.name === saved.name;
  })) return { ok: true, history: main, entries: previous };
  // A branch whose transactions are all on the main line already (the same ids with the same operations) was merged: merging it again changes nothing.
  const onMain = txById(main.entries);
  const txs = b.history.entries.filter((e) => e.kind === "tx");
  if (txs.length === b.history.entries.length && txs.every((e) => {
    const saved = onMain.get(e.tx.id);
    return saved?.kind === "tx" && canonical(e.tx.ops) === canonical(saved.tx.ops);
  })) {
    return { ok: true, history: main, entries: txs.map((e) => onMain.get(e.tx.id)!) };
  }
  const baseDoc = docAt(main, b.baseSeq);
  const person = main.entries.slice(b.baseSeq);

  // 1. Replay on the current main line, every entry in order: transactions, and the undos the turn made inside itself. A turn that tried something and took
  // it back must not publish what it took back; an undo that does not apply on the main line stops the merge like a transaction that is rejected.
  let h = main;
  const added: Entry[] = [];
  const resolved = new Set<string>(); // with `keepPerson`: the parts a replayed step found changed by the person, and left theirs
  const placeOf = new Map<number, number>(); // the branch's entry places -> the places they took on the main line
  const mergedFrom = { branch: b.name, baseSeq: b.baseSeq, ...(options.turns?.length ? { turns: [...options.turns] } : {}) };
  for (const e of b.history.entries) {
    if (e.kind === "tx") {
      const r = commit(h, e.tx, mergedFrom);
      if (!r.ok) return { ok: false, stop: { code: "merge.rejected", tx: e.tx.id, reasons: r.reasons } };
      if (r.history === h) return { ok: false, stop: { code: "merge.rejected", tx: e.tx.id, reasons: [reason("tx.id-in-use", null, `tx/${e.tx.id}`)] } };
      h = r.history;
      added.push(r.entry);
      placeOf.set(e.seq, r.entry.seq);
    } else if (e.kind === "break") {
      // A fallback from the translator already contains the exact before/after values.
      // Apply it to the current head with those preconditions and check the combined document.
      let patch = e.patch;
      let applied = applyPatch(h.head, patch);
      if (!applied.ok) {
        const conflicts = new Set(applied.conflicts.map((c) => `${c.c}/${c.id}`));
        if (!options.keepPerson) return { ok: false, stop: { code: "merge.touched", entities: [...conflicts].sort() } };
        // The person changed what the pass's step changed: their values stay (field by field), and the step's other fields land.
        const doc = h.head as unknown as Record<string, Record<string, unknown>>;
        patch = e.patch.flatMap((ch) => {
          if (!conflicts.has(`${ch.c}/${ch.id}`)) return [ch];
          resolved.add(`${ch.c}/${ch.id}`);
          const found = doc[ch.c]?.[ch.id] ?? null;
          const after = fieldwise(ch.before, found, ch.after);
          return canonical(after) === canonical(found) ? [] : [{ ...ch, before: found, after }];
        });
        applied = applyPatch(h.head, patch);
        if (!applied.ok) return { ok: false, stop: { code: "merge.touched", entities: applied.conflicts.map((c) => `${c.c}/${c.id}`).sort() } };
      }
      const head = e.name === undefined ? applied.doc : { ...applied.doc, name: e.name };
      const reasons = patch.length > 0 ? checkAll(head) : [];
      if (reasons.length > 0) return { ok: false, stop: { code: "merge.rejected", tx: e.id, reasons } };
      const { digest: _digest, ...content } = e;
      const entry = seal({ ...content, patch, seq: h.entries.length + 1, parent: tip(h), mergedFrom });
      h = { ...h, entries: [...h.entries, entry], head };
      added.push(entry);
      placeOf.set(e.seq, entry.seq);
    } else {
      const target = placeOf.get(e.undoes);
      const r = target === undefined ? { ok: false as const, reasons: [reason("undo.nothing", null, null)] } : undo(h, { id: e.id, at: e.at, author: e.author, seq: target, mergedFrom });
      if (!r.ok) return { ok: false, stop: { code: "merge.rejected", tx: e.id, reasons: r.reasons } };
      h = r.history;
      added.push(r.entry);
      placeOf.set(e.seq, r.entry.seq);
    }
  }

  // 2. Did the person change anything the branch touches, directly or by reference?
  if (person.length > 0) {
    const mine = new Set<string>();
    for (const e of b.history.entries) for (const k of keys(e.patch)) mine.add(k);
    for (const e of added) for (const k of keys(e.patch)) mine.add(k);
    const theirs = new Set<string>();
    for (const e of person) for (const k of keys(e.patch)) theirs.add(k);
    // The house's name is not in any collection: a rename on either side is the entity `house/name`, and two of them meet.
    const names = (es: readonly Entry[]) => es.some((e) => (e.kind === "break" || e.kind === "undo") && e.name !== undefined);
    if (names(b.history.entries)) mine.add("house/name");
    if (names(person)) theirs.add("house/name");
    const wideMine = reach(mine, main.head, h.head, baseDoc, b.history.head);
    const wideTheirs = reach(theirs, main.head, h.head, baseDoc);
    const meet = new Set<string>();
    for (const k of theirs) if (wideMine.has(k)) meet.add(k);
    for (const k of mine) if (wideTheirs.has(k)) meet.add(k);
    // Both sides working in the same room is a meeting too, whatever each touched in it. Only rooms count here: every wall shares
    // its wall type, and that is not a collision.
    for (const k of wideMine) if (k.startsWith("spaces/") && wideTheirs.has(k)) meet.add(k);
    if (meet.size > 0) {
      if (!options.keepPerson) return { ok: false, stop: { code: "merge.touched", entities: [...meet].sort() } };
      const kept = keepPersonValues(main, h, baseDoc, [...meet].filter((k) => theirs.has(k)), mergedFrom, atOf(added.at(-1) ?? main.entries.at(-1)));
      if (!kept.ok) return { ok: false, stop: kept.stop };
      if (kept.entry) {
        h = kept.history;
        added.push(kept.entry);
      }
      const gate = options.gate?.(h.head, main.head) ?? [];
      if (gate.length > 0) return { ok: false, stop: { code: "merge.gate", reasons: gate } };
      return { ok: true, history: h, entries: added, kept: [...new Set([...resolved, ...kept.parts])].sort() };
    }
  }

  // 3. The gate.
  const gate = options.gate?.(h.head, main.head) ?? [];
  if (gate.length > 0) return { ok: false, stop: { code: "merge.gate", reasons: gate } };
  return { ok: true, history: h, entries: added, ...(resolved.size > 0 ? { kept: [...resolved].sort() } : {}) };
}

const atOf = (e: Entry | undefined): string => (e ? (e.kind === "tx" ? e.tx.at : e.at) : "");

/**
 * Put the person's values back on the parts both sides changed, on top of the replayed pass `h`: for each part (`collection/id`, or `house/name`), what the person changed since the pass began
 * (`base` to the main line's head) is set again over what the pass made, field by field, so the fields only the pass changed stay as it made them. A part the person removed stays removed; a part the
 * person made is theirs whole. One entry holds all of it, so that undoing the merged pass takes everything back together.
 */
function keepPersonValues(main: History, h: History, base: Doc, meeting: string[], mergedFrom: Entry["mergedFrom"], at: string): { ok: true; history: History; entry: Entry | null; parts: string[] } | { ok: false; stop: MergeStop } {
  const patch: Patch = [];
  const parts: string[] = [];
  const doc = h.head as unknown as Record<string, Record<string, unknown>>;
  const mine = main.head as unknown as Record<string, Record<string, unknown>>;
  const was = base as unknown as Record<string, Record<string, unknown>>;
  for (const key of meeting.sort()) {
    if (key === "house/name") continue;
    const slash = key.indexOf("/");
    const c = key.slice(0, slash), id = key.slice(slash + 1);
    const pass = doc[c]?.[id] ?? null, person = mine[c]?.[id] ?? null, before = was[c]?.[id] ?? null;
    const after = fieldwise(before, person, pass);
    if (canonical(after) === canonical(pass)) continue;
    patch.push({ c: c as Change["c"], id, before: pass, after });
    parts.push(key);
  }
  const name = meeting.includes("house/name") && h.head.name !== main.head.name ? main.head.name : undefined;
  if (name !== undefined) parts.push("house/name");
  if (patch.length === 0 && name === undefined) return { ok: true, history: h, entry: null, parts: [] };
  const applied = applyPatch(h.head, patch);
  if (!applied.ok) return { ok: false, stop: { code: "merge.touched", entities: applied.conflicts.map((x) => `${x.c}/${x.id}`).sort() } };
  const head = name === undefined ? applied.doc : { ...applied.doc, name };
  const reasons = patch.length > 0 ? checkAll(head) : [];
  if (reasons.length > 0) return { ok: false, stop: { code: "merge.rejected", tx: "kept.person", reasons } };
  const entry: Entry = seal({ kind: "break" as const, seq: h.entries.length + 1, parent: tip(h), id: `keep-${mergedFrom?.branch ?? "turn"}`, at, why: "kept.person", patch, mergedFrom, ...(name !== undefined ? { name } : {}), note: "Keep what you changed meanwhile" });
  return { ok: true, history: { ...h, entries: [...h.entries, entry], head }, entry, parts };
}

/** Three-way on the fields of one record: where the person changed a field since `before`, their value; every other field as `pass` has it. A record that is not an object on all sides is the person's, whole. */
function fieldwise(before: unknown, person: unknown, pass: unknown): unknown {
  const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
  if (!record(before) || !record(person) || !record(pass)) return person;
  const out: Record<string, unknown> = { ...pass };
  for (const f of new Set([...Object.keys(before), ...Object.keys(person)])) {
    if (canonical(before[f] ?? null) === canonical(person[f] ?? null)) continue;
    if (SET_FIELDS.has(f)) {
      // What both sides left out adds up: the person's removal and the pass's are both kept.
      const together = mergeExclusions(before[f], person[f], pass[f]);
      if (together === undefined) delete out[f];
      else out[f] = together;
    } else if (person[f] === undefined) delete out[f];
    else out[f] = person[f];
  }
  return out;
}

/** The fields that hold what was left out of a room's or the entrance's automatic dressing: two sides each add to them, so neither side's value replaces the other's. */
const SET_FIELDS: ReadonlySet<string> = new Set(["dressing", "entranceDressing"]);

/**
 * Three-way on a list of exclusions (`all`, `kinds`, `pieces`). Each member stays where the pass has it, goes where the person took it out, and arrives where the person
 * put it in. `all` is one yes or no, and the person's wins where they changed it.
 */
function mergeExclusions(before: unknown, person: unknown, pass: unknown): Record<string, unknown> | undefined {
  const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const b = record(before), p = record(person), q = record(pass);
  const out: Record<string, unknown> = {};
  const all = canonical(b.all ?? null) !== canonical(p.all ?? null) ? p.all : q.all;
  if (all === true) out.all = true;
  for (const field of ["kinds", "pieces"] as const) {
    const was = new Set(list(b[field])), theirs = new Set(list(p[field]));
    const members = new Set(list(q[field]).filter((x) => !(was.has(x) && !theirs.has(x))));
    for (const x of theirs) if (!was.has(x)) members.add(x);
    if (members.size > 0) out[field] = [...members].sort();
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Undo a merged turn: the inverse of its entries, newest first, on top of the history. Refused if the person has edited what the turn changed. */
export function undoTurn(main: History, seqs: readonly number[], input: { id: string; at: string; author: Author }): { ok: true; history: History } | { ok: false; reasons: Reason[] } {
  let doc = main.head;
  const merged: Patch = [];
  for (const s of [...seqs].sort((a, b) => b - a)) {
    const e = main.entries[s - 1];
    if (!e) return { ok: false, reasons: [reason("undo.nothing", null, null)] };
    merged.push(...invert(e.patch));
  }
  const r = applyPatch(doc, merged);
  if (!r.ok) return { ok: false, reasons: r.conflicts.map((c) => reason("undo.conflict", null, `${c.c}/${c.id}`)) };
  doc = r.doc;
  const broken = checkAll(doc);
  if (broken.length > 0) return { ok: false, reasons: broken };
  const entry: Entry = seal({ kind: "undo" as const, seq: main.entries.length + 1, parent: tip(main), id: input.id, at: input.at, author: input.author, undoes: Math.max(...seqs), patch: merged });
  return { ok: true, history: { ...main, entries: [...main.entries, entry], head: doc } };
}
