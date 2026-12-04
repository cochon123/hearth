#!/usr/bin/env node
/**
 * A fake ACP agent (the programs Hearth runs as `grok agent stdio` (Grok Build), `cursor-agent acp` (the older Cursor), `opencode acp`...), for tests and the real-app-check only. It is never shipped (`desktop/electron-builder.yml` packs
 * `desktop/dist/*.cjs` and nothing from `scripts/`; `fake-programs.test.ts` keeps it so).
 *
 * It speaks what Hearth speaks to the person's own program: `models` and `about` answer a sign-in (Grok Build's check and the older Cursor's), `--version` a version, and `acp` (or `agent stdio`) is the protocol, over stdin and stdout, one JSON message
 * to a line: `initialize`, `authenticate`, `session/new` (and `session/load` / `session/resume`), `session/set_config_option`, `session/prompt`, `session/cancel`, `cursor/list_available_models`.
 * What it answers to `initialize` and `session/new` is what the real program answered: Grok Build's handshake when it is run as `agent stdio` (`src/agent/host/fixtures/grok/handshake.recorded.jsonl`), Cursor's
 * otherwise (`src/agent/host/fixtures/cursor/hello.recorded.jsonl`, recorded from the installed, signed-in `cursor-agent`), or another program's (`HEARTH_FAKE_ACP_RECORDING`).
 *
 *   HEARTH_FAKE_ACP=path/to/scenario.json
 *     { "turns": [ [ step, ... ], ... ], "loggedIn": true, "version": "2026.10.22" }
 *   one list of steps for each `session/prompt` the program gets, in order (a pass that was cut short counts, as it is a prompt); the last list is repeated. The file is read again at each prompt. A step is one of:
 *     { "say": "text" }                          streamed text (`agent_message_chunk`)
 *     { "think": "text" }                        streamed thinking (`agent_thought_chunk`)
 *     { "plan": ["a step", ...] }                a plan
 *     { "tool": "house_inspect", "args": {} }     a tool call, made on the MCP server the program was given in `session/new` (a header with the grant), shown as `tool_call` and `tool_call_update`
 *     { "ask": "Allow this?" }                    a permission request (`session/request_permission`), waited for; what was chosen is written to the seen file
 *     { "wait": 200 }                            waits (ms)
 *     { "fail": "message" }                      answers the prompt with an error
 *     { "hang": true }                           does nothing until the prompt is cancelled (`session/cancel`), then ends it as cancelled
 *     { "replay": "path.jsonl" }                 streams a recorded exchange's updates, then its answer
 *   a prompt that asks for one JSON object that matches a schema (a title, a picture review: the one-shots of `src/agent/host/acp-one-shot.ts`) is answered with `scenario.oneShot` as JSON, when the scenario has
 *   one, and is not counted among the prompts; `scenario.oneShot` as `{ "fail": true }` answers it with an error.
 *   what it was run with (arguments, the MCP servers it was given and the names of their headers, whether the daemon's token was in its environment, which session it was asked to load) is written to `<cwd>/.fake-acp-seen.json`,
 *   and what each house tool answered to `<cwd>/.fake-acp-tools.jsonl`.
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const scenarioPath = process.env.HEARTH_FAKE_ACP;
// (read again at each prompt: the program lives as long as the conversation, and a check writes the next scenario while it does)
const readScenario = () => (scenarioPath && fs.existsSync(scenarioPath) ? JSON.parse(fs.readFileSync(scenarioPath, "utf8")) : {});
const scenario = readScenario();
const here = path.dirname(fileURLToPath(import.meta.url));
// what it answers to `initialize` and `session/new`: Grok Build's recording when it is run as Grok Build is (`agent stdio`), Cursor's otherwise, or another program's (`HEARTH_FAKE_ACP_RECORDING`)
const RECORDED = process.env.HEARTH_FAKE_ACP_RECORDING ? path.resolve(process.env.HEARTH_FAKE_ACP_RECORDING)
  : path.join(here, argv[0] === "agent" && argv[1] === "stdio" ? "../src/agent/host/fixtures/grok/handshake.recorded.jsonl" : "../src/agent/host/fixtures/cursor/hello.recorded.jsonl");

if (argv[0] === "--version" || argv[0] === "-v") {
  console.log(scenario.version ?? "2026.10.22-fake");
  process.exit(0);
}
if (argv[0] === "models") {
  console.log(scenario.loggedIn === false ? "You are not authenticated.\n\nDefault model: grok-4.7" : "You are logged in with grok.com.\n\nDefault model: grok-4.7\n\nAvailable models:\n  * grok-4.7 (default)\n  - grok-4.7-build-fast");
  process.exit(0);
}
if (argv[0] === "about") {
  console.log(scenario.loggedIn === false ? "User Email    Not logged in" : "CLI Version    fake\nUser Email    designer@example.invalid");
  process.exit(0);
}
if (!argv.includes("acp") && !argv.includes("stdio")) process.exit(0);

const recorded = fs.readFileSync(RECORDED, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const recordedResult = (method) => {
  const sent = recorded.find((row) => row.dir === "out" && row.msg.method === method);
  return recorded.find((row) => row.dir === "in" && row.msg.id === sent?.msg.id)?.msg.result;
};
const write = (value) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...value })}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const SEEN = path.join(process.cwd(), ".fake-acp-seen.json");
const seen = { argv, daemonTokenInEnvironment: Boolean(process.env.HEARTH_DAEMON_TOKEN), authenticated: null, mcpServers: [], loaded: null, resumed: null, asked: [], configSet: [] };
const saveSeen = () => fs.writeFileSync(SEEN, JSON.stringify(seen));
saveSeen();

let sessionId = `sess-fake-${String(process.pid).padStart(8, "0")}`;
let mcpServers = [];
let prompts = 0;
let cancelPrompt; // ends the running prompt as cancelled
let nextServerRequest = 1000;
const answers = new Map();
let configOptions = JSON.parse(JSON.stringify(recordedResult("session/new").configOptions));
const session = () => ({ ...JSON.parse(JSON.stringify(recordedResult("session/new"))), sessionId, configOptions });
const update = (value) => write({ method: "session/update", params: { sessionId, update: value } });

async function callTool(name, args) {
  const server = mcpServers.find((s) => s.type === "http") ?? mcpServers[0];
  if (!server?.url) return { ok: false, text: "no tool configuration" };
  const headers = Object.fromEntries((server.headers ?? []).map((h) => [h.name, h.value]));
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args ?? {} } });
  return new Promise((resolve) => {
    const req = http.request(new URL(server.url), { method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          const reply = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const text = (reply.result?.content ?? []).map((c) => c.text ?? "").join("\n") || reply.error?.message || `HTTP ${res.statusCode}`;
          resolve({ ok: res.statusCode === 200 && !reply.result?.isError && !reply.error, text, status: res.statusCode });
        } catch { resolve({ ok: false, text: `HTTP ${res.statusCode}`, status: res.statusCode }); }
      });
    });
    req.on("error", (error) => resolve({ ok: false, text: error.message }));
    req.end(body);
  });
}

async function runPrompt(id, promptText) {
  const oneShot = readScenario().oneShot;
  if (oneShot !== undefined && promptText.includes("Reply with one JSON object that matches this JSON schema")) {
    fs.appendFileSync(path.join(process.cwd(), ".fake-acp-oneshots.jsonl"), `${JSON.stringify({ mcpServers: mcpServers.length })}\n`);
    if (oneShot.fail) write({ id, error: { code: -32000, message: "no" } });
    else {
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: JSON.stringify(oneShot) } });
      write({ id, result: { stopReason: "end_turn" } });
    }
    return;
  }
  const turns = readScenario().turns ?? [[{ say: "Hello from Hearth." }]];
  const steps = turns[Math.min(prompts, turns.length - 1)] ?? [];
  prompts += 1;
  let cancelled = false;
  const stopped = new Promise((resolve) => { cancelPrompt = () => { cancelled = true; resolve(); }; });
  const run = async () => {
    for (const step of steps) {
      if (cancelled) return;
      if (step.say !== undefined) {
        for (const piece of String(step.say).match(/.{1,12}/gs) ?? []) {
          update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: piece } });
          await sleep(5);
        }
      } else if (step.think !== undefined) {
        update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: String(step.think) } });
      } else if (step.plan) {
        update({ sessionUpdate: "plan", entries: step.plan.map((content, i) => ({ content, priority: "medium", status: i === 0 ? "in_progress" : "pending" })) });
      } else if (step.tool) {
        const toolCallId = `call_fake_${prompts}_${Math.random().toString(36).slice(2, 8)}`;
        update({ sessionUpdate: "tool_call", toolCallId, title: `hearth: ${step.tool}`, kind: "other", status: "in_progress", rawInput: step.args ?? {} });
        const result = await callTool(step.tool, step.args);
        update({ sessionUpdate: "tool_call_update", toolCallId, status: result.ok ? "completed" : "failed" });
        fs.appendFileSync(path.join(process.cwd(), ".fake-acp-tools.jsonl"), `${JSON.stringify({ tool: step.tool, ok: result.ok, status: result.status ?? null, text: String(result.text).slice(0, 200) })}\n`);
      } else if (step.ask) {
        const requestId = nextServerRequest++;
        write({ id: requestId, method: "session/request_permission", params: { sessionId, toolCall: { toolCallId: "call_ask", title: step.ask }, options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "reject", name: "Reject", kind: "reject_once" }] } });
        const answer = await Promise.race([new Promise((resolve) => answers.set(requestId, resolve)), stopped.then(() => undefined)]);
        seen.asked.push(answer?.outcome ?? "cancelled");
        saveSeen();
      } else if (step.wait) {
        await Promise.race([sleep(step.wait), stopped]);
      } else if (step.fail) {
        return { error: { code: -32000, message: String(step.fail) } };
      } else if (step.exit) {
        process.exit(1);
      } else if (step.hang) {
        await stopped;
      } else if (step.replay) {
        const rows = fs.readFileSync(path.resolve(step.replay), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
        const sent = rows.find((row) => row.dir === "out" && row.msg.method === "session/prompt");
        for (const row of rows) {
          if (row.dir === "in" && row.msg.method === "session/update") {
            write({ method: "session/update", params: { ...row.msg.params, sessionId } });
            await sleep(2);
          }
        }
        const done = rows.find((row) => row.dir === "in" && row.msg.id === sent?.msg.id);
        return { result: done?.msg.result ?? { stopReason: "end_turn" } };
      }
    }
    return undefined;
  };
  const outcome = await Promise.race([run(), stopped.then(() => undefined)]);
  cancelPrompt = undefined;
  if (cancelled) write({ id, result: { stopReason: "cancelled" } });
  else if (outcome?.error) write({ id, error: outcome.error });
  else write({ id, result: outcome?.result ?? { stopReason: "end_turn" } });
}

const lines = readline.createInterface({ input: process.stdin });
lines.on("line", (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  const { id, method, params } = message;
  if (method === undefined) {
    // an answer to a request of ours (a permission)
    answers.get(id)?.(message.result);
    answers.delete(id);
    return;
  }
  switch (method) {
    case "initialize":
      write({ id, result: recordedResult("initialize") });
      break;
    case "authenticate":
      seen.authenticated = params?.methodId ?? null;
      saveSeen();
      if (scenario.loggedIn === false) write({ id, error: { code: -32000, message: "Not signed in." } });
      else write({ id, result: {} });
      break;
    case "session/new":
      mcpServers = params?.mcpServers ?? [];
      seen.mcpServers = mcpServers.map((s) => ({ type: s.type ?? "stdio", name: s.name, headerNames: (s.headers ?? []).map((h) => h.name), envNames: (s.env ?? []).map((e) => e.name) }));
      saveSeen();
      write({ id, result: session() });
      break;
    case "session/load":
    case "session/resume":
      sessionId = params?.sessionId ?? sessionId;
      mcpServers = params?.mcpServers ?? [];
      seen[method === "session/load" ? "loaded" : "resumed"] = sessionId;
      seen.mcpServers = mcpServers.map((s) => ({ type: s.type ?? "stdio", name: s.name, headerNames: (s.headers ?? []).map((h) => h.name), envNames: (s.env ?? []).map((e) => e.name) }));
      saveSeen();
      write({ id, result: { ...session(), sessionId: undefined } });
      break;
    case "session/set_config_option":
      configOptions = configOptions.map((o) => (o.id === params.configId ? { ...o, currentValue: params.value } : o));
      seen.configSet.push({ id: params.configId, value: params.value });
      saveSeen();
      write({ id, result: { configOptions } });
      break;
    case "session/set_model":
      write({ id, result: {} });
      break;
    case "cursor/list_available_models":
      write({ id, result: { models: recordedResult("session/new").models?.availableModels ?? [] } });
      break;
    case "session/prompt":
      void runPrompt(id, (params?.prompt ?? []).map((block) => block.text ?? "").join("\n"));
      break;
    case "session/cancel":
      if (!scenario.ignoreCancel) cancelPrompt?.();
      break;
    default:
      if (id !== undefined) write({ id, error: { code: -32601, message: `no method ${method}` } });
  }
});
lines.on("close", () => process.exit(0));
