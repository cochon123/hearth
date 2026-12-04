import { afterEach, describe, expect, it, vi } from "vitest";
import os from "node:os";
import path from "node:path";
import { HearthAgentHost } from "./host/agent-host";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { isRoom } from "@/core/model/guards";
import { buildSampleHouse } from "@/systems/sample";
import type { AgentEvent } from "./contracts";

const fake = path.join(process.cwd(), "scripts/fake-codex-app-server.mjs");

describe("agent e2e fake server", () => {
  let host: HearthAgentHost | undefined;
  afterEach(async () => {
    await host?.stop();
  });

  it("adds a room through tool calls and records one history entry", async () => {
    const house = buildSampleHouse();
    const roomsBefore = Object.values(house.elements).filter(isRoom).length;
    const executor = new HeadlessExecutor({ model: structuredClone(house) });
    const kitchen = Object.values(executor.model.elements).find(
      (el) => isRoom(el) && /kitchen/i.test(el.name ?? ""),
    );
    expect(kitchen).toBeTruthy();

    const events: AgentEvent[] = [];
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: path.join(os.tmpdir(), `hearth-e2e-${Date.now()}`),
      onEvent: (e) => events.push(e),
    });
    await host.start();

    const orig = host.onEvent.bind(host);
    host.onEvent = (event) => {
      orig(event);
      if (event.type === "tool.call") {
        const args = event.args as { ids?: string[] };
        if (Array.isArray(args?.ids) && args.ids.includes("gf_room_kitchen") && kitchen) {
          args.ids = args.ids.map((id) => (id === "gf_room_kitchen" ? kitchen.id : id));
        }
        void executor.run(event.tool, event.args).then((result) => {
          void host!.handle({ type: "tool.result", callId: event.callId, result });
        });
      }
    };

    await host.handle({
      type: "thread.start",
      threadId: "th_e2e",
      settings: { model: "gpt-5.6-luna", effort: "low" },
      developerInstructions: "test",
    });
    executor.beginTurn("Add a bedroom");
    await host.handle({
      type: "turn.start",
      threadId: "th_e2e",
      turnId: "tu_e2e",
      input: [{ type: "text", text: "Highlight the kitchen, then add a bedroom." }],
      houseContext: "{}",
      settings: { model: "gpt-5.6-luna", effort: "low" },
    });

    await vi.waitFor(() => expect(events.some((e) => e.type === "turn.completed")).toBe(true), {
      timeout: 10_000,
    });
    executor.endTurn();

    const tools = events.filter((e) => e.type === "tool.call");
    expect(tools.some((e) => e.type === "tool.call" && e.tool === "editor_select")).toBe(true);
    expect(tools.some((e) => e.type === "tool.call" && e.tool === "architecture_add_room")).toBe(true);
    expect(tools.some((e) => e.type === "tool.call" && e.tool === "house_validate")).toBe(true);
    expect(Object.values(executor.model.elements).filter(isRoom).length).toBe(roomsBefore + 1);
    expect(executor.history).toHaveLength(1);
    executor.revertLastTurn();
    expect(Object.values(executor.model.elements).filter(isRoom).length).toBe(roomsBefore);
  });
});
