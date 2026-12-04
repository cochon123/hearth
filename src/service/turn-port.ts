import type { HouseTurnControl, AgentCommand } from "@hearth/ai-loop";
/**
 * What the house service asks of whatever runs the AI's turns, and what that is lent in return. Types only: the runner itself (`turns.ts`) carries the engine's whole tool catalogue, so a host that does
 * not run turns does not import it. A host that runs turns gives the service a factory (`ServiceOptions.turns`).
 */
import type { Live } from "@hearth/model/live";
import type { TurnStepLog } from "@hearth/model/turn";
import type { HouseEvent, TurnCheckReply, TurnInfo, TurnMergeReply, TurnOpenReply, TurnRequests } from "./protocol";
import type { ToolResult } from "@/agent/tools/result";

/** A turn as it is kept while it runs, so that its branch can be rebuilt after the app was closed: where it began and the steps it made (commands and the ids they made), never a copy of the house. */
export interface StoredTurn {
  turn: string;
  house: string;
  label: string;
  base: { seq: number; revision: string };
  log: TurnStepLog[];
  /** The AI finished: the branch waits to be merged. */
  ready?: boolean;
  request?: {
    root: string;
    turns: string[];
    checkedTip?: string;
    count: number;
    wholeHouse?: boolean;
  };
}

/** Where open turns are kept: files on the desktop and the daemon, IndexedDB in a browser's worker. */
export interface TurnStore {
  write(turn: StoredTurn): Promise<void>;
  remove(turn: string): Promise<void>;
  list(): Promise<StoredTurn[]>;
}

/** What the runner needs of the house service. */
export interface TurnHost {
  /** The house's main line, read from storage if it is not held. Null where there is no such house. */
  load(id: string): Promise<Live | null>;
  /** The house's main line as it is held now. Null where it is not held: a house with a turn open always is. */
  main(id: string): Live | null;
  /** Put the house on `next`, a main line that goes on from the one held (the entries the merge added, or the undo of them): kept, and told to every window. */
  land(id: string, next: Live): { tip: string; seq: number } | Promise<{ tip: string; seq: number }>;
  /** Tell the windows that watch this house. */
  tell(id: string, event: HouseEvent): void;
  /** Is the window that began this turn connected? */
  attended(turn: string): boolean;
  /** Ask a window for an action of a turn that needs a screen. Always answers, in words where no window can (`screen-desk.ts`), and within a bounded time. `signal` is the caller giving up on it. */
  ask(input: { house: string; turn: string; tool: string; args: unknown }, signal?: AbortSignal): Promise<ToolResult>;
  /** Where open turns are kept; null where they are not (they end with the process). */
  store: TurnStore | null;
}

export interface TurnCheckOptions {
  wholeHouse?: boolean;
  count?: number;
  previousBlocking?: number;
}

export type TurnRebaseReply = { ok: true; notApplied: string[]; ids: string[] } | { ok: false; reason: "unknown-turn" };

export interface TurnPort {
  /** Rebuild the turns an earlier run of the service left open (their branches, unmerged). Once; the answer is the same promise after. */
  restore(): Promise<void>;
  /** The turns open now, of one house or of all. */
  list(house?: string): TurnInfo[];
  /** The turn's branch is the one of another turn from now on (the AI goes on in a follow-up turn of the same request). */
  handOver(from: string, to: string): boolean;
  has(turn: string): boolean;
  houseOf(turn: string): string | undefined;
  holds(house: string): boolean;
  begin(turn: string, house: string, label?: string, wholeHouse?: boolean): Promise<TurnOpenReply>;
  /** The host accepted a turn on this house: what an earlier stopped request left unmerged is set aside. The answer is what the chat says about it, or null. */
  started(turn: string, house: string | undefined): string | null;
  /** `signal`: the caller gave up on this action (it was told the action was not done): nothing of it may stay on the branch. */
  run(turn: string, tool: string, args: unknown, house?: string, signal?: AbortSignal, callId?: string): Promise<ToolResult>;
  merge(turn: string): Promise<TurnMergeReply>;
  check(turn: string, options?: TurnCheckOptions): Promise<TurnCheckReply>;
  discard(turn: string): boolean;
  rebase(turn: string): TurnRebaseReply;
  revert(turn: string, back: boolean, id?: string): Promise<TurnRequests["turnRevert"]["res"]>;
  ended(turn: string, completed: boolean, keepInterrupted?: boolean): void;
  bind?(command: Extract<AgentCommand, { type: "turn.start" }>, control: HouseTurnControl): void;
  houseGone(house: string): void;
}

export type TurnPortFactory = (host: TurnHost) => TurnPort;

/**
 * A turn port that loads the runner (the engine's whole tool catalogue) only when a turn is first opened, or when turns were left open by an earlier run: a worker that never runs a turn never loads it,
 * and its first load stays small. Until the runner is there nothing is open, so the answers of a port with no turns are right.
 */
export class LazyTurnPort implements TurnPort {
  private port: TurnPort | null = null;
  private loading: Promise<TurnPort> | null = null;

  constructor(private readonly host: TurnHost, private readonly load: () => Promise<TurnPortFactory>) {}

  private ready(): Promise<TurnPort> {
    this.loading ??= this.load().then((make) => (this.port = make(this.host)));
    return this.loading;
  }

  async restore(): Promise<void> {
    // (a store with nothing in it has nothing to rebuild: the runner is not loaded for that)
    if (!this.port && this.host.store && (await this.host.store.list()).length === 0) return;
    await (await this.ready()).restore();
  }
  list(house?: string): TurnInfo[] {
    return this.port?.list(house) ?? [];
  }
  handOver(from: string, to: string): boolean {
    return this.port?.handOver(from, to) ?? false;
  }
  has(turn: string): boolean {
    return this.port?.has(turn) ?? false;
  }
  houseOf(turn: string): string | undefined {
    return this.port?.houseOf(turn);
  }
  holds(house: string): boolean {
    return this.port?.holds(house) ?? false;
  }
  async begin(turn: string, house: string, label?: string, wholeHouse?: boolean): Promise<TurnOpenReply> {
    return (await this.ready()).begin(turn, house, label, wholeHouse);
  }
  started(turn: string, house: string | undefined): string | null {
    return this.port?.started(turn, house) ?? null;
  }
  async run(turn: string, tool: string, args: unknown, house?: string, signal?: AbortSignal, callId?: string): Promise<ToolResult> {
    if (!this.port) return { ok: false, text: "This design pass is no longer available. Ask again to continue." };
    return this.port.run(turn, tool, args, house, signal, callId);
  }
  async check(turn: string, options?: TurnCheckOptions): Promise<TurnCheckReply> {
    return this.port ? this.port.check(turn, options) : { ok: false, reason: "unknown-turn" };
  }
  async merge(turn: string): Promise<TurnMergeReply> {
    return this.port?.merge(turn) ?? { ok: false, reason: "unknown-turn" };
  }
  discard(turn: string): boolean {
    return this.port?.discard(turn) ?? false;
  }
  rebase(turn: string): TurnRebaseReply {
    return this.port?.rebase(turn) ?? { ok: false, reason: "unknown-turn" };
  }
  async revert(turn: string, back: boolean, id?: string): Promise<TurnRequests["turnRevert"]["res"]> {
    const runner = id ? await this.ready() : this.port;
    return runner?.revert(turn, back, id) ?? { ok: false, reason: "unknown-turn", message: "That design pass is not there to take back." };
  }
  ended(turn: string, completed: boolean, keepInterrupted?: boolean): void {
    this.port?.ended(turn, completed, keepInterrupted);
  }
  bind(command: Extract<AgentCommand, { type: "turn.start" }>, control: HouseTurnControl): void {
    this.port?.bind?.(command, control);
  }
  houseGone(house: string): void {
    this.port?.houseGone(house);
    // (turns kept for a house that is deleted are not wanted by anyone, loaded or not)
    if (!this.port) void this.host.store?.list().then((all) => Promise.all(all.filter((t) => t.house === house).map((t) => this.host.store!.remove(t.turn)))).catch(() => undefined);
  }
}
