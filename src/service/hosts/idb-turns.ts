/**
 * Where a browser's worker keeps the turns that are running: IndexedDB, a database of its own (the houses' database is not touched), one record for each turn. A worker can be stopped the moment its last
 * tab closes, so a step is written as soon as it is made.
 */
import type { StoredTurn, TurnStore } from "../turn-port";

const STORE = "turns";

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

export class IdbTurnStore implements TurnStore {
  private db: Promise<IDBDatabase> | null = null;

  constructor(private readonly name = "hearth-turns", private readonly factory: IDBFactory = indexedDB) {}

  private open(): Promise<IDBDatabase> {
    this.db ??= new Promise((resolve, reject) => {
      const opening = this.factory.open(this.name, 1);
      opening.onupgradeneeded = () => opening.result.createObjectStore(STORE);
      opening.onsuccess = () => resolve(opening.result);
      opening.onerror = () => reject(opening.error ?? new Error("The browser could not open its storage."));
    });
    return this.db;
  }

  async write(turn: StoredTurn): Promise<void> {
    const tx = (await this.open()).transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(turn, turn.turn);
    await finished(tx);
  }

  async remove(turn: string): Promise<void> {
    const tx = (await this.open()).transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(turn);
    await finished(tx);
  }

  async list(): Promise<StoredTurn[]> {
    return (await request((await this.open()).transaction(STORE).objectStore(STORE).getAll())) as StoredTurn[];
  }
}
