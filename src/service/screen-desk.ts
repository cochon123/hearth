/**
 * The service's way of asking a window for what only a screen can do (step 6, slice 2b-3c): a picture of the plan or the 3D view, moving the view, the walkthrough. Windows that can answer say so and say
 * which house is on their screen (`offer`); an action of a turn is asked of exactly one of them, and only that one's answer is taken. Which: a window that has the turn's house on its screen, the window that
 * began the turn first; else the window that began it (it holds the turn and can say plainly what it cannot do for a house that is not on screen); else none, and the action says so at once, in words,
 * and nothing waits.
 *
 * A window that goes away before it answers is replaced by the next one that can, if there is one. The wait is bounded; a late answer, or one from a window that was not asked, is not taken. No React, no
 * engine: this is in the worker's first load.
 */
import type { ToolResult } from "@/agent/tools/result";
import type { AnswerMessage, ServiceMessage } from "./protocol";

export const NO_SCREEN = "The house is not open on any screen right now, so I cannot look at it or move the view. I can still change the house.";
export const SCREEN_WENT_AWAY = "The screen I asked was closed before it answered. Nothing was changed.";
export const SCREEN_TOO_SLOW = "The screen did not answer in time. Nothing was changed.";
export const NO_OPENER_FOR_SEND = "I cannot send the house out now, because the window this request was made in is not open.";
export const SCREEN_CANCELLED = "That was given up before it was done. Nothing was changed.";

/** How long a screen is given to answer. Shorter than the loop's own wait for a tool, so the answer is ours and in words. */
export const DEFAULT_ASK_MS = 80_000;

export interface ScreenPeer {
  readonly id: number;
  send(message: ServiceMessage): void;
  /** Can this window answer? */
  offering: boolean;
  /** The house on its screen. */
  on: string | null;
  /** The id this window keeps for its life: the same after a reload. */
  window: string | null;
}

interface Pending {
  id: number;
  peer: ScreenPeer | null;
  tried: Set<ScreenPeer>;
  house: string;
  turn: string;
  tool: string;
  args: unknown;
  opener: ScreenPeer | null;
  openerOnly: boolean;
  resolve: (result: ToolResult) => void;
  timer: ReturnType<typeof setTimeout>;
  signal: AbortSignal | undefined;
  onAbort: (() => void) | undefined;
}

const plain = (text: string): ToolResult => ({ ok: false, text });

/** Is this a sentence for the AI, and not an error a program wrote (a stack, a missing property)? */
export function isPlain(message: unknown): message is string {
  if (typeof message !== "string") return false;
  const text = message.trim();
  if (!text || text.length > 300 || /[\n\r]/.test(text)) return false;
  return !/(\bundefined\b|\bnull\b|TypeError|ReferenceError|RangeError|Cannot read|is not a function|is not defined|\bat .*:\d+:\d+|\[object )/.test(text);
}

function isToolResult(value: unknown): value is ToolResult {
  return typeof value === "object" && value !== null && typeof (value as { ok?: unknown }).ok === "boolean" && typeof (value as { text?: unknown }).text === "string";
}

export class ScreenDesk {
  private readonly peers = new Set<ScreenPeer>();
  private readonly pending = new Map<number, Pending>();
  private nextPeer = 0;
  private nextAsk = 0;

  constructor(private readonly askMs: number = DEFAULT_ASK_MS) {}

  add(send: (message: ServiceMessage) => void): ScreenPeer {
    const peer: ScreenPeer = { id: ++this.nextPeer, send, offering: false, on: null, window: null };
    this.peers.add(peer);
    return peer;
  }

  /** Is this one of the windows the desk knows? */
  has(peer: ScreenPeer): boolean {
    return this.peers.has(peer);
  }

  /** The window went away: what it was asked goes to the next window that can answer, or ends in words. */
  remove(peer: ScreenPeer): void {
    this.peers.delete(peer);
    peer.offering = false;
    for (const p of [...this.pending.values()]) if (p.peer === peer) this.dispatch(p);
  }

  offer(peer: ScreenPeer, offering: boolean, on: string | null, window?: string): void {
    peer.offering = offering;
    peer.on = on;
    if (window) peer.window = window;
    // (a window that can no longer answer is as good as gone for what it was asked: it is told to stop, so that two windows never do one action)
    if (!offering) for (const p of [...this.pending.values()]) if (p.peer === peer) this.dispatch(p, true);
  }

  /** The window that has this id now (it may have reloaded since): its connection, if it is connected. */
  peerOfWindow(window: string): ScreenPeer | null {
    for (const peer of this.peers) if (peer.window === window) return peer;
    return null;
  }

  /** Is any window able to answer for this house? */
  canAsk(house: string, opener: ScreenPeer | null): boolean {
    return this.candidates({ house, opener, openerOnly: false }, new Set()).length > 0;
  }

  /**
   * `openerOnly`: for an action that must not happen on a screen the person is not looking at their request on (sending the house out downloads a file): asked of the window that began the turn or of none.
   */
  ask(input: { house: string; turn: string; tool: string; args: unknown; opener: ScreenPeer | null; openerOnly?: boolean; signal?: AbortSignal; timeoutMs?: number }): Promise<ToolResult> {
    return new Promise<ToolResult>((resolve) => {
      if (input.signal?.aborted) {
        resolve(plain(SCREEN_CANCELLED));
        return;
      }
      const id = ++this.nextAsk;
      const pending: Pending = {
        id,
        peer: null,
        tried: new Set(),
        house: input.house,
        turn: input.turn,
        tool: input.tool,
        args: input.args,
        opener: input.opener,
        openerOnly: input.openerOnly ?? false,
        resolve,
        timer: setTimeout(() => this.finish(pending, plain(SCREEN_TOO_SLOW), true), input.timeoutMs ?? this.askMs),
        signal: input.signal,
        onAbort: undefined,
      };
      if (input.signal) {
        pending.onAbort = () => this.finish(pending, plain(SCREEN_CANCELLED), true);
        input.signal.addEventListener("abort", pending.onAbort, { once: true });
      }
      this.pending.set(id, pending);
      this.dispatch(pending);
    });
  }

  /** A window's answer. Taken only from the window that was asked, and only once. */
  answer(peer: ScreenPeer, message: AnswerMessage): void {
    const pending = this.pending.get(message.id);
    if (!pending || pending.peer !== peer) return;
    // (a window's own words are the AI's to read, when they are plain words; a technical message is not)
    const generic = plain("That could not be done on the screen.");
    if (!message.ok) this.finish(pending, isPlain(message.message) ? plain(message.message) : generic, false);
    else this.finish(pending, isToolResult(message.value) ? message.value : generic, false);
  }

  get waiting(): number {
    return this.pending.size;
  }

  private candidates(pending: { house: string; opener: ScreenPeer | null; openerOnly: boolean }, tried: ReadonlySet<ScreenPeer>): ScreenPeer[] {
    const { house, opener } = pending;
    const here = opener && opener.offering && this.peers.has(opener) && !tried.has(opener) ? opener : null;
    if (pending.openerOnly) return here ? [here] : [];
    const onScreen = [...this.peers].filter((p) => p.offering && p.on === house && !tried.has(p));
    onScreen.sort((a, b) => Number(b === opener) - Number(a === opener));
    const out = [...onScreen];
    if (here && !out.includes(here)) out.push(here);
    return out;
  }

  private dispatch(pending: Pending, cancelPrevious = false): void {
    if (pending.peer) {
      // the window that was asked is being replaced: if it is still there it is told to stop, so that two windows never do one action
      if (cancelPrevious) {
        try {
          pending.peer.send({ kind: "cancel", id: pending.id });
        } catch {
          /* gone */
        }
      }
      pending.tried.add(pending.peer);
    }
    pending.peer = null;
    for (const peer of this.candidates(pending, pending.tried)) {
      pending.tried.add(peer);
      try {
        peer.send({ kind: "ask", id: pending.id, turn: pending.turn, house: pending.house, tool: pending.tool, args: pending.args });
        pending.peer = peer;
        return;
      } catch {
        /* this window cannot be reached: the next one is asked */
      }
    }
    this.finish(pending, plain(pending.tried.size > 0 ? SCREEN_WENT_AWAY : pending.openerOnly ? NO_OPENER_FOR_SEND : NO_SCREEN), false);
  }

  private finish(pending: Pending, result: ToolResult, cancelled: boolean): void {
    if (!this.pending.delete(pending.id)) return;
    clearTimeout(pending.timer);
    if (pending.onAbort) pending.signal?.removeEventListener("abort", pending.onAbort);
    // (the window that was asked is told it need not go on)
    if (cancelled && pending.peer) {
      try {
        pending.peer.send({ kind: "cancel", id: pending.id });
      } catch {
        /* gone */
      }
    }
    pending.resolve(result);
  }
}
