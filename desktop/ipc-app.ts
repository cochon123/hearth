/**
 * What the studio may ask of the app itself: whether there is an update, to install it, where the app's services are (the houses, the design partner), and to open a link in the person's browser. Each handler
 * first checks who is asking. Installing an update stops whatever the AI is doing, so where it is doing something the person is asked first; asking, and quitting for the installer, are the caller's.
 */
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import type { HearthUpdateState } from "../src/desktop/bridge";
import { HEARTH_IPC } from "../src/desktop/ipc";
import type { DesktopUpdater } from "./updater";

/** Only a web link is opened for the person; anything else (a file, a script, an address of the app's own) is refused in words. */
export function assertOpenableUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(String(raw));
  } catch {
    throw new Error("That link could not be opened.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http(s) links can be opened.");
  }
  return parsed.href;
}

export interface AppIpcContext {
  /** Throws unless the event comes from the studio's own page. */
  assertSender(event: IpcMainInvokeEvent | IpcMainEvent): void;
  /** The updater, once it is running (it is not in a copy that cannot update itself). */
  updater(): DesktopUpdater | undefined;
  currentVersion(): string;
  /** Is the AI in the middle of something that installing now would cut short? */
  workInProgress(): boolean;
  /** Ask the person whether to update now, though it stops the work. */
  confirmUpdateStopsWork(): Promise<boolean>;
  /** Save everything, stop, and hand over to the installer. */
  installAndQuit(): Promise<void>;
  /** Where the house service is, once it is up. */
  houseEndpoint(): { url: string; token: string } | undefined;
  /** Where the design partner is, once it is up (waits for it where it is starting). */
  agentEndpoint(): Promise<{ url: string; token: string } | undefined>;
  openExternal(url: string): Promise<void>;
}

export function registerAppIpc(ctx: AppIpcContext): void {
  const unavailable = (): HearthUpdateState => ({ status: "unavailable", currentVersion: ctx.currentVersion() });

  ipcMain.handle(HEARTH_IPC.getUpdateState, (event) => {
    ctx.assertSender(event);
    return ctx.updater()?.getState() ?? unavailable();
  });

  ipcMain.handle(HEARTH_IPC.checkForUpdates, async (event) => {
    ctx.assertSender(event);
    const updater = ctx.updater();
    return updater ? updater.check() : unavailable();
  });

  ipcMain.handle(HEARTH_IPC.installUpdate, async (event) => {
    ctx.assertSender(event);
    if (!ctx.updater()?.readyToInstall()) return;
    if (ctx.workInProgress() && !(await ctx.confirmUpdateStopsWork())) return;
    await ctx.installAndQuit();
  });

  ipcMain.handle(HEARTH_IPC.getHouseEndpoint, async (event) => {
    ctx.assertSender(event);
    const endpoint = ctx.houseEndpoint();
    if (!endpoint) throw new Error("The house service is not ready yet.");
    return endpoint;
  });

  ipcMain.handle(HEARTH_IPC.getAgentEndpoint, async (event) => {
    ctx.assertSender(event);
    const endpoint = await ctx.agentEndpoint();
    if (!endpoint) throw new Error("The design partner is not ready yet.");
    return endpoint;
  });

  ipcMain.handle(HEARTH_IPC.openExternalUrl, async (event, url: string) => {
    ctx.assertSender(event);
    await ctx.openExternal(assertOpenableUrl(url));
  });
}
