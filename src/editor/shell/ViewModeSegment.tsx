"use client";

import type { ViewMode } from "@/editor/view-mode";
import { VIEW_MODE_LABEL } from "@/editor/view-mode";
import { useWords } from "@/words/use-words";
import { useArrangement, useProfile } from "@/shell/LayoutProvider";
import { useEditorStore } from "@/editor/store";
import { trackPreviousView } from "@/explore/ui/previous-view";
import { cn } from "@/lib/cn";
import { SlidingSegment } from "./SlidingSegment";
import { ViewModeIcon } from "./view-mode-icons";

trackPreviousView();

/** The key that switches to each view, with the house view focused. */
const VIEW_KEY: Record<ViewMode, string> = { plan: "1", three: "2", split: "3", explore: "4" };

export function ViewModeSegment({ compact }: { compact?: boolean }) {
  const viewMode = useEditorStore((s) => s.viewMode);
  const setViewMode = useEditorStore((s) => s.setViewMode);
  const { views } = useProfile();
  const { viewWords } = useArrangement();
  const w = useWords();

  return (
    <SlidingSegment<ViewMode>
      label={w.t("shell:views.label")}
      viewSwitcher
      resetKey={`${views.join(",")}:${compact ? "compact" : "full"}`}
      items={views.map((id) => ({
        id,
        title: w.t("shell:views.title", { view: VIEW_MODE_LABEL[id], key: VIEW_KEY[id] }),
        ariaLabel: w.t("shell:views.name", { view: VIEW_MODE_LABEL[id] }),
        // Icons always. Where the words may fold, they give way when the bar runs short of room (the canvas header measures itself, the top bar uses the window).
        label: (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <ViewModeIcon mode={id} />
            {/* Capitals sit high in their line box; a pixel down centres them by eye. */}
            <span className={cn("translate-y-px", viewWords === "always" ? null : compact ? "@max-[60rem]/canvas-head:sr-only" : "max-lg:sr-only")}>{VIEW_MODE_LABEL[id]}</span>
            {compact ? null : <span className="hidden font-mono text-micro opacity-70 xl:inline">{VIEW_KEY[id]}</span>}
          </span>
        ),
      }))}
      value={viewMode}
      onChange={setViewMode}
    />
  );
}
