#!/usr/bin/env node
// Why is something in the studio's first load? Prints the shortest chain of static imports from the studio page to each module whose path matches the pattern.
//   node scripts/studio-import-chain.mjs "packages/compiler|lexical"     (entry: src/entry/studio.tsx; --entry src/entry/boot.ts to change it)
// Dynamic imports (`import()`) are not followed: they are the places where the load is deferred.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const entryAt = args.indexOf("--entry");
const entry = entryAt >= 0 ? args.splice(entryAt, 2)[1] : "src/entry/studio.tsx";
const pattern = new RegExp(args[0] ?? "^$");
const result = await build({
  absWorkingDir: root, entryPoints: [entry], bundle: true, write: false, metafile: true, outdir: "dist/chain-check", platform: "browser", format: "esm", splitting: true,
  loader: { ".ts": "tsx", ".tsx": "tsx", ".css": "empty", ".png": "empty", ".woff2": "empty", ".woff": "empty", ".ico": "empty", ".svg": "empty", ".json": "json" },
  jsx: "automatic", tsconfig: path.join(root, "tsconfig.json"), logLevel: "silent", conditions: ["browser", "import"],
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{ name: "package-ts", setup(b) { b.onLoad({ filter: /[\\/]packages[\\/].*\.ts$/ }, async (a) => ({ contents: await (await import("node:fs/promises")).readFile(a.path, "utf8"), loader: "ts" })); } }],
});
const inputs = result.metafile.inputs;
const prev = new Map([[entry, null]]);
const queue = [entry];
while (queue.length) {
  const file = queue.shift();
  for (const edge of inputs[file]?.imports ?? []) {
    if (edge.kind === "dynamic-import" || edge.external || prev.has(edge.path)) continue;
    prev.set(edge.path, file);
    queue.push(edge.path);
  }
}
const hits = [...prev.keys()].filter((f) => pattern.test(f));
console.log(`${prev.size} modules are in the static graph of ${entry}; ${hits.length} match ${pattern}`);
const shown = new Set();
for (const hit of hits) {
  const chain = [];
  for (let c = hit; c; c = prev.get(c)) chain.push(c);
  const text = chain.reverse().join("\n   -> ");
  const key = chain.slice(0, -1).join();
  if (shown.has(key)) continue;
  shown.add(key);
  console.log(`\n${text}`);
  if (shown.size >= 12) break;
}
