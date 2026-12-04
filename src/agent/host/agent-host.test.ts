import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HearthAgentHost, userInputFromParts } from "./agent-host";
import { CodexAppServerClient } from "./codex-client";
import { mapAuthMethod, mapModels, mapTurnStatus, parsePlanSteps, presentCodexError, authFromLoginCompleted, SIGN_IN_MESSAGE, isCapacityError, codexErrorCode, threadItemToAgentItem } from "./normalize";
import type { AgentEvent } from "@/agent/contracts";

const fake = path.join(process.cwd(), "scripts/fake-codex-app-server.mjs");

const OTHER_PARTNERS = ["HEARTH_CURSOR_BIN", "HEARTH_GROK_BIN", "HEARTH_OPENCODE_BIN", "HEARTH_ANTIGRAVITY_BIN"] as const;

/** Every ACP agent on this computer is put out of reach (a test must not find the programs of whoever runs it); returns what it was, to put back. */
function partnersMissing(dir: string): Record<(typeof OTHER_PARTNERS)[number], string | undefined> {
  const was = Object.fromEntries(OTHER_PARTNERS.map((key) => [key, process.env[key]])) as Record<(typeof OTHER_PARTNERS)[number], string | undefined>;
  for (const key of OTHER_PARTNERS) process.env[key] = path.join(dir, `missing-${key.toLowerCase()}`);
  return was;
}

function restorePartners(was: Record<(typeof OTHER_PARTNERS)[number], string | undefined>): void {
  for (const key of OTHER_PARTNERS) {
    if (was[key] === undefined) delete process.env[key];
    else process.env[key] = was[key];
  }
}

function tmpHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hearth-codex-"));
}

describe("codex client framing", () => {
  let host: HearthAgentHost | undefined;
  afterEach(async () => {
    await host?.stop();
  });

  it("round-trips initialize and model/list through the fake server", async () => {
    const events: AgentEvent[] = [];
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: tmpHome(),
      onEvent: (e) => events.push(e),
    });
    await host.start();
    await new Promise((r) => setTimeout(r, 80));
    const ready = events.find((e) => e.type === "host.ready");
    expect(ready?.type).toBe("host.ready");
    if (ready?.type === "host.ready") {
      expect(ready.models.some((m) => m.id === "gpt-5.6-luna")).toBe(true);
      expect(ready.account.authenticated).toBe(true);
      expect(ready.account.plan).toBe("Plus");
    }
  }, 10_000);

  it("passes a steering message to the running turn and shows it once", async () => {
    const scenarioFile = path.join(tmpHome(), "steer-turn.json");
    fs.writeFileSync(scenarioFile, JSON.stringify({
      authenticated: true,
      models: [{
        id: "gpt-5.6-luna", displayName: "Luna", description: "Fake catalog", hidden: false,
        supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
        defaultReasoningEffort: "medium", inputModalities: ["text"], isDefault: true,
      }],
      onTurnStart: [],
    }));
    const previous = process.env.HEARTH_FAKE_SCENARIO;
    process.env.HEARTH_FAKE_SCENARIO = scenarioFile;
    try {
      const events: AgentEvent[] = [];
      host = new HearthAgentHost({ codexBin: fake, codexHome: tmpHome(), onEvent: (event) => events.push(event) });
      await host.start();
      await host.handle({
        type: "thread.start", threadId: "th_steer",
        settings: { model: "gpt-5.6-luna", effort: "medium" }, developerInstructions: "test",
      });
      await host.handle({
        type: "turn.start", threadId: "th_steer", turnId: "tu_steer",
        input: [{ type: "text", text: "Draw a cottage" }], houseContext: "{}",
        settings: { model: "gpt-5.6-luna", effort: "medium" },
      });
      await host.handle({
        type: "turn.steer", threadId: "th_steer", turnId: "tu_steer", steerId: "s_1",
        input: [{ type: "text", text: "Add a porch" }],
      });
      await new Promise((resolve) => setTimeout(resolve, 100));
      const userTexts = events.flatMap((event) =>
        event.type === "item.started" && event.item.type === "userMessage" && event.turnId === "tu_steer"
          ? event.item.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
          : []);
      expect(userTexts).toEqual(["Draw a cottage", "Add a porch"]);
      expect(events.some((event) => event.type === "error")).toBe(false);

      await host.handle({
        type: "turn.steer", threadId: "th_steer", turnId: "tu_other", steerId: "s_2",
        input: [{ type: "text", text: "Too late" }],
      });
      expect(events.find((event) => event.type === "error")).toMatchObject({ code: "steerMissed", steerId: "s_2", willRetry: true });
    } finally {
      if (previous === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
      else process.env.HEARTH_FAKE_SCENARIO = previous;
    }
  }, 10_000);

  it("kills an unresponsive provider before confirming Stop", async () => {
    const scenarioFile = path.join(tmpHome(), "silent-turn.json");
    fs.writeFileSync(scenarioFile, JSON.stringify({
      authenticated: true,
      models: [{
        id: "gpt-5.6-luna", displayName: "Luna", description: "Fake catalog", hidden: false,
        supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
        defaultReasoningEffort: "medium", inputModalities: ["text"], isDefault: true,
      }],
      onTurnStart: [],
    }));
    const previous = process.env.HEARTH_FAKE_SCENARIO;
    process.env.HEARTH_FAKE_SCENARIO = scenarioFile;
    try {
      const events: AgentEvent[] = [];
      // (a provider that says nothing is taken down once the stop's wait is over: the wait is shortened, the path is the same)
      host = new HearthAgentHost({ codexBin: fake, codexHome: tmpHome(), onEvent: (event) => events.push(event), stopWaitMs: 300 });
      await host.start();
      await host.handle({
        type: "thread.start", threadId: "th_silent_stop",
        settings: { model: "gpt-5.6-luna", effort: "medium" }, developerInstructions: "test",
      });
      await host.handle({
        type: "turn.start", threadId: "th_silent_stop", turnId: "tu_silent_stop",
        input: [{ type: "text", text: "Test" }], houseContext: "{}",
        settings: { model: "gpt-5.6-luna", effort: "medium" },
      });
      const provider = (host as unknown as { codex: { client: CodexAppServerClient } }).codex.client;
      const stop = host.handle({ type: "turn.interrupt", threadId: "th_silent_stop", turnId: "tu_silent_stop" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(events.some((event) => event.type === "turn.completed" && event.turnId === "tu_silent_stop")).toBe(false);
      await stop;
      expect(provider.child.exitCode !== null || provider.child.signalCode !== null).toBe(true);
      expect(events.some((event) => event.type === "turn.completed" && event.turnId === "tu_silent_stop" && event.status === "interrupted")).toBe(true);
    } finally {
      if (previous === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
      else process.env.HEARTH_FAKE_SCENARIO = previous;
    }
  }, 10_000);

  it("ends a turn when the provider process exits unexpectedly", async () => {
    const scenarioFile = path.join(tmpHome(), "crashed-turn.json");
    fs.writeFileSync(scenarioFile, JSON.stringify({
      authenticated: true,
      models: [{
        id: "gpt-5.6-luna", displayName: "Luna", description: "Fake catalog", hidden: false,
        supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
        defaultReasoningEffort: "medium", inputModalities: ["text"], isDefault: true,
      }],
      onTurnStart: [],
    }));
    const previous = process.env.HEARTH_FAKE_SCENARIO;
    process.env.HEARTH_FAKE_SCENARIO = scenarioFile;
    try {
      const events: AgentEvent[] = [];
      host = new HearthAgentHost({ codexBin: fake, codexHome: tmpHome(), onEvent: (event) => events.push(event) });
      await host.start();
      await host.handle({
        type: "thread.start", threadId: "th_crash",
        settings: { model: "gpt-5.6-luna", effort: "medium" }, developerInstructions: "test",
      });
      await host.handle({
        type: "turn.start", threadId: "th_crash", turnId: "tu_crash",
        input: [{ type: "text", text: "Test" }], houseContext: "{}",
        settings: { model: "gpt-5.6-luna", effort: "medium" },
      });
      (host as unknown as { codex: { client: CodexAppServerClient } }).codex.client.kill();
      // the host says the turn failed when the provider's exit reaches it: wait for that, not for a time (a fixed 100 ms was too short on a busy machine)
      await vi.waitFor(() => expect(events.some((event) => event.type === "turn.completed" && event.turnId === "tu_crash" && event.status === "failed")).toBe(true), { timeout: 15_000 });
      expect(host.hasActiveTurn()).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
      else process.env.HEARTH_FAKE_SCENARIO = previous;
    }
  }, 10_000);

  it("relays a tool call and times out without a client", async () => {
    const events: AgentEvent[] = [];
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: tmpHome(),
      onEvent: (e) => events.push(e),
    });
    await host.start();
    await host.handle({
      type: "thread.start",
      threadId: "th_1",
      settings: { model: "gpt-5.6-luna", effort: "low" },
      developerInstructions: "test",
    });
    const calls: AgentEvent[] = [];
    const orig = host.onEvent.bind(host);
    host.onEvent = (event) => {
      orig(event);
      if (event.type === "tool.call") {
        calls.push(event);
        void host!.handle({
          type: "tool.result",
          callId: event.callId,
          result: { ok: true, text: "ok" },
        });
      }
    };
    await host.handle({
      type: "turn.start",
      threadId: "th_1",
      turnId: "tu_1",
      input: [{ type: "text", text: "Add a bedroom" }],
      houseContext: "{}",
      settings: { model: "gpt-5.6-luna", effort: "low" },
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(calls.some((e) => e.type === "tool.call" && e.tool.includes("select"))).toBe(true);
    expect(calls.some((e) => e.type === "tool.call" && e.tool.includes("add_room"))).toBe(true);
    expect(events.some((e) => e.type === "turn.completed")).toBe(true);
  });

  it("names the conversation after the first completed turn", async () => {
    const events: AgentEvent[] = [];
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: tmpHome(),
      onEvent: (e) => events.push(e),
    });
    await host.start();
    await host.handle({
      type: "thread.start",
      threadId: "th_title",
      settings: { model: "gpt-5.6-luna", effort: "medium" },
      developerInstructions: "test",
    });
    const orig = host.onEvent.bind(host);
    host.onEvent = (event) => {
      orig(event);
      if (event.type === "tool.call") {
        void host!.handle({
          type: "tool.result",
          callId: event.callId,
          result: { ok: true, text: "ok" },
        });
      }
    };
    await host.handle({
      type: "turn.start",
      threadId: "th_title",
      turnId: "tu_title",
      input: [{ type: "text", text: "Add a bedroom next to the kitchen" }],
      houseContext: "{}",
      settings: { model: "gpt-5.6-luna", effort: "medium" },
    });
    await new Promise((r) => setTimeout(r, 280));
    // (the host also puts the event's place in the journal on it: `journalSeq`)
    expect(events).toContainEqual({
      type: "thread.title",
      threadId: "th_title",
      title: "Add a bedroom",
      journalSeq: expect.any(Number),
      journalEpoch: expect.any(String),
    });
  }, 10_000);

  it("runs a picture-only visual review in a separate thread", async () => {
    const events: AgentEvent[] = [];
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: tmpHome(),
      onEvent: (event) => events.push(event),
    });
    await host.start();
    await host.handle({
      type: "visual.review",
      requestId: "review_1",
      images: ["data:image/jpeg;base64,AA=="],
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(events.find((event) => event.type === "visual.review.completed" && event.requestId === "review_1"))
      .toMatchObject({
        type: "visual.review.completed",
        problems: [{ imageIndex: 0, problem: "Door swing blocks the hall" }],
      });
    expect(events.some((event) => event.type === "tool.call")).toBe(false);
  }, 10_000);

  it("falls back to a signed-in Claude reviewer and offers the review only when one exists", async () => {
    const dir = tmpHome();
    const scenarioFile = path.join(dir, "no-picture-model.json");
    fs.writeFileSync(scenarioFile, JSON.stringify({
      authenticated: true,
      models: [{
        id: "gpt-5.6-luna", displayName: "Luna", description: "Fake catalog", hidden: false,
        supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
        defaultReasoningEffort: "medium", inputModalities: ["text"], isDefault: true,
      }],
      onTurnStart: [],
    }));
    const claude = path.join(dir, "claude");
    fs.writeFileSync(claude, `#!/usr/bin/env node
if (process.argv[2] === "auth") { console.log(JSON.stringify({ loggedIn: true })); process.exit(0); }
if (process.argv[2] === "--version") { console.log("2.1.282 (Claude Code)"); process.exit(0); }
let input = "";
process.stdin.on("data", (chunk) => { input += chunk; });
process.stdin.on("end", () => {
  const onlyPictures = JSON.parse(input).message.content.every((part) => part.type === "image" || /^Image \\d+$/.test(part.text));
  console.log(JSON.stringify({ type: "result", subtype: "success", result: "", structured_output: { problems: onlyPictures ? [{ imageIndex: 0, problem: "The stair lands in a wall" }] : [] } }));
});
`, { mode: 0o755 });
    const previous = { scenario: process.env.HEARTH_FAKE_SCENARIO, claude: process.env.HEARTH_CLAUDE_BIN, ...partnersMissing(dir) };
    process.env.HEARTH_FAKE_SCENARIO = scenarioFile;
    try {
      process.env.HEARTH_CLAUDE_BIN = path.join(dir, "missing-claude");
      const events: AgentEvent[] = [];
      host = new HearthAgentHost({ codexBin: fake, codexHome: tmpHome(), onEvent: (event) => events.push(event) });
      await host.start();
      await host.whenPartnersChecked();
      expect(host.visualReviewAvailable()).toBe(false);
      await host.handle({ type: "visual.review", requestId: "review_none", images: ["data:image/jpeg;base64,AA=="] });
      expect(events.find((event) => event.type === "visual.review.completed" && event.requestId === "review_none"))
        .toMatchObject({ problems: [], error: "No independent reviewer is available right now." });
      await host.stop();

      process.env.HEARTH_CLAUDE_BIN = claude;
      host = new HearthAgentHost({ codexBin: fake, codexHome: tmpHome(), onEvent: (event) => events.push(event) });
      await host.start();
      await host.whenPartnersChecked();
      expect(host.visualReviewAvailable()).toBe(true);
      await host.handle({ type: "visual.review", requestId: "review_claude", images: ["data:image/jpeg;base64,AA=="] });
      for (let i = 0; i < 50 && !events.some((event) => event.type === "visual.review.completed" && event.requestId === "review_claude"); i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      expect(events.find((event) => event.type === "visual.review.completed" && event.requestId === "review_claude"))
        .toMatchObject({ problems: [{ imageIndex: 0, problem: "The stair lands in a wall" }] });
    } finally {
      if (previous.scenario === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
      else process.env.HEARTH_FAKE_SCENARIO = previous.scenario;
      if (previous.claude === undefined) delete process.env.HEARTH_CLAUDE_BIN;
      else process.env.HEARTH_CLAUDE_BIN = previous.claude;
      restorePartners(previous);
    }
  }, 15_000);

  it("falls back to a signed-in Cursor (or another ACP agent) when there is no picture model and no Claude, and its answer is the review", async () => {
    const dir = tmpHome();
    const scenarioFile = path.join(dir, "no-picture-model.json");
    fs.writeFileSync(scenarioFile, JSON.stringify({
      authenticated: true,
      models: [{ id: "gpt-5.6-luna", displayName: "Luna", description: "Fake catalog", hidden: false, supportedReasoningEfforts: [{ reasoningEffort: "medium" }], defaultReasoningEffort: "medium", inputModalities: ["text"], isDefault: true }],
      onTurnStart: [],
    }));
    const acpScenario = path.join(dir, "acp-scenario.json");
    fs.writeFileSync(acpScenario, JSON.stringify({ turns: [[{ say: '{"problems":[{"imageIndex":0,"problem":"The stair lands in a wall"}]}' }]] }));
    const previous = { scenario: process.env.HEARTH_FAKE_SCENARIO, claude: process.env.HEARTH_CLAUDE_BIN, acp: process.env.HEARTH_FAKE_ACP, ...partnersMissing(dir) };
    process.env.HEARTH_FAKE_SCENARIO = scenarioFile;
    process.env.HEARTH_CLAUDE_BIN = path.join(dir, "missing-claude");
    process.env.HEARTH_FAKE_ACP = acpScenario;
    process.env.HEARTH_CURSOR_BIN = path.join(process.cwd(), "scripts/fake-acp.mjs");
    try {
      const events: AgentEvent[] = [];
      host = new HearthAgentHost({ codexBin: fake, codexHome: tmpHome(), onEvent: (event) => events.push(event) });
      await host.start();
      await host.whenPartnersChecked();
      expect(host.visualReviewAvailable()).toBe(true);
      await host.handle({ type: "visual.review", requestId: "review_acp", images: ["data:image/jpeg;base64,AA=="] });
      await expect.poll(() => events.find((event) => event.type === "visual.review.completed" && event.requestId === "review_acp"), { timeout: 10_000 })
        .toMatchObject({ problems: [{ imageIndex: 0, problem: "The stair lands in a wall" }] });
    } finally {
      if (previous.scenario === undefined) delete process.env.HEARTH_FAKE_SCENARIO;
      else process.env.HEARTH_FAKE_SCENARIO = previous.scenario;
      if (previous.claude === undefined) delete process.env.HEARTH_CLAUDE_BIN;
      else process.env.HEARTH_CLAUDE_BIN = previous.claude;
      if (previous.acp === undefined) delete process.env.HEARTH_FAKE_ACP;
      else process.env.HEARTH_FAKE_ACP = previous.acp;
      restorePartners(previous);
    }
  }, 20_000);

  it("emits discarded turns on rollback", async () => {
    const events: AgentEvent[] = [];
    host = new HearthAgentHost({
      codexBin: fake,
      codexHome: tmpHome(),
      onEvent: (e) => events.push(e),
    });
    await host.start();
    await host.handle({
      type: "thread.rollback",
      threadId: "th_1",
      turnIds: ["tu_1"],
    });
    expect(events.some((e) => e.type === "turn.discarded" && e.turnId === "tu_1")).toBe(true);
  });

  it("keeps Claude models when ChatGPT cannot start", async () => {
    const binDir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-partner-"));
    const claude = path.join(binDir, "claude");
    const codex = path.join(binDir, "codex");
    fs.writeFileSync(claude, "#!/usr/bin/env node\nprocess.stdout.write('{\"loggedIn\":true}\\n');\n");
    fs.writeFileSync(codex, "#!/usr/bin/env node\nprocess.exit(1);\n");
    fs.chmodSync(claude, 0o755);
    fs.chmodSync(codex, 0o755);
    const previous = process.env.HEARTH_CLAUDE_BIN;
    const previousState = process.env.HEARTH_STATE_DIR;
    process.env.HEARTH_CLAUDE_BIN = claude;
    process.env.HEARTH_STATE_DIR = path.join(binDir, "state");
    const events: AgentEvent[] = [];
    try {
      host = new HearthAgentHost({
        codexBin: codex,
        codexHome: tmpHome(),
        onEvent: (e) => events.push(e),
      });
      await host.start();
      await host.whenPartnersChecked();
      // The latest snapshot: sign-in checks answer after ChatGPT's first one.
      const ready = events.findLast((e) => e.type === "host.ready");
      expect(ready?.type).toBe("host.ready");
      if (ready?.type !== "host.ready") return;
      expect(ready.models.some((model) => model.provider === "claude" && model.unavailable !== true)).toBe(true);
      expect(ready.providers?.find((provider) => provider.id === "claude")).toMatchObject({
        installed: true,
        authenticated: true,
        status: "ready",
      });
      expect(ready.providers?.find((provider) => provider.id === "codex")?.installed).toBe(true);
      expect(ready.account.authenticated).toBe(false);
      expect(ready.account.partnerLabel).toBe("Claude");
      expect(ready.defaultProvider).toBe("claude");
    } finally {
      if (previous === undefined) delete process.env.HEARTH_CLAUDE_BIN;
      else process.env.HEARTH_CLAUDE_BIN = previous;
      if (previousState === undefined) delete process.env.HEARTH_STATE_DIR;
      else process.env.HEARTH_STATE_DIR = previousState;
      fs.rmSync(binDir, { recursive: true, force: true });
    }
  });

  it("surfaces the original capacity message instead of switching on its own", async () => {
    const previous = process.env.HEARTH_FAKE_CAPACITY;
    process.env.HEARTH_FAKE_CAPACITY = "1";
    const events: AgentEvent[] = [];
    try {
      host = new HearthAgentHost({
        codexBin: fake,
        codexHome: tmpHome(),
        onEvent: (e) => events.push(e),
      });
      await host.start();
      await host.handle({
        type: "thread.start",
        threadId: "th_cap",
        settings: { model: "gpt-5.6-luna", effort: "low" },
        developerInstructions: "test",
      });
      await host.handle({
        type: "turn.start",
        threadId: "th_cap",
        turnId: "tu_cap",
        input: [{ type: "text", text: "Add another level" }],
        houseContext: "{}",
        settings: { model: "gpt-5.6-luna", effort: "low" },
      });
      await new Promise((r) => setTimeout(r, 80));
      const failed = events.find((e) => e.type === "turn.completed");
      expect(failed).toMatchObject({
        type: "turn.completed",
        status: "failed",
        error: {
          message: "Selected model is at capacity. Please try a different model.",
          code: "serverOverloaded",
        },
      });
    } finally {
      if (previous === undefined) delete process.env.HEARTH_FAKE_CAPACITY;
      else process.env.HEARTH_FAKE_CAPACITY = previous;
    }
  });
});

describe("hidden repair continuation input", () => {
  it("passes an attached file path to the agent", () => {
    const input = userInputFromParts("", [{ type: "file", name: "survey.pdf", path: "/tmp/hearth/survey.pdf", bytes: 24 }]);
    expect(input).toHaveLength(1);
    expect((input[0] as { text: string }).text).toContain('/tmp/hearth/survey.pdf');
    expect((input[0] as { text: string }).text).toContain('survey.pdf');
  });

  it("sends the internal snapshot to Codex without adding a visible user message", () => {
    const context = `${"Internal house snapshot. Do not quote or repeat this to the person:"}\n{"house":{"name":"Courtyard home"},"internalRepair":{"unresolvedFindings":[{"id":"arch.egress.room1"}]}}`;
    const input = userInputFromParts(context, []);
    expect(input).toHaveLength(1);
    const text = (input[0] as { text: string }).text;
    expect(text).toContain('"internalRepair"');
    expect(text).toContain("arch.egress.room1");
    expect(userInputFromParts("", [])).toEqual([]);
  });

  it("adds continuation reference images to provider input without adding them to the user message", () => {
    const image = { type: "image" as const, dataUrl: "data:image/png;base64,AA==", name: "site.png", mime: "image/png" as const, bytes: 1 };
    const input = userInputFromParts("internal snapshot", [], [image]);
    expect(input).toHaveLength(2);
    expect((input[0] as { text: string }).text).toContain("internal snapshot");
    expect(input[1]).toEqual({ type: "image", url: image.dataUrl });
    // Host emits its visible user message from command.input, which remains empty for continuations.
    expect(userInputFromParts("", [])).toEqual([]);
  });
});

describe("normalizer", () => {
  it("maps models and hides hidden rows", () => {
    const models = mapModels({
      data: [
        {
          id: "gpt-5.6-luna",
          displayName: "Luna",
          description: "",
          hidden: false,
          supportedReasoningEfforts: [{ reasoningEffort: "low" }],
          defaultReasoningEffort: "medium",
          inputModalities: ["text", "image"],
          isDefault: true,
        },
        { id: "secret", hidden: true, displayName: "X", description: "", supportedReasoningEfforts: [], defaultReasoningEffort: "low", inputModalities: [], isDefault: false },
      ],
    });
    expect(models.map((m) => m.id)).toEqual(["gpt-5.6-luna"]);
    expect(models[0]?.supportsImages).toBe(true);
  });

  it("maps dynamic tool items and commandExecution to other", () => {
    const tool = threadItemToAgentItem({
      type: "dynamicToolCall",
      id: "it1",
      namespace: "editor",
      tool: "select",
      arguments: { ids: ["a"] },
      status: "inProgress",
    });
    expect(tool.type).toBe("toolCall");
    if (tool.type === "toolCall") {
      expect(tool.tool).toBe("editor_select");
      expect(tool.status).toBe("running");
    }
    const cmd = threadItemToAgentItem({ type: "commandExecution", id: "it2", command: "ls" });
    expect(cmd.type).toBe("other");
  });

  it("maps a completed dynamic tool with success:false to failed", () => {
    const tool = threadItemToAgentItem({
      type: "dynamicToolCall",
      id: "it_fail",
      namespace: "house",
      tool: "get_element",
      arguments: { id: "room_upper_west" },
      status: "completed",
      success: false,
    });
    expect(tool.type).toBe("toolCall");
    if (tool.type === "toolCall") {
      expect(tool.tool).toBe("house_get_element");
      expect(tool.status).toBe("failed");
    }
  });

  it("maps turn status and plan steps", () => {
    expect(mapTurnStatus("interrupted")).toBe("interrupted");
    expect(parsePlanSteps("- [x] Add walls\n- [ ] Add a room")).toEqual([
      { step: "Add walls", status: "completed" },
      { step: "Add a room", status: "pending" },
    ]);
  });

  it("hides OpenAI 401s behind a ChatGPT sign-in prompt", () => {
    expect(
      presentCodexError(
        "unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses",
      ),
    ).toBe(SIGN_IN_MESSAGE);
    expect(presentCodexError("rate limited")).toBe("rate limited");
    expect(
      presentCodexError("Selected model is at capacity. Please try a different model.", "serverOverloaded"),
    ).toBe("Selected model is at capacity. Please try a different model.");
    expect(isCapacityError("Selected model is at capacity. Please try a different model.")).toBe(true);
    expect(codexErrorCode({ message: "x", codexErrorInfo: "serverOverloaded" })).toBe("serverOverloaded");
    expect(mapAuthMethod("chatgpt")).toBe("chatgpt");
    expect(authFromLoginCompleted({ success: false })).toEqual({
      authenticated: false,
      authMethod: "none",
    });
    expect(authFromLoginCompleted({ success: true })).toEqual({
      authenticated: true,
      authMethod: "chatgpt",
    });
  });
});

describe("codex client spawn kill", () => {
  it("kills a fake server", async () => {
    const client = CodexAppServerClient.spawn(process.execPath, [fake], {
      cwd: os.tmpdir(),
      env: process.env,
    });
    await client.request("initialize", {
      clientInfo: { name: "hearth", title: "Hearth", version: "0" },
      capabilities: { experimentalApi: true, requestAttestation: false },
    });
    client.kill();
  });
});
