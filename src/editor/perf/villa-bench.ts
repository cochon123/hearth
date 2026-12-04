"use client";

import { replayTurn } from "./replay-turn";
import { createEmptyHouse } from "@/core/samples/empty";
import type { HouseModel } from "@/core/model/types";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { resolveProjectId, usePanelStore } from "@/editor/shell/panel-store";

const VILLA_TOOLS_URL = "/perf/hailey-tools.json";

interface VillaToolCall {
  tool: string;
  args: unknown;
}

interface VillaPerfResult {
  label: string;
  durationMs: number;
  tools: { total: number; ok: number; failed: number; p50Ms: number; p95Ms: number; maxMs: number };
  elements: { start: number; end: number };
  fps: { avg: number; p50: number; p95: number; min: number; samples: number };
  frameMs: { avg: number; p50: number; p95: number; max: number; over50: number; over100: number };
  memoryMb: { start: number | null; end: number | null; peak: number | null };
  layout: { shellState: string | null; canvas: boolean; viewMode: string };
  failedSample: string[];
  slowTools?: { tool: string; ms: number }[];
  longFrames?: { tool: string; ms: number }[];
}

function seedHouseForVillaReplay(tools: readonly VillaToolCall[]): HouseModel {
  const model = createEmptyHouse();
  const update = tools.find((row) => row.tool === "house_update_level");
  const args = update?.args;
  const levelId =
    args && typeof args === "object" && typeof (args as { id?: unknown }).id === "string"
      ? (args as { id: string }).id
      : model.levels[0]?.id;
  if (!levelId) return model;
  return {
    ...model,
    id: "house_perf_villa",
    name: "Hailey's Courtyard Villa",
    levels: model.levels.map((level, index) => (index === 0 ? { ...level, id: levelId } : level)),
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

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function panelPersistHydrated(): boolean {
  const persist = (usePanelStore as typeof usePanelStore & {
    persist?: { hasHydrated: () => boolean };
  }).persist;
  return !persist || persist.hasHydrated();
}

export function layoutSnapshot() {
  const experience = useExperienceStore.getState();
  const editor = useEditorStore.getState();
  const projectId = resolveProjectId({
    projectPath: experience.project?.path,
    projectName: experience.project?.name,
    houseId: editor.model.id,
  });
  const slice = usePanelStore.getState().byProjectId[projectId];
  const shell = document.querySelector("[data-hearth-shell]");
  return {
    shellState: shell?.getAttribute("data-hearth-shell-state") ?? null,
    layoutAttr: document.documentElement.getAttribute("data-hearth-layout"),
    canvasOpenAttr: document.querySelector("[data-hearth-canvas-open]")?.getAttribute("data-hearth-canvas-open") ?? null,
    canvasPanel: Boolean(document.querySelector("[data-hearth-canvas-panel]")),
    canvas: Boolean(document.querySelector("[data-hearth-canvas]")),
    three: Boolean(document.querySelector("[data-hearth-canvas] canvas")),
    draftHero: Boolean(document.querySelector("[data-draft-hero]")),
    viewMode: editor.viewMode,
    mode: experience.mode,
    projectId,
    houseId: editor.model.id,
    projectName: experience.project?.name ?? null,
    sliceCanvasOpen: Boolean(slice?.canvasOpen),
    sliceOpenedOnce: Boolean(slice?.canvasOpenedOnce),
    prefsHydrated: experience.prefsHydrated,
    editorHydrated: editor.hydrated,
    panelHydrated: panelPersistHydrated(),
  };
}

async function waitUntilStudioReady(): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (Date.now() < deadline) {
    const snap = layoutSnapshot();
    if (snap.prefsHydrated && snap.editorHydrated && snap.panelHydrated) return;
    await waitMs(40);
  }
}

function startFrameSampler(): {
  stop: () => { dts: number[]; peakHeap: number | null };
  mark: () => void;
  worstSinceMark: () => number;
} {
  const dts: number[] = [];
  let peakHeap = heapMb();
  let last = performance.now();
  let frame = 0;
  let worst = 0;
  const tick = (now: number) => {
    const dt = now - last;
    dts.push(dt);
    last = now;
    if (dt > worst) worst = dt;
    const heap = heapMb();
    if (heap != null) peakHeap = peakHeap == null ? heap : Math.max(peakHeap, heap);
    frame = window.requestAnimationFrame(tick);
  };
  frame = window.requestAnimationFrame(tick);
  return {
    stop: () => {
      window.cancelAnimationFrame(frame);
      return { dts, peakHeap };
    },
    mark: () => {
      worst = 0;
    },
    worstSinceMark: () => worst,
  };
}

export async function openLiveStudio(
  seed: HouseModel,
  signal?: AbortSignal,
): Promise<{
  shellState: string | null;
  canvas: boolean;
  viewMode: string;
}> {
  await waitUntilStudioReady();
  const experience = useExperienceStore.getState();
  experience.completeOnboarding();
  experience.setChatRevealed(true);
  experience.setMode("architect");
  experience.setProject(
    { name: seed.name, path: null, kind: "scratch", houseId: seed.id },
    "browser",
  );
  useEditorStore.getState().loadModel(seed);
  useEditorStore.getState().setViewMode("split");
  useEditorStore.getState().setShowAllLevels(true);
  const after = useExperienceStore.getState();
  const projectId = resolveProjectId({
    projectPath: after.project?.path,
    projectName: after.project?.name,
    houseId: useEditorStore.getState().model.id,
  });
  const dock = () => {
    const panels = usePanelStore.getState();
    panels.setActiveProjectId(projectId);
    panels.setCanvasOpen(true, projectId);
    panels.openCanvasOnFirstTurn(projectId);
    panels.setCanvasExpanded(false, projectId);
    if (useEditorStore.getState().viewMode !== "split") {
      useEditorStore.getState().setViewMode("split");
    }
  };
  dock();

  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (signal?.aborted) throw new DOMException("Villa replay aborted", "AbortError");
    dock();
    const snap = layoutSnapshot();
    const live =
      (snap.shellState === "docked" || snap.shellState === "expanded") &&
      snap.canvasOpenAttr === "true" &&
      snap.canvas &&
      !snap.draftHero &&
      snap.viewMode === "split";
    if (live) {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => resolve()));
      });
      const threeDeadline = Date.now() + 3_000;
      while (Date.now() < threeDeadline && !layoutSnapshot().three) {
        if (signal?.aborted) throw new DOMException("Villa replay aborted", "AbortError");
        await waitMs(50);
      }
      const withThree = layoutSnapshot();
      return {
        shellState: withThree.shellState,
        canvas: true,
        viewMode: withThree.viewMode,
      };
    }
    await waitMs(50);
  }
  const failed = layoutSnapshot();
  throw new Error(
    `The plan never opened (${failed.shellState ?? "unknown"} · canvasOpen=${failed.canvasOpenAttr} · view=${failed.viewMode}). Villa replay requires the live canvas, not the empty start screen.`,
  );
}

export async function runVillaBench(
  tools: readonly VillaToolCall[],
  label = "run",
  signal?: AbortSignal,
): Promise<VillaPerfResult> {
  const seed = seedHouseForVillaReplay(tools);
  const layout = await openLiveStudio(seed, signal);
  if (signal?.aborted) throw new DOMException("Villa replay aborted", "AbortError");

  const warmupExecutor = replayTurn("tu_warmup", "Warmup");
  await warmupExecutor.begin();
  const warmed = new Set<string>();
  for (const call of tools) {
    if (signal?.aborted) throw new DOMException("Villa replay aborted", "AbortError");
    if (warmed.has(call.tool)) continue;
    warmed.add(call.tool);
    try {
      await warmupExecutor.run(call.tool, call.args ?? {});
    } catch {
      // First-kind compile only; a failed warmup tool must not stop the replay.
    }
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
  }
  await warmupExecutor.finish(false);
  useEditorStore.getState().loadModel(seed);
  useEditorStore.getState().setViewMode("split");
  useEditorStore.getState().setShowAllLevels(true);
  const executor = replayTurn("tu_perf_villa", "Villa construction replay");
  await executor.begin();
  for (let i = 0; i < 8; i += 1) {
    if (signal?.aborted) throw new DOMException("Villa replay aborted", "AbortError");
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
  }

  const sampler = startFrameSampler();
  const startHeap = heapMb();
  const toolMs: number[] = [];
  const slowTools: { tool: string; ms: number }[] = [];
  const longFrames: { tool: string; ms: number }[] = [];
  const failedSample: string[] = [];
  let ok = 0;
  let failed = 0;
  const t0 = performance.now();

  for (const call of tools) {
    if (signal?.aborted) throw new DOMException("Villa replay aborted", "AbortError");
    sampler.mark();
    const started = performance.now();
    try {
      const result = await executor.run(call.tool, call.args ?? {});
      if (result.ok) ok += 1;
      else {
        failed += 1;
        if (failedSample.length < 6) failedSample.push(`${call.tool}: ${result.text}`);
      }
    } catch (err) {
      failed += 1;
      if (failedSample.length < 6) {
        failedSample.push(`${call.tool}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    toolMs.push(performance.now() - started);
    const last = toolMs[toolMs.length - 1] ?? 0;
    if (last >= 16 && slowTools.length < 16) {
      slowTools.push({ tool: call.tool, ms: Number(last.toFixed(1)) });
    }
    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => resolve());
    });
    const frameMs = sampler.worstSinceMark();
    if (frameMs >= 16.7 && longFrames.length < 24) {
      longFrames.push({ tool: call.tool, ms: Number(frameMs.toFixed(1)) });
    }
  }

  await executor.finish(true);
  const durationMs = performance.now() - t0;
  const { dts, peakHeap } = sampler.stop();
  const frames = dts.filter((dt) => dt > 0 && dt < 5_000).sort((a, b) => a - b);
  const fpsSamples = frames.map((dt) => 1000 / dt).sort((a, b) => a - b);
  const toolsSorted = [...toolMs].sort((a, b) => a - b);
  const endElements = Object.keys(useEditorStore.getState().model.elements).length;

  return {
    label,
    durationMs: Number(durationMs.toFixed(1)),
    tools: {
      total: tools.length,
      ok,
      failed,
      p50Ms: Number(percentile(toolsSorted, 50).toFixed(2)),
      p95Ms: Number(percentile(toolsSorted, 95).toFixed(2)),
      maxMs: Number((toolsSorted[toolsSorted.length - 1] ?? 0).toFixed(2)),
    },
    elements: { start: Object.keys(seed.elements).length, end: endElements },
    fps: {
      avg: Number((fpsSamples.length ? fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length : 0).toFixed(1)),
      p50: Number(percentile(fpsSamples, 50).toFixed(1)),
      p95: Number(percentile(fpsSamples, 5).toFixed(1)),
      min: Number((fpsSamples[0] ?? 0).toFixed(1)),
      samples: fpsSamples.length,
    },
    frameMs: {
      avg: Number((frames.length ? frames.reduce((a, b) => a + b, 0) / frames.length : 0).toFixed(2)),
      p50: Number(percentile(frames, 50).toFixed(2)),
      p95: Number(percentile(frames, 95).toFixed(2)),
      max: Number((frames[frames.length - 1] ?? 0).toFixed(2)),
      over50: frames.filter((dt) => dt >= 50).length,
      over100: frames.filter((dt) => dt >= 100).length,
    },
    memoryMb: { start: startHeap, end: heapMb(), peak: peakHeap },
    layout,
    failedSample,
    slowTools,
    longFrames,
  };
}

export async function fetchVillaTools(): Promise<VillaToolCall[]> {
  const res = await fetch(VILLA_TOOLS_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`Could not load ${VILLA_TOOLS_URL}`);
  const parsed: unknown = await res.json();
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((row): row is VillaToolCall => {
    return Boolean(row && typeof row === "object" && typeof (row as VillaToolCall).tool === "string");
  });
}
