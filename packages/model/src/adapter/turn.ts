/**
 * An AI turn is a branch of the house's history (stage 5 of docs/rebuild/step4-switch.md, plan D2), over `Live`: the studio's view of a history, where today's commands are translated into transactions.
 *
 * - `openTurn` takes a branch from the head of the main line. The branch is a `Live` of its own (its own history, starting from that head), and the turn's commands are applied to it exactly as the
 *   person's are applied to theirs (`applyTurn`). The main line is not touched while the turn runs: the person goes on editing it.
 * - `mergeTurn` replays the turn's transactions on the main line as it is now, runs every check again, and stops (nothing partly merged) where one is rejected or the person has changed what the turn
 *   touched, directly or by reference (the rule is `mergeBranch` in the model). The stop says what, so the AI can be told and repair in the same turn.
 * - A turn that is stopped or failed is thrown away: it was never on the main line.
 * - A stop is repaired by `rebaseTurn`: a new branch from the main line as it is now, with the turn's own commands applied to it again (the translator makes its transactions again, against the house the
 *   person has made), and the steps that no longer apply listed, so the AI can be told which.
 * - `undoMergedTurn` applies the inverse of what a merge added, on top of the history: one undo entry for each entry the merge added, newest first (so the undo stack stands as if the turn were never
 *   made, and `redoMergedTurn` puts it back). It never rewinds past the person's later edits, and is refused, whole, where they edited what the turn changed.
 *
 * **The turn's ids are its own.** The translator names a transaction `sh<n>` from a counter (and the things it makes from the transaction's name). A branch counts from where the main line counts, so its
 * first transaction would carry the name of the person's, with other operations (`tx.id-in-use` at the merge). A turn counts from a place of its own, chosen from its id, so nothing it makes can be
 * named like anything the main line made or will make.
 */
import type { Command } from "@hearth/engine/src/core/commands/types";
import { recordIds, replayIds } from "@hearth/engine/src/core/ids";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { mergeBranch, openBranch, type Branch, type MergeStop } from "../branch";
import { digestText } from "../hash";
import type { Patch } from "../document";
import { docAt, createHistory, undo as undoEntry, undone, type Entry, type History } from "../history";
import type { Doc } from "../schema/shapes";
import { applyCommands, liveOf, netPatch, revisionOf, type Applied, type ApplyOptions, type Live, type Stepped } from "./live";

export interface Turn {
  id: string;
  /** The main line's place the branch began from: how many entries it had, and the revision it was at (a main line that was replaced does not have that revision there). */
  baseSeq: number;
  baseRevision: string;
  /** The turn's own house: its history starts from the head the main line had when the turn began. */
  branch: Live;
  /** The commands the turn applied, batch by batch, as it applied them: what `rebaseTurn` applies again to a newer head. */
  log: readonly TurnStepLog[];
}

export interface TurnStepLog {
  commands: readonly Command[];
  label?: string;
  at?: string;
  /** The ids the commands made with `createId`, in order (a wall added without a name has one made for it): applied again, the same step makes the same ids, and what the next step put on them is still there. */
  ids?: readonly string[];
}

/** Where a turn's counter starts: from its id, far above anything a main line counts to, so that what a turn makes is named like nothing else. Stable: the same turn always counts from the same place. */
export function turnCounter(turnId: string): number {
  return 10_000_000 + Number.parseInt(digestText(`turn:${turnId}`).slice(0, 10), 16) % 900_000_000_000;
}

/** Begin a turn: a branch from the head of the main line. */
export function openTurn(main: Live, id: string): Turn {
  const branch = openBranch(main.history, id);
  return {
    id,
    baseSeq: branch.baseSeq,
    baseRevision: revisionOf(main),
    branch: liveOf(createHistory(main.history.head), main.meta, turnCounter(id)),
    log: [],
  };
}

/** The turn's commands, applied to its branch (never to the main line). The same `Applied` as the person's edit gets. */
export function applyTurn(turn: Turn, commands: readonly Command[], reduce: (m: HouseModel, c: Command) => HouseModel, options: ApplyOptions = {}): { turn: Turn; applied: Applied } {
  return applyStep(turn, { commands, ...(options.label ? { label: options.label } : {}), ...(options.at ? { at: options.at } : {}) }, reduce, options);
}

/** One logged step applied to the branch: the ids it made are logged with it, and a step that was logged with ids is given them again. */
function applyStep(turn: Turn, step: TurnStepLog, reduce: (m: HouseModel, c: Command) => HouseModel, options: ApplyOptions): { turn: Turn; applied: Applied } {
  const run = () => recordIds(() => applyCommands(turn.branch, step.commands, reduce, { ...options, origin: options.origin ?? "agent" }));
  const { value: applied, ids } = step.ids ? replayIds(step.ids, run) : run();
  if (applied.live === turn.branch) return { turn, applied };
  return { turn: { ...turn, branch: applied.live, log: [...turn.log, { ...step, ids }] }, applied };
}

/**
 * One logged step applied to a turn's branch exactly as the step was made (the same commands, time and ids), for a replica of a turn that is being run somewhere else: the replica's branch makes the
 * same transactions the runner's did. The same turn comes back where the step changes nothing.
 */
export function replayStep(turn: Turn, step: TurnStepLog, reduce: (m: HouseModel, c: Command) => HouseModel): { turn: Turn; applied: Applied } {
  return applyStep(turn, { ...step }, reduce, { ...(step.label ? { label: step.label } : {}), ...(step.at ? { at: step.at } : {}) });
}

/**
 * Begin the turn again from the main line as it is now, applying its own commands to the new branch in the order it applied them. The translator makes its transactions again, against the house the person
 * has made, so what replays no longer depends on the house the turn began from. `notApplied` lists the steps (by their labels) that no longer apply or were left out: the AI is told these, and repairs.
 */
export function rebaseTurn(main: Live, turn: Turn, reduce: (m: HouseModel, c: Command) => HouseModel): { turn: Turn; notApplied: string[] } {
  let next = openTurn(main, turn.id);
  const notApplied: string[] = [];
  for (const step of turn.log) {
    const r = applyStep(next, { commands: step.commands, ...(step.label ? { label: step.label } : {}), ...(step.at ? { at: step.at } : {}), ...(step.ids ? { ids: step.ids } : {}) }, reduce, { ...(step.label ? { label: step.label } : {}), ...(step.at ? { at: step.at } : {}) });
    if (r.applied.live === next.branch || r.applied.left) notApplied.push(step.label ?? "A change");
    next = r.turn;
  }
  return { turn: next, notApplied };
}

/** What the turn has changed, as one net patch against the head it began from, and the entities that touches (`collection/id`). Empty where it has changed nothing. */
export function changesOfTurn(turn: Turn): { patch: Patch; touched: ReadonlySet<string> } {
  const patch = netPatch(turn.branch.history.entries.map((e) => e.patch));
  return { patch, touched: new Set(patch.map((c) => `${c.c}/${c.id}`)) };
}

/** The house the turn began from. */
export const baseDocOf = (main: Live, turn: Turn): Doc | null => (turnBaseHolds(main, turn) ? docAt(main.history, turn.baseSeq) : null);

/** Is the place the turn began from still on the main line (it is not where the main line was replaced by another history, or the house was imported again)? */
export function turnBaseHolds(main: Live, turn: Turn): boolean {
  const h = main.history;
  if (h.entries.length < turn.baseSeq) return false;
  const at = turn.baseSeq === 0 ? h.base : h.entries[turn.baseSeq - 1]!.digest;
  return at === turn.baseRevision;
}

/**
 * A turn begun again where it was, after a reload: its branch starts from the main line at the place it began from (`base`: how many entries the main line had, and the revision it was at), and its own
 * steps are applied to it again with the ids they made. Nothing is rebased onto the head here: a conflict the person's edits made with the turn is still there, and is found, and repaired, at the merge
 * (`rebaseTurn` is the repair). Where that place is not on the main line any more (`baseLost`) the turn is begun again from the head, as a repair does, and `notApplied` lists the steps that no longer apply.
 */
export function resumeTurn(main: Live, id: string, log: readonly TurnStepLog[], base: { seq: number; revision: string }, reduce: (m: HouseModel, c: Command) => HouseModel): { turn: Turn; notApplied: string[]; baseLost: boolean } {
  const probe: Turn = { ...openTurn(main, id), baseSeq: base.seq, baseRevision: base.revision };
  const baseLost = !turnBaseHolds(main, probe);
  let turn: Turn = baseLost
    ? openTurn(main, id)
    : { ...probe, branch: liveOf(createHistory(docAt(main.history, base.seq)), main.meta, turnCounter(id)) };
  const notApplied: string[] = [];
  for (const step of log) {
    const r = applyStep(turn, { ...step }, reduce, { ...(step.label ? { label: step.label } : {}), ...(step.at ? { at: step.at } : {}) });
    if (r.applied.live === turn.branch || r.applied.left) notApplied.push(step.label ?? "A change");
    turn = r.turn;
  }
  return { turn, notApplied, baseLost };
}

export type TurnStop =
  | MergeStop
  /** The place the turn began from is not on the main line any more: nothing can be replayed on it. */
  | { code: "merge.base-lost" };

export type Merged =
  | {
      ok: true;
      live: Live;
      /** The places the turn's entries took on the main line, for `undoMergedTurn`. */
      seqs: number[];
      /** With `keepPerson`: what the person had changed that the pass also reached, whose values were put back (ids as the person and the AI name them; `name`: the house's own name; `settings`: where the house stands and what it is for). */
      kept?: { ids: string[]; name: boolean; settings: boolean };
    }
  | { ok: false; stop: TurnStop; /** What the stop is about, as ids of today's shape (the person's names for them): the elements the person changed that the turn touched, or the transaction that was rejected. */ ids: string[] };

/**
 * Merge a turn onto the main line as it is now. A turn that changed nothing merges to the same main line (`seqs` empty). A stop leaves the main line as it was, and says what: the AI is told in the same
 * turn, repairs on its branch, and merges again.
 */
export function mergeTurn(main: Live, turn: Turn, options: Parameters<typeof mergeBranch>[2] = {}): Merged {
  if (turn.branch.history.entries.length === 0) return { ok: true, live: main, seqs: [] };
  if (!turnBaseHolds(main, turn)) return { ok: false, stop: { code: "merge.base-lost" }, ids: [] };
  const branch: Branch = { name: turn.id, baseSeq: turn.baseSeq, history: turn.branch.history };
  const r = mergeBranch(main.history, branch, options);
  if (!r.ok) return { ok: false, stop: r.stop, ids: shapeIds([main, turn.branch], idsOfStop(r.stop)) };
  const kept = r.kept && r.kept.length > 0 ? { kept: { ids: shapeIds([main, turn.branch], r.kept.filter((k) => !k.startsWith("house/")).map((k) => k.slice(k.indexOf("/") + 1))), name: r.kept.includes("house/name"), settings: r.kept.includes("house/house") } } : {};
  if (r.history === main.history) return { ok: true, live: main, seqs: r.entries.map((e: Entry) => e.seq) };
  return { ok: true, live: liveOf(r.history, main.meta, main.shadow.seq), seqs: r.entries.map((e: Entry) => e.seq), ...kept };
}

/**
 * The names of today's shape for ids of the model, as the person and the AI know them. An element is named as it is; a wall the model cut into pieces is one wall (its run); a node is the walls that
 * end at it, a room (space) the room it is. What has no name in the shape (a space the replay made, an internal step) is left out, unless nothing else is left.
 */
function shapeIds(lives: readonly Live[], ids: readonly string[]): string[] {
  const runOf = new Map<string, string>();
  const runs = new Set<string>();
  const roomOf = new Map<string, string>();
  for (const live of lives) {
    for (const [run, pieces] of live.shadow.ids.walls) {
      runs.add(run);
      for (const piece of pieces) runOf.set(piece, run);
    }
    for (const [name, space] of live.shadow.ids.rooms) roomOf.set(space, name);
  }
  const inShape = (id: string): boolean => lives.some((l) => Boolean(l.model.elements[id]));
  const wallsAt = (node: string): string[] =>
    lives.flatMap((l) => Object.values(l.history.head.walls).filter((w) => w.a === node || w.b === node).map((w) => runOf.get(w.id) ?? w.id));
  const named = (id: string): string[] => {
    if (inShape(id)) return [id];
    const run = runOf.get(id);
    if (run) return [run];
    const room = roomOf.get(id);
    if (room) return [room];
    const atNode = wallsAt(id);
    if (atNode.length > 0) return atNode;
    let best = "";
    for (const r of runs) if (id.startsWith(r) && r.length > best.length) best = r;
    return best ? [best] : [id];
  };
  const all = [...new Set(ids.flatMap(named))];
  const known = all.filter(inShape);
  return known.length > 0 ? known : all;
}

/** The ids a stop names, without their collection (`walls/w1` is `w1`): the names the person's house and the AI's tools use. */
function idsOfStop(stop: TurnStop): string[] {
  if (stop.code === "merge.touched") return [...new Set(stop.entities.map((k) => k.slice(k.indexOf("/") + 1)))];
  if (stop.code === "merge.rejected") return [...new Set(stop.reasons.flatMap((r) => (r.at ? [r.at.slice(r.at.indexOf("/") + 1)] : [])))];
  return [];
}

const TURN_UNDO = "turn-undo";

/** The entries of a design pass and any chat undo that still takes the whole pass back. */
export function mergedTurnOf(main: Live, turn: string): { seqs: number[]; undone?: number[] } | null {
  const history = main.history;
  const seqs = history.entries.flatMap((entry) => {
    const merge = entry.mergedFrom;
    return merge && (merge.branch === turn || merge.turns?.includes(turn)) ? [entry.seq] : [];
  });
  if (seqs.length === 0) return null;
  const merged = new Set(seqs);
  const gone = undone(history);
  const reversals = new Map<number, number>();
  for (const entry of history.entries) {
    if (entry.kind === "undo" && !entry.mergedFrom && entry.id.startsWith(TURN_UNDO) && merged.has(entry.undoes) && !gone.has(entry.seq)) {
      reversals.set(entry.undoes, entry.seq);
    }
  }
  return { seqs, ...(reversals.size === seqs.length ? { undone: [...reversals.values()] } : {}) };
}

/**
 * Take back a merged turn: the inverse of each entry the merge added (`seqs`), newest first, as entries on top of the history (an undo of each, so the undo stack stands as if the turn were never made).
 * The person's edits since stay. Refused, whole, in words, only where they edited what the turn changed: nothing is then written. `undone` is the places the undo entries took: what `redoMergedTurn`
 * puts back (the turn's own undos, never whichever undo came last).
 */
export function undoMergedTurn(main: Live, seqs: readonly number[], at: string = new Date().toISOString(), id = `${TURN_UNDO}${main.history.entries.length + 1}`): Stepped & { undone?: number[] } {
  if (seqs.length === 0) return { ok: true, live: main, undone: [] };
  let h: History = main.history;
  const undone: number[] = [];
  let k = 0;
  for (const seq of [...seqs].sort((a, b) => b - a)) {
    k += 1;
    const r = undoEntry(h, { id: `${id}.${k}`, at, author: { person: "studio" }, seq });
    if (!r.ok) return { ok: false, reason: "That change cannot be taken back: something changed after it touched the same things." };
    h = r.history;
    undone.push(r.entry.seq);
  }
  return { ok: true, live: liveOf(h, main.meta, main.shadow.seq), undone };
}

/**
 * Put a taken-back turn back: the undo of each undo entry the turn's own undo made (`undone`, from `undoMergedTurn`), the last made first, so the oldest entry is the first back. Refused, whole, where the
 * person has edited what it changed since, or where one of those undos has itself been taken back already.
 */
export function redoMergedTurn(main: Live, undone: readonly number[], at: string = new Date().toISOString(), id = `turn-redo${main.history.entries.length + 1}`): Stepped {
  let h: History = main.history;
  let k = 0;
  for (const seq of [...undone].sort((a, b) => b - a)) {
    k += 1;
    const r = undoEntry(h, { id: `${id}.${k}`, at, author: { person: "studio" }, seq });
    if (!r.ok) return { ok: false, reason: "That change cannot be put back: something changed after it was taken back." };
    h = r.history;
  }
  return { ok: true, live: liveOf(h, main.meta, main.shadow.seq) };
}
