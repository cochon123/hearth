/** `pnpm start`: the built studio and its API on one port, next to the design service (`daemon-main.ts`). An ES module (`.mts`), so it runs the same on every supported Node. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadStudioEnv } from "@/studio-server/env";
import { startStudioServer } from "@/studio-server/node";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
loadStudioEnv(root, "production");
const dist = path.join(root, "dist", "studio");
const port = Number(process.env.HEARTH_STUDIO_PORT) || 4711;

if (!fs.existsSync(path.join(dist, "index.html"))) {
  console.error("The studio is not built yet. Run `pnpm build` first.");
  process.exit(1);
}
const started = await startStudioServer({ dist, port });
console.log(`Hearth studio on ${started.origin}`);
