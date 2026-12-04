import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanCanvas } from "./PlanCanvas";
import { useEditorStore } from "@/editor/store";
import { buildSampleHouse } from "@/systems/sample";

const START = { panX: 48, panY: 48, scale: 0.05 };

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

function camera(world: Element) {
  const match = /translate3d\(([-\d.e]+)px, ([-\d.e]+)px, 0\) scale\(([-\d.e]+)\)/.exec(
    (world as SVGElement).style.transform,
  );
  if (!match) throw new Error(`no camera in "${(world as SVGElement).style.transform}"`);
  return { panX: Number(match[1]), panY: Number(match[2]), scale: Number(match[3]) };
}

function mount() {
  const view = render(
    <div style={{ width: 800, height: 600 }}>
      <PlanCanvas />
    </div>,
  );
  const svg = view.container.querySelector("svg") as SVGSVGElement;
  const world = view.container.querySelector("[data-hearth-plan-world]") as SVGElement;
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({
    x: 0, y: 0, top: 0, left: 0, bottom: 600, right: 800, width: 800, height: 600,
    toJSON() {
      return {};
    },
  });
  return { svg, world };
}

const touch = (id: number, x: number, y: number) => ({
  pointerId: id,
  pointerType: "touch",
  isPrimary: id === 1,
  clientX: x,
  clientY: y,
  button: 0,
});

describe("PlanCanvas on a touchscreen", () => {
  beforeEach(() => {
    stubMatchMedia();
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    useEditorStore.getState().loadModel(buildSampleHouse());
    useEditorStore.getState().setViewport({ ...START }, { dirty: true });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("zooms with a two-finger pinch, about the spot between the fingers", () => {
    const { svg, world } = mount();
    fireEvent.pointerDown(svg, touch(1, 300, 300));
    fireEvent.pointerDown(svg, touch(2, 400, 300));
    fireEvent.pointerMove(svg, touch(1, 250, 300));
    fireEvent.pointerMove(svg, touch(2, 450, 300));
    const now = camera(world);
    expect(now.scale).toBeCloseTo(START.scale * 2, 6);
    // The point of the plan that sat between the fingers is still between them.
    const worldX = (350 - START.panX) / START.scale;
    expect(now.panX + worldX * now.scale).toBeCloseTo(350, 4);
    expect(useEditorStore.getState().viewport.scale).toBeCloseTo(START.scale * 2, 6);
  });

  it("zooms back out when the fingers close", () => {
    const { svg, world } = mount();
    fireEvent.pointerDown(svg, touch(1, 200, 300));
    fireEvent.pointerDown(svg, touch(2, 600, 300));
    fireEvent.pointerMove(svg, touch(1, 300, 300));
    fireEvent.pointerMove(svg, touch(2, 500, 300));
    expect(camera(world).scale).toBeCloseTo(START.scale / 2, 6);
  });

  it("does not drag the plan with the finger left over after a pinch", () => {
    const { svg, world } = mount();
    fireEvent.pointerDown(svg, touch(1, 300, 300));
    fireEvent.pointerDown(svg, touch(2, 400, 300));
    fireEvent.pointerMove(svg, touch(2, 450, 300));
    fireEvent.pointerUp(svg, touch(2, 450, 300));
    const afterPinch = camera(world);
    fireEvent.pointerMove(svg, touch(1, 100, 100));
    expect(camera(world)).toEqual(afterPinch);
    fireEvent.pointerUp(svg, touch(1, 100, 100));
    // A fresh touch pans again.
    fireEvent.pointerDown(svg, touch(3, 200, 200));
    fireEvent.pointerMove(svg, touch(3, 260, 230));
    const panned = camera(world);
    expect(panned.panX).toBeCloseTo(afterPinch.panX + 60, 6);
    expect(panned.panY).toBeCloseTo(afterPinch.panY + 30, 6);
  });

  it("still pans with one finger", () => {
    const { svg, world } = mount();
    fireEvent.pointerDown(svg, touch(1, 300, 300));
    fireEvent.pointerMove(svg, touch(1, 340, 280));
    const now = camera(world);
    expect(now.scale).toBeCloseTo(START.scale, 10);
    expect(now.panX).toBeCloseTo(START.panX + 40, 6);
    expect(now.panY).toBeCloseTo(START.panY - 20, 6);
  });

  it("zooms with the on-screen buttons", () => {
    const { svg, world } = mount();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    expect(camera(world).scale).toBeGreaterThan(START.scale);
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    expect(camera(world).scale).toBeLessThan(START.scale);
    expect(svg).toBeTruthy();
  });

  it("fits the whole house from its button", () => {
    const requestFit = vi.spyOn(useEditorStore.getState(), "requestFit");
    mount();
    fireEvent.click(screen.getByRole("button", { name: /whole house/i }));
    expect(requestFit).toHaveBeenCalledTimes(1);
  });
});

describe("PlanCanvas from the keyboard", () => {
  beforeEach(() => {
    stubMatchMedia();
    class ResizeObserverMock {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    useEditorStore.getState().loadModel(buildSampleHouse());
    useEditorStore.getState().setViewport({ ...START }, { dirty: true });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("can be reached with Tab and says how to move it", () => {
    const { svg } = mount();
    expect(svg.getAttribute("tabindex")).toBe("0");
    expect(svg.getAttribute("aria-label")).toBe("House plan");
    const [summary, help] = (svg.getAttribute("aria-describedby") ?? "").split(" ");
    expect(summary && help).toBeTruthy();
    // One line says what the plan shows, another says how to move it.
    const said = (id: string) => svg.querySelector(`[id="${id}"]`)?.textContent ?? "";
    expect(said(summary)).toMatch(/rooms?: .*square metres/);
    expect(said(summary)).not.toMatch(/arrow keys/i);
    expect(said(help)).toMatch(/arrow keys/i);
  });

  it("slides with the arrow keys", () => {
    const { svg, world } = mount();
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(camera(world).panX).toBeLessThan(START.panX);
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    fireEvent.keyDown(svg, { key: "ArrowLeft" });
    expect(camera(world).panX).toBeGreaterThan(START.panX);
    fireEvent.keyDown(svg, { key: "ArrowDown" });
    expect(camera(world).panY).toBeLessThan(START.panY);
    fireEvent.keyDown(svg, { key: "ArrowUp" });
    fireEvent.keyDown(svg, { key: "ArrowUp" });
    expect(camera(world).panY).toBeGreaterThan(START.panY);
    expect(camera(world).scale).toBeCloseTo(START.scale, 10);
  });

  it("zooms with plus and minus", () => {
    const { svg, world } = mount();
    fireEvent.keyDown(svg, { key: "+" });
    const zoomed = camera(world).scale;
    expect(zoomed).toBeGreaterThan(START.scale);
    fireEvent.keyDown(svg, { key: "-" });
    fireEvent.keyDown(svg, { key: "-" });
    expect(camera(world).scale).toBeLessThan(START.scale);
  });

  it("hands the camera to the store, so a fit later knows it moved", async () => {
    const { svg } = mount();
    await act(async () => {
      fireEvent.keyDown(svg, { key: "ArrowRight" });
    });
    expect(useEditorStore.getState().viewportDirty).toBe(true);
    expect(useEditorStore.getState().viewport.panX).toBeLessThan(START.panX);
  });

  it("leaves browser zoom (Ctrl and plus) alone", () => {
    const { svg, world } = mount();
    const event = fireEvent.keyDown(svg, { key: "+", ctrlKey: true });
    expect(event).toBe(true);
    expect(camera(world)).toEqual(START);
  });
});
