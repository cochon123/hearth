import { assertPublicDeliveryGraph } from "../../scripts/check-delivery-boundary.mjs";
import * as esbuild from "esbuild";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** `write: false` builds in memory only (a test uses it): the result still carries the output files. */
export async function buildDesktopMain({ write = true } = {}) {
  const result = await esbuild.build({
    metafile: true,
    write: false,
    absWorkingDir: root,
    entryPoints: {
      main: path.join(root, "desktop/main.ts"),
      preload: path.join(root, "desktop/preload.ts"),
      "hearth-daemon": path.join(root, "src/cli/daemon-main.ts"),
    },
    outdir: path.join(root, "desktop/dist"),
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    sourcemap: true,
    external: ["electron", "bufferutil", "utf-8-validate"],
    // Browser-only modules (the texture worker pool) name their worker by `import.meta.url`; the Node host never starts one, and a CJS bundle has no `import.meta`.
    define: { "import.meta.url": '"file:///hearth-node-host/"' },
    // Host import chain reaches system render layers; some `.ts` files under `src/` contain JSX, so they are read as TSX.
    loader: { ".ts": "tsx", ".tsx": "tsx" },
    jsx: "automatic",
    plugins: [{
      // Code under `packages/` is plain TypeScript: read as TSX, a generic arrow (`<T>(x: T) => x`) is a tag and does not parse.
      name: "packages-are-typescript",
      setup(build) {
        build.onLoad({ filter: /[\\/]packages[\\/].*\.ts$/ }, async (args) => ({ contents: await fs.readFile(args.path, "utf8"), loader: "ts" }));
      },
    }, {
      name: "headless-workers",
      setup(build) {
        // Browser Worker URLs are bundled by Vite, never by the Node CJS host.
        build.onResolve({ filter: /(?:^|\/)browser-workers$/ }, () => ({
          path: path.join(root, "desktop/headless-workers.ts"),
        }));
      },
    }],
    // `@/` resolves through tsconfig.json paths: `src/`, then `packages/engine/src/`.
    tsconfig: path.join(root, "tsconfig.json"),
    logLevel: "info",
  });
  assertPublicDeliveryGraph(result.metafile.inputs);
  if (write) {
    await fs.mkdir(path.join(root, "desktop/dist"), { recursive: true });
    for (const output of result.outputFiles) await fs.writeFile(output.path, output.contents);
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildDesktopMain();
}
