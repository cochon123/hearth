"use client";

import { flushSync } from "react-dom";
import { createId } from "@/core/ids";
import { DEFAULTS } from "@/core/model/defaults";
import type { RoomType } from "@/core/model/defaults";
import type { DoorElement, HouseElement, RoomElement, WallElement, WindowElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { createEmptyHouse } from "@/core/samples/empty";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { resolveProjectId, usePanelStore } from "@/editor/shell/panel-store";
import { pickAt, pickIndexOf } from "@/editor/canvas/new-pick";
import { PICK_SYSTEMS } from "@/editor/canvas/new-plan";
import { compiledHouseOf } from "@/editor/compiled-house";
import { layoutSnapshot, openLiveStudio } from "@/editor/perf/villa-bench";
import { typicalOrbitStats } from "@/editor/perf/bench-metrics";
import { gpuFromScratchCanvas, type GpuInfo } from "@/editor/perf/gpu-info";

const CANVAS_BENCH_SIZES = [0, 120, 500, 1000];

/**
 * Vsync-independent interaction bench.
 *
 * rAF fps is meaningless in environments without a reliable vsync signal
 * (software GL flips between the display clock and a synthetic 60Hz
 * fallback, pinning samples at exactly 16.7ms). So each phase measures:
 *  - commit: synchronous React render+commit cost per interaction, via
 *    flushSync + performance.now. Deterministic, no display clock involved.
 *  - jank: rAF frames >=50/>=100ms observed during the phase (real stalls).
 *  - longTasks: main-thread tasks >=50ms attributed to the phase window.
 */
interface CommitStats {
  p50: number;
  p95: number;
  max: number;
  steps: number;
}

interface PhaseStats {
  commit: CommitStats;
  jank50: number;
  jank100: number;
  longTasks: number;
}

interface CanvasSizeResult {
  size: number;
  elements: number;
  live: { shellState: string | null; canvas: boolean; three: boolean; draftHero: boolean };
  three: { calls: number; triangles: number; meshes: number; geometries: number } | null;
  orbit: { calls: number; triangles: number; maxCalls: number } | null;
  pan: PhaseStats;
  zoom: PhaseStats;
  hover: PhaseStats;
  select: PhaseStats;
  hitPerCallMs: CommitStats;
}

interface CanvasPerfResult {
  label: string;
  demo: boolean;
  gpu: GpuInfo;
  layout: { shellState: string | null; canvas: boolean; viewMode: string };
  memoryMb: { start: number | null; end: number | null; peak: number | null };
  sizes: CanvasSizeResult[];
}

const ROOM_TYPES: RoomType[] = ["living", "bedroom", "kitchen", "bathroom", "hall", "office"];
const GRID_MM = 4000;

function buildGridHouse(targetWalls: number): HouseModel {
  const base = createEmptyHouse();
  const levelId = base.levels[0]!.id;
  if (targetWalls <= 0) {
    return { ...base, id: "house_perf_canvas_0", name: "Canvas bench (empty)" };
  }
  const cols = Math.max(2, Math.ceil(Math.sqrt(targetWalls / 2)));
  const rows = Math.max(2, Math.ceil(targetWalls / 2 / cols));
  const elements: Record<string, HouseElement> = {};
  let walls = 0;
  const addWall = (ax: number, ay: number, bx: number, by: number) => {
    if (walls >= targetWalls) return;
    const wall: WallElement = {
      id: createId("bench-wall"),
      kind: "wall",
      systemId: "architecture",
      levelId,
      a: { x: ax, y: ay },
      b: { x: bx, y: by },
      thicknessMm: 200,
      heightMm: DEFAULTS.levelHeightMm,
      isLoadBearing: false,
      wallRole: walls % 5 === 0 ? "external" : "internal",
    };
    elements[wall.id] = wall;
    walls += 1;
  };
  for (let r = 0; r <= rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      addWall(c * GRID_MM, r * GRID_MM, (c + 1) * GRID_MM, r * GRID_MM);
    }
  }
  for (let c = 0; c <= cols; c += 1) {
    for (let r = 0; r < rows; r += 1) {
      addWall(c * GRID_MM, r * GRID_MM, c * GRID_MM, (r + 1) * GRID_MM);
    }
  }
  let rooms = 0;
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      if ((r + c) % 2 !== 0) continue;
      const x0 = c * GRID_MM + 120;
      const y0 = r * GRID_MM + 120;
      const x1 = (c + 1) * GRID_MM - 120;
      const y1 = (r + 1) * GRID_MM - 120;
      const room: RoomElement = {
        id: createId("bench-room"),
        kind: "room",
        systemId: "architecture",
        levelId,
        name: `Room ${r}x${c}`,
        polygon: [
          { x: x0, y: y0 },
          { x: x1, y: y0 },
          { x: x1, y: y1 },
          { x: x0, y: y1 },
        ],
        roomType: ROOM_TYPES[rooms % ROOM_TYPES.length]!,
      };
      elements[room.id] = room;
      rooms += 1;
    }
  }
  // Doors and windows so hover/select measure the memoized opening meshes,
  // not just walls and slabs.
  const wallList = Object.values(elements).filter((el): el is WallElement => el.kind === "wall");
  const openingBudget = Math.max(0, Math.floor(targetWalls / 4));
  let openings = 0;
  for (const wall of wallList) {
    if (openings >= openingBudget) break;
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
    if (len < DEFAULTS.doorWidthMm + 800) continue;
    if (openings % 2 === 0) {
      const door: DoorElement = {
        id: createId("bench-door"),
        kind: "door",
        systemId: "architecture",
        levelId,
        hostId: wall.id,
        wallId: wall.id,
        offsetMm: 800,
        widthMm: DEFAULTS.doorWidthMm,
        heightMm: DEFAULTS.doorHeightMm,
        swing: openings % 4 === 0 ? "left" : "right",
        doorType: "single",
      };
      elements[door.id] = door;
    } else {
      const win: WindowElement = {
        id: createId("bench-window"),
        kind: "window",
        systemId: "architecture",
        levelId,
        hostId: wall.id,
        wallId: wall.id,
        offsetMm: 1400,
        widthMm: DEFAULTS.windowWidthMm,
        heightMm: DEFAULTS.windowHeightMm,
        sillHeightMm: DEFAULTS.windowSillMm,
      };
      elements[win.id] = win;
    }
    openings += 1;
  }
  const now = new Date().toISOString();
  return {
    ...base,
    id: `house_perf_canvas_${targetWalls}`,
    name: `Canvas bench (${Object.keys(elements).length} elements)`,
    elements,
    createdAt: now,
    updatedAt: now,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function heapMb(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  if (!memory || typeof memory.usedJSHeapSize !== "number") return null;
  return Number((memory.usedJSHeapSize / (1024 * 1024)).toFixed(2));
}

function frames(duration: number): Promise<void> {
  return new Promise((resolve) => {
    let left = duration;
    const tick = () => {
      left -= 1;
      if (left <= 0) resolve();
      else window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  });
}

function summarizeCommits(ms: number[]): CommitStats {
  const sorted = [...ms].sort((a, b) => a - b);
  const round2 = (n: number) => Number(n.toFixed(2));
  return {
    p50: round2(percentile(sorted, 50)),
    p95: round2(percentile(sorted, 95)),
    max: round2(sorted[sorted.length - 1] ?? 0),
    steps: sorted.length,
  };
}

/** Deterministic RNG so every run replays the exact same session. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Burst {
  commits: number[];
  jank50: number;
  jank100: number;
  longTasks: number;
}

function combineBursts(bursts: Burst[]): PhaseStats {
  return {
    commit: summarizeCommits(bursts.flatMap((b) => b.commits)),
    jank50: bursts.reduce((s, b) => s + b.jank50, 0),
    jank100: bursts.reduce((s, b) => s + b.jank100, 0),
    longTasks: bursts.reduce((s, b) => s + b.longTasks, 0),
  };
}

interface JankSampler {
  stop: () => { over50: number; over100: number; peakHeap: number | null };
}

function startJankSampler(): JankSampler {
  let over50 = 0;
  let over100 = 0;
  let peakHeap = heapMb();
  let last = performance.now();
  let frame = 0;
  const tick = (now: number) => {
    const dt = now - last;
    last = now;
    if (dt >= 50 && dt < 5_000) over50 += 1;
    if (dt >= 100 && dt < 5_000) over100 += 1;
    const heap = heapMb();
    if (heap != null) peakHeap = peakHeap == null ? heap : Math.max(peakHeap, heap);
    frame = window.requestAnimationFrame(tick);
  };
  frame = window.requestAnimationFrame(tick);
  return {
    stop: () => {
      window.cancelAnimationFrame(frame);
      return { over50, over100, peakHeap };
    },
  };
}

interface LongtaskWatcher {
  countBetween: (t0: number, t1: number) => number;
  stop: () => void;
}

function startLongtaskWatcher(): LongtaskWatcher {
  const tasks: { start: number; duration: number }[] = [];
  let observer: PerformanceObserver | null = null;
  try {
    observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.duration >= 50) tasks.push({ start: entry.startTime, duration: entry.duration });
      }
    });
    observer.observe({ entryTypes: ["longtask"] });
  } catch {
    observer = null;
  }
  return {
    countBetween: (t0, t1) => tasks.filter((t) => t.start >= t0 && t.start <= t1).length,
    stop: () => observer?.disconnect(),
  };
}

/** Deterministic pseudo-random points across the grid extent. */
function probePoints(count: number, extentMm: number): { x: number; y: number }[] {
  let seed = 0x9e3779b9;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < count; i += 1) {
    pts.push({ x: next() * extentMm, y: next() * extentMm });
  }
  return pts;
}

async function runPan(
  watch: LongtaskWatcher,
  rng: () => number,
  steps: number,
  wait: () => Promise<void>,
  erratic: boolean,
): Promise<Burst> {
  const base = { ...useEditorStore.getState().viewport };
  const commits: number[] = [];
  const sampler = startJankSampler();
  const t0 = performance.now();
  let x = base.panX;
  let y = base.panY;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < steps; i += 1) {
    // Random walk with momentum like a hand on a trackpad, not a ruler.
    if (erratic) {
      dx = dx * 0.7 + (rng() * 2 - 1) * 44;
      dy = dy * 0.7 + (rng() * 2 - 1) * 44;
      x += dx;
      y += dy;
    } else {
      x = base.panX + i * 12;
      y = base.panY;
    }
    const step = { panX: x, panY: y, scale: base.scale };
    const c0 = performance.now();
    flushSync(() => useEditorStore.getState().setViewport(step));
    commits.push(performance.now() - c0);
    await wait();
  }
  const t1 = performance.now();
  const { over50, over100 } = sampler.stop();
  useEditorStore.getState().setViewport(base);
  await frames(5);
  return { commits, jank50: over50, jank100: over100, longTasks: watch.countBetween(t0, t1) };
}

function readThreeInfo(): { calls: number; triangles: number; meshes: number; geometries: number } | null {
  const info = (window as Window & { __HEARTH_THREE_INFO?: CanvasSizeResult["three"] }).__HEARTH_THREE_INFO ?? null;
  return info;
}

/** Camera-only frames: genuine orbits through CameraControls, no scene change. */
async function runOrbit(rng: () => number, ticks: number, erratic: boolean) {
  const samples: { calls: number; triangles: number }[] = [];
  for (let i = 0; i < ticks; i += 1) {
    if (erratic) {
      // Mostly gentle orbiting, occasional fast spin, regular dolly in/out.
      const spin = rng() < 0.12 ? 0.22 + rng() * 0.15 : 0.03 + rng() * 0.05;
      const detail = {
        az: spin,
        pol: rng() < 0.25 ? (rng() - 0.5) * 0.06 : 0,
        dolly: i % 5 === 0 ? (i % 10 === 0 ? 0.94 + rng() * 0.03 : 1.03 + rng() * 0.03) : 1,
      };
      window.dispatchEvent(new CustomEvent("hearth:orbit-tick", { detail }));
    } else {
      window.dispatchEvent(new Event("hearth:orbit-tick"));
    }
    await frames(2);
    const info = readThreeInfo();
    if (info) samples.push({ calls: info.calls, triangles: info.triangles });
  }
  return typicalOrbitStats(samples);
}

async function runZoom(
  watch: LongtaskWatcher,
  rng: () => number,
  steps: number,
  wait: () => Promise<void>,
  erratic: boolean,
): Promise<Burst> {
  const base = { ...useEditorStore.getState().viewport };
  const commits: number[] = [];
  const sampler = startJankSampler();
  const t0 = performance.now();
  const lo = Math.log(base.scale * 0.3);
  const hi = Math.log(base.scale * 4);
  let logScale = Math.log(base.scale);
  let x = base.panX;
  let y = base.panY;
  for (let i = 0; i < steps; i += 1) {
    let scale: number;
    if (erratic) {
      // Zoom in and out around wandering focal points, like inspecting rooms.
      logScale = Math.min(hi, Math.max(lo, logScale + (rng() * 2 - 1) * 0.22));
      scale = Math.exp(logScale);
      x += (rng() * 2 - 1) * 60;
      y += (rng() * 2 - 1) * 60;
    } else {
      scale = base.scale * Math.pow(1.03, i + 1);
      x = base.panX;
      y = base.panY;
    }
    const next = { panX: x, panY: y, scale };
    const c0 = performance.now();
    flushSync(() => useEditorStore.getState().setViewport(next));
    commits.push(performance.now() - c0);
    await wait();
  }
  const t1 = performance.now();
  const { over50, over100 } = sampler.stop();
  useEditorStore.getState().setViewport(base);
  await frames(5);
  return { commits, jank50: over50, jank100: over100, longTasks: watch.countBetween(t0, t1) };
}

async function runHit(extentMm: number): Promise<CommitStats> {
  // picking is the compiler's geometry now: the building is made once, as the plan does, and the pointer's points are looked up in the index of the storey on show
  const st = useEditorStore.getState();
  const compiled = await compiledHouseOf(st.model);
  const index = compiled ? pickIndexOf(compiled, st.activeLevelId) : null;
  const points = probePoints(240, Math.max(extentMm, GRID_MM));
  const systems = new Set(PICK_SYSTEMS);
  const ms: number[] = [];
  for (const p of points) {
    const t0 = performance.now();
    if (index) pickAt(index, p, { systems, prefer: st.activeSystemId });
    ms.push(performance.now() - t0);
  }
  await frames(3);
  return summarizeCommits(ms);
}

async function runHover(
  ids: string[],
  watch: LongtaskWatcher,
  rng: () => number,
  steps: number,
  wait: () => Promise<void>,
  erratic: boolean,
): Promise<Burst> {
  const commits: number[] = [];
  const sampler = startJankSampler();
  const t0 = performance.now();
  for (let i = 0; i < steps; i += 1) {
    // Wander across elements with revisits and occasional mouse-leave.
    const id =
      ids.length === 0 ? null : erratic && rng() < 0.06 ? null : (ids[Math.floor(rng() * ids.length)] ?? ids[i % ids.length]!);
    const sequential = ids[i % Math.max(ids.length, 1)] ?? null;
    const next = erratic ? id : sequential;
    const c0 = performance.now();
    flushSync(() => useEditorStore.getState().setHover(next));
    commits.push(performance.now() - c0);
    await wait();
  }
  useEditorStore.getState().setHover(null);
  await frames(3);
  const t1 = performance.now();
  const { over50, over100 } = sampler.stop();
  return { commits, jank50: over50, jank100: over100, longTasks: watch.countBetween(t0, t1) };
}

async function runSelect(
  ids: string[],
  watch: LongtaskWatcher,
  rng: () => number,
  steps: number,
  wait: () => Promise<void>,
  erratic: boolean,
): Promise<Burst> {
  const commits: number[] = [];
  const sampler = startJankSampler();
  const t0 = performance.now();
  for (let i = 0; i < steps; i += 1) {
    // Click around with revisits, periodic deselect like changing your mind.
    const next: string[] =
      ids.length === 0 || (erratic && i % 8 === 7)
        ? []
        : [ids[Math.floor(rng() * ids.length)] ?? ids[i % ids.length]!].filter(Boolean);
    const sequential = i % 8 === 7 || ids.length === 0 ? [] : [ids[i % ids.length]!];
    const pick = erratic ? next : sequential;
    const c0 = performance.now();
    flushSync(() => useEditorStore.getState().select(pick));
    commits.push(performance.now() - c0);
    await wait();
  }
  useEditorStore.getState().select([]);
  await frames(3);
  const t1 = performance.now();
  const { over50, over100 } = sampler.stop();
  return { commits, jank50: over50, jank100: over100, longTasks: watch.countBetween(t0, t1) };
}

/** Panel slices are keyed by model id, so every loadModel needs a fresh dock. */
function dockCurrentModel(): string {
  const experience = useExperienceStore.getState();
  const projectId = resolveProjectId({
    projectPath: experience.project?.path,
    projectName: experience.project?.name,
    houseId: useEditorStore.getState().model.id,
  });
  const panels = usePanelStore.getState();
  panels.setActiveProjectId(projectId);
  panels.setCanvasOpen(true, projectId);
  panels.openCanvasOnFirstTurn(projectId);
  panels.setCanvasExpanded(false, projectId);
  if (useEditorStore.getState().viewMode !== "split") {
    useEditorStore.getState().setViewMode("split");
  }
  return projectId;
}

async function requireLiveCanvas(size: number): Promise<{ shellState: string | null; canvas: boolean; three: boolean; draftHero: boolean }> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    dockCurrentModel();
    const snap = layoutSnapshot();
    const live =
      (snap.shellState === "docked" || snap.shellState === "expanded") &&
      snap.canvasOpenAttr === "true" &&
      snap.canvas &&
      snap.three &&
      !snap.draftHero &&
      snap.viewMode === "split";
    if (live) {
      await frames(5);
      const confirm = layoutSnapshot();
      return { shellState: confirm.shellState, canvas: confirm.canvas, three: confirm.three, draftHero: confirm.draftHero };
    }
    await new Promise<void>((resolve) => window.setTimeout(resolve, 50));
  }
  const failed = layoutSnapshot();
  throw new Error(
    `Canvas bench size ${size} never showed a live canvas ` +
      `(shell=${failed.shellState ?? "unknown"} canvas=${failed.canvas} three=${failed.three} ` +
      `draftHero=${failed.draftHero} view=${failed.viewMode}).`,
  );
}

/** Prefer the GPU string published by the live 3D canvas, not a throwaway context. */
function gpuInfo(): GpuInfo {
  const live = (window as Window & { __HEARTH_THREE_GPU?: GpuInfo }).__HEARTH_THREE_GPU;
  if (live?.renderer) return live;
  return gpuFromScratchCanvas();
}

export async function runCanvasBench(
  label = "canvas",
  sizes: readonly number[] = CANVAS_BENCH_SIZES,
  signal?: AbortSignal,
  opts?: { demo?: boolean },
): Promise<CanvasPerfResult> {
  const demo = opts?.demo === true;
  const stepWait = async () => {
    if (demo) await new Promise<void>((resolve) => window.setTimeout(resolve, 280));
    else await frames(1);
  };
  // Fewer, slower steps in demo mode so a human can watch the canvas.
  // Commit timings stay valid; jank counts are diluted by design.
  const PAN_STEPS = demo ? 30 : 90;
  const ZOOM_STEPS = demo ? 12 : 24;
  const ORBIT_TICKS = demo ? 10 : 10;
  const HOVER_STEPS = demo ? 12 : 40;
  const SELECT_STEPS = demo ? 8 : 24;
  // Measurement sessions replay several erratic rounds per size, seeded for
  // reproducibility: random-walk pans, in/out zoom cycles, varied orbit
  // spins with dolly, shuffled hovers with revisits, select/deselect bursts.
  const ROUNDS = demo ? 1 : 5;
  const erratic = !demo;
  const setStatus = (status: string) => {
    (window as Window & { __HEARTH_PERF_STATUS?: string }).__HEARTH_PERF_STATUS = status;
  };
  // In demo mode pause after each stage mark so the CDP screenshot poll
  // (and a watching human) can catch every phase, including the fast ones.
  const mark = async (status: string) => {
    setStatus(status);
    if (demo) await new Promise<void>((resolve) => window.setTimeout(resolve, 900));
  };
  const seed = createEmptyHouse();
  const layout = await openLiveStudio(seed, signal);
  if (signal?.aborted) throw new DOMException("Canvas bench aborted", "AbortError");

  const startHeap = heapMb();
  let peakHeap = startHeap;
  const watch = startLongtaskWatcher();
  const results: CanvasSizeResult[] = [];

  try {
    for (const size of sizes) {
      if (signal?.aborted) throw new DOMException("Canvas bench aborted", "AbortError");
      await mark(`size-${size}-load`);
      const house = buildGridHouse(size);
      useEditorStore.getState().loadModel(house);
      useEditorStore.getState().setShowAllLevels(true);
      // Settle past the cheap-draw window so the detailed canvas is measured.
      await new Promise<void>((resolve) => window.setTimeout(resolve, demo ? 1500 : 700));
      await frames(10);
      const live = await requireLiveCanvas(size);

      const ids = Object.keys(useEditorStore.getState().model.elements);
      const extentMm = Math.ceil(Math.sqrt(Math.max(size, 1) / 2)) * GRID_MM;
      const rng = mulberry32(0xc0ffee ^ (size * 7919));
      // Micro-pauses like a hand hesitating: mostly back-to-back frames.
      const sessionWait = async () => {
        if (demo) return stepWait();
        await frames(rng() < 0.2 ? 2 : 1);
      };

      await mark(`size-${size}-pan`);
      const panBursts: Burst[] = [];
      for (let r = 0; r < ROUNDS; r += 1) {
        if (signal?.aborted) throw new DOMException("Canvas bench aborted", "AbortError");
        panBursts.push(await runPan(watch, rng, PAN_STEPS, sessionWait, erratic));
      }
      const pan = combineBursts(panBursts);
      await mark(`size-${size}-zoom`);
      const zoomBursts: Burst[] = [];
      for (let r = 0; r < ROUNDS; r += 1) {
        if (signal?.aborted) throw new DOMException("Canvas bench aborted", "AbortError");
        zoomBursts.push(await runZoom(watch, rng, ZOOM_STEPS, sessionWait, erratic));
      }
      const zoom = combineBursts(zoomBursts);
      if (signal?.aborted) throw new DOMException("Canvas bench aborted", "AbortError");
      await mark(`size-${size}-hit`);
      const hitPerCallMs = await runHit(extentMm);
      await mark(`size-${size}-hover`);
      const hoverBursts: Burst[] = [];
      for (let r = 0; r < ROUNDS; r += 1) {
        if (signal?.aborted) throw new DOMException("Canvas bench aborted", "AbortError");
        hoverBursts.push(await runHover(ids, watch, rng, HOVER_STEPS, sessionWait, erratic));
      }
      const hover = combineBursts(hoverBursts);
      await mark(`size-${size}-select`);
      const selectBursts: Burst[] = [];
      for (let r = 0; r < ROUNDS; r += 1) {
        if (signal?.aborted) throw new DOMException("Canvas bench aborted", "AbortError");
        selectBursts.push(await runSelect(ids, watch, rng, SELECT_STEPS, sessionWait, erratic));
      }
      const select = combineBursts(selectBursts);
      const heap = heapMb();
      if (heap != null) peakHeap = peakHeap == null ? heap : Math.max(peakHeap, heap);
      const three = readThreeInfo();
      await mark(`size-${size}-orbit`);
      const orbit = await runOrbit(rng, demo ? ORBIT_TICKS : ORBIT_TICKS * ROUNDS, erratic);

      results.push({ size, elements: ids.length, live, three, orbit, pan, zoom, hover, select, hitPerCallMs });
    }
  } finally {
    watch.stop();
  }

  return {
    label,
    demo,
    gpu: gpuInfo(),
    layout,
    memoryMb: { start: startHeap, end: heapMb(), peak: peakHeap },
    sizes: results,
  };
}
