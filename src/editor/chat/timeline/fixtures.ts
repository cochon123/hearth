import type { AgentEvent, AgentItem, ToolResult } from "@/agent/contracts";

const THREAD = "th_test";

function at(ms: number): number {
  return 1_700_000_000_000 + ms;
}

export function bedroomTurnEvents(turn = "tu_bedroom"): AgentEvent[] {
  const addResult: ToolResult = {
    ok: true,
    text: "Added Bedroom 2 · 12 m²",
    effect: { addedIds: ["room_b2"] },
  };
  const lookResult: ToolResult = {
    ok: true,
    text: "Looking at the kitchen",
    effect: { selectedIds: ["room_k1"] },
  };
  return [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
    { type: "turn.started", threadId: THREAD, turnId: turn, providerTurn: { provider: "codex", id: "c_turn" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: turn,
      atMs: at(10),
      item: {
        type: "userMessage",
        id: "user_1",
        parts: [{ type: "text", text: "Add a bedroom next to the kitchen" }],
      },
    },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: turn,
      atMs: at(20),
      item: { type: "reasoning", id: "reason_1", summary: [], content: [] },
    },
    {
      type: "item.delta",
      threadId: THREAD,
      turnId: turn,
      itemId: "reason_1",
      stream: "reasoningSummary",
      delta: "Placing a new bedroom beside the kitchen",
    },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(40),
      item: {
        type: "reasoning",
        id: "reason_1",
        summary: ["Placing a new bedroom beside the kitchen"],
        content: ["Keep the kitchen on the south wall."],
      },
    },
    {
      type: "tool.call",
      threadId: THREAD,
      turnId: turn,
      callId: "call_look",
      itemId: "tool_look",
      tool: "editor_select",
      args: { ids: ["room_k1"] },
    },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(50),
      item: {
        type: "toolCall",
        id: "tool_look",
        callId: "call_look",
        tool: "editor_select",
        args: { ids: ["room_k1"] },
        status: "done",
        result: lookResult,
        startedAtMs: at(45),
        completedAtMs: at(50),
      },
    },
    {
      type: "tool.call",
      threadId: THREAD,
      turnId: turn,
      callId: "call_add",
      itemId: "tool_add",
      tool: "architecture_add_room",
      args: { name: "Bedroom 2" },
    },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(80),
      item: {
        type: "toolCall",
        id: "tool_add",
        callId: "call_add",
        tool: "architecture_add_room",
        args: { name: "Bedroom 2" },
        status: "done",
        result: addResult,
        startedAtMs: at(55),
        completedAtMs: at(80),
      },
    },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: turn,
      atMs: at(90),
      item: { type: "agentMessage", id: "asst_1", text: "" },
    },
    {
      type: "item.delta",
      threadId: THREAD,
      turnId: turn,
      itemId: "asst_1",
      stream: "text",
      delta: "Added a bedroom beside the kitchen.",
    },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(120),
      item: { type: "agentMessage", id: "asst_1", text: "Added a bedroom beside the kitchen." },
    },
    {
      type: "turn.completed",
      threadId: THREAD,
      turnId: turn,
      status: "completed",
      durationMs: 12_000,
    },
  ];
}

/** Think → look → think → change → mid reply → think → look → final reply. */
export function interleavedWorkEvents(turn = "tu_chrono"): AgentEvent[] {
  const lookAt = (id: string, room: string, t: number): AgentEvent => ({
    type: "item.completed",
    threadId: THREAD,
    turnId: turn,
    atMs: at(t),
    item: {
      type: "toolCall",
      id,
      callId: `call_${id}`,
      tool: "editor_select",
      args: { ids: [room] },
      status: "done",
      result: { ok: true, text: `Looking at ${room}`, effect: { selectedIds: [room] } },
      startedAtMs: at(t - 5),
      completedAtMs: at(t),
    },
  });
  const thought = (id: string, summary: string, t: number): AgentEvent => ({
    type: "item.completed",
    threadId: THREAD,
    turnId: turn,
    atMs: at(t),
    item: { type: "reasoning", id, summary: [summary], content: [] },
  });
  const said = (id: string, text: string, t: number): AgentEvent => ({
    type: "item.completed",
    threadId: THREAD,
    turnId: turn,
    atMs: at(t),
    item: { type: "agentMessage", id, text },
  });
  return [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
    { type: "turn.started", threadId: THREAD, turnId: turn, providerTurn: { provider: "codex", id: "c_chrono" }, atMs: at(0) },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(10),
      item: {
        type: "userMessage",
        id: "user_chrono",
        parts: [{ type: "text", text: "Light the kitchen and add a thermostat" }],
      },
    },
    thought("reason_light", "Planning the lighting", 20),
    lookAt("tool_look_kitchen", "room_kitchen", 40),
    thought("reason_thermo", "Planning a thermostat", 50),
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(80),
      item: {
        type: "toolCall",
        id: "tool_add_thermo",
        callId: "call_add_thermo",
        tool: "architecture_add_room",
        args: { name: "Thermostat nook" },
        status: "done",
        result: {
          ok: true,
          text: "Added a thermostat nook",
          effect: { addedIds: ["room_thermo"] },
        },
        startedAtMs: at(60),
        completedAtMs: at(80),
      },
    },
    said("asst_mid", "I'll place the thermostat next.", 90),
    thought("reason_view", "Setting the view", 100),
    lookAt("tool_look_nook", "room_thermo", 110),
    said("asst_final", "Lights and a thermostat are in.", 120),
    {
      type: "turn.completed",
      threadId: THREAD,
      turnId: turn,
      status: "completed",
      durationMs: 18_000,
    },
  ];
}

export function missingRoomLookupEvents(turn = "tu_missing"): AgentEvent[] {
  const ids = ["room_upper_west", "room_upper_galleria"] as const;
  const events: AgentEvent[] = [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
    { type: "turn.started", threadId: THREAD, turnId: turn, providerTurn: { provider: "codex", id: "c_miss" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: turn,
      atMs: at(10),
      item: { type: "userMessage", id: "user_miss", parts: [{ type: "text", text: "Open the upper rooms" }] },
    },
  ];
  ids.forEach((id, index) => {
    const t = 40 + index * 30;
    events.push(
      {
        type: "tool.call",
        threadId: THREAD,
        turnId: turn,
        callId: `call_${id}`,
        itemId: `tool_${id}`,
        tool: "house_get_element",
        args: { id },
      },
      {
        type: "item.completed",
        threadId: THREAD,
        turnId: turn,
        atMs: at(t),
        item: {
          type: "toolCall",
          id: `tool_${id}`,
          callId: `call_${id}`,
          tool: "house_get_element",
          args: { id },
          status: "done",
          result: { ok: false, text: "That item is not on the plan." },
          startedAtMs: at(t - 10),
          completedAtMs: at(t),
        },
      },
    );
  });
  events.push({
    type: "turn.completed",
    threadId: THREAD,
    turnId: turn,
    status: "completed",
    durationMs: 8_000,
  });
  return events;
}

export function liveWorkingEvents(): AgentEvent[] {
  return [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "low" },
    { type: "turn.started", threadId: THREAD, turnId: "tu_live", providerTurn: { provider: "codex", id: "c_live" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: "tu_live",
      atMs: at(5),
      item: { type: "userMessage", id: "user_live", parts: [{ type: "text", text: "Open the kitchen" }] },
    },
    {
      type: "tool.call",
      threadId: THREAD,
      turnId: "tu_live",
      callId: "call_live",
      itemId: "tool_live",
      tool: "architecture_add_wall",
      args: { name: "kitchen opening" },
    },
  ];
}

export function liveThinkingEvents(): AgentEvent[] {
  return liveWorkingEvents().filter((event) => event.type !== "tool.call");
}

export function liveRepeatedLooksEvents(): AgentEvent[] {
  const turn = "tu_looks";
  const events: AgentEvent[] = [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "low" },
    { type: "turn.started", threadId: THREAD, turnId: turn, providerTurn: { provider: "codex", id: "c_looks" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: turn,
      atMs: at(5),
      item: { type: "userMessage", id: "user_looks", parts: [{ type: "text", text: "Walk the rooms" }] },
    },
  ];
  const rooms = ["kitchen", "bedroom", "bath"] as const;
  rooms.forEach((name, index) => {
    const t = 20 + index * 20;
    events.push(
      {
        type: "tool.call",
        threadId: THREAD,
        turnId: turn,
        callId: `call_look_${name}`,
        itemId: `tool_look_${name}`,
        tool: "editor_select",
        args: { ids: [`room_${name}`] },
      },
      {
        type: "item.completed",
        threadId: THREAD,
        turnId: turn,
        atMs: at(t),
        item: {
          type: "toolCall",
          id: `tool_look_${name}`,
          callId: `call_look_${name}`,
          tool: "editor_select",
          args: { ids: [`room_${name}`] },
          status: "done",
          result: { ok: true, text: `Looking at ${name}`, effect: { selectedIds: [`room_${name}`] } },
          startedAtMs: at(t - 8),
          completedAtMs: at(t),
        },
      },
    );
  });
  events.push({
    type: "tool.call",
    threadId: THREAD,
    turnId: turn,
    callId: "call_look_living",
    itemId: "tool_look_living",
    tool: "editor_select",
    args: { ids: ["room_living"] },
  });
  return events;
}

export function liveLooksThenReplyEvents(): AgentEvent[] {
  const turn = "tu_split";
  return [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "low" },
    { type: "turn.started", threadId: THREAD, turnId: turn, providerTurn: { provider: "codex", id: "c_split" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: turn,
      atMs: at(5),
      item: { type: "userMessage", id: "user_split", parts: [{ type: "text", text: "Check the kitchen then open it" }] },
    },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(20),
      item: {
        type: "toolCall",
        id: "tool_look_k",
        callId: "call_look_k",
        tool: "editor_select",
        args: { ids: ["room_k1"] },
        status: "done",
        result: { ok: true, text: "Looking at the kitchen", effect: { selectedIds: ["room_k1"] } },
        startedAtMs: at(12),
        completedAtMs: at(20),
      },
    },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(28),
      item: {
        type: "toolCall",
        id: "tool_look_bath",
        callId: "call_look_bath",
        tool: "editor_select",
        args: { ids: ["room_bath"] },
        status: "done",
        result: { ok: true, text: "Looking at the bath", effect: { selectedIds: ["room_bath"] } },
        startedAtMs: at(22),
        completedAtMs: at(28),
      },
    },
    {
      type: "item.completed",
      threadId: THREAD,
      turnId: turn,
      atMs: at(40),
      item: { type: "agentMessage", id: "asst_split", text: "Opening the kitchen next." },
    },
    {
      type: "tool.call",
      threadId: THREAD,
      turnId: turn,
      callId: "call_open",
      itemId: "tool_open",
      tool: "architecture_add_wall",
      args: { name: "kitchen opening" },
    },
  ];
}

export function questionEvents(): AgentEvent[] {
  const item: Extract<AgentItem, { type: "question" }> = {
    type: "question",
    id: "q1",
    isBlocking: true,
    questions: [
      {
        id: "which-side",
        header: "Placement",
        question: "Which side of the kitchen should the bedroom sit on?",
        options: [
          { label: "East", description: "Toward the garden" },
          { label: "West", description: "Toward the road" },
        ],
      },
    ],
  };
  return [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "medium" },
    { type: "turn.started", threadId: THREAD, turnId: "tu_q", providerTurn: { provider: "codex", id: "c_q" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: "tu_q",
      atMs: at(5),
      item: { type: "userMessage", id: "user_q", parts: [{ type: "text", text: "Add a bedroom" }] },
    },
    { type: "question.asked", threadId: THREAD, turnId: "tu_q", requestId: "req_q", item },
  ];
}

export function commandExecutionEvents(): AgentEvent[] {
  return [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "low" },
    { type: "turn.started", threadId: THREAD, turnId: "tu_cmd", providerTurn: { provider: "codex", id: "c_cmd" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: "tu_cmd",
      atMs: at(5),
      item: { type: "userMessage", id: "user_cmd", parts: [{ type: "text", text: "Keep going" }] },
    },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: "tu_cmd",
      atMs: at(8),
      item: { type: "other", id: "cmd_1", providerType: "commandExecution" },
    },
  ];
}

export function streamingAssistantEvents(): AgentEvent[] {
  return [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_1" }, model: "gpt-5.6-luna", effort: "low" },
    { type: "turn.started", threadId: THREAD, turnId: "tu_stream", providerTurn: { provider: "codex", id: "c_s" }, atMs: at(0) },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: "tu_stream",
      atMs: at(5),
      item: { type: "userMessage", id: "user_s", parts: [{ type: "text", text: "Describe the porch" }] },
    },
    {
      type: "item.started",
      threadId: THREAD,
      turnId: "tu_stream",
      atMs: at(8),
      item: { type: "agentMessage", id: "asst_s", text: "" },
    },
    {
      type: "item.delta",
      threadId: THREAD,
      turnId: "tu_stream",
      itemId: "asst_s",
      stream: "text",
      delta: "A south porch ",
    },
    {
      type: "item.delta",
      threadId: THREAD,
      turnId: "tu_stream",
      itemId: "asst_s",
      stream: "text",
      delta: "catches the afternoon light.",
    },
  ];
}

export function syntheticLongThread(turnCount = 60): AgentEvent[] {
  const events: AgentEvent[] = [
    { type: "thread.started", threadId: THREAD, providerThread: { provider: "codex", id: "codex_long" }, model: "gpt-5.6-luna", effort: "low" },
  ];
  for (let i = 0; i < turnCount; i += 1) {
    const turnId = `tu_${String(i).padStart(3, "0")}`;
    const t = i * 20_000;
    events.push(
      { type: "turn.started", threadId: THREAD, turnId, providerTurn: { provider: "codex", id: `c_${i}` }, atMs: at(t) },
      {
        type: "item.started",
        threadId: THREAD,
        turnId,
        atMs: at(t + 10),
        item: {
          type: "userMessage",
          id: `user_${i}`,
          parts: [{ type: "text", text: `Step ${i + 1}: nudge the plan` }],
        },
      },
      {
        type: "item.completed",
        threadId: THREAD,
        turnId,
        atMs: at(t + 20),
        item: {
          type: "toolCall",
          id: `tool_${i}_look`,
          callId: `call_${i}_look`,
          tool: "editor_focus",
          args: { ids: [`room_${i}`] },
          status: "done",
          result: { ok: true, text: "Showing it on the plan", effect: { focusIds: [`room_${i}`] } },
          startedAtMs: at(t + 15),
          completedAtMs: at(t + 20),
        },
      },
      {
        type: "item.completed",
        threadId: THREAD,
        turnId,
        atMs: at(t + 30),
        item: {
          type: "toolCall",
          id: `tool_${i}_add`,
          callId: `call_${i}_add`,
          tool: "architecture_add_wall",
          args: { name: `wall ${i}` },
          status: "done",
          result: { ok: true, text: `Added wall ${i}`, effect: { addedIds: [`wall_${i}`] } },
          startedAtMs: at(t + 22),
          completedAtMs: at(t + 30),
        },
      },
      {
        type: "item.completed",
        threadId: THREAD,
        turnId,
        atMs: at(t + 40),
        item: { type: "agentMessage", id: `asst_${i}`, text: `Adjusted step ${i + 1}.` },
      },
      {
        type: "turn.completed",
        threadId: THREAD,
        turnId,
        status: "completed",
        durationMs: 4_000 + i * 10,
      },
    );
  }
  return events;
}

export function truncatedHistoryEvents(): AgentEvent[] {
  return bedroomTurnEvents("tu_later").filter((event) => event.type !== "thread.started");
}
