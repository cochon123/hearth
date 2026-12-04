/**
 * The Platform: what differs between the desktop app and a browser, behind one interface (docs/rebuild/step6-layouts.md, 2.2). It is chosen once, at the root (`choosePlatform()` in
 * `src/entry/studio.tsx`); modules outside React ask `platform()`, components `usePlatform()`. No part branches on `kind`: a part asks the member that answers its question.
 */
import type { HouseModel } from "@/core/model/types";
import type {
  HearthAccountSettings,
  HearthDesktopProject,
  HearthUpdateState,
  HearthWindowState,
  PrintPdfResult,
  PrintSheetEditor,
  RecentThreadLogInfo,
} from "@/desktop/bridge";
import type { AgentEndpoint } from "@/agent/client/endpoint";
import type { ThreadLogStore } from "@/agent/client/thread-log";
import type { HouseLink } from "@/editor/house-link";
import type { MoveReport } from "@/editor/house-import";
import type { Live } from "@/editor/live-session";
import type { CodexProbe, PersistenceKind } from "@/editor/experience/types";

export interface Platform {
  /** For reports and the dev handle only. */
  kind: "desktop" | "browser" | "company";
  /** The system the desktop app runs on; null in a browser. */
  os: NodeJS.Platform | null;
  /** False where a touchpad pinch never reaches the window (the Linux app's X11 window, ledger S30): the wheel readers then take every wheel as a wheel. */
  input: { touchpadPinch: boolean };
  window: PlatformWindow;
  houses: HouseAccess;
  files: FileAccess;
  conversations: ConversationAccess;
  ai: AiAccess;
  updates: UpdateAccess;
}

export interface PlatformWindow {
  chrome: {
    /** The top bar is the window's drag strip (the desktop app hides the native title bar). */
    dragRegion: boolean;
    /** The top bar leaves room on its left for macOS's window buttons. */
    trafficLightInset: boolean;
  };
  /** Told when the window fills the screen or stops filling it. Returns a disposer. */
  onState(listener: (state: HearthWindowState) => void): () => void;
  /** Match the window's own buttons to the studio's theme. */
  setTheme(dark: boolean): Promise<void>;
  /** Run `flush` before the window closes; a flush that throws keeps the window open. Returns a disposer. */
  onBeforeClose(flush: (mode: "background" | "final") => Promise<void>): () => void;
}

/** A house file, a shared copy or a backup, brought in: every house in it is in the library, and the first one is ready to open. */
export type BroughtIn =
  | {
      ok: true;
      project: { name: string; path: string | null; kind: "imported" | "opened"; model: HouseModel; persistence: PersistenceKind; live: Live };
      /** How many houses came in. */
      count: number;
      /** The houses that came in, for the recent list; null when the whole library is to be listed again. */
      entries: Array<{ id: string; name: string }> | null;
    }
  | { ok: false; reason: "cancelled" | "failed"; message: string };

/**
 * How this window reaches the houses. The Platform hides how houses are reached, not what happens to them: the steps both hosts share (the window's memory, the service by id, adopting an old house
 * as "migrated") stay in `editor/experience/project.ts`, and these are the host's own parts of each path.
 */
export interface HouseAccess {
  /** Make the link of this window to the house service (asked once, by `getHouseLink()`): the app's own service on the desktop; in a browser the paired helper, with the browser's own worker before any pairing. */
  link(): HouseLink;
  /** Where the houses are kept, in the studio's words. */
  persistence: PersistenceKind;
  /** The desktop app's library: the service's list is every house it keeps, and a recent that is an old house folder can still be opened by its path. */
  appLibrary: boolean;
  /** The house the window opens with: the one the desktop app opened, the client's copy of a company's plan; null in a browser. */
  current(): Promise<HearthDesktopProject | null>;
  /** The window is about one house (a company's page): it opens `current()` or says it could not, and never opens another kept here in its place. */
  single: boolean;
  /** Tell the app a house is open (its window title, its conversations, its recent list); says where the house's folder is, null where there is none. */
  noteOpened(id: string): Promise<{ path: string | null; name?: string }>;
  /** A recent that is an old house folder (a path from before the library), opened by the app and adopted into its library; null where no such house can be kept (a browser). */
  openRecentFolder(path: string): Promise<{ opened: HearthDesktopProject } | { failed: string } | null>;
  /** Bring houses in through the app's own dialog (true), or from a file the page's chooser picked (false). */
  nativePicker: boolean;
  /** Bring a house file, a shared copy or a whole backup in, each house with its history where the file carries one. A browser is given the file its chooser picked. */
  bringIn(file?: File): Promise<BroughtIn>;
  /** The app forgets a deleted house was open (its library entry is already gone; this puts nothing back). */
  forget(id: string): Promise<void>;
  /** A browser paired for the first time hands the houses its own worker kept to the paired helper; null where there is nothing to hand over. */
  handOver(): Promise<MoveReport | null>;
}

export interface FileAccess {
  /** The browser's downloads take what is saved: the download says itself where it went. */
  downloads: boolean;
  /** Share a Hearth copy of a house, with the history of the revision shared: the app's save dialog, or a download. */
  shareCopy(model: HouseModel): Promise<void>;
  /** Hand a house to an architect's program through the app; null where only a download can carry it. */
  sendToProgram: ((program: "freecad" | "revit", model: HouseModel) => Promise<void>) | null;
  /** Print the sheet set to a PDF: the app renders it, or the page saves the one the delivery service made. Null when the person cancelled. */
  printPdf(model: HouseModel, editor: PrintSheetEditor): Promise<PrintPdfResult | null | undefined>;
  /** Back up every house: the app's zip at a place the person picks, or a downloaded file. Null when the person cancelled. */
  backUp(): Promise<{ savedTo: string } | { count: number; skipped: string[] } | null>;
}

export interface ConversationAccess {
  /** A house's conversation log: `.hearth/threads` beside the house through the app where the house has a folder, else the browser's IndexedDB (memory where there is none). */
  log(houseId: string, projectPath?: string): ThreadLogStore;
  /** The conversations of every recent house, as the app keeps them on disk, and the raw rows of one; null where each house's own log is read. */
  recent: { list(): Promise<RecentThreadLogInfo[]>; read(threadId: string, projectPath: string): Promise<unknown[]> } | null;
  /** Delete a conversation where the app keeps it. False where the caller deletes it from the browser's own log. */
  remove(threadId: string, owner: { projectId: string; projectPath?: string }): Promise<boolean>;
}

export interface AiAccess {
  /** Where a sign-in check was answered, as the studio records it. */
  source: "desktop" | "daemon";
  /** A browser reaches the AI through the helper on the computer it is paired with; the desktop app has its own. */
  needsPairing: boolean;
  /** The AI comes with the place (a company's own Hearth, step 7): nobody signs in, so the first run has no AI step. The desktop app and the studio in a browser ask for a sign-in. */
  supplied: boolean;
  /** The agent socket of this window, undefined where none is reachable. */
  endpoint(): Promise<AgentEndpoint | undefined>;
  status(): Promise<CodexProbe>;
  /** ChatGPT's own sign-in, run by the app; a browser has none and says so. */
  signIn(options?: { deviceAuth?: boolean }): Promise<CodexProbe>;
  /** The sign-in page a partner asked for: the app has already opened it in the system browser; a page opens it in a new tab. */
  showSignInPage(url: string): void;
  account(): Promise<HearthAccountSettings>;
  setAccount(next: { mode?: "machine" | "hearth"; provider?: string }): Promise<HearthAccountSettings>;
}

export interface UpdateAccess {
  state(): Promise<HearthUpdateState>;
  check(): Promise<HearthUpdateState>;
  install(): Promise<void>;
  /** Returns a disposer. */
  onState(listener: (state: HearthUpdateState) => void): () => void;
}
