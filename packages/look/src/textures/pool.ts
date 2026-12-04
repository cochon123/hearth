import type { LookId } from "../ids";
import { generateTextureChunked, type GeneratedTexture } from "./generators";
import type { TextureRequest, TextureResponse } from "./texture.worker";
import { textureResources } from "../resources";

const IDLE_MS = 30_000;

interface Job {
  id: number; look: LookId; size: number;
  resolve: (data: GeneratedTexture) => void;
  reject: (cause: Error) => void;
}
interface Slot { worker: Worker; job?: Job }

/** A bounded pool lets large maps cook without competing with camera input. */
export class TexturePool {
  private slots: Slot[] = [];
  private queue: Job[] = [];
  private nextId = 0;
  private disposed = false;
  private fallback = typeof Worker === "undefined";
  private activeFallback = 0;
  private idleTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly count = textureResources().textureWorkers;

  generate(look: LookId, size: number): Promise<GeneratedTexture> {
    if (this.disposed) return Promise.reject(new Error("Texture pool has been disposed"));
    clearTimeout(this.idleTimer);
    return new Promise((resolve, reject) => {
      this.queue.push({ id: ++this.nextId, look, size, resolve, reject });
      this.pump();
    });
  }

  private startWorker(): Slot {
    // Fixed URL follows Hearth's studio-analysis worker and local Turbopack docs.
    const worker = new Worker(new URL("./texture.worker.ts", import.meta.url), { type: "module" });
    const slot: Slot = { worker };
    worker.onmessage = ({ data }: MessageEvent<TextureResponse>) => {
      if (data.id !== slot.job?.id) return;
      const job = slot.job;
      slot.job = undefined;
      if ("data" in data) job.resolve(data.data);
      else job.reject(new Error(data.error));
      this.pump();
    };
    const fail = () => {
      // A blocked worker/CSP should degrade gracefully, with short yielded jobs.
      this.fallback = true;
      for (const current of this.slots) {
        current.worker.terminate();
        if (current.job) this.queue.unshift(current.job);
      }
      this.slots = [];
      this.pump();
    };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    return slot;
  }

  private pump(): void {
    if (this.disposed) return;
    if (!this.fallback) {
      try {
        const busy = this.slots.filter((slot) => slot.job).length;
        while (this.slots.length < Math.min(this.count, busy + this.queue.length)) this.slots.push(this.startWorker());
        for (const slot of this.slots) {
          if (slot.job) continue;
          const job = this.queue.shift();
          if (!job) break;
          slot.job = job;
          slot.worker.postMessage({ id: job.id, look: job.look, size: job.size } satisfies TextureRequest);
        }
        if (!this.queue.length && this.slots.every((slot) => !slot.job)) {
          clearTimeout(this.idleTimer);
          this.idleTimer = setTimeout(() => {
            for (const slot of this.slots) slot.worker.terminate();
            this.slots = [];
          }, IDLE_MS);
        }
        return;
      } catch {
        this.fallback = true;
        for (const slot of this.slots) { slot.worker.terminate(); if (slot.job) this.queue.unshift(slot.job); }
        this.slots = [];
      }
    }
    while (this.activeFallback < Math.min(2, this.count) && this.queue.length) {
      const job = this.queue.shift()!;
      this.activeFallback++;
      void generateTextureChunked(job.look, job.size).then((data) => {
        if (this.disposed) job.reject(new Error("Texture pool has been disposed"));
        else job.resolve(data);
      }, job.reject).finally(() => { this.activeFallback--; this.pump(); });
    }
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.idleTimer);
    for (const slot of this.slots) { slot.worker.terminate(); slot.job?.reject(new Error("Texture pool has been disposed")); }
    for (const job of this.queue) job.reject(new Error("Texture pool has been disposed"));
    this.slots = []; this.queue = [];
  }
}
