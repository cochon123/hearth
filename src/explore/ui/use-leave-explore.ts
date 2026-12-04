import { useCallback } from "react";
import type { ViewMode } from "@/editor/view-mode";
import { useProfile } from "@/shell/LayoutProvider";
import { leaveExplore, previousView } from "./previous-view";

/** Leaving the walkthrough the way the layout goes back: the view it goes to, and the leaving. */
export function useLeaveExplore(): { back: ViewMode; leave: () => void } {
  const { backFromWalk } = useProfile();
  const leave = useCallback(() => leaveExplore(backFromWalk), [backFromWalk]);
  return { back: previousView(backFromWalk), leave };
}
