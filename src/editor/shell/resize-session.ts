/** Imperative splitter session — keep React and the canvases out of pointermove. */

let resizing = false;

type ShellResizeEndListener = () => void;
const endListeners = new Set<ShellResizeEndListener>();

/** Run `fn` when the splitter drag ends. Returns an unsubscribe function. */
export function onShellResizeEnd(fn: ShellResizeEndListener): () => void {
  endListeners.add(fn);
  return () => {
    endListeners.delete(fn);
  };
}

export function beginShellResize(): void {
  resizing = true;
  if (typeof document !== "undefined") {
    document.documentElement.dataset.hearthResizing = "true";
  }
}

export function endShellResize(): void {
  resizing = false;
  if (typeof document !== "undefined") {
    delete document.documentElement.dataset.hearthResizing;
  }
  endListeners.forEach((fn) => fn());
}

export function isShellResizing(): boolean {
  return resizing;
}
