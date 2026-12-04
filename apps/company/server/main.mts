/**
 * The company app's server, on this computer for now (docs/rebuild/step7-company.md): each company's page for each of its plans, the plan's house and the company's logo, and the studio's own
 * code through Vite, which this server runs inside itself.
 *
 *   pnpm company                         http://127.0.0.1:4830
 *   HEARTH_COMPANY_HOST=0.0.0.0 pnpm company     (to open it from a phone on the same network)
 */
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer as createVite } from "vite";
import { loadCompanies } from "./companies.mts";
import { companyHtml, indexHtml, logoHeaders } from "./page.mts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const host = process.env.HEARTH_COMPANY_HOST || "127.0.0.1";
const port = Number(process.env.HEARTH_COMPANY_PORT) || 4830;
// (the studio's own addresses: every name at the top of the repo and of its public folder, which Vite serves, and the API's)
const reserved = new Set(["api", ...(await fs.readdir(root)), ...(await fs.readdir(path.join(root, "public")).catch(() => []))]);
const companies = await loadCompanies(process.env.HEARTH_COMPANY_DATA || path.join(root, "apps/company/demo"), reserved);

const server = http.createServer();
const vite = await createVite({
  root,
  configFile: path.join(root, "vite.config.mts"),
  appType: "custom",
  server: { middlewareMode: true, ws: { server } },
});

function send(res: http.ServerResponse, status: number, type: string, body: string | Buffer, cache = "no-store") {
  res.writeHead(status, { "content-type": type, "cache-control": cache, "x-content-type-options": "nosniff" });
  res.end(body);
}

/** What the address asks for, where it is a company's; false where it is the studio's own (its code, its pictures) and Vite answers. */
async function answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  const url = new URL(req.url ?? "/", "http://company.invalid");
  const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (parts.length === 0) {
    send(res, 200, "text/html; charset=utf-8", indexHtml(companies.values()));
    return true;
  }
  const company = companies.get(parts[0]!);
  if (!company) return false;
  if (parts.length === 1) {
    res.writeHead(302, { location: `/${company.slug}/${company.plans[0]!.slug}` });
    res.end();
    return true;
  }
  if (parts.length === 2 && parts[1] === "logo") {
    if (!company.logo) return send(res, 404, "text/plain; charset=utf-8", "This company has no logo."), true;
    res.writeHead(200, logoHeaders(company.logo.type));
    res.end(await fs.readFile(company.logo.file));
    return true;
  }
  const plan = company.plans.find((p) => p.slug === parts[1]);
  if (!plan) {
    send(res, 404, "text/plain; charset=utf-8", "That plan is not offered here.");
    return true;
  }
  if (parts.length === 3 && parts[2] === "house") {
    send(res, 200, "application/json; charset=utf-8", JSON.stringify(plan.house));
    return true;
  }
  if (parts.length !== 2) return false;
  const studio = await vite.transformIndexHtml(url.pathname, await fs.readFile(path.join(root, "index.html"), "utf8"));
  send(res, 200, "text/html; charset=utf-8", companyHtml(studio, company, plan));
  return true;
}

server.on("request", (req, res) => {
  answer(req, res).then(
    (done) => {
      if (done) return;
      vite.middlewares(req, res, () => send(res, 404, "text/plain; charset=utf-8", "Nothing is here."));
    },
    (error: unknown) => {
      console.error("[company]", error);
      if (!res.headersSent) send(res, 500, "text/plain; charset=utf-8", "This page could not be made. Reload to try again.");
    },
  );
});

server.listen(port, host, () => {
  const names = [...companies.values()].map((c) => `${c.name} (${c.plans.length} plans)`).join(", ");
  console.log(`[company] http://${host}:${port}  ${names || "no companies"}`);
});
