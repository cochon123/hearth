"use client";

import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { splitStacksPlan } from "@/editor/canvas/fit-viewport";
import { useHiddenLayerIds } from "@/editor/canvas/layer-policy";
import { Button } from "@/components/ui/button";
import { PlanCanvas } from "@/editor/canvas/PlanCanvas";
import { BuildSheetView } from "@/editor/panels/BuildSheetView";
import { SaveErrorDialog } from "@/editor/panels/SaveErrorDialog";
import { Toolbar } from "@/editor/panels/Toolbar";
import { useExperienceStore } from "@/editor/experience/store";
import { useArrangement } from "@/shell/LayoutProvider";
import { useWords } from "@/words/use-words";
import { SAVE_ERROR_NOTICE, copySaveDetails, isQuietSaveError } from "@/editor/experience/save-error";
import { useEditorStore } from "@/editor/store";
import { LazyHouseCanvas } from "@/three/lazy";
import { LazyExploreView } from "@/explore/lazy";
import { useExploreStore } from "@/explore/store";
import { systemsSorted } from "@/systems/registry";
import { everyLayerHidden } from "@/systems/layer-visibility";
import { cn } from "@/lib/cn";
import type { ViewMode } from "@/editor/view-mode";
import { usePresence } from "@/explore/ui/use-presence";

export const CenterPane = memo(function CenterPane({ narrow }: { narrow: boolean }) {
  const activeSystemId = useEditorStore((s) => s.activeSystemId);
  const viewMode = useEditorStore((s) => s.viewMode);
  const houseId = useEditorStore((s) => s.model.id);
  const persistStatus = useEditorStore((s) => s.persistStatus);
  const persistMessage = useEditorStore((s) => s.persistMessage);
  const modelNotice = useEditorStore((s) => s.modelNotice);
  const clearModelNotice = useEditorStore((s) => s.clearModelNotice);
  const nativeSaveError = useExperienceStore((s) => s.nativeSaveError);
  const { planTools } = useArrangement();
  const w = useWords();
  const persistence = useExperienceStore((s) => s.persistence);
  const showSaveError =
    (nativeSaveError && !isQuietSaveError(nativeSaveError)) || persistStatus === "save-error";
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);

  const buildSheet = activeSystemId === "build-sheet";
  const exploring = !buildSheet && viewMode === "explore";
  const wantsPlan = !buildSheet && (viewMode === "plan" || viewMode === "split");
  const wantsThree = !buildSheet && (viewMode === "three" || viewMode === "split");
  const split = !buildSheet && viewMode === "split";
  // Stack the two halves only when that draws the plan larger.
  const panesRef = useRef<HTMLDivElement>(null);
  const stacked = useStackedSplit(panesRef, split) || narrow;

  // The 3D view is kept once it has been opened, so coming back to it is instant, and it draws nothing while it is away. The first time (and after a change of house) it needs a moment to draw
  // the house: until it has, the view that was on screen stays, and the new one comes in over it when it is ready (a view never opens onto the empty page).
  const [threeOpened, setThreeOpened] = useState(wantsThree);
  const [drawnFor, setDrawnFor] = useState<string | null>(null);
  if (wantsThree && !threeOpened) setThreeOpened(true);
  const threeDrawn = drawnFor === houseId;
  // The walkthrough is up once it has begun to prepare (it shows its own welcome, then the house).
  const exploreUp = useExploreStore((s) => s.status !== "idle");
  const waiting = (wantsThree && !threeDrawn) || (exploring && !exploreUp);
  const [seen, setSeen] = useState<ViewMode>(viewMode);
  const [held, setHeld] = useState<ViewMode | null>(null);
  if (seen !== viewMode) {
    setSeen(viewMode);
    setHeld(waiting && !buildSheet ? seen : null);
  } else if (held !== null && !waiting) {
    setHeld(null);
  }
  const wasPlan = held === "plan" || held === "split";
  const wasThree = held === "three" || held === "split";
  const showPlan = wantsPlan || wasPlan;
  const showThree = wantsThree ? threeDrawn : wasThree;
  const showExplore = exploring ? exploreUp : held === "explore";
  const planMounted = usePresence(showPlan, VIEW_FADE_MS);
  // A split view that gives way to the walkthrough keeps its two halves while they wait and fade, so neither is stretched across the pane on its way out.
  const keepSplit = usePresence(split || held === "split", VIEW_FADE_MS);
  const splitLayout = split || (keepSplit && exploring);

  return (
    <div className="relative h-full min-h-0 min-w-0 flex-1" data-hearth-canvas data-hearth-explore={exploring ? "" : undefined}>
      <RetainedExploreView key={houseId} active={exploring} shown={showExplore} />
      {buildSheet ? <BuildSheetView /> : (
        <div
          ref={panesRef}
          className={cn(
            "absolute inset-0",
            splitLayout && (stacked ? "grid grid-rows-2" : "grid grid-cols-2"),
          )}
        >
          {planMounted ? (
            <ViewPane shown={showPlan} inGrid={splitLayout}>
              <PlanCanvas />
              {planTools ? (
                <div key={activeSystemId} className="duration-(--duration-fast) ease-[var(--ease-smooth-out)] animate-in fade-in-0">
                  <Toolbar low={narrow} />
                </div>
              ) : null}
            </ViewPane>
          ) : null}
          {threeOpened ? (
            <ViewPane
              shown={showThree}
              inGrid={splitLayout}
              className={cn(splitLayout && "border-border/70", splitLayout && !stacked && "border-l", splitLayout && stacked && "border-t")}
            >
              <LazyHouseCanvas key={houseId} active={wantsThree || showThree} onDrawn={() => setDrawnFor(houseId)} />
            </ViewPane>
          ) : null}
          <HiddenLayersNotice />
        </div>
      )}
      {showSaveError ? (
        <SaveError
          native={Boolean(nativeSaveError)}
          persistence={persistence}
          message={nativeSaveError ?? persistMessage}
          onOpen={() => setSaveDialogOpen(true)}
        />
      ) : null}
      {modelNotice ? (
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={clearModelNotice}
          data-hearth-model-notice
          className="absolute top-4 left-4 z-20 h-auto max-w-sm py-1 text-left text-xs whitespace-normal"
        >
          {modelNotice} <span className="underline underline-offset-2">{w.t("shell:house.dismiss")}</span>
        </Button>
      ) : null}
      <SaveErrorDialog open={saveDialogOpen} onOpenChange={setSaveDialogOpen} />
    </div>
  );
});

/**
 * Weighs the pane and the house's own shape. Re-judged on resize, a level or
 * house switch, and when a turn settles — never mid-turn, so the halves do
 * not swap while the house is still growing.
 */
function useStackedSplit(ref: RefObject<HTMLDivElement | null>, split: boolean): boolean {
  const [stacked, setStacked] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!split || !el || typeof ResizeObserver === "undefined") return;
    const apply = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const s = useEditorStore.getState();
      setStacked(splitStacksPlan(s.model, width, height, s.activeLevelId));
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    const unsubscribe = useEditorStore.subscribe((s, prev) => {
      if (s.drawing) return;
      if (
        s.model.id !== prev.model.id ||
        s.activeLevelId !== prev.activeLevelId ||
        (prev.drawing && !s.drawing)
      ) {
        apply();
      }
    });
    return () => {
      observer.disconnect();
      unsubscribe();
    };
  }, [ref, split]);
  return split && stacked;
}

const SYSTEM_IDS = systemsSorted().map((sys) => sys.id);

/** With every layer switched off the house looks empty; say so and offer the way back. */
function HiddenLayersNotice() {
  const hiddenLayers = useHiddenLayerIds();
  const allHidden = everyLayerHidden(SYSTEM_IDS, hiddenLayers);
  const showAllSystems = useEditorStore((s) => s.showAllSystems);
  const w = useWords();
  if (!allHidden) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg border border-border/70 bg-background/90 px-3 py-2 text-sm text-muted-foreground shadow-sm backdrop-blur">
        {w.t("shell:layers.allHidden")}
        <Button size="sm" variant="secondary" onClick={showAllSystems}>
          {w.t("shell:layers.showAll")}
        </Button>
      </div>
    </div>
  );
}

/** How long a view that is leaving stays on screen under the one coming in: the fast token, as the switcher's pill takes. */
const VIEW_FADE_MS = 300;

/**
 * One view of the house in the pane. A view that comes in fades in over the one that is leaving, which stays as it was until the new one is whole; once it is, the old one goes (it is put away
 * after the fade, out of reach of the pointer, the keyboard and a screen reader).
 */
function ViewPane({ shown, inGrid, className, children }: { shown: boolean; inGrid: boolean; className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "min-h-0 min-w-0 bg-background",
        inGrid ? "relative h-full" : "absolute inset-0",
        shown
          ? "visible z-10 transition-none animate-in fade-in-0 duration-(--duration-fast) ease-[var(--ease-smooth-out)]"
          : "invisible [transition-duration:0s] [transition-property:visibility] delay-(--duration-fast)",
        className,
      )}
      inert={!shown}
      aria-hidden={!shown}
      data-hearth-view-pane={shown ? "shown" : "away"}
    >
      {children}
    </div>
  );
}

/** Keep the renderer and its GPU resources until this house is closed. */
function RetainedExploreView({ active, shown }: { active: boolean; shown: boolean }) {
  const failed = useExploreStore((s) => s.status === "error");
  // The AI can ask for pictures before the person has been inside: prepare it out of sight.
  const outOfSight = useExploreStore((s) => s.outOfSight);
  const wanted = active || (outOfSight && !failed);
  const [opened, setOpened] = useState(wanted);
  // Retention outlives the visit, so it is state; it settles after render
  // (the first frame already shows the scene through `wanted`).
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Retain or release once per entry, exit, or failure; never during render.
    if (wanted) setOpened(true);
    // Leaving a failed visit still allows the next entry to retry preparation.
    else if (failed) setOpened(false);
  }, [wanted, failed]);
  if (!wanted && (!opened || failed)) return null;
  return (
    <div
      className={cn(
        "absolute inset-0",
        shown
          ? "visible z-10 transition-none animate-in fade-in-0 duration-(--duration-fast) ease-[var(--ease-smooth-out)]"
          : "invisible [transition-duration:0s] [transition-property:visibility] delay-(--duration-fast)",
      )}
      inert={!active}
      aria-hidden={!active}
      data-hearth-explore-pane={shown ? "shown" : "away"}
    >
      <LazyExploreView active={active} />
    </div>
  );
}

function SaveError({
  native,
  persistence,
  message,
  onOpen,
}: {
  native: boolean;
  persistence: "desktop" | "browser";
  message?: string | null;
  onOpen: () => void;
}) {
  const w = useWords();
  useEffect(() => {
    if (native && message) copySaveDetails(message);
  }, [native, message]);
  const copy = native
    ? SAVE_ERROR_NOTICE
    : persistence === "desktop"
      ? w.t("shell:save.backupFailed")
      : w.t("shell:save.browserFailed");
  return (
    <Button
      type="button"
      variant="destructive"
      size="sm"
      onClick={onOpen}
      title={w.t("shell:save.whatToDo")}
      data-hearth-save-error-banner
      className="absolute top-4 right-4 z-20 h-auto max-w-sm border-destructive/40 py-1 text-left text-xs whitespace-normal"
    >
      {copy} <span className="underline underline-offset-2">{w.t("shell:save.options")}</span>
    </Button>
  );
}
