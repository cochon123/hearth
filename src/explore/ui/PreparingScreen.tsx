"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { useEditorStore } from "@/editor/store";
import { VIEW_MODE_LABEL } from "@/editor/view-mode";
import { useExploreStore } from "../store";
import { readVisit } from "@hearth/scene";
import { useCompiledHouse } from "@/editor/compiled-house";
import { viewModelOf } from "@/editor/view-line";
import {
  buildOpeningDrawing,
  drawingLevelId,
  inkSheet,
  openingsReveal,
  penTip,
  roomsReveal,
  wallReveal,
  type OpeningDrawing,
} from "./plan-drawing";
import { openingTips, useMoveHand } from "./how-to-move";
import { useLeaveExplore } from "./use-leave-explore";
import type { InkColors } from "./plan-ink";
import type { InkMessage } from "./plan-ink.worker";
import { useEased } from "./use-eased";
import { usePresence } from "./use-presence";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import { usePlatform } from "@/platform";

const FADE_MS = 520;
/** How quickly the drawing follows the real progress, per second; it hurries to finish once the house is ready. */
const FOLLOW_RATE = 3.2;
const FINISH_RATE = 10;

/** The plan's colours, as the Tailwind classes the SVG drawing uses. */
const INK: Record<keyof InkColors, string> = {
  wall: "color-mix(in oklab, var(--foreground) 80%, transparent)",
  room: "color-mix(in oklab, var(--foreground) 6%, transparent)",
  window: "color-mix(in oklab, var(--select) 70%, transparent)",
  paper: "var(--background)",
  pen: "var(--select)",
  halo: "color-mix(in oklab, var(--select) 20%, transparent)",
};

/** Drawing in a worker needs a canvas the page can hand over. */
function canInkOffPage(): boolean {
  return typeof Worker !== "undefined" && typeof HTMLCanvasElement !== "undefined" && "transferControlToOffscreen" in HTMLCanvasElement.prototype;
}

/** A sheet of drafting paper: a fine grid with a heavier line every fifth, fading out toward the edges. */
const SHEET: CSSProperties = {
  backgroundImage:
    "linear-gradient(var(--grid) 1px, transparent 1px), linear-gradient(90deg, var(--grid) 1px, transparent 1px), linear-gradient(var(--grid-major) 1px, transparent 1px), linear-gradient(90deg, var(--grid-major) 1px, transparent 1px)",
  backgroundSize: "24px 24px, 24px 24px, 120px 120px, 120px 120px",
  backgroundPosition: "center",
  maskImage: "radial-gradient(72% 68% at 50% 46%, black 25%, transparent 100%)",
};

/** Full-pane welcome while the house is being made ready; calm message if it could not be. */
export function PreparingScreen() {
  const status = useExploreStore((s) => s.status);
  const waiting = status === "idle" || status === "preparing";
  const failed = status === "error";
  const mounted = usePresence(waiting || failed, FADE_MS);
  if (!mounted) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy={waiting}
      data-hearth-explore-preparing
      className={cn(
        "pointer-events-auto absolute inset-0 z-30 flex flex-col items-center justify-center overflow-hidden bg-background px-6 text-center transition-opacity ease-out",
        waiting || failed ? "opacity-100" : "opacity-0",
      )}
      style={{ transitionDuration: `${FADE_MS}ms` }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_50%_42%,color-mix(in_oklch,var(--foreground)_5%,transparent),transparent_70%)]"
      />
      <div
        aria-hidden
        style={SHEET}
        className="pointer-events-none absolute inset-0 [--grid-major:color-mix(in_oklch,var(--foreground)_8%,transparent)] [--grid:color-mix(in_oklch,var(--foreground)_4%,transparent)] dark:[--grid-major:color-mix(in_oklch,var(--select)_20%,transparent)] dark:[--grid:color-mix(in_oklch,var(--select)_9%,transparent)]"
      />
      {failed ? <FailedContent /> : <WaitingContent />}
    </div>
  );
}

function WaitingContent() {
  const model = useEditorStore(viewModelOf);
  const name = model.name;
  const compiled = useCompiledHouse(model, true, { keepPrevious: false });
  const activeLevelId = useEditorStore((s) => s.activeLevelId);
  const progress = useExploreStore((s) => s.progress);
  const ready = useExploreStore((s) => s.status) === "ready";
  const reduced = usePrefersReducedMotion();
  const drawing = useMemo(() => {
    // the plan is drawn from the compiler's building, as soon as it is made (a moment after the house is opened)
    if (!compiled) return null;
    const visit = readVisit(compiled);
    const levelId = drawingLevelId(visit, model.settings?.site, activeLevelId);
    const built = levelId ? buildOpeningDrawing(visit, levelId) : null;
    return built?.plan.viewBox ? built : null;
  }, [compiled, model.settings?.site, activeLevelId]);
  const [offPage, setOffPage] = useState(canInkOffPage);
  const inkFailed = useCallback(() => setOffPage(false), []);
  const inked = useEased(ready ? 1 : progress.fraction, ready ? FINISH_RATE : FOLLOW_RATE, !reduced && !offPage);
  const hand = useMoveHand();
  const { touchpadPinch } = usePlatform().input;
  const tips = useMemo(() => openingTips(hand, touchpadPinch), [hand, touchpadPinch]);
  const { back, leave } = useLeaveExplore();
  const [tip, setTip] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTip((n) => n + 1), 3600);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <>
      <div className="relative flex w-full max-w-xl flex-col items-center gap-6">
        <div className="flex flex-col items-center gap-2">
          <p className="text-fine tracking-[0.2em] text-muted-foreground uppercase">Opening the house</p>
          <h2 className="text-balance text-3xl font-light tracking-tight">{name || "Your house"}</h2>
        </div>
        <div
          role="progressbar"
          aria-label="Getting the house ready"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.fraction * 100)}
          className="flex w-full flex-col items-center"
        >
          {drawing && offPage && !reduced ? (
            <InkedPlan drawing={drawing} target={progress.fraction} ready={ready} onFail={inkFailed} />
          ) : drawing ? (
            <PlanSheet drawing={drawing} progress={inked} />
          ) : (
            <div className="h-px w-56 overflow-hidden rounded-full bg-foreground/15">
              <div
                className="h-full origin-left bg-foreground/70 transition-transform duration-(--duration-slow) ease-[var(--ease-smooth-out)]"
                style={{ transform: `scaleX(${Math.max(0.04, progress.fraction)})` }}
              />
            </div>
          )}
        </div>
        <p className="h-4 text-xs text-muted-foreground">{progress.label || "Getting things ready"}</p>
        <p
          key={tip}
          className="h-5 text-sm text-foreground/60 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-bottom-1 motion-safe:duration-(--duration-very-slow)"
        >
          {tips[tip % tips.length]}
        </p>
      </div>
      <Button type="button" variant="ghost" size="sm" className="absolute bottom-8 text-muted-foreground" onClick={leave}>
        Back to {VIEW_MODE_LABEL[back]}
      </Button>
    </>
  );
}

function sheetSize(drawing: OpeningDrawing): CSSProperties {
  const [, , w, h] = drawing.plan.viewBox!;
  return { width: `min(100%, 38rem, calc(38vh * ${(w / h).toFixed(3)}))`, aspectRatio: `${w} / ${h}` };
}

/**
 * The ground plan inked by a worker. Building the house keeps the page busy in
 * long stretches; a worker's canvas reaches the screen without the page, so the
 * pen keeps gliding through them.
 */
function InkedPlan({ drawing, target, ready, onFail }: { drawing: OpeningDrawing; target: number; ready: boolean; onFail: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const worker = useRef<Worker | null>(null);
  const sheet = useMemo(() => inkSheet(drawing), [drawing]);

  // A canvas can be handed over only once, so it is made here rather than rendered.
  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const canvas = document.createElement("canvas");
    canvas.className = "block size-full";
    root.append(canvas);
    let ink: Worker;
    try {
      const offscreen = canvas.transferControlToOffscreen();
      ink = new Worker(new URL("./plan-ink.worker.ts", import.meta.url), { type: "module" });
      ink.postMessage({ type: "canvas", canvas: offscreen } satisfies InkMessage, [offscreen]);
    } catch {
      canvas.remove();
      onFail();
      return;
    }
    ink.onerror = onFail;
    worker.current = ink;
    const resize = () => {
      const scale = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(canvas.clientWidth * scale));
      const height = Math.max(1, Math.round(canvas.clientHeight * scale));
      ink.postMessage({ type: "size", width, height } satisfies InkMessage);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    return () => {
      observer.disconnect();
      ink.terminate();
      worker.current = null;
      canvas.remove();
    };
  }, [onFail]);

  // The worker cannot see the page's theme; it is told the colours, again whenever the theme flips.
  useEffect(() => {
    const root = host.current;
    if (!root) return;
    const send = () => worker.current?.postMessage({ type: "sheet", sheet, colors: resolveInk(root) } satisfies InkMessage);
    send();
    const observer = new MutationObserver(send);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
    return () => observer.disconnect();
  }, [sheet]);

  useEffect(() => {
    worker.current?.postMessage({ type: "progress", target, ready } satisfies InkMessage);
  }, [target, ready]);

  return <div ref={host} aria-hidden className="block" style={sheetSize(drawing)} />;
}

function resolveInk(root: HTMLElement): InkColors {
  const probe = document.createElement("span");
  root.append(probe);
  const colors = {} as InkColors;
  for (const key of Object.keys(INK) as (keyof InkColors)[]) {
    probe.style.color = INK[key];
    colors[key] = getComputedStyle(probe).color;
  }
  probe.remove();
  return colors;
}

/** The ground plan, inked in as `progress` rises: walls first, then doors and windows, then the rooms take their tint. */
function PlanSheet({ drawing, progress }: { drawing: OpeningDrawing; progress: number }) {
  const { plan, walls } = drawing;
  const [x, y, w, h] = plan.viewBox!;
  const tip = penTip(walls, progress);
  const openings = openingsReveal(progress);
  const rooms = roomsReveal(progress);
  return (
    <svg
      aria-hidden
      viewBox={`${x} ${y} ${w} ${h}`}
      preserveAspectRatio="xMidYMid meet"
      className="block h-auto"
      style={sheetSize(drawing)}
    >
      <g style={{ opacity: rooms }}>
        {plan.rooms.map((room) => (
          <polygon key={room.id} points={room.points} className="fill-foreground/[0.06]" />
        ))}
      </g>
      <g>
        {walls.map((wall, i) => {
          const t = wallReveal(wall, progress);
          return (
            <line
              key={i}
              x1={wall.a.x}
              y1={wall.a.y}
              x2={wall.b.x}
              y2={wall.b.y}
              pathLength={1}
              strokeDasharray={1}
              strokeDashoffset={1 - t}
              strokeWidth={wall.widthMm}
              strokeLinecap="square"
              opacity={t > 0 ? 1 : 0}
              className="stroke-foreground/80"
            />
          );
        })}
      </g>
      <g style={{ opacity: openings }}>
        {plan.openings.map((opening, i) => (
          <g key={i}>
            <line
              x1={opening.a.x}
              y1={opening.a.y}
              x2={opening.b.x}
              y2={opening.b.y}
              strokeWidth={opening.widthMm + 20}
              className={opening.kind === "door" ? "stroke-background" : "stroke-select/70"}
            />
            {opening.kind === "window" ? (
              <line
                x1={opening.a.x}
                y1={opening.a.y}
                x2={opening.b.x}
                y2={opening.b.y}
                strokeWidth={opening.widthMm * 0.28}
                className="stroke-background"
              />
            ) : null}
          </g>
        ))}
      </g>
      {tip && progress < 0.995 ? (
        <g transform={`translate(${tip.x} ${tip.y})`}>
          <circle r={w * 0.016} className="fill-select/20" />
          <circle r={w * 0.0065} className="fill-select" />
        </g>
      ) : null}
    </svg>
  );
}

function FailedContent() {
  const { back, leave } = useLeaveExplore();
  const retry = () => {
    const editor = useEditorStore.getState();
    useExploreStore.getState().resetVisit();
    editor.setViewMode(back);
    window.requestAnimationFrame(() => useEditorStore.getState().setViewMode("explore"));
  };
  return (
    <div className="relative flex max-w-sm flex-col items-center gap-5">
      <div className="flex flex-col items-center gap-2">
        <h2 className="text-2xl font-light tracking-tight">The walkthrough did not open</h2>
        <p className="text-sm text-balance text-muted-foreground">
          Your house is safe. This can happen when the screen cannot show it in 3D. Trying again often helps.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <Button type="button" variant="secondary" onClick={leave}>
          Back to {VIEW_MODE_LABEL[back]}
        </Button>
        <Button type="button" onClick={retry}>
          Try again
        </Button>
      </div>
    </div>
  );
}
