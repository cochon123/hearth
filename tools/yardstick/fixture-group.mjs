import path from "node:path";
import { spawnOwned } from "./common.mjs";
const owned = spawnOwned(
  process.execPath,
  [path.join(import.meta.dirname, "fixture-leader.mjs")],
  { out: "pipe", err: "pipe" },
);
owned.stdout.on("data", (chunk) => process.stdout.write(chunk));
setInterval(() => {}, 1000);
