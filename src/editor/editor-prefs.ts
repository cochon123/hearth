/**
 * What a window remembers about how it looks at a house (the view, the layers hidden, the price overrides of the build sheet): the person's settings for the house, kept in the browser beside the
 * window, not the house. The house itself is the house service's; none of this is in it.
 */
import { DEFAULT_EDITOR_PERSIST, parseEditor, type EditorPersist } from "./persistence";

const KEY = "hearth.editor.v1:";

export function loadEditorPrefs(houseId: string): EditorPersist {
  if (typeof window === "undefined" || !houseId) return DEFAULT_EDITOR_PERSIST;
  try {
    const raw = window.localStorage.getItem(KEY + houseId);
    if (!raw) return DEFAULT_EDITOR_PERSIST;
    return parseEditor(JSON.parse(raw));
  } catch {
    return DEFAULT_EDITOR_PERSIST;
  }
}

export function saveEditorPrefs(houseId: string, prefs: EditorPersist): void {
  if (typeof window === "undefined" || !houseId) return;
  try {
    window.localStorage.setItem(KEY + houseId, JSON.stringify(prefs));
  } catch {
    /* settings are not worth an error: the house is safe without them */
  }
}

export function forgetEditorPrefs(houseId: string): void {
  if (typeof window === "undefined" || !houseId) return;
  try {
    window.localStorage.removeItem(KEY + houseId);
  } catch {
    /* nothing to forget */
  }
}
