#!/usr/bin/env node
/**
 * A fake `claude` program, for tests and the real-app-check only. It is never shipped (`desktop/electron-builder.yml` packs `desktop/dist/*.cjs` and nothing from `scripts/`; a test keeps it so).
 *
 * It speaks what Hearth speaks to the person's own Claude: `claude auth status` answers a sign-in, `claude --version` a version, and `claude -p --output-format stream-json --input-format stream-json ...`
 * reads user messages from stdin and answers with the stream Claude writes (the shapes in `src/agent/host/fixtures/claude/`, which are a real recorded turn and a hand-written one).
 *
 *   HEARTH_FAKE_CLAUDE=path/to/scenario.json
 *     { "turns": [ [ step, ... ], ... ], "version": "2.1.329", "loggedIn": true }
 *   one list of steps for each run of the program (a turn, or a pass of one), in order; the runs are counted in `<cwd>/.fake-claude-runs`.
 *   a step is one of:
 *     { "say": "text" }                          streamed text, then a whole assistant message
 *     { "think": "text" }                        streamed thinking
 *     { "tool": "house_inspect", "args": {} }     calls the house tool over the MCP configuration the program was given, as the bridge does, and shows the result
 *     { "wait": 200 }                            waits (ms)
 *     { "fail": "message" }                      ends in an error result
 *     { "hang": true }                           does nothing until it is killed
 *     { "replay": "path.jsonl" }                 writes a recorded stream, line by line
 *     { "readMore": true }                       reads one more user message (steering) before going on, and says it
 *   a run with `--json-schema` is a one-shot (a title, a picture review): it answers `scenario.oneShot` as the structured answer, or fails if `scenario.oneShot` is `{ "fail": true }`.
 *   what it was run with (arguments, whether the daemon's token was in its environment) is written to `<cwd>/.fake-claude-seen.json`.
 */
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import readline from "node:readline";

const argv = process.argv.slice(2);
const scenarioPath = process.env.HEARTH_FAKE_CLAUDE;
const scenario = scenarioPath && fs.existsSync(scenarioPath) ? JSON.parse(fs.readFileSync(scenarioPath, "utf8")) : {};

if (argv[0] === "--version" || argv[0] === "-v") {
  console.log(`${scenario.version ?? "2.1.329"} (Claude Code)`);
  process.exit(0);
}
if (argv[0] === "auth" && argv[1] === "status") {
  console.log(JSON.stringify({ loggedIn: scenario.loggedIn !== false, authMethod: "oauth_token", apiProvider: "firstParty" }));
  process.exit(0);
}
if (argv[0] === "auth") process.exit(0);

const arg = (name) => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
};
if (argv.includes("--json-schema")) {
  // a one-shot: read the message, answer with the structured answer
  const lines = readline.createInterface({ input: process.stdin });
  lines.once("line", () => {
    fs.writeFileSync(path.join(process.cwd(), ".fake-claude-oneshot.json"), JSON.stringify({ argv, tools: arg("--tools") ?? null, daemonTokenInEnvironment: Boolean(process.env.HEARTH_DAEMON_TOKEN) }));
    if (scenario.oneShot?.fail) {
      process.stdout.write(`${JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "no" })}\n`);
      process.exit(1);
    }
    process.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "", structured_output: scenario.oneShot ?? {} })}\n`);
    process.exit(0);
  });
  await new Promise(() => undefined);
}
const sessionId = arg("--resume") ?? `00000000-0000-4000-8000-${String(process.pid).padStart(12, "0")}`;
const write = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const runsFile = path.join(process.cwd(), ".fake-claude-runs");
const run = fs.existsSync(runsFile) ? Number(fs.readFileSync(runsFile, "utf8")) || 0 : 0;
fs.writeFileSync(runsFile, String(run + 1));
const steps = (scenario.turns ?? [[{ say: "Hello from Hearth." }]])[Math.min(run, (scenario.turns ?? [[]]).length - 1)] ?? [];

const mcpPath = arg("--mcp-config");
const mcp = mcpPath && fs.existsSync(mcpPath) ? JSON.parse(fs.readFileSync(mcpPath, "utf8")).mcpServers?.hearth : undefined;
fs.writeFileSync(path.join(process.cwd(), ".fake-claude-seen.json"), JSON.stringify({
  argv,
  resumed: arg("--resume") ?? null,
  model: arg("--model") ?? null,
  tools: arg("--tools") ?? null,
  daemonTokenInEnvironment: Boolean(process.env.HEARTH_DAEMON_TOKEN),
  bridgeEnvNames: mcp ? Object.keys(mcp.env ?? {}) : [],
}));

const input = readline.createInterface({ input: process.stdin });
const messages = [];
const waiting = [];
input.on("line", (line) => {
  try {
    const message = JSON.parse(line);
    const text = (message.message?.content ?? []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
    if (waiting.length) waiting.shift()(text);
    else messages.push(text);
  } catch { /* not a message */ }
});
const nextMessage = () => (messages.length ? Promise.resolve(messages.shift()) : new Promise((resolve) => waiting.push(resolve)));

let block = 0;
const base = { session_id: sessionId, parent_tool_use_id: null };
const stream = (event) => write({ type: "stream_event", event, ...base });

async function callTool(name, args) {
  if (!mcp?.env?.HEARTH_MCP_URL) return { ok: false, text: "no tool configuration" };
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args ?? {} } });
  const url = new URL(mcp.env.HEARTH_MCP_URL);
  return new Promise((resolve) => {
    const req = http.request(url, { method: "POST", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), authorization: `Bearer ${mcp.env.HEARTH_MCP_TOKEN ?? ""}` } }, (res) => {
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

write({ type: "system", subtype: "init", cwd: process.cwd(), session_id: sessionId, tools: [], mcp_servers: [], model: arg("--model") ?? "claude-fake", permissionMode: "default" });
await nextMessage();
stream({ type: "message_start", message: { role: "assistant", model: "claude-fake", content: [] } });

let failure;
for (const step of steps) {
  if (step.say !== undefined) {
    stream({ type: "content_block_start", index: block, content_block: { type: "text", text: "" } });
    for (const piece of String(step.say).match(/.{1,12}/gs) ?? []) {
      stream({ type: "content_block_delta", index: block, delta: { type: "text_delta", text: piece } });
      await sleep(5);
    }
    write({ type: "assistant", message: { role: "assistant", model: "claude-fake", content: [{ type: "text", text: String(step.say) }], stop_reason: null }, ...base });
    stream({ type: "content_block_stop", index: block });
    block += 1;
  } else if (step.think !== undefined) {
    stream({ type: "content_block_start", index: block, content_block: { type: "thinking", thinking: "" } });
    stream({ type: "content_block_delta", index: block, delta: { type: "thinking_delta", thinking: String(step.think) } });
    stream({ type: "content_block_stop", index: block });
    block += 1;
  } else if (step.tool) {
    const id = `toolu_fake_${block}`;
    const name = `mcp__hearth__${step.tool}`;
    stream({ type: "content_block_start", index: block, content_block: { type: "tool_use", id, name, input: {} } });
    write({ type: "assistant", message: { role: "assistant", model: "claude-fake", content: [{ type: "tool_use", id, name, input: step.args ?? {} }], stop_reason: "tool_use" }, ...base });
    stream({ type: "content_block_stop", index: block });
    block += 1;
    const result = await callTool(step.tool, step.args);
    write({ type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: result.text, is_error: !result.ok }] }, ...base });
    fs.appendFileSync(path.join(process.cwd(), ".fake-claude-tools.jsonl"), `${JSON.stringify({ tool: step.tool, ok: result.ok, status: result.status ?? null, text: String(result.text).slice(0, 200) })}\n`);
  } else if (step.wait) {
    await sleep(step.wait);
  } else if (step.fail) {
    failure = String(step.fail);
    break;
  } else if (step.hang) {
    await new Promise(() => undefined);
  } else if (step.replay) {
    for (const line of fs.readFileSync(path.resolve(step.replay), "utf8").split("\n").filter(Boolean)) {
      write(JSON.parse(line));
      await sleep(2);
    }
    process.exit(0);
  } else if (step.readMore) {
    const text = await nextMessage();
    stream({ type: "content_block_start", index: block, content_block: { type: "text", text: "" } });
    stream({ type: "content_block_delta", index: block, delta: { type: "text_delta", text: `Read: ${text}` } });
    write({ type: "assistant", message: { role: "assistant", model: "claude-fake", content: [{ type: "text", text: `Read: ${text}` }], stop_reason: null }, ...base });
    stream({ type: "content_block_stop", index: block });
    block += 1;
  }
}
stream({ type: "message_stop" });
if (failure) {
  write({ type: "result", subtype: "error_during_execution", is_error: true, result: failure, session_id: sessionId });
  process.exit(1);
}
write({ type: "result", subtype: "success", is_error: false, result: "done", session_id: sessionId, num_turns: 1 });
process.exit(0);
