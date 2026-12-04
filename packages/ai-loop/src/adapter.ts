// The shape of a provider adapter follows T3 Code's `ProviderAdapterV2` (MIT, licenses/T3-Code.txt): `packages/provider-core/src/server/ProviderAdapter.ts`
// at T3 commit 90aa7669a898cb4548663d4dedc63f215083e2bb: an adapter says what it can do (`getCapabilities`) and acts on app ids,
// reporting through one event stream; the loop never reads a provider's own ids. T3's version carries T3's thread graph
// (runs, attempts, execution nodes, checkpoints) in every argument; Hearth's carries the wire command and nothing else.
// See docs/rebuild/t3-copied-files.md.
import type { AgentCommand, AgentEvent, ToolResult } from "./contract";
import type { CallId, ThreadId, TurnId } from "./ids";
import type { ProviderCapabilities } from "./capabilities";

export interface ActiveTurn {
  threadId: ThreadId;
  turnId: TurnId;
  houseId?: string;
}

/**
 * What the loop lends an adapter while it works: the one place events go out, and the turn bookkeeping that is the same
 * whatever the provider (which turn is running on a thread and on a house, which turns are still starting, which have been
 * stopped). An adapter keeps its own provider-specific state; it keeps none of this.
 */
export interface TurnControl {
  /** Send an event to the windows, in order, and write it to the journal. */
  emit(event: AgentEvent): void;
  activeTurn(threadId: ThreadId): ActiveTurn | undefined;
  activeTurns(): ActiveTurn[];
  /** Name the turn running on a thread (a provider that learns of the turn after the loop admitted it). */
  setActiveTurn(threadId: ThreadId, turn: ActiveTurn): void;
  /** A turn whose provider is still opening a conversation or a turn. A stop can arrive in this window. */
  isStarting(turnId: TurnId): boolean;
  markStarting(turnId: TurnId): void;
  clearStarting(turnId: TurnId): void;
  /** A turn the person stopped. */
  isCancelled(turnId: TurnId): boolean;
  /** A stop that arrived before its turn did (the late `turn.start` is dropped by the loop). */
  isPreCancelled(turnId: TurnId): boolean;
  markCancelled(turnId: TurnId): void;
  clearCancelled(turnId: TurnId): void;
  /** A `turn.started` has been sent for this turn. */
  hasStarted(turnId: TurnId): boolean;
  /** Ask the window to run a house tool and wait for its answer (bounded). The provider's own request for a tool becomes this. */
  requestTool(event: Extract<AgentEvent, { type: "tool.call" }>): Promise<ToolResult>;
}

export interface ProviderAdapter {
  /** `codex`, `claude`, …; `partners` for the adapter that fronts the five not yet ported onto this contract. */
  readonly id: string;
  /** What this adapter can do now. May change with the machine (a version, a sign-in), so ask each time. */
  capabilities(): ProviderCapabilities;
  /**
   * Take a command that is this adapter's to take and act on it, or return false (the next adapter is asked). Commands are the
   * wire commands; the adapter answers with events through `control.emit`, never by returning them.
   */
  handle(command: AgentCommand, control: TurnControl): Promise<boolean>;
  /** Stop everything this adapter has running. Synchronous: it is also the last-resort teardown. */
  stop(): void;
}

export type { CallId };
