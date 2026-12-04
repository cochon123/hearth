import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type {
  AgentEndpoint,
  CodexStatus,
  HearthAccountSettings,
  HearthDesktopBridge,
  HearthDesktopProject,
  HearthUpdateState,
  HearthWindowState,
  PrintPdfResult,
  RecentProjectRef,
  RecentThreadLogInfo,
  ThreadLogInfo,
} from "../src/desktop/bridge";
import { HEARTH_DEFAULT_CODEX_MODEL } from "../src/agent/default-model";
import { HEARTH_IPC, NO_TOUCHPAD_PINCH_SWITCH } from "../src/desktop/ipc";

let beforeClose: ((mode: "background" | "final") => Promise<void>) | null = null;

ipcRenderer.on(HEARTH_IPC.beforeClose, (_event, payload: { id?: number; mode?: "background" | "final" } = {}) => {
  void (async () => {
    try {
      await beforeClose?.(payload?.mode === "background" ? "background" : "final");
      ipcRenderer.send(HEARTH_IPC.beforeCloseAck, { ok: true, id: payload?.id });
    } catch (err) {
      ipcRenderer.send(HEARTH_IPC.beforeCloseAck, {
        ok: false,
        id: payload?.id,
        error: err instanceof Error ? err.message : "The studio could not flush the house before close.",
      });
    }
  })();
});

const hearthDesktop: HearthDesktopBridge = {
  // Electron exposes the client platform in its sandboxed preload process.
  platform: process.platform,
  touchpadPinch: !process.argv.includes(NO_TOUCHPAD_PINCH_SWITCH),
  getCodexStatus: () => ipcRenderer.invoke(HEARTH_IPC.getCodexStatus) as Promise<CodexStatus>,
  loginCodex: (options) =>
    ipcRenderer.invoke(HEARTH_IPC.loginCodex, options) as Promise<CodexStatus>,
  createProject: (name, model) =>
    ipcRenderer.invoke(HEARTH_IPC.createProject, { name, model }) as Promise<HearthDesktopProject | null>,
  openProject: () => ipcRenderer.invoke(HEARTH_IPC.openProject) as Promise<HearthDesktopProject | null>,
  switchProject: (projectPath) =>
    ipcRenderer.invoke(HEARTH_IPC.switchProject, { path: projectPath }) as Promise<HearthDesktopProject | null>,
  listRecentProjects: () =>
    ipcRenderer.invoke(HEARTH_IPC.listRecentProjects) as Promise<RecentProjectRef[]>,
  getProject: () => ipcRenderer.invoke(HEARTH_IPC.getProject) as Promise<HearthDesktopProject | null>,
  openLibraryEntry: (id) =>
    ipcRenderer.invoke(HEARTH_IPC.openLibraryEntry, { id }) as Promise<HearthDesktopProject | null>,
  deleteLibraryEntry: (id) =>
    ipcRenderer.invoke(HEARTH_IPC.deleteLibraryEntry, { id }) as Promise<void>,
  importFile: () => ipcRenderer.invoke(HEARTH_IPC.importFile) as Promise<HearthDesktopProject | null>,
  exportFile: (id, format, model, history) =>
    ipcRenderer.invoke(HEARTH_IPC.exportFile, { id, format, model, history }) as Promise<void>,
  exportPrintPdf: (model, editor, document) =>
    ipcRenderer.invoke(HEARTH_IPC.exportPrintPdf, { model, editor, document }) as Promise<PrintPdfResult | null>,
  backupLibrary: () => ipcRenderer.invoke(HEARTH_IPC.backupLibrary) as Promise<string | null>,
  getAgentEndpoint: () => ipcRenderer.invoke(HEARTH_IPC.getAgentEndpoint) as Promise<AgentEndpoint>,
  getHouseEndpoint: () => ipcRenderer.invoke(HEARTH_IPC.getHouseEndpoint) as Promise<AgentEndpoint>,
  getAccountSettings: () =>
    ipcRenderer.invoke(HEARTH_IPC.getAccountSettings) as Promise<HearthAccountSettings>,
  setAccountSettings: (next) =>
    ipcRenderer.invoke(HEARTH_IPC.setAccountSettings, next) as Promise<HearthAccountSettings>,
  openExternalUrl: (url) => ipcRenderer.invoke(HEARTH_IPC.openExternalUrl, url) as Promise<void>,
  saveThreadLog: (threadId, lines, options) =>
    ipcRenderer.invoke(HEARTH_IPC.saveThreadLog, { threadId, lines, options }) as Promise<void>,
  listThreads: () => ipcRenderer.invoke(HEARTH_IPC.listThreads) as Promise<ThreadLogInfo[]>,
  listRecentThreads: () =>
    ipcRenderer.invoke(HEARTH_IPC.listRecentThreads) as Promise<RecentThreadLogInfo[]>,
  readThreadLog: (threadId, options) =>
    ipcRenderer.invoke(HEARTH_IPC.readThreadLog, {
      threadId,
      options,
    }) as Promise<unknown[]>,
  deleteThreadLog: (threadId, options) =>
    ipcRenderer.invoke(HEARTH_IPC.deleteThreadLog, {
      threadId,
      options,
    }) as Promise<boolean>,
  onBeforeClose: (callback) => {
    beforeClose = callback;
    return () => {
      if (beforeClose === callback) beforeClose = null;
    };
  },
  onWindowState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: unknown) => {
      if (!state || typeof state !== "object") return;
      const maximized = (state as Partial<HearthWindowState>).maximized;
      if (typeof maximized !== "boolean") return;
      listener({ maximized });
    };
    ipcRenderer.on(HEARTH_IPC.windowState, handler);
    return () => {
      ipcRenderer.removeListener(HEARTH_IPC.windowState, handler);
    };
  },
  setWindowChromeTheme: (dark) =>
    ipcRenderer.invoke(HEARTH_IPC.setWindowChromeTheme, dark) as Promise<void>,
  windowAction: (action) =>
    ipcRenderer.invoke(HEARTH_IPC.windowAction, action) as Promise<void>,
  getDefaultCodexModel: () => Promise.resolve(HEARTH_DEFAULT_CODEX_MODEL),
  getUpdateState: () => ipcRenderer.invoke(HEARTH_IPC.getUpdateState) as Promise<HearthUpdateState>,
  checkForUpdates: () => ipcRenderer.invoke(HEARTH_IPC.checkForUpdates) as Promise<HearthUpdateState>,
  installUpdate: () => ipcRenderer.invoke(HEARTH_IPC.installUpdate) as Promise<void>,
  onUpdateState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: unknown) => {
      if (!state || typeof state !== "object") return;
      if (typeof (state as Partial<HearthUpdateState>).status !== "string") return;
      listener(state as HearthUpdateState);
    };
    ipcRenderer.on(HEARTH_IPC.updateState, handler);
    return () => ipcRenderer.removeListener(HEARTH_IPC.updateState, handler);
  },
};

contextBridge.exposeInMainWorld("hearthDesktop", hearthDesktop);
