"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Expand, Minimize2, Redo2, Undo2 } from "lucide-react";
import { CenterPane } from "@/editor/canvas/CenterPane";
import { InspectorPanel } from "@/editor/panels/InspectorPanel";
import { FindingsSummary } from "@/shell/parts/FindingsSummary";
import { PlanCheck } from "@/shell/parts/PlanCheck";
import { useArrangement } from "@/shell/LayoutProvider";
import { useWords } from "@/words/use-words";
import { canRedo, canUndo, redoLabel, undoLabel, useEditorStore } from "@/editor/store";
import { formatMm } from "@/core/geometry/units";
import { storeyTags } from "@/explore/build/entrance";
import { systemsSorted } from "@/systems/registry";
import { ALWAYS_SHOWN_SYSTEM_IDS } from "@/systems/layer-visibility";
import { systemAccent, systemAccentFill } from "@/systems/accents";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ViewModeSegment } from "./ViewModeSegment";
import { usePanelStore } from "./panel-store";
import { TOGGLE_CANVAS_FULLSCREEN_EVENT } from "./events";
import { noteViewPressed, noteViewTouched } from "@/editor/view-hold";
import { viewModelOf } from "@/editor/view-line";
import { FloorsChip } from "./FloorsChip";
import { Reveal } from "./Reveal";
import { trackInputModality } from "./input-modality";

trackInputModality();

export const CanvasPanel = memo(function CanvasPanel({
  narrow,
  turnInProgress,
  onBack,
}: {
  narrow: boolean;
  turnInProgress?: boolean;
  /** On a phone the house fills the screen; this is the way back to the chat. */
  onBack?: () => void;
}) {
  const arrangement = useArrangement();
  const w = useWords();
  const inspectorOpen = useEditorStore((s) => s.inspectorOpen);
  const closeInspector = useEditorStore((s) => s.closeInspector);
  // A part the arrangement leaves out does not exist here, whatever was open in the layout before.
  useEffect(() => {
    if (arrangement.inspector || !inspectorOpen) return;
    closeInspector();
  }, [arrangement.inspector, inspectorOpen, closeInspector]);
  const canvasExpanded = usePanelStore((s) => {
    const slice = s.byProjectId[s.activeProjectId];
    return slice?.canvasExpanded ?? false;
  });
  const toggleCanvasExpanded = usePanelStore((s) => s.toggleCanvasExpanded);
  const setCanvasExpanded = usePanelStore((s) => s.setCanvasExpanded);
  const requestFit = useEditorStore((s) => s.requestFit);
  const agentFocus = useEditorStore((s) => s.agentFocus);
  // In the walkthrough the floors are changed with the map and the stairs, and the layers are not on offer: the bar keeps the views, undo and the bigger view.
  const walking = useEditorStore((s) => s.viewMode === "explore" && s.activeSystemId !== "build-sheet");
  const panelRef = useRef<HTMLElement>(null);
  const filling = canvasExpanded;

  const toggleFill = useCallback(() => {
    if (canvasExpanded) setCanvasExpanded(false);
    else toggleCanvasExpanded();
  }, [canvasExpanded, setCanvasExpanded, toggleCanvasExpanded]);

  useEffect(() => {
    const onToggle = () => {
      toggleFill();
    };
    window.addEventListener(TOGGLE_CANVAS_FULLSCREEN_EVENT, onToggle);
    return () => window.removeEventListener(TOGGLE_CANVAS_FULLSCREEN_EVENT, onToggle);
  }, [toggleFill]);

  useEffect(() => {
    if (agentFocus) return;
    const frame = window.requestAnimationFrame(() => {
      if (useEditorStore.getState().agentFocus) return;
      requestFit();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [agentFocus, requestFit]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    // The walkthrough looks and walks with the pointer captured, so keys and
    // mouse moves then count too, wherever they land.
    const captured = () => {
      const locked = document.pointerLockElement;
      return locked instanceof Node && panel.contains(locked);
    };
    const inside = (event: Event) => event.target instanceof Node && panel.contains(event.target);
    const touch = () => noteViewTouched();
    // A finger held on the walking stick sends nothing, yet is still looking.
    const down = new Set<number>();
    const stop = new AbortController();
    const listen = { capture: true, passive: true, signal: stop.signal };
    panel.addEventListener("pointerdown", (event) => {
      down.add(event.pointerId);
      noteViewPressed(event.pointerId, true);
    }, listen);
    const release = (event: PointerEvent) => {
      if (!down.delete(event.pointerId)) return;
      noteViewPressed(event.pointerId, false);
    };
    window.addEventListener("pointerup", release, listen);
    window.addEventListener("pointercancel", release, listen);
    panel.addEventListener("wheel", touch, listen);
    panel.addEventListener("touchmove", touch, listen);
    window.addEventListener("keydown", (event) => {
      if (inside(event) || captured()) touch();
    }, listen);
    // Dragging, and looking with the pointer captured, keep the view theirs for as long as they last.
    window.addEventListener("mousemove", (event) => {
      if (captured() || (event.buttons !== 0 && inside(event))) touch();
    }, listen);
    return () => {
      stop.abort();
      for (const id of down) noteViewPressed(id, false);
    };
  }, []);

  return (
    <section
      ref={panelRef}
      className="relative flex h-full min-h-0 min-w-0 flex-col bg-background"
      data-hearth-canvas-panel
      data-hearth-narrow={narrow ? "" : undefined}
      data-hearth-canvas-fullscreen={filling ? "true" : "false"}
      style={{ viewTransitionName: "hearth-canvas" }}
    >
      {turnInProgress ? (
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 canvas-working"
          data-hearth-turn-progress
          aria-hidden
        />
      ) : null}
      <header
        className={cn(
          "@container/canvas-head flex shrink-0 items-center gap-1.5 border-b border-border/80 px-2 py-1",
          // One row of one height in every view, never two with a gap between: the view words fold to icons first; where the floors and the layers still do not fit (the docked minimum) they
          // become the one floors button, as on a phone, where it floats over the house instead. Only a header far narrower than any window gives lets itself wrap.
          "flex-nowrap @max-[26rem]/canvas-head:flex-wrap",
          narrow ? "min-h-touch" : "min-h-10",
        )}
      >
        {onBack ? (
          <Button type="button" variant="quiet" size="sm" onClick={onBack} aria-label={w.t("shell:house.backToChat")} data-hearth-sheet-back>
            <ChevronLeft />
            {w.t("shell:house.chat")}
          </Button>
        ) : null}
        <ViewModeSegment compact />
        {narrow ? null : (
          <>
            <Reveal shown={!walking} className={FOLD_FLOORS_HIDE}><HeaderLevels /></Reveal>
            <Reveal shown={!walking} className={FOLD_FLOORS_SHOW}><FloorsChip layers={arrangement.layerStrip ? <SystemsStrip /> : undefined} /></Reveal>
          </>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {arrangement.layerStrip && !narrow ? <Reveal shown={!walking} away="-ml-0.5" className={FOLD_FLOORS_HIDE}><SystemsStrip /></Reveal> : null}
          {narrow ? null : <CanvasHistoryButtons />}
          {!narrow ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="quiet"
                  size="icon-sm"
                  onClick={() => toggleFill()}
                  label={filling ? w.t("shell:house.restore") : w.t("shell:house.expand")}
                  familiar
                  data-hearth-canvas-expand
                >
                  {filling ? <Minimize2 className="size-3.5" /> : <Expand className="size-3.5" />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={6}>{filling ? w.t("shell:house.restore") : w.t("shell:house.expand")}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      </header>
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <CenterPane narrow={narrow} />
        {narrow && !walking ? (
          <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex items-start justify-between gap-2">
            <div className="pointer-events-auto flex min-w-0">
              <FloorsChip layers={arrangement.layerStrip ? <SystemsStrip /> : undefined} />
            </div>
            <div className="pointer-events-auto flex shrink-0 items-center gap-0.5 rounded-full border border-border/70 bg-background/85 p-0.5 backdrop-blur-sm">
              <CanvasHistoryButtons />
            </div>
          </div>
        ) : null}
        {arrangement.inspector && inspectorOpen ? <InspectorPanel /> : null}
      </div>
      {arrangement.planCheck === "plan-check" ? <PlanCheck /> : arrangement.planCheck === "findings-summary" ? <FindingsSummary /> : null}
    </section>
  );
});

/** Under this header width the floors tabs and the layer switches fold into the floors button; above it the other way round. Container queries on the header, so a docked and an expanded house agree. */
const FOLD_FLOORS_HIDE = "min-w-0 @max-[42rem]/canvas-head:hidden";
const FOLD_FLOORS_SHOW = "hidden min-w-0 @max-[42rem]/canvas-head:grid";

function CanvasHistoryButtons() {
  const canUndoNow = useEditorStore((s) => canUndo(s.history));
  const canRedoNow = useEditorStore((s) => canRedo(s.history));
  const undoName = useEditorStore((s) => undoLabel(s.history));
  const redoName = useEditorStore((s) => redoLabel(s.history));
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const w = useWords();
  const undoWords = undoName ? w.t("shell:house.undoNamed", { name: undoName }) : w.t("shell:house.undo");
  const redoWords = redoName ? w.t("shell:house.redoNamed", { name: redoName }) : w.t("shell:house.redo");
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="quiet"
            size="icon-sm"
            disabled={!canUndoNow}
            onClick={undo}
            label={undoWords}
            familiar
          >
            <Undo2 className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>{undoWords}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="quiet"
            size="icon-sm"
            disabled={!canRedoNow}
            onClick={redo}
            label={redoWords}
            familiar
          >
            <Redo2 className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>{redoWords}</TooltipContent>
      </Tooltip>
    </>
  );
}

export function HeaderLevels() {
  const model = useEditorStore(viewModelOf);
  const levels = model.levels;
  const tags = useMemo(() => storeyTags(model), [model]);
  const active = useEditorStore((s) => s.activeLevelId);
  const setLevel = useEditorStore((s) => s.setLevel);
  const viewMode = useEditorStore((s) => s.viewMode);
  const showAllLevels = useEditorStore((s) => s.showAllLevels);
  const setShowAllLevels = useEditorStore((s) => s.setShowAllLevels);
  const w = useWords();
  const sorted = [...levels].sort((a, b) => a.order - b.order);
  const showAllTab = viewMode !== "plan" && sorted.length > 1;
  // Long "Level 1 · Grand Lobby" tabs overflow and force a scrollbar.
  // Past 3 storeys switch to compact labels: B1, G, 1, 2…
  const compact = sorted.length > 3;
  const barRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());
  // The pill tracks the All tab when the whole house is shown, else the level.
  const pillKey = showAllTab && showAllLevels ? "__all" : active;
  // The resize observer below outlives a render, so it reads the floor under the pill from here, not from the render that set it up.
  const pillKeyRef = useRef(pillKey);
  // (set before the layout effects below, which run in this order, read it)
  useLayoutEffect(() => {
    pillKeyRef.current = pillKey;
  });
  const signature = `${viewMode}|${sorted.map((l) => l.id).join(",")}|${compact ? 1 : 0}|${showAllTab ? 1 : 0}`;

  const placePill = (animate: boolean) => {
    const bar = barRef.current;
    const pill = pillRef.current;
    if (!bar || !pill) return;
    const tab = tabRefs.current.get(pillKeyRef.current);
    if (!tab || !tab.isConnected) return;
    const prev = pill.style.transition;
    if (!animate) pill.style.transition = "none";
    // offsetLeft is measured from the bar's padding edge — the same origin
    // an absolutely positioned pill with left: 0 uses — so no border
    // correction. Subtracting clientLeft shifts the pill left of the tab.
    pill.style.transform = `translateX(${tab.offsetLeft}px)`;
    pill.style.width = `${tab.offsetWidth}px`;
    if (!animate) {
      void pill.offsetWidth;
      pill.style.transition = prev;
    }
  };

  // Snap under the active tab on mount, resize, and structural changes, then
  // tween transform + width when the active tab changes.
  useLayoutEffect(() => {
    placePill(false);
    const bar = barRef.current;
    if (!bar || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => placePill(false));
    ro.observe(bar);
    // Tab widths shift as fonts settle (e.g. "B1" widening moves every tab
    // after it), so any tab resizing re-seats the pill.
    tabRefs.current.forEach((tab) => ro.observe(tab));
    const fonts = (document as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts) {
      fonts.ready.then(() => placePill(false)).catch(() => undefined);
    }
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  useLayoutEffect(() => {
    placePill(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pillKey, signature]);

  // Wheel scrolls the strip horizontally without showing a scrollbar.
  // Native vertical-wheel-to-horizontal needs a non-passive listener
  // (React onWheel is passive, so preventDefault would warn).
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 1) return;
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  // Black fade + arrow cue, shown only while the strip can scroll.
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);
  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      setCanScrollLeft(el.scrollLeft > 4);
      setCanScrollRight(max > 4 && el.scrollLeft < max - 4);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (ro) ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro?.disconnect();
    };
  }, [signature]);

  const scrollLevels = (dx: number) => {
    barRef.current?.scrollBy({ left: dx, behavior: "smooth" });
  };

  return (
    <div className="relative min-w-0 max-w-full">
    <div
      ref={barRef}
      data-hearth-level-strip
      data-compact={compact ? "true" : "false"}
      style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
      className="relative flex w-max min-w-0 max-w-full items-center overflow-x-auto overflow-y-hidden rounded-full border border-border/80 bg-background/60 p-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <span
        ref={pillRef}
        aria-hidden
        className="absolute inset-y-0.5 left-0 w-0 rounded-full bg-select/15 transition-[transform,width] duration-(--duration-fast) ease-[var(--ease-smooth-out)] will-change-transform"
      />
      {sorted.length > 1 ? (
        <Reveal shown={showAllTab} away="-mr-0" className="shrink-0">
          <Button
            type="button"
            variant="tab"
            size="tab"
            ref={(el) => {
              if (el) tabRefs.current.set("__all", el);
              else tabRefs.current.delete("__all");
            }}
            onClick={() => setShowAllLevels(true)}
            className={cn("shrink-0 font-bold", showAllLevels && "text-select hover:text-select")}
            title={w.t("shell:floors.showEvery")}
            aria-pressed={showAllLevels}
          >
            <span className="translate-y-px">{w.t("shell:floors.all")}</span>
          </Button>
        </Reveal>
      ) : null}
      {sorted.map((level) => {
        const on = (viewMode === "plan" || !showAllLevels) && level.id === active;
        const label = compact ? (tags.get(level.id) ?? level.name) : level.name;
        return (
          <Button
            key={level.id}
            ref={(el) => {
              if (el) tabRefs.current.set(level.id, el);
              else tabRefs.current.delete(level.id);
            }}
            type="button"
            variant="tab"
            size="tab"
            onClick={() => setLevel(level.id)}
            className={cn(
              "shrink-0",
              compact && label.length === 1 && "w-7 justify-center px-0 tabular-nums",
              on && "text-select hover:text-select",
            )}
            title={w.t("shell:floors.title", { name: level.name, level: formatMm(level.elevationMm) })}
            aria-label={label === level.name ? level.name : w.t("shell:floors.tagged", { tag: label, name: level.name })}
            aria-pressed={on}
          >
            <span className={cn("block max-w-28 translate-y-px truncate", compact && "text-center")}>{label}</span>
          </Button>
        );
      })}
    </div>
    {canScrollLeft ? (
      <>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-px left-px w-7 rounded-l-[5px] bg-gradient-to-r from-background via-background/70 to-transparent"
        />
        <Button
          type="button"
          size="icon-xs"
          label={w.t("shell:floors.scrollLeft")}
          familiar
          onClick={() => scrollLevels(-120)}
          className="absolute inset-y-0 left-1 my-auto rounded-full bg-select text-select-foreground shadow-sm hover:bg-select/90"
        >
          <ChevronLeft />
        </Button>
      </>
    ) : null}
    {canScrollRight ? (
      <>
        <div
          aria-hidden
          className="pointer-events-none absolute inset-y-px right-px w-7 rounded-r-[5px] bg-gradient-to-l from-background via-background/70 to-transparent"
        />
        <Button
          type="button"
          size="icon-xs"
          label={w.t("shell:floors.scrollRight")}
          familiar
          onClick={() => scrollLevels(120)}
          className="absolute inset-y-0 right-1 my-auto rounded-full bg-select text-select-foreground shadow-sm hover:bg-select/90"
        >
          <ChevronRight />
        </Button>
      </>
    ) : null}
    </div>
  );
}

export function SystemsStrip() {
  const hiddenSystemIds = useEditorStore((s) => s.hiddenSystemIds);
  const toggleSystemVisibility = useEditorStore((s) => s.toggleSystemVisibility);
  const systems = systemsSorted().filter((sys) => !ALWAYS_SHOWN_SYSTEM_IDS.includes(sys.id));
  const w = useWords();

  return (
    <nav className="flex items-center gap-0.5" aria-label={w.t("shell:layers.label")}>
      {systems.map((sys) => {
        const Icon = sys.icon;
        const hidden = hiddenSystemIds.includes(sys.id);
        const accent = systemAccent(sys.id);
        return (
          <Tooltip key={sys.id}>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="quiet"
                size="icon-sm"
                onClick={() => toggleSystemVisibility(sys.id)}
                className={cn(hidden && "text-muted-foreground/40")}
                style={
                  hidden ? undefined : { backgroundColor: systemAccentFill(sys.id, 0.2), color: accent }
                }
                label={sys.label}
                aria-pressed={!hidden}
              >
                <Icon className="size-3.5" style={hidden ? undefined : { color: accent }} />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={6}>{hidden ? w.t("shell:layers.show", { layer: sys.label }) : w.t("shell:layers.hide", { layer: sys.label })}</TooltipContent>
          </Tooltip>
        );
      })}
    </nav>
  );
}
