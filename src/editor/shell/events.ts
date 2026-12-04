/** Shell events. Workstreams E/G listen; F dispatches from keybindings. */
export const FOCUS_COMPOSER_EVENT = "hearth:focus-composer";
export const OPEN_MODEL_PICKER_EVENT = "hearth:open-model-picker";
export const OPEN_EFFORT_PICKER_EVENT = "hearth:open-effort-picker";
export const STOP_TURN_EVENT = "hearth:stop-turn";
export const NEW_THREAD_EVENT = "hearth:new-thread";
export const TOGGLE_CANVAS_FULLSCREEN_EVENT = "hearth:canvas-fullscreen";

export function dispatchShellEvent(name: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(name));
}

declare global {
  interface WindowEventMap {
    "hearth:focus-composer": Event;
    "hearth:open-model-picker": Event;
    "hearth:open-effort-picker": Event;
    "hearth:stop-turn": Event;
    "hearth:new-thread": Event;
    "hearth:canvas-fullscreen": Event;
    "hearth:walkthrough-ask": CustomEvent<{ text: string }>;
  }
}
