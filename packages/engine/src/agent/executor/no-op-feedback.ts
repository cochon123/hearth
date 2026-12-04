import type { ToolResult } from "@/agent/tools/result";
import type { ToolContext } from "@/agent/tools/types";

const NO_OP_APPLY_TEXT =
  "The requested change did not alter the house. Check the selected elements and requested values, then try a different adjustment.";
const PARTIAL_NO_OP_APPLY_TEXT =
  "Part of the requested change did not alter the house. Some changes may have applied; review the house and check the selected elements and requested values.";

const ALREADY_DONE_TEXT = "Already in place; nothing needed changing.";

/**
 * Bulk actions that bring everything up to date (connect all, auto-place)
 * change nothing when everything is already done. That is a success, not a
 * mistake to correct.
 */
export function isBringUpToDateTool(name: string): boolean {
  return /(^|_)all(_|$)|(^|_)auto(_|$)/.test(name);
}

/** Make reducer no-ops visible to the agent that issued the action. */
export function trackNoOpApplyFeedback(context: ToolContext, options: { upToDate?: boolean } = {}): {
  context: ToolContext;
  finish(result: ToolResult): ToolResult;
} {
  let noOpApplies = 0;
  let changedApplies = 0;
  const apply = context.apply;
  context.apply = (commands, label) => {
    const before = context.getModel();
    const effect = apply(commands, label);
    if (context.getModel() === before) noOpApplies += 1;
    else changedApplies += 1;
    return effect;
  };

  return {
    context,
    finish(result) {
      const modelChanged = changedApplies > 0;
      if (!noOpApplies) return changedApplies ? { ...result, modelChanged } : result;
      if (options.upToDate && !changedApplies && result.ok !== false) {
        return { ...result, modelChanged: false, text: ALREADY_DONE_TEXT };
      }
      return {
        ...result,
        modelChanged,
        ok: false,
        text: changedApplies ? PARTIAL_NO_OP_APPLY_TEXT : NO_OP_APPLY_TEXT,
      };
    },
  };
}
