import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer, type WebSocket } from "ws";
import { agentCommandSchema } from "@hearth/ai-loop";
import type { AgentEvent, WireFromClient, WireFromHost } from "@/agent/contracts";
import { requestHostAllowed } from "@/ai/daemon";
import {
  authorizeDaemonRequest,
  extractBearerToken,
  headerValue,
} from "@/cli/daemon-access";
import type { HearthAgentHost } from "./agent-host";

const DELTA_COALESCE_MS = 30;

interface AgentWsAttachOptions {
  server: HttpServer;
  host: HearthAgentHost;
  token: string;
  origins: readonly string[];
}

interface ClientConn {
  ws: WebSocket;
  seq: number;
  deltaBuf: Map<string, { event: Extract<AgentEvent, { type: "item.delta" }>; timer: ReturnType<typeof setTimeout> }>;
}

export function attachAgentWebSocket(opts: AgentWsAttachOptions): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });
  const clients: ClientConn[] = [];

  const original = opts.host.onEvent.bind(opts.host);
  opts.host.onEvent = (event: AgentEvent) => {
    original(event);
    if (event.type !== "tool.call") broadcast(event);
  };

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const hostHeader = headerValue(req.headers.host);
    const address = opts.server.address();
    const listeningPort = typeof address === "object" && address ? address.port : undefined;
    if (!requestHostAllowed(req, { port: listeningPort })) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const url = new URL(req.url ?? "/", `http://${hostHeader}`);
    if (url.pathname !== "/agent") return;
    const origin = headerValue(req.headers.origin);
    const token = url.searchParams.get("token") ?? extractBearerToken(req.headers.authorization);
    const gate = authorizeDaemonRequest({
      origin,
      authorization: token ? `Bearer ${token}` : undefined,
      token: opts.token,
      allowedOrigins: opts.origins,
      route: "agent",
    });
    if (!gate.ok) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  };
  opts.server.on("upgrade", onUpgrade);

  wss.on("connection", (ws) => {
    const conn: ClientConn = { ws, seq: 0, deltaBuf: new Map() };
    clients.push(conn);
    ws.on("message", (data) => {
      void onClientMessage(String(data), opts.host, (reply) => send(conn, reply)).catch(() => undefined);
    });
    ws.on("close", () => {
      const idx = clients.indexOf(conn);
      if (idx >= 0) clients.splice(idx, 1);
      for (const buf of conn.deltaBuf.values()) clearTimeout(buf.timer);
      conn.deltaBuf.clear();
    });
  });

  function broadcast(event: AgentEvent): void {
    if (event.type === "item.delta") {
      for (const conn of clients) coalesceDelta(conn, event);
      return;
    }
    for (const conn of clients) send(conn, event);
  }

  function coalesceDelta(conn: ClientConn, event: Extract<AgentEvent, { type: "item.delta" }>): void {
    const key = `${event.threadId}\u0000${event.turnId}\u0000${event.itemId}\u0000${event.stream}`;
    const existing = conn.deltaBuf.get(key);
    if (existing) {
      existing.event = { ...existing.event, delta: existing.event.delta + event.delta };
      return;
    }
    const timer = setTimeout(() => {
      const buf = conn.deltaBuf.get(key);
      conn.deltaBuf.delete(key);
      if (buf) send(conn, buf.event);
    }, DELTA_COALESCE_MS);
    conn.deltaBuf.set(key, { event, timer });
  }

  function send(conn: ClientConn, event: AgentEvent): void {
    if (conn.ws.readyState !== conn.ws.OPEN) return;
    conn.seq += 1;
    const frame: WireFromHost = { seq: conn.seq, event };
    conn.ws.send(JSON.stringify(frame));
  }

  function detach(): void {
    opts.server.off("upgrade", onUpgrade);
    opts.host.onEvent = original;
    for (const conn of clients) {
      for (const buf of conn.deltaBuf.values()) clearTimeout(buf.timer);
      conn.deltaBuf.clear();
    }
  }

  const close = wss.close.bind(wss);
  wss.close = ((cb?: (err?: Error) => void) => {
    detach();
    close(cb);
  }) as typeof wss.close;

  return wss;
}

/** A window's page of a conversation's journal is for that window alone: it is answered here and never broadcast. */
const JOURNAL_PAGE_LIMIT = 500;

const BAD_REQUEST = "Hearth could not read that request. Reload this page and try again.";

/**
 * A window's message is a command only if it is one: the contract's schema decides. A tab from before an upgrade (it says
 * `codexThreadId`, which a command no longer carries) is answered with an error, and the turn it was starting is ended, so it is not
 * left waiting. Nothing a window sends can make the host throw out of here.
 */
async function onClientMessage(
  raw: string,
  host: HearthAgentHost,
  reply: (event: AgentEvent) => void,
): Promise<void> {
  let parsed: WireFromClient;
  try {
    parsed = JSON.parse(raw) as WireFromClient;
  } catch {
    return;
  }
  if (!parsed?.command) return;
  const checked = agentCommandSchema.safeParse(parsed.command);
  if (!checked.success) {
    const sent = parsed.command as unknown as Record<string, unknown>;
    const threadId = typeof sent.threadId === "string" && sent.threadId ? sent.threadId : undefined;
    const turnId = typeof sent.turnId === "string" && sent.turnId ? sent.turnId : undefined;
    reply({ type: "error", ...(threadId ? { threadId } : {}), ...(turnId ? { turnId } : {}), message: BAD_REQUEST, code: "badRequest", willRetry: false });
    if (sent.type === "turn.start" && threadId && turnId) {
      reply({ type: "turn.completed", threadId, turnId, status: "failed", durationMs: 0, error: { message: BAD_REQUEST, code: "badRequest" } });
    }
    return;
  }
  const command = checked.data;
  if (command.type === "tool.result") return;
  try {
    if (command.type === "journal.read") {
      const limit = Math.max(1, Math.min(command.limit ?? JOURNAL_PAGE_LIMIT, JOURNAL_PAGE_LIMIT));
      const page = await host.readJournal(command.threadId, { epoch: command.epoch, seq: Math.max(0, command.afterSeq) }, limit);
      reply({
        type: "journal.entries", requestId: command.requestId, threadId: command.threadId,
        entries: page.entries, epoch: page.epoch, lastSeq: page.lastSeq, more: page.more, reset: page.reset,
      });
      return;
    }
    await host.handle(command);
  } catch {
    reply({ type: "error", ..."threadId" in command ? { threadId: command.threadId } : {}, message: "Hearth could not do that. Try again.", code: "failed", willRetry: false });
  }
}

export function pairingLink(studioOrigin: string, token: string): string {
  const base = studioOrigin.replace(/\/+$/, "");
  return `${base}/?pair=${encodeURIComponent(token)}`;
}
