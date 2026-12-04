/**
 * The house service's storage port in a browser: IndexedDB, in the worker. A house is three records under its id (its listing, its history text, its old-format copy), written in one
 * transaction, so a house is never half there. Several services can write the same database (a tab with no shared worker, an old tab and a new one): a history is written only where it still
 * stands at the tip the writer last knew, decided inside the very transaction that writes it, so that no service writes over another's work.
 */
import type { HouseModel } from "@/core/model/types";
import type { HouseOrigin, HouseSummary } from "../protocol";
import { activeMove, BROWSER_UPDATE_BLOCKED, HouseMoveBlocked, type HouseMove } from "../house-handoff";
import { tipOfText } from "../house-text";
import { WriteConflict, writeConflicts, type HouseMeta, type HouseStorage } from "../storage";

const STORES = { meta: "meta", text: "text", copy: "copy" } as const;

interface MetaRecord extends HouseSummary {
  createdAt: string;
  origin: HouseOrigin;
  elementCount: number;
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("The browser could not read its storage."));
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("The browser could not write its storage."));
    tx.onabort = () => reject(tx.error ?? new Error("The browser could not write its storage."));
  });
}

export class IdbStorage implements HouseStorage {
  private db: Promise<IDBDatabase> | null = null;
  private available: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = "hearth-houses", private readonly factory: IDBFactory = indexedDB) {}

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      let blocked!: (error: Error) => void;
      const unavailable = new Promise<never>((_resolve, reject) => { blocked = reject; });
      this.db = new Promise<IDBDatabase>((resolve, reject) => {
        const opening = this.factory.open(this.name, 2);
        opening.onupgradeneeded = () => {
          for (const store of Object.values(STORES)) {
            if (!opening.result.objectStoreNames.contains(store)) opening.result.createObjectStore(store);
          }
        };
        opening.onblocked = () => blocked(new Error(BROWSER_UPDATE_BLOCKED));
        opening.onsuccess = () => {
          // A blocked upgrade stays queued exactly once. It completes after the older tabs close.
          const db = opening.result;
          this.available = null;
          db.onversionchange = () => {
            db.close();
            this.db = null;
          };
          resolve(db);
        };
        opening.onerror = () => reject(opening.error ?? new Error("The browser could not open its storage."));
      }).catch((error) => {
        this.db = null;
        this.available = null;
        throw error;
      });
      this.available = Promise.race([this.db, unavailable]);
    }
    return this.available ?? this.db;
  }

  async list(): Promise<HouseSummary[]> {
    const db = await this.open();
    const rows = (await request(db.transaction(STORES.meta).objectStore(STORES.meta).getAll())) as MetaRecord[];
    return rows.map(({ id, name, updatedAtMs, bytes, move }) => ({ id, name, updatedAtMs, bytes, ...(activeMove(move) ? { move } : {}) })).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  async readMove(id: string): Promise<HouseMove | undefined> {
    const db = await this.open();
    const row = (await request(db.transaction(STORES.meta).objectStore(STORES.meta).get(id))) as MetaRecord | undefined;
    return activeMove(row?.move);
  }

  async updateMove(id: string, update: (move: HouseMove | undefined, tip: string | null) => HouseMove | undefined): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([STORES.meta, STORES.text], "readwrite");
    const done = finished(tx);
    done.catch(() => undefined);
    try {
      const meta = tx.objectStore(STORES.meta);
      const row = (await request(meta.get(id))) as MetaRecord | undefined;
      if (!row) throw new Error("There is no such house.");
      const text = (await request(tx.objectStore(STORES.text).get(id))) as string | undefined;
      const move = update(activeMove(row.move), tipOfText(text));
      meta.put({ ...row, move }, id);
    } catch (error) {
      tx.abort();
      await done.catch(() => undefined);
      throw error;
    }
    await done;
  }

  async readHistory(id: string): Promise<string | null> {
    const db = await this.open();
    return ((await request(db.transaction(STORES.text).objectStore(STORES.text).get(id))) as string | undefined) ?? null;
  }

  async writeHistory(id: string, text: string, meta: HouseMeta, expected?: string | null): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([STORES.meta, STORES.text], "readwrite");
    const done = finished(tx);
    done.catch(() => undefined);
    // (the transaction is opened before anything is awaited and read inside itself: what is checked is what is written over)
    const previous = (await request(tx.objectStore(STORES.meta).get(id))) as MetaRecord | undefined;
    if (!previous) {
      tx.abort();
      await done.catch(() => undefined);
      throw new Error(`No house ${id}.`);
    }
    const move = activeMove(previous.move);
    if (move) {
      tx.abort();
      await done.catch(() => undefined);
      throw new HouseMoveBlocked(move);
    }
    if (expected !== undefined) {
      const stored = ((await request(tx.objectStore(STORES.text).get(id))) as string | undefined) ?? null;
      if (writeConflicts(stored, expected)) {
        tx.abort();
        await done.catch(() => undefined);
        throw new WriteConflict();
      }
    }
    tx.objectStore(STORES.text).put(text, id);
    tx.objectStore(STORES.meta).put({ ...previous, name: meta.name, updatedAtMs: Date.parse(meta.updatedAt) || Date.now(), elementCount: meta.elementCount, bytes: text.length } satisfies MetaRecord, id);
    await done;
  }

  async create(id: string, name: string, text: string, copy: HouseModel, origin: HouseOrigin): Promise<HouseSummary> {
    const db = await this.open();
    const now = new Date().toISOString();
    const record: MetaRecord = { id, name, updatedAtMs: Date.parse(now), bytes: text.length, createdAt: now, origin, elementCount: Object.keys(copy.elements ?? {}).length };
    const tx = db.transaction([STORES.meta, STORES.text, STORES.copy], "readwrite");
    const done = finished(tx);
    done.catch(() => undefined);
    // (`add` refuses an id that is taken: two services that make the same house do not make it twice)
    const added = tx.objectStore(STORES.meta).add(record, id);
    added.onerror = (event) => {
      event.preventDefault();
      tx.abort();
    };
    tx.objectStore(STORES.text).put(text, id);
    tx.objectStore(STORES.copy).put(copy, id);
    try {
      await done;
    } catch (error) {
      if ((added.error as DOMException | null)?.name === "ConstraintError") throw new Error("There is already a house with that id.");
      throw error;
    }
    return { id, name, updatedAtMs: record.updatedAtMs, bytes: record.bytes };
  }

  async readCopy(id: string): Promise<HouseModel | null> {
    const db = await this.open();
    return ((await request(db.transaction(STORES.copy).objectStore(STORES.copy).get(id))) as HouseModel | undefined) ?? null;
  }

  async writeCopy(id: string, copy: HouseModel): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([STORES.meta, STORES.copy], "readwrite");
    const done = finished(tx);
    done.catch(() => undefined);
    const row = (await request(tx.objectStore(STORES.meta).get(id))) as MetaRecord | undefined;
    const move = activeMove(row?.move);
    if (!row || move) {
      tx.abort();
      await done.catch(() => undefined);
      if (move) throw new HouseMoveBlocked(move);
      throw new Error(`No house ${id}.`);
    }
    tx.objectStore(STORES.copy).put(copy, id);
    await done;
  }

  async duplicate(id: string, newId: string, name: string, text: string, copy: HouseModel): Promise<HouseSummary | null> {
    const db = await this.open();
    if (!(await request(db.transaction(STORES.meta).objectStore(STORES.meta).get(id)))) return null;
    return this.create(newId, name, text, copy, "scratch");
  }

  async remove(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([STORES.meta, STORES.text, STORES.copy], "readwrite");
    const done = finished(tx);
    done.catch(() => undefined);
    const row = (await request(tx.objectStore(STORES.meta).get(id))) as MetaRecord | undefined;
    const move = activeMove(row?.move);
    if (move) {
      tx.abort();
      await done.catch(() => undefined);
      throw new HouseMoveBlocked(move);
    }
    for (const store of Object.values(STORES)) tx.objectStore(store).delete(id);
    await done;
  }
}
