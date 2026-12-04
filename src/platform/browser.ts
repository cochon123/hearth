/**
 * A browser's Platform: the houses in the paired helper (or the browser's own worker before any pairing), conversations in IndexedDB, files as downloads, the AI through the paired helper.
 * What the house library, the files and the delivery service need is loaded when it is first asked for: the editor's store is built when its module loads, and it reaches the house service
 * through this Platform.
 */
import type { HouseModel } from "@/core/model/types";
import type { PrintPdfResult, PrintSheetEditor } from "@/desktop/bridge";
import { resolveDaemonEndpoint } from "@/agent/client/endpoint";
import { createBrowserLog } from "@/agent/client/persist";
import { fetchDaemonAccount, postDaemonAccount } from "@/editor/experience/account";
import { UPDATES_UNAVAILABLE } from "@/editor/experience/app-update";
import { fetchDaemonCodexStatus, UNAVAILABLE } from "@/editor/experience/codex";
import { browserHouseLink, getHouseLink } from "@/editor/house-link";
import type { BroughtIn, Platform } from "./types";

interface BrowserSaveHandle {
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void> }>;
}

interface BrowserSavePickerWindow extends Window {
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: Array<{ description: string; accept: Record<string, string[]> }>;
  }) => Promise<BrowserSaveHandle>;
}

/** The sheet set the delivery service makes, saved where the browser's picker says, or downloaded. */
async function printPdf(model: HouseModel, editor: PrintSheetEditor): Promise<PrintPdfResult | null> {
  const [{ requestDelivery }, { slugName }] = await Promise.all([import("@/delivery/client"), import("@/export")]);
  const date = new Date().toISOString().slice(0, 10);
  const fileName = `${slugName(model.name)}-sheet-set-${date}.pdf`;
  const picker = (window as BrowserSavePickerWindow).showSaveFilePicker;
  let handle: BrowserSaveHandle | undefined;
  if (picker) {
    try {
      handle = await picker.call(window, {
        suggestedName: fileName,
        types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }],
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return null;
      throw err;
    }
  }
  const response = await requestDelivery({ kind: "print", model, editor });
  const blob = await response.blob();
  if (handle) {
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    return { fileName };
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return { fileName };
}

/** A house file, a shared copy or a backup the page's chooser picked, handed to the house service. */
async function bringInFile(file: File | undefined): Promise<BroughtIn> {
  if (!file) return { ok: false, reason: "cancelled", message: "No house was brought in." };
  try {
    const json: unknown = JSON.parse(await file.text());
    const { importHousePayload } = await import("@/editor/houses");
    const { entries, opened, count } = await importHousePayload(json);
    return { ok: true, project: { name: opened.name, path: null, kind: "imported", model: opened.model, persistence: "browser", live: opened.live }, count, entries };
  } catch (err) {
    const message =
      err instanceof SyntaxError
        ? "That house copy is not valid. Plans and sheets can't be reopened for editing."
        : err instanceof Error
          ? err.message
          : "That house copy is not valid.";
    return { ok: false, reason: "failed", message };
  }
}

export function createBrowserPlatform(): Platform {
  return {
    kind: "browser",
    os: null,
    input: { touchpadPinch: true },
    window: {
      chrome: { dragRegion: false, trafficLightInset: false },
      onState: () => () => {},
      setTheme: async () => {},
      onBeforeClose: () => () => {},
    },
    houses: {
      link: browserHouseLink,
      persistence: "browser",
      appLibrary: false,
      single: false,
      current: async () => null,
      noteOpened: async () => ({ path: null }),
      openRecentFolder: async () => null,
      nativePicker: false,
      bringIn: bringInFile,
      forget: async () => {},
      handOver: async () => {
        // houses the browser's own worker kept before it was paired with Hearth on the computer come in once
        const { houseHost } = await import("@/editor/houses");
        if ((await houseHost().catch(() => "browser")) !== "daemon") return null;
        const target = getHouseLink();
        if (target.moveNow) return target.moveNow();
        const { moveBrowserHouses } = await import("@/editor/house-import");
        return moveBrowserHouses(target);
      },
    },
    files: {
      downloads: true,
      shareCopy: async (model) => {
        const [{ downloadText, slugName }, { sharedCopyText }] = await Promise.all([import("@/export"), import("@/editor/house-copy")]);
        downloadText(`${slugName(model.name)}.hearth.json`, sharedCopyText(model), "application/json");
      },
      sendToProgram: null,
      printPdf,
      backUp: async () => {
        const [{ downloadText }, { backupText }] = await Promise.all([import("@/export"), import("@/editor/houses")]);
        const { text, count, skipped } = await backupText();
        downloadText(`hearth-backup-${new Date().toISOString().slice(0, 10)}.json`, text, "application/json");
        return { count, skipped };
      },
    },
    conversations: {
      log: (houseId) => createBrowserLog(houseId),
      recent: null,
      remove: async () => false,
    },
    ai: {
      source: "daemon",
      needsPairing: true,
      supplied: false,
      endpoint: () => resolveDaemonEndpoint(),
      status: () => fetchDaemonCodexStatus(),
      signIn: async () => ({ ...UNAVAILABLE }),
      showSignInPage: (url) => {
        window.open(url, "_blank", "noopener,noreferrer");
      },
      account: () => fetchDaemonAccount(),
      setAccount: (next) => postDaemonAccount(next),
    },
    updates: {
      state: async () => UPDATES_UNAVAILABLE,
      check: async () => UPDATES_UNAVAILABLE,
      install: async () => {},
      onState: () => () => {},
    },
  };
}
