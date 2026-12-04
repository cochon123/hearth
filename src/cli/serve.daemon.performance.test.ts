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

// A wall-clock bound: it holds when nothing else is running and fails under load, so it is in the full tier, run alone (docs/test-tiers.md).
describe("daemon HTTP side-effect gate, timing", () => {
  let daemon: StartedDaemon | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => daemon?.server.close(() => resolve()));
    daemon = undefined;
  });

  it("refuses a disallowed origin at once", async () => {
    daemon = await started();
    const startedAt = Date.now();
    const res = await request(daemon.port, {
      method: "GET",
      path: "/codex/status",
      origin: "http://127.0.0.1:9999",
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(403);
    expect(Date.now() - startedAt).toBeLessThan(2_000);
  });
});
