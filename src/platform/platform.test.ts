import "@/editor/studio-ready.fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HearthDesktopBridge } from "@/desktop/bridge";
import { createWheelGestureReader } from "@/editor/canvas/wheel-gesture";
import { switchOpenProject } from "@/editor/experience/project";
import { clearHouseSnapshotsForTests } from "@/editor/experience/project-cache";
import { setHouseLink } from "@/editor/house-link";
import { memoryHouseLink } from "@/editor/house-link-memory";
import { backupText, createStoredHouse, listHouses, openStoredHouse } from "@/editor/houses";
import { useExperienceStore } from "@/editor/experience/store";
import { createBrowserPlatform } from "./browser";
import { createDesktopPlatform } from "./desktop";
import { choosePlatform, platform, setPlatformForTest } from "./index";

const bridge = (members: Partial<HearthDesktopBridge>) =>
  ({ getCodexStatus: vi.fn(), loginCodex: vi.fn(), createProject: vi.fn(), openProject: vi.fn(), getProject: vi.fn(), getAgentEndpoint: vi.fn(), ...members }) as HearthDesktopBridge;

/** A trackpad's two-finger scroll, as the wheel readers see it: small pixel deltas, sideways as well as down. */
const trackpadScroll = { deltaX: 3, deltaY: 4, deltaMode: 0, ctrlKey: false, timeStamp: 1000 };

beforeEach(() => {
  setHouseLink(memoryHouseLink());
  clearHouseSnapshotsForTests();
  useExperienceStore.setState({ recents: [], project: null });
});

afterEach(() => {
  setPlatformForTest(null);
  vi.unstubAllGlobals();
});

describe("choosing the Platform", () => {
  it("is the desktop where the app's bridge is on the window, and a browser where it is not", () => {
    vi.stubGlobal("window", { hearthDesktop: bridge({ platform: "win32" }) });
    expect(choosePlatform()).toMatchObject({ kind: "desktop", os: "win32" });
    vi.stubGlobal("window", {});
    expect(choosePlatform()).toMatchObject({ kind: "browser", os: null });
  });

  it("is chosen once: later reads get the same one", () => {
    setPlatformForTest(createDesktopPlatform(bridge({ platform: "darwin" })));
    expect(platform()).toBe(platform());
    expect(platform().os).toBe("darwin");
  });
});

describe("ledger S30: the Linux app's X11 window", () => {
  it("a bridge that says no touchpad pinch arrives gives the plan's and 3D's wheel readers no pinch", () => {
    setPlatformForTest(createDesktopPlatform(bridge({ platform: "linux", touchpadPinch: false })));
    expect(platform().input.touchpadPinch).toBe(false);
    // the readers the plan and 3D make: `createWheelGestureReader({ pinch: platform().input.touchpadPinch })`
    expect(createWheelGestureReader({ pinch: platform().input.touchpadPinch })(trackpadScroll)).toBe("wheel");
  });

  it("everywhere else a trackpad's scroll is a swipe", () => {
    setPlatformForTest(createDesktopPlatform(bridge({ platform: "linux" })));
    expect(createWheelGestureReader({ pinch: platform().input.touchpadPinch })(trackpadScroll)).toBe("swipe");
    setPlatformForTest(createBrowserPlatform());
    expect(createWheelGestureReader({ pinch: platform().input.touchpadPinch })(trackpadScroll)).toBe("swipe");
  });
});

describe("the window's chrome on each system", () => {
  it("the desktop's top bar is the drag strip, with room for macOS's buttons on a Mac only", () => {
    for (const os of ["darwin", "win32", "linux"] as const) {
      const { chrome } = createDesktopPlatform(bridge({ platform: os })).window;
      expect(chrome).toEqual({ dragRegion: true, trafficLightInset: os === "darwin" });
    }
    expect(createBrowserPlatform().window.chrome).toEqual({ dragRegion: false, trafficLightInset: false });
  });
});

describe("the house contract", () => {
  it("a desktop recent that is an old house folder opens through the app, is adopted into the library, and opens by its id afterwards", async () => {
    const old = { ...createEmptyHouse(), id: "house_old_folder", name: "Old cabin" };
    const switchProject = vi.fn(async (path: string) => ({ name: "Old cabin", path, model: old }));
    setPlatformForTest(createDesktopPlatform(bridge({ switchProject })));

    const opened = await switchOpenProject({ name: "Old cabin", path: "/home/me/Old cabin", kind: "opened" });
    expect(switchProject).toHaveBeenCalledWith("/home/me/Old cabin");
    expect(opened).toMatchObject({ ok: true, project: { name: "Old cabin", path: "/home/me/Old cabin", kind: "opened", persistence: "desktop" } });
    if (!opened.ok) return;
    const id = opened.project.model.id;
    expect((await listHouses()).some((row) => row.id === id)).toBe(true);

    clearHouseSnapshotsForTests();
    const again = await switchOpenProject({ name: "Old cabin", path: null, kind: "opened", houseId: id });
    expect(again).toMatchObject({ ok: true, project: { name: "Old cabin" } });
    expect(switchProject).toHaveBeenCalledTimes(1);
  });

  it("a folder the app has already adopted into its library is opened from the service, not given to it twice", async () => {
    const adopted = { ...createEmptyHouse(), id: "house_adopted_folder", name: "Old barn" };
    await createStoredHouse(adopted, "migrated");
    const switchProject = vi.fn(async (path: string) => ({ name: "Old barn", path, model: adopted, id: adopted.id }));
    setPlatformForTest(createDesktopPlatform(bridge({ switchProject })));
    const opened = await switchOpenProject({ name: "Old barn", path: "/home/me/Old barn", kind: "opened" });
    expect(opened).toMatchObject({ ok: true, project: { name: "Old barn", persistence: "desktop" } });
    if (opened.ok) expect(opened.project.model.id).toBe(adopted.id);
    expect((await listHouses()).filter((row) => row.name === "Old barn")).toHaveLength(1);
  });

  it("a browser has no such recent, and says so plainly", async () => {
    setPlatformForTest(createBrowserPlatform());
    const opened = await switchOpenProject({ name: "Old cabin", path: "/home/me/Old cabin", kind: "opened" });
    expect(opened).toEqual({ ok: false, reason: "failed", message: "That house is no longer saved here." });
  });

  it("a backup brought back in a browser restores every house with its history, and says how many", async () => {
    setPlatformForTest(createBrowserPlatform());
    const kept = new Map<string, number>();
    for (const name of ["First", "Second"]) kept.set(name, (await createStoredHouse({ ...createEmptyHouse(), id: `house_backup_${name}`, name }, "scratch")).history.entries.length);
    const { text, count } = await backupText();
    expect((JSON.parse(text) as { entries: Array<{ history?: string }> }).entries.every((entry) => typeof entry.history === "string")).toBe(true);
    const brought = await platform().houses.bringIn(new File([text], "hearth-backup.json", { type: "application/json" }));
    expect(brought.ok).toBe(true);
    if (!brought.ok) return;
    expect(brought.count).toBe(count);
    expect(brought.entries?.map((row) => row.name)).toEqual(expect.arrayContaining(["First", "Second"]));
    for (const row of brought.entries ?? []) {
      if (kept.has(row.name)) expect((await openStoredHouse(row.id))?.history.entries.length).toBe(kept.get(row.name));
    }
  });

  it("a file that is not a house copy is refused in words", async () => {
    setPlatformForTest(createBrowserPlatform());
    const brought = await platform().houses.bringIn(new File(["not json"], "plan.svg"));
    expect(brought).toEqual({ ok: false, reason: "failed", message: "That house copy is not valid. Plans and sheets can't be reopened for editing." });
  });

  it("on the desktop, bringing houses in is the app's own dialog, and the houses open from the library", async () => {
    const backup = { ...createEmptyHouse(), id: "house_from_zip", name: "From the zip" };
    await createStoredHouse(backup, "imported");
    const importFile = vi.fn(async () => ({ name: "From the zip", path: "/library/house_from_zip", model: backup, id: backup.id, importedCount: 3 }));
    setPlatformForTest(createDesktopPlatform(bridge({ importFile })));
    expect(platform().houses.nativePicker).toBe(true);
    const brought = await platform().houses.bringIn();
    expect(importFile).toHaveBeenCalledOnce();
    expect(brought).toMatchObject({ ok: true, count: 3, entries: null, project: { kind: "imported", persistence: "desktop", name: "From the zip" } });
  });
});
