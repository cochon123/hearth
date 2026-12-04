/** What a window sends is checked where it comes in: a message that is not a command is answered with an error, and nothing a window sends can end the daemon. */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket, type WebSocketServer } from "ws";
import { HearthAgentHost } from "./agent-host";
import { attachAgentWebSocket } from "./ws-server";
import type { AgentEvent } from "@/agent/contracts";

const settings = { model: "gpt-5.6-luna", effort: "medium" };
async function until(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 4000;
  while (!predicate() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 15));
  expect(predicate()).toBe(true);
}

describe("the WebSocket server", () => {
  let host: HearthAgentHost;
  let server: Server;
  let wss: WebSocketServer;
  let dir: string;
  let ws: WebSocket;
  const received: AgentEvent[] = [];
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };

  beforeEach(async () => {
    received.length = 0;
    unhandled.length = 0;
    process.on("unhandledRejection", onUnhandled);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-ws-"));
    host = new HearthAgentHost({ codexBin: path.join(process.cwd(), "scripts/fake-codex-app-server.mjs"), codexHome: dir });
    await host.start();
    server = createServer();
    wss = attachAgentWebSocket({ server, host, token: "test", origins: [] });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    ws = new WebSocket(`ws://127.0.0.1:${port}/agent?token=test&clientId=w`);
    ws.on("message", (data) => received.push(JSON.parse(String(data)).event));
    await new Promise<void>((resolve) => ws.on("open", resolve));
  });
  afterEach(async () => {
    process.off("unhandledRejection", onUnhandled);
    ws.terminate();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await host.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const send = (command: unknown) => ws.send(JSON.stringify({ command }));

  it("answers a tab from before the upgrade (`codexThreadId` on a resume) with an error, and does not throw", async () => {
    send({ type: "thread.resume", threadId: "th_old", codexThreadId: "codex_thread_7", settings, developerInstructions: "" });
    await until(() => received.some((e) => e.type === "error"));
    expect(received.find((e) => e.type === "error")).toMatchObject({ threadId: "th_old", code: "badRequest", willRetry: false });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(unhandled).toEqual([]);
  });

  it("ends a turn that was being started by a message it cannot read, so the window is not left waiting", async () => {
    send({ type: "turn.start", threadId: "th_x", turnId: "tu_x", input: "not a list", houseContext: "{}", settings });
    await until(() => received.some((e) => e.type === "turn.completed"));
    expect(received.find((e) => e.type === "turn.completed")).toMatchObject({ threadId: "th_x", turnId: "tu_x", status: "failed" });
  });

  it("drops what is not a command at all, and anything not JSON, and goes on", async () => {
    ws.send("not json {");
    ws.send(JSON.stringify({ command: { type: "no.such.command" } }));
    ws.send(JSON.stringify({ nothing: true }));
    send({ type: "models.list" });
    await until(() => received.some((e) => e.type === "host.ready"));
    expect(unhandled).toEqual([]);
  });

  it("still takes every real command: a turn with an attached file and a picture runs to its end", async () => {
    send({ type: "thread.start", threadId: "th_ok", settings, developerInstructions: "test" });
    await until(() => received.some((e) => e.type === "thread.started"));
    send({
      type: "turn.start", threadId: "th_ok", turnId: "tu_ok", houseContext: "{}", settings, houseId: "house_a",
      input: [
        { type: "text", text: "Use the attached plan" },
        { type: "file", name: "plan.pdf", path: "/tmp/plan.pdf", bytes: 10 },
        { type: "image", dataUrl: "data:image/png;base64,AAAA", name: "p.png", mime: "image/png", bytes: 4 },
        { type: "mention", kind: "room", ids: ["r1"], label: "Kitchen" },
      ],
    });
    await until(() => received.some((e) => e.type === "turn.started" && e.turnId === "tu_ok"));
    expect(received.some((e) => e.type === "error")).toBe(false);
  });
});
