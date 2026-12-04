// What the desktop app runs behind its window: the daemon and house service, the AI runtime, and the studio's server. The AI runtime is a stand-in (`boot`); the daemon and the studio's server are real, on ports that
// are free, with a built studio of this test's own.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentRuntime } from "./agent-boot";
import type { ChatGpt } from "./chatgpt";
import { DesktopBackend, pickPort, waitForHttp, type BackendOptions } from "./backend";

/** A port that is free now (and, for these tests, a neighbourhood of free ones above it). */
async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

function listen(port: number, handler: http.RequestListener = (_req, res) => res.end("ok")): Promise<http.Server> {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

const close = (server: http.Server) => new Promise<void>((resolve) => server.close(() => resolve()));

describe("finding a port", () => {
  const open: http.Server[] = [];
  afterEach(async () => { await Promise.all(open.splice(0).map(close)); });

  it("takes the one asked for where it is free, and the next one up where it is not, and none it was told not to", async () => {
    const base = await freePort();
    expect(await pickPort(base)).toBe(base);
    open.push(await listen(base));
    expect(await pickPort(base)).toBe(base + 1);
    expect(await pickPort(base + 1, new Set([base + 1]))).toBe(base + 2);
  });
});

describe("waiting for a server", () => {
  const open: http.Server[] = [];
  afterEach(async () => { await Promise.all(open.splice(0).map(close)); });

  it("is done as soon as it answers", async () => {
    const port = await freePort();
    open.push(await listen(port));
    await expect(waitForHttp(`http://127.0.0.1:${port}/`)).resolves.toBeUndefined();
  });

  it("keeps trying until it is there (a dev server that is still starting)", async () => {
    const port = await freePort();
    const waiting = waitForHttp(`http://127.0.0.1:${port}/`, 10_000);
    await new Promise((resolve) => setTimeout(resolve, 400));
    open.push(await listen(port));
    await expect(waiting).resolves.toBeUndefined();
  });

  it("gives up with the address in the words after the time it was given", async () => {
    const port = await freePort();
    await expect(waitForHttp(`http://127.0.0.1:${port}/`, 300)).rejects.toThrow(`Timed out waiting for http://127.0.0.1:${port}/`);
  });
});

describe("what runs behind the window", () => {
  let dir: string;
  let dist: string;
  let packaged: boolean;
  let booted: Parameters<NonNullable<BackendOptions["boot"]>>[0][];
  let runtimes: { stops: number; stopFails?: Error; stopped: Promise<void>; release?: () => void }[];
  let events: unknown[];
  let ensured: number;
  let loginStopped: number;
  let bootGate: Promise<void> | undefined;
  let bootFails: boolean;
  let backend: DesktopBackend | undefined;
  const servers: http.Server[] = [];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-backend-"));
    dist = path.join(dir, "studio");
    fs.mkdirSync(dist, { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>studio</title>");
    packaged = false;
    booted = [];
    runtimes = [];
    events = [];
    ensured = 0;
    loginStopped = 0;
    bootGate = undefined;
    bootFails = false;
    backend = undefined;
    // (the environment a start writes to is put back after each test, whatever it was)
    for (const key of ["HEARTH_PERF", "HEARTH_DEV_SERVER", "HEARTH_STUDIO_ORIGIN", "HEARTH_DAEMON_PORT", "HEARTH_DAEMON_TOKEN", "CODEX_HOME", "HEARTH_STUDIO_PORT"]) vi.stubEnv(key, "");
    vi.stubEnv("HEARTH_PERF", "");
  });
  afterEach(async () => {
    await backend?.stop().catch(() => undefined);
    await Promise.all(servers.splice(0).map(close));
    fs.rmSync(dir, { recursive: true, force: true });
  });

  async function make(extra: Partial<BackendOptions> = {}): Promise<DesktopBackend> {
    const studioPort = await freePort();
    const chatgpt = {
      bin: () => "/fake/codex",
      home: () => path.join(dir, "codex-home"),
      ensure: async () => { ensured += 1; return "/fake/codex"; },
      stopLogin: () => { loginStopped += 1; },
    } as unknown as ChatGpt;
    backend = new DesktopBackend({
      chatgpt,
      userData: () => dir,
      libraryRoot: () => path.join(dir, "library"),
      libraryReady: async () => undefined,
      trash: async () => undefined,
      openExternal: async () => undefined,
      studio: () => ({ dist, packaged }),
      onAgentEvent: (event) => void events.push(event),
      studioPort,
      daemonPort: studioPort + 40,
      boot: async (opts) => {
        booted.push(opts);
        if (bootGate) await bootGate;
        if (bootFails) throw new Error("the design partner would not start");
        const runtime = { stops: 0, stopFails: undefined as Error | undefined, stopped: Promise.resolve() } as (typeof runtimes)[number];
        runtimes.push(runtime);
        return {
          url: "ws://127.0.0.1:1/agent",
          token: "agent-token",
          getStatus: () => ({ installed: true, authenticated: true, authMethod: "chatgpt" as const, message: "" }),
          hasActiveTurn: () => false,
          hasPendingQuestion: () => false,
          connectCodex: async () => undefined,
          interruptActiveTurn: async () => false,
          stop: async () => { runtime.stops += 1; if (runtime.stopFails) throw runtime.stopFails; },
        } as AgentRuntime;
      },
      ...extra,
    });
    return backend;
  }

  describe("starting", () => {
    it("serves the built studio and the houses on ports of their own, and says where the studio is", async () => {
      const b = await make();
      await b.start();
      expect(b.studioOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(process.env.HEARTH_STUDIO_ORIGIN).toBe(b.studioOrigin);
      const page = await fetch(b.studioOrigin).then((r) => r.text());
      expect(page).toContain("<title>studio</title>");
      expect(b.daemon).toBeDefined();
      expect(b.daemon!.port).not.toBe(Number(new URL(b.studioOrigin).port));
      expect(process.env.HEARTH_DAEMON_PORT).toBe(String(b.daemon!.port));
      expect(await fetch(`http://127.0.0.1:${b.daemon!.port}/health`).then((r) => r.ok)).toBe(true);
      expect(b.houses).toBeDefined();
    });

    it("gives the studio and the daemon different ports even where both are asked to start at the same one", async () => {
      const port = await freePort();
      const b = await make({ studioPort: port, daemonPort: port });
      await b.start();
      expect(b.daemon!.port).toBe(port);
      expect(Number(new URL(b.studioOrigin).port)).not.toBe(port);
      expect(await fetch(b.studioOrigin).then((r) => r.ok)).toBe(true);
    });

    it("gives the daemon a token of its own, and ChatGPT's folder to whatever it starts", async () => {
      const b = await make();
      await b.start();
      expect(process.env.HEARTH_DAEMON_TOKEN).toBe(b.daemon!.token);
      expect(b.daemon!.token.length).toBeGreaterThan(16);
      expect(process.env.CODEX_HOME).toBe(path.join(dir, "codex-home"));
    });

    it("starts the AI runtime on the daemon, with the daemon's own address and token, the houses' tools, and the ChatGPT there is", async () => {
      const b = await make();
      await b.start();
      await b.runtimeStarting;
      expect(booted).toHaveLength(1);
      expect(booted[0]).toMatchObject({ port: b.daemon!.port, token: b.daemon!.token, userDataDir: dir, codexBin: "/fake/codex" });
      expect(booted[0]!.origins).toContain(b.studioOrigin);
      expect(booted[0]!.houseTools).toBeDefined();
      expect(b.runtime).toBeDefined();
      // ChatGPT is asked to be there once the runtime is, so that it can be connected
      expect(ensured).toBe(1);
    });

    it("hands what the AI says to whoever asked to hear it", async () => {
      const b = await make();
      await b.start();
      booted[0]!.onEvent?.({ type: "turn.started", threadId: "th", turnId: "tu", atMs: 1 } as never);
      expect(events).toEqual([{ type: "turn.started", threadId: "th", turnId: "tu", atMs: 1 }]);
    });

    it("says in words that the studio is missing, one way for the installed app and another for a checkout, and starts no studio server", async () => {
      fs.rmSync(dist, { recursive: true, force: true });
      await expect((await make()).start()).rejects.toThrow("The built studio is missing. Run `pnpm build` first, or start with `pnpm desktop:dev`.");
      await backend!.stop();
      packaged = true;
      await expect((await make()).start()).rejects.toThrow(`The packaged studio is missing at ${dist}.`);
    });

    it("lets the house open even where its design partner cannot start", async () => {
      bootFails = true;
      const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const b = await make();
      await b.start();
      await expect(b.runtimeStarting).rejects.toThrow("would not start");
      expect(b.runtime).toBeUndefined();
      expect(errors).toHaveBeenCalledWith("Hearth could not start the design partner.");
      expect(await fetch(b.studioOrigin).then((r) => r.ok)).toBe(true);
      await expect(b.stop()).resolves.toBeUndefined();
    });

    it("starts no AI runtime when it is run to measure speed (HEARTH_PERF), and no dev server is needed to say so", async () => {
      vi.stubEnv("HEARTH_PERF", "1");
      const b = await make();
      await b.start();
      expect(booted).toHaveLength(0);
      expect(b.runtime).toBeUndefined();
    });

    it("serves nothing itself where the studio is being developed (its own server, with hot reload, is waited for)", async () => {
      const devPort = await freePort();
      servers.push(await listen(devPort));
      vi.stubEnv("HEARTH_DEV_SERVER", `http://127.0.0.1:${devPort}`);
      const b = await make();
      await b.start();
      expect(b.studioOrigin).toBe(`http://127.0.0.1:${devPort}`);
      expect(process.env.HEARTH_STUDIO_ORIGIN).toBe(`http://127.0.0.1:${devPort}`);
      await b.runtimeStarting;
      expect(booted).toHaveLength(1);
      // no built studio is looked for
      fs.rmSync(dist, { recursive: true, force: true });
    });

    it("only waits for the dev server and starts nothing when both the speed run and the dev server are named", async () => {
      const devPort = await freePort();
      servers.push(await listen(devPort));
      vi.stubEnv("HEARTH_PERF", "1");
      vi.stubEnv("HEARTH_DEV_SERVER", `http://127.0.0.1:${devPort}`);
      const b = await make();
      await b.start();
      expect(b.studioOrigin).toBe(`http://127.0.0.1:${devPort}`);
      expect(b.daemon).toBeUndefined();
      expect(b.houses).toBeUndefined();
      expect(booted).toHaveLength(0);
    });
  });

  describe("where it is, for the windows", () => {
    it("has no endpoints before it is started", async () => {
      const b = await make();
      expect(b.houseEndpoint()).toBeUndefined();
      expect(await b.agentEndpoint()).toBeUndefined();
    });

    it("says where the houses are, with the daemon's token, once the daemon is up", async () => {
      const b = await make();
      await b.start();
      expect(b.houseEndpoint()).toEqual({ url: `ws://127.0.0.1:${b.daemon!.port}/house`, token: b.daemon!.token });
    });

    it("says where the design partner is once it is up, and waits for it while it starts", async () => {
      let open!: () => void;
      bootGate = new Promise<void>((resolve) => { open = resolve; });
      const b = await make();
      await b.start();
      let answered = false;
      const asking = b.agentEndpoint().then((endpoint) => { answered = true; return endpoint; });
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(answered, "it is still starting: a window that asks early waits").toBe(false);
      open();
      expect(await asking).toEqual({ url: "ws://127.0.0.1:1/agent", token: "agent-token" });
    });

    it("fails with why where the design partner could not start, as the window's request always did", async () => {
      bootFails = true;
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const b = await make();
      await b.start();
      await expect(b.agentEndpoint()).rejects.toThrow("the design partner would not start");
    });

    it("is nothing where the design partner was stopped", async () => {
      const b = await make();
      await b.start();
      await b.runtimeStarting;
      await b.stopAgentRuntime();
      expect(await b.agentEndpoint()).toBeUndefined();
    });
  });

  describe("the AI runtime on its own", () => {
    it("is stopped and started again, and is up when that returns", async () => {
      const b = await make();
      await b.start();
      await b.runtimeStarting;
      const first = b.runtime;
      await b.restartAgentHost();
      expect(runtimes).toHaveLength(2);
      expect(runtimes[0]!.stops).toBe(1);
      expect(b.runtime).toBeDefined();
      expect(b.runtime).not.toBe(first);
    });

    it("is up when that returns, though starting takes a while", async () => {
      const b = await make();
      await b.start();
      await b.runtimeStarting;
      bootGate = new Promise<void>((resolve) => setTimeout(resolve, 80));
      await b.restartAgentHost();
      expect(runtimes, "the new one was booted before this returned").toHaveLength(2);
      expect(b.runtime).toBeDefined();
    });

    it("does nothing where the daemon is not up yet", async () => {
      const b = await make();
      await b.restartAgentHost();
      expect(booted).toHaveLength(0);
    });

    it("is waited for while it is starting, and then stopped", async () => {
      let open!: () => void;
      bootGate = new Promise<void>((resolve) => { open = resolve; });
      const b = await make();
      await b.start();
      const stopping = b.stopAgentRuntime();
      let done = false;
      void stopping.then(() => { done = true; });
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(done, "it is still starting: nothing to stop yet").toBe(false);
      open();
      await stopping;
      expect(runtimes[0]!.stops).toBe(1);
      expect(b.runtime).toBeUndefined();
    });

    it("has nothing to stop where it never started, and says nothing", async () => {
      bootFails = true;
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      const b = await make();
      await b.start();
      await expect(b.stopAgentRuntime()).resolves.toBeUndefined();
      expect(runtimes).toHaveLength(0);
    });

    it("is asked to stop once, and a second ask finds none", async () => {
      const b = await make();
      await b.start();
      await b.runtimeStarting;
      await b.stopAgentRuntime();
      await b.stopAgentRuntime();
      expect(runtimes[0]!.stops).toBe(1);
    });
  });

  describe("stopping", () => {
    it("lets a sign-in go, stops the AI runtime, writes every house a window changed, and closes both servers", async () => {
      const b = await make();
      await b.start();
      await b.runtimeStarting;
      const flush = vi.spyOn(b.houses!, "flush");
      const origin = b.studioOrigin;
      const daemonPort = b.daemon!.port;
      await b.stop();
      expect(loginStopped).toBe(1);
      expect(runtimes[0]!.stops).toBe(1);
      expect(flush).toHaveBeenCalledTimes(1);
      await expect(fetch(origin)).rejects.toThrow();
      await expect(fetch(`http://127.0.0.1:${daemonPort}/health`)).rejects.toThrow();
    });

    it("writes the houses and closes the servers even where the AI runtime would not stop, and then says so", async () => {
      const b = await make();
      await b.start();
      await b.runtimeStarting;
      runtimes[0]!.stopFails = new Error("did not stop cleanly");
      const flush = vi.spyOn(b.houses!, "flush");
      const origin = b.studioOrigin;
      await expect(b.stop()).rejects.toThrow("did not stop cleanly");
      expect(flush).toHaveBeenCalledTimes(1);
      await expect(fetch(origin)).rejects.toThrow();
    });

    it("is not an error where it was never started", async () => {
      const b = await make();
      await expect(b.stop()).resolves.toBeUndefined();
      expect(loginStopped).toBe(1);
    });
  });
});
