/**
 * What the desktop app runs behind its window: the house service and the daemon that serves it, the AI runtime (the design partner), and the studio's own server. It is started before the window opens and
 * stopped when the app goes; the AI runtime can be stopped and started again alone (the account's AI changed). Nothing here needs a window or Electron: the folders, how a link opens, where the built studio is,
 * and what to do with what the AI says are given, so it can be run and tested alone. The desktop lifecycle receives what the AI says through `onAgentEvent`.
 */
import { languageToolsOffered } from "@/agent/tools/language";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { AgentEvent } from "../src/agent/contracts";
import { generateDaemonToken } from "../src/cli/daemon-session";
import { listenDaemon, waitForDaemon, type StartedDaemon } from "../src/cli/serve";
import { startStudioServer, type StartedStudio } from "../src/studio-server/node";
import { HouseService } from "../src/service/house-service";
import { TurnRunner } from "../src/service/turns";
import { FileTurnStore } from "../src/service/hosts/turn-files";
import { LibraryStorage } from "../src/desktop/library-storage";
import { promoteStagedCodex } from "../src/desktop/codex-download";
import { bootAgentHost, type AgentRuntime } from "./agent-boot";
import type { ChatGpt } from "./chatgpt";

export function pickPort(preferred: number, used: ReadonlySet<number> = new Set()): Promise<number> {
  const tryListen = (port: number): Promise<boolean> =>
    new Promise((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.listen(port, "127.0.0.1", () => {
        server.close(() => resolve(true));
      });
    });
  return (async () => {
    for (let port = preferred; port < preferred + 30; port += 1) {
      if (used.has(port)) continue;
      if (await tryListen(port)) return port;
    }
    throw new Error(`No free port near ${preferred}.`);
  })();
}

export function waitForHttp(url: string, timeoutMs = 60_000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.setTimeout(2000, () => req.destroy());
      req.on("error", () => {
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
          return;
        }
        setTimeout(tick, 250);
      });
    };
    tick();
  });
}

export interface BackendOptions {
  chatgpt: ChatGpt;
  /** The app's data folder. */
  userData: () => string;
  /** The folder the houses are in, and the once-only copy-in of old folders that is done before anything is listed from it. */
  libraryRoot: () => string;
  libraryReady: () => Promise<void>;
  /** A deleted house goes to the system's trash. */
  trash: (dir: string) => Promise<void>;
  /** Open a link in the person's browser. */
  openExternal: (url: string) => void | Promise<void>;
  /** Where the built studio is, and whether this is the installed app (for what an error says). */
  studio: () => { dist: string; packaged: boolean };
  /** What the AI says, as it says it. */
  onAgentEvent: (event: AgentEvent) => void;
  onAgentStopped?: () => void;
  /** The port tried first for the studio (the real-app check names it), and for the daemon. */
  studioPort?: number;
  daemonPort?: number;
  /** What the outside world is, so that the AI runtime can be a stand-in in a test. */
  boot?: typeof bootAgentHost;
}

export class DesktopBackend {
  private daemonStarted: StartedDaemon | undefined;
  private runtimeNow: AgentRuntime | undefined;
  private runtimeStartingNow: Promise<void> | undefined;
  private studioServer: StartedStudio | undefined;
  private housesNow: HouseService | undefined;
  private originNow: string;
  private readonly preferredStudioPort: number;
  private readonly preferredDaemonPort: number;

  constructor(private readonly options: BackendOptions) {
    // `HEARTH_STUDIO_PORT` names the port to try first (the real-app check uses it to know where the studio is).
    this.preferredStudioPort = options.studioPort ?? (Number(process.env.HEARTH_STUDIO_PORT) || 4711);
    this.preferredDaemonPort = options.daemonPort ?? 4712;
    this.originNow = `http://127.0.0.1:${this.preferredStudioPort}`;
  }

  /** Where the studio is served, once known (before that, where it is tried first). */
  get studioOrigin(): string {
    return this.originNow;
  }

  /** The studio's houses: kept here, in the main process, for every window. */
  get houses(): HouseService | undefined {
    return this.housesNow;
  }

  /** The daemon that serves the houses to the windows, once it is up. */
  get daemon(): StartedDaemon | undefined {
    return this.daemonStarted;
  }

  /** The AI runtime, once it is up. */
  get runtime(): AgentRuntime | undefined {
    return this.runtimeNow;
  }

  /** Settles when the AI runtime that is being started is up (or could not be): an early request waits for it and never meets a missing host. */
  get runtimeStarting(): Promise<void> | undefined {
    return this.runtimeStartingNow;
  }

  /** Where the house service is, for the windows to connect to, once it is up. */
  houseEndpoint(): { url: string; token: string } | undefined {
    const daemon = this.daemonStarted;
    if (!daemon) return undefined;
    return { url: `ws://127.0.0.1:${daemon.port}/house`, token: process.env.HEARTH_DAEMON_TOKEN ?? "" };
  }

  /**
   * Where the design partner is, for the windows to connect to. Waits for it where it is starting. Where it could not start, this fails with why (as the window's request always did); where it is not running (it was
   * stopped), it is nothing.
   */
  async agentEndpoint(): Promise<{ url: string; token: string } | undefined> {
    await this.runtimeStartingNow;
    const runtime = this.runtimeNow;
    return runtime ? { url: runtime.url, token: runtime.token } : undefined;
  }

  private bootAgentRuntime(started: StartedDaemon): Promise<AgentRuntime> {
    return (this.options.boot ?? bootAgentHost)({
      server: started.server,
      port: started.port,
      token: started.token,
      origins: started.origins,
      userDataDir: this.options.userData(),
      codexBin: this.options.chatgpt.bin(),
      openExternal: this.options.openExternal,
      onHost: (host) => this.daemonStarted?.setAgentHost?.(host),
      houseTools: this.housesNow?.houseTools,
      onEvent: this.options.onAgentEvent,
    });
  }

  private startAgentRuntime(started: StartedDaemon): void {
    this.runtimeStartingNow = this.bootAgentRuntime(started).then((runtime) => {
      this.runtimeNow = runtime;
      void this.options.chatgpt.ensure();
    });
    // The house can open even if its design partner cannot. Endpoint requests
    // await the same promise, so an early renderer never connects to a missing host.
    void this.runtimeStartingNow.catch(() => {
      console.error("Hearth could not start the design partner.");
    });
  }

  /** The AI runtime is stopped and started again (the account's AI changed), and is up when this returns. */
  async restartAgentHost(): Promise<void> {
    const started = this.daemonStarted;
    if (!started) return;
    await this.stopAgentRuntime();
    this.startAgentRuntime(started);
    await this.runtimeStartingNow;
  }

  /** The AI runtime is stopped, after it has finished starting if it was starting (a start that failed is nothing to stop). */
  async stopAgentRuntime(): Promise<void> {
    await this.runtimeStartingNow?.catch(() => undefined);
    const runtime = this.runtimeNow;
    if (!runtime) return;
    await runtime.stop();
    if (this.runtimeNow === runtime) {
      this.runtimeNow = undefined;
      this.options.onAgentStopped?.();
    }
  }

  async start(): Promise<void> {
    if (process.env.HEARTH_PERF && process.env.HEARTH_DEV_SERVER) {
      this.originNow = new URL(process.env.HEARTH_DEV_SERVER).origin;
      process.env.HEARTH_STUDIO_ORIGIN = this.originNow;
      await waitForHttp(process.env.HEARTH_DEV_SERVER);
      return;
    }
    const token = generateDaemonToken();
    process.env.HEARTH_DAEMON_TOKEN = token;
    const codexHome = this.options.chatgpt.home();
    process.env.CODEX_HOME = codexHome;
    const daemonPort = await pickPort(this.preferredDaemonPort);
    const devServer = process.env.HEARTH_DEV_SERVER ? new URL(process.env.HEARTH_DEV_SERVER) : undefined;
    const studioPort = devServer
      ? Number(devServer.port || this.preferredStudioPort)
      : await pickPort(this.preferredStudioPort, new Set([daemonPort]));
    this.originNow = devServer ? devServer.origin : `http://127.0.0.1:${studioPort}`;
    process.env.HEARTH_STUDIO_ORIGIN = this.originNow;

    const origins = [this.originNow, "http://127.0.0.1:4711", "http://localhost:4711"];
    this.housesNow = new HouseService({
      storage: new LibraryStorage(this.options.libraryRoot(), {
        // legacy project folders are adopted into the library before anything is listed from it, and a deleted house goes to the system's trash
        ready: () => this.options.libraryReady(),
        trash: (dir) => this.options.trash(dir),
      }),
      host: "desktop",
      turns: (host) => new TurnRunner(host, { language: languageToolsOffered() }),
      turnStore: new FileTurnStore(path.join(this.options.userData(), "turns")),
    });
    const daemon = await waitForDaemon(
      listenDaemon({
        houses: this.housesNow,
        port: daemonPort,
        token,
        origins,
        silent: true,
        persistSession: true,
        agent: false,
      }),
    );
    this.daemonStarted = daemon;
    // The studio's own API (`/api/local-agent` and the others) answers from this process, so it reads the design service's address from here.
    process.env.HEARTH_DAEMON_PORT = String(daemon.port);
    if (!process.env.HEARTH_PERF) {
      promoteStagedCodex(this.options.userData());
      this.startAgentRuntime(daemon);
    }

    if (devServer) {
      // Developing the studio: its Vite server (with hot reload) serves the page and the same API.
      await waitForHttp(devServer.href);
      return;
    }

    const { dist, packaged } = this.options.studio();
    if (!fs.existsSync(path.join(dist, "index.html"))) {
      throw new Error(
        packaged
          ? `The packaged studio is missing at ${dist}.`
          : "The built studio is missing. Run `pnpm build` first, or start with `pnpm desktop:dev`.",
      );
    }
    // The built studio and its API, from this process: no second server process to start, wait for or stop.
    this.studioServer = await startStudioServer({ dist, port: studioPort });
  }

  async stop(): Promise<void> {
    this.options.chatgpt.stopLogin();
    try {
      await this.stopAgentRuntime();
    } finally {
      // every house a window changed is written before the app goes, whether or not a window is still there
      await this.housesNow?.flush().catch(() => undefined);
      this.daemonStarted?.server.close();
      this.studioServer?.server.close();
    }
  }
}
