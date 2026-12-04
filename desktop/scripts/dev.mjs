import http from "node:http";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { buildDesktopMain } from "./build-main.mjs";
import { nodeSpawn } from "./node-cli.mjs";
import { electronGpuConfig } from "../gpu.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const studioHost = "127.0.0.1";
const studioPort = 4711;
const studio = `http://${studioHost}:${studioPort}`;
export const viteDevArgs = ["--host", studioHost, "--port", String(studioPort), "--strictPort"];
// npm's linux `chrome-sandbox` is not setuid, so Chromium aborts unless this
// switch is on the Electron argv (too late to set from main.ts).
export const electronDevArgs = process.platform === "linux" ? [".", "--no-sandbox"] : ["."];

export function electronGpuEnv(env = process.env, options = {}) {
  return electronGpuConfig(env, options).env;
}

export async function waitHttp(url, timeoutMs = 60_000, signal) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    signal?.throwIfAborted();
    try {
      await new Promise((resolve, reject) => {
        const req = http.get(url, { signal }, (res) => {
          res.resume();
          if (res.statusCode >= 200 && res.statusCode < 400) resolve();
          else reject(new Error(`Studio returned HTTP ${res.statusCode}`));
        });
        req.setTimeout(Math.min(2000, Math.max(1, deadline - Date.now())), () => req.destroy(new Error("HTTP timeout")));
        req.on("error", reject);
      });
      return;
    } catch (error) {
      signal?.throwIfAborted();
      if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${url}`, { cause: error });
      await delay(Math.min(300, deadline - Date.now()), undefined, { signal });
    }
  }
}

function listenAvailable(port, host = studioHost) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}

export async function freeListenPort(port, host = studioHost) {
  if (await listenAvailable(port, host)) return;
  console.log(`Replacing leftover studio on ${host}:${port}`);
  await new Promise((resolve) => {
    const killer = process.platform === "win32"
      ? spawn("powershell.exe", ["-NoProfile", "-Command", `Get-NetTCPConnection -LocalPort ${port} -State Listen -EA SilentlyContinue | % { Stop-Process -Id $_.OwningProcess -Force -EA SilentlyContinue }`], { stdio: "ignore", windowsHide: true })
      : spawn("fuser", ["-k", `${port}/tcp`], { stdio: "ignore" });
    killer.once("error", resolve);
    killer.once("exit", resolve);
  });
  for (let attempt = 0; attempt < 20; attempt++) {
    if (await listenAvailable(port, host)) return;
    await delay(100);
  }
  throw new Error(`Studio port ${port} is already in use`);
}

export async function stopChildTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    await new Promise((resolve) => {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/t", "/f"], { shell: false, windowsHide: true, stdio: "ignore" });
      killer.once("error", resolve);
      killer.once("exit", resolve);
    });
    return;
  }
  // Detached groups include the Electron CLI's child and the dev server's worker process.
  const kill = (signal) => {
    try { process.kill(-child.pid, signal); } catch (error) { if (error.code !== "ESRCH") throw error; }
  };
  kill("SIGTERM");
  for (let attempt = 0; attempt < 20; attempt++) {
    try { process.kill(-child.pid, 0); } catch { return; }
    await delay(100);
  }
  kill("SIGKILL");
}

export async function runDev() {
  const controller = new AbortController();
  const children = [];
  let exitCode = 0;
  const interrupt = () => { exitCode = 130; controller.abort(new Error("Launcher interrupted")); };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  const start = (pkg, args, env = process.env) => {
    controller.signal.throwIfAborted();
    const child = nodeSpawn(pkg, pkg, args, { cwd: root, stdio: "inherit", env, detached: process.platform !== "win32" });
    children.push(child);
    child.once("error", (error) => { exitCode = 1; controller.abort(error); });
    child.once("exit", (code, signal) => {
      if (!controller.signal.aborted) {
        exitCode = code ?? (signal ? 1 : 0);
        if (pkg === "vite") exitCode = exitCode || 1;
        controller.abort(new Error(`${pkg} exited (${code ?? signal})`));
      }
    });
    return child;
  };
  try {
    await buildDesktopMain();
    try {
      await waitHttp(studio, 1500, controller.signal);
      console.log("Reusing existing studio at", studio);
    } catch {
      controller.signal.throwIfAborted();
      await freeListenPort(studioPort, studioHost);
      start("vite", viteDevArgs);
      await waitHttp(studio, 90_000, controller.signal);
    }
    // Start Electron with what main.ts would otherwise restart it for: a restart
    // detaches from this launcher, which would read it as the app quitting.
    const gpu = electronGpuConfig({ ...process.env, HEARTH_DEV_SERVER: studio }, { argv: electronDevArgs });
    start("electron", [...electronDevArgs, ...gpu.args], gpu.env);
    await new Promise((resolve) => {
      if (controller.signal.aborted) resolve();
      else controller.signal.addEventListener("abort", resolve, { once: true });
    });
  } catch (error) {
    if (!controller.signal.aborted) { console.error(error); exitCode = 1; }
    else if (!exitCode) exitCode = 1;
  } finally {
    await Promise.all(children.map(stopChildTree));
    process.removeListener("SIGINT", interrupt);
    process.removeListener("SIGTERM", interrupt);
  }
  return exitCode;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runDev();
}
