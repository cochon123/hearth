// A small Chrome DevTools client: one tab of the headless Chrome the check started, driven over its WebSocket. Pictures are small JPEGs.
import fs from "node:fs";
import path from "node:path";
import WebSocket from "ws";

export class Tab {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.pending = new Map();
    this.logs = [];
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message}`));
        else resolve(msg.result);
      } else if (msg.method === "Runtime.consoleAPICalled") {
        const text = msg.params.args.map((a) => a.value ?? a.description ?? "").join(" ");
        if (msg.params.type === "error" || msg.params.type === "warning") this.logs.push(`${msg.params.type}: ${text}`.slice(0, 400));
      } else if (msg.method === "Runtime.exceptionThrown") {
        this.logs.push(`exception: ${msg.params.exceptionDetails?.exception?.description ?? msg.params.exceptionDetails?.text}`.slice(0, 600));
      }
    });
  }

  static async open(cdpPort, url = "about:blank") {
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json/new?${encodeURIComponent(url)}`, { method: "PUT" });
    const info = await res.json();
    const ws = new WebSocket(info.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
    await new Promise((resolve, reject) => {
      ws.once("open", resolve);
      ws.once("error", reject);
    });
    const tab = new Tab(ws);
    tab.id = info.id;
    tab.cdpPort = cdpPort;
    await tab.send("Page.enable");
    await tab.send("Runtime.enable");
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    return tab;
  }

  /** Attach to a page that is already there (the desktop shell's own window), the first whose address contains `match`. */
  static async attach(cdpPort, match, timeoutMs = 90000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json();
        const target = list.find((t) => t.type === "page" && t.url.includes(match));
        if (target) {
          const ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false, maxPayload: 256 * 1024 * 1024 });
          await new Promise((resolve, reject) => {
            ws.once("open", resolve);
            ws.once("error", reject);
          });
          const tab = new Tab(ws);
          tab.id = target.id;
          tab.cdpPort = cdpPort;
          await tab.send("Page.enable");
          await tab.send("Runtime.enable");
          return tab;
        }
      } catch {
        /* not up yet */
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`no page with ${match} on the desktop shell's debugging port`);
  }

  send(method, params = {}) {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** Run `body` (the text of an async function body) in the page and give back its JSON value. */
  async run(body, timeoutMs = 60000) {
    const expression = `(async () => { ${body} })().then((v) => JSON.stringify(v === undefined ? null : v))`;
    const result = await Promise.race([
      this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
      new Promise((_, reject) => setTimeout(() => reject(new Error(`page code timed out after ${timeoutMs} ms`)), timeoutMs)),
    ]);
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return JSON.parse(result.result.value);
  }

  async goto(url) {
    await this.send("Page.navigate", { url });
  }

  async waitFor(body, timeoutMs = 60000, every = 250) {
    const start = Date.now();
    let last;
    while (Date.now() - start < timeoutMs) {
      try {
        last = await this.run(body, 10000);
        if (last) return last;
      } catch (error) {
        last = String(error?.message ?? error);
      }
      await new Promise((r) => setTimeout(r, every));
    }
    throw new Error(`waited ${timeoutMs} ms for: ${body.slice(0, 160)} (last: ${JSON.stringify(last)?.slice(0, 200)})`);
  }

  /** A small JPEG of the page (half size, quality 40: 15 to 30 KB), saved under `dir`. */
  async shot(dir, name) {
    const size = await this.run("return { w: innerWidth, h: innerHeight };");
    const scale = size.w < 600 ? 0.6 : 0.5;
    const { data } = await this.send("Page.captureScreenshot", { format: "jpeg", quality: 40, optimizeForSpeed: true, clip: { x: 0, y: 0, width: size.w, height: size.h, scale } });
    const file = path.join(dir, `${name}.jpg`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  }

  // --- a mouse, as a person moves it (these arrive in the page as pointer events with a mouse) ---
  async mouse(type, x, y, extra = {}) {
    await this.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : type === "mouseMoved" ? (extra.buttons ?? 0) : 1, clickCount: 1, ...extra });
  }

  async click(x, y) {
    await this.mouse("mouseMoved", x, y);
    await this.mouse("mousePressed", x, y);
    await this.mouse("mouseReleased", x, y);
  }

  /** The right button, as a person clicks it to open a menu. */
  async rightClick(x, y) {
    await this.mouse("mouseMoved", x, y);
    await this.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "right", buttons: 2, clickCount: 1 });
    await this.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "right", buttons: 0, clickCount: 1 });
  }

  /** Press at `from`, move through a few steps to `to`, release; `modifiers` held throughout (8 is Shift). */
  async drag(from, to, steps = 8, modifiers = 0) {
    await this.mouse("mouseMoved", from.x, from.y, { modifiers });
    await this.mouse("mousePressed", from.x, from.y, { modifiers });
    for (let i = 1; i <= steps; i += 1) await this.mouse("mouseMoved", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, { buttons: 1, modifiers });
    await this.mouse("mouseReleased", to.x, to.y, { modifiers });
  }

  // --- fingers (touch emulation must be on: `phone()` or `touch(true)`) ---
  async touchEvent(type, points) {
    await this.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1, radiusX: 8, radiusY: 8, force: 1 })) });
  }

  async tap(x, y) {
    await this.touchEvent("touchStart", [{ x, y }]);
    await this.touchEvent("touchEnd", []);
  }

  /** Two fingers: from a gap of `gapA` px to a gap of `gapB`, around `centre`, in a few steps. */
  async pinch(centre, gapA, gapB, steps = 8) {
    const at = (gap) => [{ x: centre.x - gap / 2, y: centre.y }, { x: centre.x + gap / 2, y: centre.y }];
    await this.touchEvent("touchStart", at(gapA));
    for (let i = 1; i <= steps; i += 1) await this.touchEvent("touchMove", at(gapA + ((gapB - gapA) * i) / steps));
    await this.touchEvent("touchEnd", []);
  }

  /** One finger dragged from one place to another. */
  async swipe(from, to, steps = 8) {
    await this.touchEvent("touchStart", [from]);
    for (let i = 1; i <= steps; i += 1) await this.touchEvent("touchMove", [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps }]);
    await this.touchEvent("touchEnd", []);
  }

  async touch(on) {
    await this.send("Emulation.setTouchEmulationEnabled", { enabled: on, maxTouchPoints: 5 });
    await this.send("Emulation.setEmitTouchEventsForMouse", { enabled: false });
  }

  /** The size of a phone, with touch (390 x 844), or back to a desktop window. */
  async phone(on) {
    if (on) await this.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    else await this.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });
    await this.touch(on);
  }

  /** A window of this size: with touch and a phone's pixel ratio when `phone`, a mouse otherwise. */
  async viewport(width, height, phone = false) {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: phone ? 2 : 1, mobile: phone });
    await this.touch(phone);
  }

  /** A key held down for `ms` (movement keys of the walkthrough), or pressed once with modifiers. */
  async hold(key, code, ms) {
    await this.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
    await new Promise((r) => setTimeout(r, ms));
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
  }

  async type(text) {
    await this.send("Input.insertText", { text });
  }

  async key(key, code = key, modifiers = 0) {
    const vk = { Enter: 13, Tab: 9, " ": 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Escape: 27, Delete: 46, Backspace: 8, "+": 187, "-": 189 }[key] ?? key.toUpperCase().charCodeAt(0);
    const down = key === "Enter" ? { type: "keyDown", text: "\r" } : key === " " ? { type: "keyDown", text: " " } : { type: "rawKeyDown" };
    await this.send("Input.dispatchKeyEvent", { ...down, key, code, modifiers, windowsVirtualKeyCode: vk });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers, windowsVirtualKeyCode: vk });
  }

  async close() {
    try {
      await fetch(`http://127.0.0.1:${this.cdpPort}/json/close/${this.id}`);
    } catch {
      /* the tab is gone with Chrome */
    }
    this.ws.close();
  }
}
