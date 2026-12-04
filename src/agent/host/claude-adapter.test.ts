// Claude on the loop's contract: the person's own `claude` program (here the fake one, `scripts/fake-claude.mjs`), run through the real loop, with a recorded transcript and a hand-written one replayed through it.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentEventSchema, TurnSupervisor } from "@hearth/ai-loop";
import type { AgentCommand, AgentEvent } from "@/agent/contracts";
import { ClaudeAdapter, type ClaudeHost } from "./claude-adapter";

const FAKE = path.join(process.cwd(), "scripts/fake-claude.mjs");
const RECORDED = path.join(process.cwd(), "src/agent/host/fixtures/claude/hello.recorded.jsonl");
const HANDWRITTEN = path.join(process.cwd(), "src/agent/host/fixtures/claude/toolturn.handwritten.jsonl");
const settings = { model: "claude::claude-opus-5-5", effort: "medium" };
const seen_ = (dir: string, thread = "th_1") => JSON.parse(fs.readFileSync(path.join(dir, "scratch", "claude", Buffer.from(thread).toString("hex"), ".fake-claude-seen.json"), "utf8")) as Record<string, unknown>;
const DAEMON_TOKEN = "daemon-secret-do-not-leak";

describe("Claude as a provider", () => {
  let dir: string;
  let toolServer: http.Server;
  let toolCalls: { authorization: string | undefined; body: { params?: { name?: string } } }[];
  let granted: { threadId: string; turnId: string }[];
  const saved: Record<string, string | undefined> = {};

  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-claude-adapter-"));
    for (const key of ["HEARTH_CLAUDE_BIN", "HEARTH_FAKE_CLAUDE", "HEARTH_DAEMON_TOKEN"]) saved[key] = process.env[key];
    process.env.HEARTH_CLAUDE_BIN = FAKE;
    process.env.HEARTH_DAEMON_TOKEN = DAEMON_TOKEN;
    toolCalls = [];
    granted = [];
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
    process.env.HEARTH_FAKE_CLAUDE = file;
  };

  function start(options: { select?: ClaudeHost["select"]; title?: ClaudeHost["title"] } = {}) {
    const adapter = new ClaudeAdapter({
      select: options.select ?? (async (s) => (s.model.startsWith("claude::") ? { model: s.model.slice("claude::".length), effort: s.effort } : undefined)),
      defaultModel: () => "claude-fable-5-1",
      signedIn: () => undefined,
      grant: (threadId, turnId) => {
        granted.push({ threadId, turnId });
        const port = (toolServer.address() as { port: number }).port;
        return { url: `http://127.0.0.1:${port}/mcp`, token: `hmcp_grant_${turnId}` };
      },
      scratch: () => path.join(dir, "scratch"),
      title: options.title ?? (async () => null),
    });
    const events: AgentEvent[] = [];
    const onEvent = (event: AgentEvent) => void events.push(event);
    const loop = new TurnSupervisor({ adapters: [adapter], onEvent, toolTimeoutMs: 2000 });
    const send = (command: AgentCommand) => loop.handle(command);
    const open = (threadId = "th_1") => send({ type: "thread.start", threadId, settings, developerInstructions: "Design." });
    const turn = (turnId: string, text = "Hello", threadId = "th_1", houseId?: string) =>
      send({ type: "turn.start", threadId, turnId, input: [{ type: "text", text }], houseContext: "{}", settings, ...(houseId ? { houseId } : {}) });
    const done = async (turnId: string) => {
      const deadline = Date.now() + 8000;
      while (!events.some((e) => e.type === "turn.completed" && e.turnId === turnId) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 15));
      return events.find((e) => e.type === "turn.completed" && e.turnId === turnId);
    };
    const seen = (thread = "th_1") => JSON.parse(fs.readFileSync(path.join(dir, "scratch", "claude", Buffer.from(thread).toString("hex"), ".fake-claude-seen.json"), "utf8")) as Record<string, unknown>;
    return { adapter, events, loop, send, open, turn, done, seen };
  }
  const types = (events: AgentEvent[], turnId?: string) => events.filter((e) => !turnId || ("turnId" in e && e.turnId === turnId)).map((e) => e.type);

  it("says what it can do, once, in one record", () => {
    const caps = start().adapter.capabilities();
    expect(caps.threads).toMatchObject({ canResumeThread: true, canRollbackThread: false, exposesNativeThreadId: true });
    expect(caps.turns).toMatchObject({ supportsInterrupt: true, supportsActiveSteering: true, activeSteeringAcceptsAttachments: true, supportsQueuedMessages: true, terminalStatusQuality: "weak" });
    expect(caps.tools).toMatchObject({ supportsMcpTools: true, supportsDynamicToolCallbacks: false });
    expect(caps.streaming).toMatchObject({ streamsAssistantText: true, streamsReasoning: true });
  });

  it("plays a RECORDED turn of the real program: the conversation's own id is kept, the text streams and completes, and every event is one the schema accepts", async () => {
    scenario([[{ replay: RECORDED }]]);
    const { events, open, turn, done } = start();
    await open();
    await turn("tu_1", "Reply with three words.");
    expect(await done("tu_1")).toMatchObject({ type: "turn.completed", status: "completed" });
    for (const event of events) expect(agentEventSchema.safeParse(event).success, JSON.stringify(event)).toBe(true);
    expect(types(events, "tu_1")).toEqual(expect.arrayContaining(["turn.started", "item.started", "item.delta", "item.completed", "turn.completed"]));
    const text = events.find((e) => e.type === "item.completed" && e.item.type === "agentMessage");
    expect(text).toMatchObject({ item: { text: "Hello from Hearth." } });
    // the program's own id, said once the conversation had one, replaces "new"
    const started = events.filter((e) => e.type === "thread.started");
    expect(started.at(0)).toMatchObject({ providerThread: { provider: "claude", id: "new" }, model: "claude::claude-opus-5-5" });
    expect(started.at(-1)).toMatchObject({ providerThread: { provider: "claude", id: "00000000-0000-4000-8000-000000000001" } });
    // no provider id of Claude's is on any turn or item
    expect(JSON.stringify(events.filter((e) => e.type !== "thread.started"))).not.toContain("00000000-0000-4000");
  });

  it("plays a HAND-WRITTEN turn with thinking, text, a house tool's use and its result", async () => {
    scenario([[{ replay: HANDWRITTEN }]]);
    const { events, open, turn, done } = start();
    await open();
    await turn("tu_1");
    expect(await done("tu_1")).toMatchObject({ status: "completed" });
    const kinds = events.filter((e) => e.type === "item.completed").map((e) => (e.type === "item.completed" ? e.item.type : ""));
    expect(kinds).toEqual(expect.arrayContaining(["reasoning", "agentMessage"]));
    const texts = events.flatMap((e) => (e.type === "item.completed" && e.item.type === "agentMessage" ? [e.item.text] : []));
    expect(texts).toEqual(["I'll look at the plan.", "The house has three rooms."]);
  });

  it("reaches the house tools with a grant for this turn, never the daemon's token, and the program is not given the daemon's token", async () => {
    scenario([[{ say: "Looking." }, { tool: "house_inspect", args: {} }, { say: "Done." }]]);
    const { open, turn, done, seen } = start();
    await open();
    await turn("tu_tools", "Look at the house", "th_1", "house_a");
    expect(await done("tu_tools")).toMatchObject({ status: "completed" });
    expect(toolCalls).toHaveLength(1);
    expect(toolCalls[0]!.authorization).toBe("Bearer hmcp_grant_tu_tools");
    expect(JSON.stringify(toolCalls)).not.toContain(DAEMON_TOKEN);
    expect(toolCalls[0]!.body.params?.name).toBe("house_inspect");
    expect(granted).toEqual([{ threadId: "th_1", turnId: "tu_tools" }]);
    expect(seen()).toMatchObject({ daemonTokenInEnvironment: false, tools: "", bridgeEnvNames: expect.arrayContaining(["HEARTH_MCP_URL", "HEARTH_MCP_TOKEN"]) });
    expect(seen().bridgeEnvNames).not.toContain("HEARTH_DAEMON_TOKEN");
  });

  it("resumes the conversation's own session on the next turn, with the model and effort the person chose", async () => {
    scenario([[{ say: "One." }], [{ say: "Two." }]]);
    const { open, turn, done, seen } = start();
    await open();
    await turn("tu_1");
    await done("tu_1");
    await turn("tu_2");
    await done("tu_2");
    expect(seen()).toMatchObject({ resumed: expect.stringMatching(/^00000000-0000-4000/), model: "claude-opus-5-5" });
  });

  it("is told a program ended badly in words, and a stop ends the turn as stopped", async () => {
    scenario([[{ fail: "Claude could not finish that." }], [{ hang: true }]]);
    const { events, open, turn, done, send } = start();
    await open();
    await turn("tu_fail");
    expect(await done("tu_fail")).toMatchObject({ status: "failed", error: { message: "Claude could not finish that." } });
    await turn("tu_stop");
    await new Promise((r) => setTimeout(r, 300));
    await send({ type: "turn.interrupt", threadId: "th_1", turnId: "tu_stop" });
    expect(await done("tu_stop")).toMatchObject({ status: "interrupted" });
    expect(events.filter((e) => e.type === "turn.completed" && e.turnId === "tu_stop")).toHaveLength(1);
  });

  it("hands a message to the pass that is running, and carries one that came too late in a new pass of the same turn", async () => {
    scenario([[{ say: "Working." }, { readMore: true }], [{ say: "Second pass." }]]);
    const { events, open, turn, done, send } = start();
    await open();
    await turn("tu_steer");
    // (the message is sent once the program has said its first words, however long a loaded machine takes to get there)
    for (let i = 0; i < 200 && !events.some((e) => e.type === "item.completed" && e.item.type === "agentMessage" && e.item.text === "Working."); i++) await new Promise((r) => setTimeout(r, 50));
    await send({ type: "turn.steer", threadId: "th_1", turnId: "tu_steer", steerId: "s1", input: [{ type: "text", text: "Add a porch" }] });
    expect(await done("tu_steer")).toMatchObject({ status: "completed" });
    expect(events).toContainEqual(expect.objectContaining({ type: "item.started", item: expect.objectContaining({ type: "userMessage", parts: [{ type: "text", text: "Add a porch" }] }) }));
    expect(events.some((e) => e.type === "item.completed" && e.item.type === "agentMessage" && e.item.text === "Read: Add a porch")).toBe(true);
    expect(events.filter((e) => e.type === "turn.completed" && e.turnId === "tu_steer")).toHaveLength(1);
  });

  it("hands a message back when no turn is running, and refuses to rewind a conversation", async () => {
    scenario([[{ say: "Hi." }]]);
    const { events, open, send } = start();
    await open();
    await send({ type: "turn.steer", threadId: "th_1", turnId: "tu_old", steerId: "s2", input: [{ type: "text", text: "Also a porch" }] });
    expect(events).toContainEqual(expect.objectContaining({ type: "error", code: "steerMissed", steerId: "s2", willRetry: true }));
    await send({ type: "thread.rollback", threadId: "th_1", turnIds: ["tu_x"] });
    expect(events).toContainEqual(expect.objectContaining({ type: "error", message: expect.stringContaining("cannot rewind") }));
  });

  it("takes a conversation only when the model is Claude's, and resumes one by the id the program gave", async () => {
    scenario([[{ say: "Hi." }]]);
    const other = start();
    await expect(other.send({ type: "thread.start", threadId: "th_x", settings: { model: "gpt-5.6-luna", effort: "low" }, developerInstructions: "" })).resolves.toBeUndefined();
    // nothing took it: the loop had no adapter for it
    expect(other.adapter.owns("th_x")).toBe(false);
    const resumed = start();
    await resumed.send({ type: "thread.resume", threadId: "th_r", providerThread: { provider: "claude", id: "abc-session" }, settings, developerInstructions: "" });
    expect(resumed.adapter.owns("th_r")).toBe(true);
    expect(resumed.events.find((e) => e.type === "thread.started")).toMatchObject({ providerThread: { provider: "claude", id: "abc-session" } });
  });

  it("says plainly that Claude is not on this computer, and finishes the turn", async () => {
    process.env.HEARTH_CLAUDE_BIN = path.join(dir, "no-such-claude");
    const { events, open, turn, done } = start();
    await open();
    await turn("tu_none");
    expect(await done("tu_none")).toMatchObject({ status: "failed" });
    expect(events).toContainEqual(expect.objectContaining({ type: "error", message: expect.stringMatching(/not on this computer|could not/i) }));
  });

  // The review of #200 (Sol, 2026-11-23): what a person who switches between AI programs meets.
  describe("a person who switches between AI programs", () => {
    const text = [{ type: "text" as const, text: "Hello" }];

    it("is never refused or dropped when a request is sent right behind its conversation's start, as the window sends both at once", async () => {
      scenario([[{ say: "Hello." }]]);
      const { events, send, turn, done } = start();
      await Promise.all([send({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "Design." }), turn("tu_1")]);
      expect(await done("tu_1")).toMatchObject({ type: "turn.completed", status: "completed" });
      expect(events.filter((e) => e.type === "error")).toEqual([]);
      // the conversation said it had started before its turn did
      expect(events.findIndex((e) => e.type === "thread.started")).toBeLessThan(events.findIndex((e) => e.type === "turn.started"));
      expect(events.filter((e) => e.type === "turn.started")).toHaveLength(1);
    });

    it("is waited for even where reading the catalog is slow, and a stop sent behind the start ends the turn", async () => {
      scenario([[{ say: "Working." }, { hang: true }]]);
      const { events, send, turn, done } = start({ select: async (s) => { await new Promise((r) => setTimeout(r, 80)); return { model: s.model.slice("claude::".length), effort: s.effort }; } });
      await Promise.all([send({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "Design." }), turn("tu_1")]);
      await expect.poll(() => events.some((e) => e.type === "item.delta")).toBe(true);
      await send({ type: "turn.interrupt", threadId: "th_1", turnId: "tu_1" });
      expect(await done("tu_1")).toMatchObject({ status: "interrupted" });
    });

    it("leaves a request to the next provider when the conversation it waited for turned out not to be Claude's", async () => {
      const { adapter, loop } = start();
      const other: AgentCommand[] = [
        { type: "thread.start", threadId: "th_c", settings: { model: "cursor::auto", effort: "" }, developerInstructions: "" },
        { type: "turn.start", threadId: "th_c", turnId: "tu_c", input: text, houseContext: "{}", settings: { model: "cursor::auto", effort: "" } },
      ];
      await expect(Promise.all(other.map((command) => adapter.handle(command, loop)))).resolves.toEqual([false, false]);
      expect(adapter.owns("th_c")).toBe(false);
    });

    it("does not take over a saved conversation of another provider, whatever the current default is, and never holds its session id", async () => {
      scenario([[{ say: "Hi." }]]);
      const { send, events, adapter } = start();
      // the default model is Claude's (`settings`), the saved conversation is Cursor's, and so is another's
      await send({ type: "thread.resume", threadId: "th_s", providerThread: { provider: "cursor", id: "cursor-session-7" }, settings, developerInstructions: "" });
      await send({ type: "thread.resume", threadId: "th_g", providerThread: { provider: "codex", id: "codex-thread-3" }, settings, developerInstructions: "" });
      expect(adapter.owns("th_s")).toBe(false);
      expect(adapter.owns("th_g")).toBe(false);
      expect(events).toEqual([]);
    });

    it("goes on with Claude's own model when a saved Claude conversation is resumed while the default is another provider's", async () => {
      scenario([[{ say: "Back." }]]);
      const { send, events, turn, done, seen } = start();
      await send({ type: "thread.resume", threadId: "th_1", providerThread: { provider: "claude", id: "claude-abc" }, settings: { model: "cursor-grok-4.6", effort: "high" }, developerInstructions: "" });
      expect(events.at(-1)).toMatchObject({ type: "thread.started", providerThread: { provider: "claude", id: "claude-abc" }, model: "claude::claude-fable-5-1", effort: "" });
      await turn("tu_1");
      expect(await done("tu_1")).toMatchObject({ status: "completed" });
      const argv = seen().argv as string[];
      expect(argv).toEqual(expect.arrayContaining(["--resume", "claude-abc"]));
      expect(argv).not.toContain("cursor-grok-4.6");
    });

    it("refuses a follow-up whose model is another provider's, instead of launching Claude with it, and the next one on a Claude model runs", async () => {
      scenario([[{ say: "Hi." }]]);
      const { events, open, send, turn, done } = start();
      await open();
      await send({ type: "turn.start", threadId: "th_1", turnId: "tu_x", input: text, houseContext: "{}", settings: { model: "cursor-grok-4.6", effort: "high" } });
      expect(events).toContainEqual(expect.objectContaining({ type: "error", turnId: "tu_x", message: expect.stringContaining("with Claude") }));
      expect(events.filter((e) => e.type === "turn.completed" && e.turnId === "tu_x")).toEqual([expect.objectContaining({ status: "failed" })]);
      // no program was started for it
      expect(fs.existsSync(path.join(dir, "scratch", "claude"))).toBe(false);
      await turn("tu_2");
      expect(await done("tu_2")).toMatchObject({ status: "completed" });
      expect((seen_(dir) as { model: string | null }).model).toBe("claude-opus-5-5");
    });
  });

  describe("the conversation's title", () => {
    const titles = (events: AgentEvent[]) => events.flatMap((e) => (e.type === "thread.title" ? [e.title] : []));
    const settle = () => new Promise((r) => setTimeout(r, 60));

    it("is written by Claude from the person's first message, once, after the first turn completes", async () => {
      scenario([[{ say: "Done." }], [{ say: "Again." }]]);
      const asked: string[] = [];
      const { events, open, turn, done } = start({ title: async (message) => { asked.push(message); return "Add a porch"; } });
      await open();
      await turn("tu_1", "Please add a porch to the front of the house");
      await done("tu_1");
      await settle();
      expect(titles(events)).toEqual(["Add a porch"]);
      await turn("tu_2", "And a garage");
      await done("tu_2");
      await settle();
      expect(titles(events)).toEqual(["Add a porch"]);
      expect(asked).toEqual(["Please add a porch to the front of the house"]);
    });

    it("is made of the person's own first words where Claude cannot write one (it failed, or took too long): the conversation is never left without a name", async () => {
      scenario([[{ say: "Done." }]]);
      const { events, open, turn, done } = start({ title: async () => { throw new Error("The title took too long."); } });
      await open();
      await turn("tu_1", "make the kitchen bigger and move the sink under the window please");
      await done("tu_1");
      await settle();
      expect(titles(events)).toEqual(["Make the kitchen bigger and move"]);
    });

    it("is not written for a turn that failed or was stopped, nor over a title the person set", async () => {
      scenario([[{ fail: "no" }], [{ say: "Done." }]]);
      const { adapter, events, open, turn, done } = start({ title: async () => "A title" });
      await open();
      await turn("tu_1", "first");
      await done("tu_1");
      await settle();
      expect(titles(events)).toEqual([]);
      adapter.markTitled("th_1");
      await turn("tu_2", "second");
      await done("tu_2");
      await settle();
      expect(titles(events)).toEqual([]);
    });
  });
});
