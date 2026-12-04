#!/usr/bin/env node
// How long the desktop app takes to show its studio, and how many processes and how much memory it holds once it has.
//   node scripts/desktop-start-time.mjs <path to the app's executable> [--runs 3]
// Each run starts the app on a clean profile of its own (nothing of the owner's is touched; the AI partner is a stand-in that never leaves the machine), headless, and times:
//   window   from starting the process until the app has a page on screen
//   drawn    from starting the process until the page has drawn the studio's first screen
// Then it counts the app's processes and their resident memory and stops them.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const executable = process.argv[2];
if (!executable) {
  console.error("Usage: node scripts/desktop-start-time.mjs <executable> [--runs N]");
  process.exit(2);
}
const runs = Number(process.argv[process.argv.indexOf("--runs") + 1]) || 3;
let debugPort = 5470;

async function pages() {
  try {
    const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(1000) });
    return (await response.json()).filter((t) => t.type === "page");
  } catch {
    return [];
  }
}

async function evaluate(wsUrl, expression) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
  const result = await new Promise((resolve) => {
    ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id === 1) resolve(m.result?.result?.value); });
    ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    setTimeout(() => resolve(undefined), 2000);
  });
  ws.close();
  return result;
}

/**
 * Every process of the app and everything it started. The app starts itself again once (for its graphics setup), so the first process is not the whole of it; the processes that carry the
 * profile folder in their arguments are the app's own, and what they started (a server process, helpers) is counted with them.
 */
function processesOf(marker) {
  const rows = execFileSync("ps", ["-eo", "pid=,ppid=,rss=,args="], { encoding: "utf8" })
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), rss: Number(m[3]), args: m[4] }));
  const family = new Map(rows.filter((r) => r.args.includes(marker)).map((r) => [r.pid, r]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const r of rows) if (!family.has(r.pid) && family.has(r.ppid)) { family.set(r.pid, r); grew = true; }
  }
  return [...family.values()];
}

async function once(index) {
  // Any free port: a fixed one is sometimes taken by someone else's process, and the app then starts without a debugging port.
  debugPort = await new Promise((resolve) => { const probe = net.createServer(); probe.listen(0, "127.0.0.1", () => { const { port } = probe.address(); probe.close(() => resolve(port)); }); });
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-start-"));
  const home = path.join(work, "home");
  fs.mkdirSync(path.join(home, ".local/bin"), { recursive: true });
  for (const name of ["codex", "claude", "opencode", "grok", "gemini"]) {
    fs.writeFileSync(path.join(home, ".local/bin", name), name === "codex"
      ? `#!/bin/sh\nif [ "$1" = "login" ] && [ "$2" = "status" ]; then echo "Logged in using ChatGPT"; exit 0; fi\nexec node "${path.join(root, "scripts/fake-codex-app-server.mjs")}" "$@"\n`
      : "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  }
  const started = performance.now();
  const marker = `--user-data-dir=${path.join(work, "userdata")}`;
  const child = spawn(executable, ["--no-sandbox", "--ozone-platform=headless", "--disable-gpu", `--remote-debugging-port=${debugPort}`, "--remote-allow-origins=*", marker], {
    env: { ...process.env, HOME: home, PATH: `${path.join(home, ".local/bin")}:${process.env.PATH}`, HEARTH_STATE_DIR: path.join(work, "state"), CODEX_HOME: path.join(work, "codex-home"), HEARTH_DISABLE_UPDATES: "1", ELECTRON_ENABLE_LOGGING: "1" },
    stdio: ["ignore", fs.openSync(path.join(work, "app.log"), "a"), fs.openSync(path.join(work, "app.log"), "a")],
    detached: true,
  });
  let window = null;
  let drawn = null;
  while (performance.now() - started < 120_000 && drawn === null) {
    const [page] = (await pages()).filter((t) => t.url.startsWith("http://127.0.0.1"));
    if (page) {
      window ??= performance.now() - started;
      // The studio's first screen on a fresh profile asks "Design a house by asking for it": that is the studio drawn, not just a page that has loaded.
      const text = await evaluate(page.webSocketDebuggerUrl, "document.body && document.body.innerText.includes('Design a house by asking for it')");
      if (text === true) drawn = performance.now() - started;
    }
    await sleep(40);
  }
  let page = null;
  if (drawn !== null) {
    const [target] = (await pages()).filter((t) => t.url.startsWith("http://127.0.0.1"));
    const raw = target && await evaluate(target.webSocketDebuggerUrl, `JSON.stringify((() => { const n = performance.getEntriesByType("navigation")[0]; const r = performance.getEntriesByType("resource"); const fcp = performance.getEntriesByName("first-contentful-paint")[0]; const js = r.filter((e) => /\\.m?js(\\?|$)/.test(e.name)); return { responseEnd: Math.round(n.responseEnd), domContentLoaded: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), firstContentfulPaint: fcp ? Math.round(fcp.startTime) : null, scripts: js.length, scriptsEndAt: Math.round(Math.max(0, ...js.map((e) => e.responseEnd))) }; })())`);
    page = raw ? JSON.parse(raw) : null;
  }
  const diagnosis = drawn === null ? (() => { try { return "--- ps\n" + execFileSync("ps", ["-eo", "pid,ppid,stat,pcpu,args"], { encoding: "utf8" }).split("\n").filter((l) => l.includes(marker)).map((l) => l.slice(0, 220)).join("\n") + "\n--- listening\n" + execFileSync("ss", ["-ltnp"], { encoding: "utf8" }).split("\n").filter((l) => /electron|hearth/.test(l)).join("\n") + "\n--- pages " + JSON.stringify([]) + "\n--- app log\n" + fs.readFileSync(path.join(work, "app.log"), "utf8").split("\n").slice(-15).join("\n"); } catch (e) { return String(e); } })() : "";
  if (diagnosis) console.log(diagnosis);
  await sleep(1500);
  const alive = processesOf(marker);
  const rss = alive.reduce((total, p) => total + p.rss, 0);
  for (const signal of ["SIGTERM", "SIGKILL"]) {
    for (const p of processesOf(marker)) { try { process.kill(p.pid, signal); } catch { /* gone */ } }
    await sleep(1500);
  }
  fs.rmSync(work, { recursive: true, force: true });
  return { window, drawn, page, processes: alive.length, rssMB: Math.round(rss / 1024) };
}

const results = [];
for (let i = 0; i < runs; i++) {
  const r = await once(i);
  results.push(r);
  console.log(`run ${i + 1}: window ${r.window === null ? "never" : Math.round(r.window) + " ms"}, drawn ${r.drawn === null ? "never" : Math.round(r.drawn) + " ms"}, ${r.processes} processes, ${r.rssMB} MB${r.page ? ` · page: ${JSON.stringify(r.page)}` : ""}`);
}
const median = (values) => { const v = values.filter((x) => x !== null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
console.log(JSON.stringify({ executable: path.basename(path.dirname(executable)) + "/" + path.basename(executable), runs, window: median(results.map((r) => r.window)), drawn: median(results.map((r) => r.drawn)), processes: median(results.map((r) => r.processes)), rssMB: median(results.map((r) => r.rssMB)) }));
