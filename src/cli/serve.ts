import http from "node:http";
import path from "node:path";
import {
  HEARTH_DAEMON_HOST,
  HEARTH_DAEMON_PORT,
  daemonTokenFromEnv,
  requestHostAllowed,
  studioOriginsFromEnv,
} from "@/ai/daemon";
import {
  authorizeDaemonRequest,
  corsHeadersFor,
  DAEMON_MAX_BODY_BYTES,
  exactAllowedOrigin,
  extractBearerToken,
  headerValue,
  readContentLength,
  type DaemonRoute,
} from "./daemon-access";
import { generateDaemonToken, writeDaemonSession } from "./daemon-session";
import { getCodexStatusForBin, resolveCodexExecutable } from "@/desktop/codex";
import { ansi } from "./ansi";
import { HearthAgentHost } from "@/agent/host/agent-host";
import { hearthStateDir } from "@/agent/host/codex-home";
import { applyAccountSettings, statusFromAccount, toAccountSettings } from "@/agent/host/account-settings";
import { handleMcpJsonRpc, mcpRefusal, parseJsonRpcBody } from "@/agent/host/mcp-jsonrpc";
import { attachAgentWebSocket, pairingLink } from "@/agent/host/ws-server";
import type { HouseService } from "@/service/house-service";
import { attachHouseWebSocket } from "@/service/hosts/ws-host";

interface DaemonSettings {
  port?: number;
  host?: string;
  token?: string;
  origins?: readonly string[];
  maxBodyBytes?: number;
  silent?: boolean;
  persistSession?: boolean;
  /** Start the agent WebSocket host. Default true. Tests may disable. */
  agent?: boolean;
}

type DaemonOptions = DaemonSettings & (
  | { houses: HouseService; withoutHousesForTests?: never }
  | { houses?: never; withoutHousesForTests: true }
);

export interface StartedDaemon {
  server: http.Server;
  port: number;
  token: string;
  origins: string[];
  setAgentHost?: (host: HearthAgentHost | undefined) => void;
}

function routeFor(method: string | undefined, pathname: string): DaemonRoute {
  if (method === "OPTIONS") return "health";
  if (method === "GET" && pathname === "/health") return "health";
  if (method === "GET" && pathname === "/codex/status") return "status";
  if ((method === "GET" || method === "POST") && pathname === "/codex/account") return "account";
  if (method === "POST" && pathname === "/mcp") return "mcp";
  return "other";
}

function applyHeaders(res: http.ServerResponse, headers: Record<string, string>): void {
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
}

function readBody(req: http.IncomingMessage, maxBytes: number): Promise<string> {
  const declared = readContentLength(req.headers);
  if (declared !== undefined && declared > maxBytes) {
    return Promise.reject(Object.assign(new Error("Request body too large."), { status: 413 }));
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (c: Buffer) => {
      size += c.byteLength;
      if (size > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error("Request body too large."), { status: 413 }));
        return;
      }
      chunks.push(Buffer.from(c));
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent) return;
  const json = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(json);
}

export function listenDaemon(opts: DaemonOptions): StartedDaemon {
  const port = opts.port ?? HEARTH_DAEMON_PORT;
  const host = opts.host ?? HEARTH_DAEMON_HOST;
  const origins = [...(opts.origins ?? studioOriginsFromEnv())];
  const token = opts.token ?? daemonTokenFromEnv() ?? generateDaemonToken();
  const maxBodyBytes = opts.maxBodyBytes ?? DAEMON_MAX_BODY_BYTES;
  let currentHost: HearthAgentHost | undefined;
  let restartAgent: (() => Promise<void>) | undefined;

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}:${port}`);
    const originHeader = headerValue(req.headers.origin);
    // Before anything else, so a rebound name gets no CORS headers, no health, no token check timing.
    if (!requestHostAllowed(req, { port: started.port })) {
      send(res, 403, { error: "Host is not allowed." });
      return;
    }
    const route = routeFor(req.method, url.pathname);
    const gate = authorizeDaemonRequest({
      origin: originHeader,
      authorization: req.headers.authorization,
      token,
      allowedOrigins: origins,
      route,
    });

    if (!gate.ok) {
      const reflect = exactAllowedOrigin(originHeader, origins);
      applyHeaders(res, corsHeadersFor(reflect));
      send(res, gate.status, { error: gate.error });
      return;
    }

    applyHeaders(res, corsHeadersFor(gate.origin));

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      send(res, 200, {
        ok: true,
        port,
        auth: "bearer",
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/codex/status") {
      void statusFromAccount().then((fromAccount) => send(res, 200, fromAccount), (err: unknown) => {
        void getCodexStatusForBin(resolveCodexExecutable()).then((status) => {
          send(res, 200, {
            installed: status.installed,
            authenticated: status.authenticated,
            authMethod: status.authMethod ?? "none",
            message: status.message,
          });
        }).catch((inner) => {
          send(res, 500, {
            error: (err instanceof Error ? err.message : "status failed") ||
              (inner instanceof Error ? inner.message : "codex status failed"),
          });
        });
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/codex/account") {
      void toAccountSettings().then(
        (settings) => send(res, 200, settings),
        (err: unknown) => send(res, 500, { error: err instanceof Error ? err.message : "Could not read account." }),
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/codex/account") {
      void (async () => {
        try {
          const raw = await readBody(req, maxBodyBytes);
          let body: { mode?: "machine" | "hearth"; provider?: string } = {};
          if (raw.trim()) {
            try {
              body = JSON.parse(raw) as typeof body;
            } catch {
              send(res, 400, { error: "Request body must be JSON." });
              return;
            }
          }
          const settings = await applyAccountSettings(body);
          await restartAgent?.();
          send(res, 200, settings);
        } catch (err) {
          send(res, 500, { error: err instanceof Error ? err.message : "Could not update account." });
        }
      })();
      return;
    }

    if (req.method === "POST" && url.pathname === "/mcp") {
      // What a design partner's program reaches the house tools with is a grant for one conversation and turn, not the daemon's token: it is checked here, before anything is read, and again at every call.
      const host = currentHost;
      const grant = host?.authorizeTools(extractBearerToken(req.headers.authorization)) ?? null;
      if (!host || !grant) {
        // (refused with the request's own id, so that the program that asked is answered at once and does not wait out its timeout)
        void readBody(req, maxBodyBytes).catch(() => undefined).then((raw) => {
          if (!host) send(res, 503, mcpRefusal(raw, "Hearth is not ready to run that yet. Try again in a moment."));
          else send(res, 401, mcpRefusal(raw, "That is not allowed: this request has ended, or was not made for it."));
        });
        return;
      }
      void (async () => {
        try {
          const raw = await readBody(req, maxBodyBytes);
          const messages = parseJsonRpcBody(raw);
          const replies = [];
          for (const message of messages) {
            const reply = await handleMcpJsonRpc(message, (name, args) => host.invokeHouseTool(name, args, grant), {
              visualReview: host.visualReviewAvailable(),
            });
            if (reply) replies.push(reply);
          }
          send(res, 200, replies.length === 1 ? replies[0] : replies);
        } catch (err) {
          send(res, 400, mcpRefusal(undefined, err instanceof Error && /too large/i.test(err.message) ? "That request was too large." : "Hearth could not read that request."));
        }
      })();
      return;
    }

    send(res, 404, { error: "Not found" });
  });

  const started: StartedDaemon = {
    server,
    port,
    token,
    origins,
    setAgentHost: (host) => {
      currentHost = host;
    },
  };

  if (opts.agent !== false) {
    const boot = async () => {
      if (currentHost) {
        await currentHost.stop();
        currentHost = undefined;
      }
      const agentHost = new HearthAgentHost({
        mcp: { port: () => started.port },
        journalDir: path.join(hearthStateDir(), "journal"),
        houseTools: opts.houses?.houseTools,
      });
      const wss = attachAgentWebSocket({ server, host: agentHost, token, origins });
      currentHost = agentHost;
      await agentHost.start();
      return wss;
    };
    let agentWss: ReturnType<typeof attachAgentWebSocket> | undefined;
    restartAgent = async () => {
      agentWss?.close();
      agentWss = undefined;
      agentWss = await boot();
    };
    void restartAgent();
    server.on("close", () => {
      void currentHost?.stop();
    });
  }

  if (opts.houses) {
    const houseSocket = attachHouseWebSocket({ server, service: opts.houses, token, origins });
    // (a server does not finish closing while a socket upgraded from it is open: the windows are let go first, and they reconnect when the service is back)
    const closeServer = server.close.bind(server);
    server.close = ((cb?: (err?: Error) => void) => {
      houseSocket.close();
      return closeServer(cb);
    }) as typeof server.close;
    server.on("close", () => {
      void opts.houses?.flush();
    });
  }

  server.listen(port, host, () => {
    const addr = server.address();
    if (typeof addr === "object" && addr) started.port = addr.port;
    if (!opts.silent) {
      process.stdout.write(
        `${ansi.gold("Hearth daemon")} listening on http://${host}:${started.port}\n` +
          `${ansi.dim("GET /health  GET /codex/status  WS /agent")}\n` +
          `${ansi.dim(`Allowed origins: ${origins.join(", ")}`)}\n` +
          `${ansi.gold("Open Hearth")} ${pairingLink("http://127.0.0.1:4711", token)}\n` +
          `${ansi.dim("Keep this window open. Pairing is only for this machine.")}\n`,
      );
    }
    if (opts.persistSession !== false) {
      writeDaemonSession({ token, port: started.port, origins });
    }
  });

  return started;
}

export function waitForDaemon(started: StartedDaemon): Promise<StartedDaemon> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (err) {
        reject(err);
        return;
      }
      const addr = started.server.address();
      if (typeof addr === "object" && addr) started.port = addr.port;
      resolve(started);
    };
    started.server.once("listening", () => done());
    started.server.once("error", (err: Error) => done(err));
    if (started.server.listening) done();
  });
}
