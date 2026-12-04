"use client";

/**
 * This window as a replica of the house service. The window keeps editing a house locally, as it always did (the edit is on screen at once); what it adds is a conversation with the service
 * about the house's history: every entry this window makes is sent, in order, on top of the last place the service said it was at; entries another window made arrive as events and are added.
 * The service is the one that keeps the house and says in what order things happened, so a window that is behind is told what it lacks and does its own again on top of it.
 *
 * Nothing here knows the store: `SyncDeps` is how the store lets this module read and replace the house it holds.
 */
import type { Live } from "./live-session";
import { extendLive, loadLiveText, rebaseLive, saveLiveText, unsentEntries } from "./live-session";
import { DAEMON_DOWN, type HouseLink } from "./house-link";
import type { HouseMove } from "@/service/house-handoff";
import type { HouseEvent, HouseOrigin } from "@/service/protocol";

export interface SyncDeps {
  link(): HouseLink;
  /** The house as this window holds it now: on screen, or in memory while a design pass works on it. */
  liveOf(id: string): Live | null;
  /** Put the house the service gave (or the one that was done again on top of it) in the place of this window's own. `notice` is for the person, where something of theirs was not kept. */
  adopt(id: string, live: Live, notice: string | null): void;
  /** The house is gone from the service (another window deleted it). */
  removed(id: string): void;
  readOnly?(id: string, readOnly: boolean): void;
  status(state: "ok" | { message: string }): void;
  /** How long after the last change the old-format copy is sent. */
  copyDelayMs?: number;
}

interface Tracked {
  /** The place on the house's history the service last said it was at, that this window knows. */
  acked: string;
  sending: Promise<void> | null;
  again: boolean;
  copyTimer: ReturnType<typeof setTimeout> | null;
  copied: string | null;
}

const OFFLINE_EDITS = "Your latest changes are still here. Hearth will save them when it reconnects.";

const tipOf = (live: Live): string => live.history.entries.at(-1)?.digest ?? live.history.base;

export class HouseSync {
  private readonly tracked = new Map<string, Tracked>();
  private readonly creating = new Map<string, Promise<void>>();
  private readonly moving = new Map<string, Promise<boolean>>();
  private readonly origins = new Map<string, HouseOrigin>();
  private off: (() => void)[] = [];
  private wired: HouseLink | null = null;
  private copies: Promise<boolean> | null = null;

  constructor(private readonly deps: SyncDeps) {}

  private link(): HouseLink {
    const link = this.deps.link();
    if (link !== this.wired) {
      for (const off of this.off) off();
      this.wired = link;
      this.off = [
        link.onEvent((event) => void this.heard(event)),
        ...(link.onOutdated ? [link.onOutdated((message) => this.deps.status({ message }))] : []),
        link.onStatus((up) => {
          if (!up) this.deps.status({ message: OFFLINE_EDITS });
          else {
            // back: what the service holds is compared with what this window holds, house by house, and the message that it went away is taken back once they agree
            void Promise.all([...this.tracked.keys()].map((id) => this.resync(id))).then((all) => {
              if (all.every(Boolean)) this.deps.status("ok");
              // (what this window held while the service was away has been sent: a turn that finished meanwhile may be merged now)
              for (const id of this.tracked.keys()) for (const listener of this.watchListeners) listener(id);
            });
          }
        }),
      ];
      this.copies = null;
    }
    return link;
  }

  /** What a house made in this window is called in the library (`sample`, `imported`): said before the first change reaches the service. */
  originOf(id: string, origin: HouseOrigin): void {
    this.origins.set(id, origin);
  }

  /** A house that came from the service, at the place its file said it was. */
  async track(id: string, acked: string, copiedAt?: string, move?: HouseMove): Promise<void> {
    this.deps.readOnly?.(id, move?.state === "moved");
    const have = this.tracked.get(id);
    if (have) {
      have.acked = acked;
      if (copiedAt !== undefined) have.copied = copiedAt;
      return;
    }
    const t: Tracked = { acked, sending: null, again: false, copyTimer: null, copied: copiedAt ?? null };
    this.tracked.set(id, t);
    // a house whose old-format copy is behind its history (a save was cut short) has the copy sent again
    if (copiedAt !== undefined && copiedAt !== acked) this.scheduleCopy(id, t);
    await this.link().watch(id).catch(() => undefined);
    for (const listener of this.watchListeners) listener(id);
  }

  /** Forget every house (tests start each case from nothing; the studio never needs it). */
  reset(): void {
    for (const t of this.tracked.values()) if (t.copyTimer) clearTimeout(t.copyTimer);
    this.tracked.clear();
    this.creating.clear();
    this.moving.clear();
    this.origins.clear();
  }

  untrack(id: string): void {
    const t = this.tracked.get(id);
    if (!t) return;
    if (t.copyTimer) clearTimeout(t.copyTimer);
    this.tracked.delete(id);
    void this.link().unwatch(id).catch(() => undefined);
  }

  /**
   * Does this window hold changes of the house that the service has not been given? The only copy of them may be one held in memory while another house is open: it must not be let go.
   */
  holdsUnsent(id: string): boolean {
    if (this.creating.has(id)) return true;
    const t = this.tracked.get(id);
    if (!t) return false;
    if (t.sending) return true;
    const live = this.deps.liveOf(id);
    if (!live) return false;
    const unsent = unsentEntries(live, t.acked);
    return unsent === null || unsent.length > 0;
  }

  isTracked(id: string): boolean {
    return this.tracked.has(id);
  }

  /** This window changed a house: send what the service has not seen. */
  touch(id: string): void {
    if (!this.tracked.has(id)) {
      void this.begin(id);
      return;
    }
    void this.flush(id);
  }

  /** Wait until everything this window has changed has reached the service. */
  async flushAll(): Promise<void> {
    await Promise.all([...this.creating.values()]);
    await Promise.all([...this.tracked.keys()].map((id) => this.flush(id)));
    // and the old-format copy, now: the window may be going (the app is quitting, a backup is being made), and the copy waits for a quiet moment otherwise
    await Promise.all([...this.tracked.entries()].map(async ([id, t]) => {
      if (t.copyTimer) {
        clearTimeout(t.copyTimer);
        t.copyTimer = null;
      }
      await this.sendCopy(id, t);
    }));
  }

  /** A house this window made (or was handed) that the service does not know yet: it is made there, from this window's history. */
  private begin(id: string): Promise<void> {
    let pending = this.creating.get(id);
    if (!pending) {
      pending = (async () => {
        const live = this.deps.liveOf(id);
        if (!live) return;
        const link = this.link();
        try {
          const existing = await link.request("open", { id });
          if (existing) {
            // the service has a house under this id: if this window's history goes on from it, they are one house; if not, what this window holds is the house that was offered, and replaces it
            if (unsentEntries(live, existing.tip) !== null) {
              await this.track(id, existing.tip);
              await this.flush(id);
              return;
            }
            await link.request("remove", { id });
          }
          // (made with the copy it is made with: the history says the copy stands at its tip, so that a house is never one whose copy cannot be told from a stale one)
          await link.request("create", { id, name: live.model.name, text: saveLiveText(live, tipOf(live)), copy: live.model, origin: this.origins.get(id) ?? "scratch" });
          this.origins.delete(id);
          await this.track(id, tipOf(live), tipOf(live));
          this.deps.status("ok");
          // entries made while it was being made
          await this.flush(id);
        } catch (error) {
          this.deps.status({ message: reasonOf(error, "Could not keep the house.") });
        }
      })().finally(() => this.creating.delete(id));
      this.creating.set(id, pending);
    }
    return pending;
  }

  private flush(id: string): Promise<void> {
    const t = this.tracked.get(id);
    if (!t) return this.creating.get(id) ?? Promise.resolve();
    if (t.sending) {
      t.again = true;
      return t.sending;
    }
    t.sending = this.sendAll(id, t).finally(() => {
      t.sending = null;
      if (t.again) {
        t.again = false;
        void this.flush(id);
      }
    });
    return t.sending;
  }

  private async sendAll(id: string, t: Tracked): Promise<void> {
    const link = this.link();
    try {
      for (;;) {
        const live = this.deps.liveOf(id);
        if (!live) return;
        const entries = unsentEntries(live, t.acked);
        if (entries === null) {
          // this window's history does not go on from what the service has: read the service's again
          await this.reopen(id, "This house was changed somewhere else, so what is shown here was brought up to date.");
          return;
        }
        if (entries.length === 0) break;
        const reply = await link.request("append", { id, base: t.acked, entries });
        if (reply.ok) {
          t.acked = reply.tip;
          this.deps.status("ok");
          continue;
        }
        if (reply.reason === "behind") {
          this.catchUp(id, t, reply.entries);
          continue;
        }
        if (reply.reason === "unknown-house") {
          this.tracked.delete(id);
          await this.begin(id);
          return;
        }
        if (reply.reason === "unrelated") {
          // (the service holds something other than what it told this window: compare, and keep what this window did where it can be kept)
          if ((await this.reconcile(id, t)) === "same") continue;
          return;
        }
        if (reply.reason === "moved") this.deps.readOnly?.(id, true);
        this.deps.status({ message: reply.message });
        return;
      }
      this.scheduleCopy(id, t);
    } catch (error) {
      this.deps.status({ message: reasonOf(error, "Could not keep the house.") });
    }
  }

  /** Another window got there first: take what it did, and do this window's own again on top of it. */
  private catchUp(id: string, t: Tracked, remote: readonly import("@hearth/model").Entry[]): void {
    const live = this.deps.liveOf(id);
    if (!live) return;
    const rebased = rebaseLive(live, t.acked, remote);
    if (!rebased) {
      void this.reopen(id, "This house was changed somewhere else, so what is shown here was brought up to date.");
      return;
    }
    t.acked = remote.at(-1)?.digest ?? t.acked;
    this.deps.adopt(id, rebased.live, rebased.dropped > 0 ? "Another window changed this house at the same time, so some of your last changes were not kept." : null);
  }

  /** Compare, and then send what the service lacks (see `reconcile`). True where the two now agree, or are about to. */
  async resync(id: string): Promise<boolean> {
    const t = this.tracked.get(id);
    if (!t) return true;
    // (a send that is going settles first: it is about to say where things stand)
    await t.sending?.catch(() => undefined);
    const done = await this.reconcile(id, t);
    if (done === "same") await this.flush(id);
    return done !== "failed";
  }

  /** Follow only an explicit handoff. Ordinary refreshes stay on the selected house's own ID. */
  followMove(id: string, destination: string): Promise<boolean> {
    const pending = this.moving.get(id);
    if (pending) return pending;
    const t = this.tracked.get(id);
    if (!t) return Promise.resolve(true);
    const moved = (async () => {
      await t.sending?.catch(() => undefined);
      const done = await this.reconcile(id, t, destination);
      return done !== "failed";
    })().finally(() => this.moving.delete(id));
    this.moving.set(id, moved);
    return moved;
  }

  /**
   * Compare this window's house with what the service holds, and bring them together without losing what this window did. Needed after the service was away (it may have started again from an older
   * file than the last place it told this window: it acknowledges a change a moment before it is on disk), and when it says what it holds is not what it told. The last place both histories share
   * is found: what this window did after it is sent again, what the service holds after it is done again under this window's own. "same" is that the house goes on from here (the caller sends what
   * is left), "other" that it was replaced or made again (nothing more to do), "failed" that it could not be done.
   */
  private async reconcile(id: string, t: Tracked, destination?: string): Promise<"same" | "other" | "failed"> {
    try {
      const link = this.link();
      const file = await (link.openForSync?.(id, destination) ?? link.request("open", { id }));
      if (!file) {
        if (destination) return "failed";
        // the service has no such house now (it lost it, or it was deleted): the window's own history makes it again
        this.tracked.delete(id);
        if (t.copyTimer) clearTimeout(t.copyTimer);
        await this.begin(id);
        return "other";
      }
      if (file.move?.state === "moved") {
        // The daemon is away. Keep any unsent entries in this tab, even as the saved version stays viewable.
        this.deps.readOnly?.(id, true);
        return "failed";
      }
      if (!destination) this.deps.readOnly?.(id, false);
      const live = this.deps.liveOf(id);
      if (!live) return "other";
      const theirs = loadLiveText(file.text);
      if (!theirs.ok) {
        this.deps.status({ message: theirs.reason });
        return "failed";
      }
      const common = lastCommon(live.history, theirs.live.history);
      if (common === null) {
        await this.reopen(id, "This house was changed somewhere else, so what is shown here was brought up to date.");
        return "other";
      }
      const remote = theirs.live.history.entries.slice(common.theirs);
      t.acked = common.digest;
      if (destination) {
        const nextId = theirs.live.model.id;
        const rebased = remote.length === 0 ? { live, dropped: 0 } : rebaseLive(live, common.digest, remote);
        if (!rebased || nextId !== destination) return "failed";
        let next = rebased.live;
        if (nextId !== id) {
          const { rekeyHistory } = await import("@hearth/model/files");
          const text = rekeyHistory(saveLiveText(next), nextId);
          const loaded = text ? loadLiveText(text) : null;
          if (!loaded?.ok) return "failed";
          next = loaded.live;
        }
        // Remove the old subscription before enabling the new route. The old ID still names the daemon original after a fork.
        await link.unwatch(id);
        link.finishRoute?.(id, nextId);
        t.acked = file.tip;
        this.tracked.delete(id);
        this.tracked.set(nextId, t);
        this.deps.adopt(id, next, nextId === id
          ? (rebased.dropped ? "Some last changes could not be kept during the move." : null)
          : (rebased.dropped ? "Your browser’s version is now a separate house. Some last changes could not be kept." : "Your browser’s version is now kept as a separate house."));
        this.deps.readOnly?.(id, false);
        if (nextId !== id) this.deps.readOnly?.(nextId, false);
        await link.watch(nextId).catch(() => undefined);
        await this.flush(nextId);
        for (const listener of this.watchListeners) listener(nextId);
        return "other";
      }
      if (remote.length > 0) this.catchUp(id, t, remote);
      return "same";
    } catch (error) {
      this.deps.status({ message: reasonOf(error, "Could not keep the house.") });
      return "failed";
    }
  }

  private async reopen(id: string, notice: string | null): Promise<void> {
    const file = await this.link().request("open", { id });
    if (!file) {
      this.untrack(id);
      this.deps.removed(id);
      return;
    }
    const read = loadLiveText(file.text);
    if (!read.ok) {
      this.deps.status({ message: read.reason });
      return;
    }
    const t = this.tracked.get(id);
    if (t) t.acked = file.tip;
    this.deps.adopt(id, read.live, notice);
  }

  private readonly watchListeners = new Set<(id: string) => void>();

  /** A house this window holds is now watched on the service (the turns the service runs on it are asked for). */
  onWatched(listener: (id: string) => void): () => void {
    this.watchListeners.add(listener);
    return () => this.watchListeners.delete(listener);
  }

  private readonly turnListeners = new Set<(event: Extract<HouseEvent, { type: `turn.${string}` }>) => void>();

  /** The AI's turns the service runs, as they happen on houses this window watches. */
  onTurnEvent(listener: (event: Extract<HouseEvent, { type: `turn.${string}` }>) => void): () => void {
    this.turnListeners.add(listener);
    return () => this.turnListeners.delete(listener);
  }

  private async heard(event: HouseEvent): Promise<void> {
    if (event.type === "library" || event.type === "practice.event") return;
    if (event.type === "house.moveNotice") { this.deps.status({ message: event.message }); return; }
    if (event.type === "house.move") {
      if (!this.tracked.has(event.id)) return;
      this.deps.readOnly?.(event.id, event.move?.state === "moved");
      if (!event.move) await this.flush(event.id);
      return;
    }
    if (event.type.startsWith("turn.")) {
      for (const listener of this.turnListeners) listener(event as Extract<HouseEvent, { type: `turn.${string}` }>);
      return;
    }
    const t = this.tracked.get(event.id);
    if (!t) return;
    if (event.type === "removed") {
      this.untrack(event.id);
      this.deps.removed(event.id);
      return;
    }
    if (event.type === "resync") {
      if (event.destination) await this.followMove(event.id, event.destination);
      else await this.resync(event.id);
      return;
    }
    if (event.type === "unkept") {
      this.deps.status({ message: event.message });
      return;
    }
    if (event.type === "kept") {
      this.deps.status("ok");
      // A design pass could be waiting for the service to finish saving its changes.
      for (const listener of this.watchListeners) listener(event.id);
      return;
    }
    if (event.type === "reset") {
      await this.reopen(event.id, null).catch((error) => this.deps.status({ message: reasonOf(error, "Could not read the house.") }));
      return;
    }
    // (what the service's own turns do on a house is not told to the window yet: 2b-3b)
    if (event.type !== "entries") return;
    const live = this.deps.liveOf(event.id);
    if (!live) return;
    const mine = unsentEntries(live, t.acked);
    if (mine && mine.length === 0) {
      const next = extendLive(live, event.entries);
      if (!next) {
        await this.reopen(event.id, null).catch(() => undefined);
        return;
      }
      t.acked = event.tip;
      this.deps.adopt(event.id, next, null);
      return;
    }
    // this window has changes the service has not seen: they are done again on top of the other window's
    this.catchUp(event.id, t, event.entries);
    void this.flush(event.id);
  }

  // ---- The old-format copy ---------------------------------------------------------------------------------------------------

  private wantsCopies(): Promise<boolean> {
    this.copies ??= this.link().host().then((hello) => hello.capabilities.copies, () => false);
    return this.copies;
  }

  private scheduleCopy(id: string, t: Tracked): void {
    if (t.copyTimer) clearTimeout(t.copyTimer);
    t.copyTimer = setTimeout(() => {
      t.copyTimer = null;
      void this.sendCopy(id, t);
    }, this.deps.copyDelayMs ?? 700);
  }

  private async sendCopy(id: string, t: Tracked): Promise<void> {
    const live = this.deps.liveOf(id);
    if (!live || t.sending) return;
    const rev = tipOf(live);
    if (t.copied === rev || t.acked !== rev) return;
    try {
      if (!(await this.wantsCopies())) {
        t.copied = rev;
        return;
      }
      await this.link().request("copy", { id, rev, model: live.model });
      t.copied = rev;
    } catch {
      /* the history is the house; the copy is made again with the next change */
    }
  }
}

/** The last place of `mine` that `theirs` has too (with how many entries of `theirs` lead up to it); null where the two are not one house at all. */
function lastCommon(mine: Live["history"], theirs: Live["history"]): { digest: string; theirs: number } | null {
  if (mine.base !== theirs.base) return null;
  const at = new Map<string, number>([[theirs.base, 0]]);
  theirs.entries.forEach((e, i) => at.set(e.digest, i + 1));
  if (mine.entries.length > 0) {
    for (let i = mine.entries.length - 1; i >= 0; i--) {
      const place = at.get(mine.entries[i]!.digest);
      if (place !== undefined) return { digest: mine.entries[i]!.digest, theirs: place };
    }
  }
  return { digest: mine.base, theirs: 0 };
}

function reasonOf(error: unknown, fallback: string): string {
  if (!(error instanceof Error) || !error.message) return fallback;
  return error.message === DAEMON_DOWN ? OFFLINE_EDITS : error.message;
}
