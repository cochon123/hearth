"use client";

import type { VisitBuilding } from "@hearth/scene";
import type { HouseModel } from "@/core/model/types";
import { create } from "zustand";
import {
  DEFAULT_EXPLORE_PREFS,
  DEFAULT_XRAY,
  type ExploreAnnotation,
  type ExploreHit,
  type ExploreNavMode,
  type ExploreNavTarget,
  type ExplorePanel,
  type ExplorePose,
  type ExploreQuality,
  type ExploreShot,
  type ExploreShotResult,
  type ExploreViewPrefs,
  type PlanPoint,
  type XraySpec,
  readExploreQuality,
} from "./contracts";

export type WalkthroughTool = "select" | "measure" | "note";
export type MouseLook = "drag" | "capture";

/**
 * Explore runtime state. No `three` here: the overlay, the chat and the AI
 * tools read this store without loading the renderer.
 *
 * High-frequency values (camera every frame) stay inside the
 * renderer. `pose` and `lookingAt` are published a few times a second.
 */

const PREFS_KEY = "hearth.explore.prefs.v1";

export type ExploreStatus = "idle" | "preparing" | "ready" | "error";

/** Reads the canvas as a JPEG data URL, longest edge ≤ maxEdge. Null if nothing is drawn. */
export type ExploreCapture = (maxEdge?: number) => Promise<string | null>;
/** Pictures framed by the AI, in order; the person's view does not move. */
export type ExplorePhotographer = (shots: readonly ExploreShot[], maxEdge?: number) => Promise<ExploreShotResult[]>;

export interface ExploreState extends ExploreViewPrefs {
  status: ExploreStatus;
  /** 0–1 with a short person-facing step, while preparing. */
  progress: { label: string; fraction: number };
  error: string | null;
  pose: ExplorePose | null;
  /** What sits under the centre of the view. */
  lookingAt: ExploreHit | null;
  /** The surface the person clicked; also drives the editor selection. */
  picked: ExploreHit | null;
  /**
   * How a mouse looks around: "drag" (press and drag, as on a phone; a click
   * picks, a double-click walks there) or "capture" (a click takes the mouse
   * for looking until Esc). Simple mode drags; Architect captures.
   */
  mouseLook: MouseLook;
  /** The mouse is captured for looking around the house. */
  pointerLocked: boolean;
  xray: XraySpec;
  /** Floors being rendered in X-ray, including the destination during a move. */
  xrayLevelIds: readonly string[] | null;
  annotations: ExploreAnnotation[];
  panels: ExplorePanel[];
  navRequest: { nonce: number; target: ExploreNavTarget } | null;
  navMode: ExploreNavMode;
  /** Send a picture of the view with each chat message while exploring. */
  includeView: boolean;
  capture: ExploreCapture | null;
  /** The house the walkthrough has built and is showing (the line the canvases draw, `view-line.ts`): what a picture waits for. */
  shownModel: HouseModel | null;
  setShownModel: (model: HouseModel | null) => void;
  /** The compiler's building of that house, as the visit reads it: the minimap draws it. */
  shownVisit: VisitBuilding | null;
  setShownVisit: (visit: VisitBuilding | null) => void;
  photographer: ExplorePhotographer | null;
  /** Prepare the walkthrough out of sight (for pictures) even though the person is elsewhere. */
  outOfSight: boolean;
  /** What a click in the house does: pick a surface, measure, or pin a note. */
  tool: WalkthroughTool;
  /** First end of a measurement, while waiting for the second click. */
  measureFrom: ExploreHit | null;
  /** Surface under the pointer, while stretching a measurement. */
  measureHover: ExploreHit | null;
  /** Where a note will sit, while the person is writing it. */
  noteDraft: PlanPoint | null;
  /** Hide furniture so the rooms read as empty. */
  empty: boolean;
  /** A tap on the floor has just shown its card and a second tap may still follow: the card lets that tap through to the view. */
  settlingTap: boolean;
  /** A previous visit is kept so the person can hold to see before. */
  hasBefore: boolean;
  /** Show the kept previous visit instead of the current one. */
  comparing: boolean;

  setStatus: (status: ExploreStatus, error?: string | null) => void;
  setProgress: (label: string, fraction: number) => void;
  setPose: (pose: ExplorePose | null) => void;
  setLookingAt: (hit: ExploreHit | null) => void;
  setPicked: (hit: ExploreHit | null) => void;
  setPointerLocked: (locked: boolean) => void;
  setMouseLook: (mouseLook: MouseLook) => void;
  setXray: (patch: Partial<XraySpec>) => void;
  setXrayLevels: (levelIds: readonly string[]) => void;
  toggleXray: () => void;
  setAnnotations: (items: ExploreAnnotation[]) => void;
  addAnnotations: (items: ExploreAnnotation[]) => void;
  removeAnnotations: (ids?: string[]) => void;
  upsertPanel: (panel: ExplorePanel) => void;
  removePanel: (id: string) => void;
  /** Change a control's shown value without running it (after a commit, or when the house changes). */
  setPanelValue: (panelId: string, controlId: string, value: string | number | boolean) => void;
  requestNav: (target: ExploreNavTarget) => void;
  setNavMode: (mode: ExploreNavMode) => void;
  setIncludeView: (value: boolean) => void;
  registerCapture: (fn: ExploreCapture | null) => void;
  registerPhotographer: (fn: ExplorePhotographer | null) => void;
  prepareOutOfSight: () => void;
  setQuality: (quality: ExploreQuality) => void;
  setTimeOfDay: (hours: number) => void;
  setExposure: (stops: number) => void;
  setTool: (tool: WalkthroughTool) => void;
  setMeasureFrom: (hit: ExploreHit | null) => void;
  setMeasureHover: (hit: ExploreHit | null) => void;
  setNoteDraft: (point: PlanPoint | null) => void;
  clearTool: () => void;
  setEmpty: (empty: boolean) => void;
  setSettlingTap: (settling: boolean) => void;
  setHasBefore: (hasBefore: boolean) => void;
  setComparing: (comparing: boolean) => void;
  /** Forget per-visit state when disposing the renderer or switching houses. Panels stay. */
  resetVisit: () => void;
}

function loadPrefs(): ExploreViewPrefs {
  if (typeof window === "undefined") return DEFAULT_EXPLORE_PREFS;
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_EXPLORE_PREFS;
    const parsed = JSON.parse(raw) as Partial<ExploreViewPrefs>;
    return {
      quality: readExploreQuality(parsed.quality) ?? DEFAULT_EXPLORE_PREFS.quality,
      timeOfDay: clampNumber(parsed.timeOfDay, 0, 24, DEFAULT_EXPLORE_PREFS.timeOfDay),
      exposure: clampNumber(parsed.exposure, -3, 3, DEFAULT_EXPLORE_PREFS.exposure),
    };
  } catch {
    return DEFAULT_EXPLORE_PREFS;
  }
}

function savePrefs(prefs: ExploreViewPrefs): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Storage full or blocked: the view still works with in-memory prefs.
  }
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

let navNonce = 0;

export const useExploreStore = create<ExploreState>((set, get) => {
  const persist = () => {
    const { quality, timeOfDay, exposure } = get();
    savePrefs({ quality, timeOfDay, exposure });
  };
  return {
    ...loadPrefs(),
    status: "idle",
    progress: { label: "", fraction: 0 },
    error: null,
    pose: null,
    lookingAt: null,
    picked: null,
    pointerLocked: false,
    mouseLook: "drag",
    xray: DEFAULT_XRAY,
    xrayLevelIds: null,
    annotations: [],
    panels: [],
    navRequest: null,
    navMode: "walk",
    includeView: true,
    capture: null,
    shownModel: null,
    setShownModel: (model) => set({ shownModel: model }),
    shownVisit: null,
    setShownVisit: (visit) => set({ shownVisit: visit }),
    photographer: null,
    outOfSight: false,
    tool: "select",
    measureFrom: null,
    measureHover: null,
    noteDraft: null,
    empty: false,
    settlingTap: false,
    hasBefore: false,
    comparing: false,

    setStatus: (status, error = null) => set({ status, error }),
    setProgress: (label, fraction) => set({ progress: { label, fraction: Math.min(1, Math.max(0, fraction)) } }),
    setPose: (pose) => set({ pose }),
    setLookingAt: (hit) => set({ lookingAt: hit }),
    setPicked: (hit) => set({ picked: hit }),
    setPointerLocked: (pointerLocked) => set({ pointerLocked }),
    setMouseLook: (mouseLook) => set({ mouseLook }),
    setXray: (patch) => set({ xray: { ...get().xray, ...patch } }),
    setXrayLevels: (levelIds) => {
      const previous = get().xrayLevelIds;
      if (previous?.length === levelIds.length && previous.every((id, index) => id === levelIds[index])) return;
      set({ xrayLevelIds: levelIds });
    },
    toggleXray: () => set({ xray: { ...get().xray, on: !get().xray.on } }),
    setAnnotations: (items) => set({ annotations: items }),
    addAnnotations: (items) => {
      const ids = new Set(items.map((item) => item.id));
      set({ annotations: [...get().annotations.filter((a) => !ids.has(a.id)), ...items] });
    },
    removeAnnotations: (ids) => {
      if (!ids) {
        set({ annotations: [] });
        return;
      }
      const drop = new Set(ids);
      set({ annotations: get().annotations.filter((a) => !drop.has(a.id)) });
    },
    upsertPanel: (panel) => {
      const panels = get().panels;
      const index = panels.findIndex((p) => p.id === panel.id);
      // One panel at a time: a new one takes the place of whatever was showing.
      set({ panels: index === -1 ? [panel] : panels.map((p, i) => (i === index ? panel : p)) });
    },
    removePanel: (id) => set({ panels: get().panels.filter((p) => p.id !== id) }),
    setPanelValue: (panelId, controlId, value) =>
      set({
        panels: get().panels.map((panel) =>
          panel.id !== panelId
            ? panel
            : {
                ...panel,
                controls: panel.controls.map((control) =>
                  control.id === controlId && control.type !== "note" && control.type !== "button"
                    ? ({ ...control, value } as typeof control)
                    : control,
                ),
              },
        ),
      }),
    requestNav: (target) => {
      navNonce += 1;
      set({ navRequest: { nonce: navNonce, target } });
    },
    setNavMode: (mode) => set({ navMode: mode }),
    setIncludeView: (value) => set({ includeView: value }),
    registerCapture: (fn) => set({ capture: fn }),
    registerPhotographer: (fn) => set({ photographer: fn }),
    prepareOutOfSight: () => { if (!get().outOfSight) set({ outOfSight: true }); },
    setQuality: (quality) => {
      set({ quality });
      persist();
    },
    setTimeOfDay: (hours) => {
      set({ timeOfDay: clampNumber(hours, 0, 24, DEFAULT_EXPLORE_PREFS.timeOfDay) });
      persist();
    },
    setExposure: (stops) => {
      set({ exposure: clampNumber(stops, -3, 3, 0) });
      persist();
    },
    setTool: (tool) => {
      const next = get().tool === tool ? "select" : tool;
      set({
        tool: next,
        measureFrom: null,
        measureHover: null,
        noteDraft: null,
        picked: next === "select" ? get().picked : null,
      });
    },
    setMeasureFrom: (hit) => set({ measureFrom: hit, measureHover: hit }),
    setMeasureHover: (hit) => set({ measureHover: hit }),
    setNoteDraft: (point) => set({ noteDraft: point }),
    clearTool: () => set({ tool: "select", measureFrom: null, measureHover: null, noteDraft: null }),
    setEmpty: (empty) => set({ empty }),
    setSettlingTap: (settlingTap) => set({ settlingTap }),
    setHasBefore: (hasBefore) => set({ hasBefore, comparing: hasBefore ? get().comparing : false }),
    setComparing: (comparing) => set({ comparing: comparing && get().hasBefore }),
    resetVisit: () =>
      set({
        status: "idle",
        outOfSight: false,
        progress: { label: "", fraction: 0 },
        error: null,
        shownModel: null,
        shownVisit: null,
        pose: null,
        xrayLevelIds: null,
        lookingAt: null,
        picked: null,
        pointerLocked: false,
        annotations: [],
        navRequest: null,
        navMode: "walk",
        tool: "select",
        measureFrom: null,
        measureHover: null,
        noteDraft: null,
        empty: false,
        settlingTap: false,
        hasBefore: false,
        comparing: false,
      }),
  };
});

/** Longest the AI waits for the walkthrough to be ready for pictures (a large house takes a while the first time). */
const PHOTOGRAPHER_WAIT_MS = 120_000;

/**
 * Pictures the AI frames itself. Opens the walkthrough out of sight when the
 * person has not been in it yet; what they see does not change.
 */
export async function takeExploreShots(shots: readonly ExploreShot[], maxEdge = 1024, waitMs = PHOTOGRAPHER_WAIT_MS): Promise<ExploreShotResult[]> {
  const store = useExploreStore;
  if (!store.getState().photographer) store.getState().prepareOutOfSight();
  const until = Date.now() + waitMs;
  while (!store.getState().photographer) {
    if (store.getState().status === "error" || Date.now() > until) {
      return shots.map(() => ({ ok: false, reason: "The walkthrough could not get ready for pictures." }));
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  try {
    return await store.getState().photographer!(shots, maxEdge);
  } catch {
    return shots.map(() => ({ ok: false, reason: "The picture did not come out." }));
  }
}

/** Picture of the walkthrough for the chat, or null when it is not on screen. */
export async function captureExploreView(maxEdge = 1024): Promise<string | null> {
  const capture = useExploreStore.getState().capture;
  if (!capture) return null;
  try {
    return await capture(maxEdge);
  } catch {
    return null;
  }
}


/**
 * Wait until the walkthrough shows this house (it builds the line the canvases draw a moment after the line changes), so that a picture is of it. Gives up after `timeoutMs`, and at once where no
 * walkthrough is on screen: a picture is then not possible and says so.
 */
export function whenExploreShows(model: object, timeoutMs = 8000): Promise<void> {
  const state = () => useExploreStore.getState();
  if (!state().capture || state().shownModel === model) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      off();
      resolve();
    };
    const off = useExploreStore.subscribe((s) => {
      if (s.shownModel === model || !s.capture) done();
    });
    const timer = setTimeout(done, timeoutMs);
  });
}
