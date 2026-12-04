// The studio's window and what the page may ask of it, against a stand-in for Electron's window: what it is made with (a sandbox, no Node, no webview), where the page may go, what a link does, how it looks under each
// system, and what closing it means.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => {
  type Handler = (...args: any[]) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
  class FakeWindow {
    static all: FakeWindow[] = [];
    destroyed = false;
    maximized = false;
    fullScreen = false;
    calls: string[] = [];
    handlers = new Map<string, Handler[]>();
    contents = new Map<string, Handler[]>();
    openHandler: ((details: { url: string }) => unknown) | undefined;
    sent: { channel: string; payload: unknown }[] = [];
    sendThrows = false;
    overlayThrows = false;
    background: string | undefined;
    overlay: unknown;
    webContents = {
      on: (event: string, fn: Handler) => { this.contents.set(event, [...(this.contents.get(event) ?? []), fn]); },
      setWindowOpenHandler: (fn: (details: { url: string }) => unknown) => { this.openHandler = fn; },
      send: (channel: string, payload: unknown) => { if (this.sendThrows) throw new Error("not ready"); this.sent.push({ channel, payload }); },
    };
    constructor(public options: Record<string, any>) { FakeWindow.all.push(this); } // eslint-disable-line @typescript-eslint/no-explicit-any
    on(event: string, fn: Handler) { this.handlers.set(event, [...(this.handlers.get(event) ?? []), fn]); }
    emit(event: string, ...args: unknown[]) { for (const fn of this.handlers.get(event) ?? []) fn(...args); }
    navigate(url: string): { prevented: boolean } {
      let prevented = false;
      for (const fn of this.contents.get("will-navigate") ?? []) fn({ preventDefault: () => { prevented = true; } }, url);
      return { prevented };
    }
    show() { this.calls.push("show"); }
    isDestroyed() { return this.destroyed; }
    isMaximized() { return this.maximized; }
    isFullScreen() { return this.fullScreen; }
    minimize() { this.calls.push("minimize"); }
    maximize() { this.calls.push("maximize"); this.maximized = true; }
    unmaximize() { this.calls.push("unmaximize"); this.maximized = false; }
    close() { this.calls.push("close"); }
    setBackgroundColor(color: string) { this.background = color; }
    setTitleBarOverlay(overlay: unknown) { if (this.overlayThrows) throw new Error("unavailable"); this.overlay = overlay; }
  }
  const handles = new Map<string, Handler>();
  return {
    FakeWindow,
    handles,
    theme: { shouldUseDarkColors: false },
    openExternal: vi.fn(async () => undefined),
  };
});

vi.mock("electron", () => ({
  BrowserWindow: electron.FakeWindow,
  nativeTheme: electron.theme,
  shell: { openExternal: electron.openExternal },
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => { electron.handles.set(channel, fn); } },
}));

import { HEARTH_IPC, NO_TOUCHPAD_PINCH_SWITCH } from "../src/desktop/ipc";
import { registerWindowIpc } from "./ipc-window";
import { openStudioWindow, runWindowAction, setChromeTheme, type StudioWindowOptions } from "./window";

const Fake = electron.FakeWindow;
type Win = InstanceType<typeof Fake>;

describe("the studio's window", () => {
  let dir: string;
  let origin: string;
  let closing: boolean;
  let closeRequests: number;
  const realPlatform = process.platform;
  const platform = (value: NodeJS.Platform) => Object.defineProperty(process, "platform", { value, configurable: true });

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-window-"));
    origin = "http://127.0.0.1:4711";
    closing = false;
    closeRequests = 0;
    Fake.all.length = 0;
    electron.theme.shouldUseDarkColors = false;
    electron.openExternal.mockClear();
    platform("linux");
  });
  afterEach(() => {
    platform(realPlatform);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const open = (extra: Partial<StudioWindowOptions> = {}): Win => {
    openStudioWindow({
      origin: () => origin,
      icon: path.join(dir, "no-icon.png"),
      preload: "/app/preload.cjs",
      touchpadPinch: true,
      closing: () => closing,
      onCloseRequested: () => { closeRequests += 1; },
      ...extra,
    });
    return Fake.all.at(-1)!;
  };

  describe("what the page in it can do", () => {
    it("is sandboxed, with no Node and no webview, and may not navigate by dropping a file on it", () => {
      const prefs = open().options.webPreferences;
      expect(prefs).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, navigateOnDragDrop: false, preload: "/app/preload.cjs" });
    });

    it("has the touchpad's pinch to itself, or has it switched off", () => {
      expect(open({ touchpadPinch: true }).options.webPreferences.additionalArguments).toEqual([]);
      expect(open({ touchpadPinch: false }).options.webPreferences.additionalArguments).toEqual([NO_TOUCHPAD_PINCH_SWITCH]);
    });

    it("may go only to the studio's own address, wherever that is when it asks", () => {
      const win = open();
      expect(win.navigate("http://127.0.0.1:4711/some/page").prevented).toBe(false);
      expect(win.navigate("https://example.test/").prevented).toBe(true);
      expect(win.navigate("http://127.0.0.1:9999/").prevented, "another port is another origin").toBe(true);
      expect(win.navigate("not a url").prevented).toBe(true);
      origin = "http://127.0.0.1:4720";
      expect(win.navigate("http://127.0.0.1:4720/").prevented, "the studio moved").toBe(false);
      expect(win.navigate("http://127.0.0.1:4711/").prevented).toBe(true);
    });

    it("opens a web link in the person's browser and never in a window of its own, and opens nothing else", () => {
      const win = open();
      for (const url of ["https://example.test/a", "http://example.test/b"]) {
        expect(win.openHandler!({ url })).toEqual({ action: "deny" });
      }
      expect(electron.openExternal.mock.calls.map((call) => (call as unknown as [string])[0])).toEqual(["https://example.test/a", "http://example.test/b"]);
      electron.openExternal.mockClear();
      for (const url of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "hearth://x", ""]) {
        expect(win.openHandler!({ url }), url).toEqual({ action: "deny" });
      }
      expect(electron.openExternal).not.toHaveBeenCalled();
    });
  });

  describe("how it looks", () => {
    it("is hidden until it is ready, and then shown", () => {
      const win = open();
      expect(win.options.show).toBe(false);
      win.emit("ready-to-show");
      expect(win.calls).toContain("show");
    });

    it("is opaque with the page's own title bar under the controls on Windows and Linux, light or dark", () => {
      const light = open();
      expect(light.options).toMatchObject({ transparent: false, titleBarStyle: "hidden", backgroundColor: "#ffffff", titleBarOverlay: { color: "#01000000", symbolColor: "#1f2937", height: 40 } });
      electron.theme.shouldUseDarkColors = true;
      const dark = open();
      expect(dark.options).toMatchObject({ backgroundColor: "#0a0a0a", titleBarOverlay: { symbolColor: "#f8fafc" } });
    });

    it("is transparent with the system's own controls on macOS, and no overlay", () => {
      platform("darwin");
      const win = open();
      expect(win.options).toMatchObject({ transparent: true, titleBarStyle: "hiddenInset", backgroundColor: "#00000000", trafficLightPosition: { x: 16, y: 16 } });
      expect(win.options.titleBarOverlay).toBeUndefined();
    });

    it("has the icon where the file is there, and none where it is not", () => {
      expect(open().options.icon).toBeUndefined();
      const icon = path.join(dir, "icon.png");
      fs.writeFileSync(icon, "png");
      expect(open({ icon }).options.icon).toBe(icon);
    });

    it("tells the page when it is maximized or full screen, so that it can drop its rounded border", () => {
      const win = open();
      win.maximized = true;
      win.emit("maximize");
      win.maximized = false;
      win.fullScreen = true;
      win.emit("enter-full-screen");
      win.fullScreen = false;
      win.emit("leave-full-screen");
      win.emit("unmaximize");
      expect(win.sent.map((message) => message.payload)).toEqual([{ maximized: true }, { maximized: true }, { maximized: false }, { maximized: false }]);
      expect(new Set(win.sent.map((message) => message.channel))).toEqual(new Set([HEARTH_IPC.windowState]));
    });

    it("says nothing to a window that is gone, and is not stopped by a page that is not ready to hear it", () => {
      const win = open();
      win.sendThrows = true;
      expect(() => win.emit("maximize")).not.toThrow();
      win.sendThrows = false;
      win.destroyed = true;
      win.emit("maximize");
      expect(win.sent).toEqual([]);
    });
  });

  describe("closing it", () => {
    it("is not closed when the person closes it: what is done about it is asked for, once", () => {
      const win = open();
      let prevented = false;
      win.emit("close", { preventDefault: () => { prevented = true; } });
      expect(prevented).toBe(true);
      expect(closeRequests).toBe(1);
    });

    it("is closed where Hearth is closing", () => {
      closing = true;
      const win = open();
      let prevented = false;
      win.emit("close", { preventDefault: () => { prevented = true; } });
      expect(prevented).toBe(false);
      expect(closeRequests).toBe(0);
    });
  });

  describe("what the page may ask of it", () => {
    it("changes the title bar's colours with the page's own light or dark, on Windows and Linux", () => {
      const win = open();
      setChromeTheme(win as never, true);
      expect(win.background).toBe("#0a0a0a");
      expect(win.overlay).toEqual({ color: "#01000000", symbolColor: "#f8fafc", height: 40 });
      setChromeTheme(win as never, false);
      expect(win.background).toBe("#ffffff");
      expect(win.overlay).toEqual({ color: "#01000000", symbolColor: "#1f2937", height: 40 });
    });

    it("leaves the title bar to the system on macOS, and is not stopped where the overlay is not available", () => {
      const win = open();
      platform("darwin");
      setChromeTheme(win as never, true);
      expect(win.background).toBeUndefined();
      platform("linux");
      win.overlayThrows = true;
      expect(() => setChromeTheme(win as never, true)).not.toThrow();
      expect(win.background).toBe("#0a0a0a");
    });

    it("minimizes, maximizes and restores, and closes, and ignores anything else it is told", () => {
      const win = open();
      runWindowAction(win as never, "minimize");
      runWindowAction(win as never, "toggleMaximize");
      runWindowAction(win as never, "toggleMaximize");
      runWindowAction(win as never, "close");
      for (const other of ["destroy", "", 7, null, undefined, { action: "close" }]) runWindowAction(win as never, other);
      expect(win.calls).toEqual(["minimize", "maximize", "unmaximize", "close"]);
    });
  });

  describe("the doors", () => {
    let win: Win | null;
    let asked: string[];
    let refuse: boolean;
    const call = (channel: string, ...args: unknown[]) => electron.handles.get(channel)!({ sender: "studio" }, ...args);

    beforeEach(() => {
      win = open();
      asked = [];
      refuse = false;
      registerWindowIpc({
        window: () => win as never,
        assertSender: () => { asked.push("checked"); if (refuse) throw new Error("not the studio"); },
      });
    });

    it("asks who is asking first, and does nothing for one that is not the studio", () => {
      refuse = true;
      expect(() => call(HEARTH_IPC.windowAction, "minimize")).toThrow("not the studio");
      expect(() => call(HEARTH_IPC.setWindowChromeTheme, true)).toThrow("not the studio");
      expect(win!.calls).toEqual([]);
      expect(win!.background).toBeUndefined();
    });

    it("does what the studio asks of its window", () => {
      call(HEARTH_IPC.windowAction, "minimize");
      call(HEARTH_IPC.setWindowChromeTheme, true);
      expect(win!.calls).toEqual(["minimize"]);
      expect(win!.background).toBe("#0a0a0a");
      expect(asked).toHaveLength(2);
    });

    it("takes only a true or a false for the colours, and nothing for a window that is gone or not open", () => {
      for (const odd of ["dark", 1, null, undefined]) call(HEARTH_IPC.setWindowChromeTheme, odd);
      expect(win!.background).toBeUndefined();
      win!.destroyed = true;
      call(HEARTH_IPC.windowAction, "minimize");
      call(HEARTH_IPC.setWindowChromeTheme, true);
      win = null;
      expect(() => call(HEARTH_IPC.windowAction, "minimize")).not.toThrow();
      expect(() => call(HEARTH_IPC.setWindowChromeTheme, true)).not.toThrow();
      expect(Fake.all.at(-1)!.calls).toEqual([]);
    });
  });
});
