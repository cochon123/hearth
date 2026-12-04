/**
 * The AI's turns, run where the house is kept (step 6, slice 2b-3a). A turn is a branch of the house's history that the service holds (`@hearth/model/turn`); the AI's tools run on that branch with the
 * engine's own executor (`HeadlessExecutor`, no screen), each step is logged on the branch and told to whoever watches the house, and the turn ends on the main line (a merge), in nothing (a discard), or
 * in a stop that keeps the branch until it is repaired or thrown away.
 *
 * Screen actions are delegated to an open window. The end-of-pass check and any follow-up stay with the house, and a window can only land a checked revision.
 */
import "@hearth/checks";
import { createReduce } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import { mergeCommandHandlers } from "@/core/registry";
import type { HouseModel } from "@/core/model/types";
import { diffModels } from "@/ai/diff";
import type { ToolResult } from "@/agent/tools/result";
import type { ToolContext } from "@/agent/tools/types";
import { createToolCatalog, type ToolCatalog } from "@/agent/tools/tool-catalog";
import { dressingTools } from "@/agent/tools/dressing";
import { isServedTool } from "@/agent/tools/served";
import { ensureLanguageTools, STUDIO_TOOL_CATALOG } from "@/agent/tools/registry";
import { LANGUAGE_TOOL_NAMES } from "@/agent/tools/language";
import { NOT_IN_THIS_REQUEST } from "./turns-text";
import type { AgentCommand, HouseTurnControl } from "@hearth/ai-loop";
import { newTurnId } from "@/agent/ids";
import { buildMergeRepairContext, buildRepairContinuationContext, MAX_MERGE_REPAIRS, referenceImagesForAudit, wholeHouseBrief } from "@/service/completion-rules";
import { safeRepairForIssue } from "@/agent/tools/repair";
import { isIssueBlocking } from "@/core/validation";
import { gateVerdict } from "./gate";
import type { Issue } from "@/core/validation/types";
import { runAllValidation } from "@/core/registry";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { ENGINE_SYSTEMS } from "@/systems/analysis-registry";
import type { Live } from "@hearth/model/live";
import { applyTurn, mergedTurnOf, mergeTurn, openTurn, rebaseTurn, redoMergedTurn, resumeTurn, undoMergedTurn, type Turn } from "@hearth/model/turn";
import type { TurnCheckReply, TurnInfo, TurnMergeReply, TurnOpenReply, TurnRequests, TurnStopInfo } from "./protocol";
import { WriteConflict } from "./storage";
import { keptPartsNote, type KeptParts } from "./kept-parts";
import type { StoredTurn, TurnCheckOptions, TurnHost, TurnPort, TurnRebaseReply } from "./turn-port";

const reduce = createReduce(mergeCommandHandlers(ENGINE_SYSTEMS)) as (m: HouseModel, c: Command) => HouseModel;

/** How many merged turns are remembered, so that one can be taken back (and put back) after it ended. */
const MERGED_KEPT = 50;

type TurnStart = Extract<AgentCommand, { type: "turn.start" }>;
type Phase = NonNullable<TurnInfo["phase"]>;

interface RequestRun {
  root: string;
  turns: string[];
  count: number;
  phase: Phase;
  checkedTip?: string;
  wholeHouse?: boolean;
  previousBlocking?: number;
  origin?: TurnStart;
  control?: HouseTurnControl;
  beforeFollowUp?: Turn;
  /** The pass as the AI made it, kept while the follow-up that repairs a stop runs: the repair applied the AI's steps again over what the person changed, and a repair that is given up must not leave that. */
  beforeRebase?: Turn;
  /** A finished pass that met the person's own changes lands with their values kept on the parts both reached (`mergeBranch`, `keepPerson`). */
  keepPerson?: boolean;
  timer?: ReturnType<typeof setTimeout>;
  incomplete?: boolean;
  followUpAbort?: AbortController;
}

interface OpenTurn {
  id: string;
  house: string;
  label: string;
  turn: Turn;
  executor: TurnExecutor;
  /** Why the last merge did not go through. The branch stays while this is set. */
  stop: TurnStopInfo | null;
  /** Over: its tools, still running, are refused. */
  over: boolean;
  /** The AI finished: the turn waits on its house for a window to merge it. The service never merges a turn by itself. */
  ready: boolean;
  request: RequestRun;
  /** The answer to each call that was run, by call id: a call sent again gets it, and is never run twice. */
  calls: Map<string, Promise<ToolResult>>;
  /** False for a turn an earlier run of the service left open: the AI that worked on it is gone. */
  alive: boolean;
  layout?: typeof import("@hearth/language");
  /** Writes of the turn to the store, one after the other. */
  keeping: Promise<unknown>;
  /** The AI's actions on this turn run one at a time, in the order they were asked: an action given up is taken back whole, and cannot take a neighbour's edit with it. */
  queue: Promise<unknown>;
}

/** How many answers a turn remembers, for the calls that are sent again. */
const CALLS_KEPT = 256;

const GIVEN_UP = "That action took too long and was given up. Nothing of it was done.";

/** The engine's executor, with the turn's branch for the house: its edits are applied on the branch (a logged step, translated into transactions), never on a model of their own. */
class TurnExecutor extends HeadlessExecutor {
  constructor(
    private readonly initial: HouseModel,
    private readonly host: { apply(commands: Command[], label: string): { addedIds: string[]; changedIds: string[]; removedIds: string[] } },
    tools?: ToolCatalog,
  ) {
    super({ model: initial, ...(tools ? { tools } : {}) });
  }

  /** The signal of the action being run: its context is made with it, so that an action given up cannot change the branch later, whatever else is running by then. */
  call: AbortSignal | null = null;

  override context(): ToolContext {
    const signal = this.call;
    return {
      ...super.context(),
      passStart: () => this.initial,
      apply: (commands, label) => {
        if (signal?.aborted) throw new Error(GIVEN_UP);
        return this.host.apply(commands, label);
      },
    };
  }

  /** The branch as the turn has it now. */
  follow(model: HouseModel): void {
    this.model = model;
  }
}

/** A turn the AI left unfinished when the app was closed: its branch is kept, unmerged, and this is what the person's windows are told about it. */
const INTERRUPTED: TurnStopInfo = { code: "turn.interrupted", ids: [] };

const NOTHING = { addedIds: [], changedIds: [], removedIds: [] };

const HOUSE_TOOL_CATALOG = createToolCatalog(dressingTools);

export class TurnRunner implements TurnPort {
  private readonly open = new Map<string, OpenTurn>();
  private readonly merged = new Map<string, { house: string; seqs: number[]; undone?: number[] }>();
  private restoring: Promise<void> | null = null;
  /** Whether the kept turns were listed: once; and the ones whose house could not be read (for now), tried again with the next request. */
  private listed = false;
  private unrestored: StoredTurn[] = [];

  private readonly followUpMs: number;

  /** `tools`: the actions on offer. Left out: the engine's screen-free catalogue. */
  constructor(private readonly host: TurnHost, private readonly options: { tools?: ToolCatalog; language?: boolean; /** Finds the house's findings (default: the engine's own checks). */ validate?: (model: HouseModel) => Issue[]; followUpMs?: number } = {}) {
    this.followUpMs = options.followUpMs ?? 180_000;
  }

  /** Is this turn one the runner holds (open, or stopped at its merge)? */
  has(turn: string): boolean {
    return this.open.has(turn);
  }

  houseOf(turn: string): string | undefined {
    return this.open.get(turn)?.house ?? this.merged.get(turn)?.house;
  }

  /** Does the house have a turn running on it? The service keeps such a house in memory. */
  holds(house: string): boolean {
    for (const t of this.open.values()) if (t.house === house) return true;
    return false;
  }

  async begin(turn: string, house: string, label?: string, wholeHouse?: boolean): Promise<TurnOpenReply> {
    await this.restore();
    if (this.open.has(turn)) return { ok: false, reason: "already-open", message: "That design pass is already running." };
    const main = await this.host.load(house);
    if (!main) return { ok: false, reason: "unknown-house", message: "There is no such house." };
    if (this.open.has(turn)) return { ok: false, reason: "already-open", message: "That design pass is already running." };
    // One request at a time on a house, including the check and the wait for a window to merge. Only set aside an earlier stopped branch once the provider
    // accepts the new turn (`started`), so a refused turn costs nothing.
    if ([...this.open.values()].some((t) => t.house === house && (t.ready || t.alive))) {
      return { ok: false, reason: "house-busy", message: "Wait for this house’s design check to finish before starting another." };
    }
    let branch: Turn;
    try {
      branch = openTurn(this.host.main(house) ?? main, turn);
    } catch {
      return { ok: false, reason: "unavailable", message: "This house cannot be worked on in the background." };
    }
    const record = this.record(turn, house, label ?? "Hearth", branch, true, null, false);
    record.request.wholeHouse = wholeHouse;
    this.open.set(turn, record);
    this.host.tell(house, { type: "turn.opened", id: house, turn, label: record.label, baseSeq: branch.baseSeq, baseRevision: branch.baseRevision });
    return { ok: true, baseSeq: branch.baseSeq, baseRevision: branch.baseRevision };
  }

  /**
   * The host accepted a turn on this house. The host runs one turn on a house at a time, so every other branch the service holds for it that is not waiting to be merged belongs to a request that is over (stopped,
   * or cut off when the app was closed): it is set aside now, and the answer is the sentence the chat says about it.
   */
  started(turn: string, house: string | undefined): string | null {
    if (!house) return null;
    let finished = false, unfinished = false;
    for (const t of [...this.open.values()]) {
      if (t.house !== house || t.id === turn || t.ready || t.alive) continue;
      // a pass the AI had finished (it reached the end-of-request check) that could not be added is not "unfinished", and the person is told what it was
      if (t.request.phase === "ready") finished = true;
      else unfinished = true;
      this.discard(t.id);
    }
    if (unfinished) return "The unfinished changes from the stopped request were set aside.";
    return finished ? "The changes from my earlier request were finished but could not be added to the house, so they were set aside." : null;
  }

  private record(turn: string, house: string, label: string, branch: Turn, alive: boolean, stop: TurnStopInfo | null, ready: boolean): OpenTurn {
    const record: OpenTurn = {
      id: turn,
      house,
      label,
      turn: branch,
      executor: new TurnExecutor(branch.branch.model, { apply: (commands, text) => this.step(record, commands, text) }, this.catalog()),
      stop,
      over: false,
      ready,
      request: { root: turn, turns: [turn], count: 0, phase: ready ? "ready" : "running" },
      calls: new Map(),
      alive,
      keeping: Promise.resolve(),
      queue: Promise.resolve(),
    };
    return record;
  }

  // ---- What is kept while a turn runs --------------------------------------------------------------------------------------

  /** Keep the turn's steps where they survive the app being closed: a few bytes of commands for each step, written in the order they were made. */
  private keep(record: OpenTurn): void {
    const store = this.host.store;
    if (!store || record.over) return;
    const kept: StoredTurn = {
      turn: record.id,
      house: record.house,
      label: record.label,
      base: { seq: record.turn.baseSeq, revision: record.turn.baseRevision },
      log: [...record.turn.log],
      ready: record.ready,
      request: {
        root: record.request.root,
        turns: [...record.request.turns],
        count: record.request.count,
        checkedTip: record.request.checkedTip,
        wholeHouse: record.request.wholeHouse,
      },
    };
    record.keeping = record.keeping.then(() => store.write(kept)).catch(() => undefined);
  }

  private forget(record: OpenTurn, key = record.id): void {
    const store = this.host.store;
    if (store) record.keeping = record.keeping.then(() => store.remove(key)).catch(() => undefined);
  }

  /**
   * Build again the turns an earlier run left open, from the steps they kept and the house as it is: each branch begins where it began, with the ids its steps made, and stays unmerged. The AI that worked
   * on it is gone (quitting ends the turn), so it is held as stopped: what the person sees of it is the work so far, until the next design pass on that house takes its place, or it is thrown away.
   */
  restore(): Promise<void> {
    if (this.listed && this.unrestored.length === 0) return Promise.resolve();
    this.restoring ??= this.rebuild().finally(() => {
      this.restoring = null;
    });
    return this.restoring;
  }

  private async rebuild(): Promise<void> {
    const store = this.host.store;
    if (!store) {
      this.listed = true;
      return;
    }
    let kept: StoredTurn[];
    if (this.listed) {
      kept = this.unrestored;
    } else {
      try {
        kept = await store.list();
      } catch {
        return;
      }
      this.listed = true;
    }
    this.unrestored = [];
    for (const t of kept) {
      if (this.open.has(t.turn)) continue;
      let main: Live | null;
      try {
        main = await this.host.load(t.house);
      } catch {
        // the house could not be read just now (a file busy, a store that did not answer): the turn is kept, and built again with the next request. Only a house that is truly gone takes its turns with it.
        this.unrestored.push(t);
        continue;
      }
      // The house can be saved before the old open-turn record is removed.
      if (!main || mergedTurnOf(main, t.turn) || (t.request?.root && t.request.root !== t.turn && mergedTurnOf(main, t.request.root))) {
        await store.remove(t.turn).catch(() => undefined);
        continue;
      }
      try {
        const resumed = resumeTurn(this.host.main(t.house) ?? main, t.request?.root ?? t.turn, t.log, t.base, reduce);
        const record = this.record(t.turn, t.house, t.label, resumed.turn, false, t.ready ? null : INTERRUPTED, Boolean(t.ready));
        if (t.request) {
          record.request = { ...record.request, root: t.request.root, turns: t.request.turns, count: t.request.count, checkedTip: t.request.checkedTip, wholeHouse: t.request.wholeHouse };
        }
        this.open.set(t.turn, record);
      } catch {
        await store.remove(t.turn).catch(() => undefined);
      }
    }
  }

  list(house?: string): TurnInfo[] {
    return [...this.open.values()]
      .filter((t) => !t.over && (!house || t.house === house))
      .map((t) => ({
        turn: t.id,
        id: t.house,
        label: t.label,
        baseSeq: t.turn.baseSeq,
        baseRevision: t.turn.baseRevision,
        log: [...t.turn.log],
        stop: t.stop,
        alive: t.alive,
        ready: t.ready,
        phase: t.request.phase,
        carried: t.request.turns.filter((id) => id !== t.id),
        attended: this.host.attended(t.id),
      }));
  }

  /** The turn's branch is another turn's from now on (the follow-up that goes on with the same work). */
  handOver(from: string, to: string, rebased = false): boolean {
    const record = this.open.get(from);
    if (!record || record.over || this.open.has(to)) return false;
    this.open.delete(from);
    record.id = to;
    if (!record.request.turns.includes(to)) record.request.turns.push(to);
    // the AI goes on in the follow-up: the branch is its again (a finished turn that is handed on is not waiting to be merged)
    record.ready = false;
    record.alive = true;
    record.stop = null;
    this.open.set(to, record);
    // (written under its new name first, then the old name removed: a stop in between leaves the branch twice, never not at all)
    this.keep(record);
    this.forget(record, from);
    const { baseSeq, baseRevision, log } = record.turn;
    this.host.tell(record.house, {
      type: "turn.handed", id: record.house, from, to,
      ...(rebased ? { rebased: { baseSeq, baseRevision, log: [...log] } } : {}),
    });
    return true;
  }

  private catalog(): ToolCatalog {
    return this.options.tools ?? (this.options.language ? STUDIO_TOOL_CATALOG : HOUSE_TOOL_CATALOG);
  }

  /** Is this an action Hearth has at all (the screen-free catalogue, or the walkthrough, which only a window holds)? One that is not is told so at once, with no window asked. */
  private known(tool: string): boolean {
    const catalog = this.catalog();
    return Boolean(catalog.resolveTool(undefined, tool) ?? catalog.resolveTool(tool.split("_")[0], tool)) || tool.startsWith("explore_");
  }

  private serves(tool: string): boolean {
    return isServedTool(tool, this.catalog());
  }

  /** One batch of the AI's commands, on the branch: logged with the ids it made, and told. */
  private step(record: OpenTurn, commands: Command[], label: string): { addedIds: string[]; changedIds: string[]; removedIds: string[] } {
    if (record.over) throw new Error("This design pass has stopped.");
    const before = record.turn.branch.model;
    const made = applyTurn(record.turn, commands, reduce, { label, origin: "agent", at: new Date().toISOString() });
    if (made.turn === record.turn) return NOTHING;
    record.turn = made.turn;
    record.executor.follow(made.turn.branch.model);
    const step = made.turn.log[made.turn.log.length - 1]!;
    this.keep(record);
    this.host.tell(record.house, { type: "turn.step", id: record.house, turn: record.id, step, steps: made.turn.log.length });
    const diff = diffModels(before, made.turn.branch.model);
    return { addedIds: diff.addedIds, changedIds: diff.modifiedIds, removedIds: diff.removedIds };
  }

  /**
   * Run one of the AI's actions on the turn's branch. `signal` is the caller giving up on it (the time allowed ran out, and the AI was told it was not done): from then on nothing of it lands on the
   * branch, and what it had already done is taken back, so the branch never holds a change the AI was told did not happen.
   */
  run(turn: string, tool: string, args: unknown, house?: string, signal?: AbortSignal, callId?: string): Promise<ToolResult> {
    const record = this.open.get(turn);
    if (!record || record.over) return Promise.resolve({ ok: false, text: "This design pass is no longer available. Ask again to continue." });
    // The edit lands on the house the turn was stamped with, and on no other.
    if (house && house !== record.house) return Promise.resolve({ ok: false, text: "That design pass belongs to another house." });
    // A call sent again is answered with what the first one got: an action is never run twice for one call.
    const again = callId ? record.calls.get(callId) : undefined;
    if (again) return again;
    if (!this.options.language && LANGUAGE_TOOL_NAMES.includes(tool)) return Promise.resolve({ ok: false, text: NOT_IN_THIS_REQUEST });
    const followUp = record.request.followUpAbort?.signal;
    const stop = followUp && signal ? AbortSignal.any([signal, followUp]) : followUp ?? signal;
    const next = record.queue.then(() => this.runOne(record, tool, args, stop));
    record.queue = next.catch(() => undefined);
    if (callId) {
      record.calls.set(callId, next);
      while (record.calls.size > CALLS_KEPT) record.calls.delete(record.calls.keys().next().value as string);
    }
    return next;
  }

  private async runOne(record: OpenTurn, tool: string, args: unknown, signal?: AbortSignal, repair = false): Promise<ToolResult> {
    if (signal?.aborted) return { ok: false, text: GIVEN_UP };
    if (record.over) return { ok: false, text: "This design pass is no longer available. Ask again to continue." };
    // (the end-of-pass repair is the one thing that is made on a finished turn: the window that ends it asked for it)
    if ((record.ready || record.request.phase === "checking") && !repair) return { ok: false, text: "That design pass has finished." };
    if (record.stop) return { ok: false, text: "That design pass stopped, and is waiting to be repaired." };
    if (LANGUAGE_TOOL_NAMES.includes(tool) && !record.layout) {
      await ensureLanguageTools();
      record.layout = await import("@hearth/language");
      if (signal?.aborted) return { ok: false, text: GIVEN_UP };
      if (record.over || !record.alive) return { ok: false, text: "This design pass has stopped." };
    }
    const before = record.turn;
    const layout = record.layout;
    const draft = layout?.existingSession(record.executor.scope)?.copy;
    if (draft && !this.serves(tool) && this.known(tool)) {
      return { ok: false, text: "Keep or set aside the changes on the copy before using the screen." };
    }
    const beforeCopy = draft ? { ...draft } : null;
    record.executor.call = signal ?? null;
    let onAbort: (() => void) | undefined;
    const given = new Promise<ToolResult>((resolve) => {
      onAbort = () => {
        this.takeBack(record, before);
        // A timed-out action can still hold references to its private copy.
        // Keep the earlier draft under a new scope that action cannot change.
        if (layout) {
          record.executor.scope = {};
          if (beforeCopy) layout.sessionOf(record.executor.context())!.copy = beforeCopy;
        }
        resolve({ ok: false, text: GIVEN_UP });
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
    try {
      const failed = (error: unknown): ToolResult => ({ ok: false, text: error instanceof Error ? error.message : "That action could not be done." });
      // (what needs a screen is asked of a window, in its turn: after the edits before it and before the edits after it)
      const done = this.serves(tool)
        ? record.executor.run(tool, args).catch(failed)
        : !this.known(tool)
          ? Promise.resolve<ToolResult>({ ok: false, text: "That action is not available." })
          : this.host.ask({ house: record.house, turn: record.id, tool, args }, signal).catch(failed);
      const result = await (signal ? Promise.race([done, given]) : done);
      // The abort listener already took this action back. A follow-up may have
      // been rolled back further since then, so do not restore this snapshot again.
      if (signal?.aborted) return { ok: false, text: GIVEN_UP };
      return result;
    } finally {
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
  }

  /** The branch as it was before an action that was given up: the steps it made are gone, and every window that was told of them is told that. */
  private takeBack(record: OpenTurn, before: Turn): void {
    if (record.over || record.turn === before) return;
    record.turn = before;
    record.executor.follow(before.branch.model);
    this.keep(record);
    this.host.tell(record.house, { type: "turn.rewound", id: record.house, turn: record.id, steps: before.log.length });
  }

  /** The turn's branch onto the main line as it is now. A stop keeps the branch and says what it was about. */
  async merge(turn: string): Promise<TurnMergeReply> {
    const record = this.open.get(turn);
    if (!record) {
      const done = this.merged.get(turn);
      return done ? { ok: false, reason: "already-merged", seqs: done.seqs } : { ok: false, reason: "unknown-turn" };
    }
    const main = this.host.main(record.house);
    if (!main) {
      this.finish(record, "discarded");
      return { ok: false, reason: "stopped", stop: { code: "house.gone", ids: [] } };
    }
    if (record.request.phase !== "ready") {
      if (!record.alive && record.request.phase !== "checking") this.scheduleCheck(record);
      return { ok: false, reason: "checking" };
    }
    if (record.request.checkedTip !== tipOf(main)) {
      this.scheduleCheck(record);
      return { ok: false, reason: "checking" };
    }
    const options = this.mergeOptions(record);
    let result = mergeTurn(main, record.turn, options);
    if (!result.ok && result.stop.code === "merge.touched" && !options.keepPerson) {
      // The merge is refused because the person changed the same parts since the check: the pass is finished, and so is not set aside. It lands with the person's values kept on those parts.
      const kept = mergeTurn(main, record.turn, { ...options, keepPerson: true });
      if (kept.ok) {
        record.request.keepPerson = true;
        result = kept;
      }
    }
    if (!result.ok) {
      record.stop = { code: result.stop.code, ids: result.ids };
      record.ready = false;
      record.alive = false;
      this.host.tell(record.house, { type: "turn.ended", id: record.house, turn, how: "stopped", stop: record.stop });
      return { ok: false, reason: "stopped", stop: record.stop };
    }
    try {
      const landed = await this.host.land(record.house, result.live);
      const merged = { house: record.house, seqs: result.seqs };
      for (const id of record.request.turns) this.remember(id, merged);
      this.finish(record, "merged", { seqs: result.seqs });
      this.sayKept(record, result.kept, main);
      return { ok: true, seqs: result.seqs, tip: landed.tip, seq: landed.seq };
    } catch (error) {
      if (!(error instanceof WriteConflict)) throw error;
      this.scheduleCheck(record);
      return { ok: false, reason: "checking" };
    }
  }

  private mergeOptions(record: OpenTurn): { turns?: string[]; keepPerson?: boolean } {
    return {
      ...(record.request.turns.length > 1 ? { turns: record.request.turns } : {}),
      ...(record.request.keepPerson ? { keepPerson: true } : {}),
    };
  }

  /** Tell the person which of their own changes stayed as they made them, once a pass landed over them. */
  private sayKept(record: OpenTurn, kept: KeptParts | undefined, main: Live): void {
    const note = keptPartsNote(kept, [main.model, record.turn.branch.model]);
    const origin = record.request.origin;
    if (note && origin && record.request.control) record.request.control.say(origin.threadId, record.request.root, note);
  }

  /**
   * The end-of-pass check of the result the merge would give, before it is committed (`gate.ts`): the person's house as the service holds it now with the turn's branch applied to it (`mergeTurn`, which
   * commits nothing), against the person's house without the branch. A window flushes its edits before asking to merge, and a changed revision starts a fresh check. For blocking findings, try one safe
   * repair on the branch, then compare both houses again. A preview that stops is handed back to the request so it can try a rebase.
   */
  async check(turn: string, options: TurnCheckOptions = {}): Promise<TurnCheckReply> {
    const record = this.open.get(turn);
    if (!record || record.over) return { ok: false, reason: "unknown-turn" };
    const validate = this.options.validate ?? ((model: HouseModel) => runAllValidation(model, ENGINE_SYSTEMS));
    const preview = (): { before: HouseModel; after: HouseModel; revision: string } | { stop: TurnStopInfo } | null => {
      const main = this.host.main(record.house);
      if (!main) return null;
      const merged = mergeTurn(main, record.turn, this.mergeOptions(record));
      if (!merged.ok) return { stop: { code: merged.stop.code, ids: merged.ids } };
      return { before: main.model, after: merged.live.model, revision: tipOf(main) };
    };
    const first = preview();
    const nothing = (extra: Partial<Extract<TurnCheckReply, { ok: true }>> = {}): TurnCheckReply => ({ ok: true, checked: false, introduced: 0, blocking: 0, note: null, continueRepair: false, repaired: false, baseline: [], issues: [], ...extra });
    if (!first) return nothing();
    if ("stop" in first) return nothing({ stop: first.stop });
    const input = (houses: { before: HouseModel; after: HouseModel }) => ({
      ...houses,
      changed: record.turn.log.length > 0,
      wholeHouse: options.wholeHouse ?? false,
      count: options.count ?? 0,
      ...(options.previousBlocking !== undefined ? { previousBlocking: options.previousBlocking } : {}),
      validate,
    });
    let verdict = gateVerdict(input(first));
    let repaired = false;
    if (verdict.checked && verdict.blockingIds.length > 0) {
      const targets = verdict.issues.filter(isIssueBlocking);
      const changed = await this.repair(record, targets, first.after, first.revision);
      if (changed) {
        const again = preview();
        if (!again) return nothing();
        if ("stop" in again) return nothing({ stop: again.stop });
        verdict = gateVerdict(input(again));
        repaired = changed;
      }
    }
    return { ok: true, checked: verdict.checked, introduced: verdict.introduced, blocking: verdict.blocking, note: verdict.note, continueRepair: verdict.continueRepair, repaired, baseline: verdict.baseline, issues: verdict.issues };
  }

  private repair(record: OpenTurn, issues: Issue[], preview: HouseModel, revision: string): Promise<boolean> {
    const before = record.turn;
    const next = record.queue.then(() => {
      const main = this.host.main(record.house);
      if (record.over || !main || tipOf(main) !== revision || record.turn !== before) return false;
      const commands = issues.flatMap((issue) => {
        const fix = safeRepairForIssue(preview, issue);
        return fix && before.branch.model.elements[fix.payload.id] ? [fix] : [];
      });
      if (commands.length === 0) return false;
      const candidate = applyTurn(before, commands, reduce, { label: "Resolve clear findings", origin: "agent" }).turn;
      if (candidate === before || !mergeTurn(main, candidate, this.mergeOptions(record)).ok) return false;
      this.step(record, commands, "Resolve clear findings");
      return record.turn !== before;
    });
    record.queue = next.catch(() => undefined);
    return next;
  }

  /** Throw the branch away. True where there was one. */
  discard(turn: string): boolean {
    const record = this.open.get(turn);
    if (!record) return false;
    this.finish(record, "discarded");
    return true;
  }

  /** Begin the branch again from the house as it is now, applying its own steps to it: the repair of a stop. */
  rebase(turn: string): TurnRebaseReply {
    const record = this.open.get(turn);
    const main = record ? this.host.main(record.house) : null;
    if (!record || record.over || !main) return { ok: false, reason: "unknown-turn" };
    const ids = record.stop?.ids ?? [];
    const again = rebaseTurn(main, record.turn, reduce);
    record.turn = again.turn;
    record.stop = null;
    record.alive = true;
    record.executor.follow(again.turn.branch.model);
    this.keep(record);
    return { ok: true, notApplied: again.notApplied, ids };
  }

  /** A merged turn taken back (`back`), or put back: entries on top of the house, never a rewind past what the person did since. */
  async revert(turn: string, back: boolean, id?: string): Promise<TurnRequests["turnRevert"]["res"]> {
    const remembered = this.merged.get(turn);
    const house = id ?? remembered?.house;
    const main = house ? await this.host.load(house) : null;
    const kept = main ? mergedTurnOf(main, turn) ?? (remembered?.house === house && remembered?.seqs.length === 0 ? remembered : null) : null;
    if (!house || !kept || !main) return { ok: false, reason: "unknown-turn", message: "That design pass is not there to take back." };
    if (back ? kept.undone !== undefined : kept.undone === undefined) {
      return { ok: false, reason: "refused", message: back ? "Those changes are already taken back." : "Those changes are not taken back." };
    }
    const done = back ? undoMergedTurn(main, kept.seqs) : redoMergedTurn(main, kept.undone ?? []);
    if (!done.ok) {
      return { ok: false, reason: "refused", message: back ? "Those changes can't be taken back, because you have changed the same part since." : "Those changes can't be put back, because you have changed the same part since." };
    }
    const landed = done.live === main ? { tip: tipOf(main), seq: main.history.entries.length } : await this.host.land(house, done.live);
    if (kept === remembered) {
      if (back) kept.undone = [];
      else delete kept.undone;
    }
    this.host.tell(house, { type: "turn.ended", id: house, turn, how: "reverted", back });
    return { ok: true, tip: landed.tip, seq: landed.seq };
  }

  /**
   * The AI's turn ended. Finished, the turn is *ready*: it waits on its house for a window that holds the house to merge it (the service never merges a turn by itself: only a window knows what the person has
   * changed that it has not sent yet). Stopped or failed, it is thrown away. A branch an earlier run left is not the AI's to end: the AI that worked on it is gone, and the branch is kept as it is.
   */
  bind(command: TurnStart, control: HouseTurnControl): void {
    const record = this.open.get(command.turnId);
    if (record && record.request.root === command.turnId) {
      record.request.origin = command;
      record.request.control = control;
    }
  }

  ended(turn: string, completed: boolean, keepInterrupted = false): void {
    const record = this.open.get(turn);
    if (!record || !record.alive || record.request.phase === "checking" || record.request.phase === "ready") return;
    const request = record.request;
    this.clearDeadline(record);
    if (keepInterrupted) {
      request.followUpAbort?.abort();
      record.alive = false;
      record.stop = INTERRUPTED;
      this.keep(record);
      return;
    }
    if (request.phase === "following-up") {
      if (!completed) {
        this.followUpFailed(record);
        return;
      }
      request.beforeFollowUp = undefined;
      request.beforeRebase = undefined;
      request.followUpAbort = undefined;
    } else if (!completed) {
      this.discard(turn);
      return;
    }
    this.scheduleCheck(record);
  }

  private scheduleCheck(record: OpenTurn): void {
    record.request.phase = "checking";
    record.ready = false;
    if (record.stop?.code === "turn.check-incomplete") record.stop = null;
    record.request.checkedTip = undefined;
    this.keep(record);
    void this.completeRequest(record).catch(() => {
      if (record.over) return;
      const request = record.request;
      request.phase = "ready";
      record.alive = false;
      record.stop = { code: "turn.check-incomplete", ids: [] };
      if (request.origin && request.control) {
        request.control.say(request.origin.threadId, request.root, "I couldn’t finish checking the plan. My changes are still here to look over.");
      }
      this.keep(record);
      this.host.tell(record.house, { type: "turn.ended", id: record.house, turn: record.id, how: "stopped", stop: record.stop });
    });
  }

  private async completeRequest(record: OpenTurn): Promise<void> {
    const request = record.request;
    const deadline = AbortSignal.timeout(15_000);
    await untilAbort(record.queue, deadline);
    if (!record.over && request.phase === "checking" && record.layout) {
      record.executor.call = null;
      const { scope } = record.executor;
      const settled = record.layout.settleCopy(scope, record.executor.context());
      if (settled.settled === "refused" && request.origin && request.control) {
        request.control.say(request.origin.threadId, request.root, "I couldn’t keep the last set of changes. The changes made earlier are still here to check.");
      }
    }
    while (!record.over && request.phase === "checking") {
      const at = this.host.main(record.house);
      if (!at) return;
      const tip = tipOf(at);
      const origin = request.origin;
      const wholeHouse = request.wholeHouse ?? Boolean(origin && wholeHouseBrief(origin.input));
      const result = await untilAbort(this.check(record.id, { wholeHouse, count: request.count, previousBlocking: request.previousBlocking }), deadline);
      if (record.over || request.phase !== "checking") return;
      const current = this.host.main(record.house);
      if (!current) return;
      if (tip !== tipOf(current)) continue;
      if (!result.ok) return;
      if (result.stop && origin && request.control && !request.incomplete && request.count < MAX_MERGE_REPAIRS) {
        record.stop = result.stop;
        const asMade = record.turn;
        const again = this.rebase(record.id);
        if (again.ok) {
          request.beforeRebase = asMade;
          const context = buildMergeRepairContext(record.turn.branch.model, { changedIds: again.ids, notApplied: again.notApplied }, origin.input);
          this.followUp(record, context, true);
          return;
        }
      }
      if (result.continueRepair && origin && request.control && !request.incomplete) {
        request.previousBlocking = result.blocking;
        const preview = mergeTurn(current, record.turn, this.mergeOptions(record));
        const model = preview.ok ? preview.live.model : record.turn.branch.model;
        const context = buildRepairContinuationContext(model, result.issues, origin.input);
        this.followUp(record, context);
        return;
      }
      if (result.stop?.code === "merge.touched" && !request.keepPerson) {
        // No repair is left to try (it was given up, the check ran out of time, or the repairs are used): the finished pass is not thrown away for it. It is added with the person's values kept on the
        // parts they changed, and the check runs again on that result.
        request.keepPerson = true;
        record.stop = null;
        continue;
      }
      const kept = request.keepPerson ? this.keptNote(record, current) : null;
      const note = result.note ?? (result.stop?.code === "merge.touched"
        ? "I couldn't add my changes because the same part of the house changed while I was working."
        : result.stop ? "I couldn't add my changes to the house. They're still here to look over." : null);
      this.ready(record, tip, [
        request.incomplete ? "I couldn't finish the design check. The changes made so far are ready to add." : null,
        note,
        kept,
      ].filter(Boolean).join("\n\n") || null);
      return;
    }
  }

  /** What the person's own values stayed on if the finished pass were added now, as a sentence for them. */
  private keptNote(record: OpenTurn, main: Live): string | null {
    const merged = mergeTurn(main, record.turn, this.mergeOptions(record));
    return merged.ok ? keptPartsNote(merged.kept, [main.model, record.turn.branch.model]) : null;
  }

  private followUp(record: OpenTurn, context: string, rebased = false): void {
    const request = record.request;
    const origin = request.origin!;
    const control = request.control!;
    const turnId = newTurnId();
    request.beforeFollowUp = record.turn;
    request.followUpAbort = new AbortController();
    request.count += 1;
    request.phase = "following-up";
    this.handOver(record.id, turnId, rebased);
    request.timer = setTimeout(() => {
      if (record.id !== turnId || request.phase !== "following-up") return;
      this.followUpFailed(record);
      void control.stop(origin.threadId, turnId).catch(() => undefined);
    }, this.followUpMs);
    void control.start({
      type: "turn.start", threadId: origin.threadId, turnId, houseId: record.house,
      input: [], houseContext: context, settings: origin.settings, contextImages: referenceImagesForAudit(origin.input),
    }).catch(() => {
      if (record.id === turnId && request.phase === "following-up") this.followUpFailed(record);
    });
  }

  private followUpFailed(record: OpenTurn): void {
    this.clearDeadline(record);
    const request = record.request;
    request.followUpAbort?.abort();
    request.followUpAbort = undefined;
    if (request.beforeFollowUp) {
      this.takeBack(record, request.beforeFollowUp);
      const copy = record.layout?.existingSession(record.executor.scope);
      if (copy) record.layout?.discardCopy(copy);
    }
    request.beforeFollowUp = undefined;
    if (request.beforeRebase) {
      // The follow-up was to repair a stop: the AI's steps had been applied again over what the person changed, and the repair that should have put their values right is given up. The pass goes back to
      // what the AI made, and is added with the person's values kept on the parts both reached.
      const asMade = request.beforeRebase;
      request.beforeRebase = undefined;
      if (!record.over && record.turn !== asMade) {
        record.turn = asMade;
        record.executor.follow(asMade.branch.model);
        this.keep(record);
      }
      request.keepPerson = true;
    }
    request.incomplete = true;
    this.scheduleCheck(record);
  }

  private clearDeadline(record: OpenTurn): void {
    if (record.request.timer) clearTimeout(record.request.timer);
    record.request.timer = undefined;
  }

  private ready(record: OpenTurn, revision: string | undefined, note: string | null): void {
    if (record.over) return;
    const request = record.request;
    request.phase = "ready";
    request.checkedTip = revision;
    record.ready = true;
    const origin = request.origin;
    if (note && origin && request.control) request.control.say(origin.threadId, request.root, note);
    this.keep(record);
    this.host.tell(record.house, { type: "turn.ready", id: record.house, turn: record.id, attended: this.host.attended(record.id) });
  }

  /** The house is gone (deleted, or replaced under everyone): what was being done to it has nothing to land on. */
  houseGone(house: string): void {
    for (const t of [...this.open.values()]) if (t.house === house) this.finish(t, "discarded");
    for (const [id, kept] of this.merged) if (kept.house === house) this.merged.delete(id);
  }

  private remember(turn: string, kept: { house: string; seqs: number[]; undone?: number[] }): void {
    this.merged.delete(turn);
    this.merged.set(turn, kept);
    while (this.merged.size > MERGED_KEPT) this.merged.delete(this.merged.keys().next().value as string);
  }

  private finish(record: OpenTurn, how: "merged" | "discarded", detail: { seqs?: number[] } = {}): void {
    this.clearDeadline(record);
    record.request.followUpAbort?.abort();
    record.over = true;
    this.open.delete(record.id);
    this.forget(record);
    this.host.tell(record.house, { type: "turn.ended", id: record.house, turn: record.id, how, ...detail });
  }
}

const tipOf = (live: Live): string => live.history.entries.at(-1)?.digest ?? live.history.base;

function untilAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
