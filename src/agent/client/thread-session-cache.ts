import type { ThreadId } from "@/agent/contracts";

/** A small LRU for warmed conversation state, isolated by house. */
export class HouseThreadLru<T> {
  private readonly houses = new Map<string, Map<ThreadId, T>>();

  constructor(
    private readonly maxHouses = 3,
    private readonly maxThreadsPerHouse = 4,
  ) {
    if (maxHouses < 1 || maxThreadsPerHouse < 1) {
      throw new Error("HouseThreadLru limits must be positive.");
    }
  }

  get(houseId: string, threadId: ThreadId): T | undefined {
    const threads = this.houses.get(houseId);
    const value = threads?.get(threadId);
    if (value === undefined || !threads) return undefined;
    threads.delete(threadId);
    threads.set(threadId, value);
    this.touchHouse(houseId, threads);
    return value;
  }

  set(houseId: string, threadId: ThreadId, value: T): void {
    const threads = this.houses.get(houseId) ?? new Map<ThreadId, T>();
    threads.delete(threadId);
    threads.set(threadId, value);
    while (threads.size > this.maxThreadsPerHouse) {
      const oldest = threads.keys().next().value;
      if (oldest === undefined) break;
      threads.delete(oldest);
    }
    this.touchHouse(houseId, threads);
    while (this.houses.size > this.maxHouses) {
      const oldestHouse = this.houses.keys().next().value;
      if (oldestHouse === undefined) break;
      this.houses.delete(oldestHouse);
    }
  }

  delete(houseId: string, threadId: ThreadId): void {
    const threads = this.houses.get(houseId);
    threads?.delete(threadId);
    if (threads?.size === 0) this.houses.delete(houseId);
  }

  private touchHouse(houseId: string, threads: Map<ThreadId, T>): void {
    this.houses.delete(houseId);
    this.houses.set(houseId, threads);
  }
}
