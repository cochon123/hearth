import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanCanvas } from "./PlanCanvas";
import { useEditorStore } from "@/editor/store";
import { beginShellResize, endShellResize } from "@/editor/shell/resize-session";
import { buildSampleHouse } from "@/systems/sample";
import { nextPlanViewportFromWheel } from "./plan-wheel";

async function flushFrame() {
  await act(async () => {
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
  });
}

function stubMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
      onchange: null,
    }),
  });
}

describe("PlanCanvas camera", () => {
  beforeEach(() => {
    stubMatchMedia();
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    useEditorStore.getState().loadModel(buildSampleHouse());
    useEditorStore.getState().setViewport({ panX: 48, panY: 48, scale: 0.05 }, { dirty: true });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("pans by rewriting the world transform without rebuilding the plan", async () => {
    const { container } = render(
      <div style={{ width: 800, height: 600 }}>
        <PlanCanvas />
      </div>,
    );
    const svg = container.querySelector("svg");
    const world = container.querySelector("[data-hearth-plan-world]");
    expect(svg).toBeTruthy();
    expect(world).toBeTruthy();
    if (!svg || !world) return;

    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 600,
      right: 800,
      width: 800,
      height: 600,
      toJSON() {
        return {};
      },
    });

    // the plan is the compiler's: wait for the building of the house, then the drawing is what a pan and a zoom must not touch
    await waitFor(() => expect(world.querySelector("[data-hearth-new-plan]")).not.toBeNull(), { timeout: 20_000 });
    const architecture = world.querySelector("[data-hearth-new-plan]");
    const beforeHtml = architecture?.innerHTML ?? "";
    const beforeCam = (world as SVGElement).style.transform;
    expect(beforeHtml.length).toBeGreaterThan(100);

    fireEvent.pointerDown(svg, { button: 1, clientX: 200, clientY: 160, pointerId: 1 });
    fireEvent.pointerMove(svg, { button: 1, buttons: 4, clientX: 320, clientY: 220, pointerId: 1 });

    expect((world as SVGElement).style.transform).not.toBe(beforeCam);
    expect(architecture?.innerHTML).toBe(beforeHtml);
  });

  it("zooms the wheel toward the cursor without rebuilding the plan", async () => {
    const { container } = render(
      <div style={{ width: 800, height: 600 }}>
        <PlanCanvas />
      </div>,
    );
    const svg = container.querySelector("svg");
    const world = container.querySelector("[data-hearth-plan-world]");
    expect(svg).toBeTruthy();
    expect(world).toBeTruthy();
    if (!svg || !world) return;

    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 600,
      right: 800,
      width: 800,
      height: 600,
      toJSON() {
        return {};
      },
    });

    // the plan is the compiler's: wait for the building of the house, then the drawing is what a pan and a zoom must not touch
    await waitFor(() => expect(world.querySelector("[data-hearth-new-plan]")).not.toBeNull(), { timeout: 20_000 });
    const architecture = world.querySelector("[data-hearth-new-plan]");
    const beforeHtml = architecture?.innerHTML ?? "";
    const before = { panX: 48, panY: 48, scale: 0.05 };
    fireEvent.wheel(svg, { clientX: 200, clientY: 160, deltaY: -100, deltaMode: 0 });
    const expected = nextPlanViewportFromWheel(
      before,
      { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false, metaKey: false },
      { x: 200, y: 160 },
    );
    await flushFrame();
    expect((world as SVGElement).style.transform).toBe(
      `translate3d(${expected.panX}px, ${expected.panY}px, 0) scale(${expected.scale})`,
    );
    expect(architecture?.innerHTML).toBe(beforeHtml);
  });

  it("keeps the live drag transform when the store churns mid-resize", async () => {
    const { container } = render(
      <div style={{ width: 800, height: 600 }}>
        <PlanCanvas />
      </div>,
    );
    const world = container.querySelector("[data-hearth-plan-world]");
    expect(world).toBeTruthy();
    if (!world) return;

    await act(async () => {
      useEditorStore.getState().setViewport({ panX: 100, panY: 120, scale: 0.1 }, { dirty: true });
    });
    const before = (world as SVGElement).style.transform;
    expect(before).toContain("100px");

    beginShellResize();
    try {
      await act(async () => {
        // Hover picking as the pointer crosses the canvas, plus any other
        // store write, must not wipe the live centering transform.
        useEditorStore.getState().setHover("some-element");
        useEditorStore.getState().setViewport({ panX: 10, panY: 10, scale: 0.05 }, { dirty: true });
      });
      expect((world as SVGElement).style.transform).toBe(before);
    } finally {
      endShellResize();
    }
  });

  it("fits the house on a middle-button double click", () => {
    const requestFit = vi.spyOn(useEditorStore.getState(), "requestFit");
    const { container } = render(
      <div style={{ width: 800, height: 600 }}>
        <PlanCanvas />
      </div>,
    );
    const svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    if (!svg) return;
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      bottom: 600,
      right: 800,
      width: 800,
      height: 600,
      toJSON() {
        return {};
      },
    });
    fireEvent.pointerDown(svg, { button: 1, clientX: 200, clientY: 160, pointerId: 1 });
    fireEvent.pointerUp(svg, { button: 1, clientX: 200, clientY: 160, pointerId: 1 });
    fireEvent.pointerDown(svg, { button: 1, clientX: 202, clientY: 161, pointerId: 2 });
    expect(requestFit).toHaveBeenCalledTimes(1);
  });
});
