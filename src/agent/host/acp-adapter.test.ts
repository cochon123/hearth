// The ACP agents (Cursor, Grok, OpenCode, Antigravity) on the loop's contract, run through the real loop. Here the session is a stand-in that ends a pass when the test says so (what an ACP program does is
// `acp-design-adapter.test.ts` and `acp-program.test.ts`); what is under test is what the adapter owns: a conversation, its turns, its steering, its stop and its name.
import { describe, expect, it } from "vitest";
import { TurnSupervisor } from "@hearth/ai-loop";
import type { AgentCommand, AgentEvent, AgentSettings, UserInputPart } from "@/agent/contracts";
import { AcpDesignSession } from "./acp-design-adapter";
import { ClaudeAdapter } from "./claude-adapter";
import { AcpAdapter, type AcpHost, type AcpSession, type AcpSessionInput } from "./acp-adapter";

const settings: AgentSettings = { model: "cursor::auto", effort: "medium" };
const text = (value: string): UserInputPart => ({ type: "text", text: value });

/** A session that does nothing until the test says a pass is over (as `AcpDesignSession.finish` says it). */
class StubSession implements AcpSession {
  prompts: { turnId: string; parts: UserInputPart[]; context: string; continuation?: { itemScope: string; startedAt?: number } }[] = [];
  cuts = 0;
  stopped = false;
  resumeId: string | undefined;
  answered: string[] = [];
  pending = false;
  private running: string | undefined;
  private release: (() => void) | undefined;

  constructor(readonly input: AcpSessionInput, private readonly options: { opens?: Promise<void>; cutEndsPass?: boolean; failStart?: string }) {}

  async start(resumeId?: string): Promise<string> {
    this.resumeId = resumeId;
    await this.options.opens;
    if (this.options.failStart) throw new Error(this.options.failStart);
    return resumeId ?? "sess_1";
  }

  prompt(turnId: string, _settings: AgentSettings, parts: UserInputPart[], context: string, _instructions: string, _images?: unknown, continuation?: { itemScope: string; startedAt?: number }): Promise<void> {
    this.prompts.push({ turnId, parts, context, continuation });
    this.running = turnId;
    return new Promise<void>((resolve) => { this.release = resolve; });
  }

  finish(status: "completed" | "interrupted" | "failed"): void {
    const turnId = this.running;
    if (!turnId) return;
    this.running = undefined;
    this.input.onEvent({ type: "turn.completed", threadId: this.input.threadId, turnId, status, durationMs: 1 });
    this.release?.();
  }

  cutShortForSteer(): boolean {
    if (!this.running) return false;
    this.cuts += 1;
    // (the real session ends the pass it cut short as completed: the message is read by the next one)
    if (this.options.cutEndsPass !== false) queueMicrotask(() => this.finish("completed"));
    return true;
  }

  interrupt(): void {
    this.finish("interrupted");
  }

  answer(requestId: string): boolean {
    this.answered.push(requestId);
    return requestId === "req_1";
  }

  hasPendingQuestion(): boolean {
    return this.pending;
  }

  stop(): void {
    this.stopped = true;
    this.interrupt();
  }
}

type Options = ConstructorParameters<typeof StubSession>[1] & {
  /** How the host reads the person's choice of model (a slow catalog, say). */
  select?: AcpHost["select"];
  /** What the program writes as a conversation's title. */
  title?: AcpHost["title"];
  withClaude?: boolean;
  /** A session of the adapter's own (the real one, with its program stood in for) instead of the stand-in. */
  open?: (input: AcpSessionInput) => AcpSession;
};

function start(options: Options = {}) {
  const sessions: AcpSession[] = [];
  const ended: string[] = [];
  const signedIn: string[] = [];
  const host: AcpHost = {
    select: options.select ?? (async (chosen) => {
      const match = /^(cursor|grok|claude)::(.*)$/.exec(chosen.model);
      return match ? { provider: match[1] as "cursor" | "grok" | "claude", model: match[2]!, effort: chosen.effort } : undefined;
    }),
    defaultModel: (provider) => `${provider}-default`,
    signedIn: (provider) => void signedIn.push(provider),
    models: () => undefined,
    authUrl: () => undefined,
    grant: (threadId) => ({ url: "http://127.0.0.1:1/mcp", token: `grant_${threadId}` }),
    scratch: () => "/tmp/hearth-acp-adapter-test",
    sessionEnded: (threadId) => void ended.push(threadId),
    title: options.title ?? (async () => null),
  };
  const adapter = new AcpAdapter(host, (input) => {
    const session = options.open ? options.open(input) : new StubSession(input, options);
    sessions.push(session);
    return session;
  });
  const events: AgentEvent[] = [];
  const claude = new ClaudeAdapter({
    select: async () => undefined, defaultModel: () => "default", signedIn: () => undefined,
    grant: () => undefined, scratch: host.scratch, title: async () => null,
  });
  const loop = new TurnSupervisor({ adapters: options.withClaude ? [claude, adapter] : [adapter], onEvent: (event) => void events.push(event), toolTimeoutMs: 2000 });
  const send = (command: AgentCommand) => loop.handle(command);
  const open = (threadId = "th_1", chosen: AgentSettings = settings) => send({ type: "thread.start", threadId, settings: chosen, developerInstructions: "Design." });
  const turn = (turnId: string, message = "Hello", threadId = "th_1", chosen: AgentSettings = settings) =>
    send({ type: "turn.start", threadId, turnId, input: [text(message)], houseContext: "{}", settings: chosen });
  const steer = (message: string, turnId = "tu_1", steerId = "s_1", threadId = "th_1") => send({ type: "turn.steer", threadId, turnId, steerId, input: [text(message)] });
  const stub = (index = 0) => sessions[index] as StubSession;
  const completed = () => events.filter((event) => event.type === "turn.completed");
  return { adapter, loop, events, send, open, turn, steer, stub, sessions, ended, signedIn, completed };
}

describe("the ACP agents as a provider", () => {
  it("says what it can do, once, in one record", () => {
    const caps = start().adapter.capabilities();
    expect(caps.threads).toMatchObject({ canResumeThread: true, canRollbackThread: false, exposesNativeThreadId: true });
    expect(caps.turns).toMatchObject({ supportsInterrupt: true, supportsActiveSteering: false, supportsSteeringByInterruptRestart: true, terminalStatusQuality: "weak" });
    expect(caps.tools).toMatchObject({ supportsMcpTools: true, supportsDynamicToolCallbacks: false });
    expect(caps.streaming).toMatchObject({ streamsAssistantText: true, streamsReasoning: true });
    expect(caps.planning).toMatchObject({ emitsPlanUpdated: true, supportsStructuredQuestions: true });
  });

  describe("a conversation", () => {
    it("opens its session behind the conversation's own grant, says the program's id for it, and shows the program is signed in", async () => {
      const { open, events, stub, signedIn, adapter } = start();
      await open();
      expect(stub().input).toMatchObject({ provider: "cursor", threadId: "th_1", mcpUrl: "http://127.0.0.1:1/mcp", token: "grant_th_1" });
      expect(stub().input.scratch).toBe(`/tmp/hearth-acp-adapter-test/cursor/${Buffer.from("th_1").toString("hex")}`);
      expect(events).toEqual([expect.objectContaining({ type: "thread.started", providerThread: { provider: "cursor", id: "sess_1" }, model: "cursor::auto", effort: "medium" })]);
      expect(signedIn).toEqual(["cursor"]);
      expect(adapter.owns("th_1")).toBe(true);
    });

    it("is one of the four: Grok's model opens Grok's, and a model the provider list does not name opens that provider's default", async () => {
      const { open, events, stub } = start();
      await open("th_g", { model: "grok::grok-4", effort: "" });
      expect(stub().input.provider).toBe("grok");
      expect(events.at(-1)).toMatchObject({ type: "thread.started", providerThread: { provider: "grok" }, model: "grok::grok-4" });
    });

    it("resumes the program's own session, and goes on saying the same id", async () => {
      const { send, events, stub, adapter } = start();
      await send({ type: "thread.resume", threadId: "th_r", providerThread: { provider: "cursor", id: "abc-123" }, settings, developerInstructions: "Design." });
      expect(stub().resumeId).toBe("abc-123");
      expect(events.at(-1)).toMatchObject({ type: "thread.started", providerThread: { provider: "cursor", id: "abc-123" } });
      expect(adapter.owns("th_r")).toBe(true);
    });

    it("resumes one that was never given an id as a new session", async () => {
      const { send, stub } = start();
      await send({ type: "thread.resume", threadId: "th_r", providerThread: { provider: "grok", id: "new" }, settings: { model: "default", effort: "" }, developerInstructions: "" });
      expect(stub().resumeId).toBeUndefined();
      expect(stub().input.provider).toBe("grok");
    });

    it("leaves what is not its own to the providers after it: ChatGPT's and Claude's models, and a conversation of another provider", async () => {
      const { send, open, turn, events, sessions, adapter } = start();
      await open("th_c", { model: "gpt-5.6-sol", effort: "medium" });
      await open("th_k", { model: "claude::claude-opus-5-5", effort: "medium" });
      await turn("tu_c", "Hi", "th_c", { model: "gpt-5.6-sol", effort: "medium" });
      await send({ type: "thread.resume", threadId: "th_x", providerThread: { provider: "claude", id: "abc" }, settings: { model: "claude::claude-opus-5-5", effort: "" }, developerInstructions: "" });
      expect(sessions).toHaveLength(0);
      expect(adapter.owns("th_c")).toBe(false);
      expect(adapter.owns("th_k")).toBe(false);
      expect(adapter.owns("th_x")).toBe(false);
      expect(events.filter((event) => event.type !== "turn.completed")).toEqual([]);
    });

    it("says why when its session cannot open, takes the conversation back, and ends what it was given to reach the house tools", async () => {
      const { open, events, ended, adapter, stub, turn } = start({ failStart: "Cursor is not signed in." });
      await open();
      expect(events).toEqual([expect.objectContaining({ type: "error", message: "Cursor is not signed in.", willRetry: false })]);
      expect(stub().stopped).toBe(true);
      expect(ended).toEqual(["th_1"]);
      expect(adapter.owns("th_1")).toBe(false);
      // a turn for it is told to open a new conversation
      await turn("tu_1");
      expect(events.at(-2)).toMatchObject({ type: "error", turnId: "tu_1", message: "Open a new conversation to connect this AI." });
      expect(events.at(-1)).toMatchObject({ type: "turn.completed", turnId: "tu_1", status: "failed" });
    });

    it("does not switch providers in the middle of a conversation", async () => {
      const { open, turn, events, stub } = start();
      await open();
      await turn("tu_1", "Hi", "th_1", { model: "grok::grok-4", effort: "" });
      expect(events.at(-2)).toMatchObject({ type: "error", turnId: "tu_1", message: "Start a new conversation to switch AI providers." });
      expect(events.at(-1)).toMatchObject({ type: "turn.completed", turnId: "tu_1", status: "failed" });
      expect(stub().prompts).toEqual([]);
      // and the conversation is as it was: the next turn on its own provider runs
      await turn("tu_2");
      await expect.poll(() => stub().prompts.length).toBe(1);
    });

    it("cannot rewind", async () => {
      const { open, send, events, stub } = start();
      await open();
      await send({ type: "thread.rollback", threadId: "th_1", turnIds: ["tu_0"] });
      expect(events.at(-1)).toMatchObject({ type: "error", message: "This AI cannot rewind a conversation. Continue with a new message." });
      await send({ type: "turn.start", threadId: "th_1", turnId: "tu_1", input: [text("Again")], houseContext: "{}", settings, rollbackTurnIds: ["tu_0"] });
      expect(events.at(-1)).toMatchObject({ type: "turn.completed", turnId: "tu_1", status: "failed" });
      expect(stub().prompts).toEqual([]);
    });
  });

  describe("a turn", () => {
    it.each(["open", "resume"] as const)("accepts a first message sent immediately after %s through both partner adapters", async (action) => {
      const { open, send, turn, stub, completed } = start({ withClaude: true });
      const opening = action === "open" ? open() : send({
        type: "thread.resume", threadId: "th_1", providerThread: { provider: "cursor", id: "sess_saved" }, settings, developerInstructions: "Design.",
      });
      await Promise.all([opening, turn("tu_1", "A porch")]);

      expect(stub().prompts).toEqual([expect.objectContaining({ turnId: "tu_1", parts: [text("A porch")] })]);
      expect(stub().resumeId).toBe(action === "resume" ? "sess_saved" : undefined);
      expect(completed()).toEqual([]);
      stub().finish("completed");
    });

    it("hands a queued message back when opening the session fails", async () => {
      let release!: () => void;
      const opens = new Promise<void>((resolve) => { release = resolve; });
      const { open, turn, steer, events, adapter } = start({ opens, failStart: "Sign-in required." });
      const opening = open();
      await expect.poll(() => adapter.owns("th_1")).toBe(true);
      const running = turn("tu_1");
      await expect.poll(() => events.some((event) => event.type === "turn.started")).toBe(true);
      await steer("Add a porch", "tu_1", "s_retry");
      release();
      await Promise.all([opening, running]);

      const missed = events.findIndex((event) => event.type === "error" && event.code === "steerMissed" && event.steerId === "s_retry");
      const finished = events.findIndex((event) => event.type === "turn.completed" && event.status === "failed");
      expect(missed).toBeGreaterThanOrEqual(0);
      expect(finished).toBeGreaterThan(missed);
    });

    it("shows the person's message at once, runs one pass with the house as it is, and ends when the program says so", async () => {
      const { open, turn, events, stub, completed, adapter } = start();
      await open();
      await turn("tu_1", "A porch, please");
      await expect.poll(() => stub().prompts.length).toBe(1);
      expect(events.filter((event) => event.type === "turn.started" || event.type === "item.started").map((event) => event.type)).toEqual(["turn.started", "item.started"]);
      expect(stub().prompts[0]).toMatchObject({ turnId: "tu_1", parts: [text("A porch, please")], context: "{}", continuation: { itemScope: "tu_1" } });
      expect(completed()).toEqual([]);
      stub().finish("completed");
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "completed" })]);
      // it is free for the next
      await turn("tu_2", "And a gate");
      await expect.poll(() => stub().prompts.length).toBe(2);
      expect(adapter.owns("th_1")).toBe(true);
    });

    it("shows the message before the session has opened, and gives the program a message sent while it opened", async () => {
      let opened!: () => void;
      const opens = new Promise<void>((resolve) => { opened = resolve; });
      const { open, turn, steer, events, stub, adapter } = start({ opens });
      const opening = open();
      await expect.poll(() => adapter.owns("th_1")).toBe(true);
      const running = turn("tu_1", "A porch");
      await expect.poll(() => events.map((event) => event.type)).toEqual(["turn.started", "item.started"]);
      expect(events[1]).toMatchObject({ item: { type: "userMessage", parts: [text("A porch")] } });
      await steer("facing south");
      opened();
      await opening;
      await running;
      await expect.poll(() => stub().prompts.length).toBe(1);
      expect(stub().prompts[0]!.parts).toEqual([text("A porch"), text("facing south")]);
      expect(events.some((event) => event.type === "error")).toBe(false);
    });

    it("is told to wait when the conversation is still working", async () => {
      const { open, turn, send, events, stub } = start();
      await open();
      await turn("tu_1", "First");
      await expect.poll(() => stub().prompts.length).toBe(1);
      // (the loop refuses a second turn on a conversation that is running one, before it reaches the adapter)
      await turn("tu_2", "Second");
      expect(events.at(-2)).toMatchObject({ type: "error", turnId: "tu_2" });
      expect(events.at(-1)).toMatchObject({ type: "turn.completed", turnId: "tu_2", status: "failed" });
      expect(stub().prompts).toHaveLength(1);
      await send({ type: "turn.interrupt", threadId: "th_1", turnId: "tu_1" });
    });

    it("tells of a pass that failed, and is free for the next turn", async () => {
      const { open, turn, stub, completed } = start();
      await open();
      await turn("tu_1");
      await expect.poll(() => stub().prompts.length).toBe(1);
      stub().finish("failed");
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "failed" })]);
      await turn("tu_2");
      await expect.poll(() => stub().prompts.length).toBe(2);
    });

    it("tells of a pass the program could not start, instead of leaving the turn open", async () => {
      const { open, turn, events, completed } = start({ open: () => ({
        start: async () => "sess_1",
        prompt: async () => { throw new Error("Wait for the current design pass to finish."); },
        interrupt: () => undefined, cutShortForSteer: () => false, answer: () => false, hasPendingQuestion: () => false, stop: () => undefined,
      }) });
      await open();
      await turn("tu_1");
      await expect.poll(() => completed().length).toBe(1);
      expect(completed()[0]).toMatchObject({ turnId: "tu_1", status: "failed" });
      expect(events.some((event) => event.type === "error" && event.turnId === "tu_1")).toBe(true);
    });
  });

  describe("steering", () => {
    it("shows the message now, cuts the pass short, and runs it in a new pass of the same turn", async () => {
      const { open, turn, steer, events, stub, completed } = start();
      await open();
      await turn("tu_1", "Report on every room");
      await expect.poll(() => stub().prompts.length).toBe(1);
      await steer("Make the kitchen bigger");
      expect(stub().cuts).toBe(1);
      expect(events).toContainEqual(expect.objectContaining({ type: "item.started", turnId: "tu_1", item: expect.objectContaining({ type: "userMessage", parts: [text("Make the kitchen bigger")] }) }));
      expect(events.some((event) => event.type === "error")).toBe(false);
      await expect.poll(() => stub().prompts.length).toBe(2);
      expect(stub().prompts[1]).toMatchObject({ turnId: "tu_1", parts: [text("Make the kitchen bigger")], context: "", continuation: { itemScope: "tu_1_pass2" } });
      // the first pass's end is not the turn's
      expect(completed()).toEqual([]);
      stub().finish("completed");
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "completed" })]);
      expect(events.filter((event) => event.type === "turn.started")).toHaveLength(1);
    });

    it("hands the message back when no pass is running for it", async () => {
      const { open, steer, events } = start();
      await open();
      await steer("Also a porch", "tu_old", "s_2");
      expect(events).toEqual([
        expect.objectContaining({ type: "thread.started" }),
        expect.objectContaining({ type: "error", code: "steerMissed", steerId: "s_2", willRetry: true }),
      ]);
    });

    it("hands queued messages back when the pass fails before reading them, before the turn's end is told", async () => {
      const { open, turn, steer, events, stub } = start({ cutEndsPass: false });
      await open();
      await turn("tu_1");
      await expect.poll(() => stub().prompts.length).toBe(1);
      await steer("Add a porch", "tu_1", "s_3");
      stub().finish("failed");
      expect(stub().prompts).toHaveLength(1);
      const missed = events.findIndex((event) => event.type === "error" && event.code === "steerMissed" && event.steerId === "s_3");
      const ended = events.findIndex((event) => event.type === "turn.completed" && event.status === "failed");
      expect(missed).toBeGreaterThan(-1);
      expect(missed).toBeLessThan(ended);
    });

    it("hands back a message the new pass could not start for, and fails the turn", async () => {
      let passes = 0;
      const { open, turn, steer, events, completed } = start({ open: (input) => ({
        start: async () => "sess_1",
        prompt: async (turnId: string) => {
          passes += 1;
          if (passes > 1) throw new Error("The session is gone.");
          await new Promise<void>((resolve) => setTimeout(resolve, 20));
          input.onEvent({ type: "turn.completed", threadId: input.threadId, turnId, status: "completed", durationMs: 1 });
        },
        interrupt: () => undefined, cutShortForSteer: () => true, answer: () => false, hasPendingQuestion: () => false, stop: () => undefined,
      }) });
      await open();
      await turn("tu_1");
      await steer("Add a porch", "tu_1", "s_4");
      await expect.poll(() => completed().length).toBe(1);
      expect(completed()[0]).toMatchObject({ turnId: "tu_1", status: "failed" });
      expect(events.some((event) => event.type === "error" && event.code === "steerMissed" && event.steerId === "s_4")).toBe(true);
    });
  });

  describe("a stop", () => {
    it("ends the pass that is running, once", async () => {
      const { open, turn, loop, stub, completed } = start();
      await open();
      await turn("tu_1");
      await expect.poll(() => stub().prompts.length).toBe(1);
      await loop.interruptTurn("th_1", "tu_1");
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "interrupted" })]);
      // the program's own answer to the cancel comes after, and tells nothing more
      stub().finish("interrupted");
      expect(completed()).toHaveLength(1);
    });

    it("is not told a second time by a session that says its pass ended after the turn already ended", async () => {
      const { open, turn, loop, stub, completed } = start();
      await open();
      await turn("tu_1");
      await expect.poll(() => stub().prompts.length).toBe(1);
      await loop.interruptTurn("th_1", "tu_1");
      expect(completed()).toHaveLength(1);
      // (a program that is slow to die, or says a failure after the cancel)
      stub().input.onEvent({ type: "turn.completed", threadId: "th_1", turnId: "tu_1", status: "failed", durationMs: 1 });
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "interrupted" })]);
    });

    it("wins over a steering message that has not run yet", async () => {
      const { open, turn, steer, loop, stub, completed } = start({ cutEndsPass: false });
      await open();
      await turn("tu_1", "Report on every room");
      await expect.poll(() => stub().prompts.length).toBe(1);
      await steer("Only the kitchen");
      await loop.interruptTurn("th_1", "tu_1");
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(stub().prompts).toHaveLength(1);
      expect(completed()).toEqual([expect.objectContaining({ status: "interrupted" })]);
    });

    it("ends a turn whose session is still opening, and no pass is run when it has opened", async () => {
      let opened!: () => void;
      const opens = new Promise<void>((resolve) => { opened = resolve; });
      const { open, turn, loop, stub, completed, adapter, events } = start({ opens });
      const opening = open();
      await expect.poll(() => adapter.owns("th_1")).toBe(true);
      const running = turn("tu_1");
      await expect.poll(() => events.some((event) => event.type === "item.started")).toBe(true);
      await loop.interruptTurn("th_1", "tu_1");
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "interrupted" })]);
      opened();
      await opening;
      await running;
      expect(stub().prompts).toEqual([]);
      expect(completed()).toHaveLength(1);
    });

    it("that arrived before its turn does ends the turn, once, and the turn that comes after it is not run", async () => {
      const { open, send, turn, loop, stub, completed } = start();
      await open();
      await loop.interruptTurn("th_1", "tu_early");
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_early", status: "interrupted" })]);
      await turn("tu_early");
      expect(stub().prompts).toEqual([]);
      expect(completed()).toHaveLength(1);
      await send({ type: "turn.interrupt", threadId: "th_1", turnId: "tu_other" });
    });
  });

  // The review of #200 (Sol, 2026-11-23), for these providers as it was for Claude: what a person who switches between AI programs meets.
  describe("a person who switches between AI programs", () => {
    it("is never refused or dropped when a request is sent right behind its conversation's start, whichever of the two reads the catalog first", async () => {
      // the start reads the catalog slowly, the turn quickly: the turn is ready first, and must wait for the conversation
      let reads = 0;
      const select: AcpHost["select"] = async (chosen) => {
        reads += 1;
        if (reads === 1) await new Promise((resolve) => setTimeout(resolve, 60));
        return { provider: "cursor", model: chosen.model.slice("cursor::".length), effort: chosen.effort };
      };
      const { events, send, turn, stub, completed } = start({ select });
      await Promise.all([send({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "Design." }), turn("tu_1", "A porch")]);
      await expect.poll(() => stub().prompts.length).toBe(1);
      stub().finish("completed");
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "completed" })]);
      expect(events.filter((event) => event.type === "error")).toEqual([]);
    });

    it("waits only for the conversation to be one, not for its session, so that the message shows at once", async () => {
      let opened!: () => void;
      const opens = new Promise<void>((resolve) => { opened = resolve; });
      const { send, turn, events } = start({ opens });
      const both = Promise.all([send({ type: "thread.start", threadId: "th_1", settings, developerInstructions: "Design." }), turn("tu_1", "A porch")]);
      await expect.poll(() => events.map((event) => event.type)).toEqual(["turn.started", "item.started"]);
      opened();
      await both;
    });

    it("does not take over a saved conversation of another provider, whatever the current default is, and never holds its session id", async () => {
      const { send, events, sessions, adapter } = start();
      // the default model is Cursor's (`settings`); the saved conversations are Claude's and ChatGPT's
      await send({ type: "thread.resume", threadId: "th_c", providerThread: { provider: "claude", id: "claude-session-7" }, settings, developerInstructions: "" });
      await send({ type: "thread.resume", threadId: "th_g", providerThread: { provider: "codex", id: "codex-thread-3" }, settings, developerInstructions: "" });
      expect(sessions).toHaveLength(0);
      expect(adapter.owns("th_c") || adapter.owns("th_g")).toBe(false);
      expect(events).toEqual([]);
    });

    it("goes on with its own provider's model and no other's effort when a saved conversation is resumed while the default is another provider's", async () => {
      const { send, events, stub } = start();
      await send({ type: "thread.resume", threadId: "th_1", providerThread: { provider: "cursor", id: "cursor-abc" }, settings: { model: "claude::claude-opus-5-5", effort: "high" }, developerInstructions: "" });
      expect(stub().resumeId).toBe("cursor-abc");
      expect(events.at(-1)).toMatchObject({ type: "thread.started", providerThread: { provider: "cursor", id: "cursor-abc" }, model: "cursor::cursor-default", effort: "" });
    });

    it("refuses a follow-up whose model is another provider's or ChatGPT's, instead of launching the program with it, and the next one on its own model runs", async () => {
      const { open, turn, events, stub } = start();
      await open();
      await turn("tu_x", "Hi", "th_1", { model: "gpt-5.6-sol", effort: "high" });
      await turn("tu_y", "Hi", "th_1", { model: "cursor-grok-4.6", effort: "high" });
      for (const turnId of ["tu_x", "tu_y"]) {
        expect(events).toContainEqual(expect.objectContaining({ type: "error", turnId, message: "Start a new conversation to switch AI providers." }));
        expect(events.filter((event) => event.type === "turn.completed" && event.turnId === turnId)).toEqual([expect.objectContaining({ status: "failed" })]);
      }
      expect(stub().prompts).toEqual([]);
      await turn("tu_2");
      await expect.poll(() => stub().prompts.length).toBe(1);
    });
  });

  describe("its name", () => {
    it("is made from the person's own first words when the first turn completes, once, and never over a title the person set", async () => {
      const { open, turn, adapter, stub, events } = start();
      const titles = () => events.filter((event) => event.type === "thread.title");
      await open();
      await turn("tu_1", "put a window over the sink please and a skylight");
      await expect.poll(() => stub().prompts.length).toBe(1);
      stub().finish("completed");
      await expect.poll(titles).toEqual([expect.objectContaining({ title: "Put a window over the sink" })]);
      await turn("tu_2", "something else");
      await expect.poll(() => stub().prompts.length).toBe(2);
      stub().finish("completed");
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(titles()).toHaveLength(1);

      await open("th_2");
      adapter.markTitled("th_2");
      await turn("tu_3", "put a window over the sink please", "th_2");
      await expect.poll(() => stub(1).prompts.length).toBe(1);
      stub(1).finish("completed");
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(titles()).toHaveLength(1);
    });

    it("is written by the program the conversation is with, from the person's first message, once, after the first turn completes", async () => {
      const asked: { provider: string; message: string }[] = [];
      const { open, turn, stub, events } = start({ title: async (provider, message) => { asked.push({ provider, message }); return "Add a south porch"; } });
      await open("th_g", { model: "grok::grok-4", effort: "" });
      await turn("tu_1", "put a porch on the south side", "th_g", { model: "grok::grok-4", effort: "" });
      await expect.poll(() => stub().prompts.length).toBe(1);
      stub().finish("completed");
      await expect.poll(() => events.filter((event) => event.type === "thread.title")).toEqual([expect.objectContaining({ title: "Add a south porch" })]);
      expect(asked).toEqual([{ provider: "grok", message: "put a porch on the south side" }]);
      await turn("tu_2", "something else", "th_g", { model: "grok::grok-4", effort: "" });
      await expect.poll(() => stub().prompts.length).toBe(2);
      stub().finish("completed");
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(asked).toHaveLength(1);
    });

    it.each([
      ["gives no title", async () => null],
      ["fails", async () => { throw new Error("The title took too long."); }],
    ])("is the person's own first words where the program %s", async (_name, title) => {
      const { open, turn, stub, events } = start({ title });
      await open();
      await turn("tu_1", "put a window over the sink please and a skylight");
      await expect.poll(() => stub().prompts.length).toBe(1);
      stub().finish("completed");
      await expect.poll(() => events.filter((event) => event.type === "thread.title")).toEqual([expect.objectContaining({ title: "Put a window over the sink" })]);
    });

    it("is not asked of the program for a turn that failed, or for a person who named the conversation", async () => {
      let asked = 0;
      const { open, turn, stub, adapter, events } = start({ title: async () => { asked += 1; return "A title"; } });
      await open();
      await turn("tu_1", "first");
      await expect.poll(() => stub().prompts.length).toBe(1);
      stub().finish("failed");
      adapter.markTitled("th_1");
      await turn("tu_2", "second");
      await expect.poll(() => stub().prompts.length).toBe(2);
      stub().finish("completed");
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(asked).toBe(0);
      expect(events.some((event) => event.type === "thread.title")).toBe(false);
    });

    it("is not made when the turn did not complete", async () => {
      const { open, turn, stub, events } = start();
      await open();
      await turn("tu_1", "put a window over the sink");
      await expect.poll(() => stub().prompts.length).toBe(1);
      stub().finish("failed");
      expect(events.some((event) => event.type === "thread.title")).toBe(false);
    });
  });

  describe("what a session was given to reach the house tools", () => {
    it("ends with the session when the conversation is deleted, and a turn that is running on it is not cut off by that", async () => {
      const { open, turn, adapter, ended, stub } = start();
      await open("th_idle");
      await open("th_busy");
      await turn("tu_1", "Hi", "th_busy");
      await expect.poll(() => stub(1).prompts.length).toBe(1);
      adapter.forget("th_idle");
      adapter.forget("th_busy");
      adapter.forget("th_unknown");
      expect(ended).toEqual(["th_idle"]);
      expect(stub(0).stopped).toBe(true);
      expect(stub(1).stopped).toBe(false);
      expect(adapter.owns("th_idle")).toBe(false);
      expect(adapter.owns("th_busy")).toBe(true);
    });

    it("ends with every session when the host stops, and a message that was waiting is not carried into a new pass", async () => {
      const { open, turn, steer, adapter, ended, stub, completed } = start({ cutEndsPass: false });
      await open("th_a");
      await open("th_b");
      await turn("tu_1", "Hi", "th_b");
      await expect.poll(() => stub(1).prompts.length).toBe(1);
      await steer("more", "tu_1", "s_1", "th_b");
      adapter.stop();
      expect(ended.sort()).toEqual(["th_a", "th_b"]);
      expect(stub(0).stopped && stub(1).stopped).toBe(true);
      expect(completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "interrupted" })]);
      expect(stub(1).prompts).toHaveLength(1);
      expect(adapter.owns("th_a") || adapter.owns("th_b")).toBe(false);
    });
  });

  describe("a question the program asks", () => {
    it("is answered by the conversation that asked it, and is told to be waiting for an answer while it is", async () => {
      const { open, send, adapter, stub } = start();
      await open("th_a");
      await open("th_b");
      expect(adapter.hasPendingQuestion()).toBe(false);
      stub(1).pending = true;
      expect(adapter.hasPendingQuestion()).toBe(true);
      await send({ type: "question.answer", requestId: "req_1", answers: { permission: { answers: ["Allow"] } } });
      expect(stub(0).answered).toEqual(["req_1"]);
      // (the first to say it is its own ends it: the second is not asked)
      expect(stub(1).answered).toEqual([]);
    });
  });
});

describe("the real session, with its program stood in for", () => {
  /** The first prompt runs until it is cancelled, like a long design pass; later ones answer at once. */
  function cursor(opts: { cancelSettles: boolean }) {
    const wire: string[] = [];
    const prompts: string[] = [];
    let cancelRunning: (() => void) | undefined;
    const harness = start({
      open: (input) => {
        const session = new AcpDesignSession({ provider: "cursor", threadId: input.threadId, scratch: input.scratch, onEvent: input.onEvent, onModels: () => undefined });
        Object.assign(session as unknown as Record<string, unknown>, {
          start: async () => {
            Object.assign(session as unknown as Record<string, unknown>, {
              sessionId: "session_1",
              applySessionConfig: async () => undefined,
              client: {
                request: (method: string, params: { prompt: { text?: string }[] }) => {
                  wire.push(method);
                  prompts.push(params.prompt.map((block) => block.text ?? "").join(" | "));
                  if (prompts.length > 1) return Promise.resolve({ stopReason: "end_turn" });
                  return new Promise((resolve) => { cancelRunning = () => resolve({ stopReason: "cancelled" }); });
                },
                notify: (method: string) => { wire.push(method); if (method === "session/cancel" && opts.cancelSettles) cancelRunning?.(); },
                kill: () => undefined,
              },
            });
            return "session_1";
          },
        });
        return session;
      },
    });
    return { ...harness, wire, prompts, settleCancel: () => cancelRunning?.() };
  }

  it("stops the running prompt and asks again with the message, in the same turn (Cursor cannot read a message mid-pass)", async () => {
    const { open, turn, steer, events, wire, prompts, completed } = cursor({ cancelSettles: true });
    await open();
    await turn("tu_1", "Report on every room");
    await expect.poll(() => prompts.length).toBe(1);
    await steer("Only the kitchen", "tu_1", "s_1");
    await expect.poll(() => prompts.length).toBe(2);
    expect(wire).toEqual(["session/prompt", "session/cancel", "session/prompt"]);
    expect(prompts[1]).toContain("Only the kitchen");
    expect(prompts[1]).not.toContain("Report on every room");
    await expect.poll(() => completed()).toEqual([expect.objectContaining({ turnId: "tu_1", status: "completed" })]);
    expect(events.some((event) => event.type === "error")).toBe(false);
    expect(events.filter((event) => event.type === "turn.started")).toHaveLength(1);
  });

  it("lets Stop win over a steering message that has not run yet", async () => {
    const { open, turn, steer, loop, wire, prompts, completed, settleCancel } = cursor({ cancelSettles: false });
    await open();
    await turn("tu_1", "Report on every room");
    await expect.poll(() => prompts.length).toBe(1);
    await steer("Only the kitchen", "tu_1", "s_1");
    await loop.interruptTurn("th_1", "tu_1");
    settleCancel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(wire.filter((method) => method === "session/prompt")).toHaveLength(1);
    expect(completed()).toEqual([expect.objectContaining({ status: "interrupted" })]);
  });
});
