import { createContext, useContext, type ReactNode } from "react";
import { ControlLabelsProvider } from "@/components/ui/control-labels";
import type { Actions } from "./actions";
import type { Arrangement, Brand, Layout, Profile, Slots } from "./layout";
import { IDLE_TOOLS, type ToolStore } from "./tool-state";
import { useChosenLayout } from "./layouts";
import { useWords } from "@/words/use-words";

const LayoutContext = createContext<Layout | null>(null);

/** Hands the root's layout to every part below it. */
export function LayoutProvider({ layout, children }: { layout: Layout; children: ReactNode }) {
  return (
    <LayoutContext.Provider value={layout}>
      <ControlLabelsProvider value={layout.profile.controlLabels}>{children}</ControlLabelsProvider>
    </LayoutContext.Provider>
  );
}

/** The layout the root chose. A part rendered on its own, outside a root (a test), gets the layout of the experience chosen now. */
export function useLayout(): Layout {
  const given = useContext(LayoutContext);
  const chosen = useChosenLayout();
  return given ?? chosen;
}

export function useActions(): Actions {
  return useLayout().actions;
}

export function useArrangement(): Arrangement {
  return useLayout().arrangement;
}

export function useSlots(): Slots {
  return useLayout().slots;
}

/** Whose place this is, for the parts that show its mark or say its name. */
export function useBrand(): Brand {
  return useLayout().slots.brand;
}

/** The name of whose place this is, in the person's language where it is Hearth's. */
export function useBrandName(): string {
  const words = useWords();
  return useLayout().slots.brand.name ?? words.t("shell:brand.name");
}

export function useProfile(): Profile {
  return useLayout().profile;
}

/** The layout's drawing tools; where it has none, a store with nothing armed. */
export function useTools(): ToolStore {
  return useLayout().tools ?? IDLE_TOOLS;
}
