"use client";

/**
 * How this window reaches the house service, wherever it runs: the desktop app's main process (through the loopback socket it hands the window), the daemon a browser studio is paired with, or, with
 * neither, a SharedWorker in the browser itself (a dedicated worker where there is no SharedWorker, and the page itself where there is no worker at all). The studio asks `getHouseLink()` and
 * never needs to know which one it got; when the connection to a process drops, the link reconnects and says so.
 */
import { resolveDaemonEndpoint } from "@/agent/client/endpoint";
import { noteQuietFallback } from "@/core/quiet-fallbacks";
import { platform } from "@/platform";
import { confirmBrowserMove, HouseClient, inProcessTransport, type AskHandler, messagePortTransport, webSocketTransport, type Transport } from "@/service/client";
import { SERVICE_PROTOCOL, type HelloReply, type HouseEvent, type HouseOp, type HouseRequests } from "@/service/protocol";
import { PairedHouseLink } from "./paired-house-link";
import type { MoveReport } from "./house-import";
import type { HouseMove } from "@/service/house-handoff";
import { windowId } from "./window-id";

export interface HouseLink {
  /** Where the service this link reaches runs. */
  host(): Promise<HelloReply>;
  request<K extends HouseOp>(op: K, args: HouseRequests[K]["req"]): Promise<HouseRequests[K]["res"]>;
  onEvent(listener: (event: HouseEvent) => void): () => void;
  /** Called with `false` when the connection is lost and `true` when it is back. */
  onStatus(listener: (up: boolean) => void): () => void;
  /** Answer the service's requests for the screen (a picture, the view) with this; null: this window cannot. */
  answerAsks(handler: AskHandler | null): void;
  /** Say that this window can be asked for the screen, and which house is on it (`false`: it cannot be asked). Said again after a reconnect. */
  offerScreen(on: string | null | false): void;
  /** Told, in words for the person, when this page and the service it reached do not speak the same version (called at once if that is already known). */
  onOutdated?(listener: (message: string) => void): () => void;
  /** Houses this window wants to hear about are asked for again after a reconnect. */
  watch(id: string): Promise<void>;
  unwatch(id: string): Promise<void>;
  close(): void;
  publishRoute?(id: string, move: HouseMove): void;
  moveNow?(first?: string): Promise<MoveReport | null>;
  prepareTurn?(id: string, waiting?: (message: string) => void, offlinePractice?: boolean): Promise<{ id: string; moved?: true }>;
  openForSync?(id: string, destination?: string): Promise<HouseRequests["open"]["res"]>;
  finishRoute?(id: string, destination: string): void;
}

/** A link over a way of getting a transport: it connects when first used and again when the connection is lost. */
export class ReconnectingLink implements HouseLink {
  private client: HouseClient | null = null;
  private connecting: Promise<HouseClient> | null = null;
  private readonly events = new Set<(event: HouseEvent) => void>();
  private readonly statuses = new Set<(up: boolean) => void>();
  private readonly watched = new Set<string>();
  private stopped = false;
  private hello: Promise<HelloReply> | null = null;
  private askHandler: AskHandler | null = null;
  /** What this window last said of its screen; said again to a service it reconnects to. */
  private screen: { on: string | null } | null = null;
  private outdated: string | null = null;
  private readonly outdatedListeners = new Set<(message: string) => void>();

  constructor(private readonly connect: () => Promise<Transport>, private readonly retryMs = 500) {}

  private open(): Promise<HouseClient> {
    if (this.client && !this.client.closed) return Promise.resolve(this.client);
    this.connecting ??= (async () => {
      const client = new HouseClient(await this.connect());
      client.onAsk(this.askHandler);
      client.onEvent((event) => {
        for (const listener of this.events) listener(event);
      });
      client.onClose(() => {
        if (this.client === client) this.client = null;
        this.hello = null;
        if (this.stopped) return;
        for (const listener of this.statuses) listener(false);
        void this.reconnect();
      });
      this.client = client;
      this.greet(client);
      return client;
    })().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  /**
   * Said to every service this link reaches, the first one included and every one it reconnects to: what this page and the service speak (a page and a service that are not the same version say so, in words), and
   * that this window can be asked for its screen, if it has said so. Said here, not after an attempt that worked, so that a first connection that failed and a later one that went through still get it.
   */
  private greet(client: HouseClient): void {
    client.hello().then(
      (hello) => {
        if (hello.protocol === SERVICE_PROTOCOL) return;
        this.outdated = hello.protocol > SERVICE_PROTOCOL
          ? "Hearth has been updated. Reload this page to keep going."
          : "Hearth on your computer is older than this page. Restart it to keep going.";
        for (const listener of this.outdatedListeners) listener(this.outdated);
      },
      () => undefined,
    );
    if (this.screen) client.request("screenOffer", { offer: true, on: this.screen.on, window: windowId() }).catch(() => undefined);
  }

  onOutdated(listener: (message: string) => void): () => void {
    this.outdatedListeners.add(listener);
    if (this.outdated) listener(this.outdated);
    return () => this.outdatedListeners.delete(listener);
  }

  private async reconnect(): Promise<void> {
    let wait = this.retryMs;
    while (!this.stopped) {
      try {
        const client = await this.open();
        for (const id of this.watched) await client.request("watch", { id }).catch(() => undefined);
        for (const listener of this.statuses) listener(true);
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, wait));
        wait = Math.min(wait * 2, 5000);
      }
    }
  }

  host(): Promise<HelloReply> {
    this.hello ??= this.open().then((client) => client.hello()).catch((error) => {
      this.hello = null;
      throw error;
    });
    return this.hello;
  }

  async request<K extends HouseOp>(op: K, args: HouseRequests[K]["req"]): Promise<HouseRequests[K]["res"]> {
    return (await this.open()).request(op, args);
  }

  onEvent(listener: (event: HouseEvent) => void): () => void {
    this.events.add(listener);
    return () => this.events.delete(listener);
  }

  onStatus(listener: (up: boolean) => void): () => void {
    this.statuses.add(listener);
    return () => this.statuses.delete(listener);
  }

  answerAsks(handler: AskHandler | null): void {
    this.askHandler = handler;
    this.client?.onAsk(handler);
  }

  offerScreen(on: string | null | false): void {
    this.screen = on === false ? null : { on };
    void this.request("screenOffer", { offer: on !== false, on: on === false ? null : on, window: windowId() }).catch(() => undefined);
  }

  async watch(id: string): Promise<void> {
    this.watched.add(id);
    await this.request("watch", { id });
  }

  async unwatch(id: string): Promise<void> {
    this.watched.delete(id);
    await this.request("unwatch", { id }).catch(() => undefined);
  }

  close(): void {
    this.stopped = true;
    this.client?.close();
  }
}

export function houseUrl(endpoint: { url: string; token: string }): string {
  const url = new URL(endpoint.url);
  url.pathname = "/house";
  url.search = "";
  if (endpoint.token) url.searchParams.set("token", endpoint.token);
  return url.toString();
}

/** The service in a worker of the browser: shared by every tab where the browser has SharedWorker. */
async function workerTransport(): Promise<Transport> {
  if (typeof SharedWorker !== "undefined") {
    const worker = new SharedWorker(new URL("../service/hosts/worker.ts", import.meta.url), { type: "module", name: "hearth-houses" });
    return messagePortTransport(worker.port, worker);
  }
  if (typeof Worker !== "undefined") {
    const worker = new Worker(new URL("../service/hosts/worker.ts", import.meta.url), { type: "module", name: "hearth-houses" });
    return messagePortTransport({ get onmessage() { return worker.onmessage; }, set onmessage(handler) { worker.onmessage = handler; }, postMessage: (message) => worker.postMessage(message), start: () => {}, close: () => worker.terminate() }, worker);
  }
  // no worker at all: this page holds the service itself, on the browser's storage where it has some (one window only)
  const [{ IdbStorage }, { HouseService }, { MemoryStorage }] = await Promise.all([import("@/service/hosts/idb-storage"), import("@/service/house-service"), import("@/service/storage")]);
  const storage = typeof indexedDB !== "undefined" ? new IdbStorage() : new MemoryStorage();
  return inProcessTransport(new HouseService({ storage, host: "browser", browserMoves: true, confirmMove: confirmBrowserMove, saveDelayMs: 0 }));
}

export async function openBrowserWorker(): Promise<HouseClient> {
  return new HouseClient(await workerTransport());
}

/** What `pickTransport` asks of the world: where the services are, and whether this browser has already kept its houses with a paired daemon. */
export interface PickDeps {
  desktopEndpoint(): Promise<{ url: string; token: string } | null>;
  daemonEndpoint(): Promise<{ url: string; token: string } | undefined>;
  connect(endpoint: { url: string; token: string }): Promise<Transport>;
  worker(): Promise<Transport>;
  /** Has this browser kept houses with a paired daemon before? Then they are there, and nowhere else. */
  keptWithDaemon: { get(): boolean; set(): void };
}

export const DAEMON_DOWN = "Hearth on your computer is not answering, so the houses it keeps cannot be opened yet. Start it and this page carries on by itself; nothing was changed.";

/**
 * Which service this window reaches. A window keeps to the first one it used, so that a daemon that restarts is waited for and the houses never move to another host behind the person's back. A
 * browser that has kept its houses with a paired daemon keeps to it across page loads too: with the daemon down at load it waits (and says so) rather than opening the browser's own helper, whose
 * older copies of those houses would be edited in place of the real ones.
 */
export async function pickTransport(deps: PickDeps, state: { chosen: "desktop" | "daemon" | "worker" | null }): Promise<Transport> {
  const desktop = await deps.desktopEndpoint();
  if (desktop) {
    state.chosen = "desktop";
    return deps.connect(desktop);
  }
  if (state.chosen !== "worker") {
    const endpoint = await deps.daemonEndpoint().catch(() => undefined);
    if (endpoint) {
      try {
        const transport = await deps.connect(endpoint);
        state.chosen = "daemon";
        deps.keptWithDaemon.set();
        return transport;
      } catch {
        // the paired service is not there: the first time ever, the browser's own keeps the houses; once this window or this browser has used the paired one, it waits for it
        if (state.chosen === "daemon" || deps.keptWithDaemon.get()) throw new Error(DAEMON_DOWN);
      }
    }
  }
  state.chosen = "worker";
  return deps.worker();
}

const KEPT_WITH_DAEMON = "hearth.housesOnDaemon.v1";
const live: { chosen: "desktop" | "daemon" | "worker" | null } = { chosen: null };

const browserDeps: PickDeps = {
  desktopEndpoint: async () => null,
  daemonEndpoint: () => resolveDaemonEndpoint(),
  connect: (endpoint) => webSocketTransport(houseUrl(endpoint)),
  worker: workerTransport,
  keptWithDaemon: {
    get: () => {
      try { return localStorage.getItem(KEPT_WITH_DAEMON) === "1"; } catch { return false; }
    },
    set: () => {
      try { localStorage.setItem(KEPT_WITH_DAEMON, "1"); } catch { /* the window's own choice still holds for this page */ }
    },
  },
};

/** The desktop app's link: one reconnecting link to the service the app runs, at the address it hands the window. */
export function desktopHouseLink(houseEndpoint: () => Promise<{ url: string; token: string } | null>): HouseLink {
  return new ReconnectingLink(() => pickTransport({ ...browserDeps, desktopEndpoint: houseEndpoint }, live));
}

/** A browser's link: the paired helper, the browser's own worker before any helper was ever paired, and the handoff between them (`PairedHouseLink`). */
export function browserHouseLink(): HouseLink {
  const daemon = new ReconnectingLink(async () => {
    const endpoint = await resolveDaemonEndpoint();
    if (!endpoint) throw new Error(DAEMON_DOWN);
    const transport = await browserDeps.connect(endpoint);
    browserDeps.keptWithDaemon.set();
    return transport;
  });
  return new PairedHouseLink(daemon, new ReconnectingLink(workerTransport), daemon, browserDeps.keptWithDaemon.get);
}

/** A link to this browser's own worker only: a page that never looks for Hearth on the person's computer (a company's). */
export function workerHouseLink(): HouseLink {
  return new ReconnectingLink(workerTransport);
}

let link: HouseLink | null = null;

/** The one link of this window. */
export function getHouseLink(): HouseLink {
  if (!link) {
    noteQuietFallback("house-link-default");
    link = platform().houses.link();
  }
  return link;
}

/** Tests (and a host that already has a link) say which service this window talks to. */
export function setHouseLink(next: HouseLink | null): void {
  link?.close();
  link = next;
  live.chosen = null;
}
