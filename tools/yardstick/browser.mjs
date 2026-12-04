import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { gzipSync } from "node:zlib";
import { PNG } from "pngjs";
import { WebSocket } from "ws";
import { drawings } from "./drawings.mjs";
import { metric, port, sleep, spawnOwned, stop, until, reason, retakeUntilQuiet, rememberLoad } from "./common.mjs";

export class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.pending = new Map();
    this.id = 0;
    this.ready = new Promise((resolve, reject) => {
      this.ws.once("open", resolve);
      this.ws.once("error", reject);
    });
    this.ws.on("message", (bytes) => {
      const m = JSON.parse(String(bytes));
      const p = this.pending.get(m.id);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(m.id);
        if (m.error) p.reject(Error(m.error.message));
        else p.resolve(m.result);
      }
    });
    this.ws.on("close", () => {
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(Error("Browser closed"));
      }
      this.pending.clear();
    });
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(Error(`Browser timed out: ${method}`));
      }, 90000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (r.exceptionDetails)
      throw Error(
        r.exceptionDetails.exception?.description || r.exceptionDetails.text,
      );
    return r.result?.value;
  }
  close() {
    this.ws.close();
  }
}
export const sizes = [
  { id: "desktop", width: 1440, height: 900 },
  { id: "phone", width: 390, height: 844 },
];
export const shots = [
  "simple-first",
  "simple-plan",
  "simple-three",
  "simple-chat",
  "architect-plan-panel",
  "architect-three",
  "walk-day-1",
  "walk-day-2",
  "walk-day-3",
  "walk-day-4",
  "walk-night",
  "walk-controls",
  "walk-menu",
  "drawings-1",
  "drawings-2",
  "build-sheet",
];
const baseStyle = `*{caret-color:transparent!important} nextjs-portal{display:none!important} html{font-synthesis:none}`;
const frameSample = `(async()=>{const times=[];let previous=performance.now();for(let i=0;i<120;i++){(window.__HEARTH_THREE__?.controls ?? window.__HEARTH_CONTROLS__).rotate(0.02,0,false);await new Promise(requestAnimationFrame);const now=performance.now();times.push(now-previous);previous=now;}times.sort((a,b)=>a-b);return {median:times[60],p95:times[114]};})()`;
/** One clock, a locked resolution, and a fixed camera step. Returns raw samples for acceptWalkSample. */
export const walkSample = `(()=>{
  const h=window.__HEARTH_EXPLORE__;
  const fail=(error)=>({error});
  if(!h||typeof h.step!=="function"||typeof h.dpr!=="function"||typeof h.stats!=="function"||typeof h.renderer?.getContext!=="function")
    return fail("This walkthrough cannot lock one rendering clock, a fixed resolution and fixed camera steps.");
  const gl=h.renderer.getContext();
  if(!gl||typeof gl.finish!=="function") return fail("This walkthrough cannot wait until a render finishes.");
  const explore=h.explore?.getState?.();
  if(!explore?.requestNav||!explore.setTimeOfDay) return fail("This walkthrough cannot repeat a fixed camera path.");
  explore.setTimeOfDay(12.5);
  explore.requestNav({kind:"room",roomId:"gf_room_living"});
  for(let i=0;i<180;i++) h.step(1/60);
  h.dpr(1);
  const locked=h.dpr();
  if(!(locked>0)||Math.abs(locked-1)>0.02) return fail("Resolution could not be held at one pixel per screen pixel.");
  explore.requestNav({kind:"room",roomId:"gf_room_kitchen"});
  const before=Number(h.stats().frames);
  const count=120;
  const times=[];
  for(let i=0;i<count;i++){
    const start=performance.now();
    h.step(1/60);
    gl.finish();
    times.push(performance.now()-start);
  }
  return {times,renders:Number(h.stats().frames)-before,dpr:h.dpr(),locked};
})()`;
export function openingReady({ documentChanged, painted }) {
  if (!documentChanged)
    return { ready: false, reason: "The previous page was still showing." };
  if (!painted)
    return { ready: false, reason: "The plan is not painted yet." };
  return { ready: true, reason: null };
}
export function acceptWalkSample(sample) {
  if (!sample || sample.error) return { error: sample?.error || "No walk sample" };
  const times = sample.times;
  if (!Array.isArray(times) || times.length < 2 || times.some((n) => !Number.isFinite(n)))
    return { error: "The walk sample did not record a completed render time." };
  if (sample.renders !== times.length)
    return {
      error: `Expected ${times.length} completed renders and the walkthrough reported ${sample.renders}. Another clock was drawing, so these frames are not comparable.`,
    };
  if (!(sample.locked > 0) || Math.abs(sample.dpr - sample.locked) > 0.02)
    return {
      error: "Resolution changed during the sample, so the frames are not comparable.",
    };
  const sorted = [...times].sort((a, b) => a - b);
  return {
    median: sorted[Math.floor(sorted.length / 2)],
    slowest: sorted[Math.ceil(sorted.length * 0.95) - 1],
    renders: sample.renders,
    dpr: sample.dpr,
  };
}
export async function browser(cwd, out, house, result) {
  for (const [id, label, unit] of [
    ["cold", "Opening, until the house is on screen", "ms"],
    ["cold.spread", "Spread of those opening times", "ms"],
    ["plan", "Plan painted", "ms"],
    ["plan.spread", "Spread of those plan times", "ms"],
    ["orbit.median", "Typical orbit frame", "ms"],
    ["orbit.p95", "Slowest 5% of orbit frames", "ms"],
    ["walk.ready", "Walkthrough ready", "ms"],
    ["walk.median", "Typical walk frame", "ms"],
    ["walk.p95", "Slowest 5% of walk frames", "ms"],
    ["walk.draws", "Walkthrough draw calls", "calls"],
    ["walk.triangles", "Walkthrough triangles", "triangles"],
    ["memory", "JavaScript memory", "bytes"],
  ])
    metric(
      result,
      `browser.${id}`,
      label,
      unit,
      null,
      "Browser probe not reached",
    );
  result.shots = Object.fromEntries(
    sizes.flatMap((size) =>
      shots.map((id) => [
        `${size.id}/${id}`,
        { path: null, reason: "Shot not reached" },
      ]),
    ),
  );
  const profile = await fs.mkdtemp(
    path.join(os.tmpdir(), "hearth-yardstick-chrome-"),
  );
  const debug = await port();
  const serverPort = await port();
  const url = `http://127.0.0.1:${serverPort}`;
  let server, chrome, cdp, serverLog, chromeLog;
  const font = await fs.readFile(
    path.join(import.meta.dirname, "assets/geist-regular.ttf"),
  );
  const style = `@font-face{font-family:Yardstick;src:url(data:font/ttf;base64,${font.toString("base64")})}body,button,input,textarea,select{font-family:Yardstick, sans-serif!important}${baseStyle}`;
  const sheets = await drawings(
    cwd,
    out,
    path.join(import.meta.dirname, "houses/willow.json"),
  ).catch((e) => ({ error: reason(e) }));
  const log = await fs.open(path.join(out, "browser.log"), "w");
  const startServer = async (production) => {
    serverLog = await fs.open(
      path.join(out, production ? "production-server.log" : "dev-server.log"),
      "w",
    );
    // A revision is measured as it was built: Vite studios have a vite.config.mts, older ones are Next apps.
    const vite = await fs.stat(path.join(cwd, "vite.config.mts")).then(() => true, () => false);
    const command = vite
      ? production
        ? ["exec", "tsx", "--tsconfig", "tsconfig.json", "src/cli/studio-main.ts"]
        : ["exec", "vite", "--host", "127.0.0.1", "--port", String(serverPort), "--strictPort"]
      : ["exec", "next", production ? "start" : "dev", "-H", "127.0.0.1", "-p", String(serverPort)];
    server = spawnOwned(
      "pnpm",
      command,
      {
        cwd,
        env: {
          ...process.env,
          HEARTH_STATE_DIR: path.join(out, "isolated-state"),
          NEXT_TELEMETRY_DISABLED: "1",
          HEARTH_STUDIO_PORT: String(serverPort),
        },
        out: serverLog.fd,
        err: serverLog.fd,
      },
    );
    await until(
      async () => {
        const r = await fetch(url);
        return r.ok;
      },
      180000,
      "studio server",
    );
  };
  let sizePhone = false;
  const navigate = async (mode = "simple", view = "plan", chat = false) => {
    const prefs = {
      v: 1,
      mode,
      theme: "light",
      onboardingComplete: true,
      projectName: house.name,
      projectKind: "sample",
      projectHouseId: house.id,
      chatRevealed: chat,
      recents: [],
    };
    const panels = {
      state: {
        byProjectId: {
          [house.id]: {
            canvasOpen: !(chat && sizePhone),
            canvasOpenedOnce: true,
            canvasExpanded: !chat,
            canvasWidthPct: 64,
            sidebarOpen: false,
            sidebarWidthPx: 260,
          },
        },
      },
      version: 0,
    };
    const script = `localStorage.clear();localStorage.setItem('hearth:panel-state:v1',${JSON.stringify(JSON.stringify(panels))});localStorage.setItem('hearth.lastHouse.v1',${JSON.stringify(house.id)});localStorage.setItem('hearth.house.v1',${JSON.stringify(JSON.stringify({ v: 1, model: house, editor: { viewMode: view, showAllLevels: false } }))});localStorage.setItem('hearth.experience.v1',${JSON.stringify(JSON.stringify(prefs))});localStorage.setItem('hearth.explore.prefs.v1','{"timeOfDay":12.5,"quality":"beautiful","exposure":0}');`;
    const { identifier } = await cdp.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: script },
    );
    const previousOrigin = await cdp.eval("performance.timeOrigin");
    await cdp.send("Page.navigate", { url });
    await until(
      () =>
        cdp.eval(
          `performance.timeOrigin!==${previousOrigin} && document.readyState==='complete' && !!document.querySelector('[data-hearth-house-name]')`,
        ),
      120000,
      "studio controls",
    );
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  };
  const planPainted = async () => {
    const ready = await cdp.eval(
      `(()=>{const plan=document.querySelector('[data-hearth-plan-world]');const marks=plan?plan.querySelectorAll('path,line,polygon').length:0;return !!document.querySelector('[aria-label="Plan view"]') && marks>30})()`,
    );
    if (!ready) return false;
    await cdp.eval(
      `new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`,
    );
    const shot = await cdp.send("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: false,
    });
    const png = PNG.sync.read(Buffer.from(shot.data, "base64"));
    let ink = 0;
    for (let i = 0; i < png.data.length; i += 64) {
      const red = png.data[i],
        green = png.data[i + 1],
        blue = png.data[i + 2];
      if (red < 210 || Math.abs(red - green) > 12 || Math.abs(green - blue) > 12)
        ink++;
    }
    return ink > 40;
  };
  const openingSample = async () => {
    await cdp.send("Network.clearBrowserCache");
    const script = `localStorage.clear();localStorage.setItem('hearth:panel-state:v1',${JSON.stringify(JSON.stringify({ state: { byProjectId: { [house.id]: { canvasOpen: true, canvasOpenedOnce: true, canvasExpanded: true, canvasWidthPct: 64, sidebarOpen: false, sidebarWidthPx: 260 } } }, version: 0 }))});localStorage.setItem('hearth.lastHouse.v1',${JSON.stringify(house.id)});localStorage.setItem('hearth.house.v1',${JSON.stringify(JSON.stringify({ v: 1, model: house, editor: { viewMode: "plan", showAllLevels: false } }))});localStorage.setItem('hearth.experience.v1',${JSON.stringify(JSON.stringify({ v: 1, mode: "simple", theme: "light", onboardingComplete: true, projectName: house.name, projectKind: "sample", projectHouseId: house.id, chatRevealed: false, recents: [] }))});localStorage.setItem('hearth.explore.prefs.v1','{"timeOfDay":12.5,"quality":"beautiful","exposure":0}');`;
    const { identifier } = await cdp.send(
      "Page.addScriptToEvaluateOnNewDocument",
      { source: script },
    );
    const previousOrigin = await cdp.eval("performance.timeOrigin");
    const start = performance.now();
    await cdp.send("Page.navigate", { url });
    let painted = null;
    const deadline = Date.now() + 120000;
    while (Date.now() < deadline && painted == null) {
      const documentChanged = await cdp
        .eval(`performance.timeOrigin!==${previousOrigin}`)
        .catch(() => false);
      const ink = documentChanged
        ? await planPainted().catch(() => false)
        : false;
      if (openingReady({ documentChanged, painted: ink }).ready)
        painted = performance.now() - start;
      else await sleep(200);
    }
    await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
    if (painted == null) throw Error("The plan was not painted");
    return { usable: painted, painted };
  };
  const click = async (labels) => {
    const ok = await cdp.eval(
      `(()=>{const labels=${JSON.stringify(labels)};const els=[...document.querySelectorAll('button,[role="tab"],[role="menuitem"]')];const e=els.find(e=>e.getBoundingClientRect().width>0&&labels.some(l=>e.getAttribute('aria-label')===l||e.textContent.trim()===l||e.getAttribute('title')===l));if(!e)return false;e.click();return true})()`,
    );
    if (!ok) throw Error(`Control unavailable: ${labels.join(" / ")}`);
    await sleep(800);
  };
  const settle = async () => {
    await cdp.eval(
      `(async()=>{const h=window.__HEARTH_EXPLORE__;for(let i=0;i<120;i++){h.step(1/60);await new Promise(r=>setTimeout(r,50));}h.dpr(1);})()`,
    );
    await until(
      () =>
        cdp.eval(
          `(()=>{const h=window.__HEARTH_EXPLORE__;h.step(1/60);const p=h.probes();return p?.indoor===1&&p.t===1})()`,
        ),
      30000,
      "settled indoor lighting",
    );
    await sleep(3000);
  };
  const shot = async (size, id, action) => {
    const key = `${size.id}/${id}`;
    try {
      if (action) await action();
      await sleep(1000);
      await cdp.eval(
        `(()=>{if(!document.querySelector('[data-yardstick-font]')){const s=document.createElement('style');s.dataset.yardstickFont='';s.textContent=${JSON.stringify(style)};document.head.append(s)}document.activeElement?.blur()})()`,
      );
      await cdp.eval(`document.fonts.ready`);
      const { data } = await cdp.send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      const rel = `shots/${size.id}-${id}.png`;
      await fs.writeFile(path.join(out, rel), Buffer.from(data, "base64"));
      result.shots[key] = { ...result.shots[key], path: rel, reason: null };
      console.log(`    ${key}`);
    } catch (e) {
      result.shots[key] = { path: null, reason: reason(e) };
      await log.write(`${key}: ${reason(e)}\n`);
    }
  };
  try {
    chromeLog = await fs.open(path.join(out, "chrome.log"), "w");
    chrome = spawnOwned(
      process.env.HEARTH_YARDSTICK_CHROME || "google-chrome",
      [
        "--headless=new",
        `--remote-debugging-port=${debug}`,
        `--user-data-dir=${profile}`,
        "--ignore-gpu-blocklist",
        "--enable-gpu",
        "--use-angle=gl",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-dev-shm-usage",
        "--force-color-profile=srgb",
        "--force-device-scale-factor=1",
        "about:blank",
      ],
      { out: chromeLog.fd, err: chromeLog.fd },
    );
    chrome.once("error", (e) => log.write(reason(e) + "\n"));
    const target = await until(
      async () => {
        const ts = await (
          await fetch(`http://127.0.0.1:${debug}/json/list`)
        ).json();
        return ts.find((t) => t.type === "page");
      },
      30000,
      "Chrome",
    );
    cdp = new CDP(target.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Network.enable");
    await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const gpuSession = await (
      await fetch(`http://127.0.0.1:${debug}/json/version`)
    ).json();
    const system = new CDP(gpuSession.webSocketDebuggerUrl);
    result.gpu = await system.send("SystemInfo.getInfo");
    system.close();
    const gpuText = JSON.stringify(result.gpu.gpu);
    result.environment = {
      browser: gpuSession.Browser,
      renderMode: "development (measuring handles are absent in production)",
      gpuHardware: !/swiftshader|llvmpipe|software rasterizer/i.test(gpuText),
    };
    if (!result.environment.gpuHardware)
      throw Error(
        "Chrome is using software graphics; hardware measurements refused",
      );
    if (result.build?.code === 0) {
      try {
        await startServer(true);
        await navigate();
        await sleep(2000);
        const urls = await cdp.eval(
          `[...new Set(performance.getEntriesByType('resource').filter(r=>/\\.js(?:\\?|$)/.test(r.name)&&new URL(r.name).origin===location.origin).map(r=>r.name))]`,
        );
        let raw = 0,
          gzip = 0;
        for (const u of urls) {
          const bytes = Buffer.from(await (await fetch(u)).arrayBuffer());
          raw += bytes.length;
          gzip += gzipSync(bytes).length;
        }
        for (const [id, value] of [
          ["raw", raw],
          ["gzip", gzip],
        ])
          metric(
            result,
            `weight.first.${id}`,
            `First open scripts (${id === "gzip" ? "compressed" : "uncompressed"})`,
            "bytes",
            urls.length ? value : null,
            "No studio scripts discovered",
          );
        result.firstLoadScripts = urls;
        const samples = [];
        let openingReason = null;
        while (samples.length < 5 && !openingReason) {
          const taken = await retakeUntilQuiet(
            () => openingSample(),
            (line) => console.log(`  ${line}`),
          );
          rememberLoad(result, taken);
          if (!taken.valid) openingReason = taken.reason;
          else samples.push(taken.value);
        }
        if (openingReason) throw Error(openingReason);
        const mid = (values) =>
          [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
        const span = (values) => Math.max(...values) - Math.min(...values);
        metric(
          result,
          "browser.cold",
          "Opening, until the house is on screen",
          "ms",
          mid(samples.map((s) => s.usable)),
        );
        metric(
          result,
          "browser.cold.spread",
          "Spread of those opening times",
          "ms",
          span(samples.map((s) => s.usable)),
        );
        metric(
          result,
          "browser.plan",
          "Plan painted",
          "ms",
          mid(samples.map((s) => s.painted)),
        );
        metric(
          result,
          "browser.plan.spread",
          "Spread of those plan times",
          "ms",
          span(samples.map((s) => s.painted)),
        );
        result.openingSamples = samples;
        result.timingProtocol =
          "Five cold openings of the production server, with the browser cache disabled and storage cleared. No measuring font is injected. The clock starts on the new document and stops when the plan has ink on screen. Samples taken while the machine was busy are discarded. The spread is the gap between the slowest and fastest sample.";
        result.environment.renderMode =
          "opening timed on the production server; pictures and the walkthrough use development mode, where the measuring handles exist";
      } catch (e) {
        await log.write(`Production: ${reason(e)}\n`);
        for (const id of ["cold", "cold.spread", "plan", "plan.spread"])
          if (result.metrics[`browser.${id}`].value == null)
            result.metrics[`browser.${id}`].reason = reason(e);
      } finally {
        await stop(server);
        await sleep(200);
        await serverLog?.close();
      }
    }
    await startServer(false);
    for (const size of sizes) {
      sizePhone = size.id === "phone";
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: size.width,
        height: size.height,
        deviceScaleFactor: 1,
        mobile: size.id === "phone",
      });
      await shot(size, "simple-first", () => navigate());
      await shot(size, "simple-plan", () => click(["Plan view"]));
      await shot(size, "simple-three", async () => {
        await click(["3D view"]);
        await until(
          () => cdp.eval(`!!document.querySelector('canvas')`),
          30000,
          "3D canvas",
        );
        await sleep(3000);
      });
      if (size.id === "desktop") {
        try {
          let frames;
          if (
            await cdp.eval(
              `!!(window.__HEARTH_THREE__?.controls ?? window.__HEARTH_CONTROLS__)?.rotate`,
            )
          ) {
            result.orbitProtocol =
              "120 displayed frames while rotating the existing orbit handle by 0.02 radians per frame.";
            frames = await cdp.eval(frameSample);
          } else {
            result.orbitProtocol =
              "Compatibility adapter: 120 displayed frames during a real left-button orbit drag over the studio canvas (the legacy version gates its orbit handle behind an unrelated benchmark).";
            const at = await cdp.eval(
              `(()=>{const r=document.querySelector('[data-hearth-three-view] canvas')?.getBoundingClientRect();if(!r)return null;return {x:r.x+r.width*0.4,y:r.y+r.height*0.55,width:r.width}})()`,
            );
            if (!at) throw Error("Orbit canvas unavailable");
            const sampler = cdp.eval(
              `(async()=>{const a=[];let t=performance.now();for(let i=0;i<120;i++){await new Promise(requestAnimationFrame);const n=performance.now();a.push(n-t);t=n;}a.sort((a,b)=>a-b);return {median:a[60],p95:a[114]}})()`,
            );
            sampler.catch(() => {});
            try {
              await cdp.send("Input.dispatchMouseEvent", {
                type: "mousePressed",
                x: at.x,
                y: at.y,
                button: "left",
                buttons: 1,
                clickCount: 1,
              });
              for (let i = 0; i < 120; i++) {
                await cdp.send("Input.dispatchMouseEvent", {
                  type: "mouseMoved",
                  x: at.x + Math.sin((i / 120) * Math.PI) * at.width * 0.2,
                  y: at.y,
                  button: "left",
                  buttons: 1,
                });
                await sleep(16);
              }
            } finally {
              await cdp.send("Input.dispatchMouseEvent", {
                type: "mouseReleased",
                x: at.x,
                y: at.y,
                button: "left",
                buttons: 0,
                clickCount: 1,
              });
            }
            frames = await sampler;
          }
          for (const [k, label] of [
            ["median", "Typical orbit frame"],
            ["p95", "Slowest 5% of orbit frames"],
          ])
            metric(result, `browser.orbit.${k}`, label, "ms", frames[k]);
        } catch (e) {
          for (const k of ["median", "p95"])
            result.metrics[`browser.orbit.${k}`].reason = reason(e);
        }
      }
      await shot(size, "simple-chat", () => navigate("simple", "plan", true));
      await shot(size, "architect-plan-panel", async () => {
        await navigate("architect");
        await until(
          () =>
            cdp.eval(
              `!!document.querySelector('[data-wall-outline="gf_ext_n"]')`,
            ),
          30000,
          "plan wall",
        );
        const at = await cdp.eval(
          `(()=>{const r=document.querySelector('[data-wall-outline="gf_ext_n"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
        );
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          button: "right",
          buttons: 2,
          clickCount: 1,
          ...at,
        });
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          button: "right",
          buttons: 0,
          clickCount: 1,
          ...at,
        });
        await click(["Inspect"]);
        await until(
          () => cdp.eval(`!!document.querySelector('[data-hearth-inspector]')`),
          10000,
          "house side panel",
        );
      });
      await shot(size, "architect-three", async () => {
        await navigate("architect", "three");
        await until(
          () =>
            cdp.eval(
              `!!document.querySelector('[data-hearth-three-view] canvas')`,
            ),
          30000,
          "architect 3D",
        );
        await sleep(3000);
      });
      await navigate();
      const walkStart = performance.now();
      try {
        await click(["Explore view", "Walkthrough view"]);
        await until(
          () => cdp.eval(`window.__HEARTH_EXPLORE__?.stats().status==='ready'`),
          120000,
          "walkthrough ready",
        );
        if (size.id === "desktop")
          metric(
            result,
            "browser.walk.ready",
            "Walkthrough ready",
            "ms",
            performance.now() - walkStart,
          );
        const rooms = [
          "gf_room_living",
          "gf_room_kitchen",
          "l1_room_primary",
          "l1_room_bed2",
        ];
        for (let i = 0; i < 4; i++)
          await shot(size, `walk-day-${i + 1}`, async () => {
            await cdp.eval(
              `window.__HEARTH_EXPLORE__.explore.getState().setTimeOfDay(12.5);window.__HEARTH_EXPLORE__.explore.getState().requestNav({kind:'room',roomId:${JSON.stringify(rooms[i])}});`,
            );
            await sleep(1200);
            await cdp.eval(`window.__HEARTH_EXPLORE__.step(3)`);
            await settle();
            await until(
              () =>
                cdp.eval(
                  `(()=>{const p=window.__HEARTH_EXPLORE__.probes();return p?.indoor===1 && p.t===1})()`,
                ),
              20000,
              "indoor exposure settled",
            );
            result.shots[`${size.id}/walk-day-${i + 1}`].probes =
              await cdp.eval(
                `(()=>{const p=window.__HEARTH_EXPLORE__.probes();return {indoor:p.indoor,t:p.t,stops:p.stops}})()`,
              );
          });
        await shot(size, "walk-night", async () => {
          await cdp.eval(
            `window.__HEARTH_EXPLORE__.explore.getState().setTimeOfDay(21.5)`,
          );
          await settle();
        });
        await shot(size, "walk-controls", async () => {
          await cdp.eval(
            `window.__HEARTH_EXPLORE__.explore.getState().setTimeOfDay(12.5)`,
          );
          await settle();
        });
        if (size.id === "desktop") {
          const walked = await retakeUntilQuiet(
            () => cdp.eval(walkSample),
            (line) => console.log(`  ${line}`),
          );
          rememberLoad(result, walked);
          const accepted = walked.valid
            ? acceptWalkSample(walked.value)
            : { error: walked.reason };
          result.walkProtocol = accepted.error
            ? accepted.error
            : `${accepted.renders} completed renders on one clock, each a fixed 1/60 s camera step from the living room toward the kitchen, resolution held at ${accepted.dpr}. The animation loop did not draw extra frames.`;
          if (accepted.error) {
            for (const k of ["median", "p95"])
              metric(
                result,
                `browser.walk.${k}`,
                k === "median" ? "Typical walk frame" : "Slowest 5% of walk frames",
                "ms",
                null,
                accepted.error,
              );
          } else {
            metric(result, "browser.walk.median", "Typical walk frame", "ms", accepted.median);
            metric(
              result,
              "browser.walk.p95",
              "Slowest 5% of walk frames",
              "ms",
              accepted.slowest,
            );
          }
          const stats = await cdp.eval(`window.__HEARTH_EXPLORE__.stats()`);
          result.walkStats = stats;
          for (const k of ["draws", "triangles"])
            metric(
              result,
              `browser.walk.${k}`,
              `Walkthrough ${k}`,
              k,
              stats[k],
            );
          const memory = await retakeUntilQuiet(async () => {
            await sleep(2000);
            await cdp.send("HeapProfiler.enable");
            const heaps = [];
            for (let i = 0; i < 5; i++) {
              await cdp.send("HeapProfiler.collectGarbage");
              await sleep(200);
              heaps.push((await cdp.send("Runtime.getHeapUsage")).usedSize);
            }
            heaps.sort((a, b) => a - b);
            return heaps[2];
          }, (line) => console.log(`  ${line}`));
          rememberLoad(result, memory);
          metric(
            result,
            "browser.memory",
            "JavaScript memory",
            "bytes",
            memory.valid ? memory.value : null,
            memory.reason,
          );
          result.memoryProtocol =
            "Median of five JavaScript heap samples after a forced collection and a two-second settle, following the fixed walk. Graphics memory is not included.";
        }
        await shot(size, "walk-menu", async () => {
          await cdp.eval(
            `(()=>{const h=window.__HEARTH_EXPLORE__;h.dpr(1);h.explore.getState().setTimeOfDay(12.5);h.explore.getState().requestNav({kind:'room',roomId:'gf_room_living'});})()`,
          );
          await settle();
          await click(["X-ray options", "Settings"]);
        });
      } catch (e) {
        for (const m of Object.values(result.metrics))
          if (
            (m.id.startsWith("browser.walk.") || m.id === "browser.memory") &&
            m.value === null
          )
            m.reason = reason(e);
        for (const id of shots.filter((s) => s.startsWith("walk-")))
          if (!result.shots[`${size.id}/${id}`].path)
            result.shots[`${size.id}/${id}`].reason = reason(e);
      }
      for (let i = 0; i < 2; i++)
        await shot(size, `drawings-${i + 1}`, async () => {
          if (!Array.isArray(sheets) || !sheets[i])
            throw Error(sheets.error || "Drawing sheet unavailable");
          const tree = await cdp.send("Page.getFrameTree");
          await cdp.send("Page.setDocumentContent", {
            frameId: tree.frameTree.frame.id,
            html: `<!doctype html><html><head><style>${style}html,body{margin:0;background:#e8e7e2}svg{display:block;width:100vw;height:100vh;object-fit:contain;background:white}</style></head><body>${sheets[i].svg}</body></html>`,
          });
        });
      await shot(size, "build-sheet", async () => {
        await navigate("architect");
        await click(["Open build sheet", "Build sheet"]);
        await until(
          () =>
            cdp.eval(
              `!!document.querySelector('[data-hearth-price="on"]') && /build sheet/i.test(document.querySelector('[data-hearth-canvas]')?.textContent || '')`,
            ),
          10000,
          "build sheet",
        );
      });
    }
  } catch (e) {
    result.browserError = reason(e);
    for (const m of Object.values(result.metrics).filter(
      (m) => m.id.startsWith("browser.") && m.value === null,
    ))
      m.reason = reason(e);
    for (const s of Object.values(result.shots))
      if (!s.path) s.reason = reason(e);
  } finally {
    cdp?.close();
    await stop(chrome);
    await stop(server);
    await log.close();
    await serverLog?.close().catch(() => {});
    await chromeLog?.close();
    await fs.rm(profile, { recursive: true, force: true });
  }
}
