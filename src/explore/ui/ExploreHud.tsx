"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useExploreStore } from "../store";
import { ArrivalTitle } from "./ArrivalTitle";
import { ClearViewReminder } from "./ClearViewReminder";
import { FirstVisitHint } from "./Hint";
import { Panel } from "@/components/ui/panel";
import { Minimap } from "./Minimap";
import { PanelsDock } from "./PanelsDock";
import { PreparingScreen } from "./PreparingScreen";
import { SelectionCard } from "./SelectionCard";
import { ViewControls } from "./ViewControls";
import { useArrival } from "./use-arrival";
import { WalkthroughNotePrompt } from "./WalkthroughNotePrompt";
import { WalkthroughToolHint } from "./WalkthroughToolHint";
import { useExploreKeys } from "./use-explore-keys";
import { WalkStickLive, WalkStickRest } from "./WalkStick";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import { selectMinimapOpen, useExploreUiStore } from "./ui-store";

/** Below this the controls shrink to icons and the panels become a sheet. */
const NARROW_PX = 640;
/** A phone on its side: wide enough, but too short for the corner map and the labelled bar. */
const SHORT_PX = 480;
/** Below this there is no room beside the map for the selection card to sit in the middle. */
const COMPACT_PX = 1000;

function useSize() {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setSize({ width: el.clientWidth, height: el.clientHeight });
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const width = Math.round(entry.contentRect.width);
      const height = Math.round(entry.contentRect.height);
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, size] as const;
}

/**
 * The interface over the walkthrough: calm, nearly invisible, never in the way
 * of dragging the view. The layer itself ignores the pointer; only the
 * controls on it take it. Arriving, entering a room and clearing the screen
 * are the three moments it makes something of.
 */
export function ExploreHud() {
  const status = useExploreStore((s) => s.status);
  const [ref, { width, height }] = useSize();
  const narrow = width > 0 && (width < NARROW_PX || (height > 0 && height < SHORT_PX));
  const compact = width > 0 && width < COMPACT_PX;
  const ready = status === "ready";
  const reduced = usePrefersReducedMotion();
  const { stage, arriving, controlsVisible } = useArrival(ready, reduced);
  // A phone has no key to bring hidden controls back: there they always show.
  const clearView = useExploreUiStore((s) => s.clearView) && !narrow;
  const setNarrow = useExploreUiStore((s) => s.setNarrow);
  const setView = useExploreUiStore((s) => s.setView);
  const { leaveArmed } = useExploreKeys(ready);
  const showControls = controlsVisible && !clearView;

  useEffect(() => setNarrow(narrow), [narrow, setNarrow]);
  useEffect(() => {
    if (narrow) useExploreUiStore.getState().setClearView(false);
  }, [narrow]);
  useEffect(() => setView(width, height), [width, height, setView]);

  // Each visit starts with the controls showing.
  useEffect(() => {
    if (!ready) useExploreUiStore.getState().setClearView(false);
  }, [ready]);
  useEffect(() => () => useExploreUiStore.getState().setClearView(false), []);

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const handles = window as unknown as { __HEARTH_EXPLORE_STORE__?: typeof useExploreStore; __HEARTH_EXPLORE_UI__?: typeof useExploreUiStore };
    handles.__HEARTH_EXPLORE_STORE__ = useExploreStore;
    handles.__HEARTH_EXPLORE_UI__ = useExploreUiStore;
  }, []);

  return (
    <div ref={ref} data-hearth-explore-hud className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {ready ? (
        <>
          <div
            inert={!showControls}
            data-hearth-explore-controls={showControls ? "shown" : "hidden"}
            className={cn(
              // Clear of a phone's notch and home bar when the walkthrough fills the screen.
              "absolute top-[env(safe-area-inset-top)] right-[env(safe-area-inset-right)] bottom-[env(safe-area-inset-bottom)] left-[env(safe-area-inset-left)] transition-opacity ease-out motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-(--duration-very-slow)",
              showControls ? "opacity-100" : "opacity-0",
            )}
            style={{ transitionDuration: stage === "revealing" ? "900ms" : "350ms" }}
          >
            <WalkStickLive />
            <ReadyLayer narrow={narrow} compact={compact} visible={showControls} />
            <Crosshair />
          </div>
          <Shutter />
          {arriving ? <ArrivalTitle stage={stage} reduced={reduced} /> : null}
          <ClearViewReminder active={clearView} />
          {leaveArmed ? (
            <Panel
              as="p"
              variant="glass"
              role="status"
              className="absolute top-16 left-1/2 -translate-x-1/2 rounded-full px-3.5 py-1.5 text-ui whitespace-nowrap motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-(--duration-quick)"
            >
              Press Esc again to leave
            </Panel>
          ) : null}
        </>
      ) : null}
      <PreparingScreen />
    </div>
  );
}

/** A brief white flash over the view each time a picture is taken, so the person knows it was. */
function Shutter() {
  const count = useExploreUiStore((s) => s.shutter);
  const reduced = usePrefersReducedMotion();
  if (count === 0 || reduced) return null;
  return <div key={count} aria-hidden data-hearth-shutter className="pointer-events-none absolute inset-0 z-30 bg-white motion-safe:animate-out motion-safe:fade-out-0 motion-safe:duration-500 motion-safe:fill-mode-forwards" />;
}

/** A small ring and dot at the centre of the view while the mouse is captured: visible over a white wall and a dark room alike. */
function Crosshair() {
  const pointerLocked = useExploreStore((s) => s.pointerLocked);
  // With the tape out, the circle turns warm and fills once the first end is down.
  const measuring = useExploreStore((s) => s.tool === "measure");
  const started = useExploreStore((s) => s.measureFrom !== null);
  if (!pointerLocked) return null;
  return (
    <div
      data-hearth-explore-crosshair
      data-measuring={measuring ? (started ? "end" : "start") : undefined}
      aria-hidden="true"
      className="pointer-events-none absolute top-1/2 left-1/2 size-[18px] -translate-x-1/2 -translate-y-1/2 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-50 motion-safe:duration-(--duration-fast)"
    >
      <span className={cn("absolute inset-0 rounded-full border shadow-[0_0_0_1px_rgb(0_0_0/0.38),inset_0_0_0_1px_rgb(0_0_0/0.28)] transition-colors", measuring ? "border-amber-300" : "border-white/85")} />
      <span className={cn("absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full shadow-[0_0_0_1px_rgb(0_0_0/0.5),0_1px_5px_rgb(0_0_0/0.45)] transition-[width,height,background-color]", measuring ? "bg-amber-300" : "bg-white", measuring && started ? "size-[9px]" : "size-[3px]")} />
    </div>
  );
}

function ReadyLayer({ narrow, compact, visible }: { narrow: boolean; compact: boolean; visible: boolean }) {
  const picked = useExploreStore((s) => s.picked !== null);
  const idle = useExploreStore((s) => s.tool === "select" && !s.comparing);
  // The first-visit hint's clock only runs while the controls can be seen.
  const hint = <FirstVisitHint enabled={!picked && idle && visible} />;
  const mapOpen = useExploreUiStore(selectMinimapOpen);
  const tools = (
    <>
      <WalkthroughToolHint />
      <WalkthroughNotePrompt />
    </>
  );

  if (narrow) {
    return (
      <>
        <ViewControlsCorner narrow />
        <div className="absolute inset-x-3 bottom-3 flex flex-col items-stretch gap-2">
          {/* Keep the walking control at the right thumb, clear of the map. */}
          <div className="flex items-end justify-between gap-3">
            <Minimap />
            <WalkStickRest hidden={picked || mapOpen} />
          </div>
          <PanelsDock narrow />
          <div className="flex flex-col items-center gap-2">
            {tools}
            <SelectionCard />
            {hint}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <ViewControlsCorner narrow={false} />
      <div className="absolute top-16 right-4 bottom-4 flex w-72 flex-col items-end">
        <PanelsDock narrow={false} />
      </div>
      <div
        className={cn(
          "absolute bottom-4 left-4 flex flex-col items-start gap-2",
          // Cards keep to a readable width; the map keeps to the size its corner was dragged to.
          compact && "right-4 [&>*:not([data-hearth-minimap])]:max-w-[min(100%,28rem)]",
        )}
      >
        {compact ? (
          <>
            {tools}
            <SelectionCard />
            {hint}
          </>
        ) : null}
        <Minimap />
      </div>
      {/* Where the walking finger answers: the lower right of the view. */}
      <div className="absolute right-4 bottom-4">
        <WalkStickRest hidden={picked} />
      </div>
      {compact ? null : (
        <div className="absolute inset-x-0 bottom-4 flex flex-col items-center gap-2 px-[15rem]">
          {tools}
          <SelectionCard />
          {hint}
        </div>
      )}
    </>
  );
}

function ViewControlsCorner({ narrow }: { narrow: boolean }) {
  return (
    <div className={cn("absolute", narrow ? "top-3 right-3" : "top-4 right-4")}>
      <ViewControls narrow={narrow} />
    </div>
  );
}
