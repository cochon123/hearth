/**
 * The house service on a WebSocket, for the hosts that are a Node process with an HTTP server (the desktop app's main process, the daemon). Same door, same token, same allowed origins and Host
 * check as the agent's socket; the path is `/house`.
 */
import type { IncomingMessage, Server as HttpServer } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import { requestHostAllowed } from "@/ai/daemon";
import { authorizeDaemonRequest, extractBearerToken, headerValue } from "@/cli/daemon-access";
import type { HouseService } from "../house-service";
import type { ServiceMessage } from "../protocol";

export interface HouseWsOptions {
  server: HttpServer;
  service: HouseService;
  token: string;
  origins: readonly string[];
}

export function attachHouseWebSocket(opts: HouseWsOptions): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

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
    if (url.pathname !== "/house") return;
    const token = url.searchParams.get("token") ?? extractBearerToken(req.headers.authorization);
    const gate = authorizeDaemonRequest({
      origin: headerValue(req.headers.origin),
      authorization: token ? `Bearer ${token}` : undefined,
      token: opts.token,
      allowedOrigins: opts.origins,
      route: "house",
    });
    if (!gate.ok) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
  };
  opts.server.on("upgrade", onUpgrade);

  wss.on("connection", (ws) => {
    const link = opts.service.attach((message: ServiceMessage) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
    });
    ws.on("message", (data) => {
      try {
        link.receive(JSON.parse(String(data)) as ServiceMessage);
      } catch {
        /* not a message: ignored, as the agent's socket ignores what it cannot read */
      }
    });
    ws.on("close", () => link.close());
    ws.on("error", () => link.close());
  });

  const close = wss.close.bind(wss);
  wss.close = ((cb?: (err?: Error) => void) => {
    opts.server.off("upgrade", onUpgrade);
    for (const ws of wss.clients) ws.close();
    close(cb);
  }) as typeof wss.close;
  return wss;
}
