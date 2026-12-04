/**
 * The desktop app's Platform: the preload bridge (`desktop/preload.ts`), wrapped. This is the one renderer file that reads `window.hearthDesktop`.
 * The house library and the shared copy are loaded when first asked for, as in `./browser.ts`.
 */
import { isHearthDesktopBridge, type HearthDesktopBridge } from "@/desktop/bridge";
import { resolveDaemonEndpoint } from "@/agent/client/endpoint";
import { createBrowserLog, toThreadLogLines } from "@/agent/client/persist";
import { shouldPersistEvent, type ThreadLogStore } from "@/agent/client/thread-log";
import { fromStatus } from "@/editor/experience/codex";
import { UPDATES_UNAVAILABLE } from "@/editor/experience/app-update";
import { desktopHouseLink } from "@/editor/house-link";
import type { BroughtIn, Platform } from "./types";

/** The bridge the desktop app's preload exposes, or undefined in a browser. */
export function readDesktopBridge(): HearthDesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = window.hearthDesktop;
  return isHearthDesktopBridge(candidate) ? candidate : undefined;
}

function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/** A house's conversations in `.hearth/threads` beside the house, through the app. */
function folderLog(bridge: HearthDesktopBridge, projectPath: string): ThreadLogStore {
  return {
    async readAll(threadId) {
      return toThreadLogLines(await bridge.readThreadLog(threadId, { projectPath }));
    },
    async readAfter(threadId, afterSeq) {
      return toThreadLogLines(await bridge.readThreadLog(threadId, { projectPath, afterSeq }), afterSeq);
    },
    async append(threadId, events) {
      const persistable = events.filter(shouldPersistEvent);
      if (persistable.length === 0) return;
      await bridge.saveThreadLog(threadId, persistable.map((event) => ({ event })), { projectPath });
    },
    async list() {
      const rows = await bridge.listThreads();
      return rows.map((row) => row.threadId);
    },
    async remove(threadId) {
      await bridge.deleteThreadLog(threadId);
    },
  };
}

async function bringInWithDialog(bridge: HearthDesktopBridge): Promise<BroughtIn> {
  const { createStoredHouse, openStoredHouse } = await import("@/editor/houses");
  // The app brings a file in as a house of its library (and its history, where the file carried one); the house is then opened from the service like any other.
  if (bridge.importFile) {
    try {
      const imported = await bridge.importFile();
      if (!imported) return { ok: false, reason: "cancelled", message: "No house was brought in." };
      const live = (await openStoredHouse(imported.model.id)) ?? (await createStoredHouse(imported.model, "imported"));
      return {
        ok: true,
        project: { name: imported.name, path: imported.path, kind: "imported", model: live.model, persistence: "desktop", live },
        count: imported.importedCount ?? 1,
        entries: null,
      };
    } catch (err) {
      return { ok: false, reason: "failed", message: errorText(err, "Could not bring in that house.") };
    }
  }
  try {
    const opened = await bridge.openProject();
    if (!opened) return { ok: false, reason: "cancelled", message: "No project was opened." };
    const live = await createStoredHouse(opened.model, "migrated");
    return { ok: true, project: { name: opened.name, path: opened.path, kind: "opened", model: live.model, persistence: "desktop", live }, count: 1, entries: null };
  } catch (err) {
    return { ok: false, reason: "failed", message: errorText(err, "Could not open the project.") };
  }
}

export function createDesktopPlatform(bridge: HearthDesktopBridge): Platform {
  const os = typeof bridge.platform === "string" && bridge.platform.length > 0 ? bridge.platform : "linux";
  return {
    kind: "desktop",
    os,
    input: { touchpadPinch: bridge.touchpadPinch !== false },
    window: {
      chrome: { dragRegion: true, trafficLightInset: os === "darwin" },
      onState: (listener) => (typeof bridge.onWindowState === "function" ? bridge.onWindowState(listener) : () => {}),
      setTheme: async (dark) => {
        await bridge.setWindowChromeTheme?.(dark);
      },
      onBeforeClose: (flush) => (typeof bridge.onBeforeClose === "function" ? bridge.onBeforeClose(flush) : () => {}),
    },
    houses: {
      link: () => desktopHouseLink(async () => (bridge.getHouseEndpoint ? bridge.getHouseEndpoint() : null)),
      persistence: "desktop",
      appLibrary: true,
      single: false,
      current: async () => (await bridge.getProject()) ?? null,
      noteOpened: async (id) => {
        if (!bridge.openLibraryEntry) return { path: null };
        try {
          const entry = await bridge.openLibraryEntry(id);
          return entry ? { path: entry.path, name: entry.name } : { path: null };
        } catch {
          return { path: null };
        }
      },
      openRecentFolder: async (path) => {
        if (!bridge.switchProject) return null;
        try {
          const opened = await bridge.switchProject(path);
          return opened ? { opened } : { failed: "That house folder could not be opened." };
        } catch (err) {
          return { failed: errorText(err, "Could not open that house.") };
        }
      },
      nativePicker: true,
      bringIn: () => bringInWithDialog(bridge),
      forget: async (id) => {
        await bridge.deleteLibraryEntry?.(id);
      },
      handOver: async () => null,
    },
    files: {
      downloads: false,
      shareCopy: async (model) => {
        const { historyToShare } = await import("@/editor/house-copy");
        await bridge.exportFile(model.id, "hearth", model, historyToShare(model));
      },
      sendToProgram: async (program, model) => {
        await bridge.exportFile(model.id, program, model);
      },
      printPdf: async (model, editor) => {
        const { documentOfShape } = await import("@/core/building-source");
        return bridge.exportPrintPdf(model, editor, documentOfShape(model));
      },
      backUp: async () => {
        const savedTo = await bridge.backupLibrary();
        return savedTo ? { savedTo } : null;
      },
    },
    conversations: {
      // the app's log needs the folder of an open house; a house with none keeps its conversations in the window's own storage until it has one
      log: (houseId, projectPath) => (projectPath && typeof bridge.saveThreadLog === "function" ? folderLog(bridge, projectPath) : createBrowserLog(houseId)),
      recent: typeof bridge.listRecentThreads === "function"
        ? { list: () => bridge.listRecentThreads(), read: (threadId, projectPath) => bridge.readThreadLog(threadId, { projectPath }) }
        : null,
      remove: async (threadId, owner) => {
        if (typeof bridge.deleteThreadLog !== "function") return false;
        await bridge.deleteThreadLog(threadId, owner);
        return true;
      },
    },
    ai: {
      source: "desktop",
      needsPairing: false,
      supplied: false,
      endpoint: async () => {
        try {
          const endpoint = await bridge.getAgentEndpoint();
          if (endpoint && typeof endpoint.url === "string" && endpoint.url.trim()) {
            return { url: endpoint.url, token: typeof endpoint.token === "string" ? endpoint.token : "" };
          }
        } catch {
          /* the app's socket is not up: the studio's own server may still hand the page one */
        }
        return resolveDaemonEndpoint();
      },
      status: async () => {
        try {
          return fromStatus(await bridge.getCodexStatus(), "desktop");
        } catch (err) {
          return { installed: false, authenticated: false, source: "desktop", message: errorText(err, "Could not read ChatGPT status from the desktop app.") };
        }
      },
      signIn: async (options) => {
        try {
          return fromStatus(await bridge.loginCodex(options), "desktop");
        } catch (err) {
          return { installed: true, authenticated: false, source: "desktop", message: errorText(err, "ChatGPT sign-in did not finish.") };
        }
      },
      showSignInPage: () => {},
      account: () => bridge.getAccountSettings(),
      setAccount: (next) => bridge.setAccountSettings(next),
    },
    updates: {
      state: () => bridge.getUpdateState?.() ?? Promise.resolve(UPDATES_UNAVAILABLE),
      check: () => bridge.checkForUpdates?.() ?? Promise.resolve(UPDATES_UNAVAILABLE),
      install: () => bridge.installUpdate?.() ?? Promise.resolve(),
      onState: (listener) => bridge.onUpdateState?.(listener) ?? (() => {}),
    },
  };
}
