import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { THEME_BOOTSTRAP_SCRIPT } from "./src/editor/experience/storage";
import { loadStudioEnv } from "./src/studio-server/env";

// The studio's API runs in this process, so its settings (`.env.local` and the others) are loaded here, as Next loaded them for its server.
loadStudioEnv(process.cwd(), "development");

const host = "127.0.0.1";
const port = Number(process.env.HEARTH_STUDIO_PORT) || 4711;

/**
 * The names the dev server answers to. Vite always answers loopback names and IP addresses; a name that is not one is how DNS rebinding reaches a local server, so it is only served
 * when the owner listed it (`HEARTH_ALLOWED_HOSTS`, or the address in `HEARTH_STUDIO_ORIGIN`), as the studio's own API also requires. A tailnet name is listed the same way.
 */
function allowedDevHosts(): string[] {
  const names = new Set<string>();
  for (const part of (process.env.HEARTH_ALLOWED_HOSTS ?? "").split(",")) {
    const name = part.trim().replace(/:\d+$/, "");
    if (name) names.add(name.toLowerCase());
  }
  for (const part of (process.env.HEARTH_STUDIO_ORIGIN ?? "").split(",")) {
    try { names.add(new URL(part.trim()).hostname.toLowerCase()); } catch { /* not a URL */ }
  }
  return [...names];
}

/** The theme goes on the page before anything paints, so a dark studio never flashes light. */
function themeBootstrap(): Plugin {
  return {
    name: "hearth-theme-bootstrap",
    transformIndexHtml: (html) => html.replace("<!--theme-bootstrap-->", `<script>${THEME_BOOTSTRAP_SCRIPT}</script>`),
  };
}

/** The studio's own API (attachments, local AI bootstrap, deliverables relay) on the dev server, from the same code the desktop app and `pnpm start` serve. */
function studioApi(): Plugin {
  type Server = { ssrLoadModule(url: string): Promise<Record<string, unknown>>; middlewares: { use(fn: (req: never, res: never, next: () => void) => void): void } };
  const mount = (server: Server, load: (url: string) => Promise<Record<string, unknown>>) => {
    server.middlewares.use(((req: { url?: string }, res: unknown, next: () => void) => {
      if (!req.url?.startsWith("/api/") && req.url !== "/api") return next();
      void load("/src/studio-server/node.ts").then(
        (mod) => (mod.serveStudioApi as (req: unknown, res: unknown) => Promise<boolean>)(req, res).then((handled) => { if (!handled) next(); }),
        (error: unknown) => { console.error("[studio] API unavailable", error); next(); },
      );
    }) as never);
  };
  return {
    name: "hearth-studio-api",
    configureServer(server) {
      mount(server as unknown as Server, (url) => server.ssrLoadModule(url));
    },
  };
}

/**
 * Writes what each built chunk is made of and what it loads (`dist/studio-report.json`, beside the studio and not in it), so `scripts/check-first-load.mjs` can prove what the first
 * load holds and what it does not.
 */
function chunkReport(): Plugin {
  const chunks: Record<string, { entry: boolean; imports: string[]; dynamicImports: string[]; modules: string[]; moduleBytes: Record<string, number>; bytes: number }> = {};
  let reportFile = path.join(process.cwd(), "dist/studio-report.json");
  return {
    name: "hearth-chunk-report",
    apply: "build",
    configResolved(config) {
      // beside the folder the build goes to: dist/studio -> dist/studio-report.json, dist/studio-qa -> dist/studio-qa-report.json
      reportFile = path.resolve(config.root, config.build.outDir) + "-report.json";
    },
    generateBundle(_options, bundle) {
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type !== "chunk") continue;
        const relative = (m: string) => path.relative(process.cwd(), m).split(path.sep).join("/");
        chunks[name] = {
          entry: item.isEntry,
          imports: item.imports,
          dynamicImports: item.dynamicImports,
          modules: Object.keys(item.modules).map(relative),
          moduleBytes: Object.fromEntries(Object.entries(item.modules).map(([m, info]) => [relative(m), info.renderedLength])),
          bytes: item.code.length,
        };
      }
    },
    closeBundle() {
      fs.writeFileSync(reportFile, JSON.stringify(chunks));
    },
  };
}

export default defineConfig({
  plugins: [react(), themeBootstrap(), studioApi(), chunkReport()],
  resolve: { tsconfigPaths: true },
  publicDir: "public",
  server: {
    host,
    port,
    strictPort: true,
    allowedHosts: allowedDevHosts(),
    // `work/` is scratch (a check's browser profile, its pictures, logs): a file written there must never reload the page being checked.
    watch: { ignored: ["**/work/**"] },
  },
  // Every worker is created as a module worker (`{ type: "module" }`), so they are built as modules: a worker's lazy `import()` then stays a chunk of its own (the house service's worker loads the AI's turn runner, with the
  // engine's whole tool catalogue, only when a turn is first opened), where the default single-file format would put it in the worker's first load.
  worker: { format: "es" },
  build: {
    outDir: "dist/studio",
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 4000,
  },
});
