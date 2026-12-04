import path from "node:path";
import { spawn } from "node:child_process";
import {
  app,
  BrowserWindow,
  dialog,
  shell,
  type IpcMainInvokeEvent,
} from "electron";
import { assertTrustedStudioFrame } from "../src/desktop/ipc-security";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { ProjectSession } from "../src/desktop/project-session";
import {
  logoPath,
  packaged,
  studioDistDir,
} from "./paths";
import { startDesktopUpdater, type DesktopUpdater } from "./updater";
import { HouseLibrary } from "./house-library";
import { registerHouseIpc } from "./ipc-houses";
import { ChatGpt } from "./chatgpt";
import { DesktopBackend } from "./backend";
import { BackgroundTray } from "./tray";
import { DesktopLifecycle } from "./lifecycle";
import { openStudioWindow } from "./window";
import { registerWindowIpc } from "./ipc-window";
import { registerAppIpc } from "./ipc-app";
import { registerChatGptIpc } from "./ipc-chatgpt";
import { electronGpuConfig, EARLY_ENV_KEYS } from "./gpu.mjs";

// Prefer discrete graphics only when the driver works. A broken PRIME driver
// makes Chromium fall back to software even when integrated graphics work.
const gpuConfig = electronGpuConfig();
if (gpuConfig.nvidiaUnavailable) console.warn("NVIDIA driver unavailable; using the default graphics adapter.");
const relaunchingForGpu =
  gpuConfig.args.length > 0 || EARLY_ENV_KEYS.some((key) => process.env[key] !== gpuConfig.env[key]);
if (relaunchingForGpu) {
  // Linux graphics libraries read PRIME selection, and Chromium picks X11 or
  // Wayland, before main.ts runs.
  // Start once with the corrected environment, before creating any windows.
  // AppImage mounts belong to the original process; relaunch its outer image.
  const replacement = spawn(process.env.APPIMAGE || process.execPath, [...process.argv.slice(1), ...gpuConfig.args], {
    env: gpuConfig.env,
    detached: true,
    stdio: "ignore",
  });
  replacement.unref();
  app.exit(0);
}
if (gpuConfig.preferHighPerformance) {
  app.commandLine.appendSwitch("force_high_performance_gpu");
  app.commandLine.appendSwitch("enable-gpu-rasterization");
}

let mainWindow: BrowserWindow | null = null;
let updater: DesktopUpdater | undefined;
const session = new ProjectSession();
/** The houses on disk and which paths the studio may name (`house-library.ts`). */
const library = new HouseLibrary({ userData: () => app.getPath("userData"), session });
/** ChatGPT on this computer: fetched when it is not there, its state, its sign-in (`chatgpt.ts`). */
const chatgpt = new ChatGpt({
  userData: () => app.getPath("userData"),
  closing: () => lifecycle.allowQuit,
  connect: () => backend.runtime?.connectCodex(),
  openExternal: (url) => shell.openExternal(url),
});
/** What runs behind the window: the house service, the daemon that serves it, the AI runtime, the studio's server (`backend.ts`). */
const backend = new DesktopBackend({
  chatgpt,
  userData: () => app.getPath("userData"),
  libraryRoot: () => library.root(),
  libraryReady: () => library.migrateLegacyFoldersOnce(),
  trash: (dir) => shell.trashItem(dir),
  openExternal: (url) => shell.openExternal(url),
  studio: () => ({ dist: studioDistDir(), packaged: packaged() }),
  onAgentEvent: (event) => lifecycle.onAgentRuntimeEvent(event),
});

/** The icon that shows while Hearth works in the background with its window hidden (`tray.ts`). */
const tray = new BackgroundTray({
  icon: () => logoPath(),
  working: () => lifecycle.hasPendingDesignWork(),
  open: () => showMainWindow(),
  stopWork: () => lifecycle.stopDesignWork(),
  quit: () => void lifecycle.quitHearth(),
});

const lifecycle = new DesktopLifecycle({
  backend,
  library,
  session,
  tray,
  window: () => mainWindow,
  showWindow: showMainWindow,
  assertSender: assertStudioSender,
  updater: () => updater,
});

function assertStudioSender(event: IpcMainInvokeEvent | Electron.IpcMainEvent): void {
  assertTrustedStudioFrame(event, mainWindow?.webContents, backend.studioOrigin);
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    void createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.webContents.setBackgroundThrottling(true);
  mainWindow.focus();
}

async function createWindow(): Promise<void> {
  mainWindow = openStudioWindow({
    origin: () => backend.studioOrigin,
    icon: logoPath(),
    preload: path.join(__dirname, "preload.cjs"),
    touchpadPinch: gpuConfig.touchpadPinch,
    closing: () => lifecycle.allowQuit,
    onCloseRequested: () => void lifecycle.gracefulClose(),
  });

  if (process.env.HEARTH_PERF) {
    lifecycle.allowQuit = true;
    const extra = new URLSearchParams();
    extra.set("perf", process.env.HEARTH_PERF_QUERY?.trim() || "villa");
    if (process.env.HEARTH_PERF_DEMO === "1") extra.set("demo", "1");
    extra.set("label", process.env.HEARTH_PERF_LABEL?.trim() || "run");
    const studioOrigin = backend.studioOrigin;
    const joined = studioOrigin.includes("?")
      ? `${studioOrigin}&${extra.toString()}`
      : `${studioOrigin}/?${extra.toString()}`;
    await mainWindow.loadURL(joined);
    return;
  }
  await mainWindow.loadURL(backend.studioOrigin);
}

function registerIpc(): void {
  registerWindowIpc({ window: () => mainWindow, assertSender: assertStudioSender });

  registerAppIpc({
    assertSender: assertStudioSender,
    updater: () => updater,
    currentVersion: () => app.getVersion(),
    workInProgress: () => lifecycle.hasPendingDesignWork() || Boolean(backend.runtime?.hasPendingQuestion()),
    confirmUpdateStopsWork: () => lifecycle.confirmUpdateStopsWork(),
    installAndQuit: () => lifecycle.quitHearth({ install: true }),
    houseEndpoint: () => backend.houseEndpoint(),
    agentEndpoint: () => backend.agentEndpoint(),
    openExternal: (url) => shell.openExternal(url),
  });

  registerChatGptIpc({
    chatgpt,
    assertSender: assertStudioSender,
    hostStatus: () => backend.runtime?.getStatus(),
    restartAgentHost: () => backend.restartAgentHost(),
  });

  registerHouseIpc({
    library,
    session,
    window: () => mainWindow,
    assertSender: assertStudioSender,
    houses: () => backend.houses,
  });
}

if (process.env.HEARTH_PERF_USERDATA) {
  app.setPath("userData", process.env.HEARTH_PERF_USERDATA);
}
if (process.env.HEARTH_PERF) {
  app.commandLine.appendSwitch("remote-debugging-port", process.env.HEARTH_PERF_DEBUG_PORT || "9333");
  app.commandLine.appendSwitch("remote-allow-origins", "*");
}

// One Hearth per library. A second copy would start a second design partner on
// the same houses. The lock is per user-data folder, so it is taken after the
// folder is final, and never by the copy that is only relaunching itself with a
// corrected graphics setup (its replacement takes it instead). The studio's own
// child processes run Node-only and never load this file.
const ownsInstance = relaunchingForGpu ? false : app.requestSingleInstanceLock();
let startupFinished = false;
if (!ownsInstance && !relaunchingForGpu) {
  // exit, not quit: quit would run the save-and-close flow of a copy that has nothing open.
  app.exit(0);
}
app.on("second-instance", () => {
  // Still starting: the first window is on its way. Closing: do not reopen it.
  if (!startupFinished || lifecycle.closing) return;
  showMainWindow();
});

void app.whenReady().then(async () => {
  if (!ownsInstance) return;
  if (process.platform === "win32") {
    app.setAppUserModelId("ai.hearth.desktop");
  }
  // Lets partner detection find Hearth's own ChatGPT copy, which lives in app
  // data rather than on PATH; otherwise a signed-in ChatGPT reads "not seen".
  process.env.HEARTH_USER_DATA_DIR = app.getPath("userData");
  registerIpc();
  try {
    await Promise.all([
      process.env.HEARTH_PERF ? Promise.resolve() : library.restore(),
      backend.start(),
    ]);
    await createWindow();
    startupFinished = true;
    if (!process.env.HEARTH_PERF) void library.migrateLegacyFoldersOnce();
    updater = startDesktopUpdater((state) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(HEARTH_IPC.updateState, state);
    });
  } catch (err) {
    dialog.showErrorBox("Hearth failed to start", err instanceof Error ? err.message : String(err));
    lifecycle.allowQuit = true;
    await backend.stop();
    app.quit();
  }
});

app.on("window-all-closed", () => {
  if (lifecycle.allowQuit) app.quit();
});

app.on("activate", showMainWindow);

app.on("before-quit", (event) => lifecycle.beforeQuit(event));

app.on("web-contents-created", (_event, contents) => {
  contents.on("will-attach-webview", (event) => event.preventDefault());
});
