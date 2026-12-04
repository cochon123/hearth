import { spawn } from "node:child_process";
import path from "node:path";
const child = spawn(
  process.execPath,
  [path.join(import.meta.dirname, "fixture-ignore.mjs")],
  { stdio: "ignore" },
);
process.stdout.write(`${JSON.stringify({ grandchild: child.pid })}\n`);
process.on("SIGTERM", () => process.exit(0));
setInterval(() => {}, 1000);
