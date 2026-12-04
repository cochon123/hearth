import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";
import { WebSocket } from "ws";
import { buildDesktopMain } from "../desktop/scripts/build-main.mjs";
import { waitHttp, stopChildTree, electronGpuEnv } from "../desktop/scripts/dev.mjs";
import { nodeSpawn } from "../desktop/scripts/node-cli.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const studio = process.env.HEARTH_PERF_STUDIO ?? "http://127.0.0.1:4711";
const studioPort = new URL(studio).port || "4711";
// A conversation log whose house edits the villa bench replays: `--log <thread .jsonl>` or HEARTH_PERF_LOG.
const defaultLog = process.env.HEARTH_PERF_LOG;

function probeStudio() {
  return new Promise((resolve) => {
    const req = http.get(studio, { timeout: 2000 }, (res) => {
      res.resume();
      resolve({ bound: true, status: res.statusCode ?? 0 });
    });
    req.on("error", (err) => resolve({ bound: false, status: 0, code: err.code }));
    req.on("timeout", () => {
      req.destroy();
      resolve({ bound: false, status: 0, code: "TIMEOUT" });
    });
  });
}

async function ensureStudio() {
  const probe = await probeStudio();
  if (probe.bound && probe.status >= 200 && probe.status < 400) {
    return;
  }
  if (probe.bound) {
    console.log(
      `Studio already listening on ${studio} (HTTP ${probe.status}); waiting for it to recover instead of starting another.`,
    );
    await waitHttp(studio, 90_000);
    return;
  }
  console.log("Starting the studio on", studio);
  const child = nodeSpawn("vite", "vite", ["--host", "127.0.0.1", "--port", studioPort, "--strictPort"], {
    cwd: root,
    stdio: "inherit",
    detached: process.platform !== "win32",
  });
  child.unref();
  await waitHttp(studio, 90_000);
}

function argValue(flag, fallback = "") {
  const index = process.argv.indexOf(flag);
  if (index < 0) return fallback;
  return process.argv[index + 1] ?? fallback;
}

function hasFlag(flag) {
  return process.argv.includes(flag);
}

export function extractVillaTools(jsonl) {
  const tools = [];
  for (const line of jsonl.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    const event = parsed?.event && typeof parsed.event === "object" ? parsed.event : parsed;
    if (event?.type !== "tool.call" || typeof event.tool !== "string") continue;
    tools.push({ tool: event.tool, args: event.args ?? {} });
  }
  return tools;
}

function writeToolsFixture(logPath, dest) {
  const tools = extractVillaTools(fs.readFileSync(logPath, "utf8"));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, `${JSON.stringify(tools)}\n`);
  return tools.length;
}

async function cdpList(port) {
  const raw = await new Promise((resolve, reject) => {
    http
      .get(`http://127.0.0.1:${port}/json/list`, (res) => {
        let body = "";
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () => resolve(body));
      })
      .on("error", reject);
  });
  return JSON.parse(raw);
}

function cdpConnect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let nextId = 0;
  const pending = new Map();
  ws.on("message", (data) => {
    const parsed = JSON.parse(String(data));
    if (typeof parsed.id === "number" && pending.has(parsed.id)) {
      const { resolve, reject } = pending.get(parsed.id);
      pending.delete(parsed.id);
      if (parsed.error) reject(new Error(parsed.error.message ?? "CDP error"));
      else resolve(parsed.result);
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  return {
    ready,
    send(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    close() {
      ws.close();
    },
  };
}

async function waitForTarget(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const targets = await cdpList(port);
      const page = targets.find((row) => row.type === "page" && typeof row.webSocketDebuggerUrl === "string");
      if (page) return page;
    } catch {
      /* electron not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for Electron debugger on port ${port}`);
}

function printCanvasResult(result) {
  console.log("");
  console.log(`Canvas interaction (${result.label}${result.demo ? ", demo" : ""})`);
  if (result.gpu) {
    console.log(`  gpu        ${result.gpu.renderer ?? "unknown"} (${result.gpu.vendor ?? "unknown vendor"})`);
  }
  for (const row of result.sizes ?? []) {
    const live = row.live ? `live shell=${row.live.shellState} three=${row.live.three} hero=${row.live.draftHero}` : "";
    const phase = (p) =>
      `commit p50 ${p.commit.p50}ms p95 ${p.commit.p95}ms max ${p.commit.max}ms · jank>=50 ${p.jank50} >=100 ${p.jank100} · longtasks ${p.longTasks}`;
    console.log(`  n=${row.size} elements=${row.elements} ${live}`);
    if (row.three) {
      console.log(
        `    draws  calls=${row.three.calls} tris=${row.three.triangles} meshes=${row.three.meshes} geos=${row.three.geometries}`,
      );
    }
    if (row.orbit) {
      console.log(`    orbit  camera-only calls=${row.orbit.calls} (max ${row.orbit.maxCalls}) tris=${row.orbit.triangles}`);
    }
    console.log(`    pan    ${phase(row.pan)}`);
    console.log(`    zoom   ${phase(row.zoom)}`);
    console.log(`    hover  ${phase(row.hover)}`);
    console.log(`    select ${phase(row.select)}`);
    console.log(
      `    hit/call p50 ${row.hitPerCallMs.p50}ms p95 ${row.hitPerCallMs.p95}ms max ${row.hitPerCallMs.max}ms`,
    );
  }
  console.log(
    `  memory start ${result.memoryMb.start ?? "n/a"}MB · end ${result.memoryMb.end ?? "n/a"}MB · peak ${result.memoryMb.peak ?? "n/a"}MB`,
  );
}

function printWorkloadResult(result) {
  console.log("");
  console.log(`Editing + chat workload (${result.label})`);
  console.log(`  house      ${result.house.name} · ${result.house.levels} levels · ${result.house.elements} elements`);
  console.log(`  gpu        ${result.gpu?.renderer ?? "unknown"} (${result.gpu?.vendor ?? "unknown vendor"})`);
  if (result.three) {
    console.log(
      `  3d         ${result.three.calls} calls · ${result.three.triangles} triangles · ${result.three.meshes} meshes`,
    );
    const systems = Object.entries(result.three.meshesBySystem ?? {}).sort((a, b) => b[1] - a[1]);
    if (systems.length) console.log(`             ${systems.map(([id, count]) => `${id} ${count}`).join(" · ")}`);
  }
  for (const phase of result.phases ?? []) {
    if (phase.inputMs) {
      console.log(`  ${phase.name.padEnd(12)} typing p50 ${phase.inputMs.p50}ms p95 ${phase.inputMs.p95}ms max ${phase.inputMs.max}ms`);
    }
    console.log(
      `  ${phase.name.padEnd(12)} frame p50 ${phase.frameMs.p50}ms p95 ${phase.frameMs.p95}ms max ${phase.frameMs.max}ms` +
        ` · fps ${phase.fps.median} worst ${phase.fps.worst} · >=50 ${phase.frameMs.over50} >=100 ${phase.frameMs.over100}`,
    );
    console.log(
      `               update p50 ${phase.updateMs.p50}ms p95 ${phase.updateMs.p95}ms max ${phase.updateMs.max}ms (${phase.updates})`,
    );
    if (phase.reactMs) {
      console.log(
        `               react plan ${phase.reactMs.plan.total}ms/${phase.reactMs.plan.commits}` +
          ` · three ${phase.reactMs.three.total}ms/${phase.reactMs.three.commits}` +
          ` · chat ${phase.reactMs.chat.total}ms/${phase.reactMs.chat.commits}`,
      );
    }
  }
  if (typeof result.settleMs === "number") console.log(`  settle     ${result.settleMs}ms`);
  console.log(`  validation ${result.validationMs}ms`);
  if (result.nvidia) {
    console.log(`  nvidia     avg ${result.nvidia.avg}% · peak ${result.nvidia.peak}% (${result.nvidia.samples} samples)`);
    for (const phase of result.nvidia.phases ?? []) {
      console.log(`               ${phase.name} avg ${phase.avg}% · peak ${phase.peak}% (${phase.samples})`);
    }
  }
}

function printWorkloadCompare(before, after) {
  console.log("");
  console.log("Workload before → after");
  const beforePhases = new Map((before.phases ?? []).map((phase) => [phase.name, phase]));
  for (const phase of after.phases ?? []) {
    const previous = beforePhases.get(phase.name);
    if (!previous) continue;
    console.log(
      `  ${phase.name.padEnd(12)} frame p50 ${delta(previous.frameMs.p50, phase.frameMs.p50, "lower")}` +
        ` · p95 ${delta(previous.frameMs.p95, phase.frameMs.p95, "lower")}`,
    );
    console.log(
      `               update p50 ${delta(previous.updateMs.p50, phase.updateMs.p50, "lower")}` +
        ` · p95 ${delta(previous.updateMs.p95, phase.updateMs.p95, "lower")}`,
    );
  }
  if (typeof before.settleMs === "number" && typeof after.settleMs === "number") {
    console.log(`  settle       ${delta(before.settleMs, after.settleMs, "lower")}`);
  }
  console.log(`  validation   ${delta(before.validationMs, after.validationMs, "lower")}`);
}

function readNvidiaUtil() {
  try {
    const raw = execFileSync(
      "nvidia-smi",
      ["--query-gpu=utilization.gpu", "--format=csv,noheader,nounits"],
      { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] },
    );
    const value = Number(raw.trim().split(/\s+/)[0]);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

function summarizeNvidia(samples) {
  const valid = samples.filter((sample) => sample.util != null);
  if (valid.length === 0) return undefined;
  const summarize = (rows) => ({
    avg: Number((rows.reduce((sum, row) => sum + row.util, 0) / rows.length).toFixed(1)),
    peak: Math.max(...rows.map((row) => row.util)),
    samples: rows.length,
  });
  const names = [...new Set(valid.map((sample) => sample.status).filter(Boolean))];
  return {
    ...summarize(valid),
    phases: names.map((name) => ({ name, ...summarize(valid.filter((sample) => sample.status === name)) })),
  };
}

function printResult(result) {
  console.log("");
  console.log(`Villa replay (${result.label})`);
  console.log(`  duration     ${result.durationMs} ms`);
  console.log(
    `  tools        ${result.tools.ok}/${result.tools.total} ok · p50 ${result.tools.p50Ms}ms · p95 ${result.tools.p95Ms}ms · max ${result.tools.maxMs}ms`,
  );
  console.log(`  elements     ${result.elements.start} → ${result.elements.end}`);
  if (result.layout) {
    console.log(
      `  layout       ${result.layout.shellState ?? "unknown"} · canvas ${result.layout.canvas ? "open" : "closed"} · view ${result.layout.viewMode}`,
    );
  }
  console.log(
    `  fps          avg ${result.fps.avg} · p50 ${result.fps.p50} · worst ${result.fps.min} (${result.fps.samples} frames)`,
  );
  console.log(
    `  frame        avg ${result.frameMs.avg}ms · p95 ${result.frameMs.p95}ms · max ${result.frameMs.max}ms · ≥50ms ${result.frameMs.over50} · ≥100ms ${result.frameMs.over100}`,
  );
  console.log(
    `  memory       start ${result.memoryMb.start ?? "n/a"}MB · end ${result.memoryMb.end ?? "n/a"}MB · peak ${result.memoryMb.peak ?? "n/a"}MB`,
  );
  if (result.tools.failed) {
    console.log(`  failed       ${result.tools.failed}`);
    for (const row of result.failedSample ?? []) console.log(`               ${row}`);
  }
  if (result.slowTools?.length) {
    console.log("  slow tools");
    for (const row of result.slowTools.slice(0, 8)) {
      console.log(`               ${row.tool} ${row.ms}ms`);
    }
  }
  if (result.longFrames?.length) {
    console.log("  long frames");
    for (const row of result.longFrames.slice(0, 8)) {
      console.log(`               ${row.tool} ${row.ms}ms`);
    }
  }
}

function delta(before, after, betterWhen) {
  const diff = after - before;
  const sign = diff > 0 ? "+" : "";
  if (diff === 0) return `${before} → ${after} (same)`;
  const improved =
    betterWhen === "higher" ? after > before : betterWhen === "lower" ? after < before : null;
  const mark = improved == null ? "" : improved ? " better" : " worse";
  return `${before} → ${after} (${sign}${Number(diff.toFixed(2))})${mark}`;
}

export function printCompare(before, after) {
  console.log("");
  console.log("Before → after");
  console.log(`  duration     ${delta(before.durationMs, after.durationMs, "lower")}`);
  console.log(`  fps avg      ${delta(before.fps.avg, after.fps.avg, "higher")}`);
  console.log(`  fps worst    ${delta(before.fps.min, after.fps.min, "higher")}`);
  console.log(`  frame p95    ${delta(before.frameMs.p95, after.frameMs.p95, "lower")}`);
  console.log(`  frame max    ${delta(before.frameMs.max, after.frameMs.max, "lower")}`);
  console.log(`  ≥50ms frames ${delta(before.frameMs.over50, after.frameMs.over50, "lower")}`);
  console.log(`  ≥100ms frames ${delta(before.frameMs.over100, after.frameMs.over100, "lower")}`);
  console.log(`  tool p95     ${delta(before.tools.p95Ms, after.tools.p95Ms, "lower")}`);
  console.log(`  tool max     ${delta(before.tools.maxMs, after.tools.maxMs, "lower")}`);
  if (before.memoryMb.peak != null && after.memoryMb.peak != null) {
    console.log(`  heap peak    ${delta(before.memoryMb.peak, after.memoryMb.peak, "lower")}`);
  }
}

async function runBench(label) {
  const query = argValue("--query", "villa");
  const demo = hasFlag("--demo");
  const wantGpu = hasFlag("--gpu");
  let workloadFixture = null;
  if (query === "workload") {
    const source = argValue("--house", "");
    if (!source || !fs.existsSync(source)) {
      throw new Error("The workload bench needs --house /path/to/house.hearth.json");
    }
    workloadFixture = path.join(root, "public/perf/workload-house.json");
    fs.mkdirSync(path.dirname(workloadFixture), { recursive: true });
    fs.copyFileSync(source, workloadFixture);
    console.log(`Using workload house ${source}`);
  } else if (query !== "canvas") {
    const logPath = argValue("--log", defaultLog);
    if (!logPath) throw new Error("The villa bench needs --log /path/to/thread.jsonl (or HEARTH_PERF_LOG)");
    if (!fs.existsSync(logPath)) {
      throw new Error(`Thread log not found: ${logPath}`);
    }
    const toolsPath = path.join(root, "public/perf/hailey-tools.json");
    const count = writeToolsFixture(logPath, toolsPath);
    console.log(`Wrote ${count} tools to ${toolsPath}`);
  }

  await ensureStudio();

  await buildDesktopMain();

  const outDir = path.join(root, ".hearth-perf");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = argValue("--out", path.join(outDir, `${label}.json`));
  const userData = path.join(os.tmpdir(), `hearth-perf-${label}-${Date.now()}`);
  fs.mkdirSync(userData, { recursive: true });
  const debugPort = Number(argValue("--debug-port", "9333"));

  const electronArgs = [
    ".",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${userData}`,
    ...(process.platform === "linux" ? ["--no-sandbox"] : []),
    ...(wantGpu ? ["--ignore-gpu-blocklist", "--enable-gpu-rasterization"] : []),
  ];
  const electron = nodeSpawn("electron", "electron", electronArgs, {
      cwd: root,
      stdio: "inherit",
      env: electronGpuEnv({
        ...process.env,
        HEARTH_DEV_SERVER: studio,
        HEARTH_PERF: "1",
        HEARTH_PERF_QUERY: query,
        HEARTH_PERF_DEMO: demo ? "1" : "0",
        HEARTH_PERF_LABEL: label,
        HEARTH_PERF_USERDATA: userData,
        HEARTH_PERF_DEBUG_PORT: String(debugPort),
      }),
      detached: process.platform !== "win32",
    },
  );

  let session;
  let shotsDir = null;
  let lastStatus = null;
  let shotCount = 0;
  const nvidiaSamples = [];
  const wantShots = query === "canvas" && demo;
  try {
    const target = await waitForTarget(debugPort, 60_000);
    session = cdpConnect(target.webSocketDebuggerUrl);
    await session.ready;
    await session.send("Runtime.enable");
    if (wantShots) {
      shotsDir = path.join(root, ".hearth-perf", "canvas-shots");
      fs.mkdirSync(shotsDir, { recursive: true });
      try {
        await session.send("Page.enable");
      } catch {
        /* screenshots unavailable; bench still records numbers */
      }
    }
    const deadline = Date.now() + 8 * 60_000;
    while (Date.now() < deadline) {
      const probe = await session.send("Runtime.evaluate", {
        expression:
          "({ done: window.__HEARTH_PERF_DONE === true, error: window.__HEARTH_PERF_ERROR || null, result: window.__HEARTH_PERF_RESULT || null, status: window.__HEARTH_PERF_STATUS || null })",
        returnByValue: true,
      });
      const value = probe?.result?.value;
      if (query === "workload") {
        nvidiaSamples.push({ status: value?.status ?? "boot", util: readNvidiaUtil() });
      }
      if (wantShots && value?.status && value.status !== lastStatus) {
        lastStatus = value.status;
        if (shotCount < 25 && !/^(boot|done)$/.test(value.status)) {
          try {
            const shot = await session.send("Page.captureScreenshot", { format: "png" });
            const safe = String(value.status).replace(/[^a-z0-9-]+/gi, "-");
            const file = path.join(shotsDir, `${label}-${safe}.png`);
            fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
            console.log(`Shot ${file}`);
            shotCount += 1;
          } catch {
            /* keep benching without screenshots */
          }
        }
      }
      if (value?.error) throw new Error(value.error);
      if (value?.done && value.result) {
        if (query === "workload") value.result.nvidia = summarizeNvidia(nvidiaSamples);
        const layout = value.result.layout;
        if (!layout?.canvas || layout.shellState === "draft") {
          throw new Error(
            `Villa replay stayed on the empty start screen (shell=${layout?.shellState ?? "unknown"}). Refusing to record FPS.`,
          );
        }
        fs.writeFileSync(outFile, `${JSON.stringify(value.result, null, 2)}\n`);
        if (query === "canvas") printCanvasResult(value.result);
        else if (query === "workload") printWorkloadResult(value.result);
        else printResult(value.result);
        console.log(`Wrote ${outFile}`);
        if (shotsDir) {
          try {
            const shot = await session.send("Page.captureScreenshot", { format: "png" });
            const file = path.join(shotsDir, `${label}-done.png`);
            fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
            console.log(`Shot ${file}`);
          } catch {
            /* numbers are recorded; final screenshot is a bonus */
          }
        }
        return { result: value.result, outFile };
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    throw new Error("Timed out waiting for villa replay to finish.");
  } finally {
    session?.close();
    await stopChildTree(electron);
    if (workloadFixture) {
      try {
        fs.unlinkSync(workloadFixture);
      } catch {
        /* temporary fixture may already be gone */
      }
    }
  }
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  if (hasFlag("--compare")) {
    const files = [];
    for (let i = 0; i < process.argv.length; i += 1) {
      if (process.argv[i] === "--compare") {
        if (process.argv[i + 1]) files.push(process.argv[i + 1]);
        if (process.argv[i + 2] && !process.argv[i + 2].startsWith("-")) files.push(process.argv[i + 2]);
      }
    }
    const beforePath = files[0] ?? path.join(root, ".hearth-perf/before.json");
    const afterPath = files[1] ?? path.join(root, ".hearth-perf/after.json");
    const before = JSON.parse(fs.readFileSync(beforePath, "utf8"));
    const after = JSON.parse(fs.readFileSync(afterPath, "utf8"));
    if (Array.isArray(before.phases) && Array.isArray(after.phases)) {
      printWorkloadResult(before);
      printWorkloadResult(after);
      printWorkloadCompare(before, after);
    } else {
      printResult(before);
      printResult(after);
      printCompare(before, after);
    }
  } else {
    const label = argValue("--label", "run");
    await runBench(label);
  }
}
