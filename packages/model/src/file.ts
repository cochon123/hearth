/**
 * The file format, FROZEN at version 2 and changed only additively since: version 3 (contract v1.1, the operation `wall.setType`) and version 4 (v1.2, naming a space a transaction makes) and version 5 (v1.3, `stack.set` and `stack.remove`) and version 6 (v1.4, posts and beams) and version 7 (v1.5, finishes and furniture). Version 1 was the draft;
 * `MIGRATIONS[1]` brings a draft file here, `MIGRATIONS[2]` to `[4]` move the version only; `[5]` and `[6]` move the version only too (a document without posts and beams reads as one with none, and an empty collection is left out of the canonical text, so no digest changes). One versioned document, canonical JSON:
 *
 *   { format: "hearth.house", version: 7, genesis, entries, snapshots, losses, head }
 *
 *  - `genesis`: the whole document the history starts from.
 *  - `entries`: the history, each entry chained to the one before it (`parent`, `digest`; see history.ts) with its places `seq` = 1, 2, 3 ... with no gaps.
 *  - `snapshots`: `{ seq, doc, digest }`, the whole document after the first `seq` entries. There is always one at the head, and one every `SNAPSHOT_EVERY`
 *    entries, so a load starts near the end and never replays years of edits.
 *  - `losses`: `{ code, at, detail }`, what a house could not carry or was changed to carry (an importer writes it; it is kept and round-tripped).
 *  - `head`: the digest of the head document, the head snapshot's.
 *
 * Every digest covers stored integers only (tenths of a millimetre, permille, whole degrees); a float in a digested value is an error.
 * Loading checks the whole chain (cheap: it hashes each entry once), every snapshot's digest, and that the head snapshot is what the entries since the one before it
 * produce. `verify: "full"` replays everything from the genesis and checks every snapshot on the way. A file that fails is refused with a code and a place, never loaded part way.
 */
import { z } from "zod";
import { applyPatch, canonical, sameValue, type Patch } from "./document";
import { digest } from "./hash";
import { portOf } from "./catalogue";
import { portPlace, runStorey } from "./pipes";
import { replay, seal, verifyChain, type Entry, type History, type Loss, type Snapshot } from "./history";
import { Author, Transaction } from "./schema/operations";
import { COLLECTIONS, Doc } from "./schema/shapes";

export const FORMAT = "hearth.house" as const;
export const VERSION = 12 as const;
/** A snapshot is kept every this many entries (and always at the head). */
export const SNAPSHOT_EVERY = 64;

const Change = z.strictObject({ c: z.enum(COLLECTIONS), id: z.string(), before: z.unknown().nullable(), after: z.unknown().nullable() });
const Effect = z.strictObject({ code: z.string(), op: z.number().int().nullable(), at: z.string().nullable(), params: z.record(z.string(), z.union([z.string(), z.number().int()])) });
const MergedFrom = z.strictObject({ branch: z.string(), baseSeq: z.number().int().nonnegative(), turns: z.array(z.string()).optional() });

export const EntryShape = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("tx"),
    seq: z.number().int().positive(),
    parent: z.string(),
    tx: Transaction,
    patch: z.array(Change),
    effects: z.array(Effect),
    digest: z.string(),
    mergedFrom: MergedFrom.optional(),
  }),
  z.strictObject({ kind: z.literal("break"), seq: z.number().int().positive(), parent: z.string(), id: z.string(), at: z.string(), why: z.string().min(1).max(80), patch: z.array(Change), digest: z.string(), mergedFrom: MergedFrom.optional(), name: z.string().max(80).optional(), note: z.string().max(200).optional() }),
  z.strictObject({ kind: z.literal("undo"), seq: z.number().int().positive(), parent: z.string(), id: z.string(), at: z.string(), author: Author, undoes: z.number().int().positive(), patch: z.array(Change), digest: z.string(), mergedFrom: MergedFrom.optional(), name: z.string().max(80).optional() }),
]);

export const SnapshotShape = z.strictObject({ seq: z.number().int().nonnegative(), doc: Doc, digest: z.string() });
export const LossShape = z.strictObject({ code: z.string().min(1), at: z.string(), detail: z.string() });

export const FileShape = z.strictObject({
  format: z.literal(FORMAT),
  version: z.number().int().positive(),
  genesis: Doc,
  entries: z.array(EntryShape),
  snapshots: z.array(SnapshotShape).min(1),
  losses: z.array(LossShape),
  head: z.string(),
});

export type FileFault =
  | { code: "file.not-json" }
  | { code: "file.format" }
  | { code: "file.version"; found: number; supported: number }
  | { code: "file.shape"; path: string }
  | { code: "file.history"; seq: number; why: "patch" | "seq" | "parent" | "digest" }
  | { code: "file.snapshot"; seq: number }
  | { code: "file.head" };

class MigrationFault extends Error {
  constructor(readonly fault: FileFault) {
    super(fault.code);
  }
}

/** Where `MIGRATIONS[n]` turns version n data into version n + 1 data. */
export const MIGRATIONS: Record<number, (data: unknown) => unknown> = {
  1: migrateDraft,
  // Version 2 to 3 is additive (contract v1.1: the operation `wall.setType`). Nothing a version 2 file holds changes meaning, so the data is the same; only its version moves.
  2: (data) => ({ ...(data as Record<string, unknown>), version: 3 }),
  // Version 3 to 4 is additive too (contract v1.2: a space made by a transaction can be named in it).
  3: (data) => ({ ...(data as Record<string, unknown>), version: 4 }),
  // Version 4 to 5 is additive too (contract v1.3: the operations `stack.set` and `stack.remove`).
  4: (data) => ({ ...(data as Record<string, unknown>), version: 5 }),
  // Version 5 to 6 is additive too (contract v1.4: posts and beams).
  5: (data) => ({ ...(data as Record<string, unknown>), version: 6 }),
  // Version 6 to 7 is additive too (contract v1.5: finishes on the things they cover, and furnishings).
  6: (data) => ({ ...(data as Record<string, unknown>), version: 7 }),
  // Version 7 to 8 is additive too (contract v1.6: fittings, lines, circuits, zones and the house record).
  7: (data) => ({ ...(data as Record<string, unknown>), version: 8 }),
  // Version 8 to 9 adds pipes with open, tapped and stack ends and fixture traits (contract v1.7) and the logged break (v1.8), and **changes one invariant**: version 8 judged only drains, and kept a
  // supply or vent pipe as it was drawn; version 9 judges every pipe of a known system (a supply pipe cannot end on a stack, and a pipe joins ports of its own kind). A version 8 house that holds a
  // pipe version 9 refuses is repaired here, in the open: the history is untouched, one logged break is added after its last entry (the pipe's end left open where it was, the storey kept), and each repair is
  // written to the file's losses, so that the house loads, can be edited, and says what was done.
  8: migratePipes,
  // Version 9 to 10 is additive (contract v1.9: the header over an opening, `Opening.lintel`, and the operation `opening.setLintel`). An opening without one reads as it did.
  9: (data) => ({ ...(data as Record<string, unknown>), version: 10 }),
  // Version 10 to 11 is additive (contract v1.10: the engineer's check and the building office's approval in the house record, `house.set` takes them). A house without them reads as it did.
  10: (data) => ({ ...(data as Record<string, unknown>), version: 11 }),
  // Version 12 can name the follow-up turns included in a merged design pass. Earlier merges keep their original branch id.
  11: (data) => ({ ...(data as Record<string, unknown>), version: 12 }),
};

/** The ends a pipe of version 8 had that version 9 does not accept: a supply pipe on a stack, and a port of another kind than the pipe's. */
function refusedEnds(doc: Doc, r: Doc["runs"][string]): { which: "from" | "to"; why: string }[] {
  const wanted = PIPE_PORT[r.system];
  if (!wanted) return [];
  const out: { which: "from" | "to"; why: string }[] = [];
  for (const which of ["from", "to"] as const) {
    const end = r[which];
    if ("stack" in end) {
      if (r.system !== "drain" && r.system !== "vent") out.push({ which, why: "a supply pipe cannot end on a stack" });
    } else if ("fixture" in end) {
      const f = doc.fixtures[end.fixture];
      const port = f && portOf(f.kind, end.port);
      if (port && port.type !== wanted) out.push({ which, why: `its end was on a ${port.type} port of a fixture, and the pipe carries ${r.system}` });
    }
  }
  return out;
}
const PIPE_PORT: Record<string, string> = { drain: "drain", vent: "vent", "supply-cold": "water-cold", "supply-hot": "water-hot" };

/** Version 8 to 9: leave open each end version 9 refuses, as one logged break after the last entry, and write what was done to the losses. */
function migratePipes(data: unknown): unknown {
  const moved = { ...(data as Record<string, unknown>), version: 9 };
  const parsed = FileShape.safeParse(moved);
  // (a file that is not a house at all is refused by the shape check that follows, with its place)
  if (!parsed.success) return moved;
  const file = parsed.data;
  const head = file.snapshots.at(-1)!;
  const doc = head.doc as Doc;
  const patch: Patch = [];
  const losses: Loss[] = [];
  for (const r of Object.values(doc.runs).sort((x, y) => (x.id < y.id ? -1 : 1))) {
    const refused = refusedEnds(doc, r);
    if (refused.length === 0) continue;
    // The storey is kept: said outright, so that an end left open does not take it away.
    const storey = runStorey(doc, r);
    let next = { ...r, ...(storey ? { storey } : {}) };
    for (const { which, why } of refused) {
      const end = r[which];
      const place = "stack" in end ? doc.stacks[end.stack]?.at : "fixture" in end && doc.fixtures[end.fixture] ? portPlace(doc, end.fixture, end.port) : undefined;
      if (!place) continue;
      const portHeight = "fixture" in end ? (portOf(doc.fixtures[end.fixture]!.kind, end.port)?.elevation ?? 0) : undefined;
      next = {
        ...next,
        [which]: { open: true as const },
        path: (which === "from" ? [place, ...next.path] : [...next.path, place]) as Doc["runs"][string]["path"],
        ...(portHeight !== undefined && next.elevation === undefined ? { elevation: portHeight as Doc["runs"][string]["drop"] } : {}),
      };
      losses.push({ code: "run.migrated", at: `runs/${r.id}`, detail: `${why}: that end of the pipe is left open where it was` });
    }
    patch.push({ c: "runs", id: r.id, before: r, after: next });
  }
  if (patch.length === 0) return moved;
  const after = applyPatch(doc, patch);
  if (!after.ok) return moved;
  const last = file.entries.at(-1) as Entry | undefined;
  const at = !last ? "" : last.kind === "tx" ? last.tx.at : last.at;
  const entry = seal({ kind: "break" as const, seq: file.entries.length + 1, parent: last?.digest ?? digest(file.genesis), id: "migrate-9", at, why: "file.migrated", patch });
  const snapshot: Snapshot = { seq: entry.seq, doc: after.doc, digest: digest(after.doc) };
  return { ...moved, entries: [...file.entries, entry], snapshots: [...file.snapshots, snapshot], losses: [...file.losses, ...losses], head: snapshot.digest };
}

// ---- Saving ------------------------------------------------------------------------------------------------------------

/** The snapshots a file of this history has: the ones it already has, one at the head, and one every SNAPSHOT_EVERY entries after the last it has. */
export function snapshotsOf(h: History): Snapshot[] {
  const n = h.entries.length;
  const have = new Map(h.snapshots.filter((s) => s.seq <= n).map((s) => [s.seq, s]));
  const last = Math.max(0, ...have.keys());
  const wanted = new Set<number>([n]);
  for (let k = (Math.floor(last / SNAPSHOT_EVERY) + 1) * SNAPSHOT_EVERY; k < n; k += SNAPSHOT_EVERY) wanted.add(k);
  let at: Snapshot = { seq: 0, doc: h.genesis, digest: "" };
  const out = new Map(have);
  for (const seq of [...new Set([...have.keys(), ...wanted])].sort((a, b) => a - b)) {
    let snap = have.get(seq);
    if (!snap) {
      const r = replay(at.doc, h.entries.slice(at.seq, seq));
      if (!r.ok) throw new Error(`history is broken at entry ${r.seq}`);
      snap = { seq, doc: r.doc, digest: digest(r.doc) };
      out.set(seq, snap);
    }
    at = snap;
  }
  return [...out.values()].sort((a, b) => a.seq - b.seq);
}

/** The history with the snapshots a file of it would have, so that the next `save` and `docAt` can use them. */
export function withSnapshots(h: History): History {
  return { ...h, snapshots: snapshotsOf(h) };
}

export function save(h: History): string {
  const snapshots = snapshotsOf(h);
  return canonical({ format: FORMAT, version: VERSION, genesis: h.genesis, entries: h.entries, snapshots, losses: h.losses, head: snapshots.at(-1)!.digest });
}

// ---- Loading -----------------------------------------------------------------------------------------------------------

export interface LoadOptions {
  /** `window` (default): the head snapshot is checked against the entries since the one before it. `full`: everything is replayed from the genesis. */
  verify?: "window" | "full";
}

export function load(text: string, options: LoadOptions = {}): { ok: true; history: History } | { ok: false; fault: FileFault } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, fault: { code: "file.not-json" } };
  }
  if (!data || typeof data !== "object" || (data as { format?: unknown }).format !== FORMAT) return { ok: false, fault: { code: "file.format" } };
  let version = (data as { version?: unknown }).version;
  if (typeof version !== "number" || version < 1 || version > VERSION) return { ok: false, fault: { code: "file.version", found: Number(version), supported: VERSION } };
  try {
    while (version < VERSION) {
      const step = MIGRATIONS[version];
      if (!step) return { ok: false, fault: { code: "file.version", found: version, supported: VERSION } };
      data = step(data);
      version += 1;
    }
  } catch (e) {
    if (e instanceof MigrationFault) return { ok: false, fault: e.fault };
    throw e;
  }
  const parsed = FileShape.safeParse(data);
  if (!parsed.success) return { ok: false, fault: { code: "file.shape", path: parsed.error.issues[0]?.path.join(".") ?? "" } };
  const file = parsed.data;
  const entries = file.entries as unknown as Entry[];
  const n = entries.length;

  // 1. The chain: places, parents, digests. Cheap: each entry is hashed once.
  const base = digest(file.genesis);
  const chain = verifyChain(base, entries);
  if (!chain.ok) return { ok: false, fault: { code: "file.history", seq: chain.seq, why: chain.why } };

  // 2. The snapshots: ascending places within the history, each with the digest of its document, one at the head, and the head's digest is the file's.
  const snaps = file.snapshots as Snapshot[];
  for (let i = 0; i < snaps.length; i++) {
    const s = snaps[i]!;
    if (s.seq > n || (i > 0 && s.seq <= snaps[i - 1]!.seq) || digest(s.doc) !== s.digest) return { ok: false, fault: { code: "file.snapshot", seq: s.seq } };
  }
  const headSnap = snaps.at(-1)!;
  if (headSnap.seq !== n) return { ok: false, fault: { code: "file.snapshot", seq: headSnap.seq } };
  if (headSnap.digest !== file.head) return { ok: false, fault: { code: "file.head" } };

  // 3. What the snapshots claim is what the entries produce: from the snapshot before the head (or the genesis), or from the genesis for every one.
  let cur: { seq: number; doc: Doc } = { seq: 0, doc: file.genesis };
  if (options.verify !== "full" && snaps.length > 1) cur = snaps[snaps.length - 2]!;
  for (const s of options.verify === "full" ? snaps : [headSnap]) {
    if (s.seq < cur.seq) continue;
    const r = replay(cur.doc, entries.slice(cur.seq, s.seq));
    if (!r.ok) return { ok: false, fault: { code: "file.history", seq: r.seq, why: "patch" } };
    if (digest(r.doc) !== s.digest) return { ok: false, fault: { code: "file.snapshot", seq: s.seq } };
    cur = { seq: s.seq, doc: r.doc };
  }
  return { ok: true, history: { genesis: file.genesis, base, entries, head: headSnap.doc, losses: file.losses as Loss[], snapshots: snaps } };
}

// ---- Migration from the draft format (version 1) -----------------------------------------------------------------------

type Raw = Record<string, unknown>;

/** Effects once held a float; a digest covers integers only. */
function wholeParams(params: unknown): unknown {
  if (!params || typeof params !== "object") return params;
  return Object.fromEntries(Object.entries(params as Raw).map(([k, v]) => [k, typeof v === "number" ? Math.round(v) : v]));
}

/**
 * In the draft a roof covered every space of its storey that was not open to the sky, and every void standing up into it, whatever those were at the time. In version 2 a
 * roof names its spaces. The same set, at every step, is what a draft roof meant.
 */
function coveredBy(doc: Doc, storey: string): string[] {
  return Object.values(doc.spaces)
    .filter((s) => (s.storey === storey && s.intent !== "open-to-sky") || s.span === storey)
    .map((s) => s.id)
    .sort();
}

/** The draft's roofs as version 2 roofs in this document: each names what it covered. A roof covering nothing (no spaces yet) cannot be one; it is left out and written to the losses. */
function roofsOf(doc: Doc, draftRoofs: Doc["roofs"], losses: Loss[], at: string): Doc["roofs"] {
  const out: Record<string, Doc["roofs"][string]> = {};
  for (const r of Object.values(draftRoofs)) {
    const spaces = coveredBy(doc, r.storey);
    if (spaces.length > 0) out[r.id] = { ...r, spaces: spaces as never };
    else if (!losses.some((l) => l.at === `roofs/${r.id}`)) losses.push({ code: "roof.no-spaces", at: `roofs/${r.id}`, detail: `the draft roof covered every space of its storey, and there were none yet (${at})` });
  }
  return out;
}

/** What a document of the draft format needs to be a document of version 2: its roofs name their spaces. */
function migrateDoc(doc: Raw, losses: Loss[]): Raw {
  const d = doc as unknown as Doc;
  return { ...doc, roofs: roofsOf(d, d.roofs ?? {}, losses, "genesis") };
}

/**
 * Draft (version 1) to version 2. The draft's entries each carried the checksum of the whole document after them; those are checked first, so that a damaged
 * draft file is not made whole by migrating it. Then every entry is chained, effects are made whole numbers, a snapshot is written at the head, and the loss list starts empty.
 */
function migrateDraft(data: unknown): unknown {
  const d = data as Raw;
  const entries = d.entries;
  if (!d.genesis || typeof d.genesis !== "object" || !Array.isArray(entries)) return { ...d, version: 2 };
  const losses: Loss[] = [];
  const genesis = migrateDoc(d.genesis as Raw, losses);
  let draft = d.genesis as Doc;
  let now = genesis as unknown as Doc;
  const base = digest(now);
  let parent = base;
  const out: unknown[] = [];
  entries.forEach((raw, i) => {
    const e = raw as Raw;
    if (e.seq !== i + 1) throw new MigrationFault({ code: "file.history", seq: i + 1, why: "seq" });
    const patch = e.patch as Patch;
    // The draft's own integrity: the document after the entry has the checksum the entry says.
    const was = applyPatch(draft, patch);
    if (!was.ok) throw new MigrationFault({ code: "file.history", seq: i + 1, why: "patch" });
    draft = was.doc;
    if (digest(draft) !== e.digest) throw new MigrationFault({ code: "file.history", seq: i + 1, why: "digest" });
    // The same step in version 2: what the patch did, except to roofs; then each roof is what the draft's roof was, naming what it covered after this step.
    const rest = patch.filter((c) => c.c !== "roofs");
    const stepped = applyPatch(now, rest);
    if (!stepped.ok) throw new MigrationFault({ code: "file.history", seq: i + 1, why: "patch" });
    const wanted = roofsOf(stepped.doc, draft.roofs, losses, `entry ${i + 1}`);
    const roofChanges: Patch = [];
    for (const id of [...new Set([...Object.keys(now.roofs), ...Object.keys(wanted)])].sort()) {
      const before = now.roofs[id] ?? null;
      const after = wanted[id] ?? null;
      if (!sameValue(before, after)) roofChanges.push({ c: "roofs", id, before, after });
    }
    const migrated: Patch = [...rest, ...roofChanges];
    const next = applyPatch(now, migrated);
    if (!next.ok) throw new MigrationFault({ code: "file.history", seq: i + 1, why: "patch" });
    now = next.doc;
    const { digest: _old, effects, patch: _patch, ...restOf } = e;
    void _old;
    void _patch;
    const entry = seal({ ...restOf, parent, patch: migrated, ...(effects ? { effects: (effects as Raw[]).map((x) => ({ ...x, params: wholeParams(x.params) })) } : {}) } as Omit<Entry, "digest">);
    out.push(entry);
    parent = entry.digest;
  });
  if (digest(draft) !== d.head) throw new MigrationFault({ code: "file.head" });
  const snapshot: Snapshot = { seq: out.length, doc: now, digest: digest(now) };
  return { format: FORMAT, version: 2, genesis, entries: out, snapshots: [snapshot], losses, head: snapshot.digest };
}
