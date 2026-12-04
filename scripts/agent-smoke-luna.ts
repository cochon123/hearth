/**
 * Live smoke used by scripts/agent-smoke-luna.mjs (HEARTH_LIVE_CODEX=1).
 */
import { HearthAgentHost } from "../src/agent/host/agent-host";
import { HeadlessExecutor } from "../packages/engine/src/agent/executor/headless-executor";
import { buildDeveloperInstructions, buildHouseContext } from "../src/agent/prompt";
import { isRoom } from "../packages/engine/src/core/model/guards";
import { buildSampleHouse } from "../packages/engine/src/systems/sample";
import type { AgentEvent } from "../src/agent/contracts";

const house = buildSampleHouse();
const roomsBefore = Object.values(house.elements).filter(isRoom).length;
const executor = new HeadlessExecutor({ model: house });
const kitchen = Object.values(house.elements).find((el) => isRoom(el) && /kitchen/i.test(el.name ?? ""));
if (!kitchen) {
  console.error("sample house has no kitchen");
  process.exit(1);
}

const events: AgentEvent[] = [];
const host = new HearthAgentHost({
  record: process.env.HEARTH_AGENT_RECORD === "1",
  onEvent: (e) => {
    events.push(e);
    if (e.type === "error") console.error("error", e.message, e.code);
    if (e.type === "tool.call") {
      void executor.run(e.tool, e.args).then((result) => {
        void host.handle({ type: "tool.result", callId: e.callId, result });
      });
    }
  },
});

await host.start();
await host.handle({
  type: "thread.start",
  threadId: "th_smoke",
  settings: { model: "gpt-5.6-luna", effort: "low" },
  developerInstructions: buildDeveloperInstructions(),
});
executor.beginTurn("Add a bedroom");
await host.handle({
  type: "turn.start",
  threadId: "th_smoke",
  turnId: "tu_smoke",
  input: [
    {
      type: "text",
      text: "Highlight the kitchen, then add a 3 m × 4 m bedroom next to it, then check the plan",
    },
  ],
  houseContext: buildHouseContext(executor.model, {
    levelId: executor.levelId,
    selection: executor.selected,
  }),
  settings: { model: "gpt-5.6-luna", effort: "low" },
});

const deadline = Date.now() + 180_000;
while (Date.now() < deadline && !events.some((e) => e.type === "turn.completed")) {
  await new Promise((r) => setTimeout(r, 250));
}
await host.stop();

const tools = events.filter((e) => e.type === "tool.call");
const selects = tools.filter((e) => e.type === "tool.call" && e.tool === "editor_select");
const rooms = tools.filter((e) => e.type === "tool.call" && e.tool === "architecture_add_room");
const validates = tools.filter((e) => e.type === "tool.call" && e.tool === "house_validate");
const completed = events.find((e) => e.type === "turn.completed");

const kitchenSelected = selects.some((e) => {
  if (e.type !== "tool.call") return false;
  const ids = (e.args as { ids?: string[] })?.ids ?? [];
  return ids.includes(kitchen.id) || ids.some((id) => /kitchen/i.test(id));
});

const roomsAfter = Object.values(executor.model.elements).filter(isRoom).length;
const usage = completed?.type === "turn.completed" && completed.error?.code === "usageLimitExceeded";

if (usage) {
  console.log("usageLimitExceeded — recording the attempt, not failing the live gate");
  process.exit(0);
}
if (!kitchenSelected) {
  console.error("expected editor_select on the kitchen", selects);
  process.exit(1);
}
if (rooms.length < 1) {
  console.error("expected architecture_add_room", tools);
  process.exit(1);
}
if (validates.length < 1) {
  console.error("expected house_validate", tools);
  process.exit(1);
}
if (roomsAfter < roomsBefore + 1) {
  console.error("expected one more room", roomsBefore, roomsAfter);
  process.exit(1);
}
console.log("ok: kitchen highlighted, bedroom added, plan checked");
process.exit(0);
