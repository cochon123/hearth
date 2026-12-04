import type { AgentItem, ToolResult } from "@/agent/contracts";
import { toolByName } from "@/agent/tools/registry";
import { FALLBACK_TOOL_LABEL, THINKING_IT_THROUGH } from "./copy";
import type { ToolRow } from "./types";

const COMMAND_LIKE = /^(commandExecution|shell|localShell|exec)$/i;

/** What an item of a kind the chat does not know says it was; items saved before the contract named no provider say it as `codexType`. */
export function itemKind(item: { providerType?: string; codexType?: string }): string | undefined {
  return item.providerType ?? item.codexType;
}

export function isCommandExecutionItem(providerType: string | undefined): boolean {
  return Boolean(providerType && COMMAND_LIKE.test(providerType));
}

export function isLookTool(tool: string): boolean {
  const def = toolByName(tool);
  if (def) return def.namespace === "editor";
  return tool.startsWith("editor_");
}

export function toolMutates(tool: string): boolean {
  return toolByName(tool)?.mutates === true;
}

/**
 * A plan check that found problems reports them: the check itself went through.
 * A change that failed keeps its findings too, and stays failed.
 */
export function isFindings(tool: string, result?: ToolResult): boolean {
  return result?.ok === false && Boolean(result.issues) && toolByName(tool)?.mutates === false;
}

export function toolRowLabel(tool: string, args: unknown, result?: ToolResult): string {
  if (COMMAND_LIKE.test(tool) || isCommandExecutionItem(tool)) {
    return THINKING_IT_THROUGH;
  }
  const def = toolByName(tool);
  if (!def) return FALLBACK_TOOL_LABEL;
  if (result?.ok !== false && result?.changes?.sentence) return result.changes.sentence;
  try {
    // A failed step's text is written for the design partner (often a raw input error), never
    // for the person: the label says what the step was doing and the row's glyph says it failed.
    const shown = result?.ok === false && !isFindings(tool, result) ? { ...result, text: "" } : result;
    const label = def.summarize(args as never, shown)?.trim();
    if (label) return label;
  } catch {
    // Fall through to the human title, never the raw tool name.
  }
  return def.title || FALLBACK_TOOL_LABEL;
}

function canvasIdsFromResult(result?: ToolResult, args?: unknown): string[] {
  const ids: string[] = [];
  const effect = result?.effect;
  if (effect) {
    for (const list of [
      effect.addedIds,
      effect.changedIds,
      effect.removedIds,
      effect.selectedIds,
      effect.focusIds,
    ]) {
      if (list) ids.push(...list);
    }
  }
  if (ids.length === 0 && args && typeof args === "object") {
    const record = args as { ids?: unknown; id?: unknown };
    if (Array.isArray(record.ids)) {
      ids.push(...record.ids.filter((id): id is string => typeof id === "string"));
    } else if (typeof record.id === "string") {
      ids.push(record.id);
    }
  }
  return unique(ids);
}

export function resolveToolCallStatus(
  status: ToolRow["status"],
  result?: ToolResult,
): ToolRow["status"] {
  if (result?.ok === false || status === "failed") return "failed";
  if (status === "running") return "running";
  return "done";
}

type ToolCallItem = Extract<AgentItem, { type: "toolCall" }>;

export function mergeToolCallItems(existing: ToolCallItem, incoming: ToolCallItem): ToolCallItem {
  const result = incoming.result ?? existing.result;
  return {
    ...existing,
    ...incoming,
    result,
    args: incoming.args ?? existing.args,
    status: resolveToolCallStatus(incoming.status, result),
    startedAtMs: existing.startedAtMs || incoming.startedAtMs,
    completedAtMs: incoming.completedAtMs ?? existing.completedAtMs,
  };
}

export function toToolRow(input: {
  id: string;
  callId: string;
  tool: string;
  args: unknown;
  status: ToolRow["status"];
  result?: ToolResult;
}): ToolRow {
  return {
    id: input.id,
    callId: input.callId,
    tool: input.tool,
    args: input.args,
    label: toolRowLabel(input.tool, input.args, input.result),
    status: isFindings(input.tool, input.result) && input.status !== "running" ? "done" : resolveToolCallStatus(input.status, input.result),
    ids: canvasIdsFromResult(input.result, input.args),
    look: isLookTool(input.tool),
    mutates: toolMutates(input.tool),
    result: input.result,
  };
}

function unique(ids: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}
