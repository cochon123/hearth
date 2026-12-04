import { afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import net from "node:net";
import { WebSocket } from "ws";
import { listenDaemon, waitForDaemon, type StartedDaemon } from "./serve";
import { attachAgentWebSocket } from "@/agent/host/ws-server";
import type { HearthAgentHost } from "@/agent/host/agent-host";

vi.mock("@/agent/host/account-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agent/host/account-settings")>()),
  statusFromAccount: async () => ({ installed: true, authenticated: true, authMethod: "chatgpt" }),
  toAccountSettings: async () => ({ mode: "hearth", provider: "codex", partners: [] }),
}));

const token = "unit-test-daemon-token";
const origins = ["http://127.0.0.1:4711"];

function get(port: number, path: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: "GET", headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

/** Send exact bytes and read the whole answer, so a test can leave out or double a header. */
function raw(port: number, text: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, "127.0.0.1", () => socket.write(text));
    const chunks: Buffer[] = [];
    socket.on("data", (c) => chunks.push(c));
    socket.on("error", reject);
    socket.on("close", () => {
      const answer = Buffer.concat(chunks).toString("utf8");
      resolve({ status: Number(/^HTTP\/1\.[01] (\d{3})/.exec(answer)?.[1] ?? 0), body: answer.split("\r\n\r\n").slice(1).join("\r\n\r\n") });
    });
    socket.setTimeout(3_000, () => socket.destroy());
  });
}

describe("daemon Host check (DNS rebinding)", () => {
  let daemon: StartedDaemon | undefined;
  afterEach(async () => {
    await new Promise<void>((resolve) => daemon?.server.close(() => resolve()));
    daemon = undefined;
  });

  async function started(): Promise<StartedDaemon> {
    daemon = await waitForDaemon(
      listenDaemon({ port: 0, token, origins, silent: true, persistSession: false, agent: false, withoutHousesForTests: true }),
    );
    return daemon;
  }

  // A rebound page is "same-origin" to the browser, so it sends no Origin on a
  // GET. With a token read from the studio, the only thing left to stop it is Host.
  it("refuses a rebound name even with the right token and no Origin", async () => {
    const d = await started();
    const res = await get(d.port, "/codex/status", {
      host: `evil.example:${d.port}`,
      authorization: `Bearer ${token}`,
    });
    expect(res.status).toBe(403);
    expect(res.body).toMatch(/Host is not allowed/);
  });

  it("refuses a rebound name on health, which needs no token", async () => {
    const d = await started();
    const res = await get(d.port, "/health", { host: `evil.example:${d.port}` });
    expect(res.status).toBe(403);
  });

  it("refuses a loopback name on the wrong port", async () => {
    const d = await started();
    const res = await get(d.port, "/health", { host: "127.0.0.1:9" });
    expect(res.status).toBe(403);
  });

  it("refuses a name that only looks local", async () => {
    const d = await started();
    for (const host of [`127.0.0.1.evil.example:${d.port}`, `localhost.evil.example:${d.port}`, `evil.example:${d.port}@127.0.0.1`]) {
      expect((await get(d.port, "/health", { host })).status, host).toBe(403);
    }
  });

  // Raw bytes: the http client above always writes a well-formed Host.
  describe("on the wire", () => {
    const auth = `Authorization: Bearer ${token}`;

    it("never answers a request with no Host at all", async () => {
      const d = await started();
      // HTTP/1.1 without Host: Node itself says 400 before our code runs.
      const modern = await raw(d.port, `GET /codex/status HTTP/1.1\r\n${auth}\r\nConnection: close\r\n\r\n`);
      expect(modern.status).toBe(400);
      expect(modern.body).not.toMatch(/installed/);
      // HTTP/1.0 may omit Host and does reach us: our check says no.
      const legacy = await raw(d.port, `GET /codex/status HTTP/1.0\r\n${auth}\r\n\r\n`);
      expect(legacy.status).toBe(403);
      expect(legacy.body).toMatch(/Host is not allowed/);
    });

    it("refuses two Host headers, whichever comes first", async () => {
      const d = await started();
      const good = `127.0.0.1:${d.port}`;
      const evil = `evil.example:${d.port}`;
      for (const hosts of [[good, evil], [evil, good], [good, good]]) {
        const lines = hosts.map((h) => `Host: ${h}`).join("\r\n");
        const res = await raw(d.port, `GET /codex/status HTTP/1.1\r\n${lines}\r\n${auth}\r\nConnection: close\r\n\r\n`);
        expect(res.status, hosts.join(" + ")).toBeGreaterThanOrEqual(400);
        expect(res.body, hosts.join(" + ")).not.toMatch(/installed/);
      }
    });

    it("refuses an absolute-form request line that names someone else", async () => {
      const d = await started();
      const good = `127.0.0.1:${d.port}`;
      const viaEvil = await raw(
        d.port,
        `GET http://evil.example:${d.port}/codex/status HTTP/1.1\r\nHost: ${good}\r\n${auth}\r\nConnection: close\r\n\r\n`,
      );
      expect(viaEvil.status).toBe(403);
      const viaGood = await raw(
        d.port,
        `GET http://${good}/codex/status HTTP/1.1\r\nHost: ${good}\r\n${auth}\r\nConnection: close\r\n\r\n`,
      );
      expect(viaGood.status).toBe(200);
      const goodUrlEvilHost = await raw(
        d.port,
        `GET http://${good}/codex/status HTTP/1.1\r\nHost: evil.example:${d.port}\r\n${auth}\r\nConnection: close\r\n\r\n`,
      );
      expect(goodUrlEvilHost.status).toBe(403);
    });

    it("does not read forwarding headers, to allow or to refuse", async () => {
      const d = await started();
      const good = `127.0.0.1:${d.port}`;
      const evil = `evil.example:${d.port}`;
      const spoof = `X-Forwarded-Host: ${good}\r\nForwarded: host=${good}\r\nX-Original-Host: ${good}\r\n`;
      const spoofed = await raw(d.port, `GET /codex/status HTTP/1.1\r\nHost: ${evil}\r\n${spoof}${auth}\r\nConnection: close\r\n\r\n`);
      expect(spoofed.status).toBe(403);
      const noise = await raw(
        d.port,
        `GET /codex/status HTTP/1.1\r\nHost: ${good}\r\nX-Forwarded-Host: ${evil}\r\n${auth}\r\nConnection: close\r\n\r\n`,
      );
      expect(noise.status).toBe(200);
    });
  });

  it.each(["127.0.0.1", "localhost", "[::1]"])("keeps %s working", async (name) => {
    const d = await started();
    const res = await get(d.port, "/codex/status", {
      host: `${name}:${d.port}`,
      authorization: `Bearer ${token}`,
      origin: "http://127.0.0.1:4711",
    });
    expect(res.status).toBe(200);
  });
});

describe("agent socket Host check", () => {
  it("refuses an upgrade whose Host is a rebound name", async () => {
    const server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const host = { onEvent: () => undefined, pendingTools: new Map() } as unknown as HearthAgentHost;
    const wss = attachAgentWebSocket({ server, host, token, origins: [] });
    try {
      const attempt = (hostHeader: string) =>
        new Promise<"open" | "refused">((resolve) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}/agent?token=${token}`, { headers: { host: hostHeader } });
          ws.on("open", () => {
            ws.close();
            resolve("open");
          });
          ws.on("error", () => resolve("refused"));
          ws.on("unexpected-response", () => resolve("refused"));
        });
      expect(await attempt(`evil.example:${port}`)).toBe("refused");
      expect(await attempt(`127.0.0.1:${port}`)).toBe("open");
    } finally {
      wss.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
