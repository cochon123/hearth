import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket, type WebSocketServer } from "ws";
import { HearthAgentHost } from "./agent-host";
import { attachAgentWebSocket } from "./ws-server";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";

const settings = { model: "gpt-5.6-luna", effort: "low" as const };
const start = (houseId: string, threadId: string, turnId: string): AgentCommand => ({
  type: "turn.start", houseId, threadId, turnId, settings,
  input: [{ type: "text", text: "Inspect this house" }], houseContext: "{}",
});
async function until(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(predicate()).toBe(true);
}

describe("house access isolation", () => {
  let host: HearthAgentHost;
  let server: Server | undefined;
  let wss: WebSocketServer | undefined;
  const sockets: WebSocket[] = [];
  let previous: string | undefined;
  let dir: string;
  const events: AgentEvent[] = [];
  beforeEach(async () => {
    events.length = 0;
    previous = process.env.HEARTH_FAKE_SCENARIO;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-access-"));
    const scenario = path.join(dir, "scenario.json");
    fs.writeFileSync(scenario, JSON.stringify({ authenticated: true, models: [], onTurnStart: [], finishOnInterrupt: true }));
    process.env.HEARTH_FAKE_SCENARIO = scenario;
    host = new HearthAgentHost({ codexBin: path.join(process.cwd(), "scripts/fake-codex-app-server.mjs"), codexHome: dir,
      mcp: { port: () => 4712 }, onEvent: (event) => events.push(event) });
    await host.start();
    await Promise.all(["a", "b", "c"].map((threadId) => host.handle({ type: "thread.start", threadId, settings, developerInstructions: "test" })));
  });
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.terminate();
    await new Promise<void>((resolve) => wss ? wss.close(() => resolve()) : resolve());
    wss = undefined;
    await new Promise<void>((resolve) => server ? server.close(() => resolve()) : resolve());
    server = undefined;
    await host.stop();
    if (previous === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
    else process.env.HEARTH_FAKE_SCENARIO = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("runs different houses together, rejects a second pass on the same house, and stops only its owner", async () => {
    await Promise.all([host.handle(start("house-a", "a", "ta")), host.handle(start("house-b", "b", "tb"))]);
    expect(events.filter((event) => event.type === "turn.started")).toEqual(expect.arrayContaining([
      expect.objectContaining({ threadId: "a", turnId: "ta", houseId: "house-a" }),
      expect.objectContaining({ threadId: "b", turnId: "tb", houseId: "house-b" }),
    ]));
    await host.handle(start("house-a", "c", "tc"));
    expect(events).toContainEqual(expect.objectContaining({ type: "turn.completed", turnId: "tc", status: "failed" }));
    await host.handle({ type: "models.list" });
    expect(events.at(-1)).toMatchObject({ type: "host.ready", activeTurns: [
      { threadId: "a", turnId: "ta", houseId: "house-a" }, { threadId: "b", turnId: "tb", houseId: "house-b" },
    ] });
    // what a program is given is a grant for its own conversation and turn; the call is run for that conversation's running turn, and for no other
    const grantFor = (threadId: string, turnId?: string) => host.authorizeTools(host.grantTools(threadId, turnId)!.token)!;
    expect(host.grantTools("b", "tb")!.url).toBe("http://127.0.0.1:4712/mcp");
    expect((await host.invokeHouseTool("house_inspect", {}, grantFor("c", "tc"))).ok).toBe(false);
    expect((await host.invokeHouseTool("house_inspect", {}, grantFor("b", "ta"))).ok).toBe(false);
    // a grant made for a house is not good on another
    const onB = host.authorizeTools(host.grantTools("b", "tb")!.token)!;
    expect(onB.houseId).toBe("house-b");
    const original = host.onEvent.bind(host);
    host.onEvent = (event) => {
      original(event);
      if (event.type === "tool.call") void host.handle({ type: "tool.result", callId: event.callId, result: { ok: true, text: event.threadId } });
    };
    expect(await host.invokeHouseTool("house_inspect", {}, grantFor("a", "ta"))).toMatchObject({ ok: true, text: "a" });
    await host.handle({ type: "turn.interrupt", threadId: "a", turnId: "ta" });
    expect(events.some((event) => event.type === "turn.completed" && event.turnId === "tb")).toBe(false);
    expect(await host.invokeHouseTool("house_inspect", {}, grantFor("b", "tb"))).toMatchObject({ ok: true, text: "b" });
    await host.handle({ type: "models.list" });
    expect(events.at(-1)).toMatchObject({ activeTurns: [{ threadId: "b", turnId: "tb", houseId: "house-b" }] });
  });

  it("keeps deltas from concurrent design passes separate on the same connection", async () => {
    server = createServer();
    wss = attachAgentWebSocket({ server, host, token: "test", origins: [] });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    async function connect(id: string) {
      const received: AgentEvent[] = [];
      const ws = new WebSocket(`ws://127.0.0.1:${port}/agent?token=test&clientId=${id}`);
      sockets.push(ws);
      ws.on("message", (data) => received.push(JSON.parse(String(data)).event));
      await new Promise<void>((resolve) => ws.on("open", resolve));
      return { ws, received };
    }
    const a = await connect("window-a");
    a.ws.send(JSON.stringify({ command: start("house-a", "a", "ta") }));
    await until(() => events.some((event) => event.type === "turn.started" && event.turnId === "ta"));
    const b = await connect("window-b");
    b.ws.send(JSON.stringify({ command: start("house-b", "b", "tb") }));
    await until(() => events.some((event) => event.type === "turn.started" && event.turnId === "tb"));
    host.onEvent({ type: "item.delta", threadId: "a", turnId: "ta", itemId: "shared-id", stream: "text", delta: "A" });
    host.onEvent({ type: "item.delta", threadId: "b", turnId: "tb", itemId: "shared-id", stream: "text", delta: "B" });
    await until(() => a.received.filter((event) => event.type === "item.delta").length === 2);
    expect(a.received.filter((event) => event.type === "item.delta")).toEqual(expect.arrayContaining([
      expect.objectContaining({ threadId: "a", delta: "A" }), expect.objectContaining({ threadId: "b", delta: "B" }),
    ]));
  });
});
