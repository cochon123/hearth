import crypto from "node:crypto";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const token = crypto.randomBytes(32).toString("base64url");
const studioPort = process.env.HEARTH_STUDIO_PORT || "4711";
const env = {
  ...process.env,
  HEARTH_DAEMON_TOKEN: token,
  HEARTH_DAEMON_PORT: process.env.HEARTH_DAEMON_PORT || "4712",
  HEARTH_STUDIO_ORIGIN:
    process.env.HEARTH_STUDIO_ORIGIN ||
    `http://127.0.0.1:${studioPort},http://localhost:${studioPort}`,
};
const tsx = path.join(root, "node_modules", "tsx", "dist", "cli.mjs");
const daemonEntry = path.join(root, "src", "cli", "daemon-main.ts");
const vite = path.join(root, "node_modules", "vite", "bin", "vite.js");
const studioMain = path.join(root, "src", "cli", "studio-main.mts");
const production = process.argv.includes("--production");
const children = new Set();
let stopping = false;

function start(command, args) {
  const child = spawn(command, args, {
    cwd: root,
    env,
    stdio: "inherit",
    detached: process.platform !== "win32",
  });
  children.add(child);
  child.once("exit", (code, signal) => {
    children.delete(child);
    if (stopping) return;
    process.exitCode = code ?? (signal ? 1 : 0);
    void stop();
  });
  child.once("error", (error) => {
    console.error(error);
    process.exitCode = 1;
    void stop();
  });
  return child;
}

function terminate(child) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") child.kill("SIGTERM");
    else process.kill(-child.pid, "SIGTERM");
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

async function stop() {
  if (stopping) return;
  stopping = true;
  for (const child of children) terminate(child);
  await new Promise((resolve) => setTimeout(resolve, 100));
}

process.once("SIGINT", () => {
  process.exitCode = 130;
  void stop();
});
process.once("SIGTERM", () => {
  process.exitCode = 143;
  void stop();
});

start(process.execPath, [tsx, "--tsconfig", path.join(root, "tsconfig.json"), daemonEntry]);
// The studio: the Vite dev server, or (--production) the built studio served by the same server the desktop app uses.
if (production) start(process.execPath, [tsx, "--tsconfig", path.join(root, "tsconfig.json"), studioMain]);
else start(process.execPath, [vite, "--host", "127.0.0.1", "--port", studioPort, "--strictPort"]);

while (!stopping) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
