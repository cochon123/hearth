// What the studio may ask of the app itself: updates, where its services are, and to open a link. Against a stand-in for Electron's ipc: who is asked first, what is refused in words, and that installing an update
// asks the person only where it would cut work short.
import { beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => ({ handles: new Map<string, (...args: unknown[]) => unknown>() }));
vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => { electron.handles.set(channel, fn); } },
}));

import type { HearthUpdateState } from "../src/desktop/bridge";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { assertOpenableUrl, registerAppIpc, type AppIpcContext } from "./ipc-app";
import type { DesktopUpdater } from "./updater";

describe("a link the person is sent to", () => {
  it("is a web link, as the address says it", () => {
    expect(assertOpenableUrl("https://example.test/a?b=1#c")).toBe("https://example.test/a?b=1#c");
    expect(assertOpenableUrl("http://example.test")).toBe("http://example.test/");
    expect(assertOpenableUrl("  https://example.test/x ")).toBe("https://example.test/x");
  });

  it("is refused in words where it is anything else: a file, a script, an address of the app's own, or no address at all", () => {
    for (const bad of ["file:///etc/passwd", "javascript:alert(1)", "data:text/html,x", "hearth://x", "ftp://example.test/", "mailto:a@example.test"]) {
      expect(() => assertOpenableUrl(bad), bad).toThrow("Only http(s) links can be opened.");
    }
    for (const bad of ["", "not a link", "//example.test", "example.test/x"]) {
      expect(() => assertOpenableUrl(bad), JSON.stringify(bad)).toThrow("That link could not be opened.");
    }
    expect(() => assertOpenableUrl(undefined as unknown as string)).toThrow("That link could not be opened.");
  });
});

describe("the doors for the app itself", () => {
  let asked: string[];
  let refuse: boolean;
  let updater: DesktopUpdater | undefined;
  let working: boolean;
  let answer: boolean;
  let installs: number;
  let confirms: number;
  let opened: string[];
  let house: { url: string; token: string } | undefined;
  let agent: { url: string; token: string } | undefined;
  let checks: number;
  const state = (status: HearthUpdateState["status"]): HearthUpdateState => ({ status, currentVersion: "1.2.3" }) as HearthUpdateState;

  const call = (channel: string, ...args: unknown[]) => electron.handles.get(channel)!({ sender: "studio" }, ...args);

  beforeEach(() => {
    electron.handles.clear();
    asked = [];
    refuse = false;
    updater = undefined;
    working = false;
    answer = true;
    installs = 0;
    confirms = 0;
    checks = 0;
    opened = [];
    house = undefined;
    agent = undefined;
    const ctx: AppIpcContext = {
      assertSender: () => { asked.push("checked"); if (refuse) throw new Error("not the studio"); },
      updater: () => updater,
      currentVersion: () => "1.2.3",
      workInProgress: () => working,
      confirmUpdateStopsWork: async () => { confirms += 1; return answer; },
      installAndQuit: async () => { installs += 1; },
      houseEndpoint: () => house,
      agentEndpoint: async () => agent,
      openExternal: async (url) => { opened.push(url); },
    };
    registerAppIpc(ctx);
  });

  const fakeUpdater = (ready: boolean): DesktopUpdater => ({
    getState: () => state(ready ? "ready" : "idle"),
    check: async () => { checks += 1; return state("checking"); },
    readyToInstall: () => ready,
    install: () => undefined,
  });

  it("asks who is asking before anything, at every door, and does nothing for one that is not the studio", async () => {
    refuse = true;
    updater = fakeUpdater(true);
    house = { url: "ws://x", token: "t" };
    for (const [channel, args] of [
      [HEARTH_IPC.getUpdateState, []], [HEARTH_IPC.checkForUpdates, []], [HEARTH_IPC.installUpdate, []],
      [HEARTH_IPC.getHouseEndpoint, []], [HEARTH_IPC.getAgentEndpoint, []], [HEARTH_IPC.openExternalUrl, ["https://example.test/"]],
    ] as const) {
      await expect(Promise.resolve().then(() => call(channel, ...args)), channel).rejects.toThrow("not the studio");
    }
    expect(installs).toBe(0);
    expect(checks).toBe(0);
    expect(opened).toEqual([]);
  });

  describe("updates", () => {
    it("says there are none, and which version this is, in a copy that cannot update itself", async () => {
      expect(await call(HEARTH_IPC.getUpdateState)).toEqual({ status: "unavailable", currentVersion: "1.2.3" });
      expect(await call(HEARTH_IPC.checkForUpdates)).toEqual({ status: "unavailable", currentVersion: "1.2.3" });
    });

    it("says what the updater says, and checks when asked", async () => {
      updater = fakeUpdater(false);
      expect(await call(HEARTH_IPC.getUpdateState)).toMatchObject({ status: "idle" });
      expect(await call(HEARTH_IPC.checkForUpdates)).toMatchObject({ status: "checking" });
      expect(checks).toBe(1);
    });

    it("installs nothing that has not been downloaded", async () => {
      updater = fakeUpdater(false);
      await call(HEARTH_IPC.installUpdate);
      expect(installs).toBe(0);
      updater = undefined;
      await call(HEARTH_IPC.installUpdate);
      expect(installs).toBe(0);
    });

    it("installs at once where the AI is not in the middle of anything, without asking", async () => {
      updater = fakeUpdater(true);
      await call(HEARTH_IPC.installUpdate);
      expect(confirms).toBe(0);
      expect(installs).toBe(1);
    });

    it("asks first where it would cut work short, installs if the person says now, and waits if they say wait", async () => {
      updater = fakeUpdater(true);
      working = true;
      answer = false;
      await call(HEARTH_IPC.installUpdate);
      expect(confirms).toBe(1);
      expect(installs, "the person said wait").toBe(0);
      answer = true;
      await call(HEARTH_IPC.installUpdate);
      expect(confirms).toBe(2);
      expect(installs).toBe(1);
    });
  });

  describe("where its services are", () => {
    it("says where the houses are once the house service is up, and in words that it is not before", async () => {
      await expect(call(HEARTH_IPC.getHouseEndpoint)).rejects.toThrow("The house service is not ready yet.");
      house = { url: "ws://127.0.0.1:4712/house", token: "tok" };
      expect(await call(HEARTH_IPC.getHouseEndpoint)).toEqual(house);
    });

    it("says where the design partner is once it is up, and in words that it is not where there is none", async () => {
      await expect(call(HEARTH_IPC.getAgentEndpoint)).rejects.toThrow("The design partner is not ready yet.");
      agent = { url: "ws://127.0.0.1:4712/agent", token: "agent" };
      expect(await call(HEARTH_IPC.getAgentEndpoint)).toEqual(agent);
    });
  });

  describe("opening a link", () => {
    it("opens a web link in the person's browser, as the address says it", async () => {
      await call(HEARTH_IPC.openExternalUrl, "https://example.test/a");
      await call(HEARTH_IPC.openExternalUrl, " http://example.test ");
      expect(opened).toEqual(["https://example.test/a", "http://example.test/"]);
    });

    it("opens nothing else, and says why", async () => {
      await expect(call(HEARTH_IPC.openExternalUrl, "file:///etc/passwd")).rejects.toThrow("Only http(s) links can be opened.");
      await expect(call(HEARTH_IPC.openExternalUrl, "nonsense")).rejects.toThrow("That link could not be opened.");
      expect(opened).toEqual([]);
    });
  });
});
