// The house tools a design partner's program reaches over /mcp: with a grant for one conversation and turn, never with the daemon's token.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { HearthAgentHost } from "@/agent/host/agent-host";
import type { AgentEvent } from "@/agent/contracts";
import { listenDaemon, waitForDaemon, type StartedDaemon } from "./serve";

const token = "unit-test-daemon-token";
const settings = { model: "gpt-5.6-luna", effort: "low" as const };

function post(port: number, authorization: string | undefined, body: unknown): Promise<{ status: number; body: string }> {
  const raw = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(raw), ...(authorization ? { authorization } : {}) } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end(raw);
  });
}
const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "house_inspect", arguments: {} } };
const until = async (predicate: () => boolean) => {
  const deadline = Date.now() + 4000;
  while (!predicate() && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
  expect(predicate()).toBe(true);
};

describe("/mcp", () => {
  let daemon: StartedDaemon;
  let host: HearthAgentHost;
  let dir: string;
  let previous: string | undefined;
  const events: AgentEvent[] = [];

  beforeEach(async () => {
    events.length = 0;
    previous = process.env.HEARTH_FAKE_SCENARIO;
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-mcp-grants-"));
    const scenario = path.join(dir, "scenario.json");
    fs.writeFileSync(scenario, JSON.stringify({ authenticated: true, models: [], onTurnStart: [], finishOnInterrupt: true }));
    process.env.HEARTH_FAKE_SCENARIO = scenario;
    daemon = await waitForDaemon(listenDaemon({ port: 0, token, origins: ["http://127.0.0.1:4711"], silent: true, persistSession: false, agent: false, withoutHousesForTests: true }));
    host = new HearthAgentHost({ codexBin: path.join(process.cwd(), "scripts/fake-codex-app-server.mjs"), codexHome: dir, mcp: { port: () => daemon.port }, onEvent: (event) => events.push(event) });
    await host.start();
    daemon.setAgentHost?.(host);
    // a window answers the host's request for a tool
    const original = host.onEvent.bind(host);
    host.onEvent = (event) => {
      original(event);
      if (event.type === "tool.call") void host.handle({ type: "tool.result", callId: event.callId, result: { ok: true, text: `ran for ${event.threadId}/${event.turnId}` } });
    };
    for (const threadId of ["a", "b"]) await host.handle({ type: "thread.start", threadId, settings, developerInstructions: "test" });
    await host.handle({ type: "turn.start", threadId: "a", turnId: "ta", houseId: "house-a", settings, input: [{ type: "text", text: "go" }], houseContext: "{}" });
    await host.handle({ type: "turn.start", threadId: "b", turnId: "tb", houseId: "house-b", settings, input: [{ type: "text", text: "go" }], houseContext: "{}" });
    await until(() => events.some((e) => e.type === "turn.started" && e.turnId === "tb"));
  });
  afterEach(async () => {
    await host.stop();
    await new Promise<void>((resolve) => daemon.server.close(() => resolve()));
    if (previous === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
    else process.env.HEARTH_FAKE_SCENARIO = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("does not open for the daemon's own token, or for no token, or for a made-up one, and answers in JSON-RPC with the request's own id and plain words", async () => {
    for (const authorization of [`Bearer ${token}`, undefined, "Bearer hmcp_made-up", "Bearer "]) {
      const refused = await post(daemon.port, authorization, { ...call, id: 41 });
      expect(refused.status).toBe(401);
      expect(JSON.parse(refused.body)).toEqual({ jsonrpc: "2.0", id: 41, error: { code: -32000, message: expect.stringMatching(/not allowed/) } });
    }
    // a batch gets one answer for each request that has an id
    const batch = await post(daemon.port, undefined, [{ ...call, id: "a" }, { jsonrpc: "2.0", method: "notifications/initialized" }, { ...call, id: 7 }]);
    expect((JSON.parse(batch.body) as { id: unknown }[]).map((reply) => reply.id)).toEqual(["a", 7]);
    // a body that cannot be read is answered with no id, still in JSON-RPC
    const garbage = await post(daemon.port, undefined, 42);
    expect(JSON.parse(garbage.body)).toMatchObject({ jsonrpc: "2.0", id: null, error: { message: expect.any(String) } });
  });

  it("answers in JSON-RPC, with the request's id, that Hearth is not ready, where there is no host", async () => {
    daemon.setAgentHost?.(undefined);
    const refused = await post(daemon.port, `Bearer ${host.grantTools("a", "ta")!.token}`, { ...call, id: 9 });
    expect(refused.status).toBe(503);
    expect(JSON.parse(refused.body)).toMatchObject({ jsonrpc: "2.0", id: 9, error: { message: expect.stringMatching(/not ready/) } });
  });

  it("ends a conversation's grant when its session is dropped (the conversation is deleted), not before and not while a turn is running on it", async () => {
    // a conversation with an ACP session: the host's ACP adapter holds it
    const conversations = (host as unknown as { acp: { conversations: Map<string, unknown> } }).acp.conversations;
    const session = (threadId: string, busy: boolean) => conversations.set(threadId, { provider: "cursor", settings: { model: "auto", effort: "" }, instructions: "", ready: Promise.resolve(), busy, steers: [], passes: 0, session: { stop: () => undefined } });
    session("kept", false);
    session("running", true);
    const kept = host.grantTools("kept")!.token;
    const running = host.grantTools("running")!.token;
    expect(host.authorizeTools(kept)).not.toBeNull();
    await host.handle({ type: "journal.forget", threadId: "kept" });
    await host.handle({ type: "journal.forget", threadId: "running" });
    expect(host.authorizeTools(kept)).toBeNull();
    expect((await post(daemon.port, `Bearer ${kept}`, call)).status).toBe(401);
    expect(host.authorizeTools(running)).not.toBeNull();
  });

  it("runs a tool for the conversation and turn its grant is for, and for no other", async () => {
    const forA = host.grantTools("a", "ta")!.token;
    const forB = host.grantTools("b", "tb")!.token;
    const a = await post(daemon.port, `Bearer ${forA}`, call);
    expect(a.status).toBe(200);
    expect(a.body).toContain("ran for a/ta");
    const b = await post(daemon.port, `Bearer ${forB}`, call);
    expect(b.body).toContain("ran for b/tb");
    // what the URL says is not what decides: the grant is (a query string cannot move a grant to another conversation)
    const url = new URL(host.grantTools("a", "ta")!.url);
    expect(url.searchParams.get("threadId")).toBeNull();
  });

  it("refuses a grant for a turn that is not the one running, and a grant for a conversation with no turn running", async () => {
    const wrongTurn = host.grantTools("a", "tb")!.token;
    expect((await post(daemon.port, `Bearer ${wrongTurn}`, call)).body).toMatch(/no longer available/);
    await host.handle({ type: "thread.start", threadId: "idle", settings, developerInstructions: "test" });
    const idle = host.grantTools("idle")!.token;
    expect((await post(daemon.port, `Bearer ${idle}`, call)).body).toMatch(/no longer available/);
  });

  it("refuses a grant after its turn is over, and leaves the other conversation's alone", async () => {
    const forA = host.grantTools("a", "ta")!.token;
    const forB = host.grantTools("b", "tb")!.token;
    expect((await post(daemon.port, `Bearer ${forA}`, call)).status).toBe(200);
    await host.handle({ type: "turn.interrupt", threadId: "a", turnId: "ta" });
    await until(() => events.some((e) => e.type === "turn.completed" && e.turnId === "ta"));
    // the same token, after the turn: not allowed at all
    expect((await post(daemon.port, `Bearer ${forA}`, call)).status).toBe(401);
    expect((await post(daemon.port, `Bearer ${forB}`, call)).status).toBe(200);
  });

  it("holds a conversation's grant to the first house it is used on", async () => {
    const convo = host.grantTools("a")!.token;
    expect((await post(daemon.port, `Bearer ${convo}`, call)).body).toContain("ran for a/ta");
    expect(host.authorizeTools(convo)!.houseId).toBe("house-a");
  });

  it("ends every grant when the host stops", async () => {
    const forB = host.grantTools("b", "tb")!.token;
    await host.stop();
    expect(host.authorizeTools(forB)).toBeNull();
  });
});
