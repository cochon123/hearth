import fs from "node:fs";
import path from "node:path";

/** MCP stdio uses newline-delimited JSON (ACP does too). Never log to stdout. */
const MCP_STDIO_BRIDGE_SOURCE = `"use strict";
const http = require("node:http");
const readline = require("node:readline");
const endpoint = process.env.HEARTH_MCP_URL;
const token = process.env.HEARTH_MCP_TOKEN || "";
if (!endpoint) process.exit(1);
const input = readline.createInterface({ input: process.stdin });
input.on("line", (line) => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (message.id === undefined || message.id === null) return;
  const body = JSON.stringify(message);
  const url = new URL(endpoint);
  const write = (reply) => process.stdout.write(JSON.stringify(reply) + "\\n");
  const fail = (words) => write({ jsonrpc: "2.0", id: message.id, error: { code: -32000, message: typeof words === "string" ? words : "Hearth could not complete that action." } });
  const req = http.request(url, {
    method: "POST",
    headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body), authorization: "Bearer " + token },
    timeout: 120000,
  }, (res) => {
    const chunks = [];
    res.on("data", (chunk) => chunks.push(chunk));
    res.on("end", () => {
      try {
        const reply = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        // only an answer to this request (a JSON-RPC reply with its id) goes back; anything else is a failure, answered with the request's own id so that the program is not left waiting
        const replies = Array.isArray(reply) ? reply : [reply];
        if (replies.every((one) => one && one.jsonrpc === "2.0" && one.id !== undefined)) write(reply);
        else fail();
      } catch { fail(); }
    });
  });
  req.on("timeout", () => req.destroy());
  req.on("error", () => fail());
  req.end(body);
});
input.on("close", () => process.exit(0));
`;
function writeMcpBridge(scratch: string): string {
  fs.mkdirSync(scratch, { recursive: true });
  const dest = path.join(scratch, "hearth-mcp.cjs");
  fs.writeFileSync(dest, MCP_STDIO_BRIDGE_SOURCE, { encoding: "utf8", mode: 0o600 });
  return dest;
}

/** Launch the stdio bridge with the running Node (or Electron as Node). */
export function mcpBridgeServer(scratch: string, mcpUrl: string, token: string): {
  command: string;
  args: string[];
  env: Record<string, string>;
} {
  return {
    command: process.execPath,
    args: [writeMcpBridge(scratch)],
    env: {
      HEARTH_MCP_URL: mcpUrl,
      // a grant for one conversation and turn (`tool-grants.ts`), never the daemon's own token
      HEARTH_MCP_TOKEN: token,
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
    },
  };
}
