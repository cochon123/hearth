import { describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "@/agent/contracts";
import { forbiddenCopy } from "@/agent/tools/mutate";
import {
  changesOnThePlan,
  COPY_LABEL,
  COPY_TO_CLIPBOARD,
  DRAFT_TAGLINE,
  EDIT_FROM_HERE,
  JUMP_TO_LATEST,
  LOAD_EARLIER,
  BRING_IT_BACK,
  RETRY_LABEL,
  switchToLabel,
  THINKING,
  THINKING_IT_THROUGH,
  WAITING_FOR_YOU,
  WORKED_FOR,
  workGroupSummary,
  workedFor,
} from "./copy";
import { formatDayAwareClock, formatElapsedClock, formatWorkedDuration } from "./format";
import { LIVE_ACTIVITY_ROW_ID, parsePlanText, projectThread, ThreadProjector } from "./project";
import {
  bedroomTurnEvents,
  commandExecutionEvents,
  interleavedWorkEvents,
  liveLooksThenReplyEvents,
  liveRepeatedLooksEvents,
  liveThinkingEvents,
  liveWorkingEvents,
  missingRoomLookupEvents,
  questionEvents,
  streamingAssistantEvents,
  syntheticLongThread,
  truncatedHistoryEvents,
} from "./fixtures";

vi.mock("@/editor/canvas/agent-effects", () => ({
  useCanvasEffects: () => ({ onHover: () => undefined, onClick: () => undefined }),
  useAgentHighlightMap: () => new Map(),
  focusWorldBox: () => undefined,
}));

function kinds(events: ReturnType<typeof projectThread>["rows"]) {
  return events.map((row) => row.kind);
}

describe("projectThread", () => {
  it("projects a finished bedroom turn into grouped work, footer, and no coding labels", () => {
    const view = projectThread(bedroomTurnEvents());
    expect(view.running).toBe(false);
    expect(view.changeCount).toBe(1);
    expect(view.turns).toHaveLength(1);
    expect(kinds(view.rows)).toEqual([
      "user",
      "worked-summary",
      "assistant",
      "turn-footer",
    ]);
    const worked = view.rows.find((row) => row.kind === "worked-summary");
    expect(worked?.kind).toBe("worked-summary");
    if (worked?.kind !== "worked-summary") return;
    expect(worked.durationMs).toBe(12_000);
    const user = view.rows.find((row) => row.kind === "user");
    expect(user?.kind).toBe("user");
    if (user?.kind === "user") expect(user.atMs).toBeGreaterThan(0);
    const group = worked.foldedRows.find((row) => row.kind === "work-group");
    expect(group?.kind).toBe("work-group");
    if (group?.kind !== "work-group") return;
    expect(group.collapsed).toBe(true);
    expect(group.changeCount).toBe(1);
    expect(group.lookCount).toBe(1);
    expect(group.summary).toBe("Made 1 change · 1 look");
    expect(worked.foldedRows.map((row) => row.kind)).toEqual(["work-group"]);
    expect(group.tools.map((tool) => tool.label).join("\n")).not.toMatch(/editor_select|architecture_add_room/);
    const footer = view.rows.find((row) => row.kind === "turn-footer");
    expect(footer).toMatchObject({
      kind: "turn-footer",
      changeCount: 1,
      durationMs: 12_000,
      announceChanges: true,
    });
    for (const row of view.rows) {
      expect(forbiddenCopy(JSON.stringify(row))).toBe(false);
    }
  });

  it("keeps the AI's answer visible and shows Hearth's plan check apart from it", () => {
    const view = projectThread([
      ...bedroomTurnEvents(),
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_bedroom",
        atMs: 99,
        item: { type: "agentMessage", id: "completion_check_tu_bedroom", text: "1 warning still open: Long duct run.", phase: "final_answer" },
      },
    ]);
    expect(kinds(view.rows)).toEqual(["user", "worked-summary", "assistant", "plan-check", "turn-footer"]);
    expect(view.rows.find((row) => row.kind === "assistant")).toMatchObject({ text: "Added a bedroom beside the kitchen." });
    expect(view.rows.find((row) => row.kind === "plan-check")).toMatchObject({ text: "1 warning still open: Long duct run." });
    expect(view.rows.find((row) => row.kind === "turn-footer")).toMatchObject({ copyText: "Added a bedroom beside the kitchen." });
  });

  it("puts a panel the AI showed under its reply, and moves it to the turn that last touched it", () => {
    const panelTurn = (turnId: string, start: number, tool: string, args: unknown, data?: unknown): AgentEvent[] => [
        { type: "turn.started", threadId: "th_test", turnId, providerTurn: { provider: "codex", id: turnId }, atMs: start },
        { type: "item.started", threadId: "th_test", turnId, atMs: start + 1, item: { type: "userMessage", id: `u_${turnId}`, parts: [{ type: "text", text: "Set it up" }] } },
        {
          type: "item.completed",
          threadId: "th_test",
          turnId,
          atMs: start + 2,
          item: { type: "toolCall", id: `t_${turnId}`, callId: `c_${turnId}`, tool, args, status: "done", result: { ok: true, text: "Showing it.", data }, startedAtMs: start + 2 },
        },
        { type: "item.completed", threadId: "th_test", turnId, atMs: start + 3, item: { type: "agentMessage", id: `m_${turnId}`, text: "Here it is." } },
        { type: "turn.completed", threadId: "th_test", turnId, status: "completed", durationMs: 3 },
      ];
    const first = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "c" }, model: "gpt", effort: "medium" },
      ...panelTurn("tu_1", 10, "explore_show_panel", { title: "Preparing the building", controls: [] }, { panelId: "panel_1" }),
    ]);
    expect(kinds(first.rows)).toEqual(["user", "worked-summary", "assistant", "panel", "turn-footer"]);
    expect(first.rows.find((row) => row.kind === "panel")).toMatchObject({ panelId: "panel_1" });

    const later = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "c" }, model: "gpt", effort: "medium" },
      ...panelTurn("tu_1", 10, "explore_show_panel", { title: "Preparing the building", controls: [] }, { panelId: "panel_1" }),
      ...panelTurn("tu_2", 20, "explore_update_panel", { id: "panel_1", title: "Ready to build" }),
    ]);
    const panels = later.rows.filter((row) => row.kind === "panel");
    expect(panels).toHaveLength(1);
    expect(panels[0]).toMatchObject({ turnId: "tu_2", panelId: "panel_1" });
  });

  it("splits an older Claude turn's glued updates and keeps only the answer in view", () => {
    const turnId = "tu_glued";
    const msg = `msg_${turnId}`;
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "c" }, model: "claude", effort: "high" },
      { type: "turn.started", threadId: "th_test", turnId, providerTurn: { provider: "codex", id: turnId }, atMs: 1 },
      { type: "item.started", threadId: "th_test", turnId, atMs: 2, item: { type: "userMessage", id: "u", parts: [{ type: "text", text: "a small hotel" }] } },
      { type: "item.started", threadId: "th_test", turnId, atMs: 3, item: { type: "agentMessage", id: msg, text: "" } },
      { type: "tool.call", threadId: "th_test", turnId, callId: "c1", itemId: "t1", tool: "house_apply", args: {} },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId,
        atMs: 5,
        item: { type: "agentMessage", id: msg, text: "I'll draw the shell in one go.Walls are in (201–207).Now a look in 3D.Here is the U.S.A hotel.\n\n- Five levels, e.g.A lift." },
      },
      { type: "turn.completed", threadId: "th_test", turnId, status: "completed", durationMs: 10 },
    ]);
    expect(kinds(view.rows)).toEqual(["user", "worked-summary", "assistant", "turn-footer"]);
    expect(view.rows.find((row) => row.kind === "assistant")).toMatchObject({ text: "Here is the U.S.A hotel.\n\n- Five levels, e.g.A lift." });
    const worked = view.rows.find((row) => row.kind === "worked-summary");
    if (worked?.kind !== "worked-summary") throw new Error("missing worked summary");
    expect(worked.foldedRows.filter((row) => row.kind === "assistant").map((row) => row.kind === "assistant" && row.text)).toEqual([
      "I'll draw the shell in one go.",
      "Walls are in (201–207).",
      "Now a look in 3D.",
    ]);
  });

  it("omits a discarded turn from the timeline", () => {
    const view = projectThread([
      ...bedroomTurnEvents(),
      { type: "turn.discarded", threadId: "th_test", turnId: "tu_bedroom", atMs: 99 },
    ]);
    expect(view.turns).toEqual([]);
    expect(view.rows.some((row) => "turnId" in row && row.turnId === "tu_bedroom")).toBe(false);
  });

  it("shows live working, thinking, and shining tool rows while a turn runs", () => {
    const view = projectThread(liveWorkingEvents());
    expect(view.running).toBe(true);
    expect(kinds(view.rows)).toEqual(["user", "working", "tool-live"]);
    const live = view.rows.find((row) => row.kind === "tool-live");
    expect(live?.kind).toBe("tool-live");
    if (live?.kind !== "tool-live") return;
    expect(live.id).toBe(LIVE_ACTIVITY_ROW_ID);
    expect(live.active).toBe(true);
    expect(live.tool.status).toBe("running");
    expect(live.tools).toHaveLength(1);
    expect(live.tool.label).not.toContain("architecture_add_wall");
  });

  it("calls Hearth's own follow-up check double-checking, not new work", () => {
    const person = projectThread(liveWorkingEvents()).rows.find((row) => row.kind === "working");
    expect(person).toMatchObject({ kind: "working", followUp: false });
    const followUp = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_check", providerTurn: { provider: "codex", id: "c_check" }, atMs: 1 },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_check",
        atMs: 2,
        item: {
          type: "userMessage",
          id: "user_check",
          parts: [{ type: "text", text: 'Internal house snapshot. Do not quote or repeat this to the person:\n{"house":{}}' }],
        },
      },
    ]).rows.find((row) => row.kind === "working");
    expect(followUp).toMatchObject({ kind: "working", followUp: true });
  });

  it("reuses one activity row for thinking and the latest tool", () => {
    const thinking = projectThread(liveThinkingEvents());
    const running = projectThread(liveWorkingEvents());
    const thinkingRow = thinking.rows.find((row) => row.id === LIVE_ACTIVITY_ROW_ID);
    const runningRow = running.rows.find((row) => row.id === LIVE_ACTIVITY_ROW_ID);
    expect(thinkingRow).toMatchObject({ kind: "thinking", label: THINKING });
    expect(runningRow?.kind).toBe("tool-live");
    expect(thinking.rows.filter((row) => row.id === LIVE_ACTIVITY_ROW_ID)).toHaveLength(1);
    expect(running.rows.filter((row) => row.id === LIVE_ACTIVITY_ROW_ID)).toHaveLength(1);
    expect(kinds(thinking.rows)).toEqual(["user", "working", "thinking"]);
  });

  it("keeps repeated looks behind one live activity row while the turn runs", () => {
    const view = projectThread(liveRepeatedLooksEvents());
    expect(kinds(view.rows)).toEqual(["user", "working", "tool-live"]);
    expect(view.rows.some((row) => row.kind === "work-group")).toBe(false);
    const live = view.rows.find((row) => row.kind === "tool-live");
    expect(live?.kind).toBe("tool-live");
    if (live?.kind !== "tool-live") return;
    expect(live.id).toBe(LIVE_ACTIVITY_ROW_ID);
    expect(live.active).toBe(true);
    expect(live.tools).toHaveLength(4);
    expect(live.tool.status).toBe("running");
    expect(live.tool.id).toBe("tool_look_living");
    expect(live.tools.filter((tool) => tool.status === "done")).toHaveLength(3);
  });

  it("collapses finished looks before a reply while the latest tool stays live", () => {
    const view = projectThread(liveLooksThenReplyEvents());
    expect(kinds(view.rows)).toEqual(["user", "working", "work-group", "assistant", "tool-live"]);
    const group = view.rows.find((row) => row.kind === "work-group");
    expect(group?.kind).toBe("work-group");
    if (group?.kind !== "work-group") return;
    expect(group.collapsed).toBe(true);
    expect(group.lookCount).toBe(2);
    expect(group.tools).toHaveLength(2);
    const live = view.rows.find((row) => row.kind === "tool-live");
    expect(live?.kind).toBe("tool-live");
    if (live?.kind !== "tool-live") return;
    expect(live.id).toBe(LIVE_ACTIVITY_ROW_ID);
    expect(live.active).toBe(true);
    expect(live.tools).toHaveLength(1);
  });

  it("maps commandExecution items to a Thinking it through row, never a terminal", () => {
    const view = projectThread(commandExecutionEvents());
    const thinking = view.rows.filter((row) => row.kind === "thinking");
    expect(thinking.some((row) => row.kind === "thinking" && row.label === THINKING_IT_THROUGH)).toBe(true);
    expect(JSON.stringify(view.rows)).not.toMatch(/terminal|commandExecution/i);
  });

  it("applies streaming text deltas onto the assistant row", () => {
    const view = projectThread(streamingAssistantEvents());
    const assistant = view.rows.find((row) => row.kind === "assistant");
    expect(assistant).toMatchObject({
      kind: "assistant",
      text: "A south porch catches the afternoon light.",
      streaming: true,
    });
  });

  it("keeps question rows blocking with answer chips", () => {
    const view = projectThread(questionEvents());
    const question = view.rows.find((row) => row.kind === "question");
    expect(question?.kind).toBe("question");
    if (question?.kind !== "question") return;
    expect(question.item.isBlocking).toBe(true);
    expect(question.requestId).toBe("req_q");
    expect(question.item.questions[0]?.options?.map((option) => option.label)).toEqual(["East", "West"]);
  });

  it("keeps every user message visible in a long thread", () => {
    const view = projectThread(syntheticLongThread(60));
    expect(view.turns).toHaveLength(60);
    expect(view.rows.filter((row) => row.kind === "user")).toHaveLength(60);
    expect(view.rows.filter((row) => row.kind === "turn-footer")).toHaveLength(60);
    expect(view.rows.filter((row) => row.kind === "worked-summary")).toHaveLength(60);
    expect(view.rows.some((row) => row.kind === "user" && row.parts[0]?.type === "text" && row.parts[0].text === "Step 1: nudge the plan")).toBe(true);
    const lastKinds = view.rows.slice(-8).map((row) => row.kind);
    expect(lastKinds).toContain("user");
    expect(lastKinds).toContain("turn-footer");
  });

  it("emits load-earlier when the log is a truncated window", () => {
    const view = projectThread(truncatedHistoryEvents());
    expect(view.rows[0]).toMatchObject({ kind: "load-earlier" });
  });

  it("does not fail a turn on a retrying error", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_retry", providerTurn: { provider: "codex", id: "c_retry" }, atMs: 1 },
      {
        type: "error",
        threadId: "th_test",
        turnId: "tu_retry",
        message: "Selected model is at capacity. Please try a different model.",
        code: "serverOverloaded",
        willRetry: true,
      },
    ]);
    expect(view.running).toBe(true);
    expect(view.rows.some((row) => row.kind === "error")).toBe(false);
  });

  it("classifies a finished failure into a plain-language banner", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_fail", providerTurn: { provider: "codex", id: "c_fail" }, atMs: 1 },
      {
        type: "turn.completed",
        threadId: "th_test",
        turnId: "tu_fail",
        status: "failed",
        durationMs: 20,
        error: { message: "Selected model is at capacity. Please try a different model.", code: "serverOverloaded" },
      },
    ]);
    const error = view.rows.find((row) => row.kind === "error");
    expect(error?.kind).toBe("error");
    if (error?.kind !== "error") return;
    expect(error.title).toBe("The design partner is busy");
    expect(error.suggestion).toMatch(/switch/i);
    expect(JSON.stringify(error)).not.toMatch(/\b(diff|terminal|worktree|repo|file|command|tool call)\b/i);
  });

  it("coalesces the same snag instead of stacking banners", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_a", providerTurn: { provider: "codex", id: "c_a" }, atMs: 1 },
      {
        type: "turn.completed",
        threadId: "th_test",
        turnId: "tu_a",
        status: "failed",
        durationMs: 10,
        error: { message: "at capacity", code: "serverOverloaded" },
      },
      { type: "turn.started", threadId: "th_test", turnId: "tu_b", providerTurn: { provider: "codex", id: "c_b" }, atMs: 2 },
      {
        type: "turn.completed",
        threadId: "th_test",
        turnId: "tu_b",
        status: "failed",
        durationMs: 10,
        error: { message: "at capacity", code: "serverOverloaded" },
      },
    ]);
    const errors = view.rows.filter((row) => row.kind === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ kind: "error", repeats: 2 });
  });

  it("hides the internal house snapshot from chat rows", () => {
    const dump = '{"house":{"id":"house_1","name":"My house","levels":[]}}';
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_ctx", providerTurn: { provider: "codex", id: "c_turn" }, atMs: 1 },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_ctx",
        atMs: 2,
        item: {
          type: "userMessage",
          id: "user_ctx",
          parts: [
            { type: "text", text: dump },
            { type: "text", text: "Add a skylight" },
          ],
        },
      },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_ctx",
        atMs: 3,
        item: { type: "agentMessage", id: "asst_dump", text: dump },
      },
      {
        type: "turn.completed",
        threadId: "th_test",
        turnId: "tu_ctx",
        status: "completed",
        durationMs: 1000,
      },
    ]);
    const user = view.rows.find((row) => row.kind === "user");
    expect(user?.kind).toBe("user");
    if (user?.kind !== "user") return;
    expect(user.parts).toEqual([{ type: "text", text: "Add a skylight" }]);
    expect(view.rows.some((row) => row.kind === "assistant")).toBe(false);
    expect(JSON.stringify(view.rows)).not.toContain('"house":');
  });

  it("turns flattened selection text into a mention part", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_chip", providerTurn: { provider: "codex", id: "c_chip" }, atMs: 1 },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_chip",
        atMs: 2,
        item: {
          type: "userMessage",
          id: "user_chip",
          parts: [
            {
              type: "text",
              text: "@1 Device selected (eldev_3556c9758e)\nwhat is this for?",
            },
          ],
        },
      },
      {
        type: "turn.completed",
        threadId: "th_test",
        turnId: "tu_chip",
        status: "completed",
        durationMs: 800,
      },
    ]);
    const user = view.rows.find((row) => row.kind === "user");
    expect(user?.kind).toBe("user");
    if (user?.kind !== "user") return;
    expect(user.parts).toEqual([
      {
        type: "mention",
        kind: "selection",
        ids: ["eldev_3556c9758e"],
        label: "Device",
      },
      { type: "text", text: "\nwhat is this for?" },
    ]);
  });

  it("folds a finished turn into the same reply and work rhythm seen live", () => {
    const view = projectThread(interleavedWorkEvents());
    expect(kinds(view.rows)).toEqual(["user", "worked-summary", "assistant", "turn-footer"]);
    const worked = view.rows.find((row) => row.kind === "worked-summary");
    expect(worked?.kind).toBe("worked-summary");
    if (worked?.kind !== "worked-summary") return;
    // Thinking never splits the work: tools between two replies stay one group.
    expect(worked.foldedRows.map((row) => row.kind)).toEqual(["work-group", "assistant", "work-group"]);
    expect(
      worked.foldedRows
        .filter((row): row is Extract<typeof row, { kind: "work-group" }> => row.kind === "work-group")
        .map((row) => row.summary),
    ).toEqual(["Made 1 change · 1 look", "1 look"]);
    const mid = worked.foldedRows.find((row) => row.kind === "assistant");
    expect(mid).toMatchObject({ kind: "assistant", text: "I'll place the thermostat next." });
    const assistant = view.rows.find((row) => row.kind === "assistant");
    expect(assistant).toMatchObject({ kind: "assistant", text: "Lights and a thermostat are in." });
  });

  it("marks missing house lookups as failed even when the protocol says done", () => {
    const view = projectThread(missingRoomLookupEvents());
    const worked = view.rows.find((row) => row.kind === "worked-summary");
    expect(worked?.kind).toBe("worked-summary");
    if (worked?.kind !== "worked-summary") return;
    const group = worked.foldedRows.find((row) => row.kind === "work-group");
    expect(group?.kind).toBe("work-group");
    if (group?.kind !== "work-group") return;
    expect(group.tools.map((tool) => ({ label: tool.label, status: tool.status }))).toEqual([
      { label: "Couldn't find that item", status: "failed" },
      { label: "Couldn't find that item", status: "failed" },
    ]);
  });

  it("keeps a failed lookup when a later completed item drops the result", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_keep", providerTurn: { provider: "codex", id: "c_keep" }, atMs: 1 },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_keep",
        atMs: 2,
        item: {
          type: "toolCall",
          id: "tool_west",
          callId: "call_west",
          tool: "house_get_element",
          args: { id: "room_upper_west" },
          status: "failed",
          result: { ok: false, text: "That item is not on the plan." },
          startedAtMs: 1,
          completedAtMs: 2,
        },
      },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_keep",
        atMs: 3,
        item: {
          type: "toolCall",
          id: "tool_west",
          callId: "call_west",
          tool: "house_get_element",
          args: { id: "room_upper_west" },
          status: "done",
          startedAtMs: 3,
          completedAtMs: 3,
        },
      },
      { type: "turn.completed", threadId: "th_test", turnId: "tu_keep", status: "completed", durationMs: 1000 },
    ]);
    const worked = view.rows.find((row) => row.kind === "worked-summary");
    expect(worked?.kind).toBe("worked-summary");
    if (worked?.kind !== "worked-summary") return;
    const group = worked.foldedRows.find((row) => row.kind === "work-group");
    expect(group?.kind).toBe("work-group");
    if (group?.kind !== "work-group") return;
    expect(group.tools[0]).toMatchObject({
      label: "Couldn't find that item",
      status: "failed",
    });
  });

  it("shows the final answer when a provider reuses one message id", () => {
    const atMs = (ms: number) => ms;
    const asst = (id: string, text: string, ms: number) => ({
      type: "item.completed" as const,
      threadId: "th_test",
      turnId: "tu_reused",
      atMs: atMs(ms),
      item: { type: "agentMessage" as const, id, text },
    });
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_reused", providerTurn: { provider: "codex", id: "c_reused" }, atMs: 1 },
      {
        type: "item.completed", threadId: "th_test", turnId: "tu_reused", atMs: 2,
        item: {
          type: "userMessage", id: "user_reused",
          parts: [{ type: "text", text: "Fix the tower" }],
        },
      },
      asst("msg", "I'll start by reading the house.", 3),
      asst("mid", "Lift shaft is going in.", 4),
      asst("msg", "The tower is now safe to occupy.", 5),
      { type: "turn.completed", threadId: "th_test", turnId: "tu_reused", status: "completed", durationMs: 1000 },
    ]);
    const visible = view.rows.filter((row) => row.kind === "assistant");
    expect(visible).toHaveLength(1);
    expect(visible[0]).toMatchObject({ kind: "assistant", text: "The tower is now safe to occupy." });
  });

  it("skips whitespace-only replies instead of rendering an empty bubble", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_ws", providerTurn: { provider: "codex", id: "c_ws" }, atMs: 1 },
      {
        type: "item.completed", threadId: "th_test", turnId: "tu_ws", atMs: 2,
        item: {
          type: "userMessage", id: "user_ws",
          parts: [{ type: "text", text: "Fix the tower" }],
        },
      },
      {
        type: "item.completed", threadId: "th_test", turnId: "tu_ws", atMs: 3,
        item: { type: "agentMessage", id: "asst_ws", text: "   " },
      },
      { type: "turn.completed", threadId: "th_test", turnId: "tu_ws", status: "completed", durationMs: 1000 },
    ]);
    expect(view.rows.some((row) => row.kind === "assistant")).toBe(false);
  });

  it("parses plan checklists", () => {
    expect(parsePlanText("- [ ] Place the bedroom\n- [x] Keep the kitchen")).toEqual([
      { step: "Place the bedroom", status: "pending" },
      { step: "Keep the kitchen", status: "completed" },
    ]);
  });
});

describe("ThreadProjector row identity", () => {
  it("keeps unchanged row objects across a delta to a different item", () => {
    const projector = new ThreadProjector();
    const prefix = streamingAssistantEvents().slice(0, -1);
    const first = projector.project(prefix);
    const user = first.rows.find((row) => row.kind === "user");
    const nextEvents = [
      ...prefix,
      {
        type: "item.delta" as const,
        threadId: "th_test",
        turnId: "tu_stream",
        itemId: "asst_s",
        stream: "text" as const,
        delta: "catches the afternoon light.",
      },
    ];
    const second = projector.project(nextEvents);
    const userAgain = second.rows.find((row) => row.kind === "user");
    expect(userAgain).toBe(user);
    const assistant = second.rows.find((row) => row.kind === "assistant");
    expect(assistant?.kind).toBe("assistant");
    if (assistant?.kind !== "assistant") return;
    expect(assistant.text).toContain("afternoon");
  });
});

describe("change announcements", () => {
  it("does not say the plan changed and that nothing changed in the same thread", () => {
    const view = projectThread([
      ...bedroomTurnEvents(),
      { type: "turn.started", threadId: "th_test", turnId: "tu_follow", providerTurn: { provider: "codex", id: "c_follow" }, atMs: 1_700_000_020_000 },
      {
        type: "item.completed",
        threadId: "th_test",
        turnId: "tu_follow",
        atMs: 1_700_000_021_000,
        item: {
          type: "toolCall",
          id: "tool_follow",
          callId: "call_follow",
          tool: "architecture_add_room",
          args: { name: "Bedroom 3" },
          status: "done",
          result: { ok: false, text: "That bedroom could not be placed." },
          startedAtMs: 1_700_000_020_100,
          completedAtMs: 1_700_000_021_000,
        },
      },
      { type: "turn.completed", threadId: "th_test", turnId: "tu_follow", status: "completed", durationMs: 1_000 },
    ]);
    const announced = view.rows.flatMap((row) =>
      row.kind === "turn-footer" && row.announceChanges ? [changesOnThePlan(row.changeCount)] : [],
    );
    expect(announced).toEqual(["1 change on the plan"]);
    expect(announced).not.toContain("No changes on the plan");
  });

  it("does not announce no changes under a reply when the edit did not land", () => {
    const events = bedroomTurnEvents().map((event) => {
      if (event.type !== "item.completed" || event.item.type !== "toolCall" || event.item.tool !== "architecture_add_room") {
        return event;
      }
      return {
        ...event,
        item: { ...event.item, result: { ok: false as const, text: "That bedroom could not be placed." } },
      };
    });
    const view = projectThread(events);
    const footer = view.rows.find((row) => row.kind === "turn-footer");
    expect(footer).toMatchObject({ kind: "turn-footer", changeCount: 0, announceChanges: false });
    expect(view.rows.some((row) => row.kind === "assistant" && row.text.includes("bedroom"))).toBe(true);
  });

  it("keeps a fixture offset from becoming the working clock", () => {
    const view = projectThread([
      { type: "thread.started", threadId: "th_test", providerThread: { provider: "codex", id: "c" }, model: "gpt-5.6-luna", effort: "medium" },
      { type: "turn.started", threadId: "th_test", turnId: "tu_offset", providerTurn: { provider: "codex", id: "c" }, atMs: 1 },
      { type: "turn.completed", threadId: "th_test", turnId: "tu_offset", status: "completed", durationMs: 240 },
    ]);
    expect(view.turns[0]?.startedAtMs).toBeGreaterThanOrEqual(1_000_000_000_000);
  });
});

describe("copy and clocks", () => {
  it("formats the working clock as m:ss", () => {
    expect(formatElapsedClock(0, 12_000)).toBe("0:12");
    expect(formatWorkedDuration(12_000)).toBe("12 sec");
    expect(formatWorkedDuration(224_000)).toBe("3 min 44 sec");
    expect(workedFor("3 min 44 sec")).toBe("Worked for 3 min 44 sec");
  });

  it("keeps a long duration short: minutes and seconds, or hours and minutes", () => {
    expect(formatWorkedDuration(0)).toBe("0 sec");
    expect(formatWorkedDuration(1_000)).toBe("1 sec");
    expect(formatWorkedDuration(9_000)).toBe("9 sec");
    expect(formatWorkedDuration(60_000)).toBe("1 min");
    expect(formatWorkedDuration(1_599_000)).toBe("26 min 39 sec");
    expect(formatWorkedDuration(3_600_000)).toBe("1 hr");
    expect(formatWorkedDuration(3_729_000)).toBe("1 hr 2 min");
  });

  it("omits a duration that is not a real elapsed time", () => {
    expect(formatElapsedClock(1, 1_700_000_000_000)).toBe("");
    expect(formatElapsedClock(0, 49 * 60 * 60 * 1000)).toBe("");
    expect(formatWorkedDuration(1_700_000_000_000)).toBe("");
    expect(formatElapsedClock(1_700_000_000_000, 1_700_000_012_000)).toBe("0:12");
  });

  it("formats day-aware clocks relative to today", () => {
    const now = Date.UTC(2026, 8, 17, 18, 0, 0);
    expect(formatDayAwareClock(now, now).length).toBeGreaterThan(0);
    expect(formatDayAwareClock(now, now)).not.toMatch(/yesterday/);
    expect(formatDayAwareClock(now - 86_400_000, now)).toMatch(/^yesterday at /);
    expect(formatDayAwareClock(0, now)).toBe("");
  });

  it("builds work-group and footer copy without coding vocabulary", () => {
    expect(workGroupSummary(6, 1)).toBe("Made 6 changes · 1 look");
    expect(changesOnThePlan(3)).toBe("3 changes on the plan");
    const strings = [
      THINKING,
      THINKING_IT_THROUGH,
      WORKED_FOR,
      workedFor("3 min 44 sec"),
      EDIT_FROM_HERE,
      BRING_IT_BACK,
      COPY_LABEL,
      COPY_TO_CLIPBOARD,
      RETRY_LABEL,
      JUMP_TO_LATEST,
      LOAD_EARLIER,
      WAITING_FOR_YOU,
      DRAFT_TAGLINE,
      switchToLabel("Terra"),
      workGroupSummary(6, 1),
      changesOnThePlan(2),
    ];
    for (const text of strings) {
      expect(forbiddenCopy(text)).toBe(false);
    }
  });
});
