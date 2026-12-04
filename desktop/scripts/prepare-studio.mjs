import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { assertNoDeliveryArtifacts } from "../../scripts/check-delivery-boundary.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/**
 * Stage the built studio (`dist/studio`, Vite's output) as `desktop/dist/studio` for the installer. The studio is static files: the app serves them itself, so there is no runtime
 * to bring along. The staged copy keeps the build immutable while packaging, and a build with the private delivery generators in it is refused.
 */
export function prepareStudio(projectRoot = root) {
  const source = path.join(projectRoot, "dist/studio");
  if (!fs.existsSync(path.join(source, "index.html"))) throw new Error("Missing the built studio. Build it with `pnpm build` first.");
  assertNoDeliveryArtifacts(source);
  const dest = path.join(projectRoot, "desktop/dist/studio");
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(source, dest, { recursive: true, dereference: true });
  return dest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(`Prepared the studio at ${prepareStudio()}`);
}
