import {
  app,
  dialog,
  ipcMain,
  type BrowserWindow,
  type IpcMainEvent,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
} from "electron";
import type { AgentEvent } from "../src/agent/contracts";
import { HEARTH_IPC } from "../src/desktop/ipc";
import { flushQueuedWrites } from "../src/desktop/project-io";
import type { ProjectSession } from "../src/desktop/project-session";
import type { DesktopBackend } from "./backend";
import type { HouseLibrary } from "./house-library";
import type { BackgroundTray } from "./tray";
import type { DesktopUpdater } from "./updater";

const UI_FLUSH_TIMEOUT_MS = 10_000;

interface DesktopLifecycleOptions {
  backend: Pick<DesktopBackend, "runtime" | "stopAgentRuntime" | "stop">;
  library: Pick<HouseLibrary, "persistRecent">;
  session: Pick<ProjectSession, "flush">;
  tray: Pick<BackgroundTray, "ensure" | "update" | "destroy">;
  window(): BrowserWindow | null;
  showWindow(): void;
  assertSender(event: IpcMainEvent): void;
  updater(): DesktopUpdater | undefined;
}

/** Saves the studio before closing and coordinates the design partner with the window and tray. */
export class DesktopLifecycle {
  allowQuit = false;
  private closeInProgress = false;
  private beforeCloseSeq = 0;
  constructor(private readonly options: DesktopLifecycleOptions) {}

  get closing(): boolean {
    return this.allowQuit || this.closeInProgress;
  }

  beforeQuit(event: { preventDefault(): void }): void {
    if (this.allowQuit) return;
    event.preventDefault();
    const win = this.options.window();
    if (win && !win.isDestroyed()) {
      win.close();
      return;
    }
    void this.gracefulClose();
  }

  async gracefulClose(): Promise<void> {
    if (this.closing) return;
    this.closeInProgress = true;
    try {
      // Save the studio's latest changes before deciding whether to hide the window or quit.
      await this.flushStudio("background");
      if (this.options.backend.runtime?.hasPendingQuestion()) {
        const win = this.options.window();
        win?.show();
        win?.focus();
        this.closeInProgress = false;
        return;
      }
      if (this.hasPendingDesignWork()) {
        if (!this.ensureBackgroundTray()) {
          this.closeInProgress = false;
          await this.showMessage({
            type: "info",
            title: "Hearth is still working",
            message: "Keep Hearth open while this design pass is running.",
            detail: "This desktop cannot show Hearth in the background right now.",
            buttons: ["Keep Hearth open"],
          });
          return;
        }
        this.options.window()?.hide();
        this.updateBackgroundTray();
        this.closeInProgress = false;
        return;
      }
      await this.options.backend.stopAgentRuntime();
      await this.flushStudio("final");
      await this.options.backend.stop();
      this.allowQuit = true;
      const win = this.options.window();
      if (win && !win.isDestroyed()) win.destroy();
      app.quit();
    } catch (err) {
      this.closeInProgress = false;
      await this.showMessage({
        type: "error",
        title: "Hearth could not save",
        message: "Close was cancelled so the last house is not lost.",
        detail:
          (err instanceof Error ? err.message : "The current house could not be written.") +
          "\n\nKeep editing, use Share a Hearth copy as a backup, then try closing again.",
        buttons: ["Keep editing"],
      });
    }
  }

  async quitHearth(options: { install?: boolean } = {}): Promise<void> {
    if (this.closing) return;
    this.closeInProgress = true;
    try {
      // Stop active design work before the studio's final save.
      const runtime = this.options.backend.runtime;
      if (runtime?.hasActiveTurn()) await runtime.interruptActiveTurn();
      await this.options.backend.stopAgentRuntime();
      await this.flushStudio("final");
    } catch (err) {
      this.closeInProgress = false;
      this.options.showWindow();
      await this.showMessage({
        type: "error",
        title: "Hearth could not save",
        message: "Hearth stayed open so the last house is not lost.",
        detail: err instanceof Error ? err.message : "The current house could not be written.",
        buttons: ["Keep Hearth open"],
      });
      return;
    }
    try {
      await this.options.backend.stop();
    } catch (err) {
      this.closeInProgress = false;
      this.options.showWindow();
      await this.showMessage({
        type: "error",
        title: "Hearth could not stop",
        message: "Hearth stayed open because the design partner did not stop cleanly.",
        detail: err instanceof Error ? err.message : "The design partner could not be stopped.",
        buttons: ["Keep Hearth open"],
      });
      return;
    }
    this.allowQuit = true;
    this.closeInProgress = false;
    this.options.tray.destroy();
    // The installer quits Hearth itself and reopens the new version. Hand over
    // before destroying the window, or window-all-closed quits without reopening.
    if (options.install) {
      const updater = this.options.updater();
      if (updater?.readyToInstall()) {
        updater.install();
        return;
      }
    }
    const win = this.options.window();
    if (win && !win.isDestroyed()) win.destroy();
    app.quit();
  }

  async confirmUpdateStopsWork(): Promise<boolean> {
    const { response } = await this.showMessage({
      type: "question",
      title: "Hearth is still working",
      message: "Updating now stops the current design pass.",
      detail: "Your house is saved first. You can ask again after Hearth reopens.",
      buttons: ["Update now", "Wait"],
      defaultId: 1,
      cancelId: 1,
    });
    return response === 0;
  }

  hasPendingDesignWork(): boolean {
    return Boolean(this.options.backend.runtime?.hasActiveTurn());
  }

  /** Stop the design work the service is holding. */
  stopDesignWork(): void {
    const runtime = this.options.backend.runtime;
    if (!runtime) return;
    void runtime.interruptActiveTurn().catch(() => false).finally(() => this.updateBackgroundTray());
  }

  /**
   * Only the window writes a house's saved conversation: it reads the copy back in the order it was written, and asks the host's journal for
   * what came after its last row. A second writer here would put a pass's end ahead of its beginning.
   */
  onAgentRuntimeEvent(event: AgentEvent): void {
    if (event.type === "turn.started" || event.type === "turn.completed" || event.type === "turn.discarded") this.updateBackgroundTray();
    const win = this.options.window();
    if (event.type === "question.asked" && win && !win.isVisible()) this.options.showWindow();
  }

  private ensureBackgroundTray(): boolean {
    if (!this.options.tray.ensure()) return false;
    this.updateBackgroundTray();
    return true;
  }

  /** The window keeps its frames coming while a hidden window carries a design pass, and the tray says what is so. */
  private updateBackgroundTray(): void {
    const working = this.hasPendingDesignWork();
    const win = this.options.window();
    if (win && !win.isDestroyed() && !win.isVisible()) {
      // Screenshot and canvas tools need fresh frames while a hidden window is
      // carrying a design pass. Restore Chromium's normal throttling when idle.
      win.webContents.setBackgroundThrottling(!working);
    }
    this.options.tray.update();
  }

  private async flushStudio(mode: "background" | "final"): Promise<void> {
    await this.requestRendererFlush(mode);
    await flushQueuedWrites();
    await this.options.session.flush();
    this.options.library.persistRecent();
  }

  private requestRendererFlush(mode: "background" | "final"): Promise<void> {
    const win = this.options.window();
    if (!win || win.isDestroyed()) return Promise.resolve();
    const id = ++this.beforeCloseSeq;
    const rendererId = win.webContents.id;
    const assertSender = this.options.assertSender;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        ipcMain.removeListener(HEARTH_IPC.beforeCloseAck, onAck);
        reject(new Error("Timed out waiting for the studio to save. Keep the window open and try File save again."));
      }, UI_FLUSH_TIMEOUT_MS);
      function onAck(
        event: IpcMainEvent,
        payload: {
          ok?: boolean;
          error?: string;
          id?: number;
        },
      ) {
        try {
          assertSender(event);
        } catch {
          return;
        }
        if (event.sender.id !== rendererId) return;
        if (payload?.id !== id) return;
        clearTimeout(timer);
        ipcMain.removeListener(HEARTH_IPC.beforeCloseAck, onAck);
        if (payload?.ok) resolve();
        else {
          reject(
            new Error(
              payload?.error ||
                "The studio could not flush the latest house. The window will stay open so you can export JSON.",
            ),
          );
        }
      }
      ipcMain.on(HEARTH_IPC.beforeCloseAck, onAck);
      win.webContents.send(HEARTH_IPC.beforeClose, { id, mode });
    });
  }

  /**
   * A message for the person, over the studio's window where there is one and on its own where there is none. It is never dropped: what is told this way is that a save failed, or that an update stops the work.
   */
  private showMessage(options: MessageBoxOptions): Promise<MessageBoxReturnValue> {
    const win = this.options.window();
    return win && !win.isDestroyed() ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
  }
}
