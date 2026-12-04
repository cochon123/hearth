/**
 * The wire contract between the studio and the AI host. It lives in `packages/ai-loop` (the host and the windows read one
 * definition); this file keeps the names the studio has always imported.
 */
export type {
  ActiveAgentTurn,
  AccountStatus,
  AgentCommand,
  AgentEvent,
  AgentItem,
  AgentSettings,
  CallId,
  CanvasEffect,
  ItemId,
  ModelInfo as HearthModelInfo,
  ProviderRef,
  StepChanges,
  ThreadId,
  ToolIssueGroup,
  ToolResult,
  TurnId,
  TurnStatus,
  UserInputPart,
  VisualReviewProblem,
  WireFromClient,
  WireFromHost,
} from "@hearth/ai-loop";
