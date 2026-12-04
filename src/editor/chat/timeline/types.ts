import type {
  AgentItem,
  CallId,
  ItemId,
  ToolResult,
  TurnId,
  TurnStatus,
  UserInputPart,
} from "@/agent/contracts";

export type PlanStepStatus = "pending" | "inProgress" | "completed";

export interface PlanStep {
  step: string;
  status: PlanStepStatus;
}

export interface ToolRow {
  id: ItemId;
  callId: CallId;
  tool: string;
  args?: unknown;
  label: string;
  status: "running" | "done" | "failed";
  ids: string[];
  look: boolean;
  mutates: boolean;
  result?: ToolResult;
}

export type TimelineRow =
  | { kind: "load-earlier"; id: string }
  | { kind: "user"; id: string; turnId: TurnId; parts: UserInputPart[]; atMs: number }
  | {
      kind: "assistant";
      id: string;
      turnId: TurnId;
      itemId: ItemId;
      text: string;
      streaming: boolean;
    }
  /** The live activity slot while the AI thinks; never kept in history. */
  | { kind: "thinking"; id: string; turnId: TurnId; label: string }
  | { kind: "working"; id: string; turnId: TurnId; startedAtMs: number; followUp: boolean }
  /** Simple mode's one plain line for a turn still at work; it stands in for every step. */
  | { kind: "progress"; id: string; turnId: TurnId; label: string; startedAtMs: number }
  | {
      kind: "work-group";
      id: string;
      turnId: TurnId;
      tools: ToolRow[];
      collapsed: boolean;
      summary: string;
      changeCount: number;
      lookCount: number;
    }
  | {
      kind: "tool-live";
      id: string;
      turnId: TurnId;
      tool: ToolRow;
      tools: ToolRow[];
      groupId: string;
      active: boolean;
    }
  | { kind: "plan"; id: string; turnId: TurnId; steps: PlanStep[] }
  /** Hearth's own check of the plan after the AI finishes; not the AI's reply. */
  | { kind: "plan-check"; id: string; turnId: TurnId; text: string }
  /** A walkthrough panel the AI showed in this turn; it lives here while the chat is beside the view. */
  | { kind: "panel"; id: string; turnId: TurnId; panelId: string }
  | {
      kind: "question";
      id: string;
      turnId: TurnId;
      requestId: string;
      item: Extract<AgentItem, { type: "question" }>;
    }
  | {
      kind: "turn-footer";
      id: string;
      turnId: TurnId;
      durationMs: number;
      changeCount: number;
      /** When false, do not also print "No changes on the plan". */
      announceChanges: boolean;
      copyText: string;
      /** When the turn finished; 0 when the clock is not real. */
      atMs: number;
    }
  | {
      kind: "worked-summary";
      id: string;
      turnId: TurnId;
      durationMs: number;
      /** When the turn finished; 0 when the clock is not real. */
      atMs: number;
      foldedRows: TimelineRow[];
      /** What the turn did to the plan, said on this header instead of on the footer (`mergeTurnMeta`). */
      changes?: number;
    }
  | {
      kind: "bring-back";
      id: string;
      turnId: TurnId;
      foldedRows: TimelineRow[];
    }
  | {
      kind: "error";
      id: string;
      turnId?: TurnId;
      message: string;
      code?: string;
      willRetry: boolean;
      title?: string;
      suggestion?: string;
      fingerprint?: string;
      repeats?: number;
    };

export interface TurnView {
  turnId: TurnId;
  status: TurnStatus;
  durationMs?: number;
  startedAtMs: number;
  items: AgentItem[];
  plan?: PlanStep[];
  changeCount: number;
  lookCount: number;
  error?: { message: string; code?: string };
  questionRequestId?: string;
}

export interface ThreadView {
  turns: TurnView[];
  rows: TimelineRow[];
  running: boolean;
  changeCount: number;
}
