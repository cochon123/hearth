/**
 * What one AI action returns: the words for the design partner, what the
 * screen should show, and the findings it left. The wire contract
 * (`src/agent/contracts.ts`) re-exports these; they live here so the engine
 * never depends on the transport.
 */
export interface CanvasEffect {          // what the UI animates when a tool finishes
  addedIds?: string[]; changedIds?: string[]; removedIds?: string[];
  selectedIds?: string[]; focusIds?: string[]; levelId?: string;
  view?: "plan" | "three" | "split" | "explore"; systemId?: string;
}
export interface ToolIssueGroup {
  code: string;
  severity: "error" | "warning" | "info";
  title: string;
  count: number;
  suggestion?: string;
  elementIds: string[];
  levelId?: string;
  blocking: boolean;
}

/**
 * What a step changed, named the way a person says it, and the sentence the
 * timeline shows for it ("Added Toilet · Main bath"). For the timeline only;
 * the design partner never sees it.
 */
export interface StepChanges { added?: string[]; changed?: string[]; removed?: string[]; sentence?: string }
export interface ToolResult { ok: boolean; text: string; effect?: CanvasEffect; data?: unknown;
  changes?: StepChanges;
  /** Whether the house model changed during this action, including partial failures. */
  modelChanged?: boolean;
  issues?: {
    errors: number;
    warnings: number;
    sample: string[];
    info?: number;
    blocking?: number;
    groups?: ToolIssueGroup[];
  };
}
