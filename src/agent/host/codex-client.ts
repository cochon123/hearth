import { spawnArgv, killProcessTree } from "@/cli/spawn-cli";
import readline from "node:readline";
import type { ChildProcess } from "node:child_process";

interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class CodexAppServerClient {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly notificationHandlers = new Map<string, Set<(params: unknown) => void>>();
  private readonly requestHandlers = new Map<
    string,
    (params: unknown, id: number | string) => Promise<unknown>
  >();
  private closed = false;

  constructor(readonly child: ChildProcess, private readonly jsonrpc = false) {
    const stdout = child.stdout;
    if (!stdout) throw new Error("codex app-server has no stdout");
    const rl = readline.createInterface({ input: stdout });
    rl.on("line", (line) => this.onLine(line));
    child.stderr?.on("data", (d: Buffer) => {
      const text = d.toString("utf8").trim();
      if (text) this.emitNotification("stderr", text);
    });
    child.stdin?.on("error", () => undefined);
    child.on("error", (error) => this.failAll(error));
    child.on("exit", (code, signal) => {
      this.failAll(new Error(`codex app-server exited (${code ?? signal ?? "unknown"})`));
    });
  }

  get isClosed(): boolean { return this.closed; }

  static spawn(bin: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv }): CodexAppServerClient {
    const child = spawnArgv(bin, args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: options.cwd,
      env: options.env,
    });
    return new CodexAppServerClient(child);
  }

  request<T = unknown>(method: string, params: unknown, timeoutMs = 30_000): Promise<T> {
    if (this.closed) return Promise.reject(new Error("codex app-server is closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => resolve(v as T),
        reject,
        timer,
      });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params: unknown): void {
    this.write({ method, params });
  }

  respond(id: number | string, result: unknown): void {
    this.write({ id, result });
  }

  respondError(id: number | string, error: JsonRpcError): void {
    this.write({ id, error });
  }

  onNotification(method: string, handler: (params: unknown) => void): () => void {
    const set = this.notificationHandlers.get(method) ?? new Set();
    set.add(handler);
    this.notificationHandlers.set(method, set);
    return () => {
      set.delete(handler);
    };
  }

  onServerRequest(
    method: string,
    handler: (params: unknown, id: number | string) => Promise<unknown>,
  ): () => void {
    this.requestHandlers.set(method, handler);
    return () => {
      if (this.requestHandlers.get(method) === handler) this.requestHandlers.delete(method);
    };
  }

  kill(): void {
    this.closed = true;
    this.failAll(new Error("codex app-server killed"));
    killProcessTree(this.child);
  }

  private emitNotification(method: string, params: unknown): void {
    const set = this.notificationHandlers.get(method);
    if (set) for (const handler of set) handler(params);
    const any = this.notificationHandlers.get("*");
    if (any) for (const handler of any) handler({ method, params });
  }

  private failAll(err: Error): void {
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this.pending.clear();
  }

  private write(msg: unknown): void {
    if (!this.child.stdin?.writable || this.child.killed) return;
    try {
      this.child.stdin.write(`${JSON.stringify(this.jsonrpc ? { jsonrpc: "2.0", ...(msg as object) } : msg)}\n`);
    } catch {
      /* closed */
    }
  }

  private onLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = msg.id;
    if (id !== undefined && msg.method === undefined) {
      const pending = this.pending.get(Number(id));
      if (!pending) return;
      this.pending.delete(Number(id));
      clearTimeout(pending.timer);
      if (msg.error) {
        const err = msg.error as JsonRpcError;
        pending.reject(new Error(err.message ?? JSON.stringify(msg.error)));
      } else {
        pending.resolve(msg.result);
      }
      return;
    }
    if (id !== undefined && typeof msg.method === "string") {
      const handler = this.requestHandlers.get(msg.method);
      if (!handler) {
        this.respondError(id as number, { code: -32601, message: `Unhandled ${msg.method}` });
        return;
      }
      void handler(msg.params, id as number | string)
        .then((result) => this.respond(id as number | string, result))
        .catch((err: unknown) =>
          this.respondError(id as number | string, {
            code: -32000,
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      return;
    }
    if (typeof msg.method === "string") {
      this.emitNotification(msg.method, msg.params);
    }
  }
}
