"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { create } from "zustand";
import { forEachGeometryPoint } from "@/core/model/geometry-fields";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { modelBounds } from "@/core/model/queries";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { AGENT_HIGHLIGHT_TTL_MS, useEditorStore } from "@/editor/store";
import type { AgentHighlight, AgentHighlightKind } from "@/editor/store";
import { fitOptionsForCanvas, fitViewport } from "@/editor/canvas/fit-viewport";
import { systemAccent } from "@/systems/accents";
import type { Viewport } from "@/systems/contract";
import { PLAN_AGENT, planAgentDurations } from "@/systems/plan-paint";
import { noteViewTouched, viewTouchedAt } from "@/editor/view-hold";

type WorldBounds = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
};

interface AgentTombstone {
  id: string;
  element: HouseElement;
  host?: HouseElement;
  atMs: number;
  fadeMs: number;
}

const HIGHLIGHT_RANK: Record<AgentHighlightKind, number> = {
  pulse: 1,
  changed: 2,
  added: 3,
  attention: 4,
  select: 5,
};

export function highlightStillActive(
  highlight: Pick<AgentHighlight, "kind" | "atMs">,
  nowMs = Date.now(),
): boolean {
  const ttl = AGENT_HIGHLIGHT_TTL_MS[highlight.kind];
  if (ttl <= 0) return true;
  return nowMs - highlight.atMs < ttl;
}

export function highlightsToMap(
  list: readonly AgentHighlight[],
  nowMs = Date.now(),
): Map<string, AgentHighlightKind> {
  const map = new Map<string, AgentHighlightKind>();
  for (const h of list) {
    if (!highlightStillActive(h, nowMs)) continue;
    const prev = map.get(h.id);
    if (!prev || HIGHLIGHT_RANK[h.kind] >= HIGHLIGHT_RANK[prev]) {
      map.set(h.id, h.kind);
    }
  }
  return map;
}

export function pruneTombstones(
  list: readonly AgentTombstone[],
  nowMs: number,
): AgentTombstone[] {
  return list.filter((t) => nowMs - t.atMs < t.fadeMs);
}

function hostOf(
  el: HouseElement,
  previous: Readonly<Record<string, HouseElement>>,
  current: Readonly<Record<string, HouseElement>>,
): HouseElement | undefined {
  const rec = el as HouseElement & { wallId?: string };
  const hostId = rec.wallId ?? el.hostId;
  if (!hostId) return undefined;
  return previous[hostId] ?? current[hostId];
}

export function nextTombstones(
  previous: Readonly<Record<string, HouseElement>>,
  current: Readonly<Record<string, HouseElement>>,
  existing: readonly AgentTombstone[],
  nowMs: number,
  fadeMs: number,
): AgentTombstone[] {
  const kept = pruneTombstones(existing, nowMs);
  if (fadeMs <= 0) return [];
  const byId = new Map(kept.map((t) => [t.id, t]));
  for (const [id, el] of Object.entries(previous)) {
    if (current[id] || byId.has(id)) continue;
    byId.set(id, {
      id,
      element: el,
      host: hostOf(el, previous, current),
      atMs: nowMs,
      fadeMs,
    });
  }
  return pruneTombstones([...byId.values()], nowMs);
}

export function elementsBounds(model: HouseModel, ids: readonly string[]): WorldBounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let any = false;
  const visit = (x: number, y: number) => {
    any = true;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };
  for (const id of ids) {
    const el = model.elements[id];
    if (!el) continue;
    forEachGeometryPoint(el, model, visit);
  }
  if (!any) return null;
  return { minX, minY, maxX, maxY };
}

export function focusBounds(
  model: HouseModel,
  focus: { ids?: string[]; levelId?: string; all?: boolean },
): WorldBounds | null {
  if (focus.all) return modelBounds(model);
  if (focus.ids && focus.ids.length > 0) {
    const boxed = elementsBounds(model, focus.ids);
    if (boxed) return boxed;
  }
  if (focus.levelId) return modelBounds(model, focus.levelId);
  return modelBounds(model);
}

function modelCoveringBounds(source: HouseModel, bounds: WorldBounds, levelId?: string): HouseModel {
  const lid = levelId ?? source.levels[0]?.id ?? "lvl";
  return {
    ...source,
    elements: {
      __hearth_focus__: {
        id: "__hearth_focus__",
        kind: "room",
        systemId: "architecture",
        levelId: lid,
        roomType: "other",
        polygon: [
          { x: bounds.minX, y: bounds.minY },
          { x: bounds.maxX, y: bounds.minY },
          { x: bounds.maxX, y: bounds.maxY },
          { x: bounds.minX, y: bounds.maxY },
        ],
      },
    },
  };
}

export function viewportForFocus(
  model: HouseModel,
  width: number,
  height: number,
  focus: { ids?: string[]; levelId?: string; all?: boolean },
  options = fitOptionsForCanvas(),
): Viewport {
  if (focus.all || (!focus.ids?.length && !focus.levelId)) {
    return fitViewport(model, width, height, options);
  }
  if (focus.levelId && !focus.ids?.length) {
    return fitViewport(model, width, height, { ...options, levelId: focus.levelId });
  }
  const bounds = focusBounds(model, focus);
  if (!bounds) {
    return fitViewport(model, width, height, { ...options, levelId: focus.levelId });
  }
  return fitViewport(modelCoveringBounds(model, bounds, focus.levelId), width, height, options);
}

export function cubicOut(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 1 - (1 - x) ** 3;
}

export function lerpViewport(from: Viewport, to: Viewport, t: number): Viewport {
  const e = cubicOut(t);
  return {
    panX: from.panX + (to.panX - from.panX) * e,
    panY: from.panY + (to.panY - from.panY) * e,
    scale: from.scale + (to.scale - from.scale) * e,
  };
}

interface CanvasHoverState {
  hoverIds: readonly string[];
  setHoverIds: (ids: readonly string[]) => void;
}

export const useCanvasEffectsLive = create<CanvasHoverState>((set) => ({
  hoverIds: [],
  setHoverIds: (ids) => set({ hoverIds: ids.filter(Boolean) }),
}));

export function useCanvasEffects() {
  const select = useEditorStore((s) => s.select);
  const setHover = useEditorStore((s) => s.setHover);
  const addAgentHighlights = useEditorStore((s) => s.addAgentHighlights);
  const requestAgentFocus = useEditorStore((s) => s.requestAgentFocus);
  const setHoverIds = useCanvasEffectsLive((s) => s.setHoverIds);

  const onHover = useCallback(
    (ids: string[]) => {
      const next = ids.filter(Boolean);
      setHoverIds(next);
      setHover(next[0] ?? null);
    },
    [setHover, setHoverIds],
  );

  const onClick = useCallback(
    (ids: string[]) => {
      const next = ids.filter(Boolean);
      select(next);
      if (next.length === 0) return;
      // The person asked to look there: the design partner leaves the view to them for a while.
      noteViewTouched();
      addAgentHighlights(next, "select");
      requestAgentFocus({ ids: next });
    },
    [addAgentHighlights, requestAgentFocus, select],
  );

  return { onHover, onClick };
}

export function useAgentTombstones(
  model: HouseModel,
  reducedMotion: boolean,
  enabled = true,
): AgentTombstone[] {
  const prevId = useRef(model.id);
  const prevElements = useRef(model.elements);
  const [tombstones, setTombstones] = useState<AgentTombstone[]>([]);
  const fadeMs = planAgentDurations(reducedMotion).fade;

  useEffect(() => {
    if (!enabled) {
      prevId.current = model.id;
      prevElements.current = model.elements;
      return;
    }
    if (prevId.current !== model.id) {
      prevId.current = model.id;
      prevElements.current = model.elements;
      setTombstones([]);
      return;
    }
    const now = Date.now();
    setTombstones((existing) => {
      const next = nextTombstones(prevElements.current, model.elements, existing, now, fadeMs);
      if (next.length === 0 && existing.length === 0) return existing;
      return next;
    });
    prevElements.current = model.elements;
  }, [enabled, fadeMs, model.elements, model.id]);

  useEffect(() => {
    if (tombstones.length === 0) return;
    const wait = Math.max(
      16,
      Math.min(...tombstones.map((t) => t.fadeMs - (Date.now() - t.atMs))),
    );
    const timer = window.setTimeout(() => {
      setTombstones((cur) => pruneTombstones(cur, Date.now()));
    }, wait);
    return () => window.clearTimeout(timer);
  }, [tombstones]);

  return enabled ? tombstones : [];
}

export function useAgentCamera(size: { w: number; h: number }, reducedMotion: boolean) {
  const agentFocus = useEditorStore((s) => s.agentFocus);
  const focusPresence = useEditorStore((s) => {
    const focus = s.agentFocus;
    if (!focus) return "";
    const model = s.model;
    if (focus.all || focus.levelId || !focus.ids?.length) return String(focus.nonce);
    return `${focus.nonce}:${focus.ids.filter((id) => model.elements[id]).join("|")}`;
  });
  const setViewport = useEditorStore((s) => s.setViewport);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (!agentFocus) return;
    if (size.w < 40 || size.h < 40) return;
    const state = useEditorStore.getState();
    const model = state.model;
    const from = state.viewport;
    const to = viewportForFocus(model, size.w, size.h, agentFocus, fitOptionsForCanvas());
    const duration = planAgentDurations(reducedMotion).camera;
    if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
    if (duration <= 0) {
      setViewport(to, { dirty: true });
      return;
    }
    const start = performance.now();
    const startedAt = Date.now();
    const step = (now: number) => {
      // The person took the view mid-glide: it stops where they took it.
      if (viewTouchedAt() > startedAt) {
        frameRef.current = null;
        return;
      }
      const t = (now - start) / duration;
      setViewport(lerpViewport(from, to, Math.min(1, t)), { dirty: true });
      if (t < 1) frameRef.current = requestAnimationFrame(step);
      else frameRef.current = null;
    };
    frameRef.current = requestAnimationFrame(step);
    return () => {
      if (frameRef.current != null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [agentFocus, focusPresence, reducedMotion, setViewport, size.h, size.w]);
}

export const AGENT_EFFECT_CSS = `
@keyframes hearth-agent-draw {
  from { stroke-dashoffset: var(--agent-dash, 1); }
  to { stroke-dashoffset: 0; }
}
@keyframes hearth-agent-fade-in {
  from { opacity: 0; }
  to { opacity: 1; }
}
@keyframes hearth-agent-room-pulse {
  0% { stroke-opacity: 0; }
  35% { stroke-opacity: 1; }
  100% { stroke-opacity: 0; }
}
@keyframes hearth-agent-scale-in {
  from { transform: scale(0.08); }
  to { transform: scale(1); }
}
@keyframes hearth-agent-flash {
  0%, 100% { opacity: 1; }
  40% { opacity: 0.62; }
}
@keyframes hearth-agent-attention {
  0%, 100% { opacity: 0.28; }
  50% { opacity: 1; }
}
@keyframes hearth-agent-tombstone {
  from { opacity: 0.85; }
  to { opacity: 0; }
}
@keyframes hearth-agent-turn-progress {
  0% { transform: translateX(-120%); }
  100% { transform: translateX(320%); }
}
[data-agent-effect="added"][data-agent-kind="wall"] .hearth-agent-draw-line {
  stroke-dasharray: var(--agent-dash);
  stroke-dashoffset: var(--agent-dash);
  animation: hearth-agent-draw var(--agent-draw-ms, ${PLAN_AGENT.drawMs}ms) ease-out forwards;
}
[data-agent-effect="added"][data-agent-kind="wall"] polygon {
  animation: hearth-agent-fade-in var(--agent-draw-ms, ${PLAN_AGENT.drawMs}ms) ease-out both;
}
[data-agent-effect="added"][data-wall-outline] polygon {
  animation: hearth-agent-fade-in var(--agent-draw-ms, ${PLAN_AGENT.drawMs}ms) ease-out both;
}
[data-agent-effect="added"][data-agent-kind="room"] {
  animation: hearth-agent-fade-in var(--agent-draw-ms, ${PLAN_AGENT.drawMs}ms) ease-out both;
}
[data-agent-effect="added"][data-agent-kind="room"] .hearth-agent-room-pulse {
  animation: hearth-agent-room-pulse var(--agent-draw-ms, ${PLAN_AGENT.drawMs}ms) ease-out 1;
}
[data-agent-effect="added"][data-agent-kind="door"],
[data-agent-effect="added"][data-agent-kind="window"] {
  transform-box: fill-box;
  transform-origin: center;
  animation: hearth-agent-scale-in var(--agent-draw-ms, ${PLAN_AGENT.drawMs}ms) ease-out both;
}
[data-agent-effect="changed"] {
  animation: hearth-agent-flash 700ms ease-out both;
}
[data-agent-effect="attention"] .hearth-agent-attention-ring,
.hearth-agent-attention-ring {
  animation: hearth-agent-attention 1.6s steps(6) infinite;
}
.hearth-agent-tombstone {
  animation: hearth-agent-tombstone var(--agent-fade-ms, ${PLAN_AGENT.fadeMs}ms) linear forwards;
  pointer-events: none;
}
.hearth-agent-turn-progress-bar {
  position: absolute;
  inset: 0 auto 0 0;
  width: 36%;
  height: 2px;
  background: var(--color-accent, var(--accent));
  animation: hearth-agent-turn-progress 1.15s ease-in-out infinite;
}
@media (prefers-reduced-motion: reduce) {
  [data-agent-effect],
  [data-agent-effect] *,
  .hearth-agent-attention-ring,
  .hearth-agent-tombstone,
  .hearth-agent-turn-progress-bar {
    animation-duration: 0s !important;
    animation-iteration-count: 1 !important;
  }
  .hearth-agent-turn-progress-bar {
    width: 100%;
    opacity: 0.9;
    transform: none;
  }
}
`;

export function AgentEffectStyles() {
  return <style>{AGENT_EFFECT_CSS}</style>;
}

function poly(points: { x: number; y: number }[]) {
  return points.map((p) => `${p.x},${p.y}`).join(" ");
}

function boundsRect(b: WorldBounds, pad: number) {
  return {
    x: b.minX - pad,
    y: b.minY - pad,
    w: Math.max(1, b.maxX - b.minX + pad * 2),
    h: Math.max(1, b.maxY - b.minY + pad * 2),
  };
}

function TombstoneGraphic({ tombstone }: { tombstone: AgentTombstone }) {
  const el = tombstone.element;
  const accent = systemAccent(el.systemId);
  if (isWall(el)) {
    return (
      <line
        x1={el.a.x}
        y1={el.a.y}
        x2={el.b.x}
        y2={el.b.y}
        stroke={accent}
        strokeWidth={el.thicknessMm}
        strokeLinecap="square"
      />
    );
  }
  if (isRoom(el)) {
    return <polygon points={poly(el.polygon)} fill={accent} opacity={0.22} stroke={accent} strokeWidth={20} />;
  }
  if ((isDoor(el) || isWindow(el)) && tombstone.host && isWall(tombstone.host)) {
    const wall = tombstone.host;
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y) || 1;
    const t0 = el.offsetMm / len;
    const t1 = (el.offsetMm + el.widthMm) / len;
    const ax = wall.a.x + (wall.b.x - wall.a.x) * t0;
    const ay = wall.a.y + (wall.b.y - wall.a.y) * t0;
    const bx = wall.a.x + (wall.b.x - wall.a.x) * t1;
    const by = wall.a.y + (wall.b.y - wall.a.y) * t1;
    return <line x1={ax} y1={ay} x2={bx} y2={by} stroke={accent} strokeWidth={Math.max(36, wall.thicknessMm)} />;
  }
  return null;
}

export function AgentPlanOverlay({
  model,
  levelId,
  highlights,
  tombstones,
  hoverIds,
}: {
  model: HouseModel;
  levelId: string;
  highlights: ReadonlyMap<string, AgentHighlightKind>;
  tombstones: readonly AgentTombstone[];
  hoverIds: readonly string[];
}): ReactNode {
  const overlay: ReactNode[] = [];
  const consider = (id: string, kind: AgentHighlightKind | "hover") => {
    const el = model.elements[id];
    if (!el || el.levelId !== levelId) return;
    const boxed = elementsBounds(model, [id]);
    if (!boxed) return;
    const accent = systemAccent(el.systemId);
    const rect = boundsRect(boxed, kind === "select" || kind === "hover" ? 90 : 70);
    if (kind === "select" || kind === "hover") {
      overlay.push(
        <rect
          key={`${kind}-${id}`}
          x={rect.x}
          y={rect.y}
          width={rect.w}
          height={rect.h}
          rx={40}
          fill="none"
          stroke={accent}
          strokeWidth={kind === "select" ? 36 : 22}
          opacity={kind === "hover" ? 0.45 : 0.7}
        />,
      );
    }
    if (kind === "attention") {
      overlay.push(
        <rect
          key={`attention-${id}`}
          className="hearth-agent-attention-ring"
          x={rect.x}
          y={rect.y}
          width={rect.w}
          height={rect.h}
          rx={48}
          fill="none"
          stroke={accent}
          strokeWidth={28}
        />,
      );
    }
    if (kind === "changed" || kind === "pulse") {
      overlay.push(
        <rect
          key={`${kind}-${id}`}
          x={rect.x}
          y={rect.y}
          width={rect.w}
          height={rect.h}
          rx={36}
          fill={accent}
          opacity={0.12}
          stroke={accent}
          strokeWidth={18}
        />,
      );
    }
  };

  for (const [id, kind] of highlights) consider(id, kind);
  for (const id of hoverIds) {
    if (!highlights.has(id)) consider(id, "hover");
  }

  const ghosts = tombstones
    .filter((t) => t.element.levelId === levelId)
    .map((t) => (
      <g
        key={`tomb-${t.id}`}
        className="hearth-agent-tombstone"
        style={{ ["--agent-fade-ms" as string]: `${t.fadeMs}ms` } as CSSProperties}
      >
        <TombstoneGraphic tombstone={t} />
      </g>
    ));

  if (overlay.length === 0 && ghosts.length === 0) return null;
  return (
    <g pointerEvents="none" data-agent-overlay="">
      {ghosts}
      {overlay}
    </g>
  );
}

export function agentCssVars(reducedMotion: boolean): Record<string, string> {
  const d = planAgentDurations(reducedMotion);
  return {
    "--agent-draw-ms": `${d.draw}ms`,
    "--agent-fade-ms": `${d.fade}ms`,
    "--agent-camera-ms": `${d.camera}ms`,
  };
}

export function useAgentHighlightMap(): Map<string, AgentHighlightKind> {
  const list = useEditorStore((s) => s.agentHighlights);
  return useMemo(() => highlightsToMap(list), [list]);
}
