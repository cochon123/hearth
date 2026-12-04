// How fast the built studio paints and becomes usable, in a real browser.
//   pnpm exec tsx --tsconfig tsconfig.json scripts/first-paint.mts <dist folder> [--runs 7] [--cpu 4]
// Serves the folder with the studio's own server, opens it in headless Chrome (a fresh browser context each run, so nothing is cached), on a profile that has finished the introduction, and
// times, from the start of the navigation:
//   paint    the first contentful paint (the shell `index.html` carries, or whatever the page shows first)
//   studio   the studio's own screen has replaced that shell
//   usable   the chat's box takes typing (the plain box counts: what is typed in it is kept when the rich editor takes over)
//   editor   the chat's rich editor is in place
// `--cpu 4` slows the processor four times (a mid-range phone). Prints one JSON line with the medians.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { startStudioServer } from "../src/studio-server/node";

const args = process.argv.slice(2);
const dist = path.resolve(args[0] ?? "dist/studio");
const flag = (name: string, fallback: number) => (args.includes(name) ? Number(args[args.indexOf(name) + 1]) : fallback);
const runs = flag("--runs", 7);
const cpu = flag("--cpu", 1);

const freePort = () => new Promise<number>((resolve) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as net.AddressInfo; s.close(() => resolve(port)); }); });

class Cdp {
  private id = 0;
  private waiting = new Map<number, (value: { result?: unknown; error?: { message: string } }) => void>();
  constructor(private ws: WebSocket) {
    ws.addEventListener("message", (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id && this.waiting.has(m.id)) { this.waiting.get(m.id)!(m); this.waiting.delete(m.id); }
    });
  }
  static async open(url: string): Promise<Cdp> {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); });
    return new Cdp(ws);
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<{ result?: unknown }> {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m)));
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  close() { this.ws.close(); }
}

const MARKS = `(() => {
  const marks = (window.__marks = {});
  const check = () => {
    const now = performance.now();
    if (!marks.studio && document.querySelector("[data-hearth-shell]")) marks.studio = now;
    if (!marks.usable && document.querySelector("[data-hearth-composer] textarea, [data-hearth-composer] [role='textbox'], [data-hearth-composer] [contenteditable]")) marks.usable = now;
    if (!marks.editor && document.querySelector("[data-hearth-composer] [contenteditable]")) marks.editor = now;
    if (marks.editor) observer.disconnect();
  };
  const observer = new MutationObserver(check);
  observer.observe(document, { childList: true, subtree: true, attributes: true });
  document.addEventListener("DOMContentLoaded", check);
})();`;

async function main() {
  const studio = await startStudioServer({ dist, port: 0 });
  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "first-paint-"));
  const chrome = spawn("google-chrome", ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--window-size=1280,800", "--disable-gpu", "about:blank"], { stdio: "ignore", detached: true });
  let version: { webSocketDebuggerUrl: string } | undefined;
  for (let i = 0; i < 100 && !version; i++) {
    try { version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json(); } catch { await sleep(100); }
  }
  if (!version) throw new Error("Chrome did not start");
  const browser = await Cdp.open(version.webSocketDebuggerUrl);
  const prefs = JSON.stringify({ v: 1, mode: "simple", theme: "light", onboardingComplete: true });
  const results: { paint: number | null; studio: number | null; usable: number | null; editor: number | null }[] = [];
  for (let run = 0; run < runs; run++) {
    const { result: ctx } = (await browser.send("Target.createBrowserContext", { disposeOnDetach: true })) as { result: { browserContextId: string } };
    const { result: target } = (await browser.send("Target.createTarget", { url: "about:blank", browserContextId: ctx.browserContextId })) as { result: { targetId: string } };
    const { result: attached } = (await browser.send("Target.attachToTarget", { targetId: target.targetId, flatten: true })) as { result: { sessionId: string } };
    const s = attached.sessionId;
    const page = (method: string, params?: object) => browser.send(method, params, s);
    await page("Page.enable");
    await page("Runtime.enable");
    await page("Emulation.setCPUThrottlingRate", { rate: cpu });
    await page("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("hearth.experience.v1", ${JSON.stringify(prefs)}); } catch {} ${MARKS}` });
    await page("Page.navigate", { url: studio.origin + "/" });
    let marks: { studio?: number; usable?: number; editor?: number; paint?: number } = {};
    for (let i = 0; i < 400; i++) {
      await sleep(50);
      const out = (await page("Runtime.evaluate", { expression: `JSON.stringify({ ...(window.__marks || {}), paint: (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime })`, returnByValue: true })) as { result?: { result?: { value?: string } } };
      const value = out.result?.result?.value;
      if (value) marks = JSON.parse(value);
      if (marks.editor) break;
    }
    if (!marks.editor && args.includes("--debug")) {
      const out = (await page("Runtime.evaluate", { expression: `document.body.innerText.slice(0, 300) + " | composer: " + (document.querySelector("[data-hearth-composer]") ? document.querySelector("[data-hearth-composer]").outerHTML.slice(0, 300) : "none")`, returnByValue: true })) as { result?: { result?: { value?: string } } };
      console.log("page said:", out.result?.result?.value);
    }
    results.push({ paint: marks.paint ?? null, studio: marks.studio ?? null, usable: marks.usable ?? null, editor: marks.editor ?? null });
    await browser.send("Target.closeTarget", { targetId: target.targetId });
    await browser.send("Target.disposeBrowserContext", { browserContextId: ctx.browserContextId }).catch(() => undefined);
    console.log(`run ${run + 1}: paint ${Math.round(marks.paint ?? NaN)} ms, studio ${Math.round(marks.studio ?? NaN)} ms, usable ${Math.round(marks.usable ?? NaN)} ms, editor ${Math.round(marks.editor ?? NaN)} ms`);
  }
  const median = (values: (number | null)[]) => { const v = values.filter((x): x is number => x !== null).sort((a, b) => a - b); return v.length ? Math.round(v[Math.floor(v.length / 2)]!) : null; };
  console.log(JSON.stringify({ dist: path.basename(path.dirname(dist)) + "/" + path.basename(dist), runs, cpuSlowdown: cpu, paint: median(results.map((r) => r.paint)), studio: median(results.map((r) => r.studio)), usable: median(results.map((r) => r.usable)), editor: median(results.map((r) => r.editor)), load: os.loadavg()[0]!.toFixed(2) }));
  browser.close();
  try { process.kill(-chrome.pid!, "SIGKILL"); } catch { /* gone */ }
  studio.server.close();
  fs.rmSync(profile, { recursive: true, force: true });
  process.exit(0);
}

void main();
