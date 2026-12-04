// The ACP agents on the loop's contract against a program that speaks ACP (here `scripts/fake-acp.mjs`, which answers `initialize` and `session/new` as the recorded, real `cursor-agent` did), through the real loop, the real adapter and the
// real session: a recorded exchange and hand-written ones replayed through it, the house tools called with the conversation's grant, a conversation resumed, a question asked, a pass cut short and a stop.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentEventSchema, TurnSupervisor } from "@hearth/ai-loop";
import type { AgentCommand, AgentEvent, AgentSettings, HearthModelInfo } from "@/agent/contracts";
import { AcpAdapter, type AcpHost } from "./acp-adapter";

const FAKE = path.join(process.cwd(), "scripts/fake-acp.mjs");
const RECORDED = path.join(process.cwd(), "src/agent/host/fixtures/cursor/hello.recorded.jsonl");
const settings: AgentSettings = { model: "cursor::default", effort: "medium" };
/** What the fake program wrote down of how it was run (`scripts/fake-acp.mjs`). */
interface Seen {
  argv: string[];
  daemonTokenInEnvironment: boolean;
  mcpServers: { type: string; name?: string; headerNames: string[]; envNames: string[] }[];
  loaded: string | null;
  resumed: string | null;
  asked: unknown[];
  configSet: { id: string; value: string }[];
}
const DAEMON_TOKEN = "daemon-secret-do-not-leak";

describe("Cursor as a provider, against a program that speaks ACP", () => {
  let dir: string;
  let toolServer: http.Server;
  let toolCalls: { authorization: string | undefined; body: { params?: { name?: string } } }[];
  const saved: Record<string, string | undefined> = {};

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-acp-program-"));
    for (const key of ["HEARTH_CURSOR_BIN", "HEARTH_GROK_BIN", "HEARTH_OPENCODE_BIN", "HEARTH_FAKE_ACP", "HEARTH_FAKE_ACP_RECORDING", "HEARTH_DAEMON_TOKEN"]) saved[key] = process.env[key];
    process.env.HEARTH_CURSOR_BIN = FAKE;
    process.env.HEARTH_GROK_BIN = FAKE;
    process.env.HEARTH_OPENCODE_BIN = FAKE;
    delete process.env.HEARTH_FAKE_ACP_RECORDING;
    process.env.HEARTH_DAEMON_TOKEN = DAEMON_TOKEN;
    toolCalls = [];
    // what the house's /mcp would be: it records who called and answers a tool result
    toolServer = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { id: number; params?: { name?: string } };
        toolCalls.push({ authorization: req.headers.authorization, body });
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "3 rooms" }] } }));
      });
    });
    await new Promise<void>((resolve) => toolServer.listen(0, "127.0.0.1", resolve));
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => toolServer.close(() => resolve()));
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const scenario = (turns: unknown[][], extra: Record<string, unknown> = {}) => {
    const file = path.join(dir, "scenario.json");
    fs.writeFileSync(file, JSON.stringify({ turns, ...extra }));
    process.env.HEARTH_FAKE_ACP = file;
  };

  function start(provider: "cursor" | "grok" | "opencode" = "cursor") {
    const chosen: AgentSettings = { model: `${provider}::default`, effort: "medium" };
    const catalogs: { provider: string; models: HearthModelInfo[] }[] = [];
    const signedIn: string[] = [];
    const ended: string[] = [];
    const host: AcpHost = {
      select: async (chosen) => {
        const match = /^(cursor|grok|opencode)::(.*)$/.exec(chosen.model);
        return match ? { provider: match[1] as "cursor" | "grok" | "opencode", model: match[2]!, effort: chosen.effort } : undefined;
      },
      defaultModel: () => "default",
      signedIn: (provider) => void signedIn.push(provider),
      models: (provider, models) => void catalogs.push({ provider, models }),
      authUrl: () => undefined,
      grant: (threadId) => {
        const port = (toolServer.address() as { port: number }).port;
        return { url: `http://127.0.0.1:${port}/mcp`, token: `hmcp_grant_${threadId}` };
      },
      scratch: () => path.join(dir, "scratch"),
      sessionEnded: (threadId) => void ended.push(threadId),
      title: async () => null,
    };
    const adapter = new AcpAdapter(host);
    const events: AgentEvent[] = [];
    const loop = new TurnSupervisor({ adapters: [adapter], onEvent: (event) => void events.push(event), toolTimeoutMs: 2000 });
    const send = (command: AgentCommand) => loop.handle(command);
    const open = (threadId = "th_1") => send({ type: "thread.start", threadId, settings: chosen, developerInstructions: "Design." });
    const resume = (id: string, threadId = "th_1") => send({ type: "thread.resume", threadId, providerThread: { provider, id }, settings: chosen, developerInstructions: "Design." });
    const turn = (turnId: string, text = "Hello", threadId = "th_1") =>
      send({ type: "turn.start", threadId, turnId, input: [{ type: "text", text }], houseContext: "{}", settings: chosen });
    const done = async (turnId: string) => {
      const deadline = Date.now() + 8000;
      while (!events.some((e) => e.type === "turn.completed" && e.turnId === turnId) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 15));
      return events.find((e) => e.type === "turn.completed" && e.turnId === turnId);
    };
    const folder = (threadId = "th_1") => path.join(dir, "scratch", provider, Buffer.from(threadId).toString("hex"));
    const seen = (threadId = "th_1") => JSON.parse(fs.readFileSync(path.join(folder(threadId), ".fake-acp-seen.json"), "utf8")) as Seen;
    return { adapter, loop, events, send, open, resume, turn, done, seen, folder, catalogs, signedIn, ended };
  }
  const types = (events: AgentEvent[], turnId?: string) => events.filter((e) => !turnId || ("turnId" in e && e.turnId === turnId)).map((e) => e.type);

  it("plays a RECORDED turn of the real program: its own session id is kept, thinking and text stream and complete, the models it offers reach the catalog, and every event is one the schema accepts", async () => {
    scenario([[{ replay: RECORDED }]]);
    const { events, open, turn, done, catalogs, signedIn, adapter } = start();
    await open();
    await turn("tu_1", "Reply with three words.");
    expect(await done("tu_1")).toMatchObject({ type: "turn.completed", status: "completed" });
    for (const event of events) expect(agentEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    expect(types(events, "tu_1")).toEqual(expect.arrayContaining(["turn.started", "item.started", "item.delta", "item.completed", "turn.completed"]));
    expect(events.find((e) => e.type === "item.completed" && e.item.type === "agentMessage")).toMatchObject({ item: { text: "Three words only." } });
    expect(events.find((e) => e.type === "item.completed" && e.item.type === "reasoning")).toMatchObject({ item: { content: [expect.stringContaining("three words")] } });
    expect(events.find((e) => e.type === "thread.started")).toMatchObject({ providerThread: { provider: "cursor", id: expect.stringMatching(/^sess-fake-/) }, model: "cursor::default" });
    expect(signedIn).toEqual(["cursor"]);
    // what the program said it offers, as the person's picker will show it
    expect(catalogs.at(-1)?.models.map((m) => m.displayName)).toEqual(["Auto", "Grok 4.7", "Composer 2.5", "Claude Opus 5.5"]);
    expect(adapter.owns("th_1")).toBe(true);
    // it is named from the person's first words (the program writes no title Hearth reads)
    expect(events.find((e) => e.type === "thread.title")).toMatchObject({ title: "Reply with three words" });
  });

  it("is given the house tools as an MCP server behind the conversation's grant, and never the daemon's token", async () => {
    scenario([[{ say: "Looking." }, { tool: "house_inspect", args: { what: "rooms" } }, { say: "Three rooms." }]]);
    const { open, turn, done, seen, folder } = start();
    await open();
    await turn("tu_1", "How many rooms?");
    expect(await done("tu_1")).toMatchObject({ status: "completed" });
    expect(seen()).toMatchObject({ daemonTokenInEnvironment: false, mcpServers: [{ type: "http", name: "hearth", headerNames: ["Authorization"] }] });
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0]).toMatchObject({ authorization: "Bearer hmcp_grant_th_1", body: { params: { name: "house_inspect" } } });
    expect(JSON.stringify(seen())).not.toContain(DAEMON_TOKEN);
    expect(fs.readFileSync(path.join(folder(), ".fake-acp-tools.jsonl"), "utf8")).toContain('"ok":true');
  });

  it("seals the words before a tool call as a message of their own, so that only the last stretch shows", async () => {
    scenario([[{ say: "Let me look." }, { tool: "house_inspect" }, { say: "Three rooms." }]]);
    const { events, open, turn, done } = start();
    await open();
    await turn("tu_1");
    await done("tu_1");
    const messages = events.filter((e) => e.type === "item.completed" && e.item.type === "agentMessage").map((e) => (e as { item: { text: string } }).item.text);
    expect(messages).toEqual(["Let me look.", "Three rooms."]);
  });

  it("shows a plan the program makes", async () => {
    scenario([[{ plan: ["Measure the kitchen", "Move the sink"] }, { say: "Done." }]]);
    const { events, open, turn, done } = start();
    await open();
    await turn("tu_1");
    await done("tu_1");
    expect(events.find((e) => e.type === "turn.plan")).toMatchObject({ steps: [{ step: "Measure the kitchen", status: "inProgress" }, { step: "Move the sink", status: "pending" }] });
  });

  it("asks the person what the program asks, and gives the program the answer", async () => {
    scenario([[{ ask: "Allow this action?" }, { say: "Done." }]]);
    const { events, open, turn, done, send, seen, adapter } = start();
    await open();
    await turn("tu_1");
    await expect.poll(() => events.find((e) => e.type === "question.asked")).toBeTruthy();
    const asked = events.find((e) => e.type === "question.asked") as Extract<AgentEvent, { type: "question.asked" }>;
    expect(asked.item.questions[0]).toMatchObject({ question: "Allow this action?", options: [{ label: "Allow" }, { label: "Reject" }] });
    expect(adapter.hasPendingQuestion()).toBe(true);
    await send({ type: "question.answer", requestId: asked.requestId, answers: { permission: { answers: ["Allow"] } } });
    expect(await done("tu_1")).toMatchObject({ status: "completed" });
    expect(seen().asked).toEqual([{ outcome: "selected", optionId: "allow" }]);
    expect(adapter.hasPendingQuestion()).toBe(false);
  });

  it("resumes a conversation with the program's own id, through `session/load` (which is all this program has)", async () => {
    scenario([[{ say: "Back again." }]]);
    const { events, send, turn, done, seen } = start();
    await send({ type: "thread.resume", threadId: "th_1", providerThread: { provider: "cursor", id: "abc-123" }, settings, developerInstructions: "Design." });
    expect(seen().loaded).toBe("abc-123");
    expect(events.find((e) => e.type === "thread.started")).toMatchObject({ providerThread: { provider: "cursor", id: "abc-123" } });
    await turn("tu_1");
    expect(await done("tu_1")).toMatchObject({ status: "completed" });
  });

  it("cuts a pass short for a message sent while it works, and runs the message in a new pass of the same turn", async () => {
    scenario([[{ say: "Starting with the kitchen." }, { hang: true }], [{ say: "Now only the bathroom." }]]);
    const { events, open, turn, send, done } = start();
    await open();
    await turn("tu_1", "Report on every room");
    await expect.poll(() => events.some((e) => e.type === "item.delta")).toBe(true);
    await send({ type: "turn.steer", threadId: "th_1", turnId: "tu_1", steerId: "s_1", input: [{ type: "text", text: "Only the bathroom" }] });
    expect(await done("tu_1")).toMatchObject({ status: "completed" });
    expect(events.some((e) => e.type === "error")).toBe(false);
    expect(events.filter((e) => e.type === "turn.started")).toHaveLength(1);
    expect(events.filter((e) => e.type === "turn.completed")).toHaveLength(1);
    const messages = events.filter((e) => e.type === "item.completed" && e.item.type === "agentMessage").map((e) => (e as { item: { text: string } }).item.text);
    expect(messages).toEqual(["Starting with the kitchen.", "Now only the bathroom."]);
    expect(events.filter((e) => e.type === "item.started" && e.item.type === "userMessage")).toHaveLength(2);
  });

  it("stops a pass that does not end, once, and the next turn runs", async () => {
    scenario([[{ say: "Working." }, { hang: true }], [{ say: "Fresh start." }]]);
    const { events, open, turn, loop, done } = start();
    await open();
    await turn("tu_1");
    await expect.poll(() => events.some((e) => e.type === "item.delta")).toBe(true);
    await loop.interruptTurn("th_1", "tu_1");
    expect(await done("tu_1")).toMatchObject({ status: "interrupted" });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events.filter((e) => e.type === "turn.completed" && e.turnId === "tu_1")).toHaveLength(1);
    await turn("tu_2");
    expect(await done("tu_2")).toMatchObject({ status: "completed" });
  });

  it.each(["disconnect", "ignore Stop"] as const)("reopens the same native conversation when a provider will %s", async (failure) => {
    scenario([[{ say: "Working." }, failure === "disconnect" ? { exit: true } : { hang: true }]], { ignoreCancel: true });
    const { adapter, events, open, turn, loop, done, seen, ended } = start();
    try {
      await open();
      const registered = events.find((event) => event.type === "thread.started");
      const original = registered?.providerThread?.id;
      expect(original).toBeTruthy();
      await turn("tu_1");
      if (failure === "ignore Stop") {
        await expect.poll(() => events.some((event) => event.type === "item.delta")).toBe(true);
        await loop.interruptTurn("th_1", "tu_1");
        expect(await done("tu_1")).toMatchObject({ status: "interrupted" });
      } else {
        expect(await done("tu_1")).toMatchObject({ status: "failed", error: { message: "The design partner disconnected. Try again." } });
      }

      scenario([[{ say: "Back again." }]]);
      await turn("tu_2");
      expect(await done("tu_2")).toMatchObject({ status: "completed" });
      expect(seen().loaded).toBe(original);
      expect(ended).toEqual(["th_1"]);
    } finally {
      adapter.stop();
    }
  });

  it("tells of a pass the program answers with an error, in the program's words", async () => {
    scenario([[{ fail: "The model is overloaded." }]]);
    const { events, open, turn, done } = start();
    await open();
    await turn("tu_1");
    expect(await done("tu_1")).toMatchObject({ status: "failed", error: { message: expect.stringContaining("The model is overloaded.") } });
    expect(types(events, "tu_1")).not.toContain("item.completed");
  });

  it("says when the program is not signed in, and keeps no conversation for it", async () => {
    scenario([[]], { loggedIn: false });
    const { events, open, adapter, ended } = start();
    await open();
    expect(events).toEqual([expect.objectContaining({ type: "error", message: expect.stringContaining("Not signed in.") })]);
    expect(adapter.owns("th_1")).toBe(false);
    expect(ended).toEqual(["th_1"]);
  });

  it("stops every program when the host stops", async () => {
    scenario([[{ say: "Working." }, { hang: true }]]);
    const { events, open, turn, adapter, done } = start();
    await open();
    await turn("tu_1");
    await expect.poll(() => events.some((e) => e.type === "item.delta")).toBe(true);
    adapter.stop();
    expect(await done("tu_1")).toMatchObject({ status: "interrupted" });
    expect(adapter.owns("th_1")).toBe(false);
  });
  describe.each([
    { provider: "cursor" as const, recording: "src/agent/host/fixtures/cursor/hello.recorded.jsonl", argv: ["acp"], authenticated: "cursor_login", resumes: "loaded", names: ["Auto", "Grok 4.7", "Composer 2.5", "Claude Opus 5.5"] },
    { provider: "grok" as const, recording: "src/agent/host/fixtures/grok/handshake.recorded.jsonl", argv: ["agent", "stdio"], authenticated: "cached_token", resumes: "resumed", names: ["Grok 4.7", "Grok 4.7 Fast"] },
    { provider: "opencode" as const, recording: "src/agent/host/fixtures/opencode/handshake.recorded.jsonl", argv: ["acp"], authenticated: null, resumes: "resumed", names: ["opencode/Beam Free", "opencode/Big Pickle", "opencode/DeepSeek V4.1 Flash Free"] },
  ])("$provider, as its own program said it at the handshake", ({ provider, recording, argv, authenticated, resumes, names }) => {
    beforeEach(() => {
      process.env.HEARTH_FAKE_ACP_RECORDING = path.join(process.cwd(), recording);
    });

    it("is started with its own arguments and signed in the way it takes, is given the house tools over HTTP MCP behind the grant, and its models reach the catalog", async () => {
      const { open, seen, catalogs, signedIn, events, adapter } = start(provider);
      await open();
      expect(events.at(-1)).toMatchObject({ type: "thread.started", providerThread: { provider, id: expect.stringMatching(/^sess-fake-/) } });
      expect(seen()).toMatchObject({ argv, authenticated, daemonTokenInEnvironment: false, mcpServers: [{ type: "http", name: "hearth", headerNames: ["Authorization"] }] });
      expect(catalogs.at(-1)).toMatchObject({ provider });
      expect(catalogs.at(-1)?.models.map((model) => model.displayName)).toEqual(names);
      expect(signedIn).toEqual([provider]);
      expect(adapter.owns("th_1")).toBe(true);
    });

    it(`resumes a conversation through \`session/${resumes === "loaded" ? "load" : "resume"}\`, the one its recorded capabilities have`, async () => {
      const { resume, seen, events } = start(provider);
      await resume("abc-123");
      expect(seen()[resumes as "loaded" | "resumed"]).toBe("abc-123");
      expect(seen()[resumes === "loaded" ? "resumed" : "loaded"]).toBeNull();
      expect(events.at(-1)).toMatchObject({ type: "thread.started", providerThread: { provider, id: "abc-123" } });
    });

    it("runs a turn", async () => {
      scenario([[{ say: "Done." }]]);
      const { open, turn, done } = start(provider);
      await open();
      await turn("tu_1", "Hello");
      expect(await done("tu_1")).toMatchObject({ status: "completed" });
    });
  });
});
