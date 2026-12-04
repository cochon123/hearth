// The icon in the system tray while Hearth works in the background, against a stand-in for Electron's tray: when there is one, what it says, and what its menu offers.
import { beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => {
  type MenuItem = { label?: string; type?: string; enabled?: boolean; click?: () => void };
  class FakeTray {
    static all: FakeTray[] = [];
    static failToCreate = false;
    tooltip = "";
    menu: MenuItem[] = [];
    destroyed = false;
    handlers = new Map<string, () => void>();
    constructor(public image: { size: { width: number; height: number } }) {
      if (FakeTray.failToCreate) throw new Error("no tray on this desktop");
      FakeTray.all.push(this);
    }
    on(event: string, fn: () => void) { this.handlers.set(event, fn); }
    setToolTip(text: string) { this.tooltip = text; }
    setContextMenu(menu: MenuItem[]) { this.menu = menu; }
    destroy() { this.destroyed = true; }
  }
  const state = { iconEmpty: false, iconPaths: [] as string[] };
  return {
    FakeTray,
    state,
    nativeImage: {
      createFromPath: (path: string) => {
        state.iconPaths.push(path);
        return { isEmpty: () => state.iconEmpty, resize: (size: { width: number; height: number }) => ({ size }) };
      },
    },
    Menu: { buildFromTemplate: (template: MenuItem[]) => template },
  };
});

vi.mock("electron", () => ({ Tray: electron.FakeTray, nativeImage: electron.nativeImage, Menu: electron.Menu }));

import { BackgroundTray } from "./tray";

describe("the icon in the system tray", () => {
  let working: boolean;
  let log: string[];
  const make = () => new BackgroundTray({
    icon: () => "/app/hearth-logo.png",
    working: () => working,
    open: () => { log.push("open"); },
    stopWork: () => { log.push("stop"); },
    quit: () => { log.push("quit"); },
  });
  const current = () => electron.FakeTray.all.at(-1)!;

  beforeEach(() => {
    working = false;
    log = [];
    electron.FakeTray.all.length = 0;
    electron.FakeTray.failToCreate = false;
    electron.state.iconEmpty = false;
    electron.state.iconPaths.length = 0;
  });

  it("is made from the logo at the size of a tray icon, once, however often it is asked for", () => {
    const tray = make();
    expect(tray.exists).toBe(false);
    expect(tray.ensure()).toBe(true);
    expect(tray.ensure()).toBe(true);
    expect(electron.FakeTray.all).toHaveLength(1);
    expect(current().image.size).toEqual({ width: 20, height: 20 });
    expect(electron.state.iconPaths).toEqual(["/app/hearth-logo.png"]);
    expect(tray.exists).toBe(true);
  });

  it("opens Hearth on a click or a double click", () => {
    make().ensure();
    current().handlers.get("click")!();
    current().handlers.get("double-click")!();
    expect(log).toEqual(["open", "open"]);
  });

  it("is not made where the logo is missing, and can be tried again", () => {
    electron.state.iconEmpty = true;
    const tray = make();
    expect(tray.ensure()).toBe(false);
    expect(tray.exists).toBe(false);
    electron.state.iconEmpty = false;
    expect(tray.ensure()).toBe(true);
  });

  it("is not made where the desktop has no tray, and is not an error", () => {
    electron.FakeTray.failToCreate = true;
    const tray = make();
    expect(tray.ensure()).toBe(false);
    expect(tray.exists).toBe(false);
    expect(() => tray.update()).not.toThrow();
  });

  it("says nothing until it is updated, and then says what is so", () => {
    const tray = make();
    tray.ensure();
    expect(current().tooltip).toBe("");
    tray.update();
    expect(current().tooltip).toBe("Hearth is running in the background");
    working = true;
    tray.update();
    expect(current().tooltip).toBe("Hearth is working in the background");
  });

  it("offers to open Hearth, to stop the design pass only while one is running, and to quit", () => {
    const tray = make();
    tray.ensure();
    tray.update();
    const labels = () => current().menu.filter((item) => item.type !== "separator").map((item) => [item.label, item.enabled]);
    expect(labels()).toEqual([["Open Hearth", undefined], ["Stop design pass", false], ["Quit Hearth", undefined]]);
    working = true;
    tray.update();
    expect(labels()).toEqual([["Open Hearth", undefined], ["Stop design pass", true], ["Quit Hearth", undefined]]);
    for (const item of current().menu) item.click?.();
    expect(log).toEqual(["open", "stop", "quit"]);
  });

  it("is gone when it is destroyed, and is made again when it is next asked for", () => {
    const tray = make();
    tray.ensure();
    const first = current();
    tray.destroy();
    expect(first.destroyed).toBe(true);
    expect(tray.exists).toBe(false);
    expect(() => tray.update()).not.toThrow();
    tray.ensure();
    expect(electron.FakeTray.all).toHaveLength(2);
  });
});
