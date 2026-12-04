import path from "node:path";
import type { Server as HttpServer } from "node:http";
import { WebSocketServer } from "ws";
import type { AgentEvent } from "../src/agent/contracts";
import { requestHostAllowed } from "../packages/engine/src/ai/daemon";
import type { HouseToolRunner } from "@hearth/ai-loop";
import { HearthAgentHost } from "../src/agent/host/agent-host";
import { ensureCodexHome, isolatedHearthCodexHome, resolveHearthCodexHome } from "../src/agent/host/codex-home";
import { attachAgentWebSocket } from "../src/agent/host/ws-server";
import type { AgentEndpoint, CodexStatus } from "../src/desktop/bridge";

export interface AgentRuntime extends AgentEndpoint {
  getStatus: () => CodexStatus;
  hasActiveTurn: () => boolean;
  hasPendingQuestion: () => boolean;
  /** Start ChatGPT after it was downloaded while the host was already up. */
  connectCodex: () => Promise<void>;
  interruptActiveTurn: () => Promise<boolean>;
  stop: () => Promise<void>;
}

export function agentUrl(port: number): string {
  return `ws://127.0.0.1:${port}/agent`;
}

/** Strip URLs so login chatter can be shown without pasting sign-in links. */
export function redactHttpUrls(text: string): string {
  return String(text ?? "").replace(/https?:\/\/[^\s<>"']+/gi, "a sign-in link");
}

function applyHostEvent(
  event: AgentEvent,
  status: CodexStatus,
  openExternal?: (url: string) => void | Promise<void>,
): CodexStatus {
  if (event.type === "host.ready") {
    return {
      installed: event.account.installed,
      authenticated: event.account.authenticated,
      authMethod: event.account.authMethod,
      plan: event.account.plan,
      message: event.account.message,
      partner: event.account.partner,
      partnerLabel: event.account.partnerLabel,
    };
  }
  if (event.type === "host.auth.changed") {
    return {
      ...status,
      authenticated: event.authenticated,
      authMethod: event.authMethod,
      // A new sign-in may be a different account; the next ready names its plan.
      plan: undefined,
    };
  }
  if (event.type === "host.login.pending" && event.authUrl) {
    void Promise.resolve(openExternal?.(event.authUrl)).catch(() => undefined);
  }
  return status;
}

function startPlaceholder(opts: {
  server: HttpServer;
  port: number;
  token: string;
  origins: readonly string[];
  status: CodexStatus;
}): AgentRuntime {
  const wss = new WebSocketServer({ noServer: true });
  const onUpgrade = (
    req: import("node:http").IncomingMessage,
    socket: import("node:stream").Duplex,
    head: Buffer,
  ) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/agent") return;
    if (!requestHostAllowed(req, { port: opts.port })) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const origin = req.headers.origin;
    if (origin && !opts.origins.includes(origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (url.searchParams.get("token") !== opts.token) {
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
    const frame = {
      seq: 1,
      event: {
        type: "host.ready",
        account: {
          installed: opts.status.installed,
          authenticated: opts.status.authenticated,
          authMethod: opts.status.authMethod ?? "none",
          message: opts.status.message ?? "Hearth is waiting for the design partner.",
        },
        models: [],
        activeTurn: null,
        version: "placeholder",
      } satisfies AgentEvent,
    };
    ws.send(JSON.stringify(frame));
  });
  return {
    url: agentUrl(opts.port),
    token: opts.token,
    getStatus: () => opts.status,
    hasActiveTurn: () => false,
    hasPendingQuestion: () => false,
    connectCodex: async () => undefined,
    interruptActiveTurn: async () => false,
    stop: async () => {
      opts.server.off("upgrade", onUpgrade);
      wss.close();
    },
  };
}

function safeStartError(err: unknown, token: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  return token ? raw.split(token).join("***") : raw;
}

export async function bootAgentHost(opts: {
  server: HttpServer;
  port: number;
  token: string;
  origins: readonly string[];
  /** Explicit override for tests. Omit in production so policy (machine ~/.codex) applies. */
  codexHome?: string;
  userDataDir: string;
  codexBin?: string;
  openExternal?: (url: string) => void | Promise<void>;
  onHost?: (host: HearthAgentHost) => void;
  onEvent?: (event: AgentEvent) => void;
  /** The house service of this process: it runs the tools of the turns it holds. */
  houseTools?: HouseToolRunner;
}): Promise<AgentRuntime> {
  const isolated = isolatedHearthCodexHome(opts.userDataDir);
  const home = resolveHearthCodexHome(opts.codexHome, isolated);
  process.env.CODEX_HOME = home;
  if (opts.codexHome) process.env.HEARTH_CODEX_HOME = home;
  ensureCodexHome(home);

  let status: CodexStatus = {
    installed: Boolean(opts.codexBin),
    authenticated: false,
    authMethod: "none",
  };

  try {
    const host = new HearthAgentHost({
      codexHome: opts.codexHome,
      userDataDir: opts.userDataDir,
      codexBin: opts.codexBin,
      mcp: { port: () => opts.port },
      // the desktop app keeps its journal in its own data folder, and the daemon in the state folder: no two hosts write one folder
      journalDir: path.join(opts.userDataDir, "journal"),
      houseTools: opts.houseTools,
      onEvent: (event) => {
        status = applyHostEvent(event, status, opts.openExternal);
        opts.onEvent?.(event);
      },
    });
    await host.start();
    opts.onHost?.(host);
    const wss = attachAgentWebSocket({
      server: opts.server,
      host,
      token: opts.token,
      origins: opts.origins,
    });
    return {
      url: agentUrl(opts.port),
      token: opts.token,
      getStatus: () => status,
      hasActiveTurn: () => host.hasActiveTurn(),
      hasPendingQuestion: () => host.hasPendingQuestion(),
      connectCodex: () => host.connectCodex(),
      interruptActiveTurn: () => host.interruptActiveTurn(),
      stop: async () => {
        await host.stop();
        wss.close();
      },
    };
  } catch (err) {
    console.error("Hearth design partner failed to start:", safeStartError(err, opts.token));
    return startPlaceholder({
      server: opts.server,
      port: opts.port,
      token: opts.token,
      origins: opts.origins,
      status,
    });
  }
}
