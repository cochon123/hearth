/**
 * The studio's window: how it is made, what it may be pointed at, how it looks (the title bar the page draws under, light or dark), and what happens when the person closes it. The page in it is the studio and
 * nothing else: it cannot go to another address, a link it opens goes to the person's browser, and it has no Node, no webview, and a sandbox. What closing means (save first, hide where the AI is working,
 * or quit) is the caller's: this asks for it.
 */
import fs from "node:fs";
import { BrowserWindow, nativeTheme, shell } from "electron";
import { HEARTH_IPC, NO_TOUCHPAD_PINCH_SWITCH } from "../src/desktop/ipc";

export interface StudioWindowOptions {
  /** Where the studio is served: the one address the page may be at. */
  origin: () => string;
  /** The window's icon (used where the file is there). */
  icon: string;
  /** The preload script, the page's only bridge to the app. */
  preload: string;
  /** Whether the touchpad's pinch is the page's own (otherwise it is switched off). */
  touchpadPinch: boolean;
  /** Hearth is closing: closing the window closes it. */
  closing: () => boolean;
  /** The person closed the window while Hearth is not closing: what is done about it is the caller's. */
  onCloseRequested: () => void;
}

const DARK = { background: "#0a0a0a", symbol: "#f8fafc" };
const LIGHT = { background: "#ffffff", symbol: "#1f2937" };

/** The window, made and wired, and not yet pointed at a page. */
export function openStudioWindow(options: StudioWindowOptions): BrowserWindow {
  // Match T3 Code: Electron owns the native controls above the studio drag strip.
  const darkChrome = nativeTheme.shouldUseDarkColors;
  const isMac = process.platform === "darwin";
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    title: "Hearth",
    icon: fs.existsSync(options.icon) ? options.icon : undefined,
    show: false,
    autoHideMenuBar: true,
    // Transparent windows are not resizable on Windows/Linux (Electron
    // limitation). Keep transparency only on macOS for the rounded shell;
    // Win/Linux stay opaque so native resize/maximize/snap keeps working.
    // The shell root paints the opaque surface + radius (macOS only).
    transparent: isMac,
    titleBarStyle: isMac ? "hiddenInset" : "hidden",
    ...(isMac
      ? { trafficLightPosition: { x: 16, y: 16 } }
      : {
          titleBarOverlay: {
            color: "#01000000",
            symbolColor: darkChrome ? DARK.symbol : LIGHT.symbol,
            height: 40,
          },
        }),
    backgroundColor: isMac ? "#00000000" : darkChrome ? DARK.background : LIGHT.background,
    webPreferences: {
      preload: options.preload,
      additionalArguments: options.touchpadPinch ? [] : [NO_TOUCHPAD_PINCH_SWITCH],
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });

  win.webContents.on("will-navigate", (event, url) => {
    try {
      if (new URL(url).origin !== options.origin()) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  win.on("ready-to-show", () => win.show());
  // Let the studio drop its rounded window border when maximized/fullscreen.
  const sendWindowState = () => {
    if (win.isDestroyed()) return;
    try {
      win.webContents.send(HEARTH_IPC.windowState, {
        maximized: win.isMaximized() || win.isFullScreen(),
      });
    } catch {
      /* renderer not ready */
    }
  };
  win.on("maximize", sendWindowState);
  win.on("unmaximize", sendWindowState);
  win.on("enter-full-screen", sendWindowState);
  win.on("leave-full-screen", sendWindowState);
  win.on("ready-to-show", sendWindowState);
  win.on("close", (event) => {
    if (options.closing()) return;
    event.preventDefault();
    options.onCloseRequested();
  });
  return win;
}

/** The title bar the page draws under follows the page's own light or dark (not on macOS, where the system draws the controls). */
export function setChromeTheme(win: BrowserWindow, dark: boolean): void {
  if (process.platform === "darwin") return;
  const colors = dark ? DARK : LIGHT;
  win.setBackgroundColor(colors.background);
  try {
    win.setTitleBarOverlay({ color: "#01000000", symbolColor: colors.symbol, height: 40 });
  } catch {
    /* Window Controls Overlay is unavailable on this platform. */
  }
}

/** What the page's own window buttons do. Anything else is ignored. */
export function runWindowAction(win: BrowserWindow, action: unknown): void {
  if (action === "minimize") win.minimize();
  else if (action === "toggleMaximize") {
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  } else if (action === "close") win.close();
}
