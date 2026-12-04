/**
 * The house service: it owns the documents. A house is a history (the model's `History`: a genesis and a chain of entries, each digested and chained to the one before); the service holds the
 * open ones, accepts the entries a window made, tells the other windows, and keeps the text through a storage port. It does not know what a wall is: it checks the chain and that the patches
 * apply, and lets the window that made an entry be the one that understood it.
 *
 * One module for every host (the desktop app's main process, the daemon, a worker in the browser): a host gives it a storage port and a way to talk to windows (`connect`).
 */
import { HouseMoveBlocked, type HouseMove, type IncomingHouse, type MoveInbox, type MoveReceipt } from "./house-handoff";
import { docAt, entryDigest, replay, type Entry, type History } from "@hearth/model";
import { liveOf, loadLive, renameLive, revisionOf, saveLive, type Live } from "@hearth/model/live";
import { rekeyHistory } from "@hearth/model/files";
import type { HouseModel } from "@/core/model/types";
import { elementCountOf, houseText, readHouseText, tipOf, type HouseHeader } from "./house-text";
import {
  SERVICE_PROTOCOL,
  type AppendReply,
  type HelloReply,
  type HostCapabilities,
  type HostKind,
  type HouseEvent,
  type HouseFile,
  type HouseOp,
  type HouseRequests,
  type HouseSummary,
  type ReplyMessage,
  type RequestMessage,
  type ServiceMessage,
} from "./protocol";
import { WriteConflict, type HouseStorage } from "./storage";
import type { TurnPort, TurnPortFactory, TurnStore } from "./turn-port";
import { ScreenDesk, type ScreenPeer } from "./screen-desk";
import type { HouseToolRunner } from "@hearth/ai-loop";

/** How many houses nobody has open (nothing to write, no window watching) the service keeps in memory. */
const IDLE_HOUSES = 6;

/** A write that failed, in words for the person. */
function plainWriteError(error: unknown): string {
  const named = error as { name?: string; message?: string; code?: string } | null;
  if (named?.name === "QuotaExceededError" || named?.code === "ENOSPC") return "There is no room left to keep the house (the disk or this browser's storage is full). Make room, or back up your houses and delete old ones.";
  const reason = typeof named?.message === "string" && named.message ? named.message : "";
  return `The house could not be kept${reason ? `: ${reason}` : "."} What you change now stays in this window until it can be.`;
}

export interface ServiceOptions {
  storage: HouseStorage;
  moveInbox?: MoveInbox;
  browserMoves?: boolean;
  confirmMove?: (daemon: string | undefined, receipt: MoveReceipt) => Promise<boolean>;
  host: HostKind;
  capabilities?: Partial<HostCapabilities>;
  /** Runs the AI's turns on the houses the service holds (`new TurnRunner(host)` from `./turns`). Left out where the host does not run turns: it is not loaded, and the requests for a turn are refused. */
  turns?: TurnPortFactory;
  /** Where the steps of a turn that is running are kept, so that its branch can be built again after the app was closed. Left out: a turn ends with the process. */
  turnStore?: TurnStore;
  /** How long a window is given to answer a request for the screen (a picture, the view). */
  askMs?: number;
  /** How long after an entry arrives the history is written (entries that arrive within it are written together). 0 writes as soon as the last write is done. */
  saveDelayMs?: number;
  now?: () => string;
  /** A write that failed: the house stays in memory, ahead of its file, and is written again (after `retryMs`, and with the next change). The windows are told; this is for the log. */
  onError?: (id: string, error: unknown) => void;
  /** How long after a failed write it is tried again. */
  retryMs?: number;
}

interface Held {
  header: HouseHeader;
  history: History;
  /** The tip the file on disk is known to be at. */
  saved: string;
  timer: ReturnType<typeof setTimeout> | null;
  writing: Promise<void> | null;
  dirty: boolean;
  /** What the last write said where it failed (the windows were told); null once a write has gone through. */
  failed: string | null;
  /** The house as the studio's model sees it (`Live`), made when something that runs on this side of a house asks for it (a turn), and again when the history has gone on. */
  live?: Live;
}

const fresh = (header: HouseHeader, history: History): Held => ({ header, history, saved: tipOf(history), timer: null, writing: null, dirty: false, failed: null });

export interface Connection {
  /** Answer one request. Rejects with a message that is fit to show. */
  request<K extends HouseOp>(op: K, args: HouseRequests[K]["req"]): Promise<HouseRequests[K]["res"]>;
  /** The window went away: it hears nothing more. */
  close(): void;
}

export class HouseService {
  private readonly storage: HouseStorage;
  private readonly moveInbox: MoveInbox | undefined;
  private readonly browserMoves: boolean;
  private readonly confirmMove: ServiceOptions["confirmMove"];
  private readonly host: HostKind;
  private readonly capabilities: HostCapabilities;
  private readonly saveDelayMs: number;
  private readonly now: () => string;
  private readonly onError: (id: string, error: unknown) => void;
  private readonly retryMs: number;
  private readonly houses = new Map<string, Held>();
  private readonly loading = new Map<string, Promise<Held | null>>();
  private readonly watchers = new Map<string, Set<(event: HouseEvent) => void>>();
  private readonly everyone = new Set<(event: HouseEvent) => void>();
  /** The windows that can answer for what needs a screen, and the requests waiting for them. */
  private readonly screens: ScreenDesk;
  /** The connections that are open, and the one that began each turn: the turn is *attended* while that connection is. */
  private readonly live = new Set<object>();
  /** The id each connection says its window keeps for its life (the same after a reload). */
  private readonly windowOf = new Map<object, string>();
  private readonly turnWrites = new Map<string, Promise<unknown>>();
  private readonly openers = new Map<string, { conn: object; window: string | null }>();
  /** The AI's turns, run here, on the houses the service holds; null where the host does not run turns. */
  readonly turns: TurnPort | null;

  constructor(options: ServiceOptions) {
    this.storage = options.storage;
    this.moveInbox = options.moveInbox;
    this.browserMoves = options.browserMoves ?? false;
    this.confirmMove = options.confirmMove;
    this.host = options.host;
    this.capabilities = { turns: Boolean(options.turns), snapshots: false, copies: options.host !== "browser", ...options.capabilities };
    this.saveDelayMs = options.saveDelayMs ?? 250;
    this.now = options.now ?? (() => new Date().toISOString());
    this.onError = options.onError ?? ((id, error) => console.error(`[house service] could not keep ${id}`, error));
    this.retryMs = options.retryMs ?? 5000;
    this.screens = new ScreenDesk(options.askMs);
    this.turns = options.turns?.({
      load: async (id) => {
        const held = await this.held(id);
        return held ? this.liveOf(held) : null;
      },
      main: (id) => {
        const held = this.houses.get(id);
        return held ? this.liveOf(held) : null;
      },
      land: (id, next) => this.land(id, next),
      tell: (id, event) => {
        if (event.type === "turn.handed") {
          const opener = this.openers.get(event.from);
          if (opener) {
            this.openers.delete(event.from);
            this.openers.set(event.to, opener);
          }
        }
        this.tellWatchers(id, event);
      },
      attended: (turn) => this.attended(turn),
      ask: ({ house, turn, tool, args }, signal) =>
        // (sending the house out downloads a file: only on the screen the request was made on)
        this.screens.ask({ house, turn, tool, args, opener: this.openerPeer(turn), openerOnly: tool === "house_send_out", ...(signal ? { signal } : {}) }),
      store: options.turnStore ?? null,
    }) ?? null;
  }

  /**
   * What the AI's host is lent to run the house's tools here: a call of a turn the service holds is run on the turn's branch, and a turn that ends is made ready for a window to merge (finished: the service never merges by itself) or thrown away (stopped, failed).
   * An action that needs a screen is asked of a window that can answer (`screen-desk.ts`), and says so in words where there is none. A turn the service does not hold is refused.
   */
  get houseTools(): HouseToolRunner {
    const turns = this.turns;
    return {
      admits: (turnId, houseId) => Boolean(houseId && turns?.list(houseId).some((turn) =>
        turn.turn === turnId && turn.alive && (turn.phase === "running" || turn.phase === "following-up"))),
      run: (event, signal) => (turns?.has(event.turnId) ? turns.run(event.turnId, event.tool, event.args, event.houseId, signal, event.callId) : null),
      bind: (command, control) => turns?.bind?.(command, control),
      started: (turnId, houseId) => turns?.started(turnId, houseId) ?? null,
      ended: (turnId, status) => turns?.ended(turnId, status === "completed"),
    };
  }

  private async writeTurn<T>(house: string | undefined, write: () => T | Promise<T>): Promise<T> {
    if (!house) return write();
    const next = (this.turnWrites.get(house) ?? Promise.resolve()).then(write, write);
    this.turnWrites.set(house, next);
    try {
      return await next;
    } finally {
      if (this.turnWrites.get(house) === next) this.turnWrites.delete(house);
    }
  }

  private runner(): TurnPort {
    if (!this.turns) throw new Error("This host does not run the AI's turns.");
    return this.turns;
  }

  /** The house as the studio's model sees it, for what runs on this side of a house. The same object until the history goes on. */
  private liveOf(held: Held): Live {
    if (held.live?.history !== held.history) held.live = liveOf(held.history, { id: held.header.id, createdAt: held.header.createdAt });
    return held.live;
  }

  /**
   * A main line that goes on from the one held (a turn's merge, or the taking back of one) becomes the house: the entries it adds are kept and told to every window, as another window's are. Where it
   * does not go on from what is held, nothing is done.
   */
  private async land(id: string, next: Live): Promise<{ tip: string; seq: number }> {
    const held = this.houses.get(id);
    if (!held) throw new Error("There is no such house.");
    const h = held.history;
    const before = h.entries.length;
    const added = next.history.entries.slice(before);
    const same = next.history.base === h.base && next.history.entries.length >= before && next.history.entries.slice(0, before).every((e, i) => e.digest === h.entries[i]?.digest);
    if (!same) throw new WriteConflict();
    if (this.browserMoves) {
      if (added.length === 0) return { tip: tipOf(h), seq: before };
      // Browser turns are subject to the same stored tip and move lock as
      // personal edits. Tell windows about the changes only once they are saved.
      const kept = await this.append({ id, base: tipOf(h), entries: added }, () => {});
      if (kept.ok) return { tip: kept.tip, seq: kept.seq };
      if ("move" in kept) throw new HouseMoveBlocked(kept.move);
      if (kept.reason === "behind" || kept.reason === "unrelated") throw new WriteConflict();
      throw new Error("The design change could not be saved.");
    }
    if (added.length > 0) {
      held.history = { ...h, entries: [...h.entries, ...added], head: next.history.head, snapshots: [] };
      held.dirty = true;
    }
    const tip = tipOf(held.history);
    const seq = held.history.entries.length;
    if (added.length > 0) this.tellWatchers(id, { type: "entries", id, entries: added, tip, seq });
    if (held.history.head.name !== h.head.name) this.tell({ type: "library" });
    // The caller can now remove the durable turn branch only after this prefix is saved.
    await this.settle(id, held);
    if (!hasTip(held.history, tip)) throw new WriteConflict();
    if (placeOfTip(held.history, held.saved) < seq) {
      throw new Error(held.failed ?? "The design change could not be saved.");
    }
    return { tip, seq };
  }

  /** The connection the window that began this turn has now (it may have reloaded since: the window is known by its id, not by a connection), or null. */
  private openerConnection(turn: string): object | null {
    const opener = this.openers.get(turn);
    if (!opener) return null;
    if (this.live.has(opener.conn)) return opener.conn;
    if (opener.window === null) return null;
    for (const [conn, window] of this.windowOf) if (window === opener.window && this.live.has(conn)) return conn;
    return null;
  }

  private attended(turn: string): boolean {
    return this.openerConnection(turn) !== null;
  }

  private openerPeer(turn: string): ScreenPeer | null {
    const conn = this.openerConnection(turn) as ScreenPeer | null;
    return conn && this.screens.has(conn) ? conn : null;
  }

  /** A window (or the host on its behalf) joins: `send` is how it hears events. */
  connect(send: (event: HouseEvent) => void, peer?: ScreenPeer): Connection {
    const mine = new Set<string>();
    // (the connection is its screen peer where it has one: the window that began a turn is asked first for the turn's actions that need a screen)
    const me: object = peer ?? {};
    this.live.add(me);
    const hear = (event: HouseEvent) => send(event);
    this.everyone.add(hear);
    return {
      request: (op, args) => this.handle(op, args, { send: hear, mine, me }),
      close: () => {
        this.everyone.delete(hear);
        this.live.delete(me);
        this.windowOf.delete(me);
        for (const id of mine) this.watchers.get(id)?.delete(hear);
        mine.clear();
        // a finished turn whose window went away is nobody's now: the windows that hold its house are told, and one of them merges it. A window that has an id is remembered as the one that began its turns, so that it
        // is known again when it comes back from a reload; one without is forgotten.
        for (const [turn, opener] of [...this.openers]) {
          if (opener.conn !== me) continue;
          if (opener.window === null) this.openers.delete(turn);
          if (this.attended(turn)) continue;
          const info = this.turns?.list().find((t) => t.turn === turn);
          if (info?.ready) this.tellWatchers(info.id, { type: "turn.ready", id: info.id, turn, attended: false });
        }
        if (peer) this.screens.remove(peer);
        this.trim();
      },
    };
  }

  /** The same, for a transport that speaks `ServiceMessage`s: requests in, replies and events out, and the service's own requests to the window (for the screen) and the window's answers. */
  attach(send: (message: ServiceMessage) => void): { receive(message: ServiceMessage): void; close(): void } {
    const peer = this.screens.add(send);
    const connection = this.connect((event) => send({ kind: "event", event }), peer);
    return {
      receive: (message) => {
        if (message.kind === "answer") {
          this.screens.answer(peer, message);
          return;
        }
        if (message.kind !== "request") return;
        const request = message as RequestMessage;
        connection.request(request.op, request.args as never).then(
          (value): ReplyMessage => ({ kind: "reply", id: request.id, ok: true, value }),
          (error: unknown): ReplyMessage => ({ kind: "reply", id: request.id, ok: false, message: error instanceof Error ? error.message : String(error) }),
        ).then(send);
      },
      close: () => connection.close(),
    };
  }

  private async handle<K extends HouseOp>(op: K, args: HouseRequests[K]["req"], who: { send: (e: HouseEvent) => void; mine: Set<string>; me: object }): Promise<HouseRequests[K]["res"]> {
    const a = args as never as Record<string, never>;
    switch (op) {
      case "hello": return this.hello() as never;
      case "list":
        // a house changed a moment ago is listed as it is now, not as the last write left it
        await this.settleAll();
        return (await this.storage.list()) as never;
      case "open": return (await this.open(a.id as string)) as never;
      case "legacy": return (await this.legacy(a.id as string)) as never;
      case "adopt": return (await this.adopt(args as HouseRequests["adopt"]["req"])) as never;
      case "watch": {
        const id = a.id as string;
        let set = this.watchers.get(id);
        if (!set) this.watchers.set(id, (set = new Set()));
        set.add(who.send);
        who.mine.add(id);
        return true as never;
      }
      case "unwatch": {
        const id = a.id as string;
        this.watchers.get(id)?.delete(who.send);
        who.mine.delete(id);
        this.trim();
        return true as never;
      }
      case "create": return (await this.create(args as HouseRequests["create"]["req"])) as never;
      case "append": return (await this.append(args as HouseRequests["append"]["req"], who.send)) as never;
      case "copy": await this.copy(args as HouseRequests["copy"]["req"]); return true as never;
      case "duplicate": return (await this.duplicate(args as HouseRequests["duplicate"]["req"])) as never;
      case "remove": await this.remove(a.id as string); return true as never;
      case "flush": await this.flush(); return true as never;
      case "moveFreeze": {
        const { id, key } = args as HouseRequests["moveFreeze"]["req"];
        return (await this.freezeForMove(id, key)) as never;
      }
      case "moveThaw": {
        const { id, key } = args as HouseRequests["moveThaw"]["req"];
        await this.storeMove(id, (move) => move?.state === "moving" && move.key === key ? undefined : move);
        return true as never;
      }
      case "moveRetire":
      case "movePublished": {
        const { id, receipt, daemon } = args as HouseRequests["moveRetire"]["req"];
        if (op === "moveRetire" && !(await this.confirmMove?.(daemon, receipt))) {
          throw new Error("Hearth on this computer could not confirm the saved version.");
        }
        const destination = op === "movePublished" ? (args as HouseRequests["movePublished"]["req"]).destination : undefined;
        await this.retireMovedHouse(id, receipt, destination);
        return true as never;
      }
      case "moveConfirm": {
        const receipt = args as MoveReceipt;
        const staged = await this.inbox().read(receipt.key);
        return Boolean(staged && sameReceipt(staged.receipt, receipt)) as never;
      }
      case "movePrepare": return (await this.prepareMove(args as IncomingHouse)) as never;
      case "movePublish": return { id: await this.publishMove(args as MoveReceipt) } as never;
      case "turnOpen": {
        const input = args as HouseRequests["turnOpen"]["req"];
        await this.requireEditable(input.id);
        const runner = this.runner();
        const reply = await runner.begin(input.turn, input.id, input.label, input.wholeHouse);
        if (reply.ok && this.host === "browser") {
          try {
            await this.requireEditable(input.id);
          } catch (error) {
            runner.discard(input.turn);
            throw error;
          }
        }
        if (input.window) this.windowOf.set(who.me, input.window);
        if (reply.ok) this.openers.set(input.turn, { conn: who.me, window: input.window ?? null });
        return reply as never;
      }
      case "turnList": {
        const turns = this.runner();
        await turns.restore();
        return turns.list((args as HouseRequests["turnList"]["req"]).id) as never;
      }
      case "screenOffer": {
        const peer = who.me as ScreenPeer;
        if (!this.screens.has(peer)) throw new Error("This connection cannot be asked for a screen.");
        const input = args as HouseRequests["screenOffer"]["req"];
        if (input.window) this.windowOf.set(who.me, input.window);
        this.screens.offer(peer, input.offer, input.on, input.window);
        return true as never;
      }
      case "turnMerge": {
        const turns = this.runner();
        await turns.restore();
        const { turn } = args as HouseRequests["turnMerge"]["req"];
        return (await this.writeTurn(turns.houseOf(turn), () => turns.merge(turn))) as never;
      }
      case "turnDiscard": {
        // (a branch the last run kept is built again before anything is thrown away: a window cannot discard what the service has not loaded)
        const turns = this.runner();
        await turns.restore();
        const { turn } = args as HouseRequests["turnDiscard"]["req"];
        return (await this.writeTurn(turns.houseOf(turn), () => turns.discard(turn))) as never;
      }
      case "turnRevert": {
        const input = args as HouseRequests["turnRevert"]["req"];
        const turns = this.runner();
        await turns.restore();
        const house = input.id ?? turns.houseOf(input.turn);
        return (await this.writeTurn(house, async () => {
          if (house) await this.requireEditable(house);
          return turns.revert(input.turn, input.back, house);
        })) as never;
      }
      default: throw new Error(`The house service does not know "${String(op)}".`);
    }
  }

  private hello(): HelloReply {
    return { protocol: SERVICE_PROTOCOL, host: this.host, capabilities: this.capabilities };
  }

  // ---- The houses held in memory -------------------------------------------------------------------------------------------

  private async held(id: string): Promise<Held | null> {
    const have = this.houses.get(id);
    if (have) return have;
    let pending = this.loading.get(id);
    if (!pending) {
      pending = (async () => {
        const text = await this.storage.readHistory(id);
        if (text === null) return null;
        const read = readHouseText(text);
        if (!read.ok) throw new Error(read.reason);
        const held = fresh(read.header, read.history);
        this.houses.set(id, held);
        return held;
      })().finally(() => this.loading.delete(id));
      this.loading.set(id, pending);
    }
    const held = await pending;
    this.trim(id);
    return held;
  }

  /** Houses nobody has open (no window watching, nothing waiting to be written) are let go beyond the last few, oldest first: a long session does not hold every house it ever opened. */
  private trim(keep?: string): void {
    const idle = [...this.houses.entries()].filter(([id, h]) => id !== keep && !this.turns?.holds(id) && !h.dirty && !h.timer && !h.writing && !h.failed && !(this.watchers.get(id)?.size));
    for (const [id] of idle.slice(0, Math.max(0, idle.length - IDLE_HOUSES))) this.houses.delete(id);
  }

  /** A house as it is kept, or null where there is none. */
  async open(id: string): Promise<HouseFile | null> {
    const held = await this.held(id);
    if (!held) return null;
    const move = this.host === "browser" ? await this.storage.readMove?.(id) : undefined;
    return { text: houseText(held.header, held.history), tip: tipOf(held.history), seq: held.history.entries.length, ...(move ? { move } : {}) };
  }

  /**
   * The old-format copy of a house kept before houses had histories (a library folder holding only `house.json`), for the window to import: the service does not know what a wall is. Null where the
   * house has a history (open it), or there is no copy.
   */
  async legacy(id: string): Promise<HouseModel | null> {
    if ((await this.held(id)) || (await this.storage.readHistory(id)) !== null) return null;
    return this.storage.readCopy(id);
  }

  /** A house with no history is given the one the window made of its copy. The copy stays as it was, and so does everything else of the house. */
  async adopt(input: HouseRequests["adopt"]["req"]): Promise<HouseFile> {
    if ((await this.held(input.id)) || (await this.storage.readHistory(input.id)) !== null) throw new Error("That house already has a history.");
    const read = readHouseText(input.text);
    if (!read.ok) throw new Error(read.reason);
    if (read.header.id !== input.id) throw new Error("That house's file belongs to another house.");
    // (kept as the service writes every history: its header says where it is, which is what a store checks before it writes over it)
    const text = houseText(read.header, read.history);
    await this.storage.writeHistory(input.id, text, { name: read.history.head.name, updatedAt: this.now(), elementCount: elementCountOf(read.history) }, null);
    this.houses.set(input.id, fresh(read.header, read.history));
    this.tell({ type: "library" });
    return { text, tip: tipOf(read.history), seq: read.history.entries.length };
  }

  async create(input: HouseRequests["create"]["req"]): Promise<HouseSummary> {
    const read = readHouseText(input.text);
    if (!read.ok) throw new Error(read.reason);
    if (read.header.id !== input.id) throw new Error("That house's file belongs to another house.");
    if (await this.storage.readHistory(input.id)) throw new Error("There is already a house with that id.");
    // (the store refuses an id it already has, a house without a history included: a house is never made over another)
    const summary = await this.storage.create(input.id, input.name, houseText(read.header, read.history), input.copy, input.origin);
    this.houses.set(input.id, fresh(read.header, read.history));
    this.trim(input.id);
    this.tell({ type: "library" });
    return summary;
  }

  /**
   * Entries a window made on top of `base`. They are accepted when `base` is where the house is (they extend it), or when the house already holds exactly these entries (the window sent them
   * again). A window that is behind is told what it lacks and sends its own again after it.
   */
  async append(input: HouseRequests["append"]["req"], from: (event: HouseEvent) => void): Promise<AppendReply> {
    const move = this.host === "browser" ? await this.storage.readMove?.(input.id) : undefined;
    if (move) return blockedAppend(move);
    const held = await this.held(input.id);
    if (!held) return { ok: false, reason: "unknown-house" };
    const h = held.history;
    const tip = tipOf(h);
    const seq = h.entries.length;
    const entries = input.entries;
    if (entries.length === 0) return { ok: true, tip, seq };
    // where `base` is on the chain: the number of entries before the first of these
    const at = input.base === h.base ? 0 : h.entries.findIndex((e) => e.digest === input.base) + 1;
    if (at === 0 && input.base !== h.base) return { ok: false, reason: "unrelated", tip };
    // sent again: what is already there, entry for entry
    if (entries.every((e, i) => h.entries[at + i]?.digest === e.digest)) return { ok: true, tip, seq };
    if (at !== seq) return { ok: false, reason: "behind", tip, seq, entries: h.entries.slice(at) };
    const bad = chainFault(input.base, at, entries);
    if (bad) return { ok: false, reason: "invalid", message: bad };
    const applied = replay(h.head, entries);
    if (!applied.ok) return { ok: false, reason: "invalid", message: `Entry ${applied.seq} does not apply to the house.` };
    const nextHistory: History = { ...h, entries: [...h.entries, ...entries], head: applied.doc, snapshots: [] };
    if (this.browserMoves) {
      // A worker must keep the edit before acknowledging it. The same storage transaction checks the tip and the move lock.
      try {
        await this.storage.writeHistory(input.id, houseText(held.header, nextHistory), historyMeta(nextHistory, this.now()), tip);
      } catch (error) {
        if (error instanceof HouseMoveBlocked) return blockedAppend(error.move);
        if (!(error instanceof WriteConflict)) throw error;
        await this.takeStored(input.id, held);
        return this.append(input, from);
      }
      held.saved = tipOf(nextHistory);
    }
    held.history = nextHistory;
    if (!this.browserMoves) this.touched(input.id, held);
    const next = tipOf(held.history);
    const event: HouseEvent = { type: "entries", id: input.id, entries, tip: next, seq: held.history.entries.length };
    for (const hear of this.watchers.get(input.id) ?? []) if (hear !== from) hear(event);
    if (held.history.head.name !== h.head.name) this.tell({ type: "library" });
    return { ok: true, tip: next, seq: held.history.entries.length };
  }

  async copy(input: HouseRequests["copy"]["req"]): Promise<void> {
    await this.requireEditable(input.id);
    const held = await this.held(input.id);
    if (!held) throw new Error("There is no such house.");
    // a copy is of the house as it stands: of an older place it would say the history holds a revision that it does not derive from
    if (input.rev !== tipOf(held.history)) throw new Error("The house has gone on since that copy was made; the copy is made again.");
    await this.storage.writeCopy(input.id, input.model);
    // the history file says where its copy stands; it is written again with it
    held.header = { ...held.header, copyRev: input.rev };
    this.touched(input.id, held);
  }

  async duplicate(input: HouseRequests["duplicate"]["req"]): Promise<HouseSummary | null> {
    const held = await this.held(input.id);
    if (!held) return null;
    await this.settle(input.id, held);
    const loaded = loadLive(houseText(held.header, held.history));
    if (!loaded.ok) throw new Error(loaded.reason);
    const renamed = renameLive(loaded.live, input.name, this.now());
    const file = saveLive(renamed, { copyRev: revisionOf(renamed) });
    const text = rekeyHistory(file, input.newId);
    if (!text) throw new Error("The house could not be copied.");
    const summary = await this.storage.duplicate(input.id, input.newId, input.name, text, { ...renamed.model, id: input.newId, name: input.name });
    if (summary) {
      const read = readHouseText(text);
      if (read.ok) this.houses.set(input.newId, fresh(read.header, read.history));
      this.tell({ type: "library" });
    }
    return summary;
  }

  async remove(id: string): Promise<void> {
    await this.requireEditable(id);
    const held = this.houses.get(id);
    if (held?.timer) clearTimeout(held.timer);
    await held?.writing?.catch(() => undefined);
    this.houses.delete(id);
    this.turns?.houseGone(id);
    await this.storage.remove(id);
    this.tellWatchers(id, { type: "removed", id });
    this.tell({ type: "library" });
  }

  /** The house's file was changed under the service (a snapshot was restored, a file brought in): forget what is held, and tell every window to read it again. */
  async reloaded(id: string): Promise<void> {
    const held = this.houses.get(id);
    if (held?.timer) clearTimeout(held.timer);
    this.houses.delete(id);
    this.tellWatchers(id, { type: "reset", id });
    this.tell({ type: "library" });
  }

  /** Write out everything that is held and not yet written. Rejects where a house could not be written (the host is stopping, or a backup is being made: it must not go on as if all were kept). */
  async flush(): Promise<void> {
    await this.settleAll();
    const failed = [...this.houses.values()].find((held) => held.failed);
    if (failed) throw new Error(failed.failed!);
  }

  private async settleAll(): Promise<void> {
    await Promise.all([...this.houses.entries()].map(([id, held]) => this.settle(id, held)));
  }

  // ---- Moving between the browser and the daemon ------------------------------------------------------------------------------

  private async requireEditable(id: string): Promise<void> {
    if (this.host !== "browser") return;
    const move = await this.storage.readMove?.(id);
    if (move) throw new HouseMoveBlocked(move);
  }

  private async storeMove(id: string, update: (move: HouseMove | undefined, tip: string | null) => HouseMove | undefined): Promise<void> {
    if (this.host !== "browser" || !this.storage.updateMove) throw new Error("This house is already kept on this computer.");
    let next: HouseMove | undefined;
    await this.storage.updateMove(id, (move, tip) => {
      next = update(move, tip);
      return next;
    });
    this.tellWatchers(id, { type: "house.move", id, ...(next ? { move: next } : {}) });
    this.tell({ type: "library" });
  }

  private async freezeForMove(id: string, key: string): Promise<HouseFile> {
    let saved: string | null = null;
    await this.storeMove(id, (move, tip) => {
      if (move) throw new HouseMoveBlocked(move);
      if (this.turns?.list(id).some((turn) => turn.alive || turn.ready)) {
        throw new Error("This house can move after the current practice request finishes.");
      }
      saved = tip;
      return { state: "moving", key, until: Date.now() + 60_000 };
    });
    const text = await this.storage.readHistory(id);
    const read = text ? readHouseText(text) : null;
    if (!text || !read?.ok || tipOf(read.history) !== saved) throw new Error("The house could not be read for the move.");
    return { text, tip: saved, seq: read.history.entries.length };
  }

  private async retireMovedHouse(id: string, receipt: MoveReceipt, destination?: string): Promise<void> {
    await this.storeMove(id, (move, tip) => {
      if (move?.state === "moved" && sameReceipt(move.receipt, receipt)) {
        return destination ? { ...move, published: true, destination } : move;
      }
      if (destination || move?.state !== "moving" || move.key !== receipt.key || tip !== receipt.tip) {
        throw new Error("The house changed before it could be moved.");
      }
      return { state: "moved", receipt, published: false };
    });
  }

  private inbox(): MoveInbox {
    if (this.host !== "daemon" || !this.moveInbox) throw new Error("Hearth on this computer could not receive that house.");
    return this.moveInbox;
  }

  private async prepareMove(input: IncomingHouse): Promise<MoveReceipt> {
    const inbox = this.inbox();
    const { receipt, change } = input;
    const existing = await inbox.read(receipt.key);
    if (existing) {
      if (!sameReceipt(existing.receipt, receipt)) throw new Error("That move has already been used.");
      return existing.receipt;
    }
    const held = await this.held(receipt.id);
    let source: string;
    if (change.type === "new") {
      const read = readHouseText(change.text);
      if (held || !read.ok || read.header.id !== receipt.id || !hasTip(read.history, receipt.tip)) {
        throw new Error("The house could not be kept at its saved version.");
      }
      source = change.text;
    } else {
      if (!held) throw new Error("The house is no longer here.");
      const h = held.history;
      const at = placeOfTip(h, receipt.tip);
      if (at >= 0) {
        source = houseText(held.header, { ...h, head: docAt(h, at), entries: h.entries.slice(0, at), snapshots: [] });
      } else {
        const applied = replay(h.head, change.entries);
        if (tipOf(h) !== change.base || chainFault(change.base, h.entries.length, change.entries) ||
            !applied.ok || change.entries.at(-1)?.digest !== receipt.tip) {
          throw new Error("The house changed before it could be moved.");
        }
        source = houseText(held.header, { ...h, head: applied.doc, entries: [...h.entries, ...change.entries], snapshots: [] });
      }
    }
    await inbox.keep({ receipt, source });
    return receipt;
  }

  private readonly publishing = new Map<string, Promise<string>>();

  private publishMove(receipt: MoveReceipt): Promise<string> {
    const pending = this.publishing.get(receipt.key);
    if (pending) return pending;
    const publish = this.publishPreparedMove(receipt).finally(() => this.publishing.delete(receipt.key));
    this.publishing.set(receipt.key, publish);
    return publish;
  }

  private async publishPreparedMove(receipt: MoveReceipt): Promise<string> {
    const inbox = this.inbox();
    const move = await inbox.read(receipt.key);
    if (move && !sameReceipt(move.receipt, receipt)) throw new Error("That move was prepared for another house.");
    const separate = `house_browser_${receipt.key.replaceAll("-", "")}`;
    // A move can have already landed even when its reply did not arrive.
    if (await this.hasSavedTip(receipt.id, receipt.tip)) {
      if (move) await inbox.forget(receipt.key);
      return receipt.id;
    }
    if (await this.hasSavedTip(separate, receipt.tip)) {
      if (move) await inbox.forget(receipt.key);
      return separate;
    }
    const source = move && readHouseText(move.source);
    if (!source || !source.ok) throw new Error("The saved move could not be found.");
    const held = await this.held(receipt.id);
    const before = held && tipOf(held.history);
    if (held && before && hasTip(source.history, before)) {
      const entries = source.history.entries.slice(held.history.entries.length);
      const result = await this.append({ id: receipt.id, base: before, entries }, () => undefined);
      if (result.ok && await this.hasSavedTip(receipt.id, receipt.tip)) {
        await inbox.forget(receipt.key);
        return receipt.id;
      }
    }
    // An edit may have arrived at the daemon after preparation. Only a history that
    // still has the same ancestry may be extended. Otherwise publish the saved version separately.
    const id = held || await this.storage.readCopy(receipt.id) ? separate : receipt.id;
    const live = liveOf(source.history, { id, createdAt: source.header.createdAt });
    const named = id === separate && receipt.id !== separate
      ? renameLive(live, `${live.model.name} (from this browser)`)
      : live;
    await this.create({ id, name: named.model.name, text: saveLive(named, { copyRev: revisionOf(named) }), copy: named.model, origin: "migrated" });
    if (!(await this.hasSavedTip(id, receipt.tip))) throw new Error("The house could not be kept.");
    await inbox.forget(receipt.key);
    return id;
  }

  private async hasSavedTip(id: string, tip: string): Promise<boolean> {
    const held = await this.held(id);
    if (!held || !hasTip(held.history, tip)) return false;
    await this.settle(id, held);
    const text = await this.storage.readHistory(id);
    const read = text && readHouseText(text);
    return Boolean(read && read.ok && hasTip(read.history, tip));
  }

  // ---- Keeping ---------------------------------------------------------------------------------------------------------------

  private touched(id: string, held: Held): void {
    held.dirty = true;
    // (a write that failed waits for its retry; a change is a reason to try sooner)
    if (held.timer && !held.failed) return;
    if (held.timer) clearTimeout(held.timer);
    held.timer = setTimeout(() => {
      held.timer = null;
      void this.write(id, held);
    }, this.saveDelayMs);
  }

  private async settle(id: string, held: Held): Promise<void> {
    if (held.timer) {
      clearTimeout(held.timer);
      held.timer = null;
    }
    await this.write(id, held);
  }

  /** One write at a time for a house; a change that arrives while one is going is written when it is done. */
  private write(id: string, held: Held): Promise<void> {
    if (held.writing) return held.writing.then(() => (held.dirty ? this.write(id, held) : undefined));
    if (!held.dirty) return Promise.resolve();
    held.dirty = false;
    const history = held.history;
    const text = houseText(held.header, history);
    held.writing = this.storage
      .writeHistory(id, text, historyMeta(history, this.now()), held.saved)
      .then(() => {
        held.saved = tipOf(history);
        if (held.failed) {
          held.failed = null;
          this.tellWatchers(id, { type: "kept", id });
        }
        this.tell({ type: "library" });
      })
      .catch(async (error) => {
        if (error instanceof WriteConflict) {
          await this.takeStored(id, held);
          return;
        }
        held.dirty = true;
        held.failed = plainWriteError(error);
        this.onError(id, error);
        this.tellWatchers(id, { type: "unkept", id, message: held.failed });
        // tried again by itself: a disk that had no room may have some, and the person is not asked to change something to make it go
        if (!held.timer) {
          held.timer = setTimeout(() => {
            held.timer = null;
            void this.write(id, held);
          }, this.retryMs);
        }
      })
      .finally(() => {
        held.writing = null;
        this.trim();
      });
    return held.writing;
  }

  /**
   * Another service wrote this house to the same store since this one last did (two tabs of a browser with no shared worker, an old tab and a new one): what is stored is taken as the house, and
   * the windows are told to compare. Each window then does its own changes again on top of what is stored, and sends them.
   */
  private async takeStored(id: string, held: Held): Promise<void> {
    const text = await this.storage.readHistory(id).catch(() => null);
    const read = text === null ? null : readHouseText(text);
    if (!read) {
      this.houses.delete(id);
      this.tellWatchers(id, { type: "removed", id });
      this.tell({ type: "library" });
      return;
    }
    if (!read.ok) {
      held.dirty = true;
      held.failed = read.reason;
      this.tellWatchers(id, { type: "unkept", id, message: read.reason });
      return;
    }
    held.header = read.header;
    held.history = read.history;
    held.saved = tipOf(read.history);
    held.dirty = false;
    held.failed = null;
    this.tellWatchers(id, { type: "resync", id });
    this.tell({ type: "library" });
  }

  // ---- Telling ---------------------------------------------------------------------------------------------------------------

  private tell(event: HouseEvent): void {
    for (const hear of this.everyone) hear(event);
  }

  private tellWatchers(id: string, event: HouseEvent): void {
    for (const hear of this.watchers.get(id) ?? []) hear(event);
  }
}

function placeOfTip(history: History, tip: string): number {
  return history.base === tip ? 0 : history.entries.find((entry) => entry.digest === tip)?.seq ?? -1;
}

function hasTip(history: History, tip: string): boolean {
  return placeOfTip(history, tip) >= 0;
}

function sameReceipt(a: MoveReceipt, b: MoveReceipt): boolean {
  return a.id === b.id && a.key === b.key && a.tip === b.tip;
}

function blockedAppend(move: HouseMove): AppendReply {
  return { ok: false, reason: move.state, message: new HouseMoveBlocked(move).message, move };
}

function historyMeta(history: History, now: string) {
  const last = history.entries.at(-1);
  return { name: history.head.name, updatedAt: last ? (last.kind === "tx" ? last.tx.at : last.at) : now, elementCount: elementCountOf(history) };
}

/** Are these entries the next ones after the `at` the history holds: places, parents and digests, the first parent being `base`? Plain words where not. */
function chainFault(base: string, at: number, entries: readonly Entry[]): string | null {
  let parent = base;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    if (e.seq !== at + i + 1) return `Entry ${e.seq} is out of place.`;
    if (e.parent !== parent) return `Entry ${e.seq} does not follow the one before it.`;
    if (entryDigest(e) !== e.digest) return `Entry ${e.seq} was changed after it was made.`;
    parent = e.digest;
  }
  return null;
}
