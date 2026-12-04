#!/usr/bin/env node
/**
 * Frame-time bench for the 3D view and the walkthrough, on one chosen renderer.
 *
 *   hearth-heavy node tools/visual-bench/bench.mjs --gpu nvidia --house willow --out /tmp/vb
 *
 * Starts its own dev server (on a free port above 5200) and its own Chrome,
 * measures, and stops both. `--url` measures a server that is already running.
 *
 * --gpu      nvidia (RTX through PRIME offload), intel (the default headless GPU) or cpu (SwiftShader)
 * --house    willow, roosevelt, or a path to a house.json
 * --what     comma list of: orbit, walk, shots (default all)
 * --frames   frames per room on the walk (default 90; the glide between rooms takes 72)
 * --size     WIDTHxHEIGHT of the page (default 1440x900)
 *
 * Every frame is drawn on demand and waited for with a one-pixel read, so the
 * numbers are the real cost of each frame with no queueing in between. Headless
 * Chrome has no vsync; letting it free-run shows stalls that are the GPU queue
 * filling up, not the scene.
 */
import fs from "node:fs/promises";
import { openSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import net from "node:net";
import { WebSocket } from "ws";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith("--")) pairs.push([arg.slice(2), all[i + 1]?.startsWith("--") ? "1" : all[i + 1] ?? "1"]);
    return pairs;
  }, []),
);
let url = args.url ?? null;
const gpu = args.gpu ?? "intel";
const what = new Set((args.what ?? "orbit,walk,shots").split(","));
const framesPerRoom = Number(args.frames ?? 90);
const [width, height] = (args.size ?? "1440x900").split("x").map(Number);
const out = path.resolve(args.out ?? path.join(os.tmpdir(), "hearth-visual-bench"));
const label = args.label ?? `${gpu}-${path.basename(String(args.house ?? "willow")).replace(/\.json$/, "")}`;
const root = path.resolve(args.root ?? path.join(import.meta.dirname, "../.."));
const benchRoot = path.resolve(import.meta.dirname, "../..");

const HOUSES = {
  willow: path.join(benchRoot, "tools/yardstick/houses/willow.json"),
  roosevelt: path.join(os.homedir(), ".config/hearth/library/house_9ff2d84327/house.json"),
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * The machine's load while a number is taken. Other work on the CPU distorts frame
 * times, most of all without a GPU, so every measurement carries the 1-minute load
 * average at its start and end; above NOISY_LOAD it is only indicative.
 */
const NOISY_LOAD = 2;
const loads = [];
function loadNow(label) {
  const load = Math.round(os.loadavg()[0] * 100) / 100;
  loads.push({ label, load });
  return load;
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl, { maxPayload: 512 * 1024 * 1024 });
    this.pending = new Map();
    this.id = 0;
    this.ready = new Promise((resolve, reject) => {
      this.ws.once("open", resolve);
      this.ws.once("error", reject);
    });
    this.ws.on("message", (bytes) => {
      const m = JSON.parse(String(bytes));
      if (m.method === "Runtime.consoleAPICalled" && args.console) {
        console.log("  [page]", m.params.args.map((a) => a.value ?? a.description).join(" "));
      }
      const p = this.pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(m.id);
      if (m.error) p.reject(Error(m.error.message));
      else p.resolve(m.result);
    });
  }
  async send(method, params = {}, timeoutMs = 600000) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`Browser timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression, timeoutMs) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
    if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  close() {
    this.ws.close();
  }
}

async function freePort() {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port < 5200 ? freePort() : port));
    });
  });
}

async function until(check, timeoutMs, what) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    try {
      if (await check()) return;
    } catch (error) {
      last = error;
    }
    await sleep(250);
  }
  throw Error(`Timed out waiting for ${what}${last ? `: ${last.message}` : ""}`);
}

function stats(times) {
  if (!times.length) return null;
  const sorted = [...times].sort((a, b) => a - b);
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
  const round = (n) => Math.round(n * 100) / 100;
  return {
    frames: sorted.length,
    median: round(at(0.5)),
    p95: round(at(0.95)),
    worst: round(sorted[sorted.length - 1]),
    fpsMedian: Math.round(1000 / Math.max(at(0.5), 0.01)),
    fpsP95: Math.round(1000 / Math.max(at(0.95), 0.01)),
  };
}

function chromeEnv() {
  if (gpu !== "nvidia") return process.env;
  return {
    ...process.env,
    __NV_PRIME_RENDER_OFFLOAD: "1",
    __GLX_VENDOR_LIBRARY_NAME: "nvidia",
    __EGL_VENDOR_LIBRARY_FILENAMES: "/usr/share/glvnd/egl_vendor.d/10_nvidia.json",
  };
}

function chromeFlags(debugPort, profile) {
  const common = [
    "--headless=new",
    `--remote-debugging-port=${debugPort}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-dev-shm-usage",
    "--force-color-profile=srgb",
    "--force-device-scale-factor=1",
    "--disable-background-timer-throttling",
    "--disable-renderer-backgrounding",
    `--window-size=${width},${height}`,
  ];
  if (gpu === "cpu") return [...common, "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--disable-gpu", "about:blank"];
  return [...common, "--ignore-gpu-blocklist", "--enable-gpu", "--use-angle=gl", "about:blank"];
}

const owned = [];
function stopOwned() {
  for (const child of owned.splice(0)) {
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch {}
    setTimeout(() => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {}
    }, 1500).unref();
  }
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    stopOwned();
    process.exit(130);
  });
}
process.on("exit", stopOwned);

async function startServer() {
  const port = await freePort();
  const state = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-vbench-state-"));
  const logFd = openSync(path.join(out, `${label}-server.log`), "w");
  const server = spawn("pnpm", ["exec", "vite", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], {
    cwd: root,
    env: { ...process.env, HEARTH_STATE_DIR: state, },
    stdio: ["ignore", logFd, logFd],
    detached: true,
  });
  owned.push(server);
  const base = `http://127.0.0.1:${port}`;
  await until(async () => (await fetch(base)).status < 500, 300000, "dev server");
  return base;
}

async function main() {
  const housePath = HOUSES[args.house ?? "willow"] ?? path.resolve(args.house);
  const house = JSON.parse(await fs.readFile(housePath, "utf8"));
  await fs.mkdir(out, { recursive: true });
  if (!url) {
    url = await startServer();
    console.log(`[${label}] dev server ${url}`);
  }
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-vbench-chrome-"));
  const debugPort = await freePort();
  const chrome = spawn("google-chrome", chromeFlags(debugPort, profile), {
    env: chromeEnv(),
    stdio: ["ignore", "ignore", "pipe"],
    detached: true,
  });
  owned.push(chrome);
  let chromeLog = "";
  chrome.stderr.on("data", (d) => {
    chromeLog += d;
  });
  loadNow("start");
  const result = { label, gpu, house: house.name, url, size: `${width}x${height}`, when: new Date().toISOString() };
  let cdp;
  try {
    let target;
    await until(async () => {
      const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json();
      target = list.find((t) => t.type === "page");
      return target;
    }, 30000, "Chrome");
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });

    if (args.scene) {
      // The compiler's building drawn by packages/scene, flat and then in the shared looks (dev page /scene-study).
      for (const looks of ["0", "1"]) {
        await cdp.send("Page.navigate", { url: `${url}/scene-study?house=${args.scene}&looks=${looks}${args.cladding ? `&cladding=${args.cladding}` : ""}` });
        await until(() => cdp.eval(`window.__SCENE_STUDY__?.ready === true || !!window.__SCENE_STUDY__?.error`), 300000, "scene study");
        const info = await cdp.eval(`window.__SCENE_STUDY__`);
        if (info.error) throw Error(info.error);
        await sleep(1500);
        const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
        const file = path.join(out, `${label}-scene-${args.scene}-${looks === "1" ? "looks" : "flat"}.png`);
        await fs.writeFile(file, Buffer.from(data, "base64"));
        console.log(`  picture ${file} (${info.meshes} meshes, ${Math.round(info.triangles)} triangles)`);
      }
      result.scene = args.scene;
      throw Object.assign(Error("scene pictures done"), { benign: true });
    }

    const navigate = async (view, mode = "simple") => {
      const prefs = { v: 1, mode, theme: "light", onboardingComplete: true, projectName: house.name, projectKind: "sample", projectHouseId: house.id, chatRevealed: false, recents: [] };
      const panels = { state: { byProjectId: { [house.id]: { canvasOpen: true, canvasOpenedOnce: true, canvasExpanded: true, canvasWidthPct: 64, sidebarOpen: false, sidebarWidthPx: 260 } } }, version: 0 };
      const script = `localStorage.clear();localStorage.setItem('hearth:panel-state:v1',${JSON.stringify(JSON.stringify(panels))});localStorage.setItem('hearth.lastHouse.v1',${JSON.stringify(house.id)});localStorage.setItem('hearth.house.v1',${JSON.stringify(JSON.stringify({ v: 1, model: house, editor: { viewMode: view, showAllLevels: true } }))});localStorage.setItem('hearth.experience.v1',${JSON.stringify(JSON.stringify(prefs))});localStorage.setItem('hearth.explore.prefs.v1','{"timeOfDay":12.5,"quality":"${args.quality ?? "beautiful"}","exposure":0}');localStorage.setItem('hearth.newExterior','${args.newExterior === "1" || args.newExterior === 1 || args.newExterior === true ? "1" : "0"}');${args.historyMode ? `localStorage.setItem('hearth.historyMode','${args.historyMode === "0" ? "0" : "1"}');` : ""}${args.newWalkthrough ? `localStorage.setItem('hearth.newWalkthrough','${args.newWalkthrough === "0" ? "0" : "1"}');` : ""}`;
      const { identifier } = await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: script });
      await cdp.send("Page.navigate", { url: args.lite ? `${url}${url.includes("?") ? "&" : "?"}lite=1` : url });
      await until(() => cdp.eval(`document.readyState==='complete' && !!document.querySelector('[data-hearth-house-name]')`), 240000, "studio");
      await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    };
    const click = async (labels) => {
      const ok = await cdp.eval(`(()=>{const labels=${JSON.stringify(labels)};const els=[...document.querySelectorAll('button,[role="tab"],[role="menuitem"]')];const e=els.find(e=>e.getBoundingClientRect().width>0&&labels.some(l=>e.getAttribute('aria-label')===l||e.textContent.trim()===l||e.getAttribute('title')===l));if(!e)return false;e.click();return true})()`);
      if (!ok) throw Error(`Control unavailable: ${labels.join(" / ")}`);
    };
    const shoot = async (name) => {
      // Title cards and cuts fade on the wall clock, not on stepped time.
      await sleep(args.lite || gpu === "cpu" ? 2500 : 1200);
      const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
      const file = path.join(out, `${label}-${name}.png`);
      await fs.writeFile(file, Buffer.from(data, "base64"));
      console.log(`  picture ${file}`);
      (result.pictures ??= {})[name] = file;
    };

    if (what.has("orbit") || what.has("shots")) {
      console.log(`[${label}] 3D view`);
      await navigate("three");
      await until(() => cdp.eval(`!!window.__HEARTH_THREE__?.controls`), 240000, "3D view");
      result.renderer = await cdp.eval(`(()=>{const gl=window.__HEARTH_THREE__.renderer.getContext();const e=gl.getExtension('WEBGL_debug_renderer_info');return e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)})()`);
      console.log(`  renderer ${result.renderer}`);
      // The new view draws the old view's place once the compiler has made this house (and again at every edit): wait for the version on screen.
      if (args.newExterior === "1" || args.newExterior === 1 || args.newExterior === true) await until(() => cdp.eval(`(()=>{const s=window.__HEARTH_NEW_EXTERIOR__;return !!s&&s.ready&&s.meshes>0&&s.updatedAt===window.__HEARTH_THREE__.editor.getState().model.updatedAt})()`), 180000, "the new exterior view");
      // Let textures arrive and the finish settle on its own, as a person would see it.
      const settleStart = Date.now();
      await cdp.eval(`(async()=>{const h=window.__HEARTH_THREE__;for(let i=0;i<240;i++){h.rotate(0.004);await new Promise(r=>requestAnimationFrame(r));}})()`);
      await until(() => cdp.eval(`window.__HEARTH_THREE__.look?.().pending===0`).catch(() => true), 60000, "exterior textures").catch(() => {});
      result.threeSettleMs = Date.now() - settleStart;
      result.threeLook = await cdp.eval(`window.__HEARTH_THREE__.look?.() ?? null`);
      if (what.has("shots")) {
        // `--floor Ground` presses that floor tab first: the 3D view then shows that storey alone.
        if (args.floor) {
          await click([String(args.floor)]);
          await sleep(1500);
        }
        // `--pre "<js>"` runs first (with `h` the 3D view's handle, `h.editor` the store): select, hover or highlight something for the picture.
        if (args.pre) await cdp.eval(`(async()=>{const h=window.__HEARTH_THREE__;${args.pre};h.rotate(0.0001);})()`);
        // `--camera x,y,z,tx,ty,tz` looks at the house from there before the picture (metres, world axes).
        if (args.camera) await cdp.eval(`(async()=>{const h=window.__HEARTH_THREE__;await h.controls.setLookAt(...${JSON.stringify(String(args.camera).split(",").map(Number))},false);h.camera.updateProjectionMatrix();h.rotate(0.0001);})()`);
        await cdp.eval(`(async()=>{const h=window.__HEARTH_THREE__;for(let i=0;i<20;i++){await new Promise(r=>requestAnimationFrame(r));}})()`);
        await shoot("exterior");
      }
      // `--editCost N`: slide a window N times in the running app and time each edit from the command to the new view having drawn it (with the longest stretch the main thread was
      // held in that time), the cost of an edit to a person looking at the 3D view. Needs `--newExterior 1`.
      if (args.editCost) {
        const n = Number(args.editCost);
        const edits = [];
        await cdp.eval(`(()=>{window.__editTasks=[];new PerformanceObserver((l)=>{for(const e of l.getEntries())window.__editTasks.push([e.startTime,e.duration])}).observe({entryTypes:['longtask']});})()`);
        for (let i = 0; i < n; i += 1) {
          await sleep(1200);
          edits.push(await cdp.eval(`(async()=>{const h=window.__HEARTH_THREE__;const st=h.editor.getState();const wins=Object.values(st.model.elements).filter(e=>e.kind==='window');const win=wins[${i} % wins.length];const marker=window.__HEARTH_NEW_EXTERIOR__;const before=marker.drawn;const t0=performance.now();st.dispatch({type:'element.update',payload:{id:win.id,patch:{offsetMm:win.offsetMm+${i % 2 ? -40 : 40}}}});while(window.__HEARTH_NEW_EXTERIOR__.drawn===before){if(performance.now()-t0>30000)return {ms:-1,longest:0};await new Promise(r=>setTimeout(r,2));}const ms=performance.now()-t0;const longest=Math.max(0,...window.__editTasks.filter(([s])=>s>=t0).map(([,d])=>d));return {ms,longest,meshes:window.__HEARTH_NEW_EXTERIOR__.meshes};})()`));
        }
        const ms = edits.map((e) => e.ms).sort((a, b) => a - b), longest = edits.map((e) => e.longest).sort((a, b) => a - b);
        const pick = (xs, q) => Math.round(xs[Math.min(xs.length - 1, Math.floor(xs.length * q))] * 10) / 10;
        result.editCost = { edits, medianMs: pick(ms, 0.5), maxMs: pick(ms, 1), medianLongestTaskMs: pick(longest, 0.5), maxLongestTaskMs: pick(longest, 1) };
        console.log(`  edit cost (${n} edits, command to drawn): median ${result.editCost.medianMs} ms, max ${result.editCost.maxMs} ms · longest main-thread task: median ${result.editCost.medianLongestTaskMs} ms, max ${result.editCost.maxLongestTaskMs} ms · ${edits.map((e) => Math.round(e.ms)).join(" ")}`);
      }
      if (what.has("orbit")) {
        const orbitLoadBefore = loadNow("orbit start");
        const orbit = await cdp.eval(`window.__HEARTH_THREE__.benchmark(360, ${(2 * Math.PI) / 360})`);
        result.orbit = { ...orbit, look: await cdp.eval(`window.__HEARTH_THREE__.look?.() ?? null`) };
        const orbitLoadAfter = loadNow("orbit end");
        result.orbitLoad = { start: orbitLoadBefore, end: orbitLoadAfter };
        console.log(`  orbit load ${orbitLoadBefore} -> ${orbitLoadAfter}${Math.max(orbitLoadBefore, orbitLoadAfter) > NOISY_LOAD ? " (busy machine: indicative only)" : ""}`);
        console.log(`  orbit serial p50 ${orbit.serialMs.p50} p95 ${orbit.serialMs.p95} max ${orbit.serialMs.max} ms · gpu ${JSON.stringify(orbit.gpuMs)} · ${orbit.calls} calls ${orbit.triangles} tris · ${orbit.width}x${orbit.height}`);
        // A page expression whose answer is printed: what the 3D scene is made of, for instance.
        if (args.inspect) console.log(`  inspect ${JSON.stringify(await cdp.eval(`(()=>{const h=window.__HEARTH_THREE__;${args.inspect}})()`))}`);
        // Cumulative what-ifs, ';;'-separated page expressions, each timed after it is applied.
        if (args.try) {
          result.tries = [];
          for (const expression of String(args.try).split(";;")) {
            await cdp.eval(`(async()=>{const h=window.__HEARTH_THREE__;${expression};for(let i=0;i<20;i++){h.rotate(0.004);await new Promise(r=>requestAnimationFrame(r));}})()`);
            const o = await cdp.eval(`window.__HEARTH_THREE__.benchmark(60, ${(2 * Math.PI) / 360})`);
            result.tries.push({ expression, serial: o.serialMs, gpu: o.gpuMs, width: o.width });
            console.log(`  try [${expression}] serial p50 ${o.serialMs.p50} p95 ${o.serialMs.p95} · ${o.width}px wide`);
          }
        }
        // Each finish tier on its own: what the look costs, step by step.
        if (args.tiers) {
          result.orbitTiers = {};
          for (const tier of [2, 1, 0]) {
            await cdp.eval(`(async()=>{const h=window.__HEARTH_THREE__;h.finish?.(${tier});for(let i=0;i<30;i++){h.rotate(0.004);await new Promise(r=>requestAnimationFrame(r));}})()`);
            const o = await cdp.eval(`window.__HEARTH_THREE__.benchmark(240, ${(2 * Math.PI) / 360})`);
            result.orbitTiers[tier] = { gpu: o.gpuMs, serial: o.serialMs, calls: o.calls };
            console.log(`  finish ${tier}: serial p50 ${o.serialMs.p50} p95 ${o.serialMs.p95} · gpu ${JSON.stringify(o.gpuMs)}`);
          }
        }
      }
    }

    if (what.has("walk") || what.has("shots")) {
      console.log(`[${label}] walkthrough`);
      await navigate("plan");
      const walkLoadBefore = loadNow("walk start");
      const walkStart = Date.now();
      await until(async () => {
        await click(["Explore view", "Walkthrough view", "Explore"]);
        return true;
      }, 60000, "Explore button");
      await until(() => cdp.eval(`window.__HEARTH_EXPLORE__?.stats().status==='ready'`), 600000, "walkthrough ready");
      result.walkReadyMs = Date.now() - walkStart;
      result.walkRenderer ??= await cdp.eval(`(()=>{const gl=window.__HEARTH_EXPLORE__.renderer.getContext();const e=gl.getExtension('WEBGL_debug_renderer_info');return e?gl.getParameter(e.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)})()`);
      console.log(`  ready in ${result.walkReadyMs} ms on ${result.walkRenderer}`);
      const rooms = await cdp.eval(`Object.values(window.__HEARTH_EXPLORE__.editor.getState().model.elements).filter(e=>e.kind==='architecture.room'||e.kind==='room').map(e=>({id:e.id,name:e.name||e.roomType,levelId:e.levelId}))`);
      result.rooms = rooms.length;
      // Let the light settle where the walk begins.
      await cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;h.explore.getState().setTimeOfDay(12.5);for(let i=0;i<120;i++)h.step(1/60);})()`);

      if (args.decide !== "0") {
        // As arriving in the first room would: the resolution is chosen once, at rest.
        const first = rooms.find((r) => /living/i.test(r.id + r.name)) ?? rooms[0];
        await cdp.eval(`(async()=>{const h=window.__HEARTH_EXPLORE__;h.explore.getState().requestNav({kind:'room',roomId:${JSON.stringify(first.id)}});for(let i=0;i<150;i++){h.step(1/60);if(i%10===0)await new Promise(r=>setTimeout(r,16));}h.decideResolution();})()`);
      }
      if (what.has("shots")) {
        const named = [rooms.find((r) => /living/i.test(r.id + r.name)), rooms.find((r) => /kitchen/i.test(r.id + r.name)), rooms.find((r) => /bed|primary/i.test(r.id + r.name)), rooms.find((r) => /bath/i.test(r.id + r.name))].filter(Boolean);
        const wanted = args.rooms ? String(args.rooms).split(",").map((id) => rooms.find((r) => r.id === id)).filter(Boolean) : null;
        const picks = wanted ?? (named.length ? named : rooms.slice(0, 3));
        for (const room of picks) {
          await cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;h.explore.getState().requestNav({kind:'room',roomId:${JSON.stringify(room.id)}});})()`);
          await cdp.eval(`(async()=>{const h=window.__HEARTH_EXPLORE__;for(let i=0;i<150;i++){h.step(1/60);if(i%10===0)await new Promise(r=>setTimeout(r,16));}})()`);
          await until(() => cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;h.step(1/60);const p=h.probes();return !p||p.indoor===1&&p.t===1})()`), 60000, "indoor light").catch(() => {});
          await cdp.eval(`(async()=>{const h=window.__HEARTH_EXPLORE__;for(let i=0;i<40;i++){h.step(0.1);await new Promise(r=>setTimeout(r,30));}})()`);
          await shoot(`walk-${room.id}`);
        }
        // The entry as a visitor first sees the house, from outside.
        await cdp.eval(`(async()=>{const h=window.__HEARTH_EXPLORE__;h.explore.getState().requestNav({kind:'entrance'});for(let i=0;i<150;i++){h.step(1/60);if(i%10===0)await new Promise(r=>setTimeout(r,16));}for(let i=0;i<40;i++){h.step(0.1);await new Promise(r=>setTimeout(r,30));}})()`);
        await shoot("walk-entry");
        // `--overview 1`: the house from outside and above, as the visit's overview shows it (the roofs, the eaves, the pipes).
        if (args.overview) {
          await cdp.eval(`(async()=>{const h=window.__HEARTH_EXPLORE__;h.explore.getState().requestNav({kind:'overview'});for(let i=0;i<150;i++){h.step(1/60);if(i%10===0)await new Promise(r=>setTimeout(r,16));}for(let i=0;i<40;i++){h.step(0.1);await new Promise(r=>setTimeout(r,30));}})()`);
          await shoot("walk-overview");
        }
        // `--night 1`: the same entry at night (the roof against the night sky, the lit windows).
        if (args.night) {
          await cdp.eval(`(async()=>{const h=window.__HEARTH_EXPLORE__;h.explore.getState().setTimeOfDay(22);for(let i=0;i<240;i++){h.step(1/60);if(i%10===0)await new Promise(r=>setTimeout(r,16));}for(let i=0;i<40;i++){h.step(0.1);await new Promise(r=>setTimeout(r,30));}})()`);
          await shoot("walk-night");
        }
      }

      if (args.tryWalk) {
        // Cumulative what-ifs on the walkthrough: `h` is the explore handle. Each is timed over `--tryFrames` frames (default 30), split three ways:
        // the main thread issuing the frame (cpu), the wait for the GPU after that (sync), and the GPU's own time for the frame (gpu, where the browser times it).
        result.walkTries = [];
        const nFrames = Number(args.tryFrames ?? 30);
        for (const expression of String(args.tryWalk).split(";;")) {
          await cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;${expression};})()`);
          const t = await cdp.eval(`(async()=>{const h=window.__HEARTH_EXPLORE__;const gl=h.renderer.getContext();const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');const px=new Uint8Array(4);const out={cpu:[],sync:[],gpu:[],calls:0,tris:0};const qs=[];for(let i=0;i<${nFrames + 3};i++){const q=ext?gl.createQuery():null;if(q)gl.beginQuery(ext.TIME_ELAPSED_EXT,q);const s=performance.now();h.step(1/60);const m=performance.now();if(q)gl.endQuery(ext.TIME_ELAPSED_EXT);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);const e=performance.now();if(i>=3){out.cpu.push(m-s);out.sync.push(e-m);if(q)qs.push(q);}else if(q)qs.push(null);}await new Promise(r=>setTimeout(r,60));for(const q of qs){if(q&&gl.getQueryParameter(q,gl.QUERY_RESULT_AVAILABLE))out.gpu.push(gl.getQueryParameter(q,gl.QUERY_RESULT)/1e6);}out.calls=h.renderer.info.render.calls;out.tris=h.renderer.info.render.triangles;return out;})()`, 900000);
          const cpu = stats(t.cpu), sync = stats(t.sync), gpu = t.gpu.length ? stats(t.gpu) : null;
          result.walkTries.push({ expression, cpu, sync, gpu, calls: t.calls, tris: t.tris });
          console.log(`  walk try [${expression}] cpu ${cpu.median} (p95 ${cpu.p95}) · wait ${sync.median} · gpu ${gpu ? `${gpu.median} (p95 ${gpu.p95})` : "-"} ms · ${t.calls} calls ${t.tris} tris`);
        }
      }

      if (args.gaps) {
        // Does the first frame after a pause cost more than the frames of an unbroken run? The pauses are the gaps between
        // evaluations of this script; the unbroken run is one evaluation of many frames. Frame times are GPU-synced.
        const frames = (n) => `(()=>{const h=window.__HEARTH_EXPLORE__;const gl=h.renderer.getContext();const px=new Uint8Array(4);const t=[];for(let i=0;i<${n};i++){const s=performance.now();h.step(1/60);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);t.push(performance.now()-s);}return t;})()`;
        await cdp.eval(frames(30));
        result.gaps = {};
        for (const gap of [0, 20, 100, 400, 1500]) {
          const firsts = [], seconds = [];
          for (let k = 0; k < 14; k++) {
            await sleep(gap);
            const t = await cdp.eval(frames(4));
            firsts.push(t[0]);
            seconds.push(t[1]);
          }
          result.gaps[gap] = { first: stats(firsts), second: stats(seconds) };
          console.log(`  after a ${gap} ms pause: first frame median ${result.gaps[gap].first.median} worst ${result.gaps[gap].first.worst} ms · second frame median ${result.gaps[gap].second.median} worst ${result.gaps[gap].second.worst} ms`);
        }
        const steady = stats(await cdp.eval(frames(900)));
        result.steady = steady;
        console.log(`  one unbroken run of 900 frames: median ${steady.median} p95 ${steady.p95} worst ${steady.worst} ms`);
      }

      if (args.shadowCost) {
        // What a re-bake of the sun's shadow map costs a frame: the hitch that storey changes used to cause.
        const t = await cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;const gl=h.renderer.getContext();const px=new Uint8Array(4);const out={plain:[],bake:[]};for(let i=0;i<12;i++){for(const kind of ['plain','bake']){if(kind==='bake')h.renderer.shadowMap.needsUpdate=true;const s=performance.now();h.step(1/60);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);out[kind].push(performance.now()-s);}}return out;})()`);
        result.shadowCost = { plain: stats(t.plain.slice(2)), bake: stats(t.bake.slice(2)) };
        console.log(`  frame without a re-bake: median ${result.shadowCost.plain.median} ms; with one: median ${result.shadowCost.bake.median} ms (worst ${result.shadowCost.bake.worst})`);
      }

      if (args.profile) {
        // Where the main thread spends a walk: self time by function, over a few rooms.
        await cdp.send("Profiler.enable");
        await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
        // With --profileRooms a,b,c the first room is only gone to; the rest are profiled.
        const chosen = args.profileRooms ? String(args.profileRooms).split(",").map((id) => rooms.find((r) => r.id === id)).filter(Boolean) : null;
        if (chosen?.length) {
          await cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;const gl=h.renderer.getContext();h.explore.getState().requestNav({kind:'room',roomId:${JSON.stringify(chosen[0].id)}});for(let i=0;i<150;i++){h.step(1/60);gl.finish();}})()`);
        }
        const programsBefore = await cdp.eval(`window.__HEARTH_EXPLORE__.renderer.info.programs.length`);
        await cdp.send("Profiler.start");
        for (const room of chosen?.length ? chosen.slice(1) : rooms.slice(2, 8)) {
          await cdp.eval(`(()=>{const h=window.__HEARTH_EXPLORE__;const gl=h.renderer.getContext();h.explore.getState().requestNav({kind:'room',roomId:${JSON.stringify(room.id)}});for(let i=0;i<${chosen?.length ? 8 : 60};i++){h.step(1/60);gl.finish();}})()`);
        }
        const { profile } = await cdp.send("Profiler.stop");
        console.log(`  programs ${programsBefore} -> ${await cdp.eval("window.__HEARTH_EXPLORE__.renderer.info.programs.length")}`);
        const dt = new Map();
        const byId = new Map(profile.nodes.map((n) => [n.id, n]));
        profile.samples.forEach((id, i) => { const t = profile.timeDeltas[i] / 1000; dt.set(id, (dt.get(id) ?? 0) + t); });
        const self = new Map();
        for (const [id, t] of dt) { const f = byId.get(id).callFrame; const key = `${f.functionName || "(anon)"} ${f.url.split("/").slice(-2).join("/")}:${f.lineNumber}`; self.set(key, (self.get(key) ?? 0) + t); }
        // Inclusive time: a function's own time plus everything it called.
        const parent = new Map();
        for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
        const inclusive = new Map();
        for (const [id, t] of dt) {
          const seen = new Set();
          for (let at = id; at !== undefined; at = parent.get(at)) {
            const f = byId.get(at).callFrame;
            const key = `${f.functionName || "(anon)"} ${f.url.split("/").slice(-2).join("/")}:${f.lineNumber}`;
            if (!seen.has(key)) { inclusive.set(key, (inclusive.get(key) ?? 0) + t); seen.add(key); }
          }
        }
        console.log("  inclusive:");
        for (const [k, t] of [...inclusive].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`    ${Math.round(t)} ms  ${k}`);
        const total = [...self.values()].reduce((a, b) => a + b, 0);
        console.log(`  profile ${Math.round(total)} ms main thread; top self time:`);
        for (const [k, t] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 18)) console.log(`    ${Math.round(t)} ms  ${k}`);
      }

      if (what.has("walk")) {
        const all = [];
        const perRoom = [];
        let maxDraws = 0, maxTriangles = 0;
        const pixel = `window.__vbPixel ??= new Uint8Array(4)`;
        await cdp.eval(`globalThis.__probeCaptures = []`);
        for (const room of args.limit ? rooms.slice(0, Number(args.limit)) : rooms) {
          const times = await cdp.eval(`(()=>{${pixel};const h=window.__HEARTH_EXPLORE__;const gl=h.renderer.getContext();${args.noNav ? '' : `h.explore.getState().requestNav({kind:'room',roomId:${JSON.stringify(room.id)}});`}const t=[];for(let i=0;i<${framesPerRoom};i++){const s=performance.now();h.step(1/60);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,window.__vbPixel);t.push(performance.now()-s);}return t;})()`);
          all.push(...times);
          const s = stats(times);
          const captures = await cdp.eval(`globalThis.__probeCaptures.splice(0)`);
          // What the room costs to draw: counts, the same on every run (unlike the times).
          const drawn = await cdp.eval(`(()=>{const s=window.__HEARTH_EXPLORE__.stats();return {draws:s.draws,triangles:s.triangles}})()`);
          maxDraws = Math.max(maxDraws, drawn.draws); maxTriangles = Math.max(maxTriangles, drawn.triangles);
          const hitches = times.map((t, i) => [i, Math.round(t * 10) / 10]).filter(([, t]) => t > Number(args.hitch ?? 25));
          perRoom.push({ room: room.id, ...s, hitches });
          if (args.verbose) console.log(`  ${room.id} median ${s.median} p95 ${s.p95} worst ${s.worst} hitches ${JSON.stringify(hitches)} captures ${JSON.stringify(captures)}`);
        }
        const st = await cdp.eval(`window.__HEARTH_EXPLORE__.stats()`);
        if (args.layers) console.log(`  layers ${JSON.stringify(await cdp.eval(`window.__HEARTH_EXPLORE__.layerStats()`))}`);
        result.walk = { ...stats(all), entry: st.entry, dpr: st.dpr, batches: st.batches, buildTriangles: st.buildTriangles, maxDraws, maxTriangles, draws: st.draws, triangles: st.triangles, tier: st.tier ?? null, worstRooms: perRoom.sort((a, b) => b.worst - a.worst).slice(0, 5) };
        console.log(`  entry ${JSON.stringify(st.entry)}`);
        const walkLoadAfter = loadNow("walk end");
        result.walkLoad = { start: walkLoadBefore, end: walkLoadAfter };
        console.log(`  walk load ${walkLoadBefore} -> ${walkLoadAfter}${Math.max(walkLoadBefore, walkLoadAfter) > NOISY_LOAD ? " (busy machine: indicative only)" : ""}`);
        console.log(`  walk ${rooms.length} rooms · median ${result.walk.median} p95 ${result.walk.p95} worst ${result.walk.worst} ms · dpr ${st.dpr} · ${st.draws} draws · tier ${st.tier ?? "-"}`);
      }
    }
  } catch (error) {
    if (error.benign) console.log(`[${label}] ${error.message}`);
    else {
      result.error = error.message;
      console.error(`[${label}] ${error.message}`);
    }
    if (args.debug) console.error(chromeLog.slice(-4000));
  } finally {
    cdp?.close();
    try {
      process.kill(-chrome.pid, "SIGTERM");
    } catch {}
    await sleep(500);
    try {
      process.kill(-chrome.pid, "SIGKILL");
    } catch {}
    await fs.rm(profile, { recursive: true, force: true }).catch(() => {});
  }
  if (args.check) {
    // Deterministic budgets: draw calls, triangles and the CPU path's resolution scale (tools/visual-bench/budgets.json). Counts, not times.
    const budgets = JSON.parse(await fs.readFile(path.resolve(typeof args.check === "string" && args.check !== "1" ? args.check : path.join(benchRoot, "tools/visual-bench/budgets.json")), "utf8"));
    // A house is named by its yardstick name, or by the path of its file (a house.json is named by its folder).
    const houseFile = path.basename(String(args.house ?? "willow")).replace(/\.json$/, "");
    const houseKey = houseFile === "house" ? path.basename(path.dirname(path.resolve(String(args.house)))) : houseFile;
    // The 3D view drawn by the new architecture has its own budget (the CPU path's orbit); the old view's rows are the old view's.
    const newView = args.newExterior === "1" || args.newExterior === 1 || args.newExterior === true;
    const wanted = budgets.houses?.[houseKey]?.[newView ? "cpuNew" : gpu === "cpu" ? "cpu" : "gpu"];
    const rows = [];
    // A row that cannot be measured or has no budget is a failure, never a pass: a check that skips what it cannot see guards nothing.
    const over = (what, got, limit, below = false, needed = true) => {
      if (got == null || limit == null) {
        if (needed) rows.push({ what: `${what} (${limit == null ? "no budget" : "not measured"})`, got: got ?? "-", limit: limit ?? "-", bad: true });
        return;
      }
      const bad = below ? got < limit : got > limit;
      rows.push({ what, got, limit, bad });
    };
    if (!wanted) rows.push({ what: `no budget for ${houseKey} (add it to budgets.json)`, got: "-", limit: "-", bad: true });
    else {
      if (newView) {
        // The new view is the 3D view only: its counts on the CPU path, where nothing is added to a frame but the scene itself.
        over("3D view draw calls (new view)", result.orbit?.calls, wanted.orbitCalls);
        over("3D view triangles (new view)", result.orbit?.triangles, wanted.orbitTriangles);
      } else {
        // What the build holds (merged meshes, triangles): the same on every machine, on both paths.
        over("merged meshes in the house", result.walk?.batches, wanted.batches);
        over("triangles in the house", result.walk?.buildTriangles, wanted.buildTriangles);
      }
      if (gpu === "cpu" && !newView) {
        // The CPU path draws no shadow pass and no finish, so a frame's own counts are steady enough to hold to.
        over("walk draw calls (most of any room)", result.walk?.maxDraws, wanted.walkDraws);
        over("walk triangles (most of any room)", result.walk?.maxTriangles, wanted.walkTriangles);
        const orbited = what.has("orbit") || what.has("shots");
        over("3D view draw calls", result.orbit?.calls, wanted.orbitCalls, false, orbited);
        over("3D view triangles", result.orbit?.triangles, wanted.orbitTriangles, false, orbited);
        over("CPU path resolution scale", result.walk?.dpr, wanted.minScale, true);
      }
    }
    result.check = rows;
    console.log(`[${label}] budgets (${houseKey}, ${gpu === "cpu" ? "CPU path" : "GPU"}):`);
    for (const row of rows) console.log(`  ${row.bad ? "OVER " : "ok   "} ${row.what}: ${row.got} (${row.limit == null ? "" : row.what.includes("scale") ? "at least " : "budget "}${row.limit})`);
    if (rows.some((row) => row.bad)) process.exitCode = 1;
  }
  loadNow("end");
  result.load = { samples: loads, max: Math.max(...loads.map((l) => l.load)), noisy: Math.max(...loads.map((l) => l.load)) > NOISY_LOAD };
  console.log(`[${label}] load max ${result.load.max}${result.load.noisy ? " — above 2: numbers are indicative only" : ""}`);
  const file = path.join(out, `${label}.json`);
  await fs.writeFile(file, JSON.stringify(result, null, 2));
  console.log(`[${label}] saved ${file}`);
  stopOwned();
  await sleep(2000);
  if (result.error) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  stopOwned();
  process.exitCode = 1;
});
