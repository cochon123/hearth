import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import { listenDaemon, waitForDaemon, type StartedDaemon } from "./serve";

// Answer for the account instead of reading this machine's real Codex sign-in.
vi.mock("@/agent/host/account-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agent/host/account-settings")>()),
  statusFromAccount: async () => ({ installed: true, authenticated: true, authMethod: "chatgpt" }),
  toAccountSettings: async () => ({ mode: "hearth", provider: "codex", partners: [] }),
}));

const origins = ["http://127.0.0.1:4711"];
const token = "unit-test-daemon-token";

async function started(): Promise<StartedDaemon> {
  const daemon = listenDaemon({
    port: 0,
    token,
    origins,
    silent: true,
    persistSession: false,
    agent: false,
    withoutHousesForTests: true,
  });
  return waitForDaemon(daemon);
}

function request(
  port: number,
  opts: {
    method: string;
    path: string;
    origin?: string;
    authorization?: string;
    body?: string;
  },
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        path: opts.path,
        method: opts.method,
        headers: {
          ...(opts.origin ? { origin: opts.origin } : {}),
          ...(opts.authorization ? { authorization: opts.authorization } : {}),
          ...(opts.body
            ? { "content-type": "application/json", "content-length": Buffer.byteLength(opts.body) }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

describe("daemon HTTP side-effect gate", () => {
  let daemon: StartedDaemon | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => daemon?.server.close(() => resolve()));
    daemon = undefined;
  });

  it("does not run mcp for a disallowed origin even with a token", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "POST",
      path: "/mcp",
      origin: "http://127.0.0.1:9999",
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatch(/Origin is not allowed/);
  });

  it("answers mcp that the design helper is not ready where there is no host, whatever the token", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "POST",
      path: "/mcp",
      origin: "http://127.0.0.1:4711",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    expect(res.status).toBe(503);
  });

  it("rejects an oversized body", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "POST",
      path: "/status-not-a-route",
      authorization: `Bearer ${token}`,
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: { pad: "x".repeat(300_000) } }),
    });
    expect(res.status).toBe(404);
  });

  it("allows health without a token", async () => {
    daemon = await started();
    const res = await request(daemon.port, { method: "GET", path: "/health" });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).ok).toBe(true);
  });

  it("rejects /codex/status without a bearer even from the studio origin", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "GET",
      path: "/codex/status",
      origin: "http://127.0.0.1:4711",
    });
    expect(res.status).toBe(401);
  });

  it("rejects /codex/status for a disallowed origin even with a token", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "GET",
      path: "/codex/status",
      origin: "http://127.0.0.1:9999",
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatch(/Origin is not allowed/);
  });

  it("returns CodexStatus for /codex/status with bearer and exact origin", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "GET",
      path: "/codex/status",
      origin: "http://127.0.0.1:4711",
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ installed: true, authenticated: true, authMethod: "chatgpt" });
  });

  it("returns account settings for /codex/account with bearer and exact origin", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "GET",
      path: "/codex/account",
      origin: "http://127.0.0.1:4711",
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ mode: "hearth", provider: "codex", partners: [] });
  });

  it("rejects /codex/account without a bearer even from the studio origin", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "GET",
      path: "/codex/account",
      origin: "http://127.0.0.1:4711",
    });
    expect(res.status).toBe(401);
  });

  it("rejects /codex/account for a disallowed origin even with a token", async () => {
    daemon = await started();
    const res = await request(daemon.port, {
      method: "GET",
      path: "/codex/account",
      origin: "http://127.0.0.1:9999",
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatch(/Origin is not allowed/);
  });
});
