"use client";

import { Map as MapIcon, MoveDiagonal, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { cn } from "@/lib/cn";
import { Button } from "@/components/ui/button";
import { useControlLabels } from "@/components/ui/control-labels";
import { Panel, glassClass } from "@/components/ui/panel";
import { pointInPolygon } from "@/core/geometry/polygons";
import type { VisitBuilding } from "@hearth/scene";
import { useEditorStore } from "@/editor/store";
import { livePose } from "../live-pose";
import { entranceFactsOfVisit, entryLevelOf, storeyTagsOf } from "../build/entrance";
import { useExploreStore } from "../store";
import { mainRoomOfVisit } from "./labels";
import {
  buildMinimapPlan,
  clientToPlan,
  yawToSvgDegrees,
  type MinimapPlan,
} from "./minimap-geometry";
import { clampMinimapSize, MINIMAP_CHROME, minimapSize, type MinimapSize } from "./minimap-size";
import { useMoveHand } from "./how-to-move";
import { selectMinimapOpen, useExploreUiStore } from "./ui-store";
import "@hearth/words/walkthrough";
import { useWords } from "@/words/use-words";

/** Pixels an arrow key grows or shrinks the map by; Shift takes bigger steps. */
const KEY_STEP = 16;
const SHIFT_STEP = 48;
/** Half the width of the view cone, radians. */
const CONE_HALF = (38 * Math.PI) / 180;

/** The corner plan: where you are, where you are looking, and a quick way to walk somewhere. */
export function Minimap() {
  const w = useWords();
  const wordsAlways = useControlLabels() === "always";
  const open = useExploreUiStore(selectMinimapOpen);
  const setOpen = useExploreUiStore((s) => s.setMinimapOpen);
  // the house as the walkthrough has built it: the compiler's building
  const visit = useExploreStore((s) => s.shownVisit);
  const site = useEditorStore((s) => s.model.settings?.site);
  const poseLevelId = useExploreStore((s) => s.pose?.levelId ?? null);
  const levels = useMemo(() => visit?.levels ?? [], [visit]);
  const facts = useMemo(() => (visit ? entranceFactsOfVisit(visit, site) : null), [visit, site]);
  const groundId = facts ? (entryLevelOf(facts)?.id ?? null) : null;
  const tags = useMemo(() => (facts ? storeyTagsOf(facts) : new Map<string, string>()), [facts]);
  const narrow = useExploreUiStore((s) => s.narrow);
  const touch = useMoveHand() === "touch";
  const view = useExploreUiStore((s) => s.view);
  const remembered = useExploreUiStore((s) => s.minimapSize[s.narrow ? "narrow" : "wide"]);
  const setSize = useExploreUiStore((s) => s.setMinimapSize);
  // While a corner is being dragged, the map follows it; the size is remembered on release.
  const [draft, setDraft] = useState<MinimapSize | null>(null);
  const size = draft ?? minimapSize(remembered, view, narrow);

  // A storey the person peeked at stays until they move to another one.
  const [peek, setPeek] = useState<{ from: string | null; levelId: string } | null>(null);
  // Moving to another floor ends the peek for good, even if the person later comes back to the floor it started from.
  if (peek && peek.from !== poseLevelId) setPeek(null);
  const levelId = peek && peek.from === poseLevelId ? peek.levelId : (poseLevelId ?? groundId);

  if (!open) {
    return (
      <Button
        type="button"
        variant="hud"
        aria-label="Show the map"
        label="Map"
        title={touch ? "Show the map" : "Show the map (M)"}
        onClick={() => setOpen(true)}
        className={cn("pointer-events-auto h-10 w-auto gap-1.5 px-3.5 text-ui font-medium", glassClass)}
      >
        <MapIcon />
        Map
      </Button>
    );
  }

  const goToLevel = (id: string) => {
    setPeek({ from: poseLevelId, levelId: id });
    const room = visit ? mainRoomOfVisit(visit, id) : null;
    if (room) useExploreStore.getState().requestNav({ kind: "room", roomId: room });
  };

  const resize = (
    <ResizeCorner
      size={size}
      onDraft={(next) => setDraft(next && clampMinimapSize(next, view))}
      onDone={(next) => {
        setDraft(null);
        setSize(clampMinimapSize(next, view));
      }}
    />
  );

  return (
    // The opening's duration would also ease every change of size: the card
    // would trail the plan inside it while the corner is dragged.
    <Panel
      as="aside"
      variant="glass"
      aria-label="Map of the house"
      data-hearth-minimap
      className="pointer-events-auto relative flex flex-col gap-1.5 rounded-2xl p-1.5 transition-none motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-(--duration-fast)"
      style={{ width: size.width + MINIMAP_CHROME.width }}
    >
      <div className={cn("flex items-center gap-1", wordsAlways && "flex-wrap")}>
        {levels.length > 1 ? (
          <div role="tablist" aria-label="Floor" className={cn("flex min-w-0 flex-1 items-center gap-0.5", wordsAlways && "w-full flex-none")}>
            {levels.map((level) => (
              <Button
                key={level.id}
                type="button"
                variant="plain"
                role="tab"
                aria-selected={level.id === levelId}
                aria-label={level.name}
                label={level.name}
                title={level.name}
                onClick={() => goToLevel(level.id)}
                className={cn(
                  "h-6 min-w-6 truncate rounded-full px-2 text-fine font-medium outline-none transition-colors duration-(--duration-quick) ease-out focus-visible:ring-2 focus-visible:ring-ring/70",
                  wordsAlways && "shrink-0",
                  level.id === levelId ? "bg-select text-select-foreground" : "text-foreground/70 hover:bg-foreground/8 hover:text-foreground",
                )}
              >
                {levels.length > 2 ? tags.get(level.id) : level.name}
              </Button>
            ))}
          </div>
        ) : (
          <span className="flex-1 truncate px-2 text-fine font-medium text-foreground/70">{levels[0]?.name}</span>
        )}
        <div className={cn("flex items-center gap-1", wordsAlways && "w-full justify-end")}>
          {wordsAlways ? resize : null}
          {/* Clear of the resizing corner, which sits above this when it is only an icon. */}
          <Button type="button" variant="hud" aria-label="Hide the map" label="Hide the map" words={w.t("walkthrough:mapHide")} title={touch ? "Hide the map" : "Hide the map (M)"} onClick={() => setOpen(false)} className={cn("size-6", !wordsAlways && "mr-1.5")}>
            <X className="size-3.5" />
          </Button>
        </div>
      </div>
      {levelId && visit ? <MinimapPlanView visit={visit} groundId={groundId} levelId={levelId} width={size.width} height={size.height} touch={touch} /> : null}
      {wordsAlways ? null : resize}
    </Panel>
  );
}

/**
 * The map's free corner, top right (it stands on the lower left): drag it
 * with a mouse, a finger or a pen, or use the arrow keys, to make it larger
 * or smaller.
 */
function ResizeCorner({ size, onDraft, onDone }: { size: MinimapSize; onDraft: (size: MinimapSize | null) => void; onDone: (size: MinimapSize) => void }) {
  const w = useWords();
  const wordsAlways = useControlLabels() === "always";
  const drag = useRef<{ id: number; x: number; y: number; from: MinimapSize; to: MinimapSize } | null>(null);
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const held = drag.current;
    if (held?.id !== event.pointerId) return;
    // Right and up grow it: the opposite corner stays put.
    held.to = { width: held.from.width + event.clientX - held.x, height: held.from.height - (event.clientY - held.y) };
    onDraft(held.to);
  };
  const onPointerEnd = (event: PointerEvent<HTMLButtonElement>) => {
    const held = drag.current;
    if (held?.id !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    // A press that never moved leaves the size as it was, remembered or not.
    if (held.to !== held.from) onDone(held.to);
    else onDraft(null);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? SHIFT_STEP : KEY_STEP;
    const change = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[event.key];
    if (!change) return;
    event.preventDefault();
    event.stopPropagation();
    onDone({ width: size.width + change[0]!, height: size.height + change[1]! });
  };
  return (
    <Button
      variant="plain"
      type="button"
      aria-label="Resize the map"
      label="Resize the map"
      words={w.t("walkthrough:mapResize")}
      title="Resize the map"
      data-hearth-minimap-resize
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, from: size, to: size };
      }}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      className={cn(
        "flex cursor-nesw-resize touch-none items-center justify-center rounded-full text-foreground/70 outline-none select-none transition-colors duration-(--duration-quick) ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/70",
        // With its word showing, it sits in the header, inside the map. As an icon, it is the free corner.
        wordsAlways
          ? "h-6 shrink-0 gap-1 px-2"
          : "absolute -top-2 -right-2 size-6 before:absolute before:-top-3 before:-right-3 before:size-9 before:content-['']",
        glassClass,
      )}
    >
      <MoveDiagonal className="size-3" strokeWidth={2.2} />
    </Button>
  );
}

const MinimapPlanView = memo(function MinimapPlanView({ visit, groundId, levelId, width, height, touch }: { visit: VisitBuilding; groundId: string | null; levelId: string; width: number; height: number; touch: boolean }) {
  const plan = useMemo(() => buildMinimapPlan(visit, levelId), [visit, levelId]);
  const [hoverId, setHoverId] = useState<string | null>(null);

  if (!plan.viewBox) {
    return (
      <div className="flex items-center justify-center text-xs text-muted-foreground" style={{ height }}>
        Nothing drawn here yet
      </div>
    );
  }
  const viewBox = plan.viewBox;
  const [, , vw, vh] = viewBox;
  const mmPerPx = Math.max(vw / width, vh / height);

  const planPoint = (event: MouseEvent<SVGSVGElement>) =>
    clientToPlan(event.currentTarget.getBoundingClientRect(), viewBox, event.clientX, event.clientY);

  const onMove = (event: MouseEvent<SVGSVGElement>) => {
    const at = planPoint(event);
    const room = plan.rooms.find((r) => pointInPolygon(at, r.polygon));
    setHoverId(room?.id ?? null);
  };

  const hovered = plan.rooms.find((r) => r.id === hoverId);
  return (
    <div className="flex flex-col gap-1">
      <svg
        role="img"
        aria-label={`Plan of this floor. ${touch ? "Tap" : "Click"} a spot to walk there.`}
        viewBox={viewBox.join(" ")}
        preserveAspectRatio="xMidYMid meet"
        width={width}
        height={height}
        className="block cursor-pointer touch-none rounded-xl bg-foreground/[0.04]"
        onPointerMove={onMove}
        onPointerLeave={() => setHoverId(null)}
        onClick={(event) => {
          const at = planPoint(event);
          useExploreStore.getState().requestNav({ kind: "point", at: { x: at.x, y: at.y, levelId: plan.levelId } });
        }}
      >
        <PlanDrawing plan={plan} hoverId={hoverId} />
        <PoseMarker plan={plan} mmPerPx={mmPerPx} groundLevel={groundId} />
      </svg>
      <p className="h-4 truncate px-1.5 text-fine text-muted-foreground">{hovered ? hovered.name : `${touch ? "Tap" : "Click"} to walk there`}</p>
    </div>
  );
});

const PlanDrawing = memo(function PlanDrawing({ plan, hoverId }: { plan: MinimapPlan; hoverId: string | null }) {
  return (
    <g>
      {plan.rooms.map((room) => (
        <polygon
          key={room.id}
          points={room.points}
          className={cn("transition-[fill] duration-(--duration-quick)", room.id === hoverId ? "fill-select/30" : "fill-foreground/[0.07]")}
        />
      ))}
      {plan.walls.map((wall, i) => (
        <line
          key={i}
          x1={wall.a.x}
          y1={wall.a.y}
          x2={wall.b.x}
          y2={wall.b.y}
          strokeWidth={wall.widthMm}
          strokeLinecap="square"
          className="stroke-foreground/75"
        />
      ))}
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
  );
});

/**
 * The marker follows the camera every frame, straight from the live pose; React
 * only re-renders it when the person changes storey. The plan above never does.
 */
function PoseMarker({ plan, mmPerPx, groundLevel }: { plan: MinimapPlan; mmPerPx: number; groundLevel: string | null }) {
  const pose = useExploreStore((s) => s.pose);
  const marker = useRef<SVGGElement>(null);
  const visible = !!pose && (pose.levelId ?? groundLevel) === plan.levelId;

  useEffect(() => {
    if (!visible) return;
    let frame = 0;
    let shown = "";
    const follow = () => {
      const { pose: stored } = useExploreStore.getState();
      // Until the walkthrough has drawn a frame, fall back to the published pose.
      const live = livePose.x === 0 && livePose.z === 0 && stored ? { x: stored.position[0], z: stored.position[2], yaw: stored.yaw } : livePose;
      const next = `translate(${live.x * 1000} ${live.z * 1000}) rotate(${yawToSvgDegrees(live.yaw)})`;
      if (next !== shown) {
        shown = next;
        marker.current?.setAttribute("transform", next);
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  if (!visible) return null;
  const radius = mmPerPx * 26;
  const spread = Math.sin(CONE_HALF) * radius;
  const reach = Math.cos(CONE_HALF) * radius;
  return (
    <g ref={marker} pointerEvents="none">
      <path d={`M0 0 L${-spread} ${-reach} A${radius} ${radius} 0 0 1 ${spread} ${-reach} Z`} className="fill-select/35" />
      <circle r={mmPerPx * 5.2} className="fill-select stroke-background" strokeWidth={mmPerPx * 1.6} />
    </g>
  );
}
