import { useExperienceStore } from "./store";

export const SAVE_ERROR_NOTICE = "Something unexpected came up — details copied for the Hearth team.";
const SAVE_ERROR_TTL_MS = 6000;

const ELECTRON_INVOKE = /^Error invoking remote method '[^']+':\s*/;

/** What a failed desktop call says to the person, without Electron's wrapper. */
export function desktopErrorMessage(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  return err.message.replace(ELECTRON_INVOKE, "").replace(/^Error:\s*/, "").trim() || fallback;
}

/** Incomplete agent pieces, not a studio crash — keep those in chat, not on the canvas. */
export function isQuietSaveError(raw: string): boolean {
  const text = raw.replace(ELECTRON_INVOKE, "").trim();
  if (!text) return false;
  if (text.includes("Invalid input: expected")) return true;
  if (text.includes("not complete enough to put on the plan")) return true;
  if (text.includes("That house could not be read")) return true;
  if (text.includes("references unknown level")) return true;
  if (text.includes("does not match id")) return true;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed) || parsed.length === 0) return false;
    return parsed.every(
      (issue) =>
        issue &&
        typeof issue === "object" &&
        "code" in issue &&
        "path" in issue,
    );
  } catch {
    return false;
  }
}

export function copySaveDetails(raw: string): void {
  if (isQuietSaveError(raw)) return;
  if (typeof navigator === "undefined") return;
  try {
    const clipboard = navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") return;
    void clipboard.writeText(raw).catch(() => undefined);
  } catch {
    /* clipboard is best-effort */
  }
}

export function flashNativeSaveError(raw: string): void {
  if (isQuietSaveError(raw)) return;
  copySaveDetails(raw);
  try {
    useExperienceStore.getState().setNativeSaveError(raw);
  } catch {
    return;
  }
  if (typeof window === "undefined") return;
  window.setTimeout(() => {
    try {
      if (useExperienceStore.getState().nativeSaveError === raw) {
        useExperienceStore.getState().setNativeSaveError(null);
      }
    } catch {
      /* store may be gone */
    }
  }, SAVE_ERROR_TTL_MS);
}
