/**
 * Where a host keeps houses: the service's one dependency on the outside world. A house is its history text (the house itself) and, beside it, the old-format copy that outside readers use.
 * The files hosts (the desktop app, the daemon) keep them in the library folder; the browser's worker keeps them in IndexedDB. A port never interprets a house: it reads and writes text and
 * a copy, atomically, and says what is there.
 */
import type { HouseModel } from "@/core/model/types";
import type { HouseOrigin, HouseSummary } from "./protocol";
import { activeMove, HouseMoveBlocked, type HouseMove } from "./house-handoff";
import { tipOfText } from "./house-text";

export interface HouseMeta {
  name: string;
  /** ISO time of the last change. */
  updatedAt: string;
  elementCount: number;
}

/**
 * A write that found the stored history somewhere other than where the writer last knew it to be: another service (another tab's, an older build's) wrote to the same store meanwhile. Nothing
 * was written; the writer reads what is stored and its windows do their work again on top of it.
 */
export class WriteConflict extends Error {
  constructor() {
    super("This house was changed by another window of this browser, so what was kept there is read again.");
    this.name = "WriteConflict";
  }
}

/** Is the history text stored (null: none) somewhere other than `expected` (null: nowhere, there is none)? A text that does not say where it is (an old one) is not taken as a conflict. */
export function writeConflicts(stored: string | null | undefined, expected: string | null): boolean {
  if (expected === null) return Boolean(stored);
  if (!stored) return true;
  const at = tipOfText(stored);
  return at !== null && at !== expected;
}

export interface HouseStorage {
  list(): Promise<HouseSummary[]>;
  /** Browser ownership changes and the saved tip are compared in one transaction. */
  updateMove?(id: string, update: (move: HouseMove | undefined, tip: string | null) => HouseMove | undefined): Promise<void>;
  readMove?(id: string): Promise<HouseMove | undefined>;
  /** The history text kept for a house; null where there is none. Throws where there is one that cannot be read (too large, damaged on disk): never null for that, or it would be taken for a house without a history. */
  readHistory(id: string): Promise<string | null>;
  /**
   * Keep this history text for a house that exists, atomically (a partly written file is never what a read finds). `expected` is the tip the stored history was last known to be at (null for a house
   * that has none); where the port can check it, in the very transaction that writes, a stored history anywhere else is `WriteConflict`.
   */
  writeHistory(id: string, text: string, meta: HouseMeta, expected?: string | null): Promise<void>;
  /** Make a house: its history text and its old-format copy together. Rejects where there is already a house under that id (it is never overwritten). */
  create(id: string, name: string, text: string, copy: HouseModel, origin: HouseOrigin): Promise<HouseSummary>;
  /** The old-format copy of a house; null where there is none. */
  readCopy(id: string): Promise<HouseModel | null>;
  /** Keep the old-format copy of a house (written after the history it derives from). */
  writeCopy(id: string, copy: HouseModel): Promise<void>;
  /** A copy of a house under another id and name, from the history text and the old-format copy the service made for it, with whatever else belongs to the house (its threads). Null where the source is not there. */
  duplicate(id: string, newId: string, name: string, text: string, copy: HouseModel): Promise<HouseSummary | null>;
  remove(id: string): Promise<void>;
}

/** A port that keeps everything in memory: for tests, and for a host that has nowhere else. */
export class MemoryStorage implements HouseStorage {
  private readonly moves = new Map<string, HouseMove>();
  readonly texts = new Map<string, string>();
  readonly copies = new Map<string, HouseModel>();
  readonly metas = new Map<string, HouseMeta & { createdAt: string }>();
  /** Every write, in order, for tests that check what was kept and when. */
  readonly log: string[] = [];
  /** For tests: a write that fails with this error (once, or until cleared). */
  failWrites: Error | null = null;

  private summary(id: string): HouseSummary | null {
    const meta = this.metas.get(id);
    if (!meta) return null;
    return { id, name: meta.name, updatedAtMs: Date.parse(meta.updatedAt) || 0, bytes: (this.texts.get(id) ?? "").length, ...(this.moves.has(id) ? { move: this.moves.get(id)! } : {}) };
  }

  async list(): Promise<HouseSummary[]> {
    return [...this.metas.keys()].map((id) => this.summary(id)!).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  async updateMove(id: string, update: (move: HouseMove | undefined, tip: string | null) => HouseMove | undefined): Promise<void> {
    if (!this.texts.has(id)) throw new Error("There is no such house.");
    const move = update(activeMove(this.moves.get(id)), tipOfText(this.texts.get(id)));
    if (move) this.moves.set(id, move);
    else this.moves.delete(id);
  }

  async readMove(id: string): Promise<HouseMove | undefined> {
    return activeMove(this.moves.get(id));
  }

  async readHistory(id: string): Promise<string | null> {
    return this.texts.get(id) ?? null;
  }

  async writeHistory(id: string, text: string, meta: HouseMeta, expected?: string | null): Promise<void> {
    const move = activeMove(this.moves.get(id));
    if (move) throw new HouseMoveBlocked(move);
    if (this.failWrites) throw this.failWrites;
    if (!this.metas.has(id)) throw new Error(`No house ${id}.`);
    if (expected !== undefined && writeConflicts(this.texts.get(id), expected)) throw new WriteConflict();
    this.log.push(`history ${id}`);
    this.texts.set(id, text);
    this.metas.set(id, { ...this.metas.get(id)!, ...meta });
  }

  async create(id: string, name: string, text: string, copy: HouseModel, origin?: HouseOrigin): Promise<HouseSummary> {
    if (this.metas.has(id)) throw new Error("There is already a house with that id.");
    this.log.push(origin ? `create ${id} (${origin})` : `create ${id}`);
    const now = new Date().toISOString();
    this.texts.set(id, text);
    this.copies.set(id, copy);
    this.metas.set(id, { name, updatedAt: now, createdAt: now, elementCount: Object.keys(copy.elements ?? {}).length });
    return this.summary(id)!;
  }

  async readCopy(id: string): Promise<HouseModel | null> {
    return this.copies.get(id) ?? null;
  }

  async writeCopy(id: string, copy: HouseModel): Promise<void> {
    if (!this.metas.has(id)) throw new Error(`No house ${id}.`);
    this.log.push(`copy ${id}`);
    this.copies.set(id, copy);
  }

  async duplicate(id: string, newId: string, name: string, text: string, copy: HouseModel): Promise<HouseSummary | null> {
    if (!this.metas.has(id)) return null;
    this.log.push(`duplicate ${id} ${newId}`);
    return this.create(newId, name, text, copy, "scratch");
  }

  async remove(id: string): Promise<void> {
    this.log.push(`remove ${id}`);
    this.texts.delete(id);
    this.copies.delete(id);
    this.metas.delete(id);
  }
}
