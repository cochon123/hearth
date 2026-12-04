import fs from "node:fs";
import http from "node:http";
import zlib from "node:zlib";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startStudioServer, type StartedStudio } from "./node";

vi.mock("@/ai/tailscale-hosts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ai/tailscale-hosts")>()),
  ownTailscaleHosts: async () => [],
}));

let dist: string;
let attachments: string;
let studio: StartedStudio;
const saved: Record<string, string | undefined> = {};

beforeAll(async () => {
  dist = fs.mkdtempSync(path.join(os.tmpdir(), "studio-dist-"));
  attachments = fs.mkdtempSync(path.join(os.tmpdir(), "studio-attachments-"));
  fs.mkdirSync(path.join(dist, "assets"));
  fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html><title>Hearth</title>");
  fs.writeFileSync(path.join(dist, "assets", "app-abc123.js"), "console.log('hi')");
  fs.writeFileSync(path.join(dist, "assets", "big-def456.js"), "export const x = 'studio';\n".repeat(400));
  fs.writeFileSync(path.join(dist, "hearth-logo.png"), "png");
  fs.writeFileSync(path.join(path.dirname(dist), "outside-secret.txt"), "secret");
  for (const key of ["HEARTH_ATTACHMENT_DIR", "HEARTH_DAEMON_TOKEN", "HEARTH_DAEMON_PORT", "HEARTH_STUDIO_ORIGIN"]) saved[key] = process.env[key];
  process.env.HEARTH_ATTACHMENT_DIR = attachments;
  process.env.HEARTH_DAEMON_TOKEN = "session-token";
  process.env.HEARTH_DAEMON_PORT = "4812";
  studio = await startStudioServer({ dist, port: 0 });
  process.env.HEARTH_STUDIO_ORIGIN = studio.origin;
});

afterAll(async () => {
  await new Promise<void>((resolve) => studio.server.close(() => resolve()));
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  fs.rmSync(dist, { recursive: true, force: true });
  fs.rmSync(attachments, { recursive: true, force: true });
  fs.rmSync(path.join(path.dirname(dist), "outside-secret.txt"), { force: true });
});

/** A request with a Host of its own choosing (fetch will not set one). */
function raw(pathname: string, host: string, method = "GET", headers: Record<string, string> = {}, send?: (req: http.ClientRequest) => void): Promise<{ status: number; body: string; bytes: Buffer; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: studio.port, path: pathname, method, headers: { host, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString(), bytes: Buffer.concat(chunks), headers: res.headers }));
    });
    req.on("error", reject);
    if (send) send(req);
    else req.end();
  });
}

describe("the studio server", () => {
  it("serves the built page for the studio's own pages", async () => {
    for (const route of ["/", "/print"]) {
      const response = await fetch(`${studio.origin}${route}`);
      expect(response.status, route).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(response.headers.get("cache-control")).toBe("no-cache");
      expect(await response.text()).toContain("<title>Hearth</title>");
    }
  });

  it("sends a trailing slash on a page to the page without it, and says 404 to a path that is no page and no file", async () => {
    const moved = await fetch(`${studio.origin}/print/?a=1`, { redirect: "manual" });
    expect(moved.status).toBe(308);
    expect(moved.headers.get("location")).toBe("/print?a=1");
    for (const route of ["/anything/at/all", "/printer", "/api-docs", "/favicon.ico"]) expect((await fetch(`${studio.origin}${route}`)).status, route).toBe(404);
  });

  it("compresses what a browser takes compressed, and sends the rest as it is", async () => {
    const plain = fs.readFileSync(path.join(dist, "assets", "big-def456.js"));
    const gzip = await raw("/assets/big-def456.js", `127.0.0.1:${studio.port}`, "GET", { "accept-encoding": "gzip, deflate" });
    expect(gzip.headers["content-encoding"]).toBe("gzip");
    expect(gzip.headers.vary).toContain("Accept-Encoding");
    expect(Number(gzip.headers["content-length"])).toBe(gzip.bytes.length);
    expect(gzip.bytes.length).toBeLessThan(plain.length / 4);
    expect(zlib.gunzipSync(gzip.bytes).equals(plain)).toBe(true);
    const brotli = await raw("/assets/big-def456.js", `127.0.0.1:${studio.port}`, "GET", { "accept-encoding": "br, gzip" });
    expect(brotli.headers["content-encoding"]).toBe("br");
    expect(zlib.brotliDecompressSync(brotli.bytes).equals(plain)).toBe(true);
    const identity = await raw("/assets/big-def456.js", `127.0.0.1:${studio.port}`, "GET", { "accept-encoding": "gzip;q=0" });
    expect(identity.headers["content-encoding"]).toBeUndefined();
    expect(identity.bytes.equals(plain)).toBe(true);
    const tiny = await raw("/assets/app-abc123.js", `127.0.0.1:${studio.port}`, "GET", { "accept-encoding": "gzip" });
    expect(tiny.headers["content-encoding"]).toBeUndefined();
    const png = await raw("/hearth-logo.png", `127.0.0.1:${studio.port}`, "GET", { "accept-encoding": "gzip" });
    expect(png.headers["content-encoding"]).toBeUndefined();
    const head = await raw("/assets/big-def456.js", `127.0.0.1:${studio.port}`, "HEAD", { "accept-encoding": "gzip" });
    expect(head.headers["content-encoding"]).toBe("gzip");
    expect(head.bytes.length).toBe(0);
  });

  it("serves hashed assets for good, other files fresh, and says 404 to a missing file", async () => {
    const asset = await fetch(`${studio.origin}/assets/app-abc123.js`);
    expect(asset.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(asset.headers.get("cache-control")).toContain("immutable");
    expect(await asset.text()).toBe("console.log('hi')");
    const logo = await fetch(`${studio.origin}/hearth-logo.png`);
    expect(logo.headers.get("content-type")).toBe("image/png");
    expect(logo.headers.get("cache-control")).toBe("no-cache");
    expect((await fetch(`${studio.origin}/assets/missing.js`)).status).toBe(404);
    expect((await fetch(`${studio.origin}/favicon.ico`)).status).toBe(404);
  });

  it("answers HEAD without a body and refuses writes to pages", async () => {
    const head = await fetch(`${studio.origin}/`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    const post = await fetch(`${studio.origin}/`, { method: "POST", body: "x" });
    expect(post.status).toBe(405);
  });

  it("never serves a file outside the built studio", async () => {
    const name = path.basename(dist);
    for (const attempt of ["/../outside-secret.txt", "/%2e%2e/outside-secret.txt", "/assets/../../outside-secret.txt", `/..%2f${name}-x/index.html`, "/%00"]) {
      const response = await raw(attempt, `127.0.0.1:${studio.port}`);
      expect(response.body, attempt).not.toContain("secret");
    }
  });

  it("hands the local design service to a page on its own address, and to nothing else", async () => {
    const ok = await fetch(`${studio.origin}/api/local-agent`);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ available: true, url: "ws://127.0.0.1:4812/agent", token: "session-token" });
    const rebound = await raw("/api/local-agent", `evil.example:${studio.port}`);
    expect(rebound.status).toBe(403);
    expect(rebound.body).not.toContain("session-token");
  });

  it("keeps an uploaded file, streamed through the server", async () => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(200_000).fill(7)], "plan.png", { type: "image/png" }));
    const response = await fetch(`${studio.origin}/api/attachments`, { method: "POST", body: form, headers: { origin: studio.origin } });
    expect(response.status).toBe(200);
    const saved = (await response.json()) as { name: string; path: string; bytes: number };
    expect(saved).toMatchObject({ name: "plan.png", bytes: 200_000 });
    expect(path.dirname(saved.path)).toBe(attachments);
    expect(fs.statSync(saved.path).size).toBe(200_000);
    const refused = await fetch(`${studio.origin}/api/attachments`, { method: "POST", body: form, headers: { origin: "https://evil.example" } });
    expect(refused.status).toBe(403);
  });

  it("answers HEAD and OPTIONS on the API routes as a browser or a probe asks", async () => {
    const head = await fetch(`${studio.origin}/api/local-agent`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe("");
    expect(head.headers.get("cache-control")).toBe("no-store");
    const options = await fetch(`${studio.origin}/api/attachments`, { method: "OPTIONS" });
    expect(options.status).toBe(204);
    expect(options.headers.get("allow")).toBe("POST, OPTIONS");
    expect(options.headers.get("access-control-allow-origin")).toBeNull();
    // (the Host check comes first, for these too)
    expect((await raw("/api/local-agent", `evil.example:${studio.port}`, "HEAD")).status).toBe(403);
    expect((await raw("/api/attachments", `evil.example:${studio.port}`, "OPTIONS")).status).toBe(403);
  });

  it("stops reading an upload that has no length as soon as it passes the limit", async () => {
    const chunk = Buffer.alloc(1024 * 1024, 1);
    const response = await raw("/api/attachments", `127.0.0.1:${studio.port}`, "POST", { "content-type": "multipart/form-data; boundary=x", origin: studio.origin, "transfer-encoding": "chunked" }, (req) => {
      let sent = 0;
      const write = () => {
        while (sent < 60) {
          sent += 1;
          if (!req.write(chunk)) return void req.once("drain", write);
        }
        req.end();
      };
      write();
    });
    expect(response.status).toBe(413);
    expect(response.body).toContain("under 50 MB");
    expect(fs.readdirSync(attachments)).not.toContain("x");
    // the connection is still good for the next request
    expect((await fetch(`${studio.origin}/api/nothing`)).status).toBe(404);
  }, 30_000);

  it("compares the scheme of a same-origin upload with the public address the owner configured, behind a proxy that ends TLS", async () => {
    const before = process.env.HEARTH_STUDIO_ORIGIN;
    process.env.HEARTH_STUDIO_ORIGIN = `${studio.origin},https://studio.example.com`;
    try {
      const upload = (origin: string) => raw("/api/attachments", "studio.example.com", "POST", { "content-type": "multipart/form-data; boundary=b", origin }, (req) => {
        req.end('--b\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nhello\r\n--b--\r\n');
      });
      expect((await upload("https://studio.example.com")).status).toBe(200);
      expect((await upload("http://studio.example.com")).status).toBe(403);
      expect((await upload("https://evil.example")).status).toBe(403);
    } finally {
      if (before === undefined) delete process.env.HEARTH_STUDIO_ORIGIN;
      else process.env.HEARTH_STUDIO_ORIGIN = before;
    }
  });

  it("says 404 to an API route that does not exist and 405 to the wrong method", async () => {
    expect((await fetch(`${studio.origin}/api/nothing`)).status).toBe(404);
    expect((await fetch(`${studio.origin}/api/local-agent`, { method: "POST" })).status).toBe(405);
  });
});
