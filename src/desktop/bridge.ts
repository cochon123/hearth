import type { HouseModel } from "@/core/model/types";

export type CodexAuthMethod = "chatgpt" | "api-key" | "none";

export interface CodexStatus {
  installed: boolean;
  authenticated: boolean;
  message?: string;
  /** How the CLI is authenticated. Never includes tokens. */
  authMethod?: CodexAuthMethod;
  /** Plain ChatGPT plan name when signed in with ChatGPT: "Plus", "Free"… */
  plan?: string;
  /** Studio partner id: codex, claude, grok (Grok Build), cursor (the older Cursor), opencode, or antigravity. */
  partner?: string;
  /** Human name: ChatGPT, Claude, Grok Build. */
  partnerLabel?: string;
}

export interface StudioPartnerInfo {
  id: string;
  label: string;
  installed: boolean;
  authenticated: boolean;
  canDesign: boolean;
}

export interface HearthAccountSettings {
  /** AI is supplied by the public studio, with no visitor account setup. */
  hosted?: boolean;
  mode: "machine" | "hearth";
  provider: string;
  selected: string | null;
  partners: StudioPartnerInfo[];
}

export interface HearthDesktopProject {
  name: string;
  path: string;
  model: HouseModel;
  /** Library id. Equals model.id for library entries; undefined for legacy folders. */
  id?: string;
  /** Set when this project was just brought in; backups can restore many houses. */
  importedCount?: number;
}

export interface PrintSheetEditor {
  priceOverrides: Record<string, number>;
  contingencyPct: number;
}

export interface PrintPdfResult {
  fileName: string;
}

/** Loopback agent WebSocket. Token is in-memory only — never written to disk. */
export interface AgentEndpoint {
  url: string;
  token: string;
}

/** Native window chrome state pushed by the desktop shell. */
export interface HearthWindowState {
  maximized: boolean;
}

/**
 * Where the desktop app is with its next version. `unavailable` covers the
 * browser and copies that cannot replace themselves (development builds).
 */
export type HearthUpdateStatus =
  | "unavailable"
  | "idle"
  | "checking"
  | "current"
  | "downloading"
  | "ready"
  | "error";

export interface HearthUpdateState {
  status: HearthUpdateStatus;
  currentVersion: string;
  /** Newer version being fetched or ready to install. */
  version?: string;
  /** Whole-number download progress, 0–100. */
  percent?: number;
  /** Plain-language note when a check fails. */
  message?: string;
}

export interface ThreadLogReadOptions {
  beforeSeq?: number;
  afterSeq?: number;
  limit?: number;
}

export interface ThreadLogInfo {
  threadId: string;
  updatedAtMs: number;
  bytes: number;
}

export interface LibraryEntrySummary {
  id: string;
  name: string;
  updatedAtMs: number;
  bytes: number;
}

export interface RecentProjectRef {
  name: string;
  path: string;
}

export interface RecentThreadLogInfo extends ThreadLogInfo {
  /** Library house id. The sidebar and thread switches key on this. */
  projectId: string;
  /** Entry dir holding the thread log. Resolves to the library working copy. */
  projectPath: string;
  projectName: string;
}

export interface HearthDesktopBridge {
  /** OS platform of the desktop shell (`process.platform`). Absent in browsers. */
  platform: NodeJS.Platform;
  /** False when the window never hears a touchpad pinch (the Linux app's X11 window). */
  touchpadPinch?: boolean;
  getCodexStatus(): Promise<CodexStatus>;
  /**
   * Launch Codex CLI login. Default is the ChatGPT browser flow (`codex login`).
   * Pass `{ deviceAuth: true }` for the device-code flow (`codex login --device-auth`).
   * Does not read or copy tokens. Prefer `auth.login` over the agent WebSocket.
   */
  loginCodex(options?: { deviceAuth?: boolean }): Promise<CodexStatus>;
  /** Native folder picker + new subdirectory. Returns null if the user cancels. Never overwrites. */
  createProject(name: string, model: HouseModel): Promise<HearthDesktopProject | null>;
  /** Native folder picker. Returns null if the user cancels. */
  openProject(): Promise<HearthDesktopProject | null>;
  /** Switch to a house already in the recents list. Returns null if it is gone. */
  switchProject(path: string): Promise<HearthDesktopProject | null>;
  /** Independent houses created or opened on this machine, most recent first. */
  listRecentProjects(): Promise<RecentProjectRef[]>;
  getProject(): Promise<HearthDesktopProject | null>;
  // --- Library (id-keyed, app-owned storage). Preferred for all new code. ---
  openLibraryEntry(id: string): Promise<HearthDesktopProject | null>;
  deleteLibraryEntry(id: string): Promise<void>;
  /** Native open dialog → copy bytes into the library. Never mutates the source. */
  importFile(): Promise<HearthDesktopProject | null>;
  /** Snapshot the house out to a user-chosen file. Further edits stay in the library. */
  /** `history` is the history file of the revision being shared (a house on a history is shared with it); the file the library holds is used when none is given. */
  exportFile(id: string, format: string, model?: HouseModel, history?: string): Promise<void>;
  /** Render the live sheet set and save a PDF to a user-selected location. */
  exportPrintPdf(model: HouseModel, editor: PrintSheetEditor, document?: unknown): Promise<PrintPdfResult | null>;
  /** Zip every house.json + meta for backup. Returns the chosen zip path or null. */
  backupLibrary(): Promise<string | null>;
  /** In-memory loopback `{ url, token }` for the agent WebSocket. Never persisted. */
  getAgentEndpoint(): Promise<AgentEndpoint>;
  /** The same for the house service (`/house` on the loopback server the app already runs): the studio's houses live there, not in the window. Available as soon as the app is up. */
  getHouseEndpoint?(): Promise<AgentEndpoint>;
  getAccountSettings(): Promise<HearthAccountSettings>;
  setAccountSettings(next: { mode?: "machine" | "hearth"; provider?: string }): Promise<HearthAccountSettings>;
  /** Open an http(s) URL in the system browser (ChatGPT login, markdown links). */
  openExternalUrl(url: string): Promise<void>;
  /** Append JSONL rows to `<project>/.hearth/threads/<threadId>.jsonl`. */
  saveThreadLog(threadId: string, lines: unknown[], options?: { projectPath?: string }): Promise<void>;
  listThreads(): Promise<ThreadLogInfo[]>;
  listRecentThreads(): Promise<RecentThreadLogInfo[]>;
  readThreadLog(
    threadId: string,
    options?: ThreadLogReadOptions & { projectPath?: string },
  ): Promise<unknown[]>;
  /**
   * Delete the conversation log. `projectId` resolves to the owning library
   * entry so sidebar deletes work from any house; `projectPath` targets an
   * entry dir directly. Returns true when a file was removed.
   */
  deleteThreadLog(
    threadId: string,
    options?: { projectPath?: string; projectId?: string },
  ): Promise<boolean>;
  /**
   * Register a flush hook invoked before the window closes. Return a disposer.
   * If the callback throws, close is aborted so the user can recover.
   */
  onBeforeClose(
    callback: (mode: "background" | "final") => Promise<void>,
  ): () => void;
  /**
   * Subscribe to native window state (maximized/fullscreen). Used to drop the
   * rounded window border when the studio fills the screen. Returns a disposer.
   */
  onWindowState(listener: (state: HearthWindowState) => void): () => void;
  /** Match native window controls to Hearth's selected theme. */
  setWindowChromeTheme?(dark: boolean): Promise<void>;
  windowAction?(action: "minimize" | "toggleMaximize" | "close"): Promise<void>;
  getDefaultCodexModel(): Promise<string>;
  getUpdateState?(): Promise<HearthUpdateState>;
  /** Ask the release feed now. Resolves once the check finishes. */
  checkForUpdates?(): Promise<HearthUpdateState>;
  /** Save, close, install the downloaded version, and reopen. */
  installUpdate?(): Promise<void>;
  onUpdateState?(listener: (state: HearthUpdateState) => void): () => void;
}

declare global {
  interface Window {
    /** Present only in the Electron shell. Browser builds leave this undefined. */
    hearthDesktop?: HearthDesktopBridge;
  }
}

export function isHearthDesktopBridge(
  value: unknown,
): value is HearthDesktopBridge {
  if (!value || typeof value !== "object") return false;
  const bridge = value as HearthDesktopBridge;
  return (
    typeof bridge.getCodexStatus === "function" &&
    typeof bridge.loginCodex === "function" &&
    typeof bridge.createProject === "function" &&
    typeof bridge.openProject === "function" &&
    typeof bridge.getProject === "function" &&
    typeof bridge.getAgentEndpoint === "function"
  );
}
