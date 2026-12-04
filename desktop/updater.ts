import fs from "node:fs";
import path from "node:path";
import { app } from "electron";
import { autoUpdater, type ProgressInfo, type UpdateInfo } from "electron-updater";
import type { HearthUpdateState } from "../src/desktop/bridge";

const FIRST_CHECK_DELAY_MS = 20_000;
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;
const OFFLINE_MESSAGE = "Hearth couldn't reach the update service. It will try again later.";

export interface DesktopUpdater {
  getState(): HearthUpdateState;
  check(): Promise<HearthUpdateState>;
  readyToInstall(): boolean;
  /** Close the app and hand over to the installer. Save everything first. */
  install(): void;
}

/**
 * Only installed copies can replace themselves. On Linux, electron-builder
 * identifies the AppImage or writes `package-type` for the .deb.
 */
function updatesSupported(): boolean {
  if (!app.isPackaged || process.env.HEARTH_PERF || process.env.HEARTH_DISABLE_UPDATES === "1") return false;
  if (process.platform === "win32" || process.platform === "darwin") return true;
  if (process.platform === "linux") {
    return Boolean(process.env.APPIMAGE) || fs.existsSync(path.join(process.resourcesPath, "package-type"));
  }
  return false;
}

/**
 * Checks the public release feed shortly after launch and every few hours,
 * downloads new versions in the background, and reports each step so the
 * studio can offer a single "Restart to update" button.
 */
export function startDesktopUpdater(onState: (state: HearthUpdateState) => void): DesktopUpdater {
  const currentVersion = app.getVersion();
  let state: HearthUpdateState = updatesSupported()
    ? { status: "idle", currentVersion }
    : { status: "unavailable", currentVersion };

  const set = (next: Omit<HearthUpdateState, "currentVersion">) => {
    state = { ...next, currentVersion };
    onState(state);
  };

  if (state.status === "unavailable") {
    return {
      getState: () => state,
      check: async () => state,
      readyToInstall: () => false,
      install: () => {},
    };
  }

  // Rehearse a release against a local folder: HEARTH_UPDATE_FEED_URL=http://127.0.0.1:8765
  const feedOverride = process.env.HEARTH_UPDATE_FEED_URL?.trim();
  if (feedOverride) autoUpdater.setFeedURL({ provider: "generic", url: feedOverride });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.allowDowngrade = false;

  autoUpdater.on("checking-for-update", () => {
    if (state.status !== "ready" && state.status !== "downloading") set({ status: "checking" });
  });
  autoUpdater.on("update-not-available", () => {
    if (state.status !== "ready") set({ status: "current" });
  });
  autoUpdater.on("update-available", (info: UpdateInfo) => {
    if (state.status !== "ready") set({ status: "downloading", version: info.version, percent: 0 });
  });
  autoUpdater.on("download-progress", (progress: ProgressInfo) => {
    const percent = Math.floor(progress.percent);
    if (state.status === "downloading" && percent !== state.percent) {
      set({ status: "downloading", version: state.version, percent });
    }
  });
  autoUpdater.on("update-downloaded", (info: UpdateInfo) => {
    set({ status: "ready", version: info.version });
  });
  autoUpdater.on("error", (err: Error) => {
    console.warn("[hearth] update check failed:", err?.message ?? err);
    // A finished download stays installable even if a later check fails.
    if (state.status !== "ready") set({ status: "error", message: OFFLINE_MESSAGE });
  });

  let inFlight: Promise<HearthUpdateState> | null = null;
  const check = (): Promise<HearthUpdateState> => {
    if (state.status === "ready" || state.status === "downloading") return Promise.resolve(state);
    inFlight ??= autoUpdater
      .checkForUpdates()
      .catch(() => undefined)
      .then(() => state)
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };

  setTimeout(() => void check(), FIRST_CHECK_DELAY_MS).unref?.();
  setInterval(() => void check(), CHECK_INTERVAL_MS).unref?.();

  return {
    getState: () => state,
    check,
    readyToInstall: () => state.status === "ready",
    install: () => {
      // Silent install, then relaunch the new version.
      autoUpdater.quitAndInstall(true, true);
    },
  };
}
