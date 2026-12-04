import { spawn } from "node:child_process";
import path from "node:path";
const guard = spawn(
  process.execPath,
  [path.join(import.meta.dirname, "guard.mjs")],
  { detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] },
);
guard.on("message", (message) => {
  if (message?.ready) process.stdout.write("ready\n");
});
guard.send({
  checkout: process.argv[2],
  lock: process.argv[3],
  root: process.cwd(),
});
guard.unref();
setInterval(() => {}, 1000);
