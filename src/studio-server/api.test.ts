import { afterEach, describe, expect, it, vi } from "vitest";
import { STUDIO_API, handleStudioApi } from "./api";

// Answer for Tailscale instead of asking the real one on this machine.
const tailnet = vi.hoisted(() => ({ hosts: [] as string[] }));
vi.mock("@/ai/tailscale-hosts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ai/tailscale-hosts")>()),
  ownTailscaleHosts: async () => tailnet.hosts,
}));

// A request is turned away with 403 before any route sees it; anything else means it got through to a route (which may still refuse it for its own reasons).
function call(url: string, host: string, extra: Record<string, string> = {}): Promise<Response> {
  return handleStudioApi(new Request(url, { headers: { host, "sec-fetch-site": "same-origin", ...extra } })).then((response) => response!);
}

const passed = (response: Response) => response.status !== 403;

const KEYS = ["HEARTH_STUDIO_ORIGIN", "HEARTH_ALLOWED_HOSTS", "PORT", "HEARTH_STUDIO_PORT"] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
afterEach(() => {
  tailnet.hosts = [];
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

describe("studio API Host check", () => {
  it("covers every API route that exists, and answers 404 to the ones that do not", async () => {
    const routes = Object.keys(STUDIO_API);
    expect(routes.length).toBeGreaterThanOrEqual(4);
    for (const route of routes) {
      const response = await call(`http://evil.example:4711${route}`, "evil.example:4711");
      expect(response.status, route).toBe(403);
    }
    expect((await call("http://127.0.0.1:4711/api/nothing-here", "127.0.0.1:4711")).status).toBe(404);
    expect((await call("http://evil.example:4711/api/nothing-here", "evil.example:4711")).status).toBe(403);
  });

  it("names the methods a route answers when asked another way", async () => {
    const response = await call("http://127.0.0.1:4711/api/attachments", "127.0.0.1:4711");
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST, OPTIONS");
  });

  it("leaves a path that is not an API route to the page server", async () => {
    expect(await handleStudioApi(new Request("http://evil.example:4711/", { headers: { host: "evil.example:4711" } }))).toBeUndefined();
  });

  it("refuses a rebound name on the routes that had no check", async () => {
    for (const route of ["/api/attachments", "/api/deliverables", "/api/print-pdf", "/api/local-agent"]) {
      const response = await call(`http://evil.example:4711${route}`, "evil.example:4711");
      expect(response.status, route).toBe(403);
      expect(passed(response), route).toBe(false);
    }
  });

  it("lets the studio through on loopback names and dev ports", async () => {
    for (const host of ["127.0.0.1:4711", "localhost:5301", "[::1]:5301", "localhost"]) {
      expect(passed(await call(`http://${host}/api/attachments`, host)), host).toBe(true);
    }
  });

  it("lets through addresses the owner configured", async () => {
    process.env.HEARTH_STUDIO_ORIGIN = "http://100.64.0.7:4711";
    process.env.HEARTH_ALLOWED_HOSTS = "studio.example.com, other.example.com:8443";
    for (const host of ["100.64.0.7:4711", "studio.example.com", "other.example.com:8443"]) {
      expect(passed(await call(`http://${host}/api/print-pdf`, host)), host).toBe(true);
    }
    expect((await call("http://evil.example/api/print-pdf", "evil.example")).status).toBe(403);
  });

  it("does not trust forwarding headers or a list of hosts", async () => {
    const url = "http://evil.example:4711/api/local-agent";
    const spoofs: Record<string, string>[] = [
      { "x-forwarded-host": "127.0.0.1:4711" },
      { forwarded: "host=127.0.0.1:4711" },
      { "x-original-host": "localhost" },
    ];
    for (const extra of spoofs) {
      expect((await call(url, "evil.example:4711", extra)).status, JSON.stringify(extra)).toBe(403);
    }
    expect((await call(url, "127.0.0.1:4711, evil.example:4711")).status).toBe(403);
    expect((await call(url, "evil.example:4711@127.0.0.1")).status).toBe(403);
  });
});

describe("studio API over Tailscale", () => {
  const mine = ["laptop.tail1234.ts.net", "100.64.0.7", "fd7a:115c:a1e0::4f38"];

  it("lets this machine's own name and addresses through on the studio's port", async () => {
    process.env.PORT = "5301";
    tailnet.hosts = mine;
    for (const host of [
      "laptop.tail1234.ts.net:5301",
      "Laptop.Tail1234.ts.net.:5301",
      "100.64.0.7:5301",
      "[fd7a:115c:a1e0::4f38]:5301",
    ]) {
      expect(passed(await call(`http://${host}/api/local-agent`, host)), host).toBe(true);
    }
  });

  it("still refuses everything that is not this machine", async () => {
    process.env.PORT = "5301";
    tailnet.hosts = mine;
    for (const host of [
      "laptop.tail1234.ts.net:5999",
      "phone.tail1234.ts.net:5301",
      "100.64.0.9:5301",
      "evil.example:5301",
    ]) {
      expect((await call(`http://${host}/api/local-agent`, host)).status, host).toBe(403);
    }
  });

  it("adds nothing when Tailscale is not there", async () => {
    process.env.PORT = "5301";
    tailnet.hosts = [];
    expect((await call("http://laptop.tail1234.ts.net:5301/api/local-agent", "laptop.tail1234.ts.net:5301")).status).toBe(403);
  });
});
