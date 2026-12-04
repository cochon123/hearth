import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { buildDesktopMain } from "./scripts/build-main.mjs";
import { prepareStudio } from "./scripts/prepare-studio.mjs";
import { assertWindowsUpgradePaths } from "./scripts/windows-upgrade-paths.mjs";
import { waitHttp, stopChildTree, viteDevArgs, electronDevArgs, electronGpuEnv, freeListenPort } from "./scripts/dev.mjs";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-package-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function write(root, name, content = "fixture") {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

test("the built studio is staged whole, as plain files an installer can carry", (t) => {
  const root = fixture(t);
  write(root, "dist/studio/index.html", "<!doctype html>");
  write(root, "dist/studio/assets/app-abc.js", "console.log('studio')");
  write(root, "dist/studio/hearth-logo.png");
  const dest = prepareStudio(root);
  assert.equal(dest, path.join(root, "desktop/dist/studio"));
  assert.equal(fs.readFileSync(path.join(dest, "index.html"), "utf8"), "<!doctype html>");
  assert.ok(fs.existsSync(path.join(dest, "assets/app-abc.js")));
  assert.ok(fs.existsSync(path.join(dest, "hearth-logo.png")));
  // staged again, a file the build no longer has does not linger
  fs.rmSync(path.join(root, "dist/studio/hearth-logo.png"));
  prepareStudio(root);
  assert.equal(fs.existsSync(path.join(dest, "hearth-logo.png")), false);
});

test("the installer carries the built studio and no server runtime", () => {
  const config = fs.readFileSync(new URL("./electron-builder.yml", import.meta.url), "utf8");
  assert.match(config, /from:\s*desktop\/dist\/studio[\s\S]*?to:\s*studio[\s\S]*?filter:\s*[\s\S]*?-\s*["']\*\*\/\*["']/);
  assert.doesNotMatch(config, /runtime_modules|dist\/next|standalone/);
});

test("installed paths leave room for the next Windows upgrade to stage them", (t) => {
  const root = fixture(t);
  write(root, "resources/studio/assets/plan.js");
  assert.doesNotThrow(() => assertWindowsUpgradePaths(root));
  write(root, `resources/studio/assets/${"nested/".repeat(22)}${"a".repeat(41)}.js`);
  assert.throws(() => assertWindowsUpgradePaths(root), /Windows upgrade path is \d+ characters \(limit 240\)/);
});

test("desktop main starts the agent host and never logs the pairing token", () => {
  const main = fs.readFileSync(new URL("./main.ts", import.meta.url), "utf8");
  const preload = fs.readFileSync(new URL("./preload.ts", import.meta.url), "utf8");
  const boot = fs.readFileSync(new URL("./agent-boot.ts", import.meta.url), "utf8");
  const chatgpt = fs.readFileSync(new URL("./chatgpt.ts", import.meta.url), "utf8");
  const backend = fs.readFileSync(new URL("./backend.ts", import.meta.url), "utf8");
  const appDoors = fs.readFileSync(new URL("./ipc-app.ts", import.meta.url), "utf8");
  // the studio asks the app where the design partner is, through a door that checks who is asking
  assert.match(main, /^\s*registerAppIpc\(\{(?:(?!\n\s*\}\);)[\s\S])*\n\s*agentEndpoint: \(\) => backend\.agentEndpoint\(\),/m);
  assert.match(appDoors, /getAgentEndpoint/);
  assert.match(appDoors, /ctx\.assertSender\(event\);\s*const endpoint = await ctx\.agentEndpoint\(\)/);
  // ChatGPT is given Hearth's own folder in the app's data, by the one place that decides it, and what starts the AI uses that
  assert.match(chatgpt, /isolatedHearthCodexHome\(this\.options\.userData\(\)\)/);
  assert.match(chatgpt, /agent\/host\/codex-home/);
  assert.match(backend, /process\.env\.CODEX_HOME = codexHome/);
  assert.match(backend, /const codexHome = this\.options\.chatgpt\.home\(\)/);
  assert.match(main, /shell\.openExternal/);
  assert.match(preload, /getAgentEndpoint/);
  assert.match(preload, /contextBridge/);
  assert.match(boot, /HearthAgentHost/);
  assert.match(boot, /CODEX_HOME/);
  assert.doesNotMatch(main, /console\.(log|info|debug|error)\([^)]*token/);
  assert.doesNotMatch(appDoors, /console\.(log|info|debug|error)\([^)]*token/);
  assert.doesNotMatch(boot, /console\.(log|info|debug)\([^)]*token/);
});

test("installers do not carry Codex; the desktop app downloads it", () => {
  const config = fs.readFileSync(new URL("./electron-builder.yml", import.meta.url), "utf8");
  assert.doesNotMatch(config, /codex/i);
});

test("missing build fails before replacing staged resources", (t) => {
  const root = fixture(t);
  write(root, "desktop/dist/studio/keep.txt");
  assert.throws(() => prepareStudio(root), /Missing the built studio/);
  assert.ok(fs.existsSync(path.join(root, "desktop/dist/studio/keep.txt")));
});

test("stale builds containing generators are rejected before replacing staged resources", (t) => {
  const root = fixture(t);
  write(root, "desktop/dist/studio/keep.txt");
  write(root, "dist/studio/index.html", "<!doctype html>");
  write(root, "dist/studio/assets/app.js", 'const entity = "IFCOWNERHISTORY";');
  assert.throws(() => prepareStudio(root), /Private delivery generation/);
  assert.ok(fs.existsSync(path.join(root, "desktop/dist/studio/keep.txt")));
});

test("the desktop app serves the studio itself: no second server process", () => {
  const main = fs.readFileSync(new URL("./main.ts", import.meta.url), "utf8");
  const backend = fs.readFileSync(new URL("./backend.ts", import.meta.url), "utf8");
  assert.match(backend, /startStudioServer/);
  for (const source of [main, backend]) assert.doesNotMatch(source, /spawnNodeScript|nextChild|standaloneServer|Next\.js/);
});

test("dev server binds loopback and readiness rejects HTTP errors and cancels", async () => {
  assert.deepEqual(viteDevArgs, ["--host", "127.0.0.1", "--port", "4711", "--strictPort"]);
  if (process.platform === "linux") {
    assert.deepEqual(electronDevArgs, [".", "--no-sandbox"]);
  } else {
    assert.deepEqual(electronDevArgs, ["."]);
  }
  let status = 503;
  const server = http.createServer((_req, res) => { res.writeHead(status); res.end(); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    await assert.rejects(waitHttp(url, 40), /Timed out/);
    status = 200;
    await waitHttp(url, 200);
    await assert.rejects(waitHttp(url, 200, AbortSignal.abort(new Error("cancelled"))), /cancelled/);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test("dev launcher requests NVIDIA PRIME before Electron starts", () => {
  assert.deepEqual(
    electronGpuEnv({}, { platform: "linux", nvidiaDriver: true, probeNvidia: () => true }),
    { __NV_PRIME_RENDER_OFFLOAD: "1", __GLX_VENDOR_LIBRARY_NAME: "nvidia" },
  );
  assert.deepEqual(
    electronGpuEnv({ HEARTH_GPU_PREFERENCE: "low-power" }, { platform: "linux", nvidiaDriver: true }),
    { HEARTH_GPU_PREFERENCE: "low-power" },
  );
});

test("freeListenPort replaces a hung occupant", async () => {
  const child = spawn(process.execPath, ["-e", `
    const net = require("node:net");
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => process.stdout.write(String(server.address().port)));
  `], {
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "ignore"],
  });
  const port = await new Promise((resolve, reject) => {
    const onError = (error) => reject(error);
    const onExit = (code, signal) => reject(new Error(`occupant exited (${code ?? signal})`));
    child.once("error", onError);
    child.once("exit", onExit);
    child.stdout.once("data", (chunk) => {
      child.off("error", onError);
      child.off("exit", onExit);
      resolve(Number(String(chunk).trim()));
    });
  });
  try {
    assert.equal(Number.isInteger(port) && port > 0, true);
    // The port frees before this process reaps the killed child, so wait for its exit.
    const exited = once(child, "exit");
    await freeListenPort(port);
    await Promise.race([exited, new Promise((_, reject) => setTimeout(() => reject(new Error("occupant still running")), 5000).unref())]);
  } finally {
    try { process.kill(child.pid, "SIGKILL"); } catch { /* already gone */ }
  }
});

test("dev cleanup terminates owned process groups", { skip: process.platform === "win32" }, async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" });
  await once(child, "spawn");
  const exited = once(child, "exit");
  await stopChildTree(child);
  const [, signal] = await exited;
  assert.equal(signal, "SIGTERM");
  assert.throws(() => process.kill(child.pid, 0), { code: "ESRCH" });
});


test("Node bundles exclude browser worker entry points without import.meta warnings", async () => {
  const result = await buildDesktopMain();
  assert.deepEqual(result.warnings, []);
  const inputs = Object.keys(result.metafile.inputs);
  assert.ok(inputs.includes("desktop/headless-workers.ts"));
  assert.ok(!inputs.includes("src/editor/browser-workers.ts"));
  assert.ok(!inputs.some((name) => name.endsWith(".worker.ts")));
});
