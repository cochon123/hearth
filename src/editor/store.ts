"use client";

import { useExperienceStore } from "./experience/store";
import { rememberHouse } from "./last-house";
import { editableIds, shownLiveOf, type TurnLines, type ViewLine } from "./view-line";
import { create } from "zustand";
import { studioAnalysis } from "@/agent/executor/studio-analysis";
import { diffElementIds, diffModels } from "@/ai/diff";
import {
  canRedo,
  canUndo,
  createHistory,
  replacePresent,
  undoLabel,
  redoLabel,
  type HistoryState,
} from "@/core/commands/history";
import { noteQuietFallback } from "@/core/quiet-fallbacks";
import { createReduce } from "@/core/commands/reducer";
import type { Command } from "@/core/commands/types";
import { snapPoint, SNAP_FINE_MM, SNAP_COARSE_MM } from "@/core/geometry/snap";
import { armEveryTool, dropEveryDraft, type ToolStore } from "@/shell/tool-state";
import type { Point2 } from "@/core/geometry/points";
import type { HouseModel } from "@/core/model/types";
import { mergeCommandHandlers, deriveIncremental, runAllValidation } from "@/core/registry";
import { createEmptyHouse } from "@/core/samples/empty";
import { collectQuantities, type QuantityLine } from "@/core/quantities";
import type { Issue, IssueSeverity } from "@/core/validation/types";
import { pruneDismissedKeys } from "@/core/validation";
import { SYSTEM_MODULES } from "@/systems/registry";
import type { EditorApi, Viewport } from "@/systems/contract";
import { viewportsEqual } from "@/editor/canvas/plan-camera";
import {
  DEFAULT_CONTINGENCY_PCT,
  DEFAULT_EDITOR_PERSIST,
  DEFAULT_ISSUES_HEIGHT,
  clampIssuesHeight,
  type EditorPersist,
} from "./persistence";
import { pruneHiddenElementIds, uniqueIds } from "./element-visibility";
import { storeyForFocus } from "./level-visibility";
import {
  evictHouseSnapshot,
  peekHouseSnapshot,
  peekProjectMeta,
  rememberProjectMeta,
  type HouseSnapshot,
  recallHouseSnapshot,
  rememberHouseSnapshot,
  setHouseCachePin,
  updateHiddenHouseSnapshot,
} from "./experience/project-cache";
import { prefersReducedMotion } from "./experience/motion";
import type { ViewMode } from "./view-mode";
import { checksLoaded, ensureChecks } from "./checks-loader";
import { bindEditorSessionStore } from "./session-context";
import { adoptOld, applyLive, replayStepOn, historyView, liveReady, previewOf, redoOnLive, resumeTurnOn, undoOnLive, type Live, type Turn, type TurnStepLog } from "./live-session";
import { HouseSync } from "./house-sync";
import { getHouseLink } from "./house-link";
import { saveEditorPrefs } from "./editor-prefs";

const reduce = createReduce(mergeCommandHandlers(SYSTEM_MODULES));

function deriveStrict(model: HouseModel): { issues: Issue[]; quantities: QuantityLine[] } {
  const issues = runAllValidation(model, SYSTEM_MODULES);
  const quantities = collectQuantities(model);
  return { issues, quantities };
}

/** What the person is told when the check could not finish: a house that could not be read as a building says why (its material list is never shown as nothing at no price). */
function derivedFailure(err: unknown): string {
  // (the worker sends the message only, so it is told by its sentence as well as by its name)
  return err instanceof Error && (err.name === "MaterialListUnavailable" || err.message.startsWith("The material list could not be made")) ? err.message : "Could not finish the plan check.";
}

function derive(model: HouseModel): { issues: Issue[]; quantities: QuantityLine[]; derivedFor: HouseModel | null; derivedError?: string } {
  try {
    return { ...deriveStrict(model), derivedFor: model };
  } catch (err) {
    console.error("Validation/quantities failed", err);
    return { issues: [], quantities: [], derivedFor: null, derivedError: derivedFailure(err) };
  }
}

type PersistStatus = "loading" | "ok" | "corrupt" | "save-error";

export type AgentHighlightKind = "added" | "changed" | "pulse" | "attention" | "select";

export interface AgentHighlight {
  id: string;
  kind: AgentHighlightKind;
  atMs: number;
}

export interface AgentFocus {
  ids?: string[];
  levelId?: string;
  all?: boolean;
  nonce: number;
}

/** Agent-placed 3D orbit pose. Consumed once by the 3D camera rig. */
interface ThreeCameraRequest {
  azimuthDeg: number;
  polarDeg: number;
  distanceM?: number;
  targetIds?: string[];
  levelId?: string;
  all?: boolean;
  nonce: number;
}

export const AGENT_HIGHLIGHT_TTL_MS: Record<AgentHighlightKind, number> = {
  added: 1400,
  changed: 1400,
  pulse: 900,
  attention: 0,
  select: 0,
};

export function pruneAgentHighlights(
  list: readonly AgentHighlight[],
  now = Date.now(),
): AgentHighlight[] {
  return list.filter((h) => {
    const ttl = AGENT_HIGHLIGHT_TTL_MS[h.kind];
    if (ttl <= 0) return true;
    return now - h.atMs < ttl;
  });
}

interface AgentTurnRecord {
  turnId: string;
  label: string;
  before: HouseModel;
  after?: HouseModel;
  open: boolean;
  /** On the history (stage 5): the places the turn's entries took on the main line when it merged, for taking it back. */
  merged?: { seqs: number[] };
  /** On the history: the merge stopped, and what it was about (a code, and the ids of the person's house). The turn's branch is kept until the AI repairs or it is thrown away. */
  mergeStop?: { code: string; ids: string[] };
  reverted?: boolean;
  /** The turns whose branch this one carries on: a request's follow-up goes on the same branch, and the whole request merges once, at the end. The turns before it are given what the merge did (`merged`), so that taking back the request from any of them takes back all of it. */
  handedFrom?: string[];
  /** Owning house. Guards late agent events after a project switch. */
  modelId: string;
}

const AGENT_TURN_KEEP = 8;

function pruneAgentTurns(
  turns: Record<string, AgentTurnRecord>,
): Record<string, AgentTurnRecord> {
  const ids = Object.keys(turns);
  const closed = ids.filter((id) => !turns[id]?.open);
  const extra = closed.length - AGENT_TURN_KEEP;
  if (extra <= 0) return turns;
  const next = { ...turns };
  for (const id of closed.slice(0, extra)) delete next[id];
  return next;
}

function markRestoredTurn(
  get: () => EditorState,
  before: HouseModel,
  after: HouseModel,
): void {
  const diff = diffModels(before, after);
  if (diff.addedIds.length) get().addAgentHighlights(diff.addedIds, "added");
  if (diff.modifiedIds.length) get().addAgentHighlights(diff.modifiedIds, "changed");
  const ids = uniqueIds([...diff.addedIds, ...diff.modifiedIds]);
  if (ids.length === 0) return;
  get().pulseElements(ids);
  get().requestAgentFocus({ ids });
}

interface EditorState {
  history: HistoryState;
  /**
   * The house on the history (stage 4: `live-session.ts`), where the mode is on: its transactions, its undo and redo, and the file. `model` is then the shape of its head. Null where the mode is off,
   * and `history` is then the old stack of snapshots; on the history it is a view of the stacks, for what reads whether there is something to undo.
   */
  live: Live | null;
  /** A plain sentence about something the person asked that could not be done (an edit that cannot be taken back, a house that cannot be opened), until the next thing they do. */
  modelNotice: string | null;
  model: HouseModel;
  readOnlyHouses: Record<string, true>;
  houseMoveMessage: string | null;
  issues: Issue[];
  quantities: QuantityLine[];
  derivedPending: boolean;
  derivedError?: string;
  /** The house revision `issues` and `quantities` describe; null before the first check finishes. */
  derivedFor: HouseModel | null;
  /** Counts changes a design pass made to the open house, so painting can tell them from the person's own. */
  agentEditSeq: number;
  selection: string[];
  inspectorOpen: boolean;
  hoverId: string | null;
  activeSystemId: string;
  /** System active before the build sheet was opened. Restored when leaving it. */
  lastPlanSystemId: string;
  activeLevelId: string;
  viewport: Viewport;
  persistStatus: PersistStatus;
  persistMessage?: string;
  hydrated: boolean;
  viewMode: ViewMode;
  showAllLevels: boolean;
  hiddenSystemIds: string[];
  viewportDirty: boolean;
  fitGeneration: number;
  priceOverrides: Record<string, number>;
  contingencyPct: number;
  issuesExpanded: boolean;
  issuesFilter: "all" | IssueSeverity;
  issuesHeight: number;
  hiddenElementIds: string[];
  dismissedIssueKeys: string[];
  focusedIssueId: string | null;
  contextMenu: { ids: string[]; x: number; y: number } | null;
  previewPulseIds: string[];
  agentHighlights: AgentHighlight[];
  agentFocus: AgentFocus | null;
  threeCameraRequest: ThreeCameraRequest | null;
  agentTurns: Record<string, AgentTurnRecord>;
  drawing: boolean;
  /** Which line of the house the canvases draw (see `view-line.ts`): the main line unless a turn is working on a branch of it. */
  viewLine: ViewLine;
  /** The lines the turn working on this house holds (its preview and its branch), null where there is none. */
  turnLines: TurnLines | null;
  /** The branch each AI turn works on, where the house is on the history (stage 5): by turn id. */
  turnBranches: Record<string, TurnBranch>;
  /** Give a branch to another turn (the follow-up that repairs it). */
  handOverAgentBranch: (fromTurnId: string, toTurnId: string) => void;
  /**
   * A turn the house service runs: this window holds a copy of its branch, built from where it began and the steps it has made (a window that was reloaded, or opened while the turn ran, builds the
   * same). False where the house is not here to build it on. The copy is the service's to change: nothing the AI does is applied to it from this window.
   */
  adoptServedTurn: (info: ServedTurnInfo) => boolean;
  /** The service made one more step on a served turn (`steps` is how many it has made). "gap": a step was missed, and the branch must be adopted again. */
  applyServedStep: (turnId: string, step: TurnStepLog, steps: number) => { result: "ok" | "unknown" | "gap"; addedIds: string[]; changedIds: string[]; removedIds: string[] };
  /** The service took a served turn's last steps back (an action of the AI was given up): the branch is back at `steps` steps. */
  rewindServedTurn: (turnId: string, steps: number) => void;
  /** A served turn ended in the service: its work is on the house (`merged`, with the places its entries took), thrown away (`discarded`), or the merge stopped (`stopped`, and what it was about). */
  finishServedTurn: (turnId: string, how: "merged" | "discarded" | "stopped", detail?: { seqs?: number[]; stop?: { code: string; ids: string[] } }) => void;
  setTurnLines: (lines: TurnLines | null) => void;
  setViewLine: (line: ViewLine) => void;
  dispatch: (command: Command, label?: string) => void;
  dispatchBatch: (commands: Command[], label?: string) => void;
  pulseElements: (ids: string[]) => void;
  showTurnRevert: (turnId: string, back: boolean) => void;
  commitRevertedTurns: (turnIds: string[]) => void;
  addAgentHighlights: (ids: string[], kind: AgentHighlightKind) => void;
  clearAgentHighlights: (kind?: AgentHighlightKind) => void;
  requestAgentFocus: (focus: Omit<AgentFocus, "nonce">) => void;
  requestThreeCamera: (pose: Omit<ThreeCameraRequest, "nonce">) => void;
  undo: () => void;
  redo: () => void;
  expandIssues: () => void;
  setIssuesExpanded: (value: boolean) => void;
  setIssuesFilter: (filter: "all" | IssueSeverity) => void;
  setIssuesHeight: (height: number) => void;
  dismissFinding: (key: string) => void;
  focusFinding: (input: {
    elementIds: string[];
    levelId?: string;
    systemId?: string;
    issueId?: string;
  }) => void;
  select: (ids: string[], options?: { additive?: boolean }) => void;
  openInspector: () => void;
  closeInspector: () => void;
  setHover: (id: string | null) => void;
  setSystem: (id: string) => void;
  setLevel: (id: string) => void;
  setViewport: (viewport: Viewport, opts?: { dirty?: boolean }) => void;
  requestFit: () => void;
  setViewMode: (mode: ViewMode) => void;
  setShowAllLevels: (value: boolean) => void;
  toggleSystemVisibility: (systemId: string) => void;
  showAllSystems: () => void;
  setPriceOverride: (lineId: string, unitCost: number | null) => void;
  setContingencyPct: (pct: number) => void;
  hideElements: (ids: string[]) => void;
  showElements: (ids: string[]) => void;
  showAllHiddenElements: () => void;
  openContextMenu: (menu: { ids: string[]; x: number; y: number }) => void;
  closeContextMenu: () => void;
  hydrate: (input: {
    model: HouseModel;
    status: PersistStatus;
    message?: string;
    editor?: EditorPersist;
    /** A house already on the history (read from its file): `model` is then ignored. */
    live?: Live;
  }) => void;
  clearModelNotice: () => void;
  newHouse: () => void;
  /** Open a house: from the house service with its history (`live`), or an old-format house (imported once, and given to the service). */
  loadModel: (model: HouseModel, live?: Live | null) => void;
  retrySave: () => Promise<boolean>;
  /** What a tool, a command or a palette is handed: the house and the view from here, the drawing tools from the layout's own `tools`. */
  getApi: (tools: ToolStore) => EditorApi;
}

function firstTool(systemId: string): string {
  const sys = SYSTEM_MODULES.find((s) => s.id === systemId);
  return sys?.tools[0]?.id ?? "select";
}

function withModel(history: HistoryState, persistStatus: PersistStatus): Pick<
  EditorState,
  "history" | "model" | "issues" | "quantities" | "derivedPending" | "derivedError" | "derivedFor" | "persistStatus"
> {
  // (until the plan check is loaded its findings are not computed: they are pending, and `scheduleDerive` makes them once it is)
  const derivedPending = !checksLoaded() || (typeof Worker !== "undefined" && Object.keys(history.present.elements).length > 120);
  const extra = derivedPending ? { issues: [], quantities: [], derivedFor: null, derivedError: undefined } : derive(history.present);
  return {
    history,
    model: history.present,
    issues: extra.issues,
    quantities: extra.quantities,
    derivedPending,
    derivedError: extra.derivedError,
    derivedFor: extra.derivedFor,
    persistStatus,
  };
}

function withPresent(history: HistoryState, persistStatus: PersistStatus): Pick<
  EditorState,
  "history" | "model" | "persistStatus"
> {
  return {
    history,
    model: history.present,
    persistStatus,
  };
}

/** What a house on the history sets: the shape of its head, the stacks the buttons read, and the history itself. */
function withLive(live: Live, persistStatus: PersistStatus): Pick<EditorState, "history" | "model" | "persistStatus" | "live"> {
  return { ...withPresent(historyView(live), persistStatus), live };
}

/**
 * A house about to be opened, on its history (an old house is imported once, here, best effort). A house that cannot be imported at all is not opened, and the reason is a sentence for the person.
 */
function resolveOpen(model: HouseModel, live?: Live | null): { model: HouseModel; live: Live | null } | { refusal: string } {
  // A house that comes from the house service is offered with its history (`live`). A house offered without one is an old-format house: it is imported once, here, best effort, and the service is
  // given it as a house of its own.
  if (live) return { model: live.model, live };
  const adopted = adoptOld(model);
  if (!adopted) {
    noteQuietFallback("model-not-loaded");
    return { refusal: "The house could not be opened yet. Try again in a moment." };
  }
  return adopted.ok ? { model: adopted.model, live: adopted.live } : { refusal: adopted.reason };
}

/** Make a changed house on the history the open one. */
function commitLive(get: () => EditorState, set: (p: Partial<EditorState>) => void, next: Live, notice: string | null = null): void {
  if (next === get().live) {
    // nothing was done: the person is told why, if there is a reason
    if (notice) set({ modelNotice: notice });
    return;
  }
  const slice = withLive(next, "ok");
  set({
    ...slice,
    persistMessage: undefined,
    modelNotice: notice,
    hiddenElementIds: pruneHiddenElementIds(get().hiddenElementIds, next.model),
  });
  scheduleDerive(get, set);
  houseSync.touch(next.meta.id);
}

let deriveGen = 0;
/** In-flight incremental derive, so tests can drain it deterministically. */
let deriveTask: Promise<void> | null = null;
/**
 * Result memo by model identity. Derive is pure in the model, so a repeated
 * request for the same revision (the common settle-after-burst case) skips
 * the worker round trip and the recompute entirely.
 */
let deriveMemo: { model: HouseModel; issues: Issue[]; quantities: QuantityLine[] } | null = null;

function yieldToMain(): Promise<void> {
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  if (scheduler?.yield) return scheduler.yield();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function commitDerived(
  get: () => EditorState,
  set: (p: Partial<EditorState>) => void,
  gen: number,
  model: HouseModel,
  extra: { issues: Issue[]; quantities: QuantityLine[] },
): void {
  if (gen !== deriveGen || get().model !== model) return;
  deriveMemo = { model, issues: extra.issues, quantities: extra.quantities };
  const dismissedIssueKeys = pruneDismissedKeys(get().dismissedIssueKeys, extra.issues);
  set({
    issues: extra.issues,
    quantities: extra.quantities,
    dismissedIssueKeys,
    derivedPending: false,
    derivedError: undefined,
    derivedFor: model,
  });
}

function scheduleDerive(get: () => EditorState, set: (p: Partial<EditorState>) => void) {
  const gen = ++deriveGen;
  const model = get().model;
  if (!get().derivedPending || get().derivedError) set({ derivedPending: true, derivedError: undefined });
  if (!checksLoaded()) {
    void ensureChecks().then(() => {
      if (gen === deriveGen && get().model === model) scheduleDerive(get, set);
    });
    return;
  }
  const heavy = Object.keys(model.elements).length > 120;
  if (!heavy) {
    const run = () => {
      if (gen !== deriveGen) return;
      if (get().model !== model) return;
      const extra = derive(model);
      if (extra.derivedError) {
        set({ derivedPending: false, derivedError: extra.derivedError });
        return;
      }
      commitDerived(get, set, gen, model, extra);
    };
    if (typeof queueMicrotask === "function") queueMicrotask(run);
    else void Promise.resolve().then(run);
    return;
  }
  // A validator is indivisible: yielding between systems still blocks input
  // for a large system. Share the agent's analysis worker instead. Keep the
  // incremental fallback for non-browser hosts where Worker is unavailable.
  const previousTask = deriveTask;
  const task = (async () => {
    await yieldToMain();
    // At most one editor check in flight. During a burst, skip intermediate
    // revisions instead of filling the worker's queue with obsolete houses.
    await previousTask;
    if (gen !== deriveGen || get().model !== model) return;
    // Pure in the model: a repeat request for the same revision reuses the
    // last result instead of another recompute.
    if (deriveMemo && deriveMemo.model === model) {
      commitDerived(get, set, gen, model, deriveMemo);
      return;
    }
    let extra;
    try {
      extra = typeof Worker !== "undefined"
        ? await studioAnalysis.derive(model)
        : await deriveIncremental(model, SYSTEM_MODULES, {
          yieldBetweenSystems: yieldToMain,
          isSuperseded: () => gen !== deriveGen || get().model !== model,
        });
    } catch (err) {
      console.error("Validation/quantities failed", err);
      if (gen === deriveGen && get().model === model) {
        set({ derivedPending: false, derivedError: derivedFailure(err) });
      }
      return;
    }
    if (!extra) return;
    commitDerived(get, set, gen, model, extra);
  })();
  deriveTask = task;
  void task.finally(() => {
    if (deriveTask === task) deriveTask = null;
  });
}

/** Tests only: memoized derive result for this exact model revision, if any. */
export function peekDeriveMemoForTests(
  model: HouseModel,
): { issues: Issue[]; quantities: QuantityLine[] } | null {
  return peekDerivedForModel(model);
}

/**
 * Fast path for synchronous mid-turn reads (plan check, house summary):
 * the memoized derive result for this exact model revision, if any.
 * Falls back to a full run when the model changed since the last derive.
 */
export function peekDerivedForModel(
  model: HouseModel,
): { issues: Issue[]; quantities: QuantityLine[] } | null {
  return deriveMemo && deriveMemo.model === model ? deriveMemo : null;
}

/**
 * Whether `issues` and `quantities` describe the open house as it is now. They
 * do not while a check runs, after one failed, or while a design pass is
 * changing the house (findings settle when the pass ends).
 */
export function analysisIsCurrent(state: Pick<EditorState, "derivedFor" | "model" | "derivedPending" | "derivedError">): boolean {
  return state.derivedFor === state.model && !state.derivedPending && !state.derivedError;
}

/**
 * Findings and takeoff for the house exactly as it is now. Deliveries must not
 * read a check that is still running (empty when a large house has just
 * opened), one that failed, or the pre-pass findings while a design pass is
 * changing the house.
 */
export async function currentHouseAnalysis(): Promise<{
  model: HouseModel;
  issues: Issue[];
  quantities: QuantityLine[];
}> {
  const state = useEditorStore.getState();
  const model = state.model;
  if (analysisIsCurrent(state)) return { model, issues: state.issues, quantities: state.quantities };
  const memo = peekDerivedForModel(model);
  if (memo) return { model, issues: memo.issues, quantities: memo.quantities };
  await ensureChecks();
  if (typeof Worker === "undefined" || Object.keys(model.elements).length <= 120) {
    return { model, ...deriveStrict(model) };
  }
  try {
    return { model, ...(await studioAnalysis.derive(model)) };
  } catch {
    // A delivery is an explicit request. If the worker cannot answer, run the
    // check here once instead of delivering without findings.
    return { model, ...deriveStrict(model) };
  }
}

/** Drain deferred validation / quantities. Tests only. */
export function flushEditorDeriveForTests(): Promise<void> {  return (async () => {
    // Allow a scheduled start to fire, then drain every incremental slice.
    for (let i = 0; i < 100; i += 1) {
      if (!deriveTask) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (!deriveTask) break;
        continue;
      }
      await deriveTask;
    }
    await Promise.resolve().then(() => Promise.resolve());
  })();
}

function editorSlice(s: EditorState): EditorPersist {
  return {
    priceOverrides: s.priceOverrides,
    contingencyPct: s.contingencyPct,
    viewMode: s.viewMode,
    showAllLevels: s.showAllLevels,
    hiddenSystemIds: s.hiddenSystemIds,
    hiddenElementIds: s.hiddenElementIds,
    issuesHeight: s.issuesHeight,
  };
}

/** Stash the outgoing house so switching back is instant (no reload, no recompute). */
function stashCurrentHouse(get: () => EditorState): void {
  const s = get();
  if (!s.model?.id) return;
  rememberHouseSnapshot({
    model: s.model,
    history: s.history,
    issues: s.issues,
    quantities: s.quantities,
    // Includes a design pass in progress: its findings are still the pre-pass ones.
    derivedStale: !analysisIsCurrent(s),
    activeLevelId: s.activeLevelId,
    viewport: s.viewport,
    ...(s.live ? { live: s.live } : {}),
  });
}

/** What every house switch clears: selection, overlays, agent marks, issue focus. */
function houseSwitchReset(get: () => EditorState, modelId: string): Partial<EditorState> {
  dropEveryDraft();
  return {
    selection: [],
    hiddenElementIds: [],
    contextMenu: null,
    previewPulseIds: [],
    agentHighlights: [],
    agentFocus: null,
    threeCameraRequest: null,
    ...turnsPatch(pruneAgentTurns({ ...get().agentTurns }), modelId),
    dismissedIssueKeys: [],
    focusedIssueId: null,
    priceOverrides: {},
  };
}

function rememberOpenedHouse(
  slice: Pick<HouseSnapshot, "model" | "history" | "issues" | "quantities"> & { derivedFor?: HouseModel | null },
  activeLevelId: string,
  viewport: Viewport,
  live?: Live | null,
): void {
  rememberHouseSnapshot({
    model: slice.model,
    history: slice.history,
    issues: slice.issues,
    quantities: slice.quantities,
    derivedStale: "derivedFor" in slice && slice.derivedFor !== slice.model,
    activeLevelId,
    viewport,
    ...(live ? { live } : {}),
  });
}

/** Open a house with no cached state: fresh validation, first level, camera refit. */
function openFreshHouse(
  get: () => EditorState,
  set: (p: Partial<EditorState>) => void,
  model: HouseModel,
  extra: Partial<EditorState> = {},
  live: Live | null = null,
): void {
  const opened = resolveOpen(model, live);
  if ("refusal" in opened) {
    set({ modelNotice: opened.refusal });
    return;
  }
  const history = opened.live ? historyView(opened.live) : replacePresent(get().history, opened.model);
  const slice = withModel(history, "ok");
  const activeLevelId = opened.model.levels[0]?.id ?? "";
  set({
    ...slice,
    live: opened.live,
    modelNotice: null,
    activeLevelId,
    ...houseSwitchReset(get, opened.model.id),
    // Layers hidden in the last house would make this one look empty.
    hiddenSystemIds: [],
    ...extra,
    viewportDirty: false,
    fitGeneration: get().fitGeneration + 1,
  });
  rememberOpenedHouse(slice, activeLevelId, get().viewport, opened.live);
  if (slice.derivedPending) scheduleDerive(get, set);
  // (opening a house is a read: a house that came from the service is tracked already and this sends nothing; a house offered as an old-format one, like the empty one a first visit opens on, is made in the
  // library by its first change, not before)
  if (live) houseSync.touch(opened.model.id);
  // (a house offered without a history is a fresh start for it: what the service holds under that id is replaced by the first change, not rebased onto)
  else houseSync.untrack(opened.model.id);
}

/**
 * Restore a previously seen house. Two tiers:
 *
 * - Same object back (the normal revisit: the switch fast path hands back the
 *   cached model) — restore validation, quantities, undo history, level, and
 *   camera with no recompute and no camera refit.
 * - Fresh parse of a known house — restore undo history and camera, but
 *   recompute validation synchronously so the panel never shows another
 *   revision's findings.
 *
 * Returns true on a cache hit.
 */
function restoreCachedHouse(
  get: () => EditorState,
  set: (p: Partial<EditorState>) => void,
  model: HouseModel,
): boolean {
  const cached = recallHouseSnapshot(model.id);
  if (!cached) return false;
  // A house comes back as it was left, edit for edit: what is offered here is its derived copy, which is not the house.
  if (cached.live) {
    const live = cached.live;
    const levelId = cached.activeLevelId || live.model.levels[0]?.id || "";
    // Left as it is (the shape is the one cached, and nothing changed it while it was away): the stacks and the findings come back as they were, no recompute.
    const unchanged = cached.model === live.model && !cached.derivedStale;
    const history = cached.model === live.model ? cached.history : historyView(live);
    const slice = unchanged
      ? { history, model: live.model, issues: cached.issues, quantities: cached.quantities, derivedPending: false, derivedError: undefined, derivedFor: live.model as HouseModel | null, persistStatus: "ok" as const }
      : withModel(history, "ok");
    rememberOpenedHouse(slice, levelId, cached.viewport, live);
    set({
      ...slice,
      persistMessage: undefined,
      live,
      modelNotice: null,
      activeLevelId: levelId,
      ...houseSwitchReset(get, live.model.id),
      inspectorOpen: false,
      viewport: cached.viewport,
      viewportDirty: true,
    });
    if (slice.derivedPending) scheduleDerive(get, set);
    return true;
  }
  // (a house is always cached with its history; anything else is opened afresh)
  return false;
}

let pulseTimer: ReturnType<typeof setTimeout> | undefined;

function schedulePulseClear(set: (p: Partial<EditorState>) => void) {
  if (typeof window === "undefined") return;
  if (pulseTimer) clearTimeout(pulseTimer);
  if (prefersReducedMotion()) {
    set({ previewPulseIds: [] });
    return;
  }
  pulseTimer = setTimeout(() => set({ previewPulseIds: [] }), 900);
}

function isTurnCurrentForModel(
  turn: Pick<AgentTurnRecord, "open" | "modelId">,
  modelId?: string | null,
): boolean {
  if (!turn.open) return false;
  // Records predating the stamp (tests, legacy) count as current.
  if (!turn.modelId || !modelId) return true;
  return turn.modelId === modelId;
}

function turnsPatch(
  turns: Record<string, AgentTurnRecord>,
  modelId?: string | null,
): {
  agentTurns: Record<string, AgentTurnRecord>;
  drawing: boolean;
} {
  return {
    agentTurns: turns,
    drawing: Object.values(turns).some((turn) => isTurnCurrentForModel(turn, modelId)),
  };
}


// ---- An AI turn is a branch of the house's history (stage 5 of docs/rebuild/step4-switch.md, plan D2) -------------------------------------------------------

/** The branch a turn works on, and what the person is shown of it (see `view-line.ts`). */
export interface TurnBranch {
  houseId: string;
  turn: Turn;
  /** The house as it would stand if the turn merged now (`previewOf`): what the person watches. */
  preview: Live;
  /** The merge stopped: what it was about. The branch stays, and so does the preview, until the AI repairs it or it is thrown away. */
  stop: { code: string; ids: string[] } | null;
  /** The turn runs in the house service, and this branch is this window's copy of it: its steps arrive as the service makes them (`applyServedStep`), nothing is applied here, and the service merges it. */
  served?: boolean;
}

/** A turn the house service runs, as it tells a window: where its branch began and the steps it has made. */
export interface ServedTurnInfo {
  turn: string;
  /** The house it works on. */
  id: string;
  label: string;
  baseSeq: number;
  baseRevision: string;
  log: readonly TurnStepLog[];
  carried?: string[];
  stop: { code: string; ids: string[] } | null;
}

/** The main line of a house: the house on screen, or the one held in memory while another is open. Null where the house is gone or is not on the history. */
function mainLiveOf(get: () => EditorState, houseId: string): Live | null {
  const s = get();
  if (s.model.id === houseId) return s.live;
  return peekHouseSnapshot(houseId)?.live ?? null;
}

/** The lines the canvases are given: the newest branch of the house on screen, none where there is none (`view-line.ts`). */
function refreshTurnLines(get: () => EditorState, set: (p: Partial<EditorState>) => void): void {
  const s = get();
  const own = Object.values(s.turnBranches).filter((b) => b.houseId === s.model.id);
  const top = own.at(-1);
  const current = s.turnLines;
  if (!top) {
    if (current) set({ turnLines: null, viewLine: "main" });
    return;
  }
  if (current && current.houseId === top.houseId && current.preview === top.preview && current.branch === top.turn.branch) return;
  set({ turnLines: { houseId: top.houseId, preview: top.preview, branch: top.turn.branch }, ...(current ? {} : { viewLine: "preview" as const }) });
}

function dropBranch(get: () => EditorState, set: (p: Partial<EditorState>) => void, turnId: string): void {
  const next = { ...get().turnBranches };
  delete next[turnId];
  set({ turnBranches: next });
  refreshTurnLines(get, set);
}

function closeTurnRecord(get: () => EditorState, set: (p: Partial<EditorState>) => void, turnId: string, patch: Partial<AgentTurnRecord>): void {
  const rec = get().agentTurns[turnId];
  if (!rec) return;
  set({ ...turnsPatch(pruneAgentTurns({ ...get().agentTurns, [turnId]: { ...rec, open: false, reverted: false, ...patch } }), get().model.id) });
}

function handOverTurnBranch(get: () => EditorState, set: (p: Partial<EditorState>) => void, fromTurnId: string, toTurnId: string): void {
  const branch = get().turnBranches[fromTurnId];
  if (!branch) return;
  const next = { ...get().turnBranches, [toTurnId]: branch };
  delete next[fromTurnId];
  const previous = get().agentTurns[fromTurnId];
  const records = { ...get().agentTurns };
  if (previous) {
    records[fromTurnId] = { ...previous, open: false };
    records[toTurnId] = {
      turnId: toTurnId, label: "Check the design", before: previous.before, open: true,
      modelId: branch.houseId, handedFrom: [...(previous.handedFrom ?? []), fromTurnId],
    };
  }
  set({ turnBranches: next, ...turnsPatch(records, get().model.id) });
  refreshTurnLines(get, set);
}


// ---- A turn the house service runs: this window's copy of its branch ----------------------------------------------------------------

function adoptServedBranch(get: () => EditorState, set: (p: Partial<EditorState>) => void, info: ServedTurnInfo): boolean {
  if (!liveReady()) return false;
  const main = mainLiveOf(get, info.id);
  if (!main) return false;
  let turn: Turn;
  let before: HouseModel;
  try {
    const branchId = info.carried?.[0] ?? get().turnBranches[info.turn]?.turn.id ?? info.turn;
    turn = resumeTurnOn(main, branchId, [], { seq: info.baseSeq, revision: info.baseRevision }, reduce).turn;
    before = turn.branch.model;
    for (const step of info.log) turn = replayStepOn(turn, step, reduce);
  } catch {
    return false;
  }
  const have = get().agentTurns[info.turn];
  const open = info.stop === null;
  const rec: AgentTurnRecord = have
    ? { ...have, open, mergeStop: info.stop ?? undefined, ...(info.stop ? { after: turn.branch.model } : {}) }
    : { turnId: info.turn, label: info.label, before, open, modelId: info.id, ...(info.stop ? { mergeStop: info.stop, after: turn.branch.model } : {}) };
  const records = { ...get().agentTurns };
  for (const id of info.carried ?? []) {
    records[id] ??= { turnId: id, label: info.label, before, open: false, modelId: info.id };
  }
  if (info.carried?.length) rec.handedFrom = info.carried;
  const branch: TurnBranch = { houseId: info.id, turn, preview: previewOf(main, turn), stop: info.stop, served: true };
  set({
    turnBranches: { ...get().turnBranches, [info.turn]: branch },
    ...turnsPatch(pruneAgentTurns({ ...records, [info.turn]: rec }), get().model.id),
    ...(get().model.id === info.id && info.log.length > 0 ? { agentEditSeq: get().agentEditSeq + 1 } : {}),
  });
  refreshTurnLines(get, set);
  return true;
}

function applyServedStepOn(get: () => EditorState, set: (p: Partial<EditorState>) => void, turnId: string, step: TurnStepLog, steps: number): ReturnType<EditorState["applyServedStep"]> {
  const none = { addedIds: [], changedIds: [], removedIds: [] };
  const branch = get().turnBranches[turnId];
  if (!branch?.served) return { result: "unknown", ...none };
  const have = branch.turn.log.length;
  if (steps <= have) return { result: "ok", ...none };
  if (steps !== have + 1) return { result: "gap", ...none };
  const before = branch.turn.branch.model;
  let turn: Turn;
  try {
    turn = replayStepOn(branch.turn, step, reduce);
  } catch {
    return { result: "gap", ...none };
  }
  const main = mainLiveOf(get, branch.houseId);
  const next: TurnBranch = { ...branch, turn, preview: main ? previewOf(main, turn) : turn.branch };
  const diff = diffElementIds(before, turn.branch.model);
  set({ turnBranches: { ...get().turnBranches, [turnId]: next }, ...(get().model.id === branch.houseId ? { agentEditSeq: get().agentEditSeq + 1 } : {}) });
  refreshTurnLines(get, set);
  return { result: "ok", addedIds: diff.addedIds, changedIds: "modifiedIds" in diff ? (diff as { modifiedIds: string[] }).modifiedIds : diff.changedIds, removedIds: diff.removedIds };
}

function rewindServedBranch(get: () => EditorState, set: (p: Partial<EditorState>) => void, turnId: string, steps: number): void {
  const branch = get().turnBranches[turnId];
  if (!branch?.served || branch.turn.log.length <= steps) return;
  const main = mainLiveOf(get, branch.houseId);
  if (!main) return;
  const kept = branch.turn.log.slice(0, steps);
  const again = resumeTurnOn(main, branch.turn.id, kept, { seq: branch.turn.baseSeq, revision: branch.turn.baseRevision }, reduce).turn;
  set({ turnBranches: { ...get().turnBranches, [turnId]: { ...branch, turn: again, preview: previewOf(main, again) } }, ...(get().model.id === branch.houseId ? { agentEditSeq: get().agentEditSeq + 1 } : {}) });
  refreshTurnLines(get, set);
}

function finishServedBranch(get: () => EditorState, set: (p: Partial<EditorState>) => void, turnId: string, how: "merged" | "discarded" | "stopped", detail: { seqs?: number[]; stop?: { code: string; ids: string[] } } = {}): void {
  const rec = get().agentTurns[turnId];
  const branch = get().turnBranches[turnId];
  if (how === "stopped") {
    if (!branch || !detail.stop) return;
    set({ turnBranches: { ...get().turnBranches, [turnId]: { ...branch, stop: detail.stop } } });
    if (rec) closeTurnRecord(get, set, turnId, { mergeStop: detail.stop, after: branch.turn.branch.model });
    return;
  }
  // (already closed here: the window that asked for the end has done this, and the event that says the same comes after)
  if (!rec || (!rec.open && !branch)) return;
  if (branch) dropBranch(get, set, turnId);
  if (how === "discarded") {
    closeTurnRecord(get, set, turnId, { after: rec.before, mergeStop: undefined });
    return;
  }
  const main = mainLiveOf(get, rec.modelId || get().model.id);
  closeTurnRecord(get, set, turnId, { after: main?.model ?? rec.before, merged: { seqs: detail.seqs ?? [] }, mergeStop: undefined });
  // the turns this one carried on are given the same merge: their work is in it
  for (const before of rec.handedFrom ?? []) {
    const earlier = get().agentTurns[before];
    if (earlier && !earlier.merged) closeTurnRecord(get, set, before, { after: main?.model ?? earlier.before, merged: { seqs: detail.seqs ?? [] }, mergeStop: undefined });
  }
}

let editorSaveTimer: ReturnType<typeof setTimeout> | undefined;

/** How this window looks at the open house (view, hidden layers, price overrides) is kept beside the window, a moment after it last changed. The house itself is the service's. */
function scheduleEditorSave(get: () => EditorState): void {
  if (typeof window === "undefined") return;
  if (editorSaveTimer) clearTimeout(editorSaveTimer);
  editorSaveTimer = setTimeout(() => {
    const s = get();
    if (s.hydrated && s.model?.id) saveEditorPrefs(s.model.id, editorSlice(s));
  }, 280);
}

// What the store holds until a house is opened (`hydrate`, a moment after the shell has painted): an empty house. The sample house is built when someone chooses it, not when the page loads.
const sample = createEmptyHouse();

export const useEditorStore = create<EditorState>((set, get) => ({
  history: createHistory(sample),
  live: null,
  modelNotice: null,
  model: sample,
  readOnlyHouses: {},
  houseMoveMessage: null,
  issues: [],
  quantities: [],
  derivedFor: null,
  derivedPending: false,
  agentEditSeq: 0,
  selection: [],
  inspectorOpen: false,
  hoverId: null,
  activeSystemId: "architecture",
  lastPlanSystemId: "architecture",
  activeLevelId: sample.levels[0]?.id ?? "",
  viewport: { panX: 48, panY: 48, scale: 0.055 },
  persistStatus: "loading",
  hydrated: false,
  viewMode: "plan",
  showAllLevels: true,
  hiddenSystemIds: [],
  viewportDirty: false,
  fitGeneration: 0,
  priceOverrides: {},
  contingencyPct: DEFAULT_CONTINGENCY_PCT,
  issuesExpanded: false,
  issuesFilter: "all",
  issuesHeight: DEFAULT_ISSUES_HEIGHT,
  hiddenElementIds: [],
  dismissedIssueKeys: [],
  focusedIssueId: null,
  contextMenu: null,
  previewPulseIds: [],
  agentHighlights: [],
  agentFocus: null,
  threeCameraRequest: null,
  agentTurns: {},
  drawing: false,
  viewLine: "main",
  turnLines: null,
  turnBranches: {},

  handOverAgentBranch: (fromTurnId, toTurnId) => handOverTurnBranch(get, set, fromTurnId, toTurnId),
  adoptServedTurn: (info) => adoptServedBranch(get, set, info),
  applyServedStep: (turnId, step, steps) => applyServedStepOn(get, set, turnId, step, steps),
  rewindServedTurn: (turnId, steps) => rewindServedBranch(get, set, turnId, steps),
  finishServedTurn: (turnId, how, detail) => finishServedBranch(get, set, turnId, how, detail),

  setTurnLines: (lines) => {
    // Nothing held, nothing shown: a line that is not there is the main line.
    set(lines ? { turnLines: lines } : { turnLines: null, viewLine: "main" });
  },
  setViewLine: (line) => {
    if (get().viewLine === line) return;
    set({ viewLine: line });
  },

  dispatch: (command, label) => {
    if (get().readOnlyHouses[get().model.id]) return;
    const live = get().live;
    if (!live) return;
    const made = applyLive(live, [command], reduce, label);
    commitLive(get, set, made.live, made.notice);
  },
  dispatchBatch: (commands, label) => {
    if (get().readOnlyHouses[get().model.id]) return;
    if (commands.length === 0) return;
    if (commands.length === 1) {
      get().dispatch(commands[0]!, label);
      return;
    }
    const live = get().live;
    if (!live) return;
    const made = applyLive(live, commands, reduce, label);
    commitLive(get, set, made.live, made.notice);
  },
  pulseElements: (ids) => {
    const next = uniqueIds(ids);
    set({ previewPulseIds: next });
    if (next.length > 0) schedulePulseClear(set);
  },
  showTurnRevert: (turnId, back) => {
    const rec = get().agentTurns[turnId];
    if (!rec || Boolean(rec.reverted) === back) return;
    const turns = Object.fromEntries(Object.entries(get().agentTurns).map(([id, turn]) => {
      const sameMerge = Boolean(rec.merged?.seqs.length && turn.modelId === rec.modelId && turn.merged?.seqs.join() === rec.merged.seqs.join());
      return [id, id === turnId || sameMerge ? { ...turn, reverted: back } : turn];
    }));
    set(turnsPatch(turns, get().model.id));
    if (rec.modelId === get().model.id) {
      if (back) get().clearAgentHighlights();
      else markRestoredTurn(get, rec.before, get().model);
    }
  },
  commitRevertedTurns: (turnIds) => {
    if (turnIds.length === 0) return;
    const next = { ...get().agentTurns };
    let changed = false;
    for (const turnId of turnIds) {
      if (!(turnId in next)) continue;
      delete next[turnId];
      changed = true;
    }
    if (changed) set(turnsPatch(next, get().model.id));
  },
  addAgentHighlights: (ids, kind) => {
    const atMs = Date.now();
    const next = pruneAgentHighlights([
      ...get().agentHighlights.filter((h) => !ids.includes(h.id) || h.kind !== kind),
      ...ids.filter(Boolean).map((id) => ({ id, kind, atMs })),
    ], atMs);
    set({ agentHighlights: next });
    const ttl = AGENT_HIGHLIGHT_TTL_MS[kind];
    if (ttl > 0 && typeof window !== "undefined") {
      window.setTimeout(() => {
        set({ agentHighlights: pruneAgentHighlights(get().agentHighlights) });
      }, ttl + 16);
    }
  },
  clearAgentHighlights: (kind) => {
    if (!kind) {
      set({ agentHighlights: [] });
      return;
    }
    set({ agentHighlights: get().agentHighlights.filter((h) => h.kind !== kind) });
  },
  requestAgentFocus: (focus) => {
    const s = get();
    // Framing parts that sit on another storey must show that storey too.
    const levelId = focus.ids?.length
      ? storeyForFocus(s.model.elements, s.model.levels.map((level) => level.id), focus.ids, s.activeLevelId)
      : null;
    set({
      agentFocus: { ...focus, nonce: (s.agentFocus?.nonce ?? 0) + 1 },
      viewportDirty: true,
      ...(levelId ? { activeLevelId: levelId } : {}),
    });
    if (levelId) {
      dropEveryDraft();
      scheduleEditorSave(get);
    }
  },
  requestThreeCamera: (pose) => {
    set({
      threeCameraRequest: { ...pose, nonce: (get().threeCameraRequest?.nonce ?? 0) + 1 },
    });
  },
  undo: () => {
    if (get().readOnlyHouses[get().model.id]) return;
    if (!canUndo(get().history)) return;
    const live = get().live;
    if (!live) return;
    const r = undoOnLive(live);
    if (r.ok) commitLive(get, set, r.live);
    else set({ modelNotice: r.reason });
  },
  redo: () => {
    if (get().readOnlyHouses[get().model.id]) return;
    if (!canRedo(get().history)) return;
    const live = get().live;
    if (!live) return;
    const r = redoOnLive(live);
    if (r.ok) commitLive(get, set, r.live);
    else set({ modelNotice: r.reason });
  },
  select: (ids, options) => {
    // What is only on the line a turn is drawing over the house is not on the house the person edits: it cannot be chosen.
    const chosen = editableIds(get(), ids);
    let selection = chosen;
    if (options?.additive) {
      const cur = new Set(get().selection);
      for (const id of chosen) {
        if (cur.has(id)) cur.delete(id);
        else cur.add(id);
      }
      selection = [...cur];
    }
    // A "select" mark shows what was chosen, so it lasts only while that piece stays chosen.
    const highlights = get().agentHighlights;
    const kept = highlights.filter((h) => h.kind !== "select" || selection.includes(h.id));
    set(kept.length === highlights.length ? { selection } : { selection, agentHighlights: kept });
  },
  openInspector: () => set({ inspectorOpen: true }),
  closeInspector: () => set({ inspectorOpen: false }),
  setHover: (id) => {
    if (id !== null && editableIds(get(), [id]).length === 0) id = null;
    if (get().hoverId === id) return;
    set({ hoverId: id });
  },
  setSystem: (id) => {
    const prev = get().activeSystemId;
    armEveryTool(firstTool(id));
    set({
      activeSystemId: id,
      selection: [],
      ...(id === "build-sheet" && prev !== "build-sheet" ? { lastPlanSystemId: prev } : {}),
    });
  },
  setLevel: (id) => {
    dropEveryDraft();
    set({ activeLevelId: id, selection: [], showAllLevels: false });
    scheduleEditorSave(get);
  },
  setViewport: (viewport, opts) => {
    const dirty = opts?.dirty !== false;
    const cur = get();
    if (viewportsEqual(cur.viewport, viewport) && cur.viewportDirty === dirty) return;
    set({ viewport, viewportDirty: dirty });
  },
  requestFit: () =>
    set({
      agentFocus: null,
      threeCameraRequest: null,
      viewportDirty: false,
      fitGeneration: get().fitGeneration + 1,
    }),
  setViewMode: (mode) => {
    // Picking 2D / 3D / split while the build sheet is open leaves the sheet
    // and returns to the system that was active before it.
    if (get().activeSystemId === "build-sheet") {
      const fallback = get().lastPlanSystemId;
      const system = fallback && fallback !== "build-sheet" ? fallback : "architecture";
      armEveryTool(firstTool(system));
      set({
        viewMode: mode,
        activeSystemId: system,
        selection: [],
      });
    } else {
      set({ viewMode: mode });
    }
    scheduleEditorSave(get);
  },
  setShowAllLevels: (value) => {
    set({ showAllLevels: value });
    scheduleEditorSave(get);
  },
  toggleSystemVisibility: (systemId) => {
    const cur = get().hiddenSystemIds;
    const next = cur.includes(systemId) ? cur.filter((id) => id !== systemId) : [...cur, systemId];
    set({ hiddenSystemIds: next });
    scheduleEditorSave(get);
  },
  showAllSystems: () => {
    if (get().hiddenSystemIds.length === 0) return;
    set({ hiddenSystemIds: [] });
    scheduleEditorSave(get);
  },
  setPriceOverride: (lineId, unitCost) => {
    const next = { ...get().priceOverrides };
    if (unitCost === null || !Number.isFinite(unitCost)) delete next[lineId];
    else next[lineId] = unitCost;
    set({ priceOverrides: next });
    scheduleEditorSave(get);
  },
  setContingencyPct: (pct) => {
    const clamped = Math.min(50, Math.max(0, Number.isFinite(pct) ? pct : DEFAULT_CONTINGENCY_PCT));
    set({ contingencyPct: clamped });
    scheduleEditorSave(get);
  },
  hideElements: (ids) => {
    const next = uniqueIds([...get().hiddenElementIds, ...ids]);
    const hidden = new Set(next);
    set({
      hiddenElementIds: next,
      selection: get().selection.filter((id) => !hidden.has(id)),
      hoverId: hidden.has(get().hoverId ?? "") ? null : get().hoverId,
      contextMenu: null,
    });
    scheduleEditorSave(get);
  },
  showElements: (ids) => {
    const remove = new Set(ids);
    set({ hiddenElementIds: get().hiddenElementIds.filter((id) => !remove.has(id)) });
    scheduleEditorSave(get);
  },
  showAllHiddenElements: () => {
    set({ hiddenElementIds: [] });
    scheduleEditorSave(get);
  },
  openContextMenu: (menu) => set({ contextMenu: { ids: uniqueIds(menu.ids), x: menu.x, y: menu.y } }),
  closeContextMenu: () => set({ contextMenu: null }),
  expandIssues: () => set({ issuesExpanded: true }),
  setIssuesExpanded: (value) => set({ issuesExpanded: value }),
  setIssuesFilter: (filter) => set({ issuesFilter: filter }),
  setIssuesHeight: (height) => {
    set({ issuesHeight: clampIssuesHeight(height) });
    scheduleEditorSave(get);
  },
  dismissFinding: (key) => {
    if (!key) return;
    const next = uniqueIds([...get().dismissedIssueKeys, key]);
    set({ dismissedIssueKeys: next });
  },
  focusFinding: (input) => {
    const ids = uniqueIds(input.elementIds);
    dropEveryDraft();
    set({
      selection: ids,
      focusedIssueId: input.issueId ?? null,
      ...(input.levelId ? { activeLevelId: input.levelId, showAllLevels: false } : {}),
    });
    if (ids.length > 0) {
      get().pulseElements(ids);
      get().requestAgentFocus({ ids });
    }
  },
  hydrate: ({ model: given, status: givenStatus, message: givenMessage, editor, live: givenLive }) => {
    let status = givenStatus;
    let message = givenMessage;
    let opened = resolveOpen(given, givenLive);
    if ("refusal" in opened) {
      // Not opened, and said so in words: the studio starts on an empty house and tells the person why.
      status = "corrupt";
      message = opened.refusal;
      const empty = resolveOpen(createEmptyHouse());
      opened = "refusal" in empty ? { model: createEmptyHouse(), live: null } : empty;
    }
    const model = opened.model;
    const live = opened.live;
    if (get().model?.id && get().model.id !== model.id) stashCurrentHouse(get);
    const history = live ? historyView(live) : replacePresent(get().history, model);
    const levelId = model.levels[0]?.id ?? "";
    const extras = editor ?? DEFAULT_EDITOR_PERSIST;
    const slice = withModel(history, status);
    set({
      ...slice,
      live,
      modelNotice: null,
      persistMessage: message,
      activeLevelId: levelId,
      hydrated: true,
      ...houseSwitchReset(get, model.id),
      priceOverrides: extras.priceOverrides ?? {},
      contingencyPct: extras.contingencyPct ?? DEFAULT_CONTINGENCY_PCT,
      viewMode: extras.viewMode ?? "plan",
      showAllLevels: extras.showAllLevels ?? true,
      hiddenSystemIds: extras.hiddenSystemIds ?? [],
      hiddenElementIds: extras.hiddenElementIds ?? [],
      issuesHeight: clampIssuesHeight(extras.issuesHeight),
      viewportDirty: false,
      fitGeneration: get().fitGeneration + 1,
    });
    rememberOpenedHouse(slice, levelId, get().viewport, live);
    if (slice.derivedPending) scheduleDerive(get, set);
    // (opening a house is a read: a house that came from the service is tracked already and nothing is sent; one offered as an old-format house is made there)
    // (only a house the caller gave a history for: one adopted here, like the empty house a first visit opens on, is made in the library by its first change)
    if (givenLive) houseSync.touch(model.id);
    else houseSync.untrack(model.id);
  },
  clearModelNotice: () => set({ modelNotice: null }),
  newHouse: () => {
    stashCurrentHouse(get);
    openFreshHouse(get, set, createEmptyHouse(), {
      inspectorOpen: false,
      activeSystemId: "architecture",
      lastPlanSystemId: "architecture",
    });
    armEveryTool("select");
  },
  loadModel: (model, live) => {
    if (get().model?.id && get().model.id !== model.id) stashCurrentHouse(get);
    // Revisit fast path: cached validation, history, and camera, no recompute. (A house that comes with its history from the service is opened on that: it is the newer.)
    if (!live && restoreCachedHouse(get, set, model)) return;
    openFreshHouse(get, set, model, {}, live ?? null);
  },
  retrySave: async () => {
    await houseSync.flushAll();
    return get().persistStatus === "ok";
  },
  getApi: (tools) => {
    const s = get();
    const t = tools.getState();
    return {
      model: s.model,
      issues: s.issues,
      dispatch: s.dispatch,
      selection: s.selection,
      select: s.select,
      activeLevelId: s.activeLevelId,
      activeSystemId: s.activeSystemId,
      activeToolId: t.activeToolId,
      snapMm: t.snapMm,
      draft: t.draft,
      setDraft: t.setDraft,
      hoverId: s.hoverId,
      setHover: s.setHover,
      snapPoint: (p: Point2) => snapPoint(p, t.snapMm),
      setTool: t.setTool,
      setSystem: s.setSystem,
      setLevel: s.setLevel,
      dispatchBatch: s.dispatchBatch,
      expandIssues: s.expandIssues,
    };
  },
}));

/**
 * The history of the open house, for a reader that draws from the model (stage 4 of docs/rebuild/step4-switch.md): the `Live` the store holds, or null where history mode is off or the house is not
 * on a history. `live.history.head` is the model's document, `live.history.entries` its edits (each with its `patch`); `revisionOf(live)` names the place it is at and `changesSince(live, revision)`
 * says what changed after a revision the reader saw. The shape the old readers get (`state.model`) is `live.model`, the same object. Read it with `useEditorStore((s) => s.live)` to follow it, or
 * `currentLive()` for a moment's look; for the live that stands behind a shape handed to a reader, `liveForModel(model)` in `live-session.ts`.
 */
export function currentLive(): Live | null {
  return useEditorStore.getState().live;
}

/**
 * The house on the history with these commands applied, and nothing committed: the store, the undo stack and the file are untouched. For a reader that shows what a drag or a tool is about to do
 * (the plan's preview). Null where there is no history, or where the commands change nothing.
 */
export function previewLive(commands: readonly Command[]): Live | null {
  const live = useEditorStore.getState().live;
  if (!live || commands.length === 0) return null;
  const made = applyLive(live, commands, reduce, "Preview");
  return made.live === live ? null : made.live;
}

/** A call each time the history of the open house changes (an edit, an undo, another house), with the new one; null where there is none. Returns the way to stop. */
export function subscribeLive(listener: (live: Live | null) => void): () => void {
  return useEditorStore.subscribe((state, previous) => {
    if (state.live !== previous.live) listener(state.live);
  });
}

/** The line the canvases draw, as a history (see `view-line.ts`): `currentLive()` unless a turn is drawing its preview. Null where history mode is off. */
export function currentShownLive(): Live | null {
  return shownLiveOf(useEditorStore.getState());
}

/** A call each time the shown line changes (an edit, a turn's step, another line shown, another house), with it; null where there is none. Returns the way to stop. */
export function subscribeShownLive(listener: (live: Live | null) => void): () => void {
  return useEditorStore.subscribe((state, previous) => {
    const next = shownLiveOf(state);
    if (next !== shownLiveOf(previous)) listener(next);
  });
}

export { canUndo, canRedo, undoLabel, redoLabel };
export { SNAP_FINE_MM, SNAP_COARSE_MM };

// What the person is shown of an AI turn follows both lines: the preview is the turn's work as it would stand on the main line now, so it is made again when the main line moves, and the lines
// the canvases are given follow the house on screen.
useEditorStore.subscribe((state, previous) => {
  const get = useEditorStore.getState;
  const set = useEditorStore.setState;
  const branches = Object.entries(state.turnBranches);
  if (branches.length === 0 && !state.turnLines) return;
  if (state.live !== previous.live && state.live) {
    const main = state.live;
    let next: Record<string, TurnBranch> | null = null;
    for (const [id, b] of branches) {
      if (b.houseId !== state.model.id) continue;
      const preview = previewOf(main, b.turn);
      if (preview !== b.preview) (next ??= { ...state.turnBranches })[id] = { ...b, preview };
    }
    if (next) set({ turnBranches: next });
  }
  if (state.model.id !== previous.model.id || state.live !== previous.live) refreshTurnLines(get, set);
});

bindEditorSessionStore(useEditorStore as never);

// Keep the houses whose previews we mirror or whose personal changes are waiting to be sent.
setHouseCachePin((houseId) =>
  Object.values(useEditorStore.getState().agentTurns).some(
    (turn) => turn.open && turn.modelId === houseId,
  ) || houseSync.holdsUnsent(houseId),
);


/**
 * This window as a replica of the house service: it sends what the person does to a house, and adds what other windows do. See `house-sync.ts`.
 */
export const houseSync: HouseSync = new HouseSync({
  link: getHouseLink,
  liveOf: (id) => mainLiveOf(useEditorStore.getState, id),
  adopt: (id, live, notice) => {
    const state = useEditorStore.getState();
    if (state.model.id === id) {
      commitLive(useEditorStore.getState, useEditorStore.setState, live, notice);
      if (live.model.id !== id) {
        rememberHouse(live.model.id);
        const experience = useExperienceStore.getState();
        if (experience.project?.houseId === id) {
          experience.setProject({ ...experience.project, name: live.model.name, houseId: live.model.id }, experience.persistence);
        }
      }
      return;
    }
    // (a house held in memory while another is open: its snapshot follows, and its findings are made again if it is opened)
    const snapshot = updateHiddenHouseSnapshot(id, { model: live.model, live, history: historyView(live) });
    if (snapshot && live.model.id !== id) {
      const meta = peekProjectMeta(id);
      evictHouseSnapshot(id);
      rememberHouseSnapshot(snapshot);
      if (meta) rememberProjectMeta(live.model.id, { ...meta, name: live.model.name });
    }
  },
  readOnly: (id, readOnly) => {
    const state = useEditorStore.getState();
    if (Boolean(state.readOnlyHouses[id]) === readOnly) return;
    const next = { ...state.readOnlyHouses };
    if (readOnly) next[id] = true;
    else delete next[id];
    useEditorStore.setState({ readOnlyHouses: next });
  },
  removed: (id) => {
    const state = useEditorStore.getState();
    if (state.model.id === id) useEditorStore.setState({ modelNotice: "This house was deleted from another window." });
  },
  status: (state) => {
    const s = useEditorStore.getState();
    if (state === "ok") {
      if (s.persistStatus !== "ok") useEditorStore.setState({ persistStatus: "ok", persistMessage: undefined });
      return;
    }
    useEditorStore.setState({ persistStatus: "save-error", persistMessage: state.message });
  },
});
