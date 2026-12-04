/**
 * The layouts, and the one place that turns the chosen experience into one (with the mode setting and the onboarding chooser, which make the choice). Everything else is handed its layout by
 * `LayoutProvider`, or, outside React, asks `currentLayout()`.
 */
import { useExperienceStore } from "@/editor/experience/store";
import type { ExperienceMode } from "@/editor/experience/types";
import type { Layout } from "@/shell/layout";
import { architectLayout } from "./architect";
import { simpleLayout } from "./simple";

/** Every layout (a function, not a list made when the module loads: a layout's frame imports the parts that ask for their layout here). */
export function allLayouts(): readonly Layout[] {
  return [simpleLayout, architectLayout];
}

export function layoutFor(mode: ExperienceMode): Layout {
  return mode === "architect" ? architectLayout : simpleLayout;
}

let fixed: Layout | null = null;

/** A page that has one layout whatever was chosen (a company's) says which, once, before it renders (`src/entry/company.tsx`); null gives the choice back (a test). */
export function fixLayout(layout: Layout | null): void {
  fixed = layout;
}

/** The layout of this page now, for code outside React (the studio's opening, the shell's keys): the page's own, else the experience chosen. */
export function currentLayout(): Layout {
  return fixed ?? layoutFor(useExperienceStore.getState().mode);
}

/** The layout of this page, following the setting where the page has no layout of its own. */
export function useChosenLayout(): Layout {
  const chosen = useExperienceStore((s) => layoutFor(s.mode));
  return fixed ?? chosen;
}

/** When a person chooses a layout, the conversation opens if that layout opens it even on a blank start. */
export function revealChatWhenChosen(): () => void {
  return useExperienceStore.subscribe((state, previous) => {
    if (state.mode === previous.mode || fixed) return;
    if (layoutFor(state.mode).profile.revealChatOnStart({ hasSavedWork: false })) state.setChatRevealed(true);
  });
}
