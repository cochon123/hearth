/**
 * Just enough of IndexedDB for `IdbStorage` to run in a test, with the one property the storage's guarantees rest on: read-write transactions over the same stores run one after another, each
 * seeing what the one before it committed, and an aborted one leaves nothing behind. (Several factories' worth of connections to one database name share one database, as tabs do.)
 */
type Store = Map<unknown, unknown>;

class FakeRequest<T> {
  result: T | undefined;
  error: { name: string } | null = null;
  onsuccess: (() => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
}

class FakeStore {
  constructor(private readonly tx: FakeTx, private readonly name: string) {}
  private run<T>(fn: (store: Store) => T, writes: boolean): FakeRequest<T> {
    const req = new FakeRequest<T>();
    this.tx.enqueue(() => {
      if (writes && this.tx.readonly) throw new Error("ReadOnlyError");
      try {
        req.result = fn(this.tx.store(this.name));
        req.onsuccess?.();
      } catch (error) {
        req.error = { name: (error as { name?: string }).name ?? "Error" };
        let prevented = false;
        req.onerror?.({ preventDefault: () => { prevented = true; } });
        if (!prevented) this.tx.abort();
      }
    });
    return req;
  }
  get = (key: unknown) => this.run((s) => s.get(key), false);
  getAll = () => this.run((s) => [...s.values()], false);
  put = (value: unknown, key: unknown) => this.run((s) => { s.set(key, value); return key; }, true);
  add = (value: unknown, key: unknown) => this.run((s) => {
    if (s.has(key)) throw Object.assign(new Error("A record with that key exists."), { name: "ConstraintError" });
    s.set(key, value);
    return key;
  }, true);
  delete = (key: unknown) => this.run((s) => { s.delete(key); return undefined; }, true);
}

class FakeDatabase {
  data = new Map<string, Store>();
  tail: Promise<void> = Promise.resolve();
}

class FakeTx {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: Error | null = null;
  readonly readonly: boolean;
  private working: Map<string, Store> | null = null;
  private pending = 0;
  private ended = false;
  private release: () => void = () => undefined;
  private readonly started: Promise<void>;

  constructor(private readonly db: FakeDatabase, private readonly names: string[], mode: string) {
    this.readonly = mode !== "readwrite";
    if (this.readonly) {
      this.started = Promise.resolve().then(() => { this.working = this.db.data; });
      return;
    }
    const before = db.tail;
    db.tail = new Promise<void>((resolve) => { this.release = resolve; });
    this.started = before.then(() => {
      this.working = new Map([...db.data].map(([name, store]) => [name, new Map(store)]));
    });
  }

  store(name: string): Store {
    return this.working!.get(name)!;
  }

  objectStore(name: string): FakeStore {
    if (!this.names.includes(name)) throw new Error("NotFoundError");
    return new FakeStore(this, name);
  }

  enqueue(work: () => void): void {
    this.pending++;
    void this.started.then(() => {
      if (!this.ended) work();
      this.pending--;
      // (what an awaiting caller does next runs before this: a transaction ends when nothing more was asked of it)
      setTimeout(() => this.settle(), 0);
    });
  }

  private settle(): void {
    if (this.ended || this.pending > 0) return;
    this.ended = true;
    if (!this.readonly) this.db.data = this.working!;
    this.release();
    this.oncomplete?.();
  }

  abort(): void {
    if (this.ended) return;
    this.ended = true;
    this.release();
    setTimeout(() => this.onabort?.(), 0);
  }
}

class FakeConnection {
  constructor(private readonly db: FakeDatabase) {}
  transaction(names: string | string[], mode = "readonly"): FakeTx {
    return new FakeTx(this.db, Array.isArray(names) ? names : [names], mode);
  }
}

/** A factory of databases; every `IdbStorage` given the same factory and name is another connection to the same database. */
export function fakeIndexedDb(): IDBFactory {
  const databases = new Map<string, FakeDatabase>();
  return {
    open(name: string) {
      const request = new FakeRequest<FakeConnection>() as FakeRequest<FakeConnection> & { onupgradeneeded: (() => void) | null };
      request.onupgradeneeded = null;
      setTimeout(() => {
        let db = databases.get(name);
        if (!db) {
          db = new FakeDatabase();
          databases.set(name, db);
          const created = db;
          request.result = { objectStoreNames: { contains: (store: string) => created.data.has(store) }, createObjectStore: (store: string) => { created.data.set(store, new Map()); } } as unknown as FakeConnection;
          request.onupgradeneeded?.();
        }
        request.result = new FakeConnection(db);
        request.onsuccess?.();
      }, 0);
      return request;
    },
  } as unknown as IDBFactory;
}
