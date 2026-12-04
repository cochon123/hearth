/**
 * What the studio and the AI host say to each other, whichever provider is behind the host.
 *
 * Moved here from `src/agent/contracts.ts`; the shape is unchanged except where a message named one provider:
 *  - `codexThreadId` / `codexTurnId` are `providerThread` / `providerTurn`, a `ProviderRef` each (a provider's own handle, kept apart from the app's ids);
 *  - `host.ready.codex` is `host.ready.account` (the sign-in state of the provider in front);
 *  - an item `other` says `providerType`, not `codexType`.
 */
import type { CanvasEffect, StepChanges, ToolIssueGroup, ToolResult } from "@hearth/engine/src/agent/tools/result";
import type { CallId, ItemId, ProviderRef, ThreadId, TurnId } from "./ids";
import type { ProviderId, ProviderInfo } from "./provider";

export type { CanvasEffect, StepChanges, ToolIssueGroup, ToolResult };
export type { CallId, ItemId, ProviderRef, ThreadId, TurnId };

export interface ActiveAgentTurn { threadId: ThreadId; turnId: TurnId; houseId?: string }

export interface ModelInfo {
  provider?: ProviderId;
  isLegacy?: boolean;
  badge?: "new";
  unavailable?: boolean;
  id: string; displayName: string; description: string;
  efforts: string[]; defaultEffort: string; supportsImages: boolean; isDefault: boolean; hidden: boolean;
}
export interface AgentSettings { model: string; effort: string; practice?: boolean }

export type UserInputPart =
  | { type: "text"; text: string }
  /** `inline` marks a picture the person placed inside their words; the rest sit above the message. */
  | { type: "image"; dataUrl: string; name: string; mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; bytes: number; inline?: boolean }
  | { type: "file"; name: string; path: string; bytes: number }
  | { type: "mention"; kind: "element" | "room" | "level" | "selection"; ids: string[]; label: string };

export interface VisualReviewProblem { imageIndex: number; problem: string }

export type AgentItem =
  | { type: "userMessage"; id: ItemId; parts: UserInputPart[] }
  | { type: "agentMessage"; id: ItemId; text: string; phase?: "commentary" | "final_answer" | string }
  | { type: "reasoning"; id: ItemId; summary: string[]; content: string[] }
  | { type: "plan"; id: ItemId; text: string }
  | { type: "toolCall"; id: ItemId; callId: CallId; tool: string; args: unknown;
      status: "running" | "done" | "failed"; result?: ToolResult; startedAtMs: number; completedAtMs?: number }
  | { type: "question"; id: ItemId; questions: { id: string; header: string; question: string; options?: { label: string; description?: string }[] }[]; isBlocking: boolean }
  | { type: "other"; id: ItemId; providerType: string };

export type TurnStatus = "inProgress" | "completed" | "interrupted" | "failed";

/** The sign-in state of the provider in front, as the window shows it. */
export interface AccountStatus {
  installed: boolean;
  authenticated: boolean;
  authMethod: "chatgpt" | "api-key" | "none";
  plan?: string;
  message?: string;
  partner?: string;
  partnerLabel?: string;
}

/** One place in a conversation's journal: a number from 1, no gaps, and when it was recorded. */
export interface JournalLine { seq: number; atMs: number; event: AgentEvent }

/** host → client */
export type AgentEvent = JournaledEvent & {
  /** Where this event is in its conversation's journal, and which beginning of that journal the number belongs to (`journalEpoch`). The host puts both on every event it journals, so a window can say what it has seen and read what it has not. Absent on live-only events (token deltas). */
  journalSeq?: number;
  journalEpoch?: string;
};

type JournaledEvent =
  | { type: "host.ready"; account: AccountStatus; models: ModelInfo[]; providers?: ProviderInfo[]; defaultProvider?: ProviderId; activeTurn?: ActiveAgentTurn | null; activeTurns?: ActiveAgentTurn[]; version: string }
  | { type: "host.auth.changed"; authenticated: boolean; authMethod: "chatgpt" | "api-key" | "none" }
  | { type: "host.login.pending"; method: "chatgpt" | "chatgptDeviceCode"; authUrl?: string; verificationUrl?: string; userCode?: string }
  | { type: "thread.started"; threadId: ThreadId; providerThread: ProviderRef; model: string; effort: string }
  | { type: "thread.title"; threadId: ThreadId; title: string }
  | { type: "turn.started"; threadId: ThreadId; turnId: TurnId; providerTurn?: ProviderRef; atMs: number; houseId?: string }
  | { type: "turn.completed"; threadId: ThreadId; turnId: TurnId; status: TurnStatus; durationMs: number; error?: { message: string; code?: string } }
  | { type: "turn.discarded"; threadId: ThreadId; turnId: TurnId; atMs: number }
  | { type: "turn.plan"; threadId: ThreadId; turnId: TurnId; steps: { step: string; status: "pending" | "inProgress" | "completed" }[] }
  | { type: "item.started"; threadId: ThreadId; turnId: TurnId; item: AgentItem; atMs: number }
  | { type: "item.delta"; threadId: ThreadId; turnId: TurnId; itemId: ItemId; stream: "text" | "reasoning" | "reasoningSummary" | "plan"; delta: string }
  | { type: "item.completed"; threadId: ThreadId; turnId: TurnId; item: AgentItem; atMs: number }
  | { type: "tool.call"; threadId: ThreadId; turnId: TurnId; callId: CallId; itemId: ItemId; tool: string; args: unknown; houseId?: string } // execute now, answer with tool.result
  | { type: "question.asked"; threadId: ThreadId; turnId: TurnId; requestId: string; item: Extract<AgentItem, { type: "question" }> }
  | { type: "usage"; threadId: ThreadId; turnId: TurnId; input: number; output: number; total: number; contextWindow?: number }
  | { type: "visual.review.completed"; requestId: string; problems: VisualReviewProblem[]; error?: string }
  /** The answer to one window's `journal.read`: sent to that window only, never broadcast, and never itself journaled. */
  | { type: "journal.entries"; requestId: string; threadId: ThreadId; entries: JournalLine[]; epoch: string | null; lastSeq: number; more: boolean; reset: boolean }
  /** `steerMissed` with a `steerId`: that steering message never reached the AI; the sender sends it again after the pass. */
  | { type: "error"; threadId?: ThreadId; turnId?: TurnId; message: string; code?: string; willRetry: boolean; steerId?: string };

/** client → host */
export type AgentCommand =
  | { type: "thread.start"; threadId: ThreadId; settings: AgentSettings; developerInstructions: string }
  | { type: "thread.resume"; threadId: ThreadId; providerThread: ProviderRef; settings: AgentSettings; developerInstructions: string }
  | { type: "turn.start"; threadId: ThreadId; turnId: TurnId; input: UserInputPart[]; houseContext: string; houseId?: string; settings: AgentSettings; rollbackTurnIds?: TurnId[]; contextImages?: Extract<UserInputPart, { type: "image" }>[] }
  | { type: "thread.rollback"; threadId: ThreadId; turnIds: TurnId[] }
  | { type: "turn.steer"; threadId: ThreadId; turnId?: TurnId; steerId?: string; input: UserInputPart[] }
  | { type: "turn.interrupt"; threadId: ThreadId; turnId?: TurnId }
  | { type: "tool.result"; callId: CallId; result: ToolResult }
  | { type: "question.answer"; requestId: string; answers: Record<string, { answers: string[] }> }
  | { type: "models.list" }
  | { type: "visual.review"; requestId: string; images: string[] }
  | { type: "provider.refresh"; provider: ProviderId }
  | { type: "auth.login"; provider?: ProviderId; method: "chatgpt" | "chatgptDeviceCode" }
  | { type: "auth.logout" }
  | { type: "thread.setTitle"; threadId: ThreadId; title: string }
  /** Read a conversation's journal after a place: a sequence number (0 for all of it) and the epoch it belongs to. The answer is one `journal.entries` for this window. A place from another epoch reads from the start, and the answer says `reset`. */
  /** The person deleted this conversation: the host deletes its journal (it keeps it where a turn is still running on it). */
  | { type: "journal.forget"; threadId: ThreadId }
  | { type: "journal.read"; requestId: string; threadId: ThreadId; afterSeq: number; epoch?: string; limit?: number };

/** Envelope on the wire (JSON text frames). `seq` is host-assigned and monotonic per connection. */
export type WireFromHost = { seq: number; event: AgentEvent };
export type WireFromClient = { id?: string; command: AgentCommand };
