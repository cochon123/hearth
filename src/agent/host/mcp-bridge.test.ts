// The stdio bridge a program that speaks only stdio reaches the house tools through: what it does when Hearth refuses, and the file that holds its grant.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mcpBridgeServer } from "./mcp-bridge";

describe("the tool bridge", () => {
  let dir: string;
  let server: http.Server;
  let respond: (res: http.ServerResponse) => void;
  beforeEach(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-bridge-"));
    respond = (res) => { res.writeHead(200).end("{}"); };
    server = http.createServer((req, res) => { req.resume(); req.on("end", () => respond(res)); });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });
  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** Send one request through the bridge, and say what came back on its stdout. */
  let lastPort = 0;
  async function ask(request: unknown): Promise<unknown[]> {
    lastPort = (server.address() as { port: number } | null)?.port ?? lastPort;
    const url = `http://127.0.0.1:${lastPort}/mcp`;
    const bridge = mcpBridgeServer(dir, url, "hmcp_grant");
    const child = spawn(bridge.command, bridge.args, { env: { ...process.env, ...bridge.env }, stdio: ["pipe", "pipe", "ignore"] });
    const lines: unknown[] = [];
    child.stdout.setEncoding("utf8");
    let buffer = "";
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      for (const line of buffer.split("\n").slice(0, -1)) lines.push(JSON.parse(line));
      buffer = buffer.slice(buffer.lastIndexOf("\n") + 1);
      // (the program keeps its end open until it has its answer, as a real one does)
      if (lines.length > 0) child.stdin.end();
    });
    child.stdin.write(`${JSON.stringify(request)}\n`);
    setTimeout(() => child.kill(), 8000).unref();
    await new Promise<void>((resolve) => child.on("close", () => resolve()));
    return lines;
  }
  const call = { jsonrpc: "2.0", id: 17, method: "tools/call", params: { name: "house_inspect", arguments: {} } };

  it("passes a real answer on as it is", async () => {
    respond = (res) => { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: 17, result: { content: [{ type: "text", text: "ok" }] } })); };
    expect(await ask(call)).toEqual([{ jsonrpc: "2.0", id: 17, result: { content: [{ type: "text", text: "ok" }] } }]);
  });

  it("answers a refusal (401, 503) that carries no id of its own with the request's own id, so the program is not left waiting", async () => {
    for (const status of [401, 400, 503]) {
      respond = (res) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ error: "Design helper is not ready." })); };
      const replies = await ask(call);
      expect(replies).toEqual([{ jsonrpc: "2.0", id: 17, error: { code: -32000, message: "Hearth could not complete that action." } }]);
    }
  });

  it("answers an answer that is not JSON, and a server that is not there, with the request's id too", async () => {
    respond = (res) => { res.writeHead(502).end("<html>bad gateway</html>"); };
    expect(await ask(call)).toEqual([expect.objectContaining({ id: 17, error: expect.objectContaining({ message: expect.any(String) }) })]);
    lastPort = (server.address() as { port: number }).port;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    expect(await ask(call)).toEqual([expect.objectContaining({ id: 17, error: expect.any(Object) })]);
    server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });

  it("writes the file that holds the grant for its owner alone", async () => {
    const { spawnCliDesignTurn } = await import("./cli-design-adapter");
    const bin = path.join(dir, "claude");
    fs.writeFileSync(bin, "#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.once('data',()=>{process.stdout.write(JSON.stringify({type:'result',subtype:'success',is_error:false,result:'ok'})+'\\n');process.exit(0)});\n");
    fs.chmodSync(bin, 0o755);
    const saved = process.env.HEARTH_CLAUDE_BIN;
    process.env.HEARTH_CLAUDE_BIN = bin;
    try {
      // the file is there already, with wider rights: it is set to the owner's alone
      const file = path.join(dir, "hearth-mcp.json");
      fs.writeFileSync(file, "{}", { mode: 0o644 });
      await new Promise<void>((resolve) => {
        spawnCliDesignTurn({ scratch: dir, mcpUrl: "http://127.0.0.1:1/mcp", token: "hmcp_grant", threadId: "th", turnId: "tu", houseContext: "", parts: [{ type: "text", text: "x" }], settings: { model: "claude", effort: "low" }, developerInstructions: "", onEvent: (event) => { if (event.type === "turn.completed") resolve(); } });
      });
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.readFileSync(file, "utf8")).toContain("hmcp_grant");
    } finally {
      if (saved === undefined) delete process.env.HEARTH_CLAUDE_BIN;
      else process.env.HEARTH_CLAUDE_BIN = saved;
    }
  });
});
