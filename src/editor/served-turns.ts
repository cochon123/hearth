"use client";

/**
 * The AI's turns that the house service runs, as this window sees them (step 6, slice 2b-3b). The service holds the turn's branch, runs the AI's actions on it, merges it, and keeps its steps so that a
 * restart can build it again. This window mirrors those steps for the preview. It opens requests, sends any outstanding edits before asking to merge ready work, and can discard the work.
 *
 * Which window ends a turn: the one that began it (it *claims* the turn: a mark in this tab's session, so a reload keeps it). The others only show it.
 */
import type { ToolResult } from "@/agent/tools/result";
import type { AskMessage, HouseEvent, TurnInfo } from "@/service/protocol";
import { scheduleAgentDraw } from "./agent-draw";
import { getHouseLink } from "./house-link";
import { houseSync, useEditorStore } from "./store";
import { windowId } from "./window-id";

const CLAIM = "hearth.served-turn.";
const claimed = new Set<string>();

/** Turns that ended here (merged or thrown away): a list of the service's that was fetched before they ended must not bring them back. */
const finished: string[] = [];
const FINISHED_KEPT = 200;
function markFinished(turnId: string): void {
  if (finished.includes(turnId)) return;
  finished.push(turnId);
  if (finished.length > FINISHED_KEPT) finished.shift();
}

/** What the service tells a window is handled one at a time, in the order it came: a list asked for before a merge cannot be acted on after the merge's event as if it were newer. */
let chain: Promise<unknown> = Promise.resolve();
function inOrder<T>(job: () => Promise<T>): Promise<T> {
  const next = chain.then(job, job);
  chain = next.catch(() => undefined);
  return next;
}

/** Tests: forget what was learned of the service and which turns this window began. */
export function resetServedTurnsForTests(): void {
  claimed.clear();
  finished.length = 0;
  taking.clear();
  repeatedReady.clear();
  chain = Promise.resolve();
}

function canServe(): Promise<boolean> {
  return getHouseLink().host().then((hello) => hello.capabilities.turns, () => false);
}

/** Keep the first request behind the handoff and any edits the open tab has yet to send. */
export async function prepareHouseForTurn(id: string, offlinePractice = false): Promise<string> {
  const link = getHouseLink();
  const say = (houseMoveMessage: string | null) => useEditorStore.setState({ houseMoveMessage });
  say(null);
  try {
    // A design request can be the first action on a fresh empty house.
    if (!houseSync.isTracked(id)) houseSync.touch(id);
    await houseSync.flushAll();
    if (!houseSync.isTracked(id)) throw new Error("Hearth could not save this house yet. Try again in a moment.");
    const ready = await link.prepareTurn?.(id, say, offlinePractice) ?? { id };
    if (ready.moved && !(await houseSync.followMove(id, ready.id))) {
      throw new Error("The move couldn’t finish yet. Ask again in a moment.");
    }
    if (houseSync.holdsUnsent(ready.id)) throw new Error("Your latest changes are still waiting to be saved. Ask again in a moment.");
    say(null);
    return ready.id;
  } catch (error) {
    say(error instanceof Error ? error.message : "This house isn’t ready for a request yet.");
    throw error;
  }
}

export function claimServedTurn(turnId: string): void {
  claimed.add(turnId);
  try {
    globalThis.sessionStorage.setItem(CLAIM + turnId, "1");
  } catch {
    /* the claim holds for this page; a reload then shows the turn without ending it */
  }
}

function unclaim(turnId: string): void {
  claimed.delete(turnId);
  try {
    globalThis.sessionStorage.removeItem(CLAIM + turnId);
  } catch {
    /* nothing kept */
  }
}

export function isClaimed(turnId: string): boolean {
  if (claimed.has(turnId)) return true;
  try {
    return typeof sessionStorage !== "undefined" && globalThis.sessionStorage.getItem(CLAIM + turnId) !== null;
  } catch {
    return false;
  }
}

/** Is this turn run by the service (this window holds a copy of its branch)? */
export const isServedTurn = (turnId: string): boolean => Boolean(useEditorStore.getState().turnBranches[turnId]?.served);

const infoOf = (info: TurnInfo) => ({ turn: info.turn, id: info.id, label: info.label, baseSeq: info.baseSeq, baseRevision: info.baseRevision, log: info.log, stop: info.stop, carried: info.carried });

/**
 * Begin a turn on its own house before the provider is asked to start.
 */
class HouseBusy extends Error {}

export async function openServedTurn(turnId: string, houseId: string, label: string, wholeHouse?: boolean, offlinePractice = false): Promise<boolean> {
  if (!offlinePractice && !(await canServe())) return false;
  try {
    // what this window has changed in the house must be in the service before a branch is taken from it
    await houseSync.flushAll();
    const reply = await getHouseLink().request("turnOpen", { turn: turnId, id: houseId, label, wholeHouse, ...(offlinePractice ? { offlinePractice: true } : {}), window: windowId() });
    if (!reply.ok) {
      if (reply.reason === "house-busy") throw new HouseBusy(reply.message);
      return false;
    }
    claimServedTurn(turnId);
    const adopted = useEditorStore.getState().adoptServedTurn({ turn: turnId, id: houseId, label, baseSeq: reply.baseSeq, baseRevision: reply.baseRevision, log: [], stop: null });
    if (!adopted) {
      await getHouseLink().request("turnDiscard", { turn: turnId }).catch(() => undefined);
      unclaim(turnId);
    }
    return adopted;
  } catch (error) {
    if (error instanceof HouseBusy) throw error;
    return false;
  }
}

type ServedEnd = "none" | "merged" | "stopped" | "discarded";

/**
 * Ask the service to merge a turn onto its house, after sending it everything the person has changed here that it has not seen (a merge on a house that lacks the person's latest edits would stop on
 * a clash that is not one, or merge over what the person is about to send). Where those edits cannot be sent (the service is not reachable) nothing is asked: the turn stays ready, and is merged when
 * this window can send them. `none`: not merged, and nothing was decided about it.
 */
async function mergeServed(turnId: string, house: string): Promise<ServedEnd> {
  const link = getHouseLink();
  try {
    await houseSync.flushAll().catch(() => undefined);
    if (houseSync.holdsUnsent(house)) return "none";
    const reply = await link.request("turnMerge", { turn: turnId });
    if (reply.ok) {
      // (what the merge added reached this window as entries, before this answer; where it did not, the two are compared)
      const main = useEditorStore.getState().live;
      const tipHere = main && main.model.id === house ? main.history.entries.at(-1)?.digest ?? main.history.base : null;
      if (tipHere !== null && tipHere !== reply.tip) await houseSync.resync(house).catch(() => false);
      useEditorStore.getState().finishServedTurn(turnId, "merged", { seqs: reply.seqs });
      markFinished(turnId);
      unclaim(turnId);
      return "merged";
    }
    if (reply.reason === "already-merged") {
      // another window did it first: the work is on the house, and this window records it as merged (never as thrown away)
      await houseSync.resync(house).catch(() => false);
      useEditorStore.getState().finishServedTurn(turnId, "merged", { seqs: reply.seqs });
      markFinished(turnId);
      unclaim(turnId);
      return "merged";
    }
    if (reply.reason === "checking") return "none";
    if (reply.reason === "stopped") {
      useEditorStore.getState().finishServedTurn(turnId, "stopped", { stop: reply.stop });
      return "stopped";
    }
    // the service has no such turn (it was thrown away, or ended in a life of the service this window does not know): nothing is left of it here either
    useEditorStore.getState().finishServedTurn(turnId, "discarded");
    markFinished(turnId);
    unclaim(turnId);
    return "discarded";
  } catch {
    return "none";
  }
}

const taking = new Set<string>();
const repeatedReady = new Set<string>();

/** Only a window lands ready work, after sending the person's latest edits. */
async function takeReadyTurn(info: { turn: string; id: string }): Promise<void> {
  if (finished.includes(info.turn)) return;
  if (taking.has(info.turn)) {
    repeatedReady.add(info.turn);
    return;
  }
  taking.add(info.turn);
  try {
    if (!useEditorStore.getState().turnBranches[info.turn]?.served) await adoptNow(info.id);
    if (!useEditorStore.getState().turnBranches[info.turn]?.served) return;
    do {
      repeatedReady.delete(info.turn);
    } while ((await mergeServed(info.turn, info.id)) === "none" && repeatedReady.has(info.turn));
  } finally {
    taking.delete(info.turn);
    repeatedReady.delete(info.turn);
  }
}

/** Throw a turn's branch away in the service (the window has done so, or is doing so, on its side). */
export function discardServedTurn(turnId: string): void {
  markFinished(turnId);
  unclaim(turnId);
  void getHouseLink().request("turnDiscard", { turn: turnId }).catch(() => undefined);
}

/** Send the person's changes before asking the house service to take back a design pass. */
export async function revertServedTurn(turnId: string): Promise<void> {
  const store = useEditorStore.getState();
  const rec = store.agentTurns[turnId];
  if (!rec) return;
  const back = !rec.reverted;
  const link = getHouseLink();
  try {
    if (store.turnBranches[turnId]) {
      await link.request("turnDiscard", { turn: turnId });
      useEditorStore.getState().finishServedTurn(turnId, "discarded");
    } else if (rec.merged?.seqs.length) {
      await houseSync.flushAll();
      if (houseSync.holdsUnsent(rec.modelId)) throw new Error();
      const reply = await link.request("turnRevert", { id: rec.modelId, turn: turnId, back });
      if (!reply.ok) {
        useEditorStore.setState({ modelNotice: reply.message });
        return;
      }
      const main = useEditorStore.getState().live;
      if (main?.model.id === rec.modelId && (main.history.entries.at(-1)?.digest ?? main.history.base) !== reply.tip) {
        await houseSync.resync(rec.modelId);
      }
    }
    useEditorStore.getState().showTurnRevert(turnId, back);
  } catch {
    useEditorStore.setState({ modelNotice: "Could not change this design pass yet. Try again in a moment." });
  }
}

/**
 * Build this window's copy of every turn the service holds on a house (a window that was reloaded or opened while the AI works, or a branch the last run kept unmerged). The turns are shown, and ended by
 * their own window; a finished turn that nobody attends is merged by this one.
 */
export function adoptServedTurns(houseId: string): Promise<void> {
  return inOrder(() => adoptNow(houseId));
}

async function adoptNow(houseId: string): Promise<void> {
  if (!(await canServe())) return;
  let held: TurnInfo[];
  try {
    held = await getHouseLink().request("turnList", { id: houseId });
  } catch {
    return;
  }
  for (const info of held) {
    if (finished.includes(info.turn)) continue;
    const store = useEditorStore.getState();
    const replica = store.turnBranches[info.turn];
    if (!(replica?.served && replica.turn.baseRevision === info.baseRevision && replica.turn.log.length >= info.log.length)) {
      // (the house this window holds may not be here yet: it is waited for a moment)
      for (let i = 0; i < 30 && !useEditorStore.getState().adoptServedTurn(infoOf(info)); i++) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!isClaimed(info.turn) && info.carried?.some(isClaimed)) claimServedTurn(info.turn);
    // a finished turn whose window is gone is merged by the first window that holds its house; one this window began and could not merge yet (it could not send its edits) is merged when it can
    if (info.ready && (!info.attended || isClaimed(info.turn) || info.carried?.some(isClaimed))) void takeReadyTurn(info);
  }
}

function heard(event: Extract<HouseEvent, { type: `turn.${string}` }>): Promise<void> {
  return inOrder(() => handle(event));
}

async function handle(event: Extract<HouseEvent, { type: `turn.${string}` }>): Promise<void> {
  const store = useEditorStore.getState();
  switch (event.type) {
    case "turn.opened": {
      if (finished.includes(event.turn) || store.turnBranches[event.turn]?.served) return;
      store.adoptServedTurn({ turn: event.turn, id: event.id, label: event.label, baseSeq: event.baseSeq, baseRevision: event.baseRevision, log: [], stop: null });
      return;
    }
    case "turn.step": {
      const made = store.applyServedStep(event.turn, event.step, event.steps);
      if (made.result === "ok") scheduleAgentDraw(made.addedIds, made.changedIds);
      // a step that was missed (this window was not yet watching, or the copy is not there): the turn is built again from what the service holds
      else if (made.result === "gap" || made.result === "unknown") await adoptNow(event.id);
      return;
    }
    case "turn.ready":
      // the AI is done. The window that began the turn ends it itself; where it is gone, this one does
      if (!event.attended || isClaimed(event.turn)) void takeReadyTurn(event);
      return;
    case "turn.rewound":
      store.rewindServedTurn(event.turn, event.steps);
      return;
    case "turn.handed": {
      if (!store.turnBranches[event.from]) return;
      if (isClaimed(event.from)) {
        claimServedTurn(event.to);
        unclaim(event.from);
      }
      markFinished(event.from);
      store.handOverAgentBranch(event.from, event.to);
      if (event.rebased) {
        const state = useEditorStore.getState();
        state.adoptServedTurn({ turn: event.to, id: event.id, label: "Check the design", stop: null, ...event.rebased });
      }
      return;
    }
    case "turn.ended": {
      if (event.how === "reverted") {
        store.showTurnRevert(event.turn, event.back === true);
        return;
      }
      // (the window that began the turn ends it itself, with its answer: this is for every other window, and for it when the end came from the service)
      if (isClaimed(event.turn) && event.how === "merged") return;
      store.finishServedTurn(event.turn, event.how, { ...(event.seqs ? { seqs: event.seqs } : {}), ...(event.stop ? { stop: event.stop } : {}) });
      if (event.how !== "stopped") {
        markFinished(event.turn);
        unclaim(event.turn);
      }
      return;
    }
  }
}

// ---- The screen: what the service asks of this window ------------------------------------------------------------------------------

/** Does one action of a turn on this window's screen (a picture, moving the view, the walkthrough): the studio's own executor, set by the part of the studio that holds it. */
type ScreenRunner = (turnId: string, tool: string, args: unknown, signal: AbortSignal) => Promise<ToolResult>;
let screenRunner: ScreenRunner | null = null;

/** This window can now be asked for the screen (or, with null, no longer). */
export function setScreenRunner(run: ScreenRunner | null): void {
  screenRunner = run;
  refreshScreenOffer();
}

/** Tell the service whether this window can be asked for the screen, and which house is on it. */
export function refreshScreenOffer(): void {
  const link = getHouseLink();
  link.answerAsks(answerAsk);
  link.offerScreen(screenRunner ? useEditorStore.getState().model.id : false);
}

async function answerAsk(ask: AskMessage, signal: AbortSignal): Promise<ToolResult> {
  const run = screenRunner;
  if (!run) return { ok: false, text: "I could not look at the house from this screen." };
  // The provider can announce a turn before this window receives the branch from the house service.
  if (!useEditorStore.getState().turnBranches[ask.turn]?.served) await adoptServedTurns(ask.house);
  if (!useEditorStore.getState().turnBranches[ask.turn]?.served) return { ok: false, text: "I could not look at the house from this screen, because it does not have this design pass yet." };
  // (given up while the copy was being built: nothing is done)
  if (signal.aborted) return { ok: false, text: "That was given up before it was done. Nothing was changed." };
  return run(ask.turn, ask.tool, ask.args, signal);
}

let wired = false;

/** Listen to the service's turns (once). The window's store is what they change. */
export function listenToServedTurns(): void {
  if (wired) return;
  wired = true;
  houseSync.onTurnEvent((event) => void heard(event).catch(() => undefined));
  // a house opened here (a reload, a window opened while the AI works, an app opened again): the turns the service holds on it are shown
  houseSync.onWatched((id) => void adoptServedTurns(id));
  // the house on this screen changed: the service is told, so that it asks the window that has a house on screen
  useEditorStore.subscribe((state, before) => {
    if (screenRunner && state.model.id !== before.model.id) refreshScreenOffer();
  });
}

listenToServedTurns();
