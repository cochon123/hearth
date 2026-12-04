type ComposerEnterAction = "send" | "newline" | "ignore";

interface ComposerKeyInput {
  key: string;
  shiftKey: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  isComposing?: boolean;
  keyCode?: number;
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
}

export function isComposerComposing(input: Pick<ComposerKeyInput, "isComposing" | "keyCode" | "nativeEvent">): boolean {
  return (
    input.isComposing === true ||
    input.nativeEvent?.isComposing === true ||
    input.keyCode === 229 ||
    input.nativeEvent?.keyCode === 229
  );
}

function isComposerModKey(input: Pick<ComposerKeyInput, "metaKey" | "ctrlKey">): boolean {
  return input.metaKey === true || input.ctrlKey === true;
}

/** Enter sends, Shift+Enter inserts a newline, IME composition is ignored. */
export function composerEnterAction(input: ComposerKeyInput): ComposerEnterAction {
  if (input.key !== "Enter") return "ignore";
  if (isComposerComposing(input)) return "ignore";
  if (input.shiftKey) return "newline";
  return "send";
}

type ComposerShortcut =
  | "model"
  | "effort"
  | "stash"
  | "history-back"
  | "history-forward"
  | null;

/** Shortcuts that apply while the composer is focused. */
export function composerShortcutAction(
  input: ComposerKeyInput & { isEmpty?: boolean; browsingHistory?: boolean },
): ComposerShortcut {
  if (isComposerComposing(input)) return null;
  const mod = isComposerModKey(input);
  const key = input.key.length === 1 ? input.key.toLowerCase() : input.key;
  if (mod && input.shiftKey && key === "m") return "model";
  if (mod && input.shiftKey && key === "e") return "effort";
  if (mod && !input.shiftKey && key === "s") return "stash";
  if (key === "ArrowUp" && !mod && !input.shiftKey && (input.isEmpty || input.browsingHistory)) {
    return "history-back";
  }
  if (key === "ArrowDown" && !mod && !input.shiftKey && input.browsingHistory) {
    return "history-forward";
  }
  return null;
}
