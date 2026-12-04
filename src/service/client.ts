/**
 * A window's side of the conversation with the house service: requests that get replies, and events that arrive when another window changes a house. Knows nothing of where the service runs.
 */
import type { AskMessage, HelloReply, HouseEvent, HouseOp, HouseRequests, ReplyMessage, RequestMessage, ServiceMessage } from "./protocol";
import type { ToolResult } from "@/agent/tools/result";
import type { HouseService } from "./house-service";

/** A way to carry messages to the service and back (a WebSocket, a message port, or the service itself in the same process). */
export interface Transport {
  send(message: ServiceMessage): void;
  onMessage(listener: (message: ServiceMessage) => void): void;
  onClose(listener: (reason: string) => void): void;
  close(): void;
}

/** What a window does when the service asks it for something that needs a screen. `signal` is aborted when the service no longer wants the answer. */
export type AskHandler = (ask: AskMessage, signal: AbortSignal) => Promise<ToolResult>;

export class HouseClient {
  private nextId = 0;
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private readonly eventListeners = new Set<(event: HouseEvent) => void>();
  private readonly closeListeners = new Set<(reason: string) => void>();
  private shut = false;
  private askHandler: AskHandler | null = null;
  private readonly asked = new Map<number, AbortController>();

  constructor(private readonly transport: Transport) {
    transport.onMessage((message) => {
      if (message.kind === "event") for (const listener of this.eventListeners) listener(message.event);
      else if (message.kind === "reply") this.settle(message);
      else if (message.kind === "ask") this.asking(message);
      else if (message.kind === "cancel") this.asked.get(message.id)?.abort();
    });
    transport.onClose((reason) => this.lost(reason));
  }

  get closed(): boolean {
    return this.shut;
  }

  request<K extends HouseOp>(op: K, args: HouseRequests[K]["req"]): Promise<HouseRequests[K]["res"]> {
    if (this.shut) return Promise.reject(new Error("The house service is not reachable."));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      try {
        this.transport.send({ kind: "request", id, op, args } as RequestMessage);
      } catch (error) {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error("The house service is not reachable."));
      }
    });
  }

  /** Answer the service's requests for the screen with this (or with none: they are then answered in words that this window cannot). */
  onAsk(handler: AskHandler | null): void {
    this.askHandler = handler;
  }

  private asking(ask: AskMessage): void {
    const handler = this.askHandler;
    const answer = (message: { ok: true; value: ToolResult } | { ok: false; message: string }) => {
      this.asked.delete(ask.id);
      if (this.shut) return;
      try {
        this.transport.send({ kind: "answer", id: ask.id, ...message });
      } catch {
        /* the service is gone: nothing is waiting */
      }
    };
    if (!handler) {
      answer({ ok: false, message: "This window cannot do that." });
      return;
    }
    const control = new AbortController();
    this.asked.set(ask.id, control);
    handler(ask, control.signal).then(
      (value) => answer({ ok: true, value }),
      (error: unknown) => answer({ ok: false, message: error instanceof Error ? error.message : "That could not be done." }),
    );
  }

  hello(): Promise<HelloReply> {
    return this.request("hello", {});
  }

  onEvent(listener: (event: HouseEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  onClose(listener: (reason: string) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  close(): void {
    if (this.shut) return;
    this.transport.close();
    this.lost("closed");
  }

  private settle(message: ReplyMessage): void {
    const waiting = this.pending.get(message.id);
    if (!waiting) return;
    this.pending.delete(message.id);
    if (message.ok) waiting.resolve(message.value);
    else waiting.reject(new Error(message.message));
  }

  private lost(reason: string): void {
    if (this.shut) return;
    this.shut = true;
    for (const control of this.asked.values()) control.abort();
    this.asked.clear();
    for (const waiting of this.pending.values()) waiting.reject(new Error("The house service went away."));
    this.pending.clear();
    for (const listener of this.closeListeners) listener(reason);
  }
}

/** The service in the same process: for tests, and for a page with nowhere to run a worker. Messages cross as structured copies, as they do between processes. */
export function inProcessTransport(service: HouseService): Transport {
  let onMessage: ((message: ServiceMessage) => void) | null = null;
  let onClose: ((reason: string) => void) | null = null;
  function copy<T>(value: T): T {
    return typeof structuredClone === "function" ? structuredClone(value) : (JSON.parse(JSON.stringify(value)) as T);
  }
  const link = service.attach((message) => queueMicrotask(() => onMessage?.(copy(message))));
  return {
    send: (message) => queueMicrotask(() => link.receive(copy(message))),
    onMessage: (listener) => { onMessage = listener; },
    onClose: (listener) => { onClose = listener; },
    close: () => { link.close(); onClose?.("closed"); },
  };
}

/** A WebSocket to the desktop app or the daemon (`ws://host:port/house?token=...`). Resolves once it is open. */
export function webSocketTransport(url: string, timeoutMs = 4000): Promise<Transport> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("The house service did not answer."));
    }, timeoutMs);
    let onMessage: ((message: ServiceMessage) => void) | null = null;
    let onClose: ((reason: string) => void) | null = null;
    socket.addEventListener("open", () => {
      clearTimeout(timer);
      resolve({
        send: (message) => socket.send(JSON.stringify(message)),
        onMessage: (listener) => { onMessage = listener; },
        onClose: (listener) => { onClose = listener; },
        close: () => socket.close(),
      });
    });
    socket.addEventListener("message", (event) => {
      try {
        onMessage?.(JSON.parse(String(event.data)) as ServiceMessage);
      } catch {
        /* not a message */
      }
    });
    socket.addEventListener("close", () => {
      clearTimeout(timer);
      onClose?.("closed");
      reject(new Error("The house service is not reachable."));
    });
    socket.addEventListener("error", () => {
      /* the close that follows says it */
    });
  });
}

/** The worker confirms the daemon’s saved receipt before retiring its own writable copy. */
export async function confirmBrowserMove(daemon: string | undefined, receipt: import("./house-handoff").MoveReceipt): Promise<boolean> {
  if (!daemon) return false;
  const address = new URL(daemon);
  if (!["ws:", "wss:"].includes(address.protocol) || address.pathname !== "/house") return false;
  const client = new HouseClient(await webSocketTransport(address.toString()));
  const timer = setTimeout(() => client.close(), 4_000);
  try {
    return await client.request("moveConfirm", receipt);
  } finally {
    clearTimeout(timer);
    client.close();
  }
}

/**
 * A message port (to a worker): messages are copied by the port itself. A port says nothing when the worker behind it dies (its script failed to load, it crashed), so `watch` is what to listen to
 * for that (the worker object): without it a request would wait for ever and the window would go on saying all was kept.
 */
export function messagePortTransport(
  port: Pick<MessagePort, "postMessage" | "start" | "close"> & { onmessage: ((event: MessageEvent) => void) | null },
  watch?: { addEventListener(type: string, listener: () => void): void },
): Transport {
  let onMessage: ((message: ServiceMessage) => void) | null = null;
  let onClose: ((reason: string) => void) | null = null;
  port.onmessage = (event) => onMessage?.(event.data as ServiceMessage);
  for (const type of ["error", "messageerror"]) watch?.addEventListener(type, () => onClose?.("The helper that keeps this browser's houses stopped."));
  port.start();
  return {
    send: (message) => port.postMessage(message),
    onMessage: (listener) => { onMessage = listener; },
    onClose: (listener) => { onClose = listener; },
    close: () => {
      port.close();
      onClose?.("closed");
    },
  };
}
