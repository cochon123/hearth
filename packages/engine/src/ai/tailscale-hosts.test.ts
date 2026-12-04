import { describe, expect, it, vi } from "vitest";
import { hostHeaderAllowed, normalizeHostName, parseHostHeader } from "./daemon";
import { studioHostAllowed, studioListenPorts } from "./host-policy";
import { createTailscaleHostSource, tailscaleSelfHosts } from "./tailscale-hosts";

// The policy asks the real Tailscale by default; these tests answer for it.
const injected = vi.hoisted(() => ({ hosts: [] as string[] }));
vi.mock("./tailscale-hosts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tailscale-hosts")>()),
  ownTailscaleHosts: async () => injected.hosts,
}));

const status = JSON.stringify({
  BackendState: "Running",
  Self: {
    DNSName: "Laptop.Tail1234.ts.net.",
    TailscaleIPs: ["100.64.0.7", "FD7A:115C:A1E0:0:0:0:0:4F38"],
  },
  Peer: { other: { DNSName: "phone.tail1234.ts.net.", TailscaleIPs: ["100.64.0.9"] } },
});

const own = ["100.64.0.7", "fd7a:115c:a1e0::4f38", "laptop.tail1234.ts.net"];

describe("reading this machine's Tailscale identities", () => {
  it("takes only Self, normalised", () => {
    expect(tailscaleSelfHosts(status)).toEqual(own);
  });

  it("adds nothing when the tailnet is not running", () => {
    expect(tailscaleSelfHosts(JSON.stringify({ BackendState: "Stopped", Self: { DNSName: "a.ts.net." } }))).toEqual([]);
  });

  it.each(["", "not json", "null", "[]", '{"Self":null}', '{"Self":{"DNSName":42,"TailscaleIPs":"x"}}'])(
    "adds nothing for unusable output %j",
    (text) => {
      expect(tailscaleSelfHosts(text)).toEqual([]);
    },
  );

  it("drops values that are not one plain address or name", () => {
    const hostile = JSON.stringify({
      Self: { DNSName: "a.ts.net/evil", TailscaleIPs: ["100.64.0.1, 6.6.6.6", "user@x", "*.ts.net", "100.64.0.0/10"] },
    });
    expect(tailscaleSelfHosts(hostile)).toEqual([]);
  });
});

describe("the Tailscale source", () => {
  it("fails quietly when Tailscale is missing", async () => {
    const source = createTailscaleHostSource(() => Promise.reject(new Error("ENOENT")));
    expect(await source()).toEqual([]);
  });

  it("asks once, then remembers for a while, then asks again", async () => {
    let clock = 0;
    const run = vi.fn(async () => status);
    const source = createTailscaleHostSource(run, { ttlMs: 1000, now: () => clock });
    await Promise.all([source(), source(), source()]);
    expect(run).toHaveBeenCalledTimes(1);
    clock = 999;
    await source();
    expect(run).toHaveBeenCalledTimes(1);
    clock = 1000;
    await source();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("notices a tailnet that comes up later", async () => {
    let clock = 0;
    let output: string | Error = new Error("not running");
    const source = createTailscaleHostSource(() => (output instanceof Error ? Promise.reject(output) : Promise.resolve(output)), {
      ttlMs: 10,
      now: () => clock,
    });
    expect(await source()).toEqual([]);
    output = status;
    clock = 11;
    expect(await source()).toEqual(own);
  });
});

describe("Host values", () => {
  it.each([
    ["Laptop.Tail1234.ts.net.:4711", { name: "laptop.tail1234.ts.net", port: 4711 }],
    ["[FD7A:115C:A1E0::4F38]:4711", { name: "fd7a:115c:a1e0::4f38", port: 4711 }],
    ["[fd7a:115c:a1e0:0:0:0:0:4f38]", { name: "fd7a:115c:a1e0::4f38" }],
    ["100.64.0.7:80", { name: "100.64.0.7", port: 80 }],
  ])("normalises %s", (raw, expected) => {
    expect(parseHostHeader(raw)).toEqual(expected);
  });

  it.each(["", "a,b", "a b", "a.ts.net:99999", "a..b", "a/b", "u@a.ts.net", "[::1", "a.ts.net:1:2", "-"])(
    "rejects %j",
    (raw) => {
      expect(parseHostHeader(raw)).toBeNull();
    },
  );

  it("normalises names as Tailscale prints them", () => {
    expect(normalizeHostName("FD7A:115C:A1E0:0:0:0:0:4F38")).toBe("fd7a:115c:a1e0::4f38");
    expect(normalizeHostName("Laptop.Tail1234.ts.net.")).toBe("laptop.tail1234.ts.net");
    expect(normalizeHostName("a.ts.net:4711")).toBeNull();
  });
});

describe("own Tailscale identities in the Host rule", () => {
  const allow = (host: string, ports = [4711]) => hostHeaderAllowed(host, { machineHosts: own, machinePorts: ports });

  it("allows this machine's name and addresses on the studio port, however written", () => {
    for (const host of [
      "laptop.tail1234.ts.net:4711",
      "LAPTOP.TAIL1234.TS.NET.:4711",
      "100.64.0.7:4711",
      "[fd7a:115c:a1e0::4f38]:4711",
      "[FD7A:115C:A1E0:0:0:0:0:4F38]:4711",
    ]) {
      expect(allow(host), host).toBe(true);
    }
  });

  it("allows the default port only when the studio listens on it", () => {
    expect(allow("laptop.tail1234.ts.net")).toBe(false);
    expect(allow("laptop.tail1234.ts.net", [80])).toBe(true);
  });

  it("refuses the right name on another port", () => {
    expect(allow("laptop.tail1234.ts.net:9999")).toBe(false);
    expect(allow("100.64.0.7:22")).toBe(false);
  });

  it("refuses other tailnet names and addresses, peers included, and anything that merely looks similar", () => {
    for (const host of [
      "phone.tail1234.ts.net:4711",
      "evil.tail1234.ts.net:4711",
      "100.64.0.9:4711",
      "100.100.100.100:4711",
      "laptop.tail1234.ts.net.evil.example:4711",
      "evil.example:4711",
      "laptop.tail1234.ts.net, evil.example:4711",
    ]) {
      expect(allow(host), host).toBe(false);
    }
  });

  it("allows nothing when no studio port is known", () => {
    expect(allow("laptop.tail1234.ts.net:4711", [])).toBe(false);
  });
});

describe("studio Host policy with an injected Tailscale", () => {
  const env = { PORT: "5301" };

  it("reads the listening ports from how the studio was started", () => {
    expect(studioListenPorts({ PORT: "5301", HEARTH_STUDIO_PORT: "5302", HEARTH_STUDIO_ORIGIN: "http://a.example:5303, http://b.example" })).toEqual([
      5301, 5302, 5303,
    ]);
    expect(studioListenPorts({})).toEqual([]);
  });

  it("keeps loopback and the explicit lists working without asking Tailscale", async () => {
    expect(await studioHostAllowed("127.0.0.1:5301", env)).toBe(true);
    expect(await studioHostAllowed("studio.example.com", { ...env, HEARTH_ALLOWED_HOSTS: "studio.example.com" })).toBe(true);
  });

  it("allows this machine's own Tailscale name on the studio port, and nothing else", async () => {
    injected.hosts = own;
    expect(await studioHostAllowed("laptop.tail1234.ts.net:5301", env)).toBe(true);
    expect(await studioHostAllowed("100.64.0.7:5301", env)).toBe(true);
    expect(await studioHostAllowed("laptop.tail1234.ts.net:5999", env)).toBe(false);
    expect(await studioHostAllowed("phone.tail1234.ts.net:5301", env)).toBe(false);
    expect(await studioHostAllowed("evil.example:5301", env)).toBe(false);
  });

  it("allows no Tailscale name when the studio's port is unknown", async () => {
    injected.hosts = own;
    expect(await studioHostAllowed("laptop.tail1234.ts.net:5301", {})).toBe(false);
  });

  it("refuses everything else when Tailscale is absent", async () => {
    injected.hosts = [];
    expect(await studioHostAllowed("laptop.tail1234.ts.net:5301", env)).toBe(false);
    expect(await studioHostAllowed("evil.example:5301", env)).toBe(false);
  });
});
