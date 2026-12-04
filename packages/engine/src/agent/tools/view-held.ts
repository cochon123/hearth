import type { ToolContext, ToolResult } from "./types";

/** What the design partner is told when the person kept the view to themselves. */
export const VIEW_HELD_TEXT =
  "The person is looking around the house themselves, so their view stayed where it is. Carry on without moving it.";

/** The step's words in the chat when the view stayed with the person. */
export const VIEW_HELD_STEP = "Left your view where it was";

/** A result for a view move the person's own looking holds back, or null when the view may move. */
export function viewHeld(ctx: ToolContext, more?: string): ToolResult | null {
  if (!ctx.viewHeld?.()) return null;
  return { ok: false, text: more ? `${VIEW_HELD_TEXT} ${more}` : VIEW_HELD_TEXT };
}

export function wasViewHeld(result?: ToolResult): boolean {
  return Boolean(result && !result.ok && result.text.startsWith(VIEW_HELD_TEXT));
}
