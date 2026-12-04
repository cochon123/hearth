"use client";

import { memo, Profiler, useCallback, useId, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { HouseModel } from "@/core/model/types";
import type { AgentHighlightKind } from "@/editor/store";
import { systemsSorted } from "@/systems/registry";
import type { CanvasPointerEvent, EditorTool, RenderContext, SystemModule, ToolDraft } from "@/systems/contract";
import {
  markPaintedModelIdle,
  usePaintedModel,
  useSettledAgentHighlights,
  useSettledModel,
} from "@/editor/painted-model";
import { useEditorStore } from "@/editor/store";
import { getSystem } from "@/systems/registry";
import {
  isPlanLayerVisible,
  planLayerPaint,
  planLayerPaintOrder,
  planLayerRole,
} from "@/systems/layer-visibility";
import { fitOptionsForCanvas, fitViewport, fitViewportForNewPlan } from "@/editor/canvas/fit-viewport";
import { ratioForScale } from "./new-plan";
import { applyWorldTransform, screenToWorld, worldCssTransform } from "./plan-camera";
import { nextPlanViewportFromWheel } from "./plan-wheel";
import {
  KEY_ZOOM_STEP,
  PLAN_KEYBOARD_HELP,
  pinchPlanCamera,
  planCameraFromKey,
  zoomPlanCameraAt,
  type PlanCamera,
} from "./plan-gesture";
import { describePlan } from "./plan-summary";
import { PlanZoomControls } from "./PlanZoomControls";
import { earth2dLeftDrag, isMiddlePointerButton, isViewDoubleClick, VIEW_DOUBLE_CLICK_PX, type ViewNavPointer } from "./view-nav";
import { PlanGrid } from "./plan-grid";
import { ViewportPlanSite } from "./plan-site";
import { boxSelectIds } from "./box-select";
import { moveCommandsForSelection } from "./preview-model";
import {
  collectWallAnchors,
  screenPxToMm,
  SNAP_SCREEN_PX,
  snapToAnchors,
  type SnapAnchor,
  type SnapAnchorHit,
} from "./snap-anchors";
import { effectiveHiddenIds, filteredViewModel } from "@/editor/element-visibility";
import { ElementContextMenu } from "@/editor/context-menu/ElementContextMenu";
import { isTypingTarget } from "@/editor/shell/keybindings";
import {
  canDuplicateElement,
  CONTEXT_MENU_DRAG_THRESHOLD_PX,
  contextMenuIdsForHit,
  deleteCommands,
  duplicateCommands,
} from "@/editor/context-menu/actions";
import { HiddenElementsBar } from "@/editor/panels/HiddenElementsBar";
import { usePrefersReducedMotion } from "@/editor/experience/motion";
import { useActions, useProfile, useTools } from "@/shell/LayoutProvider";
import { useDocumentTheme } from "@/editor/use-document-theme";
import { planCssVars, planPaintFor } from "@/systems/plan-paint";
import { NewPlanLayer } from "./NewPlanLayer";
import { NewPlanFeedback } from "./NewPlanFeedback";
import { NewPlanDraft } from "./NewPlanDraft";
import { previewFor, type Preview } from "./new-plan-preview";
import { usePlumbingPalette } from "@/systems/plumbing/palette-state";
import { electricalUi } from "@/systems/electrical/ui-state";
import { useHvacUi } from "@/systems/hvac/store";
import { useNewPlan, type NewPlanState } from "./use-new-plan";
import { PICK_REACH_MM, pickAt } from "./new-pick";
import { PICK_SYSTEMS } from "./new-plan";
import { isSelectableId } from "@/editor/element-visibility";
import { pieceForKey, planPieces } from "./plan-pieces";
import type { RoomType } from "@/core/model/defaults";
import { isShellResizing, onShellResizeEnd } from "@/editor/shell/resize-session";
import {
  AgentEffectStyles,
  AgentPlanOverlay,
  agentCssVars,
  highlightsToMap,
  useAgentCamera,
  useAgentHighlightMap,
  useAgentTombstones,
  useCanvasEffectsLive,
} from "@/editor/canvas/agent-effects";
import { IssuePlanOverlay } from "@/editor/canvas/IssuePlanOverlay";
import { hiddenLayersFor, useHiddenLayerIds } from "@/editor/canvas/layer-policy";
import { recordReactPerf } from "@/editor/perf/react-probe";
import { createWheelGestureReader, type WheelGesture } from "@/editor/canvas/wheel-gesture";
import { platform } from "@/platform";

const LABEL_SCALE_SETTLE_MS = 48;

/** The fit of the plan: with the compiler's plan on (development), the pad is room for its dimension strings at the ratio its writing is drawn at. */
function fitForPlan(model: HouseModel, width: number, height: number, options: Parameters<typeof fitViewport>[3]) {
  return fitViewportForNewPlan(model, width, height, options, ratioForScale);
}

/** Below this width (CSS pixels) Simple mode draws the plain plan. */
const PLAIN_PLAN_BELOW_PX = 640;

export function PlanCanvas() {
  const svgRef = useRef<SVGSVGElement>(null);
  const worldRef = useRef<SVGGElement>(null);
  const houseId = useEditorStore((s) => s.model.id);
  const viewportRef = useRef(useEditorStore.getState().viewport);
  const [labelScale, setLabelScale] = useState(() => useEditorStore.getState().viewport.scale);
  const [bootTransform] = useState(() => worldCssTransform(useEditorStore.getState().viewport));
  const setViewport = useEditorStore((s) => s.setViewport);
  const requestFit = useEditorStore((s) => s.requestFit);
  const selection = useEditorStore((s) => s.selection);
  const storeHoverId = useEditorStore((s) => s.hoverId);
  const chatHoverIds = useCanvasEffectsLive((s) => s.hoverIds);
  const hoverId = storeHoverId ?? chatHoverIds[0] ?? null;
  const agentHighlightMap = useAgentHighlightMap();
  const activeSystemId = useEditorStore((s) => s.activeSystemId);
  const activeLevelId = useEditorStore((s) => s.activeLevelId);
  const tools = useTools();
  const actions = useActions();
  const activeToolId = tools((s) => s.activeToolId);
  const snapMm = tools((s) => s.snapMm);
  const draft = tools((s) => s.draft);
  const select = useEditorStore((s) => s.select);
  const setHover = useEditorStore((s) => s.setHover);
  const dispatchBatch = useEditorStore((s) => s.dispatchBatch);
  const getApi = useEditorStore((s) => s.getApi);
  const hiddenSystemIds = useHiddenLayerIds();
  const hiddenElementIds = useEditorStore((s) => s.hiddenElementIds);
  const hideElements = useEditorStore((s) => s.hideElements);
  const previewPulseIds = useEditorStore((s) => s.previewPulseIds);
  const viewportDirty = useEditorStore((s) => s.viewportDirty);
  const fitGeneration = useEditorStore((s) => s.fitGeneration);
  const agentFocus = useEditorStore((s) => s.agentFocus);
  const site = useEditorStore((s) => s.model.settings?.site);
  const reducedMotion = usePrefersReducedMotion();
  const theme = useDocumentTheme();
  const paint = planPaintFor(theme);
  // Where the pointer is while a door or window is about to be placed: the plan shows it in place before the click.
  const [placing, setPlacing] = useState<{ world: { x: number; y: number }; snapped: { x: number; y: number }; altKey: boolean } | null>(null);
  const paintedHouse = usePaintedModel();
  // (the electrical palette is a plain module value, read when the tool is in use: the device it has now)
  const deviceType = electricalUi.deviceType;
  const electricalChoice = useMemo(() => ({ deviceType }), [deviceType]);
  const hvacUi = useHvacUi();
  const hvacChoice = useMemo(
    () => ({ equipmentType: hvacUi.equipmentType, registerType: hvacUi.registerType, registerSizeMm: hvacUi.registerSizeMm, ductType: hvacUi.ductType, ductShape: hvacUi.ductShape, ductMaterial: hvacUi.ductMaterial, diameterMm: hvacUi.diameterMm, sizeMm: hvacUi.sizeMm }),
    [hvacUi.equipmentType, hvacUi.registerType, hvacUi.registerSizeMm, hvacUi.ductType, hvacUi.ductShape, hvacUi.ductMaterial, hvacUi.diameterMm, hvacUi.sizeMm],
  );
  const palette = usePlumbingPalette();
  const plumbingChoice = useMemo(() => ({ fixtureType: palette.fixtureType, runType: palette.runType, diameterMm: palette.diameterMm, material: palette.material }), [palette.fixtureType, palette.runType, palette.diameterMm, palette.material]);
  const [translatePreview, setTranslatePreview] = useState<{ dx: number; dy: number; ids: string[] } | null>(null);
  // What the person is in the middle of (a drag, a wall being drawn, a room about to close, a door about to be placed) and what it would make: the plan draws it (`use-live-preview.ts`).
  const preview = useMemo(
    () => previewFor({ model: paintedHouse, levelId: activeLevelId, toolId: activeToolId, drag: translatePreview, draft: (draft as ToolDraft | null) ?? null, pointer: placing?.world ?? null, snapped: placing?.snapped ?? null, altKey: placing?.altKey ?? false, plumbing: plumbingChoice, electrical: electricalChoice, hvac: hvacChoice }),
    [paintedHouse, activeLevelId, activeToolId, translatePreview, draft, placing, plumbingChoice, electricalChoice, hvacChoice],
  );
  // Step 5: the compiler's plan painter (null with the setting off); it also answers what is under the pointer.
  const newPlan = useNewPlan(activeLevelId, activeSystemId, hiddenSystemIds, hiddenElementIds, labelScale, preview);

  const helpId = useId();
  const summaryId = useId();
  const houseLevels = useEditorStore((s) => s.model.levels);
  const houseElements = useEditorStore((s) => s.model.elements);
  const summary = useMemo(
    () => describePlan({ levels: houseLevels, elements: houseElements }, activeLevelId),
    [houseLevels, houseElements, activeLevelId],
  );
  const [spaceDown, setSpaceDown] = useState(false);
  // What the keyboard just picked, in words, for a screen reader.
  const [picked, setPicked] = useState("");
  const [panning, setPanning] = useState(false);
  const panRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const wheelRafRef = useRef<number | null>(null);
  const wheelPendingRef = useRef<{
    deltaX: number;
    deltaY: number;
    deltaMode: number;
    ctrlKey: boolean;
    metaKey: boolean;
    gesture: WheelGesture;
    x: number;
    y: number;
  } | null>(null);
  const [readWheel] = useState(() => createWheelGestureReader({ pinch: platform().input.touchpadPinch }));
  // Fingers on the glass. Two of them pinch the plan; the one left over after a
  // pinch must not suddenly drag it, so it is ignored until it lifts too.
  const touchesRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ camera: PlanCamera; a: number; b: number; start: { a: { x: number; y: number }; b: { x: number; y: number } } } | null>(null);
  const pinchSpentRef = useRef(false);
  const lastMiddleRef = useRef<ViewNavPointer | null>(null);
  const pendingClickRef = useRef<{ id: string | null; x: number; y: number } | null>(null);
  const pendingContextMenuRef = useRef<{
    id: string;
    x: number;
    y: number;
    dragged: boolean;
  } | null>(null);
  const dragRef = useRef<{
    ids: string[];
    origin: { x: number; y: number };
    last: { x: number; y: number };
  } | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const hoverPendingRef = useRef<{ x: number; y: number } | null>(null);
  const anchorsRef = useRef<{ elements: unknown; levelId: string; anchors: SnapAnchor[] } | null>(null);
  const boxRef = useRef<{ origin: { x: number; y: number } } | null>(null);
  const [box, setBox] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const [snapHit, setSnapHit] = useState<SnapAnchorHit | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const lastResizeSizeRef = useRef<{ w: number; h: number } | null>(null);
  const pendingResizePanRef = useRef(false);
  useAgentCamera(size, reducedMotion);
  // A plan that writes plainly when narrow writes less at a small width (the overall dimensions, the room names; no strings between the corners, no tags of doors and windows): fewer things, not smaller ones.
  const { planWriting, layers } = useProfile();
  const writingDetail: "full" | "plain" = planWriting === "plain-when-narrow" && size.w > 0 && size.w < PLAIN_PLAN_BELOW_PX ? "plain" : "full";

  const system = getSystem(activeSystemId);
  const tool: EditorTool | undefined = system?.tools.find((t) => t.id === activeToolId);

  useLayoutEffect(() => {
    applyWorldTransform(worldRef.current, viewportRef.current);
    let zoomTimer: number | null = null;
    const unsub = useEditorStore.subscribe((s, prev) => {
      // The splitter drag owns the transform live; any store churn mid-drag
      // (hover picking as the pointer crosses the canvas, …) must not wipe it.
      if (isShellResizing()) return;
      viewportRef.current = s.viewport;
      applyWorldTransform(worldRef.current, s.viewport);
      if (s.viewport.scale === prev.viewport.scale) return;
      if (zoomTimer != null) window.clearTimeout(zoomTimer);
      const jump = Math.abs(s.viewport.scale - prev.viewport.scale) > 0.02;
      if (jump) {
        zoomTimer = null;
        setLabelScale(s.viewport.scale);
        return;
      }
      zoomTimer = window.setTimeout(() => {
        zoomTimer = null;
        setLabelScale(useEditorStore.getState().viewport.scale);
      }, LABEL_SCALE_SETTLE_MS);
    });
    return () => {
      unsub();
      if (zoomTimer != null) window.clearTimeout(zoomTimer);
    };
  }, []);

  useEffect(() => {
    const el = svgRef.current?.parentElement;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const cr = entries[0]?.contentRect;
      if (!cr) return;
      if (isShellResizing()) {
        // Live splitter drag: compositor-only camera update, no React
        // state, no model-bounds refit until release.
        const prev = lastResizeSizeRef.current;
        lastResizeSizeRef.current = { w: cr.width, h: cr.height };
        if (!prev) return;
        const dw = cr.width - prev.w;
        const dh = cr.height - prev.h;
        if (dw === 0 && dh === 0) return;
        const st = useEditorStore.getState();
        if (!st.viewportDirty && !st.agentFocus && prev.w >= 40 && prev.h >= 40) {
          // Auto-fit camera: run the exact fit for the new size. Pure math
          // over the model bounds, applied as a compositor-only transform —
          // no React state until release, so no snap-back.
          viewportRef.current = fitForPlan(st.model, cr.width, cr.height, { ...fitOptionsForCanvas(), levelId: st.activeLevelId });
        } else {
          // User-owned camera: keep the world center stable, same zoom.
          viewportRef.current = {
            ...viewportRef.current,
            panX: viewportRef.current.panX + dw / 2,
            panY: viewportRef.current.panY + dh / 2,
          };
        }
        applyWorldTransform(worldRef.current, viewportRef.current);
        pendingResizePanRef.current = true;
        return;
      }
      lastResizeSizeRef.current = { w: cr.width, h: cr.height };
      // A camera that is fitted to the house is fitted to the new size at once, in this frame, before it is painted: the plan never shows one frame at the old fit when its pane changes size (the
      // split view, the window). The fit the effect below commits is the same one.
      const fitting = useEditorStore.getState();
      if (!fitting.viewportDirty && !fitting.agentFocus && cr.width >= 40 && cr.height >= 40) {
        viewportRef.current = fitForPlan(fitting.model, cr.width, cr.height, { ...fitOptionsForCanvas(), levelId: fitting.activeLevelId });
        applyWorldTransform(worldRef.current, viewportRef.current);
      }
      if (pendingResizePanRef.current) {
        pendingResizePanRef.current = false;
        // Commit the accumulated centering pan so the store doesn't snap
        // back. Only when the user owns the camera; a clean (auto-fit)
        // viewport refits from the new size below instead.
        const st = useEditorStore.getState();
        if (st.viewportDirty) st.setViewport(viewportRef.current);
      }
      setSize({ w: cr.width, h: cr.height });
    });
    obs.observe(el);
    return () => {
      obs.disconnect();
      if (wheelRafRef.current != null) {
        window.cancelAnimationFrame(wheelRafRef.current);
        wheelRafRef.current = null;
      }
      wheelPendingRef.current = null;
    };
  }, []);

  // The drag-end layout is usually identical to the last live frame, so no
  // ResizeObserver event fires after endShellResize(). Commit explicitly:
  // final size (runs the exact refit) + accumulated pan for user cameras.
  useEffect(() => {
    return onShellResizeEnd(() => {
      const rect = svgRef.current?.parentElement?.getBoundingClientRect();
      if (!rect) return;
      lastResizeSizeRef.current = { w: rect.width, h: rect.height };
      if (pendingResizePanRef.current) {
        pendingResizePanRef.current = false;
        const st = useEditorStore.getState();
        if (st.viewportDirty) st.setViewport(viewportRef.current);
      }
      setSize((prev) =>
        prev.w === rect.width && prev.h === rect.height ? prev : { w: rect.width, h: rect.height },
      );
    });
  }, []);

  useEffect(() => {
    if (viewportDirty) return;
    if (agentFocus) return;
    if (size.w < 40 || size.h < 40) return;
    const s = useEditorStore.getState();
    setViewport(
      fitForPlan(s.model, size.w, size.h, {
        ...fitOptionsForCanvas(),
        levelId: s.activeLevelId,
      }),
      { dirty: false },
    );
  }, [size.w, size.h, activeLevelId, viewportDirty, fitGeneration, houseId, agentFocus, setViewport]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      if (isTypingTarget(e.target)) return;
      if (e.type === "keydown") {
        if (!e.repeat) e.preventDefault();
        setSpaceDown(true);
      } else {
        setSpaceDown(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);

  const toLocal = (e: { clientX: number; clientY: number }) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const r = svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const commitCamera = useCallback(
    (next: { panX: number; panY: number; scale: number }) => {
      viewportRef.current = next;
      applyWorldTransform(worldRef.current, next);
      setViewport(next);
    },
    [setViewport],
  );

  const makeEvent = useCallback(
    (e: React.PointerEvent): CanvasPointerEvent => {
      const screen = toLocal(e);
      const camera = viewportRef.current;
      const world = screenToWorld(screen, camera);
      let snapped = getApi(tools).snapPoint(world);
      let hit: SnapAnchorHit | null = null;
      if (tool?.id === "wall") {
        // Rebuilding anchors scans every wall; cache them per model+level so
        // pointermove storms don't pay O(walls) allocations per event.
        const live = useEditorStore.getState().model;
        const cached = anchorsRef.current;
        const anchors =
          cached && cached.elements === live.elements && cached.levelId === activeLevelId
            ? cached.anchors
            : collectWallAnchors(live, activeLevelId);
        anchorsRef.current = { elements: live.elements, levelId: activeLevelId, anchors };
        hit = snapToAnchors(world, anchors, screenPxToMm(SNAP_SCREEN_PX, camera.scale));
        if (hit) snapped = hit.point;
        setSnapHit(hit);
      } else {
        setSnapHit(null);
      }
      return {
        world,
        snapped,
        screen,
        original: e.nativeEvent,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        metaKey: e.metaKey || e.ctrlKey,
      };
    },
    [getApi, tools, tool?.id, activeLevelId],
  );

  const selectionSet = useMemo(
    () => new Set(reducedMotion ? selection : [...selection, ...previewPulseIds]),
    [selection, previewPulseIds, reducedMotion],
  );

  useEffect(() => {
    return () => {
      if (hoverRafRef.current != null) window.cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
      hoverPendingRef.current = null;
      // If the canvas unmounts mid-pan, don't leave the page unselectable.
      if (panRef.current) document.body.style.userSelect = "";
    };
  }, []);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const pending = pendingContextMenuRef.current;
      if (
        pending &&
        Math.hypot(event.clientX - pending.x, event.clientY - pending.y) >
          CONTEXT_MENU_DRAG_THRESHOLD_PX
      ) {
        pending.dragged = true;
      }
    };
    const onUp = (event: PointerEvent) => {
      if (event.button !== 2) return;
      const pending = pendingContextMenuRef.current;
      pendingContextMenuRef.current = null;
      if (!pending || pending.dragged) return;
      const store = useEditorStore.getState();
      store.openContextMenu({
        ids: contextMenuIdsForHit(store.selection, pending.id),
        x: event.clientX,
        y: event.clientY,
      });
    };
    const onCancel = () => {
      pendingContextMenuRef.current = null;
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
    return () => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
    };
  }, []);

  /** What is under this point of the plan, from the geometry the compiler made, as the id of the house it came from; null where there is nothing (or the compiler has not made this version yet). */
  const hitAll = useCallback(
    (world: { x: number; y: number }) => {
      if (!newPlan?.base || !newPlan.index) return null;
      const s = useEditorStore.getState();
      const hidden = effectiveHiddenIds(s.model, s.hiddenElementIds);
      const off = new Set(hiddenLayersFor(s, layers));
      const systems = new Set(PICK_SYSTEMS.filter((id) => !off.has(id)));
      // a finger is wider than a pointer: the reach is at least eight pixels of the screen
      const found = pickAt(newPlan.index, world, { systems, prefer: activeSystemId, reachMm: Math.max(PICK_REACH_MM, 8 / viewportRef.current.scale) });
      return found && s.model.elements[found.id] && !hidden.has(found.id) && isSelectableId(found.id, hidden) ? found : null;
    },
    [activeSystemId, newPlan, layers],
  );

  // Pointermove fires far more often than frames. Coalesce hover picking to
  // one hit-test + commit per frame instead of one per event.
  const scheduleHover = useCallback(
    (world: { x: number; y: number }) => {
      hoverPendingRef.current = world;
      if (hoverRafRef.current != null) return;
      hoverRafRef.current = window.requestAnimationFrame(() => {
        hoverRafRef.current = null;
        const pending = hoverPendingRef.current;
        hoverPendingRef.current = null;
        if (!pending) return;
        const hit = hitAll(pending);
        setHover(hit?.id ?? null);
      });
    },
    [hitAll, setHover],
  );

  const beginPan = (screen: { x: number; y: number }) => {
    setPanning(true);
    // Block native text drag-select while looking around. The plan
    // renders <text> labels, and without this a pan sweep over a label
    // leaves a browser selection highlight behind.
    document.body.style.userSelect = "none";
    const camera = viewportRef.current;
    panRef.current = { x: screen.x, y: screen.y, panX: camera.panX, panY: camera.panY };
  };

  const endPan = () => {
    setPanning(false);
    panRef.current = null;
    document.body.style.userSelect = "";
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) {
      e.preventDefault();
      pendingContextMenuRef.current = null;
      const world = screenToWorld(toLocal(e), viewportRef.current);
      const hit = hitAll(world);
      if (hit) {
        pendingContextMenuRef.current = {
          id: hit.id,
          x: e.clientX,
          y: e.clientY,
          dragged: false,
        };
      }
      return;
    }
    try {
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic or inactive pointer ids throw; pan/zoom still work without capture.
    }
    // A click on the plan is where the keyboard picks up: arrows and plus/minus then move it.
    svgRef.current?.focus({ preventScroll: true });
    if (e.pointerType === "touch") {
      const touches = touchesRef.current;
      if (touches.size === 0) pinchSpentRef.current = false;
      touches.set(e.pointerId, toLocal(e));
      if (touches.size === 2 && !pinchSpentRef.current) {
        const [[a, pa], [b, pb]] = [...touches.entries()];
        // Whatever the first finger had begun — a pan, a drag of a piece, a box — gives way to the pinch.
        endPan();
        pendingClickRef.current = null;
        dragRef.current = null;
        boxRef.current = null;
        setBox(null);
        setTranslatePreview(null);
        pinchRef.current = { camera: viewportRef.current, a: a!, b: b!, start: { a: pa!, b: pb! } };
        return;
      }
      // A third finger, or one that lands once a pinch has begun, does nothing.
      if (touches.size > 1) return;
    }
    const ev = makeEvent(e);
    if (isMiddlePointerButton(e.button)) {
      e.preventDefault();
      const tap: ViewNavPointer = { t: performance.now(), x: ev.screen.x, y: ev.screen.y };
      if (isViewDoubleClick(lastMiddleRef.current, tap)) {
        lastMiddleRef.current = null;
        endPan();
        requestFit();
        return;
      }
      lastMiddleRef.current = tap;
      beginPan(ev.screen);
      return;
    }
    const drawing = Boolean(tool && tool.id !== "select" && tool.onPointerDown);
    const hit = drawing ? null : hitAll(ev.world);
    // Where the layout offers neither, a press on what is picked and Shift with a drag from empty space slide the plan like any other drag.
    const boxSelects = actions.has("edit.box-select");
    const movingSelection = Boolean(hit && selection.includes(hit.id)) && actions.has("edit.move");
    if (
      earth2dLeftDrag({
        spaceDown,
        shiftKey: e.shiftKey && boxSelects,
        hittingElement: Boolean(hit),
        drawing,
        movingSelection,
      }) === "pan"
    ) {
      e.preventDefault();
      pendingClickRef.current = { id: hit?.id ?? null, x: ev.screen.x, y: ev.screen.y };
      beginPan(ev.screen);
      return;
    }
    pendingClickRef.current = null;
    if (drawing && tool?.onPointerDown) {
      tool.onPointerDown(ev, getApi(tools));
      return;
    }
    if (hit) {
      select(e.shiftKey ? [hit.id] : [hit.id], { additive: e.shiftKey });
      const ids = e.shiftKey ? [...new Set([...selection, hit.id])] : [hit.id];
      dragRef.current = { ids, origin: ev.snapped, last: ev.snapped };
      boxRef.current = null;
    } else {
      if (!e.shiftKey) select([]);
      dragRef.current = null;
      if (!boxSelects) return;
      boxRef.current = { origin: ev.world };
      setBox({ a: ev.world, b: ev.world });
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    // Splitter drag owns the pointer; ignore hover/hit-test churn that would
    // write the store mid-drag and fight the live centering transform.
    if (isShellResizing()) return;
    if (e.pointerType === "touch" && touchesRef.current.has(e.pointerId)) {
      const touches = touchesRef.current;
      touches.set(e.pointerId, toLocal(e));
      const pinch = pinchRef.current;
      if (pinch) {
        const a = touches.get(pinch.a);
        const b = touches.get(pinch.b);
        if (a && b) commitCamera(pinchPlanCamera({ camera: pinch.camera, a: pinch.start.a, b: pinch.start.b }, { a, b }));
        return;
      }
      if (pinchSpentRef.current) return;
    }
    if (panRef.current) {
      const screen = toLocal(e);
      commitCamera({
        scale: viewportRef.current.scale,
        panX: panRef.current.panX + (screen.x - panRef.current.x),
        panY: panRef.current.panY + (screen.y - panRef.current.y),
      });
      return;
    }
    const ev = makeEvent(e);
    if (tool && tool.id !== "select" && tool.onPointerMove) {
      tool.onPointerMove(ev, getApi(tools));
    }
    if (tool?.id === "door" || tool?.id === "window" || tool?.id === "electrical.device" || tool?.id === "equipment" || tool?.id === "register" || tool?.id === "thermostat") setPlacing({ world: ev.world, snapped: ev.snapped, altKey: ev.altKey });
    else if (placing) setPlacing(null);
    if (dragRef.current && (tool?.id === "select" || !tool)) {
      const dx = ev.snapped.x - dragRef.current.origin.x;
      const dy = ev.snapped.y - dragRef.current.origin.y;
      setTranslatePreview({ ids: dragRef.current.ids, dx, dy });
      return;
    }
    if (boxRef.current && (tool?.id === "select" || !tool)) {
      setBox({ a: boxRef.current.origin, b: ev.world });
      return;
    }
    scheduleHover(ev.world);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    // Right-button releases are handled at window capture so drags ending
    // outside this SVG are classified the same way.
    if (e.button === 2) return;
    if (e.pointerType === "touch" && touchesRef.current.delete(e.pointerId)) {
      if (pinchRef.current) {
        pinchRef.current = null;
        pinchSpentRef.current = true;
      }
      if (pinchSpentRef.current) {
        if (touchesRef.current.size === 0) pinchSpentRef.current = false;
        return;
      }
    }
    const pending = pendingClickRef.current;
    pendingClickRef.current = null;
    if (panRef.current && pending) {
      const screen = toLocal(e);
      if (Math.hypot(screen.x - pending.x, screen.y - pending.y) <= VIEW_DOUBLE_CLICK_PX) {
        if (pending.id) select(e.shiftKey ? [pending.id] : [pending.id], { additive: e.shiftKey });
        else if (!e.shiftKey) select([]);
      }
    }
    const ev = makeEvent(e);
    if (dragRef.current && (tool?.id === "select" || !tool)) {
      const dx = ev.snapped.x - dragRef.current.origin.x;
      const dy = ev.snapped.y - dragRef.current.origin.y;
      if (Math.hypot(dx, dy) >= 1) {
        const modelNow = useEditorStore.getState().model;
        dispatchBatch(moveCommandsForSelection(modelNow, dragRef.current.ids, dx, dy), "Move");
      }
    }
    if (boxRef.current && box) {
      const live = useEditorStore.getState().model;
      const hidden = effectiveHiddenIds(live, useEditorStore.getState().hiddenElementIds);
      const ids = boxSelectIds(live, activeLevelId, box.a, box.b, hidden);
      if (ids.length > 0) select(ids, { additive: e.shiftKey });
    }
    setTranslatePreview(null);
    setBox(null);
    endPan();
    dragRef.current = null;
    boxRef.current = null;
    if (tool?.onPointerUp) tool.onPointerUp(ev, getApi(tools));
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    // Trackpads emit far more wheel events than frames. Accumulate into one
    // pending navigation and commit at most once per frame.
    const pending = wheelPendingRef.current;
    const screen = toLocal(e);
    const gesture = readWheel(e.nativeEvent);
    // One frame never mixes a slide and a zoom: start a fresh pending step.
    if (pending && pending.gesture !== gesture) {
      pending.deltaX = 0;
      pending.deltaY = 0;
      pending.gesture = gesture;
    }
    if (pending) {
      pending.deltaX += e.deltaX;
      pending.deltaY += e.deltaY;
      pending.deltaMode = e.deltaMode;
      pending.ctrlKey = pending.ctrlKey || e.ctrlKey;
      pending.metaKey = pending.metaKey || e.metaKey;
      pending.x = screen.x;
      pending.y = screen.y;
    } else {
      wheelPendingRef.current = {
        deltaX: e.deltaX,
        deltaY: e.deltaY,
        deltaMode: e.deltaMode,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        gesture,
        x: screen.x,
        y: screen.y,
      };
    }
    if (wheelRafRef.current == null) {
      wheelRafRef.current = window.requestAnimationFrame(() => {
        wheelRafRef.current = null;
        const next = wheelPendingRef.current;
        wheelPendingRef.current = null;
        if (!next) return;
        commitCamera(
          nextPlanViewportFromWheel(
            viewportRef.current,
            {
              deltaX: next.deltaX,
              deltaY: next.deltaY,
              deltaMode: next.deltaMode,
              ctrlKey: next.ctrlKey,
              metaKey: next.metaKey,
              gesture: next.gesture,
            },
            { x: next.x, y: next.y },
          ),
        );
      });
    }
  };

  const viewSize = () => {
    const rect = svgRef.current?.getBoundingClientRect();
    return { w: rect?.width ?? size.w, h: rect?.height ?? size.h };
  };

  const onPlanKeyDown = (e: React.KeyboardEvent) => {
    // Only the plan itself: a key typed into something drawn over it is not ours.
    if (e.target !== e.currentTarget) return;
    // The keyboard alone can pick: ] the next piece of the floor, [ the one before, Escape lets go.
    if (!e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === "Escape" && selection.length > 0) {
        e.preventDefault();
        select([]);
        return;
      }
      if (e.key === "]" || e.key === "[") {
        const live = useEditorStore.getState();
        const hidden = effectiveHiddenIds(live.model, live.hiddenElementIds);
        const pieces = planPieces(live.model, activeLevelId, hidden, hiddenLayersFor(live, layers));
        const id = pieceForKey(pieces, live.selection[live.selection.length - 1], e.key);
        if (id) {
          e.preventDefault();
          select([id]);
          setPicked(pieces.find((p) => p.id === id)?.label ?? "");
        }
        return;
      }
    }
    const next = planCameraFromKey(viewportRef.current, e, viewSize());
    if (!next) return;
    e.preventDefault();
    commitCamera(next);
  };

  const zoomBy = (factor: number) => {
    const { w, h } = viewSize();
    commitCamera(zoomPlanCameraAt(viewportRef.current, factor, { x: w / 2, y: h / 2 }));
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target)) return;
      const state = useEditorStore.getState();
      const ids = state.selection;
      // Plain Delete never lands here: the shell keybindings take it first.
      // This still covers Delete with Cmd, Ctrl, or Alt held.
      if ((e.key === "Delete" || e.key === "Backspace") && ids.length > 0 && actions.has("edit.delete")) {
        const removable = ids.filter((id) => Boolean(state.model.elements[id]));
        if (removable.length === 0) return;
        e.preventDefault();
        dispatchBatch(deleteCommands(removable), "Delete");
        select([]);
        return;
      }
      if ((e.key === "h" || e.key === "H") && ids.length > 0 && !e.metaKey && !e.ctrlKey && actions.has("edit.hide")) {
        e.preventDefault();
        hideElements(ids);
        return;
      }
      if ((e.key === "d" || e.key === "D") && (e.metaKey || e.ctrlKey) && ids.length === 1 && actions.has("edit.duplicate")) {
        const el = state.model.elements[ids[0]!];
        if (!canDuplicateElement(el)) return;
        e.preventDefault();
        const commands = duplicateCommands(state.model, ids[0]!);
        if (commands.length === 0) return;
        dispatchBatch(commands, "Duplicate");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [actions, dispatchBatch, hideElements, select]);

  const boxRect = box
    ? {
        x: Math.min(box.a.x, box.b.x),
        y: Math.min(box.a.y, box.b.y),
        w: Math.abs(box.b.x - box.a.x),
        h: Math.abs(box.b.y - box.a.y),
      }
    : null;

  return (
    <div className="absolute inset-0">
      <AgentEffectStyles />
      <svg
        ref={svgRef}
        className="absolute inset-0 size-full touch-none overscroll-none bg-background select-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        data-plan-theme={theme}
        data-hearth-focus-quiet
        tabIndex={0}
        role="application"
        aria-roledescription="house plan"
        aria-label="House plan"
        aria-describedby={`${summaryId} ${helpId}`}
        style={{
          cursor: panning
            ? "grabbing"
            : spaceDown || !tool || tool.id === "select"
              ? "grab"
              : (tool.cursor ?? "default"),
          ...planCssVars(theme),
          ...agentCssVars(reducedMotion),
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => setPlacing(null)}
        onWheel={onWheel}
        onKeyDown={onPlanKeyDown}
        onDragStart={(e) => e.preventDefault()}
        onContextMenu={(e) => e.preventDefault()}
        onMouseDown={(e) => {
          if (isMiddlePointerButton(e.button)) e.preventDefault();
          // Left-drag pan also looks around; block the native text
          // drag-select before it starts.
          if (e.button === 0) e.preventDefault();
        }}
        onAuxClick={(e) => {
          if (isMiddlePointerButton(e.button)) e.preventDefault();
        }}
      >
      <desc id={summaryId}>{summary}</desc>
      <desc id={helpId}>{PLAN_KEYBOARD_HELP}</desc>
      <rect width="100%" height="100%" fill={paint.background} />
      <g
        ref={worldRef}
        data-hearth-plan-world
        style={{
          transform: bootTransform,
          transformBox: "view-box",
          transformOrigin: "0 0",
          willChange: "transform",
        }}
      >
        <PlanGrid scale={labelScale} minor={paint.gridMinor} major={paint.gridMajor} />
        <ViewportPlanSite size={size} site={site} scale={labelScale} line={paint.dim} setback={paint.wallContextInternal} />
        <Profiler id="plan" onRender={(_id, _phase, duration) => recordReactPerf("plan", duration)}>
        <PlanPaintLayers
          levelId={activeLevelId}
          activeSystemId={activeSystemId}
          selectionSet={selectionSet}
          hoverId={hoverId}
          labelScale={labelScale}
          snapMm={snapMm}
          draft={draft}
          hiddenElementIds={hiddenElementIds}
          hiddenSystemIds={hiddenSystemIds}
          agentHighlightMap={agentHighlightMap}
          showLabels
          chatHoverIds={chatHoverIds}
          reducedMotion={reducedMotion}
          translatePreview={translatePreview}
          newPlan={newPlan}
          preview={preview}
          writingDetail={writingDetail}
        />
        </Profiler>
        {boxRect && boxRect.w > 20 && boxRect.h > 20 ? (
          <rect
            x={boxRect.x}
            y={boxRect.y}
            width={boxRect.w}
            height={boxRect.h}
            fill={paint.boxFill}
            stroke={paint.boxStroke}
            strokeWidth={20}
            strokeDasharray="80 50"
          />
        ) : null}
        {snapHit ? (
          <g>
            <circle
              cx={snapHit.point.x}
              cy={snapHit.point.y}
              r={90}
              fill="none"
              stroke={paint.snap}
              strokeWidth={22}
            />
            <circle cx={snapHit.point.x} cy={snapHit.point.y} r={36} fill={paint.snap} />
          </g>
        ) : null}
      </g>
    </svg>
      <div role="status" aria-live="polite" className="sr-only" data-plan-picked>{picked ? `Selected: ${picked}` : ""}</div>
      <PlanZoomControls
        onZoomIn={() => zoomBy(KEY_ZOOM_STEP)}
        onZoomOut={() => zoomBy(1 / KEY_ZOOM_STEP)}
        onFit={requestFit}
      />
      <HiddenElementsBar />
      <ElementContextMenu />
    </div>
  );
}

function PlanPaintLayers({
  levelId,
  activeSystemId,
  selectionSet,
  hoverId,
  labelScale,
  snapMm,
  draft,
  hiddenElementIds,
  hiddenSystemIds,
  agentHighlightMap,
  showLabels,
  chatHoverIds,
  reducedMotion,
  translatePreview,
  newPlan,
  preview,
  writingDetail,
}: {
  /** How much is written on the plan: less where the plan is seen small in Simple mode (a phone). */
  writingDetail: "full" | "plain";
  newPlan: NewPlanState | null;
  preview: Preview | null;
  levelId: string;
  activeSystemId: string;
  selectionSet: Set<string>;
  hoverId: string | null;
  labelScale: number;
  snapMm: number;
  draft: unknown;
  hiddenElementIds: readonly string[];
  hiddenSystemIds: readonly string[];
  agentHighlightMap: Map<string, AgentHighlightKind>;
  showLabels: boolean;
  chatHoverIds: readonly string[];
  reducedMotion: boolean;
  translatePreview: { dx: number; dy: number; ids: string[] } | null;
}) {
  const drawing = useEditorStore((s) => s.drawing);
  const committed = usePaintedModel();
  const settledCommitted = useSettledModel();
  const settledHighlightList = useSettledAgentHighlights();
  useEffect(() => {
    markPaintedModelIdle();
  }, [committed]);
  // a dragged piece is outlined by the feedback and drawn moved by the preview building (`use-live-preview.ts`)
  const renderModel = committed;
  const hiddenIds = useMemo(
    () => effectiveHiddenIds(renderModel, hiddenElementIds),
    [hiddenElementIds, renderModel],
  );
  const viewModel = useMemo(
    () => filteredViewModel(renderModel, hiddenIds),
    [hiddenIds, renderModel],
  );
  const settledHiddenIds = useMemo(
    () => effectiveHiddenIds(settledCommitted, hiddenElementIds),
    [hiddenElementIds, settledCommitted],
  );
  const settledViewModel = useMemo(
    () => filteredViewModel(settledCommitted, settledHiddenIds),
    [settledCommitted, settledHiddenIds],
  );
  const settledHighlights = useMemo(
    () => highlightsToMap(settledHighlightList),
    [settledHighlightList],
  );
  const tombstones = useAgentTombstones(viewModel, reducedMotion);
  // The compiler's plan painter draws the plan: the architecture, the structure, the furniture and every trade. What is not drawn until it has made this version is nothing: the plan is blank for the moment.
  const theme = useDocumentTheme();
  const base = newPlan?.base ?? null;
  const index = newPlan?.index ?? null;
  const roomTypes = useMemo(() => {
    const out = new Map<string, RoomType>();
    if (!base) return out;
    for (const el of Object.values(base.house.elements)) if (el.kind === "room") out.set(el.id, (el as { roomType: RoomType }).roomType);
    return out;
  }, [base]);
  const paintedLayers = useMemo(() => {
    return systemsSorted()
      .filter((sys) =>
        isPlanLayerVisible({ systemId: sys.id, hiddenSystemIds }),
      )
      .slice()
      .sort(
        (a, b) => planLayerPaintOrder(a.id, activeSystemId) - planLayerPaintOrder(b.id, activeSystemId),
      );
  }, [activeSystemId, hiddenSystemIds]);
  const planBackground = planPaintFor(theme).background;
  return (
    <>
      {base && newPlan ? (
        <NewPlanLayer
          compiled={newPlan.shown ?? base}
          transient={newPlan.shown !== base}
          levelId={levelId}
          ratio={newPlan.ratio}
          opacity={planLayerPaint(planLayerRole("architecture", activeSystemId)).opacity}
          fills={activeSystemId === "architecture"}
          dark={theme === "dark"}
          background={planBackground}
          leaveOut={newPlan.leaveOut}
          trades={newPlan.trades}
          detail={writingDetail}
        />
      ) : null}
      {paintedLayers.map((sys) => {
        const on = sys.id === activeSystemId;
        // what the compiler draws it draws: a layer here is one it has no products for (the finishes)
        if (!sys.renderLayer) return null;
        const role = planLayerRole(sys.id, activeSystemId);
        const liveDuringTurn = on;
        return (
          <PlanSystemLayer
            key={sys.id}
            system={sys}
            model={drawing && !liveDuringTurn ? settledViewModel : viewModel}
            levelId={levelId}
            activeSystemId={activeSystemId}
            active={on}
            role={role}
            selection={selectionSet}
            hoveredId={null}
            labelScale={labelScale}
            snapMm={snapMm}
            draft={draft as RenderContext["draft"]}
            hiddenElementIds={drawing && !liveDuringTurn ? settledHiddenIds : hiddenIds}
            agentHighlights={
              drawing && !liveDuringTurn ? settledHighlights : agentHighlightMap
            }
            showLabels={showLabels}
          />
        );
      })}
      {base && index ? (
        <NewPlanFeedback
          compiled={base}
          index={index}
          selection={selectionSet}
          hoveredId={hoverId}
          highlights={agentHighlightMap}
          roomTypes={roomTypes}
          drag={translatePreview ? { ids: new Set(translatePreview.ids), dx: translatePreview.dx, dy: translatePreview.dy } : null}
        />
      ) : null}
      {base ? <NewPlanDraft model={viewModel} draft={draft as ToolDraft | null} opening={preview?.opening ?? null} fixture={preview?.fixture ?? null} device={preview?.device ?? null} pixelsPerMm={labelScale} /> : null}
      <AgentPlanOverlay
        model={viewModel}
        levelId={levelId}
        highlights={agentHighlightMap}
        tombstones={tombstones}
        hoverIds={chatHoverIds}
      />
      <IssuePlanOverlay model={viewModel} levelId={levelId} />
    </>
  );
}

const PlanSystemLayer = memo(function PlanSystemLayer({
  system,
  model,
  levelId,
  activeSystemId,
  active,
  role,
  selection,
  hoveredId,
  labelScale,
  snapMm,
  draft,
  hiddenElementIds,
  agentHighlights,
  showLabels,
}: {
  system: SystemModule;
  model: HouseModel;
  levelId: string;
  activeSystemId: string;
  active: boolean;
  role: ReturnType<typeof planLayerRole>;
  selection: ReadonlySet<string>;
  hoveredId: string | null;
  labelScale: number;
  snapMm: number;
  draft: RenderContext["draft"];
  hiddenElementIds: ReadonlySet<string>;
  agentHighlights: ReadonlyMap<string, AgentHighlightKind>;
  showLabels: boolean;
}) {
  const layerPaint = planLayerPaint(role);
  return (
    <g
      pointerEvents="none"
      className="hearth-system-layer"
      data-active={active ? "true" : "false"}
      data-layer-role={role}
      style={{ opacity: layerPaint.opacity }}
    >
      {system.renderLayer?.({
        model,
        levelId,
        activeSystemId,
        isActive: active,
        selection,
        hoveredId,
        viewport: { panX: 0, panY: 0, scale: labelScale },
        snapMm,
        pixelsPerMm: labelScale,
        draft,
        hiddenElementIds,
        agentHighlights,
        showLabels,
      })}
    </g>
  );
});
