/**
 * The icon in the system tray that shows while Hearth is working in the background with its window hidden: what it says, and what its menu offers (open Hearth, stop the design pass, quit). What it is that is
 * working, how the work is stopped, and how Hearth quits are the caller's.
 */
import { Menu, nativeImage, Tray } from "electron";

export interface BackgroundTrayOptions {
  /** The icon's file. */
  icon: () => string;
  /** Is the AI working? */
  working: () => boolean;
  open: () => void;
  stopWork: () => void;
  quit: () => void;
}

export class BackgroundTray {
  private tray: Tray | null = null;

  constructor(private readonly options: BackgroundTrayOptions) {}

  get exists(): boolean {
    return this.tray !== null;
  }

  /** The icon is there (made now if it was not). False where the computer has no tray, or the icon is missing. It says nothing until `update` is called. */
  ensure(): boolean {
    if (!this.tray) {
      const icon = nativeImage.createFromPath(this.options.icon());
      if (icon.isEmpty()) return false;
      try {
        this.tray = new Tray(icon.resize({ width: 20, height: 20 }));
        this.tray.on("click", this.options.open);
        this.tray.on("double-click", this.options.open);
      } catch {
        this.tray = null;
        return false;
      }
    }
    return this.tray !== null;
  }

  /** What it says, and what its menu offers, as the work is now. Nothing where there is no icon. */
  update(): void {
    const tray = this.tray;
    if (!tray) return;
    const working = this.options.working();
    tray.setToolTip(working ? "Hearth is working in the background" : "Hearth is running in the background");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open Hearth", click: this.options.open },
        { type: "separator" },
        { label: "Stop design pass", enabled: working, click: this.options.stopWork },
        { type: "separator" },
        { label: "Quit Hearth", click: this.options.quit },
      ]),
    );
  }

  destroy(): void {
    this.tray?.destroy();
    this.tray = null;
  }
}
