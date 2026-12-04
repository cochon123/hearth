"use client";

import { useThree, useFrame } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import { gpuFromContext, type GpuInfo } from "@/editor/perf/gpu-info";
import { useEditorStore } from "@/editor/store";
import { finishControl } from "./scene-look";

export interface ThreeRenderInfo {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  meshes: number;
  meshesBySystem: Record<string, number>;
}

declare global {
  interface Window {
    __HEARTH_THREE_INFO?: ThreeRenderInfo;
    __HEARTH_THREE_GPU?: GpuInfo;
  }
}

/**
 * Perf-bench probe: takes over the demand-loop render so every demanded
 * frame is measured exactly. Mount only for ?perf=canvas.
 */
export function ThreeInfoProbe() {
  const gpuRecorded = useRef(false);
  useFrame(({ gl, scene, camera }) => {
    gl.render(scene, camera);
    if (!gpuRecorded.current) {
      gpuRecorded.current = true;
      window.__HEARTH_THREE_GPU = gpuFromContext(gl.getContext());
    }
    let meshes = 0;
    const meshesBySystem: Record<string, number> = {};
    scene.traverse((o) => {
      if (!(o as unknown as { isMesh?: boolean }).isMesh) return;
      meshes += 1;
      let parent = o.parent;
      while (parent && typeof parent.userData.systemId !== "string") parent = parent.parent;
      const systemId = typeof parent?.userData.systemId === "string" ? parent.userData.systemId : "scene";
      meshesBySystem[systemId] = (meshesBySystem[systemId] ?? 0) + 1;
    });
    window.__HEARTH_THREE_INFO = {
      calls: gl.info.render.calls,
      triangles: gl.info.render.triangles,
      geometries: gl.info.memory.geometries,
      textures: gl.info.memory.textures,
      meshes,
      meshesBySystem,
    };
  }, 1);
  return null;
}

interface OrbitControlsLike {
  rotate: (azimuth: number, polar: number, transition?: boolean) => unknown;
  update: (delta: number) => boolean;
}

export interface ThreeOrbitBenchResult {
  frames: number;
  width: number;
  height: number;
  dpr: number;
  /** Each frame drawn and waited for on its own: CPU and GPU added up, no overlap. */
  serialMs: { avg: number; p50: number; p95: number; max: number };
  fpsAtP95: number;
  /** Main-thread time to issue a frame, without waiting for the GPU. */
  cpuMs: { p50: number; p95: number };
  /** GPU time alone, where the browser can measure it. */
  gpuMs: { p50: number; p95: number; samples: number } | null;
  calls: number;
  triangles: number;
}

declare global {
  interface Window {
    __HEARTH_THREE__?: {
      renderer: unknown;
      scene: unknown;
      camera: unknown;
      editor: typeof useEditorStore;
      benchmark: (frames?: number, turnRad?: number) => Promise<ThreeOrbitBenchResult | null>;
      /** Turns the view as a drag would and asks for the next frame. */
      rotate: (turnRad: number) => void;
      /** Pins the finish: 0 best, 1 lighter, 2 drawn straight to the screen. */
      finish: (tier: number) => void;
      ambient: unknown;
      /** Turns the finish's own GPU timing on or off. */
      measureFinish: (on: boolean) => void;
      controls: unknown;
    };
  }
}

function percentile(sorted: readonly number[], share: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
}

/**
 * Development handle on the 3D view: times a full orbit frame by frame, each
 * one waited for on the GPU, so the cost of the look can be read directly.
 */
export function ThreeDevHandle() {
  const get = useThree((s) => s.get);
  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const pixel = new Uint8Array(4);
    const handle = {
      get renderer() { return get().gl; },
      get scene() { return get().scene; },
      get camera() { return get().camera; },
      editor: useEditorStore,
      get controls() { return get().controls; },
      finish: (tier: number) => finishControl.setTier?.(tier),
      get ambient() { return finishControl.ambient; },
      measureFinish: (on: boolean) => {
        finishControl.paused = !on;
      },
      rotate: (turnRad: number) => {
        const state = get();
        (state.controls as unknown as OrbitControlsLike | null)?.rotate(turnRad, 0, false);
        state.invalidate();
      },
      benchmark: async (count = 240, turnRad = (2 * Math.PI) / 240) => {
        const state = get();
        const controls = state.controls as unknown as OrbitControlsLike | null;
        if (!controls) return null;
        const gl = state.gl;
        const ctx = gl.getContext();
        const frames = Math.max(10, Math.min(2000, Math.floor(count)));
        finishControl.paused = true;
        const times: number[] = [];
        // Warm up: shaders, shadow map, and render targets settle first.
        for (let i = 0; i < 10; i++) {
          controls.rotate(turnRad, 0, false);
          controls.update(1 / 120);
          state.advance(performance.now(), true);
        }
        ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel);
        const timer = ctx instanceof WebGL2RenderingContext
          ? (ctx.getExtension("EXT_disjoint_timer_query_webgl2") as { TIME_ELAPSED_EXT: number } | null)
          : null;
        const queries: WebGLQuery[] = [];
        const cpu: number[] = [];
        for (let i = 0; i < frames; i++) {
          const before = performance.now();
          const query = timer && ctx instanceof WebGL2RenderingContext ? ctx.createQuery() : null;
          if (query && timer && ctx instanceof WebGL2RenderingContext) ctx.beginQuery(timer.TIME_ELAPSED_EXT, query);
          controls.rotate(turnRad, 0, false);
          controls.update(1 / 120);
          state.advance(performance.now(), true);
          cpu.push(performance.now() - before);
          if (query && timer && ctx instanceof WebGL2RenderingContext) ctx.endQuery(timer.TIME_ELAPSED_EXT);
          ctx.readPixels(0, 0, 1, 1, ctx.RGBA, ctx.UNSIGNED_BYTE, pixel);
          times.push(performance.now() - before);
          if (query) queries.push(query);
        }
        finishControl.paused = false;
        // WebGL hands query results back only after the page yields.
        await new Promise((resolve) => setTimeout(resolve, 50));
        const gpu: number[] = [];
        if (ctx instanceof WebGL2RenderingContext) {
          for (const query of queries) {
            if (ctx.getQueryParameter(query, ctx.QUERY_RESULT_AVAILABLE)) gpu.push((ctx.getQueryParameter(query, ctx.QUERY_RESULT) as number) / 1e6);
            ctx.deleteQuery(query);
          }
        }
        const gpuSorted = [...gpu].sort((a, b) => a - b);
        const sorted = [...times].sort((a, b) => a - b);
        const round = (n: number) => Math.round(n * 100) / 100;
        const p95 = percentile(sorted, 0.95);
        return {
          frames,
          width: ctx.drawingBufferWidth,
          height: ctx.drawingBufferHeight,
          dpr: state.viewport.dpr,
          serialMs: {
            avg: round(times.reduce((a, b) => a + b, 0) / times.length),
            p50: round(percentile(sorted, 0.5)),
            p95: round(p95),
            max: round(sorted[sorted.length - 1] ?? 0),
          },
          fpsAtP95: Math.round(1000 / Math.max(p95, 0.01)),
          cpuMs: (() => {
            const sortedCpu = [...cpu].sort((a, b) => a - b);
            return { p50: round(percentile(sortedCpu, 0.5)), p95: round(percentile(sortedCpu, 0.95)) };
          })(),
          gpuMs: gpuSorted.length > 0
            ? { p50: round(percentile(gpuSorted, 0.5)), p95: round(percentile(gpuSorted, 0.95)), samples: gpuSorted.length }
            : null,
          calls: gl.info.render.calls,
          triangles: gl.info.render.triangles,
        };
      },
    };
    window.__HEARTH_THREE__ = handle;
    return () => {
      if (window.__HEARTH_THREE__ === handle) window.__HEARTH_THREE__ = undefined;
    };
  }, [get]);
  return null;
}

/**
 * Bench-only orbit simulator: each `hearth:orbit-tick` event rotates + nudges
 * the real CameraControls (same path as user drags) and demands a frame.
 * Mount only for ?perf=canvas.
 */
export function OrbitTickBridge() {
  const invalidate = useThree((s) => s.invalidate);
  const ticks = useRef(0);
  useEffect(() => {
    const onTick = (event: Event) => {
      const detail = (event as CustomEvent<{ az?: number; pol?: number; dolly?: number }>).detail;
      const controls = (window as unknown as {
        __HEARTH_CONTROLS__?: {
          rotate: (azimuth: number, polar: number, transition?: boolean) => void;
          dolly: (distance: number, transition?: boolean) => void;
        };
      }).__HEARTH_CONTROLS__;
      const n = ticks.current++;
      try {
        const az = detail?.az ?? 0.045;
        const pol = detail?.pol ?? (n % 8 === 0 ? 0.02 : 0);
        controls?.rotate(az, pol, false);
        const dolly = detail?.dolly ?? (n % 5 === 0 ? (n % 10 === 0 ? 0.97 : 1.03) : 1);
        if (dolly !== 1) controls?.dolly(dolly, false);
      } catch {
        /* camera rig not ready; still demand the frame */
      }
      invalidate();
    };
    window.addEventListener("hearth:orbit-tick", onTick);
    return () => window.removeEventListener("hearth:orbit-tick", onTick);
  }, [invalidate]);
  return null;
}
