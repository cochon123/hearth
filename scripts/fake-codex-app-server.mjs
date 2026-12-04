#!/usr/bin/env node
/**
 * Fake Codex app-server for tests. Speaks newline-delimited JSON-RPC on stdio.
 *
 *   node scripts/fake-codex-app-server.mjs
 *   HEARTH_FAKE_SCENARIO=path/to/scenario.json node scripts/fake-codex-app-server.mjs
 */
import fs from "node:fs";
import readline from "node:readline";

const scenarioPath = process.env.HEARTH_FAKE_SCENARIO;
const loadScenario = () => (scenarioPath && fs.existsSync(scenarioPath)
  ? { ...defaultScenario(), ...JSON.parse(fs.readFileSync(scenarioPath, "utf8")) }
  : defaultScenario());
let scenario = loadScenario();

function defaultScenario() {
  return {
    models: [
      {
        id: "gpt-5.6-luna",
        displayName: "Luna",
        description: "Fake catalog",
        hidden: false,
        supportedReasoningEfforts: [
          { reasoningEffort: "low" },
          { reasoningEffort: "medium" },
          { reasoningEffort: "high" },
        ],
        defaultReasoningEffort: "medium",
        inputModalities: ["text", "image"],
        isDefault: true,
      },
      {
        id: "gpt-6-astra",
        displayName: "Astra",
        description: "Fake catalog",
        hidden: false,
        supportedReasoningEfforts: [
          { reasoningEffort: "low" },
          { reasoningEffort: "medium" },
          { reasoningEffort: "high" },
        ],
        defaultReasoningEffort: "medium",
        inputModalities: ["text", "image"],
        isDefault: false,
      },
      {
        id: "gpt-6-sol",
        displayName: "Sol",
        description: "Fake visual reviewer",
        hidden: false,
        supportedReasoningEfforts: [{ reasoningEffort: "high" }],
        defaultReasoningEffort: "high",
        inputModalities: ["text", "image"],
        isDefault: false,
      },
    ],
    authenticated: true,
    onTurnStart: [
      {
        delayMs: 5,
        notification: {
          method: "item/started",
          params: {
            threadId: "codex-thread",
            turnId: "codex-turn",
            item: { type: "reasoning", id: "it_r", summary: ["Looking at the kitchen"], content: [] },
            startedAtMs: 0,
          },
        },
      },
      {
        delayMs: 15,
        request: {
          method: "item/tool/call",
          params: {
            threadId: "codex-thread",
            turnId: "codex-turn",
            callId: "call_select",
            itemId: "it_select",
            namespace: "editor",
            tool: "select",
            arguments: { ids: ["gf_room_kitchen"] },
          },
        },
      },
      {
        delayMs: 25,
        request: {
          method: "item/tool/call",
          params: {
            threadId: "codex-thread",
            turnId: "codex-turn",
            callId: "call_room",
            itemId: "it_room",
            namespace: "architecture",
            tool: "add_room",
            arguments: {
              levelId: "lvl_ground",
              name: "Bedroom 2",
              roomType: "bedroom",
              polygon: [
                { x: 20000, y: 200 },
                { x: 24000, y: 200 },
                { x: 24000, y: 4200 },
                { x: 20000, y: 4200 },
              ],
            },
          },
        },
      },
      {
        delayMs: 35,
        request: {
          method: "item/tool/call",
          params: {
            threadId: "codex-thread",
            turnId: "codex-turn",
            callId: "call_validate",
            itemId: "it_validate",
            namespace: "house",
            tool: "validate",
            arguments: {},
          },
        },
      },
      {
        delayMs: 50,
        notification: {
          method: "item/started",
          params: {
            threadId: "codex-thread",
            turnId: "codex-turn",
            item: { type: "agentMessage", id: "it_msg", text: "", phase: "final_answer" },
            startedAtMs: 0,
          },
        },
      },
      {
        delayMs: 60,
        notification: {
          method: "item/agentMessage/delta",
          params: {
            threadId: "codex-thread",
            turnId: "codex-turn",
            itemId: "it_msg",
            delta: "Added a bedroom next to the kitchen.",
          },
        },
      },
      {
        delayMs: 70,
        notification: {
          method: "item/completed",
          params: {
            threadId: "codex-thread",
            turnId: "codex-turn",
            item: {
              type: "agentMessage",
              id: "it_msg",
              text: "Added a bedroom next to the kitchen.",
              phase: "final_answer",
            },
          },
        },
      },
      {
        delayMs: 80,
        notification: {
          method: "turn/completed",
          params: {
            threadId: "codex-thread",
            turn: { id: "codex-turn", status: "completed", durationMs: 80, error: null, items: [] },
          },
        },
      },
    ],
  };
}

const write = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
let threadId = "codex-thread";
let turnId = "codex-turn";

let nextId = 0;
let turnNumber = 0;
let scenarioId = scenario.id;
const toolReplies = new Map();
function playTurn(threadId, turnId) {
  // `scenario.turns` scripts each turn of a conversation in order (the last one repeats); without it every turn plays `onTurnStart`.
  const script = Array.isArray(scenario.turns) && scenario.turns.length > 0 ? scenario.turns[Math.min(turnNumber, scenario.turns.length - 1)] : scenario;
  turnNumber += 1;
  const steps = script.onTurnStart ?? [];
  const requests = [];
  for (const step of steps) {
    if (step.request) {
      const id = `req_${++nextId}`;
      requests.push(new Promise((resolve) => toolReplies.set(id, resolve)));
      setTimeout(() => {
        const params = structuredClone(step.request.params ?? {});
        params.threadId = threadId;
        params.turnId = turnId;
        write({ id, method: step.request.method, params });
      }, step.delayMs ?? 0);
    }
    if (step.notification) {
      const precedingRequests = step.afterToolReplies ? [...requests] : [];
      setTimeout(async () => {
        if (precedingRequests.length) await Promise.all(precedingRequests);
        const n = structuredClone(step.notification);
        if (n.params) {
          n.params.threadId = threadId;
          n.params.turnId = turnId;
          if (n.params.turn) n.params.turn.id = turnId;
        }
        write(n);
      }, step.delayMs ?? 0);
    }
  }
}

const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  if (msg.id !== undefined && msg.method === undefined) {
    toolReplies.get(msg.id)?.();
    toolReplies.delete(msg.id);
    return;
  }
  if (!msg.method) return;
  if (msg.method === "initialize") {
    write({ id: msg.id, result: { userAgent: "fake-codex" } });
    return;
  }
  if (msg.method === "model/list") {
    write({ id: msg.id, result: { data: scenario.models, nextCursor: null } });
    return;
  }
  if (msg.method === "getAuthStatus") {
    write({
      id: msg.id,
      result: {
        authMethod: scenario.authenticated === false ? null : "chatgpt",
        requiresOpenaiAuth: false,
      },
    });
    return;
  }
  if (msg.method === "account/read") {
    write({
      id: msg.id,
      result: {
        account: scenario.authenticated === false
          ? null
          : { type: "chatgpt", email: "fake@example.com", planType: scenario.planType ?? "plus" },
        requiresOpenaiAuth: true,
      },
    });
    return;
  }
  if (msg.method === "thread/start") {
    // Reviewer and title threads are side conversations; the scripted turn keeps its own ids.
    const startedId = `codex-thread-${Date.now()}-${++nextId}${msg.params?.ephemeral ? "-side" : ""}`;
    if (!msg.params?.ephemeral) threadId = startedId;
    write({
      id: msg.id,
      result: {
        thread: { id: startedId },
        model: msg.params?.model ?? "gpt-5.6-luna",
        reasoningEffort: "medium",
      },
    });
    return;
  }
  if (msg.method === "thread/resume") {
    threadId = msg.params?.threadId ?? threadId;
    write({ id: msg.id, result: { thread: { id: threadId } } });
    return;
  }
  if (msg.method === "thread/rollback" || msg.method === "thread/revert") {
    write({ id: msg.id, result: { thread: { id: threadId, turns: [] } } });
    return;
  }
  if (msg.method === "turn/start") {
    const schema = msg.params?.outputSchema;
    const side = Boolean(schema && typeof schema === "object");
    const startedTurnId = `codex-turn-${Date.now()}-${++nextId}${side ? "-side" : ""}`;
    const startedThreadId = String(msg.params?.threadId ?? threadId);
    if (!side) turnId = startedTurnId;
    write({ id: msg.id, result: { turn: { id: startedTurnId } } });
    write({ method: "turn/started", params: { threadId: startedThreadId, turn: { id: startedTurnId } } });
    if (schema && typeof schema === "object" && schema.properties?.problems) {
      const reviewThreadId = startedThreadId;
      const reviewTurnId = startedTurnId;
      const input = Array.isArray(msg.params?.input) ? msg.params.input : [];
      const pictureOnly = input.some((part) => part.type === "image") &&
        input.every((part) => part.type === "image" || (part.type === "text" && /^Image \d+$/.test(part.text)));
      const problems = pictureOnly ? [{ imageIndex: 0, problem: "Door swing blocks the hall" }] : [];
      setTimeout(() => write({ method: "item/completed", params: {
        threadId: reviewThreadId,
        turnId: reviewTurnId,
        item: { type: "agentMessage", id: "it_visual_review", text: JSON.stringify({ problems }), phase: "final_answer" },
      } }), 10);
      setTimeout(() => write({ method: "turn/completed", params: {
        threadId: reviewThreadId,
        turn: { id: reviewTurnId, status: "completed", durationMs: 20, error: null, items: [] },
      } }), 20);
      return;
    }
    if (schema && typeof schema === "object" && schema.properties?.title) {
      const inputText = Array.isArray(msg.params?.input)
        ? msg.params.input.map((row) => String(row?.text ?? "")).join("\n")
        : "";
      const title = /bedroom/i.test(inputText) ? "Add a bedroom" : "House conversation";
      const titleThreadId = startedThreadId;
      const titleTurnId = startedTurnId;
      setTimeout(() => {
        write({
          method: "item/completed",
          params: {
            threadId: titleThreadId,
            turnId: titleTurnId,
            item: {
              type: "agentMessage",
              id: "it_title",
              text: JSON.stringify({ title }),
              phase: "final_answer",
            },
          },
        });
      }, 10);
      setTimeout(() => {
        write({
          method: "turn/completed",
          params: {
            threadId: titleThreadId,
            turn: { id: titleTurnId, status: "completed", durationMs: 12, error: null, items: [] },
          },
        });
      }, 20);
      return;
    }
    const model = String(msg.params?.model ?? "");
    if (process.env.HEARTH_FAKE_CAPACITY === "1" && model.includes("luna")) {
      setTimeout(() => {
        write({
          method: "turn/completed",
          params: {
            threadId,
            turn: {
              id: turnId,
              status: "failed",
              durationMs: 12,
              error: {
                message: "Selected model is at capacity. Please try a different model.",
                codexErrorInfo: "serverOverloaded",
              },
            },
          },
        });
      }, 8);
      return;
    }
    // A driver that scripts one turn after another writes the next scenario file before it asks for the turn.
    if (process.env.HEARTH_FAKE_RELOAD === "1") {
      scenario = loadScenario();
      // a new script (a new `id`) starts counting its turns from the first
      if (scenario.id !== scenarioId) {
        scenarioId = scenario.id;
        turnNumber = 0;
      }
    }
    playTurn(startedThreadId, startedTurnId);
    return;
  }
  if (msg.method === "turn/interrupt" && scenario.finishOnInterrupt) {
    write({ id: msg.id, result: {} });
    write({ method: "turn/completed", params: { threadId: msg.params.threadId,
      turn: { id: msg.params.turnId, status: "interrupted", durationMs: 1, items: [] } } });
    return;
  }
  if (msg.method === "turn/steer") {
    // Like Codex: steering must name the running turn, and the message is echoed back.
    if (msg.params?.expectedTurnId !== turnId) {
      write({ id: msg.id, error: { code: -32600, message: "expectedTurnId does not match the active turn" } });
      return;
    }
    write({ id: msg.id, result: { turnId } });
    write({ method: "item/started", params: { threadId: msg.params.threadId, turnId,
      item: { type: "userMessage", id: `steer-${++nextId}`, content: msg.params.input } } });
    return;
  }
  if (msg.method === "turn/interrupt" || msg.method === "account/logout") {
    write({ id: msg.id, result: {} });
    return;
  }
  if (msg.method === "account/login/start") {
    const type = msg.params?.type ?? "chatgpt";
    if (type === "chatgptDeviceCode") {
      write({
        id: msg.id,
        result: { type, loginId: "login_1", verificationUrl: "https://example.test/device", userCode: "WXYZ" },
      });
    } else {
      write({
        id: msg.id,
        result: { type, loginId: "login_1", authUrl: "https://example.test/auth" },
      });
    }
    setTimeout(() => write({ method: "account/login/completed", params: { success: true } }), 20);
    return;
  }
  write({ id: msg.id, result: {} });
});
