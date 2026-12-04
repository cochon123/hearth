import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import zlib from "node:zlib";
import { studioOriginsFromEnv } from "@/ai/daemon";
import { handleStudioApi } from "./api";
import { STUDIO_PAGES } from "./pages";

/**
 * The scheme a page was reached by. Node only ever sees plain HTTP behind a TLS-terminating proxy, so the scheme comes from what the owner configured (`HEARTH_STUDIO_ORIGIN` names
 * the public addresses, with their schemes), never from a header the request carries: the same-origin check on an upload compares scheme, host and port.
 */
function publicScheme(host: string | undefined): "http" | "https" {
  const wanted = host?.toLowerCase();
  if (!wanted) return "http";
  for (const origin of studioOriginsFromEnv()) {
    try {
      const url = new URL(origin);
      if (url.host.toLowerCase() === wanted && url.protocol === "https:") return "https";
    } catch {
      /* not a URL */
    }
  }
  return "http";
}

/**
 * The request's body as a web stream. Cancelling it drops what is left of the upload but keeps the connection (Node's own `Readable.toWeb` would destroy the socket, and a client that
 * reuses the connection for its next request would wait on a socket that is gone).
 */
function bodyOf(req: http.IncomingMessage): ReadableStream<Uint8Array> {
  let done = false;
  const onData = (chunk: Buffer) => {
    controllerOf?.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    if ((controllerOf?.desiredSize ?? 1) <= 0) req.pause();
  };
  let controllerOf: ReadableStreamDefaultController<Uint8Array> | undefined;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controllerOf = controller;
      req.on("data", onData);
      req.once("end", () => { if (!done) { done = true; controller.close(); } });
      req.once("error", (error) => { if (!done) { done = true; controller.error(error); } });
    },
    pull() {
      req.resume();
    },
    cancel() {
      done = true;
      req.off("data", onData);
      req.resume();
    },
  });
}

/** A Node request as a web `Request`, so the handlers can be plain `(Request) => Response` functions. */
export function requestFromNode(req: http.IncomingMessage): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else headers.set(name, value);
  }
  const url = `${publicScheme(req.headers.host)}://${req.headers.host ?? "127.0.0.1"}${req.url ?? "/"}`;
  const method = req.method ?? "GET";
  const body = method === "GET" || method === "HEAD" ? undefined : bodyOf(req);
  return new Request(url, { method, headers, body, ...(body ? { duplex: "half" } : {}) } as RequestInit);
}

export async function sendResponse(res: http.ServerResponse, response: Response, head = false): Promise<void> {
  const headers: Record<string, string | string[]> = {};
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value;
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  res.writeHead(response.status, headers);
  if (head || !response.body) {
    res.end();
    return;
  }
  const stream = Readable.fromWeb(response.body as unknown as NodeReadableStream);
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

/** Answer the studio's API for a Node request. `false` when the request is not for it. */
export async function serveStudioApi(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
  const path = (req.url ?? "/").split("?")[0] ?? "/";
  if (path !== "/api" && !path.startsWith("/api/")) return false;
  try {
    const request = requestFromNode(req);
    const response = await handleStudioApi(request);
    if (!response) return false;
    await sendResponse(res, response);
    // A route that turned the request away has not read its body (a refused upload): drop the rest, or the connection stays stuck on it and the next request on it waits.
    res.once("close", () => {
      void request.body?.cancel().catch(() => undefined);
      req.resume();
    });
  } catch (error) {
    console.error("[studio] API request failed", error);
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify({ error: "Something went wrong." }));
  }
  return true;
}

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
};

function fileIn(dist: string, pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes("\0")) return undefined;
  const target = path.resolve(dist, "." + path.posix.normalize("/" + decoded));
  const root = path.resolve(dist);
  if (target !== root && !target.startsWith(root + path.sep)) return undefined;
  try {
    return fs.statSync(target).isFile() ? target : undefined;
  } catch {
    return undefined;
  }
}

const COMPRESSIBLE = /^(?:text\/|application\/(?:json|x-ndjson|javascript|wasm)|image\/svg)/;
/** Compressed copies of the built files, made the first time they are asked for: the build never changes under a running server. */
const compressed = new Map<string, Promise<Buffer>>();

function compress(file: string, encoding: "br" | "gzip", mtime: number): Promise<Buffer> {
  const key = `${encoding}:${file}:${mtime}`;
  let made = compressed.get(key);
  if (!made) {
    made = new Promise<Buffer>((resolve, reject) => {
      fs.readFile(file, (error, bytes) => {
        if (error) return reject(error);
        const done = (problem: Error | null, out: Buffer) => (problem ? reject(problem) : resolve(out));
        if (encoding === "br") zlib.brotliCompress(bytes, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }, done);
        else zlib.gzip(bytes, { level: 6 }, done);
      });
    });
    compressed.set(key, made);
    made.catch(() => compressed.delete(key));
  }
  return made;
}

function encodingFor(accept: string | string[] | undefined): "br" | "gzip" | undefined {
  const quality = new Map<string, number>();
  for (const part of String(Array.isArray(accept) ? accept.join(",") : accept ?? "").toLowerCase().split(",")) {
    const [name, ...params] = part.trim().split(";");
    if (!name) continue;
    const q = params.map((p) => /^\s*q=([0-9.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
    quality.set(name.trim(), q === undefined ? 1 : Number(q));
  }
  const takes = (name: string) => (quality.get(name) ?? 0) > 0;
  // (a browser only offers br over https; over loopback http it is gzip)
  if (takes("br")) return "br";
  if (takes("gzip")) return "gzip";
  return undefined;
}

async function sendFile(req: http.IncomingMessage, res: http.ServerResponse, file: string, immutable: boolean): Promise<void> {
  const stat = fs.statSync(file);
  const type = TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const headers: http.OutgoingHttpHeaders = {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    // Built assets carry a hash of their content in their name, so they never change under it; the page that names them must always be asked for again.
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
  };
  const encoding = COMPRESSIBLE.test(type) && stat.size > 1024 ? encodingFor(req.headers["accept-encoding"]) : undefined;
  if (COMPRESSIBLE.test(type)) headers.Vary = "Accept-Encoding";
  if (encoding) {
    const body = await compress(file, encoding, stat.mtimeMs);
    res.writeHead(200, { ...headers, "Content-Encoding": encoding, "Content-Length": body.length });
    res.end(req.method === "HEAD" ? undefined : body);
    return;
  }
  res.writeHead(200, { ...headers, "Content-Length": stat.size });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  const stream = fs.createReadStream(file);
  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);
}

/**
 * The built studio (`dist/studio`) and its API on one port. A path that is a file is served as it is (compressed for a browser that takes it). The studio's own pages (`STUDIO_PAGES`) answer
 * with its index, a trailing slash on one is sent to the page without it, and anything else that is not a file is a 404.
 */
export function studioRequestListener(options: { dist: string }): http.RequestListener {
  const index = path.join(options.dist, "index.html");
  return (req, res) => {
    void (async () => {
      if (await serveStudioApi(req, res)) return;
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { Allow: "GET, HEAD" });
        res.end();
        return;
      }
      const { pathname, search } = new URL(req.url ?? "/", "http://studio.invalid");
      const file = fileIn(options.dist, pathname);
      if (file) {
        await sendFile(req, res, file, /(^|[\\/])assets[\\/]/.test(path.relative(options.dist, file)));
        return;
      }
      if (pathname.length > 1 && pathname.endsWith("/") && STUDIO_PAGES.includes(pathname.replace(/\/+$/, ""))) {
        res.writeHead(308, { Location: pathname.replace(/\/+$/, "") + search, "Cache-Control": "no-cache" });
        res.end();
        return;
      }
      if (STUDIO_PAGES.includes(pathname) && fs.existsSync(index)) {
        await sendFile(req, res, index, false);
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : "Not found");
    })().catch((error) => {
      console.error("[studio] request failed", error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  };
}

export interface StartedStudio {
  server: http.Server;
  port: number;
  origin: string;
}

export function startStudioServer(options: { dist: string; port: number; host?: string }): Promise<StartedStudio> {
  const host = options.host ?? "127.0.0.1";
  const server = http.createServer(studioRequestListener({ dist: options.dist }));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, host, () => {
      server.off("error", reject);
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : options.port;
      resolve({ server, port, origin: `http://${host}:${port}` });
    });
  });
}
