import { clampIssuesHeight, DEFAULT_ISSUES_HEIGHT } from "@/editor/persistence";

/** Drag below this and the plan-check dock collapses, like a VS Code bottom panel. */
export const ISSUES_COLLAPSE_PX = 80;

export function resizeIssuesPanel(input: {
  expanded: boolean;
  startHeight: number;
  startY: number;
  clientY: number;
}): { expanded: boolean; height: number } {
  const remembered = input.startHeight > 0 ? input.startHeight : DEFAULT_ISSUES_HEIGHT;
  const base = input.expanded ? remembered : 0;
  const next = base + (input.startY - input.clientY);
  if (next < ISSUES_COLLAPSE_PX) {
    return { expanded: false, height: remembered };
  }
  return { expanded: true, height: clampIssuesHeight(next) };
}
