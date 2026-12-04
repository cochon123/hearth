import { shell } from "@hearth/words";
import type { ActionId, Actions } from "@/shell/actions";

export type ShellCommand =
  | "sidebar.toggle"
  | "canvas.toggle"
  | "canvas.expand"
  | "thread.new"
  | "model.toggle"
  | "effort.toggle"
  | "palette.toggle"
  | "turn.stop"
  | "view.plan"
  | "view.three"
  | "view.split"
  | "view.explore"
  | "view.fit"
  | "history.undo"
  | "history.redo"
  | "selection.delete"
  | "escape.clear";

export interface ShortcutEventLike {
  key: string;
  code?: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  defaultPrevented?: boolean;
  repeat?: boolean;
}

export interface KeybindingContext {
  typing: boolean;
  composerFocused: boolean;
  canvasFocused: boolean;
  turnRunning: boolean;
  /** A menu, popover or dialog is open; Escape belongs to it. */
  overlayOpen?: boolean;
  platform?: string;
}

export function isMacPlatform(platform = typeof navigator === "undefined" ? "" : navigator.platform): boolean {
  return /mac/i.test(platform);
}

function hasModKey(
  event: Pick<ShortcutEventLike, "metaKey" | "ctrlKey">,
  platform?: string,
): boolean {
  return isMacPlatform(platform) ? event.metaKey : event.ctrlKey;
}

function keyName(event: ShortcutEventLike): string {
  const raw = event.key.toLowerCase();
  if (raw === "esc") return "escape";
  return raw;
}

export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

export function isComposerTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && Boolean(target.closest("[data-hearth-composer]"));
}

/** Radix layers that close themselves on Escape. */
export function hasOpenOverlay(root: ParentNode = document): boolean {
  return Boolean(
    root.querySelector(
      '[data-state="open"]:is([role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"])',
    ),
  );
}

export function isCanvasTarget(target: EventTarget | null): boolean {
  return (
    // The plan is an SVG, which is an Element but not an HTMLElement.
    target instanceof Element &&
    Boolean(target.closest("[data-hearth-canvas], [data-hearth-canvas-panel]"))
  );
}

/**
 * Single dispatcher: map a keydown to one shell command.
 * Per-system drawing keys are handled by the React hook after this returns null.
 */
export function resolveShellCommand(
  event: ShortcutEventLike,
  context: KeybindingContext,
): ShellCommand | null {
  if (event.defaultPrevented) return null;
  const key = keyName(event);
  const mod = hasModKey(event, context.platform);
  const { typing, composerFocused, canvasFocused, turnRunning, overlayOpen } = context;

  if (mod && !event.altKey && key === "b" && !event.shiftKey) {
    return "sidebar.toggle";
  }
  if (mod && event.altKey && key === "b" && !event.shiftKey) {
    return "canvas.toggle";
  }
  if (mod && event.shiftKey && !event.altKey && key === "c") {
    return "canvas.expand";
  }
  if (mod && !event.shiftKey && !event.altKey && key === "n") {
    return "thread.new";
  }
  if (mod && event.shiftKey && !event.altKey && key === "m") {
    return "model.toggle";
  }
  if (mod && event.shiftKey && !event.altKey && key === "e") {
    return "effort.toggle";
  }
  if (mod && !event.shiftKey && !event.altKey && key === "k") {
    return "palette.toggle";
  }
  if (mod && !event.altKey && key === "z") {
    return event.shiftKey ? "history.redo" : "history.undo";
  }
  if (mod && !event.shiftKey && !event.altKey && key === "0") {
    return "view.fit";
  }

  if (key === "escape") {
    if (overlayOpen) return null;
    if (composerFocused && turnRunning) return "turn.stop";
    return "escape.clear";
  }

  if (typing) return null;

  if (canvasFocused && !mod && !event.altKey) {
    if (key === "1" && !event.shiftKey) return "view.plan";
    if (key === "2" && !event.shiftKey) return "view.three";
    if (key === "3" && !event.shiftKey) return "view.split";
    if (key === "4" && !event.shiftKey) return "view.explore";
    if (key === "0" && !event.shiftKey) return "view.fit";
    if (event.shiftKey && key === "f") return "view.fit";
  }

  if (!mod && !event.altKey && (key === "delete" || key === "backspace")) {
    return "selection.delete";
  }

  return null;
}

type ShortcutGroup = "chat" | "studio" | "view" | "editing";

type ShellCode = Parameters<typeof shell.t>[0];

interface ShortcutInfo {
  /** "mod" is ⌘ on Mac and Ctrl elsewhere. */
  keys: string[];
  readonly title: string;
  readonly description: string;
  group: ShortcutGroup;
  /** Listed only where the layout offers this action. */
  action?: ActionId;
}

/** A line of the shortcut list, its words from the `shell` table (`shortcuts.<name>`). */
function shortcut(keys: string[], name: string, group: ShortcutGroup, action?: ActionId): ShortcutInfo {
  return {
    keys,
    get title() {
      return shell.t(`shortcuts.${name}.title` as ShellCode);
    },
    get description() {
      return shell.t(`shortcuts.${name}.description` as ShellCode);
    },
    group,
    ...(action ? { action } : {}),
  };
}

/**
 * What the Settings page lists. Keyed by every shell command so a new
 * binding cannot ship without a line here.
 */
export const SHELL_SHORTCUTS: Record<ShellCommand, ShortcutInfo> = {
  "thread.new": shortcut(["mod", "N"], "newConversation", "chat"),
  "model.toggle": shortcut(["mod", "Shift", "M"], "chooseModel", "chat", "ai.choose-model"),
  "effort.toggle": shortcut(["mod", "Shift", "E"], "chooseCare", "chat", "ai.choose-model"),
  "turn.stop": shortcut(["Esc"], "stop", "chat"),
  "palette.toggle": shortcut(["mod", "K"], "search", "studio"),
  "sidebar.toggle": shortcut(["mod", "B"], "sidePanel", "studio", "view.library"),
  "canvas.toggle": shortcut(["mod", "Alt", "B"], "hideHouse", "studio"),
  "canvas.expand": shortcut(["mod", "Shift", "C"], "expandHouse", "studio"),
  "escape.clear": shortcut(["Esc"], "cancel", "studio"),
  "view.plan": shortcut(["1"], "plan", "view"),
  "view.three": shortcut(["2"], "three", "view"),
  "view.split": shortcut(["3"], "split", "view", "view.split"),
  "view.explore": shortcut(["4"], "explore", "view"),
  "view.fit": shortcut(["mod", "0"], "fit", "view"),
  "history.undo": shortcut(["mod", "Z"], "undo", "editing"),
  "history.redo": shortcut(["mod", "Shift", "Z"], "redo", "editing"),
  "selection.delete": shortcut(["Delete"], "delete", "editing", "edit.delete"),
};

/** Shortcuts handled outside the shell dispatcher. */
const EXTRA_SHORTCUTS: ShortcutInfo[] = [
  shortcut(["mod", "S"], "keepForLater", "chat"),
  shortcut(["↑"], "previousMessage", "chat"),
  shortcut(["mod", "D"], "duplicate", "editing", "edit.duplicate"),
  shortcut(["Arrows"], "movePlan", "view"),
  shortcut(["+", "-"], "zoomPlan", "view"),
  shortcut(["W", "A", "S", "D"], "walk", "view"),
  shortcut(["X"], "xray", "view"),
  shortcut(["F"], "walkOrFly", "view"),
  shortcut(["M"], "map", "view"),
  shortcut(["H"], "clearView", "view"),
];

const SHORTCUT_GROUPS: ShortcutGroup[] = ["chat", "studio", "view", "editing"];

/** The shortcut list of a layout, by group: a line whose action the layout does not offer is left out. */
export function shortcutsByGroup(actions: Actions): Array<{ group: string; items: ShortcutInfo[] }> {
  const all = [...Object.values(SHELL_SHORTCUTS), ...EXTRA_SHORTCUTS].filter((item) => !item.action || actions.has(item.action));
  return SHORTCUT_GROUPS.map((group) => ({ group: shell.t(`shortcuts.group.${group}` as ShellCode), items: all.filter((item) => item.group === group) }));
}
