import { afterEach, describe, expect, it, vi } from "vitest";
import { TexturePool } from "./pool";
import { generateTexture } from "./generators";

class TestWorker {
  static instances: TestWorker[] = [];
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
  onmessageerror?: () => void;
  postMessage = vi.fn();
  terminate = vi.fn();
  constructor() { TestWorker.instances.push(this); }
  finish() {
    const request = this.postMessage.mock.lastCall![0];
    this.onmessage?.({ data: { id: request.id, data: generateTexture(request.look, request.size) } });
  }
}
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); TestWorker.instances = []; });

describe("texture workers", () => {
  it("bounds concurrency on a larger computer and returns every queued result", async () => {
    vi.stubGlobal("Worker", TestWorker); vi.stubGlobal("navigator", { hardwareConcurrency: 8 });
    const pool = new TexturePool();
    const jobs = Array.from({ length: 6 }, () => pool.generate("paint-matte", 8));
    expect(TestWorker.instances).toHaveLength(4);
    for (const worker of TestWorker.instances) worker.finish();
    TestWorker.instances[0]!.finish(); TestWorker.instances[1]!.finish();
    expect(await Promise.all(jobs)).toHaveLength(6);
    pool.dispose();
    for (const worker of TestWorker.instances) expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("falls back after startup fails and rejects active and queued work on disposal", async () => {
    vi.stubGlobal("Worker", class { constructor() { throw new Error("CSP"); } });
    const fallback = new TexturePool();
    expect(await fallback.generate("tile-ceramic", 8)).toEqual(generateTexture("tile-ceramic", 8));
    fallback.dispose();
    vi.stubGlobal("Worker", TestWorker);
    const pool = new TexturePool();
    const observed = Promise.allSettled(Array.from({ length: 6 }, () => pool.generate("paint-matte", 8)));
    pool.dispose();
    expect((await observed).every((result) => result.status === "rejected")).toBe(true);
    await expect(pool.generate("paint-matte", 8)).rejects.toThrow("disposed");
  });

  it("respects smaller computers, drains the queue, releases idle workers and restarts", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", TestWorker);
    vi.stubGlobal("navigator", { hardwareConcurrency: 2, deviceMemory: 2 });
    const pool = new TexturePool();
    const first = pool.generate("paint-matte", 8);
    const second = pool.generate("wood-oak", 8);
    expect(TestWorker.instances).toHaveLength(1);
    const worker = TestWorker.instances[0]!;
    worker.finish();
    expect(await first).toEqual(generateTexture("paint-matte", 8));
    expect(worker.postMessage).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(6000);
    expect(worker.terminate).not.toHaveBeenCalled(); // Still working on oak.
    worker.finish(); await second;
    vi.advanceTimersByTime(29999);
    expect(worker.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(worker.terminate).toHaveBeenCalledOnce();
    const next = pool.generate("paint-matte", 8);
    expect(TestWorker.instances).toHaveLength(2);
    TestWorker.instances[1]!.finish(); await next;
    pool.dispose(); vi.advanceTimersByTime(60000);
    expect(TestWorker.instances[1]!.terminate).toHaveBeenCalledOnce();
  });

  it("keeps a warm worker when another request arrives and cancels on disposal", async () => {
    vi.useFakeTimers(); vi.stubGlobal("Worker", TestWorker);
    const pool = new TexturePool();
    const first = pool.generate("paint-matte", 8);
    TestWorker.instances[0]!.finish(); await first;
    vi.advanceTimersByTime(25000);
    const pending = pool.generate("wood-oak", 8);
    const rejection = expect(pending).rejects.toThrow("disposed");
    vi.advanceTimersByTime(6000);
    expect(TestWorker.instances[0]!.terminate).not.toHaveBeenCalled();
    pool.dispose(); await rejection;
  });

  it("falls back to identical generated pixels after a worker fails", async () => {
    vi.stubGlobal("Worker", TestWorker);
    const pool = new TexturePool();
    const pending = pool.generate("paint-matte", 8);
    TestWorker.instances[0]!.onerror?.();
    expect(await pending).toEqual(generateTexture("paint-matte", 8));
    expect(TestWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
    pool.dispose();
  });
});
