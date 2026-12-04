import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "./local-agent";

// Answer for Tailscale instead of asking the real one on this machine.
vi.mock("@/ai/tailscale-hosts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ai/tailscale-hosts")>()),
  ownTailscaleHosts: async () => [],
}));

const originalToken = process.env.HEARTH_DAEMON_TOKEN;
const originalPort = process.env.HEARTH_DAEMON_PORT;

afterEach(() => {
  if (originalToken === undefined) delete process.env.HEARTH_DAEMON_TOKEN;
  else process.env.HEARTH_DAEMON_TOKEN = originalToken;
  if (originalPort === undefined) delete process.env.HEARTH_DAEMON_PORT;
  else process.env.HEARTH_DAEMON_PORT = originalPort;
});

describe("GET /api/local-agent", () => {
  it("returns the local service injected into the studio server", async () => {
    process.env.HEARTH_DAEMON_TOKEN = "local-session";
    process.env.HEARTH_DAEMON_PORT = "4812";
    const response = await GET(new Request("http://127.0.0.1:4711/api/local-agent"));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      available: true,
      url: "ws://127.0.0.1:4812/agent",
      token: "local-session",
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  // After DNS rebinding the browser treats evil.example as same-origin with the
  // studio server, so Sec-Fetch-Site says "same-origin". Only Host can tell.
  it("does not hand the token to a rebound name that looks same-origin", async () => {
    process.env.HEARTH_DAEMON_TOKEN = "local-session";
    const response = await GET(
      new Request("http://evil.example:4711/api/local-agent", {
        headers: { host: "evil.example:4711", "Sec-Fetch-Site": "same-origin" },
      }),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ available: false });
  });

  it("serves localhost and ::1 on a dev port", async () => {
    process.env.HEARTH_DAEMON_TOKEN = "local-session";
    for (const base of ["http://localhost:5301", "http://[::1]:5301"]) {
      const response = await GET(new Request(`${base}/api/local-agent`, { headers: { "Sec-Fetch-Site": "same-origin" } }));
      expect(response.status).toBe(200);
    }
  });

  it("does not disclose the session to a cross-site request", async () => {
    process.env.HEARTH_DAEMON_TOKEN = "local-session";
    const response = await GET(
      new Request("http://127.0.0.1:4711/api/local-agent", {
        headers: { "Sec-Fetch-Site": "cross-site" },
      }),
    );

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ available: false });
  });
});
