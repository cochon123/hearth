import type { ToolResult } from "@/agent/tools/result";

type FocusTarget = { ids?: string[]; levelId?: string; all?: boolean };

function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/** Camera target after a tool: explicit focus, newly added ids, and current selection when something was added. */
export function focusTargetFromResult(
  result: ToolResult,
  selection: readonly string[],
): FocusTarget | null {
  const effect = result.effect;
  if (!effect) return null;
  const added = effect.addedIds ?? [];
  const ids = uniqueIds([
    ...(effect.focusIds ?? []),
    ...added,
    ...(effect.selectedIds ?? []),
    ...(added.length > 0 ? selection : []),
  ]);
  if (ids.length > 0) return { ids };
  if (effect.levelId) return { levelId: effect.levelId };
  return null;
}
