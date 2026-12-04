#!/usr/bin/env node
/**
 * Live probe: does `codex app-server` expose Hearth-declared dynamic tools to the
 * model and route the model's calls back to us as `item/tool/call` requests?
 *
 * This is the go/no-go check for the agent harness.
 *
 *   node scripts/agent-probe-codex-tools.mjs                 # gpt-5.6-luna, effort low
 *   node scripts/agent-probe-codex-tools.mjs gpt-5.6-luna medium
 *   HEARTH_CODEX_HOME=~/.hearth/codex-home node scripts/agent-probe-codex-tools.mjs
 *
 * Exit code 0 = at least one dynamic tool call round-tripped.
 * Exit code 2 = turn finished without any tool call (dynamic tools not surfaced → use MCP fallback).
 * Exit code 3 = turn failed (auth / usage limit / protocol error). Read the log.
 *
 * Verified on codex-cli 0.154.0 (2026-09-14): `thread/start` accepts `dynamicTools`
 * when `initialize.capabilities.experimentalApi = true`; `model/list` returns
 * gpt-6-astra, gpt-5.6-sol, gpt-5.6-terra, gpt-5.6-luna, gpt-5.5 with per-model
 * `supportedReasoningEfforts`. The tool-call turn itself was blocked by the
 * ChatGPT usage limit during that run — rerun when the window resets.
 */
import { spawn } from "node:child_process";
import readline from "node:readline";
import os from "node:os";
import path from "node:path";

const MODEL = process.argv[2] ?? "gpt-5.6-luna";
const EFFORT = process.argv[3] ?? "low";
const codexHome = process.env.HEARTH_CODEX_HOME
  ? process.env.HEARTH_CODEX_HOME.replace(/^~(?=$|\/)/, os.homedir())
  : undefined;

const child = spawn("codex", ["app-server", "--listen", "stdio://"], {
  stdio: ["pipe", "pipe", "pipe"],
  cwd: os.tmpdir(),
  env: { ...process.env, RUST_LOG: "error", ...(codexHome ? { CODEX_HOME: codexHome } : {}) },
});
child.stderr.on("data", (d) => process.stderr.write(`[codex] ${d}`));
const rl = readline.createInterface({ input: child.stdout });

let nextId = 1;
const pending = new Map();
const request = (method, params) => {
  const id = nextId++;
  return new Promise((res, rej) => {
    pending.set(id, { res, rej, method });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
};
const respond = (id, result) => child.stdin.write(`${JSON.stringify({ id, result })}\n`);

const t0 = Date.now();
const log = (...a) => console.log(`+${((Date.now() - t0) / 1000).toFixed(2)}s`, ...a);
const toolCalls = [];
let turnStatus = null;

rl.on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return log("non-json line", line.slice(0, 200));
  }
  if (msg.id !== undefined && pending.has(msg.id) && msg.method === undefined) {
    const { res, rej, method } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) {
      log("RPC ERROR", method, JSON.stringify(msg.error).slice(0, 400));
      rej(msg.error);
    } else res(msg.result);
    return;
  }
  if (msg.id !== undefined && msg.method) {
    if (msg.method === "item/tool/call") {
      const p = msg.params;
      toolCalls.push(p);
      log("TOOL CALL", p.namespace ?? "-", p.tool, JSON.stringify(p.arguments));
      const result =
        p.tool === "select_elements"
          ? { selected: p.arguments.ids ?? [], note: "highlighted on canvas" }
          : p.tool === "add_room"
            ? { ok: true, id: `room_${Math.random().toString(36).slice(2, 7)}`, areaM2: 12 }
            : { ok: true };
      respond(msg.id, { success: true, contentItems: [{ type: "inputText", text: JSON.stringify(result) }] });
      return;
    }
    log("SERVER REQUEST", msg.method, JSON.stringify(msg.params).slice(0, 300));
    respond(msg.id, {});
    return;
  }
  const m = msg.method;
  if (!m) return;
  if (m === "item/agentMessage/delta") return void process.stdout.write(msg.params.delta);
  if (m === "item/reasoning/summaryTextDelta" || m === "item/reasoning/textDelta")
    return void process.stdout.write(`\x1b[2m${msg.params.delta}\x1b[0m`);
  if (m === "item/started" || m === "item/completed") {
    const it = msg.params.item;
    const extra =
      it.type === "dynamicToolCall" ? `${it.namespace ?? ""}/${it.tool} status=${it.status}` : it.type === "agentMessage" ? "" : JSON.stringify(it).slice(0, 160);
    return log(m, it.type, extra);
  }
  if (m === "turn/completed") {
    turnStatus = msg.params.turn.status;
    log("turn/completed", turnStatus, `${msg.params.turn.durationMs}ms`, msg.params.turn.error ? JSON.stringify(msg.params.turn.error).slice(0, 300) : "");
    return void finish();
  }
  if (m === "error") return log("ERROR", JSON.stringify(msg.params).slice(0, 500));
  if (m === "thread/tokenUsage/updated" || m === "account/rateLimits/updated") return;
  log("notif", m, JSON.stringify(msg.params).slice(0, 140));
});

function finish() {
  log(`dynamic tool calls round-tripped: ${toolCalls.length}`);
  child.kill();
  if (turnStatus === "failed") process.exit(3);
  process.exit(toolCalls.length > 0 ? 0 : 2);
}

const dynamicTools = [
  {
    type: "function",
    name: "select_elements",
    description: "Highlight/select elements on the Hearth canvas by id so the user sees what you are talking about.",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", items: { type: "string" } }, reason: { type: "string" } },
      required: ["ids"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "add_room",
    description: "Add a room to the house on the active level. Sizes in millimetres.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        roomType: { type: "string" },
        widthMm: { type: "number" },
        depthMm: { type: "number" },
      },
      required: ["name", "widthMm", "depthMm"],
      additionalProperties: false,
    },
  },
];

await request("initialize", {
  clientInfo: { name: "hearth-probe", title: "Hearth probe", version: "0.0.1" },
  capabilities: { experimentalApi: true, requestAttestation: false },
});
const models = await request("model/list", { limit: 50 });
for (const mo of models.data) {
  log(
    "model",
    mo.id,
    mo.hidden ? "(hidden)" : "",
    `efforts=${mo.supportedReasoningEfforts.map((e) => e.reasoningEffort).join(",")}`,
    `default=${mo.defaultReasoningEffort}`,
    `modalities=${mo.inputModalities.join(",")}`,
    mo.isDefault ? "DEFAULT" : "",
  );
}
const auth = await request("getAuthStatus", { includeToken: false, refreshToken: false }).catch(() => null);
log("auth", JSON.stringify(auth));

const started = await request("thread/start", {
  model: MODEL,
  cwd: path.join(os.tmpdir()),
  approvalPolicy: "never",
  sandbox: "read-only",
  ephemeral: true,
  developerInstructions:
    "You are Hearth, an architectural design assistant. The house lives on a canvas the user is looking at. You MUST act through the provided tools; never answer with JSON or shell commands. When the user mentions a room, call select_elements with its id before changing anything.",
  dynamicTools,
});
log("thread started", started.thread.id, "model=", started.model, "effort=", started.reasoningEffort);

await request("turn/start", {
  threadId: started.thread.id,
  input: [
    {
      type: "text",
      text: "The house has rooms kitchen (id room_k1) and living (id room_l1). Highlight the kitchen, then add a 3000 x 4000 mm bedroom named 'Bedroom 2'. Finish with one short sentence.",
      text_elements: [],
    },
  ],
  effort: EFFORT,
  summary: "auto",
});
log("turn started");
setTimeout(() => {
  log("TIMEOUT after 180s");
  finish();
}, 180_000);
