"use client";

import { flushSync } from "react-dom";
import { $getRoot, getNearestEditorFromDOMNode } from "lexical";
import { getSharedAgentClient } from "@/agent/client/agent-client";
import { replayTurn } from "./replay-turn";
import { parseHouseModel } from "@/core/model/schema";
import type { HouseElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { isWall } from "@/core/model/guards";
import { useEditorStore } from "@/editor/store";
import { openLiveStudio } from "./villa-bench";
import { gpuFromScratchCanvas, type GpuInfo } from "./gpu-info";
import type { ThreeRenderInfo } from "@/three/perf-probe";

const WORKLOAD_HOUSE_URL = "/perf/workload-house.json";

interface WorkloadPhaseResult {
  name: "ui" | "pan" | "orbit" | "interactive" | "chat" | "editing" | "editing-chat" | "editing-ui";
  editing: boolean;
  chat: boolean;
  durationMs: number;
  updates: number;
  updateMs: { p50: number; p95: number; max: number };
  inputMs?: { p50: number; p95: number; max: number };
  frameMs: { p50: number; p95: number; max: number; over50: number; over100: number; samples: number };
  fps: { median: number; worst: number };
  reactMs: Record<"plan" | "three" | "chat", { total: number; max: number; commits: number }>;
}

interface WorkloadPerfResult {
  label: string;
  house: { name: string; levels: number; elements: number };
  gpu: GpuInfo;
  three: ThreeRenderInfo | null;
  phases: WorkloadPhaseResult[];
  settleMs: number;
  validationMs: number;
  layout: { shellState: string | null; canvas: boolean; viewMode: string };
}

function waitForSettledDerive(previousIssues: unknown, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      window.clearTimeout(timeout);
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
      if (error) reject(error);
      else resolve();
    };
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!state.drawing && state.issues !== previousIssues) finish();
    });
    const timeout = window.setTimeout(
      () => finish(new Error("The settled validation did not finish.")),
      30_000,
    );
    const onAbort = () => finish(new DOMException("Workload bench aborted", "AbortError"));
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

declare global {
  interface Window {
    __HEARTH_PERF_CHAT_UPDATE?: (text: string, streaming: boolean) => void;
    __HEARTH_THREE_GPU?: GpuInfo;
  }
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function frame(): Promise<number> {
  return new Promise((resolve) => window.requestAnimationFrame(resolve));
}

function gpuInfo(): GpuInfo {
  return window.__HEARTH_THREE_GPU?.renderer ? window.__HEARTH_THREE_GPU : gpuFromScratchCanvas();
}

function editableElements(model: HouseModel): HouseElement[] {
  const activeLevel = useEditorStore.getState().activeLevelId;
  const onLevel = Object.values(model.elements).filter((element) => element.levelId === activeLevel);
  const walls = onLevel.filter(isWall);
  return walls.length > 0 ? walls : onLevel.length > 0 ? onLevel : Object.values(model.elements);
}

async function waitForChatHarness(signal?: AbortSignal): Promise<void> {
  const deadline = Date.now() + 8_000;
  while (!window.__HEARTH_PERF_CHAT_UPDATE) {
    if (signal?.aborted) throw new DOMException("Workload bench aborted", "AbortError");
    if (Date.now() >= deadline) throw new Error("The workload chat harness did not mount.");
    await new Promise<void>((resolve) => window.setTimeout(resolve, 20));
  }
}

async function measurePhase(
  name: WorkloadPhaseResult["name"],
  input: {
    executor: ReturnType<typeof replayTurn>;
    elements: HouseElement[];
    editing: boolean;
    chat: boolean;
    typing?: boolean;
    /** Camera work per step: the plan, the 3D view, or both (default). */
    motion?: "plan" | "orbit";
    steps: number;
    signal?: AbortSignal;
  },
): Promise<WorkloadPhaseResult> {
  const frames: number[] = [];
  const updates: number[] = [];
  const inputTimes: number[] = [];
  const react = { plan: [] as number[], three: [] as number[], chat: [] as number[] };
  window.__HEARTH_PERF_REACT_COMMIT = (area, durationMs) => react[area].push(durationMs);
  let lastFrame = await frame();
  let chatText = "I’m checking the plan while the house stays responsive.";
  const base = { ...useEditorStore.getState().viewport };
  const started = performance.now();

  for (let index = 0; index < input.steps; index += 1) {
    if (input.signal?.aborted) throw new DOMException("Workload bench aborted", "AbortError");
    const updateStarted = performance.now();
    if (input.typing) {
      const field = document.querySelector<HTMLElement>('[contenteditable="true"][role="textbox"]');
      const editor = field ? getNearestEditorFromDOMNode(field) : null;
      if (!field || !editor) throw new Error("The workload needs the live message input.");
      const started = performance.now();
      field.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      editor.update(() => { $getRoot().selectEnd().insertText("a"); }, { discrete: true });
      inputTimes.push(performance.now() - started);
    } else {
      const nextViewport = {
        panX: base.panX + Math.sin(index / 4) * 18,
        panY: base.panY + Math.cos(index / 5) * 14,
        scale: base.scale * (1 + Math.sin(index / 7) * 0.012),
      };
      if (input.motion !== "orbit") flushSync(() => useEditorStore.getState().setViewport(nextViewport));
      if (input.motion !== "plan") {
        window.dispatchEvent(
          new CustomEvent("hearth:orbit-tick", {
            detail: { az: 0.025, pol: index % 8 === 0 ? 0.008 : 0, dolly: 1 },
          }),
        );
      }
    }

    if (input.chat) {
      chatText += ` ${["Walls", "rooms", "systems", "loads"][index % 4]}`;
      flushSync(() => window.__HEARTH_PERF_CHAT_UPDATE?.(chatText, true));
    }

    if (input.editing) {
      const element = input.elements[index % input.elements.length];
      if (element) {
        const patch = isWall(element)
          ? {
              b: {
                x: element.b.x + (index % 2 === 0 ? 12 : -12),
                y: element.b.y + (index % 3 === 0 ? 8 : -8),
              },
            }
          : { name: `${element.name ?? element.kind} · bench ${index % 2}` };
        const result = await input.executor.run("house_update_element", {
          id: element.id,
          patch,
        });
        if (!result.ok) throw new Error(`Workload edit failed: ${result.text}`);
      }
    }
    updates.push(performance.now() - updateStarted);
    const now = await frame();
    frames.push(now - lastFrame);
    lastFrame = now;
  }

  const durationMs = performance.now() - started;
  const sortedFrames = frames.filter((value) => value > 0 && value < 5_000).sort((a, b) => a - b);
  const sortedUpdates = updates.slice().sort((a, b) => a - b);
  const sortedInput = inputTimes.sort((a, b) => a - b);
  window.__HEARTH_PERF_REACT_COMMIT = undefined;
  return {
    name,
    editing: input.editing,
    chat: input.chat,
    durationMs: round2(durationMs),
    updates: updates.length,
    updateMs: {
      p50: round2(percentile(sortedUpdates, 50)),
      p95: round2(percentile(sortedUpdates, 95)),
      max: round2(sortedUpdates.at(-1) ?? 0),
    },
    ...(input.typing ? { inputMs: {
      p50: round2(percentile(sortedInput, 50)),
      p95: round2(percentile(sortedInput, 95)),
      max: round2(sortedInput.at(-1) ?? 0),
    } } : {}),
    frameMs: {
      p50: round2(percentile(sortedFrames, 50)),
      p95: round2(percentile(sortedFrames, 95)),
      max: round2(sortedFrames.at(-1) ?? 0),
      over50: sortedFrames.filter((value) => value >= 50).length,
      over100: sortedFrames.filter((value) => value >= 100).length,
      samples: sortedFrames.length,
    },
    fps: {
      median: round2(1000 / Math.max(0.01, percentile(sortedFrames, 50))),
      worst: round2(1000 / Math.max(0.01, sortedFrames.at(-1) ?? 0.01)),
    },
    reactMs: Object.fromEntries(
      Object.entries(react).map(([area, samples]) => [
        area,
        {
          total: round2(samples.reduce((sum, value) => sum + value, 0)),
          max: round2(Math.max(0, ...samples)),
          commits: samples.length,
        },
      ]),
    ) as WorkloadPhaseResult["reactMs"],
  };
}

export async function fetchWorkloadHouse(): Promise<HouseModel> {
  const response = await fetch(WORKLOAD_HOUSE_URL, { cache: "no-store" });
  if (!response.ok) throw new Error(`Could not load ${WORKLOAD_HOUSE_URL}`);
  return parseHouseModel(await response.json());
}

export async function runWorkloadBench(
  house: HouseModel,
  label: string,
  signal?: AbortSignal,
): Promise<WorkloadPerfResult> {
  const layout = await openLiveStudio(house, signal);
  useEditorStore.getState().setSystem("electrical");
  useEditorStore.getState().setShowAllLevels(true);
  await waitForChatHarness(signal);
  // This isolated performance profile never sends a message. Enable the real
  // input locally so the bench exercises typing as well as synthetic tokens.
  getSharedAgentClient().injectEvent({ type: "host.auth.changed", authenticated: true, authMethod: "chatgpt" });
  for (let index = 0; index < 12; index += 1) await frame();

  const elements = editableElements(useEditorStore.getState().model);
  const executor = replayTurn("tu_perf_workload", "Editing performance");
  const phases: WorkloadPhaseResult[] = [];
  const status = (value: string) => {
    window.__HEARTH_PERF_STATUS = value;
  };

  status("ui");
  phases.push(await measurePhase("ui", { executor, elements, editing: false, chat: false, typing: true, steps: 60, signal }));
  status("pan");
  phases.push(await measurePhase("pan", { executor, elements, editing: false, chat: false, motion: "plan", steps: 60, signal }));
  status("orbit");
  phases.push(await measurePhase("orbit", { executor, elements, editing: false, chat: false, motion: "orbit", steps: 60, signal }));
  status("interactive");
  phases.push(await measurePhase("interactive", { executor, elements, editing: false, chat: false, steps: 60, signal }));
  status("chat");
  phases.push(await measurePhase("chat", { executor, elements, editing: false, chat: true, steps: 60, signal }));

  await executor.begin();
  status("editing");
  phases.push(await measurePhase("editing", { executor, elements, editing: true, chat: false, steps: 16, signal }));
  status("editing-chat");
  phases.push(await measurePhase("editing-chat", { executor, elements, editing: true, chat: true, steps: 16, signal }));
  status("editing-ui");
  phases.push(await measurePhase("editing-ui", { executor, elements, editing: true, chat: false, typing: true, steps: 16, signal }));
  status("validation");
  const validationStarted = performance.now();
  await executor.run("house_validate", {});
  const validationMs = performance.now() - validationStarted;

  status("settling");
  const settleStarted = performance.now();
  const settled = waitForSettledDerive(useEditorStore.getState().issues, signal);
  await executor.finish(true);
  await settled;
  await frame();
  await frame();
  const settleMs = performance.now() - settleStarted;
  await frame();

  return {
    label,
    house: { name: house.name, levels: house.levels.length, elements: Object.keys(house.elements).length },
    gpu: gpuInfo(),
    three: window.__HEARTH_THREE_INFO ?? null,
    phases,
    settleMs: round2(settleMs),
    validationMs: round2(validationMs),
    layout,
  };
}
