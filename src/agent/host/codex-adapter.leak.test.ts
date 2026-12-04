/** A Codex id is Codex's own: nothing the host sends or records carries one, whichever way a notification arrives. */
import { describe, expect, it } from "vitest";
import type { AgentEvent, ToolResult } from "@/agent/contracts";
import type { ActiveTurn, TurnControl } from "@hearth/ai-loop";
import { CodexAdapter } from "./codex-adapter";

function adapter() {
  const emitted: AgentEvent[] = [];
  const tools: AgentEvent[] = [];
  const control: TurnControl = {
    emit: (event) => { emitted.push(event); },
    activeTurn: () => undefined,
    activeTurns: () => [] as ActiveTurn[],
    setActiveTurn: () => undefined,
    isStarting: () => false,
    markStarting: () => undefined,
    clearStarting: () => undefined,
    isCancelled: () => false,
    isPreCancelled: () => false,
    markCancelled: () => undefined,
    clearCancelled: () => undefined,
    hasStarted: () => false,
    requestTool: async (event): Promise<ToolResult> => { tools.push(event); return { ok: true, text: "done" }; },
  };
  const codex = new CodexAdapter({ control, home: () => "", scratch: () => "", onChange: () => undefined, visualReviewTool: () => ({ offered: true, name: "x" }) });
  return { codex: codex as unknown as { onCodexNotification(method: string, params: unknown): void; onToolCall(params: unknown): Promise<{ success: boolean }>; onUserInput(params: unknown): Promise<{ answers: unknown }> }, emitted, tools };
}

describe("a notification from Codex about a conversation or a turn the host does not know", () => {
  const raw = { threadId: "codex-thread-RAW", turnId: "codex-turn-RAW" };

  it("is dropped: a title or a picture review that finishes late, a conversation of an earlier run", () => {
    const { codex, emitted } = adapter();
    codex.onCodexNotification("item/started", { ...raw, item: { type: "agentMessage", id: "m", text: "late" } });
    codex.onCodexNotification("item/completed", { ...raw, item: { type: "agentMessage", id: "m", text: "late" } });
    codex.onCodexNotification("item/agentMessage/delta", { ...raw, itemId: "m", delta: "x" });
    codex.onCodexNotification("turn/completed", { threadId: raw.threadId, turn: { id: raw.turnId, status: "completed", durationMs: 1 } });
    codex.onCodexNotification("thread/tokenUsage/updated", { ...raw, tokenUsage: { total: { totalTokens: 5 }, last: { inputTokens: 3, outputTokens: 2 } } });
    codex.onCodexNotification("error", { ...raw, error: { message: "boom" }, willRetry: false });
    expect(emitted).toEqual([]);
  });

  it("is dropped for a known conversation too, when the turn is not one the host started", () => {
    const { codex, emitted } = adapter();
    // make the conversation known: the host started it
    (codex as unknown as { maps: { threadByCodex: Map<string, string>; codexThreadByClient: Map<string, string> } }).maps.threadByCodex.set(raw.threadId, "th_known");
    codex.onCodexNotification("item/completed", { ...raw, item: { type: "agentMessage", id: "m", text: "late" } });
    codex.onCodexNotification("thread/tokenUsage/updated", { ...raw, tokenUsage: { total: { totalTokens: 5 }, last: { inputTokens: 3, outputTokens: 2 } } });
    expect(JSON.stringify(emitted)).not.toContain("RAW");
  });

  it("makes a tool request from such a conversation fail, without telling the window, and a question get no answer", async () => {
    const { codex, emitted, tools } = adapter();
    const result = await codex.onToolCall({ ...raw, callId: "c1", tool: "inspect", arguments: {} });
    expect(result.success).toBe(false);
    expect(tools).toEqual([]);
    expect(await codex.onUserInput({ ...raw, itemId: "q1", questions: [] })).toEqual({ answers: {} });
    expect(emitted).toEqual([]);
  });
});
