import { useEffect, useState } from "react";
import type { HearthUpdateState } from "@/desktop/bridge";
import { HEARTH_VERSION } from "@/lib/version";
import { platform } from "@/platform";

/** What a browser, or a copy that cannot replace itself, says of its next version. */
export const UPDATES_UNAVAILABLE: HearthUpdateState = { status: "unavailable", currentVersion: HEARTH_VERSION };

/** Live state of the desktop app's next version. Browsers stay `unavailable`. */
export function useAppUpdate(): HearthUpdateState {
  const [state, setState] = useState<HearthUpdateState>(UPDATES_UNAVAILABLE);
  useEffect(() => {
    const { updates } = platform();
    let live = true;
    void updates.state().then((next) => {
      if (live) setState(next);
    }, () => {});
    const dispose = updates.onState((next) => setState(next));
    return () => {
      live = false;
      dispose();
    };
  }, []);
  return state;
}

export function checkForAppUpdate(): Promise<HearthUpdateState> {
  return platform().updates.check();
}

export function installAppUpdate(): Promise<void> {
  return platform().updates.install();
}

/** One plain line for the About row in settings. */
export function describeAppUpdate(state: HearthUpdateState): string {
  switch (state.status) {
    case "checking":
      return "Looking for a newer version…";
    case "current":
      return "You have the latest version.";
    case "downloading":
      return `Getting version ${state.version ?? "update"}${state.percent ? ` · ${state.percent}%` : ""}…`;
    case "ready":
      return `Version ${state.version ?? "update"} is ready. Restart Hearth to use it.`;
    case "error":
      return state.message ?? "Hearth couldn't look for updates right now.";
    case "idle":
      return "Hearth looks for new versions on its own.";
    default:
      return "Current build of the studio.";
  }
}
