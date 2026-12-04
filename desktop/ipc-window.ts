/** What the studio may ask of its own window: the title bar's colours, and its minimize, maximize and close buttons. Each handler first checks who is asking. */
import { ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { runWindowAction, setChromeTheme } from "./window";

export interface WindowIpcContext {
  /** The studio's window, or null where it is not open. */
  window(): BrowserWindow | null;
  /** Throws unless the event comes from the studio's own page. */
  assertSender(event: IpcMainInvokeEvent | IpcMainEvent): void;
}

export function registerWindowIpc(ctx: WindowIpcContext): void {
  ipcMain.handle(HEARTH_IPC.setWindowChromeTheme, (event, dark: unknown) => {
    ctx.assertSender(event);
    const win = ctx.window();
    if (typeof dark !== "boolean" || !win || win.isDestroyed()) return;
    setChromeTheme(win, dark);
  });

  ipcMain.handle(HEARTH_IPC.windowAction, (event, action: unknown) => {
    ctx.assertSender(event);
    const win = ctx.window();
    if (!win || win.isDestroyed()) return;
    runWindowAction(win, action);
  });
}
