import "@/editor/studio-ready.fixtures";
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditorStore } from "@/editor/store";
import { handViewBack, noteViewTouched } from "@/editor/view-hold";
import { buildSampleHouse } from "@/systems/sample";
import { useAgentCamera } from "./agent-effects";

describe("the design partner's plan glide", () => {
  afterEach(() => {
    handViewBack();
    vi.unstubAllGlobals();
  });

  it("stops where the person takes the view mid-way", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => frames.push(callback));
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const tick = (ms: number) => act(() => frames.splice(0).forEach((frame) => frame(ms)));
    useEditorStore.getState().loadModel(buildSampleHouse());
    useEditorStore.getState().setViewport({ panX: 0, panY: 0, scale: 0.01 });
    renderHook(() => useAgentCamera({ w: 800, h: 600 }, false));
    const start = performance.now();
    act(() => useEditorStore.getState().requestAgentFocus({ all: true }));
    tick(start + 50);
    const midway = useEditorStore.getState().viewport;
    noteViewTouched(Date.now() + 1);
    // The person pans; the glide must not write over it.
    act(() => useEditorStore.getState().setViewport({ panX: 123, panY: 45, scale: midway.scale }));
    tick(start + 5000);
    expect(useEditorStore.getState().viewport).toEqual({ panX: 123, panY: 45, scale: midway.scale });
    expect(frames).toHaveLength(0);
  });
});
