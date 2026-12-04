import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket, type WebSocketServer } from "ws";
import { HearthAgentHost } from "./host/agent-host";
import { attachAgentWebSocket } from "./host/ws-server";
import { AgentClient, type AgentSocket } from "./client/agent-client";
import { ThreadSession } from "./client/thread-session";
import { createMemoryLog } from "./client/thread-log";
import type { AgentEvent } from "./contracts";

const settings = { model: "gpt-5.6-luna", effort: "medium" };

async function until(predicate: () => boolean, ms = 6000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 20));
  expect(predicate()).toBe(true);
}

/** One AI turn that takes a while: a step at once, and its last step and its end 700 ms later. */
const SCENARIO = {
  authenticated: true,
  onTurnStart: [
    { delayMs: 10, notification: { method: "item/completed", params: { item: { type: "agentMessage", id: "m1", text: "Looking at the kitchen.", phase: "commentary" } } } },
    { delayMs: 700, notification: { method: "item/completed", params: { item: { type: "agentMessage", id: "m2", text: "Added the bedroom.", phase: "final_answer" } } } },
    { delayMs: 750, notification: { method: "turn/completed", params: { turn: { status: "completed", durationMs: 750, error: null, items: [] } } } },
  ],
};

describe("a window that reloads in the middle of a turn", () => {
  let host: HearthAgentHost;
  let server: Server;
  let wss: WebSocketServer;
  let dir: string;
  let previous: string | undefined;
  const clients: AgentClient[] = [];

  beforeEach(async () => {
    previous = process.env.HEARTH_FAKE_SCENARIO;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-reload-"));
    fs.writeFileSync(path.join(dir, "scenario.json"), JSON.stringify(SCENARIO));
    process.env.HEARTH_FAKE_SCENARIO = path.join(dir, "scenario.json");
    host = new HearthAgentHost({
      codexBin: path.join(process.cwd(), "scripts/fake-codex-app-server.mjs"),
      codexHome: dir,
      journalDir: path.join(dir, "journal"),
    });
    await host.start();
    server = createServer();
    wss = attachAgentWebSocket({ server, host, token: "test", origins: [] });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterEach(async () => {
    for (const client of clients.splice(0)) client.close();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await host.stop();
    if (previous === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
    else process.env.HEARTH_FAKE_SCENARIO = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function window(houseId: string, threadId: string) {
    const client = new AgentClient({ socketFactory: (url) => new WebSocket(url) as unknown as AgentSocket, heartbeatMs: 0, backoffMs: [50] });
    clients.push(client);
    const log = createMemoryLog(houseId);
    const session = new ThreadSession({
      threadId, client, log,
      getSettings: () => settings, getDeveloperInstructions: () => "test", getHouseContext: () => "{}",
      responseTimeoutMs: 0,
    });
    // (the chat's hook does this in the studio: events the client hears go to the conversation's session)
    client.onEvent((event) => session.pushEvent(event));
    const port = (server.address() as { port: number }).port;
    client.connect({ url: `ws://127.0.0.1:${port}/agent`, token: "test" });
    return { client, session, log };
  }
  const itemTexts = (events: readonly AgentEvent[]) =>
    events.flatMap((e) => (e.type === "item.completed" && e.item.type === "agentMessage" ? [e.item.text] : []));

  it("is shown the step it missed and how the turn ended, not 'lost its connection'", async () => {
    // the window the turn was started from: it sees the first step, then the page is reloaded
    const first = window("reload-a", "th_reload");
    await first.session.hydrate();
    await first.session.send([{ type: "text", text: "Add a bedroom next to the kitchen" }], "tu_reload");
    await until(() => itemTexts(first.session.state().events).includes("Looking at the kitchen."));
    first.client.close();
    expect(itemTexts(first.session.state().events)).toEqual(["Looking at the kitchen."]);
    // the turn goes on with no window, and ends
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const journal = (await host.readJournal("th_reload")).entries;
    expect(journal.find((e) => e.event.type === "turn.completed")!.event).toMatchObject({ type: "turn.completed", status: "completed" });

    // the page comes back: a new client and session over what the first one saved
    const second = window("reload-a", "th_reload");
    await second.session.hydrate();
    await until(() => itemTexts(second.session.state().events).includes("Added the bedroom."));
    const events = second.session.state().events;
    expect(itemTexts(events)).toEqual(["Looking at the kitchen.", "Added the bedroom."]);
    const completed = events.filter((e) => e.type === "turn.completed");
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ turnId: "tu_reload", status: "completed" });
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(second.session.state().view.running).toBe(false);
    // what it saved carries the journal place, so the next catch-up starts after it
    const saved = await second.log.readAll("th_reload");
    expect(saved.map((line) => line.event.journalSeq).filter((seq) => seq !== undefined).length).toBeGreaterThan(2);
  }, 20_000);

  it("is shown a turn still running, and then its end as it happens", async () => {
    const first = window("reload-b", "th_running");
    await first.session.hydrate();
    await first.session.send([{ type: "text", text: "Add a bedroom" }], "tu_running");
    await until(() => itemTexts(first.session.state().events).includes("Looking at the kitchen."));
    first.client.close();

    const second = window("reload-b", "th_running");
    await second.session.hydrate();
    expect(itemTexts(second.session.state().events)).toContain("Looking at the kitchen.");
    expect(second.session.state().view.running).toBe(true);
    await until(() => !second.session.state().view.running);
    expect(itemTexts(second.session.state().events)).toEqual(["Looking at the kitchen.", "Added the bedroom."]);
    expect(second.session.state().events.filter((e) => e.type === "turn.completed")).toHaveLength(1);
  }, 20_000);

  it("is told so, once, when the app was closed on a turn: the next run of the host ends it as interrupted", async () => {
    const first = window("reload-c", "th_closed");
    await first.session.hydrate();
    await first.session.send([{ type: "text", text: "Add a bedroom" }], "tu_closed");
    await until(() => itemTexts(first.session.state().events).includes("Looking at the kitchen."));
    first.client.close();
    // the app quits mid-turn
    await host.stop();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    // and starts again, with the same folder
    host = new HearthAgentHost({
      codexBin: path.join(process.cwd(), "scripts/fake-codex-app-server.mjs"),
      codexHome: dir,
      journalDir: path.join(dir, "journal"),
    });
    await host.start();
    server = createServer();
    wss = attachAgentWebSocket({ server, host, token: "test", origins: [] });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));

    const second = window("reload-c", "th_closed");
    await second.session.hydrate();
    await until(() => second.session.state().events.some((e) => e.type === "turn.completed"));
    const completed = second.session.state().events.filter((e) => e.type === "turn.completed");
    expect(completed).toHaveLength(1);
    expect(completed[0]).toMatchObject({ turnId: "tu_closed", status: "interrupted", error: { code: "closed" } });
    expect(second.session.state().view.running).toBe(false);
  }, 20_000);
});
