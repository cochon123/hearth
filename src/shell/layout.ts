/**
 * A layout is an arrangement of shared parts, the actions a person can do, and a profile of behaviours deep inside the views (docs/rebuild/step6-layouts.md, 2.1). It is chosen once, at the root
 * (`./Root.tsx`), and handed down by `./LayoutProvider.tsx`; a part asks for the piece it needs and never which layout is active. A new layout is a new file in `./layouts/` that touches no part.
 */
import type { ComponentType } from "react";
import type { ProjectKind } from "@/editor/experience/types";
import type { ViewMode } from "@/editor/view-mode";
import type { Actions } from "./actions";
import type { ToolStore } from "./tool-state";

export type LayoutId = "simple" | "architect" | "company";

/** Which shared parts the frame places, where a layout places them differently. A part the arrangement leaves out does not exist in that layout. */
export interface Arrangement {
  /** The view switcher prints its words always, or lets them fold to icons when its bar runs short of room. */
  viewWords: "always" | "fold";
  /** In the house panel's header, the switches that show and hide the building's layers. */
  layerStrip: boolean;
  /** Over the plan, the drawing tools. */
  planTools: boolean;
  /** Under the house, the one-line findings summary, the full plan check, or nothing (a company's client looks at the company's plan; whether it is ready to build is the company's work). */
  planCheck: "findings-summary" | "plan-check" | "none";
  /** Beside the house, the panel that edits the part in hand. A layout that leaves it out never shows it, even if it was open before the switch. */
  inspector: boolean;
  /** In the composer, the chip that says whether the walkthrough's view goes with a request. */
  viewChip: boolean;
  /** In the composer, the model and care pickers. */
  modelPickers: boolean;
  /** In the walkthrough, X-ray's options beside X-ray. */
  xrayOptions: boolean;
  /** In 3D, the hidden-parts bar sits in the bottom corner, or raised above it. */
  hiddenPartsIn3d: "low" | "raised";
}

/** Behaviours inside the views, where handing a choice down through four parts would be worse. Each says what it does, not who asked for it. */
export interface Profile {
  /** The ways to look at the house, in the order the view switcher shows them. */
  views: readonly ViewMode[];
  /** The kit's Button prints its words always, or folds to an icon whose words are its name and tooltip. */
  controlLabels: "always" | "fold";
  /** 3D is held around the house, or free (under the floors, out to the site). */
  camera: "bounded" | "free";
  ground: "lawn" | "grid";
  /** The walkthrough looks by dragging, or by capturing the mouse. */
  walkLook: "drag" | "capture";
  /** A narrow plan writes plainer labels, or the full ones always. */
  planWriting: "plain-when-narrow" | "full";
  /** The layers shown are those an AI turn touched, or those chosen with the layer switches. */
  layers: "what-the-turn-touched" | "chosen";
  /** The conversation folds the AI's working steps into one plain line, or shows every row. */
  timeline: "plain" | "full";
  /** The walkthrough's view goes with every request made while walking, or only when its chip is on. */
  attachView: "always" | "chosen";
  /** Leaving the walkthrough goes back to 3D, or to the view before it. */
  backFromWalk: "three" | "previous";
  /** Whether a house opened with this layout shows its plan at once, before anything is asked (a later close stays closed). */
  showHouseOnStart(start: { projectKind?: ProjectKind }): boolean;
  /** Whether a house opened with this layout starts with the conversation open. */
  revealChatOnStart(start: { hasSavedWork: boolean; projectKind?: ProjectKind }): boolean;
}

/** Whose place this is: the mark and the name on the bar, on the opening screen and over an empty conversation. */
export interface Brand {
  /** The mark, drawn `size` pixels wide; `alt` is its words where it stands alone. */
  Mark: ComponentType<{ size: number; className?: string; alt?: string }>;
  /** The name beside the mark; null for Hearth's own, which is said in the person's language (`useBrandName()`). */
  name: string | null;
  /** The mark is a wordmark that already says the name, so the bar does not say it again beside it. */
  markSaysName?: boolean;
}

/** The parts a layout fills itself, where the others share one part (docs/rebuild/step6-layouts.md, 2.1). */
export interface Slots {
  brand: Brand;
  /** The bar's main action, at its right: the deliver menu and the build sheet, or a place's own. Null where the bar has none. */
  primary: ComponentType<{ narrow: boolean }> | null;
}

export interface Layout {
  id: LayoutId;
  /** Places the parts: the shared frame, filled as the arrangement says. */
  Frame: ComponentType;
  arrangement: Arrangement;
  slots: Slots;
  actions: Actions;
  profile: Profile;
  /** The drawing tools' state, this layout's own; null where the layout draws nothing by hand, and its plan picks with the first tool of every system ("select"). */
  tools: ToolStore | null;
}
