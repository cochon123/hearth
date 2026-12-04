import type { AskHandler } from "@/service/client";
import { HOUSE_MOVED, type HouseMove } from "@/service/house-handoff";
import type { HouseEvent, HouseFile, HouseOp, HouseRequests, HouseSummary } from "@/service/protocol";
import { resolveDaemonEndpoint } from "@/agent/client/endpoint";
import { DAEMON_DOWN, houseUrl, type HouseLink } from "./house-link";
import type { MoveReport } from "./house-import";

type Listener = (event: HouseEvent) => void;
type Home = "browser" | "daemon";
type Moved = Extract<HouseMove, { state: "moved" }>;
const MOVE_RETRY_MS = 2_000;
const ARCHIVE_PREFIX = "house_browser_archive_";
const destinationOf = (move: Moved) => move.destination ?? move.receipt.id;

/** Each open house has a home. Moving a browser house changes that route explicitly. */
export class PairedHouseLink implements HouseLink {
  private readonly homes = new Map<string, Home>();
  private readonly turnHomes = new Map<string, HouseLink>();
  private readonly moves = new Map<string, HouseMove>();
  private readonly watching = new Map<string, HouseLink>();
  private readonly listeners = new Set<Listener>();
  private readonly statuses = new Set<(up: boolean) => void>();
  private readonly channel: BroadcastChannel | undefined;
  private readonly stop: Array<() => void>;
  private moving: Promise<MoveReport | null> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private retryFailed = false;
  private reachedDaemon = false;
  private current: string | undefined;
  private screen: string | null | false = false;
  private closed = false;

  constructor(
    private readonly device: HouseLink,
    private readonly browser: HouseLink,
    private readonly daemon: HouseLink,
    private readonly hadDaemon: () => boolean = () => false,
  ) {
    if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("hearth-house-moves");
      this.channel.onmessage = ({ data }) => this.note(data.id, data.move);
    }
    this.stop = [
      ...[...new Set([device, browser, daemon])].map((link) => link.onEvent((event) => {
        if (event.type === "house.move") this.note(event.id, event.move);
        else if (!("id" in event) || this.watching.get(event.id) === link) {
          if ("turn" in event) this.turnHomes.set(event.turn, link);
          if (event.type === "turn.handed") this.turnHomes.set(event.to, link);
          this.emit(event);
        }
      })),
      ...[...new Set([device, daemon])].map((link) => link.onStatus((up) => {
        if (up) void this.moveNow().catch(() => undefined);
        else this.reachedDaemon = false;
        for (const listener of this.statuses) listener(up);
      })),
    ];
  }

  private emit(event: HouseEvent): void {
    for (const listener of this.listeners) listener(event);
  }

  /** Also tell tabs using separate workers. The authoritative move stays in IndexedDB. */
  publishRoute(id: string, move: HouseMove): void {
    this.note(id, move);
    this.channel?.postMessage({ id, move });
  }

  private note(id: string, move?: HouseMove): void {
    const before = this.moves.get(id);
    if (before?.state === "moved" && (!move || move.state !== "moved" || (before.published && !move.published))) return;
    if (move) this.moves.set(id, move);
    else this.moves.delete(id);
    if (this.watching.get(id) !== this.browser) return;
    this.emit({ type: "house.move", id, ...(move ? { move } : {}) });
    if (move?.state === "moved" && move.published) {
      this.emit({ type: "resync", id, destination: destinationOf(move) });
    }
  }

  async moveTarget(): Promise<HouseLink> {
    const host = await this.device.host().catch(() => undefined);
    if (host?.host === "daemon") return this.device;
    if (this.daemon !== this.device && (await this.daemon.host().catch(() => null))?.host === "daemon") return this.daemon;
    throw new Error(DAEMON_DOWN);
  }

  private async currentHome(): Promise<HouseLink> {
    const target = await this.moveTarget().catch(() => null);
    if (!target) return this.browser;
    if (!this.reachedDaemon) void this.moveNow().catch(() => undefined);
    return target;
  }

  async host() {
    return (await this.currentHome()).host();
  }

  moveNow(first = this.current): Promise<MoveReport | null> {
    this.moving ??= (async () => {
      const target = await this.moveTarget();
      this.reachedDaemon = true;
      const { moveSavedBrowserHouses, moveNotice } = await import("./house-import");
      const endpoint = await resolveDaemonEndpoint();
      const report = await moveSavedBrowserHouses(target, this.browser, (id, state) => this.publishRoute(id, state), endpoint && houseUrl(endpoint), first);
      this.retryFailed = Boolean(report?.failed.length);
      const notice = moveNotice(report);
      if (notice) this.emit({ type: "house.moveNotice", message: notice });
      return report;
    })().finally(() => {
      this.moving = undefined;
      this.scheduleRetry();
    });
    return this.moving;
  }

  private scheduleRetry(): void {
    if (this.closed || this.retry !== undefined) return;
    const waiting = [...this.watching].some(([id, link]) => {
      const move = this.moves.get(id);
      return link === this.browser && (move?.state !== "moved" || !move.published);
    });
    if (!this.retryFailed && !waiting) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.moveNow().catch(() => undefined);
    }, MOVE_RETRY_MS);
  }

  /** The first prompt waits for its house to move. Standalone Practice uses the browser’s own house. */
  async prepareTurn(id: string, waiting?: (message: string) => void, offlinePractice?: boolean): Promise<{ id: string; moved?: true }> {
    if (offlinePractice) {
      const local = this.homes.get(id) !== "daemon" && await this.browser.request("open", { id });
      if (!local || local.move) throw new Error("Open a house kept in this browser to use Practice here.");
      this.homes.set(id, "browser");
      return { id };
    }
    const target = await this.moveTarget();
    if (this.homes.get(id) === "daemon") return { id };
    let local = await this.browser.request("open", { id });
    if (!local && !this.moving) return { id };
    if (!local || local.move?.state !== "moved" || !local.move.published) {
      waiting?.("I’ll start once this house has moved to Hearth on this computer.");
      do {
        await this.moveNow(id);
        local = await this.browser.request("open", { id });
        if (local?.move?.state !== "moving" || this.closed) break;
        await new Promise((resolve) => setTimeout(resolve, 250));
      } while (!this.closed);
    }
    const moved = this.moves.get(id) ?? local?.move;
    if (moved?.state === "moved" && moved.published && await this.hasMove(target, moved)) return { id: destinationOf(moved), moved: true };
    if (!local && await target.request("open", { id })) return { id };
    throw new Error(local?.move?.state === "moved" ? HOUSE_MOVED : "This house couldn’t move to Hearth on this computer yet. Ask again in a moment.");
  }

  private async hasMove(target: HouseLink, move: Moved): Promise<boolean> {
    try {
      return (await target.request("movePublish", move.receipt)).id === destinationOf(move);
    } catch {
      return false;
    }
  }

  private async listing(): Promise<HouseSummary[]> {
    await this.moveNow().catch(() => undefined);
    const local = await this.browser.request("list", {});
    let target: HouseLink | undefined;
    let remote: HouseSummary[] = [];
    try {
      target = await this.moveTarget();
      remote = await target.request("list", {});
    } catch (error) {
      if (local.length === 0 && (this.reachedDaemon || this.hadDaemon())) throw error;
    }
    const remoteIds = new Set(remote.map((row) => row.id));
    const localOnly: HouseSummary[] = [];
    for (const row of local) {
      const move = row.move;
      if (move?.state === "moved") {
        if (target && move.published && remoteIds.has(destinationOf(move)) && await this.hasMove(target, move)) continue;
        if (remoteIds.has(row.id) || this.homes.get(row.id) === "daemon") {
          localOnly.push({ ...row, id: ARCHIVE_PREFIX + row.id, name: `${row.name} (saved in this browser)` });
          continue;
        }
      }
      localOnly.push(row);
    }
    const localIds = new Set(localOnly.map((row) => row.id));
    return [...remote.filter((row) => !localIds.has(row.id)), ...localOnly].sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  async openForSync(id: string, destination?: string): Promise<HouseFile | null> {
    if (!destination) return this.open(id);
    const target = await this.moveTarget();
    const move = this.moves.get(id);
    if (move?.state !== "moved" || !move.published || destinationOf(move) !== destination || !await this.hasMove(target, move)) {
      throw new Error(HOUSE_MOVED);
    }
    return target.request("open", { id: destination });
  }

  finishRoute(id: string, destination: string): void {
    if (id !== destination) this.homes.delete(id);
    this.homes.set(destination, "daemon");
    if (this.current === id) this.current = destination;
  }

  private async open(id: string): Promise<HouseFile | null> {
    if (this.homes.get(id) === "daemon") return (await this.moveTarget()).request("open", { id });
    const local = await this.browser.request("open", { id });
    if (this.homes.get(id) === "browser" || (local && local.move?.state !== "moved")) {
      this.homes.set(id, "browser");
      return local;
    }
    const target = await this.moveTarget().catch(() => null);
    if (target) {
      const file = await target.request("open", { id });
      if (file) {
        this.homes.set(id, "daemon");
        return file;
      }
    }
    if (local) this.homes.set(id, "browser");
    return local;
  }

  async request<K extends HouseOp>(op: K, args: HouseRequests[K]["req"]): Promise<HouseRequests[K]["res"]> {
    if (op === "list") return (await this.listing()) as HouseRequests[K]["res"];
    if (op.startsWith("practice.")) return this.browser.request(op, args);
    if (op === "turnOpen") {
      const request = args as HouseRequests["turnOpen"]["req"];
      const { id } = await this.prepareTurn(request.id, undefined, request.offlinePractice);
      const link = request.offlinePractice ? this.browser : await this.moveTarget();
      const reply = await link.request("turnOpen", { ...request, id });
      if (reply.ok) this.turnHomes.set(request.turn, link);
      return reply as HouseRequests[K]["res"];
    }
    if (op === "turnList") {
      const house = (args as HouseRequests["turnList"]["req"]).id ?? this.current;
      const link = house && this.homes.get(house) === "browser" ? this.browser : await this.moveTarget();
      const rows = await link.request("turnList", args as HouseRequests["turnList"]["req"]);
      for (const row of rows) this.turnHomes.set(row.turn, link);
      return rows as HouseRequests[K]["res"];
    }
    if (op === "turnMerge" || op === "turnDiscard" || op === "turnRevert") {
      const { turn } = args as HouseRequests["turnMerge"]["req"];
      const link = this.turnHomes.get(turn) ?? (this.current && this.homes.get(this.current) === "browser" ? this.browser : await this.moveTarget());
      return link.request(op, args);
    }
    if (op === "movePrepare" || op === "movePublish") return (await this.moveTarget()).request(op, args);
    const id = "id" in args && typeof args.id === "string" ? args.id : undefined;
    if (!id) return (await this.currentHome()).request(op, args);

    const archive = id.startsWith(ARCHIVE_PREFIX);
    const original = archive ? id.slice(ARCHIVE_PREFIX.length) : id;
    const archiveCopy = op === "duplicate" && (args as HouseRequests["duplicate"]["req"]).fromBrowserArchive;
    if (archive || archiveCopy) {
      const file = await this.browser.request("open", { id: original });
      if (file?.move?.state !== "moved") throw new Error("This saved browser version could not be opened.");
      if (op === "open") {
        const { rekeyHistory } = await import("@hearth/model/files");
        const text = rekeyHistory(file.text, id);
        return (text ? { ...file, text } : null) as HouseRequests[K]["res"];
      }
      if (!archiveCopy) throw new Error(HOUSE_MOVED);
      const reply = await this.browser.request(op, { ...args, id: original });
      if (reply) this.homes.set((reply as HouseSummary).id, "browser");
      return reply;
    }
    if (op === "open") return (await this.open(id)) as HouseRequests[K]["res"];
    if (op !== "create" && !this.homes.has(id)) await this.open(id);
    const home = this.homes.get(id);
    const link = home === "browser" ? this.browser : home === "daemon" ? await this.moveTarget() : await this.currentHome();
    if (op === "create" || op === "adopt") this.homes.set(id, link === this.browser ? "browser" : "daemon");
    const reply = await link.request(op, args);
    if (op === "append") {
      const append = reply as HouseRequests["append"]["res"];
      if (!append.ok && "move" in append) this.note(id, append.move);
    }
    if (op === "remove") this.homes.delete(id);
    return reply;
  }

  onEvent(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onStatus(listener: (up: boolean) => void): () => void {
    this.statuses.add(listener);
    return () => this.statuses.delete(listener);
  }

  onOutdated(listener: (message: string) => void): () => void {
    return this.device.onOutdated?.(listener) ?? (() => {});
  }

  answerAsks(handler: AskHandler | null): void {
    this.browser.answerAsks(handler);
    this.device.answerAsks(handler);
    if (this.daemon !== this.device) this.daemon.answerAsks(handler);
  }

  offerScreen(on: string | null | false): void {
    this.screen = on;
    if (this.current && this.watching.get(this.current) === this.browser) {
      this.browser.offerScreen(on && this.homes.get(on) !== "browser" ? false : on);
    }
    this.device.offerScreen(on);
    if (on !== false) void this.moveTarget().then((target) => {
      if (target !== this.device) target.offerScreen(on);
    }).catch(() => undefined);
  }

  async watch(id: string): Promise<void> {
    this.current = id;
    if (id.startsWith(ARCHIVE_PREFIX)) return;
    if (!this.homes.has(id)) await this.open(id);
    const home = this.homes.get(id);
    const link = home === "browser" ? this.browser : await this.moveTarget();
    this.watching.set(id, link);
    this.scheduleRetry();
    await link.watch(id);
    if (link === this.browser && this.screen === id) this.browser.offerScreen(id);
  }

  async unwatch(id: string): Promise<void> {
    const link = this.watching.get(id);
    this.watching.delete(id);
    if (link) await link.unwatch(id);
  }

  close(): void {
    this.closed = true;
    if (this.retry !== undefined) clearTimeout(this.retry);
    for (const stop of this.stop) stop();
    this.channel?.close();
    for (const link of new Set([this.device, this.browser, this.daemon])) link.close();
  }
}
