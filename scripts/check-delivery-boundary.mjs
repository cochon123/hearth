import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export function isPrivateDeliveryModule(input) {
  const name = input.replaceAll("\\", "/");
  return /(?:^|\/)packages\/compiler\/src\/drawings\//.test(name) || /(?:^|\/)src\/(?:delivery\/server\/|export\/(?:drawings\/|pdf\.|svg\.|dxf\.|csv\.|schedules\.|structure-marks\.)|core\/bim\/(?:model\.|ifc\.|send\.|identity\.|coordinates\.)|systems\/(?:conversion-registry\.|(?:electrical|plumbing|hvac)\/bim\.))/.test(name);
}

/** Package entry points that are private generators: the bundle check leaves workspace packages external, so they are caught by name. */
export const PRIVATE_PACKAGE_ENTRIES = ["@hearth/compiler/drawings"];

export function assertPublicDeliveryGraph(inputs) {
  const external = Object.entries(inputs).flatMap(([from, input]) =>
    (input.imports ?? []).filter((i) => i.external && PRIVATE_PACKAGE_ENTRIES.some((entry) => i.path === entry || i.path.startsWith(`${entry}/`))).map((i) => `${from} -> ${i.path}`));
  const leaked = [...Object.keys(inputs).filter(isPrivateDeliveryModule), ...external];
  if (leaked.length) throw new Error(`Private delivery generation entered a public app bundle:\n${leaked.join("\n")}`);
}

/** Also reject a stale or foreign studio build when packaging. */
export function assertNoDeliveryArtifacts(directory) {
  const signatures = ["IFCOWNERHISTORY", "$ACADVER", "Hearth design partner"];
  function walk(dir) {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      const name = path.join(dir, item.name);
      if (item.isDirectory()) walk(name);
      else if (/\.(?:[cm]?js|map)$/.test(item.name)) {
        const source = fs.readFileSync(name, "utf8");
        if (signatures.some((text) => source.includes(text)) || (source.includes("Contingency %") && source.includes("Line id"))) {
          throw new Error(`Private delivery generation found in staged assets: ${name}. Rebuild before packaging.`);
        }
      }
    }
  }
  walk(directory);
}

/** Trace actual imports (including barrels) before any distributable build. */
export async function checkDeliveryBoundary() {
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["src/entry/boot.ts", "src/entry/studio.tsx", "src/entry/print.tsx", "src/entry/other.tsx", "src/studio-server/node.ts", "desktop/main.ts", "desktop/preload.ts", "src/cli/daemon-main.ts", "src/cli/index.ts"],
    outdir: "dist/boundary-check", bundle: true, write: false, metafile: true,
    platform: "node", format: "esm", packages: "external",
    loader: { ".ts": "tsx", ".tsx": "tsx", ".css": "empty", ".png": "empty", ".ico": "empty" },
    jsx: "automatic", tsconfig: path.join(root, "tsconfig.json"), logLevel: "silent",
  });
  assertPublicDeliveryGraph(result.metafile.inputs);
  console.log("Delivery boundary checked: app, desktop, AI helper and CLI contain no generators.");
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // `--studio`: the built studio (dist/studio) holds no generator, whatever the module graph said.
  if (process.argv.includes("--studio")) {
    assertNoDeliveryArtifacts(path.join(root, "dist/studio"));
    console.log("Built studio checked: it contains no generators.");
  } else await checkDeliveryBoundary();
}
