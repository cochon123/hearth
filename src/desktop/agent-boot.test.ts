import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import {
  agentUrl,
  bootAgentHost,
  redactHttpUrls,
  type AgentRuntime,
} from "../../desktop/agent-boot";
import { firstOpenableHttpUrl } from "@/agent/host/cli-design-adapter";

const fake = path.join(process.cwd(), "scripts/fake-codex-app-server.mjs");

function listen(): Promise<http.Server> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((_req, res) => {
      res.writeHead(404);
      res.end();
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function portOf(server: http.Server): number {
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("server is not listening");
  return addr.port;
}

async function readFrame(ws: WebSocket): Promise<{ seq: number; event: { type: string } }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out waiting for agent frame")), 8_000);
    ws.once("message", (data) => {
      clearTimeout(timer);
      resolve(JSON.parse(String(data)) as { seq: number; event: { type: string } });
    });
    ws.once("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

describe("desktop agent boot", () => {
  const dirs: string[] = [];
  const runtimes: AgentRuntime[] = [];
  const servers: http.Server[] = [];

  afterEach(async () => {
    for (const runtime of runtimes.splice(0)) await runtime.stop();
    await Promise.all(
      servers.splice(0).map(
        (server) =>
          new Promise<void>((resolve) => {
            server.close(() => resolve());
          }),
      ),
    );
    for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  });

  it("keeps http(s) login links openable and strips them from status text", () => {
    expect(firstOpenableHttpUrl("Open https://auth.example/login?x=1 now")).toBe(
      "https://auth.example/login?x=1",
    );
    expect(firstOpenableHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(redactHttpUrls("visit https://auth.example/login?token=abc")).toBe("visit a sign-in link");
  });

  it("starts HearthAgentHost on /agent with a Hearth-owned CODEX_HOME", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-boot-"));
    dirs.push(home);
    const server = await listen();
    servers.push(server);
    const port = portOf(server);
    const opened: string[] = [];
    const runtime = await bootAgentHost({
      server,
      port,
      token: "unit-test-token",
      origins: ["http://127.0.0.1:4711"],
      codexHome: path.join(home, "codex-home"),
      userDataDir: home,
      codexBin: fake,
      openExternal: (url) => {
        opened.push(url);
      },
    });
    runtimes.push(runtime);

    expect(runtime.url).toBe(agentUrl(port));
    expect(process.env.CODEX_HOME).toBe(path.join(home, "codex-home"));
    expect(process.env.CODEX_HOME).not.toContain(`${path.join(os.homedir(), ".codex")}`);
    expect(fs.existsSync(path.join(home, "codex-home", "config.toml"))).toBe(true);

    const ws = new WebSocket(`${runtime.url}?token=${runtime.token}`, {
      origin: "http://127.0.0.1:4711",
    });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    ws.send(JSON.stringify({ command: { type: "models.list" } }));
    const ready = await readFrame(ws);
    expect(ready.event.type).toBe("host.ready");

    ws.send(JSON.stringify({ command: { type: "auth.login", method: "chatgpt" } }));
    const pending = await readFrame(ws);
    expect(pending.event.type).toBe("host.login.pending");
    await expect.poll(() => opened).toEqual(["https://example.test/auth"]);
    ws.close();
  });

  it("keeps the journal in the desktop app's own data folder, not in the state folder the daemon uses", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-boot-"));
    const state = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-boot-state-"));
    dirs.push(home, state);
    const previous = process.env.HEARTH_STATE_DIR;
    process.env.HEARTH_STATE_DIR = state;
    try {
      const server = await listen();
      servers.push(server);
      const port = portOf(server);
      const runtime = await bootAgentHost({
        server, port, token: "unit-test-token", origins: ["http://127.0.0.1:4711"],
        codexHome: path.join(home, "codex-home"), userDataDir: home, codexBin: fake, openExternal: () => undefined,
      });
      runtimes.push(runtime);
      const ws = new WebSocket(`${runtime.url}?token=${runtime.token}`, { origin: "http://127.0.0.1:4711" });
      await new Promise<void>((resolve, reject) => { ws.once("open", () => resolve()); ws.once("error", reject); });
      ws.send(JSON.stringify({ command: { type: "thread.start", threadId: "th_desktop", settings: { model: "gpt-5.6-luna", effort: "medium" }, developerInstructions: "x" } }));
      await expect.poll(() => fs.existsSync(path.join(home, "journal", "th_desktop.jsonl")), { timeout: 8000 }).toBe(true);
      expect(fs.existsSync(path.join(state, "journal"))).toBe(false);
      ws.close();
    } finally {
      if (previous === undefined) delete process.env.HEARTH_STATE_DIR;
      else process.env.HEARTH_STATE_DIR = previous;
    }
  });

  it("rejects a missing token on /agent", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-boot-"));
    dirs.push(home);
    const server = await listen();
    servers.push(server);
    const port = portOf(server);
    const runtime = await bootAgentHost({
      server,
      port,
      token: "unit-test-token",
      origins: ["http://127.0.0.1:4711"],
      codexHome: path.join(home, "codex-home"),
      userDataDir: home,
      codexBin: fake,
    });
    runtimes.push(runtime);

    await expect(
      new Promise((_, reject) => {
        const ws = new WebSocket(runtime.url, { origin: "http://127.0.0.1:4711" });
        ws.once("error", reject);
        ws.once("unexpected-response", (_req, res) => {
          reject(Object.assign(new Error("upgrade rejected"), { status: res.statusCode }));
        });
      }),
    ).rejects.toMatchObject({ status: 403 });
  }, 10_000);
});
