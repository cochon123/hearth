/**
 * A handle on the studio for the real-app checks (development builds only: `Studio.tsx` asks for it behind `NODE_ENV === "development"`, so a production bundle never holds it). A driver in headless
 * Chrome reads the editor store, makes the edits a person makes with a tool (the same commands the tools commit), and calls the project functions the menus call.
 */
import { houseSync, useEditorStore } from "./store";
import { useExperienceStore } from "./experience/store";
import { applyPreparedProject, duplicateHouse, prepareNewProject, renameHouse, switchOpenProject } from "./experience/project";
import { takeExploreShots, useExploreStore } from "@/explore/store";
import { viewModelOf } from "./view-line";
import { revertServedTurn } from "./served-turns";
import { getHouseLink } from "./house-link";
import { platform } from "@/platform";
import { currentLayout } from "@/shell/layouts";
import { usePanelStore } from "./shell/panel-store";

export function installStudioHandle(): void {
  const handle = {
    editor: useEditorStore,
    experience: useExperienceStore,
    explore: useExploreStore,
    /** Which parts of the shell are open (the house beside the chat). */
    panel: usePanelStore,
    /** The drawing tools of the layout shown now: the armed tool, the snapping step, the shape being drawn. */
    tools: () => currentLayout().tools,
    /** The house the canvases draw now (the main line, or the preview of a turn working on a branch of it). */
    shownModel: () => viewModelOf(useEditorStore.getState()),
    /** Pictures the AI frames itself, out of sight of the person's view. */
    takeShots: takeExploreShots,
    project: { prepareNewProject, applyPreparedProject, renameHouse, switchOpenProject, duplicateHouse },
    /** The window's replica of the house service: what is still to be sent, and the link's state. */
    sync: houseSync,
    /** Which Platform this window chose: "desktop" or "browser". */
    platform: () => platform().kind,
    houses: () => import("./houses"),
    /** The window's link to the house service (a check asks the service for a turn directly). */
    link: getHouseLink,
    revertTurn: revertServedTurn,
  };
  (window as unknown as { __HEARTH_STUDIO__?: unknown }).__HEARTH_STUDIO__ = handle;
}
