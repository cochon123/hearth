import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanCanvas } from "./PlanCanvas";
import { useEditorStore } from "@/editor/store";
import { currentLayout } from "@/shell/layouts";
import { buildSampleHouse } from "@/systems/sample";
import { isHvacRegister } from "@/systems/hvac/elements";
import { sortedLevels } from "@/core/model/types";
import { forgetCosts } from "./new-plan-preview";
import { useExperienceStore } from "@/editor/experience/store";

/**
 * The heating and air on the compiler's plan: equipment, registers, thermostats and ducts are the painter's, in the role the layer has in the view, picked from the compiler's geometry, and the
 * tools show what they are about to do. The old layer draws nothing while the compiler's plan is on.
 */
vi.setConfig({ testTimeout: 60_000 });
const START = { panX: 48, panY: 48, scale: 0.05 };

function stubMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false, onchange: null }),
  });
}
function mount() {
  const view = render(
    <div style={{ width: 800, height: 600 }}>
      <PlanCanvas />
    </div>,
  );
  const svg = view.container.querySelector("svg[aria-label='House plan']") as SVGSVGElement;
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, top: 0, left: 0, bottom: 600, right: 800, width: 800, height: 600, toJSON: () => ({}) } as DOMRect);
  return { svg, view };
}
const screenOf = (p: { x: number; y: number }) => ({ x: START.panX + p.x * START.scale, y: START.panY + p.y * START.scale });
const mouse = (p: { x: number; y: number }) => ({ pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: p.x, clientY: p.y, button: 0 });
const count = (view: ReturnType<typeof mount>["view"], selector: string) => view.container.querySelectorAll(`[data-hearth-new-plan] ${selector}`).length;
async function ready(view: ReturnType<typeof mount>["view"]) {
  await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan]")).not.toBeNull(), { timeout: 20_000 });
}
const entries = () => useEditorStore.getState().live!.history.entries.length;

describe("the heating and air on the plan the compiler draws", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    stubMatchMedia();
    class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    forgetCosts();
    useExperienceStore.setState({ mode: "architect" });
    useEditorStore.setState({ hiddenSystemIds: [], selection: [] });
    useEditorStore.getState().loadModel(buildSampleHouse());
    useEditorStore.getState().setViewport({ ...START }, { dirty: true });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const ground = () => sortedLevels(useEditorStore.getState().model)[0]!;

  it("shows the registers and ducts faint while another layer is worked on, at full when the heating is, with the equipment tagged, and the old layer draws none of it", async () => {
    const { view } = mount();
    await ready(view);
    await waitFor(() => expect(count(view, '[data-role="register"]')).toBeGreaterThan(0), { timeout: 10_000 });
    for (const el of view.container.querySelectorAll('[data-hearth-new-plan] [data-role="register"], [data-hearth-new-plan] [data-role="duct"]')) expect(el.getAttribute("opacity")).toBe("0.4");
    expect(count(view, '[data-role="equipment-tag"]')).toBe(0);
    expect(view.container.querySelectorAll('[data-system="hvac"]').length).toBe(0);
    act(() => useEditorStore.getState().setSystem("hvac"));
    await waitFor(() => expect(count(view, '[data-role="equipment-tag"]')).toBeGreaterThan(0), { timeout: 10_000 });
    for (const el of view.container.querySelectorAll('[data-hearth-new-plan] [data-role="register"]')) expect(el.getAttribute("opacity")).toBeNull();
    expect(view.container.querySelectorAll('[data-system="hvac"]').length).toBe(0);
  });

  it("draws nothing of the heating when its layer is switched off", async () => {
    const { view } = mount();
    await ready(view);
    await waitFor(() => expect(count(view, '[data-role="register"]')).toBeGreaterThan(0), { timeout: 10_000 });
    act(() => useEditorStore.setState({ hiddenSystemIds: ["hvac"] }));
    await waitFor(() => expect(count(view, '[data-role="register"]')).toBe(0));
    expect(count(view, '[data-role="duct"]')).toBe(0);
  });

  it("picks a register by a click on it: the id of the app's house, outlined from the compiler's shape", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => useEditorStore.getState().setSystem("hvac"));
    await waitFor(() => expect(count(view, '[data-role="register"]')).toBeGreaterThan(0), { timeout: 10_000 });
    const model = useEditorStore.getState().model;
    const reg = Object.values(model.elements).filter(isHvacRegister).find((r) => r.levelId === ground().id)!;
    const at = screenOf(reg.position);
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    const picked = useEditorStore.getState().selection;
    expect(picked.length).toBe(1);
    expect(model.elements[picked[0]!]?.systemId).toBe("hvac");
    await waitFor(() => expect(view.container.querySelector(`[data-hearth-new-plan-feedback] [data-feedback-for="${picked[0]}"]`)).not.toBeNull());
  });

  it("a duct being drawn is in the drawing before it is finished, and nothing is committed", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => {
      useEditorStore.getState().setSystem("hvac");
      currentLayout().tools!.getState().setTool("duct");
    });
    await waitFor(() => expect(count(view, '[data-role="duct"]')).toBeGreaterThan(0), { timeout: 10_000 });
    const ducts = () => count(view, 'path[data-role="duct"]');
    const before = ducts();
    const n = entries();
    fireEvent.pointerDown(svg, mouse(screenOf({ x: 5200, y: 2200 })));
    fireEvent.pointerMove(svg, mouse(screenOf({ x: 8200, y: 2200 })));
    await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan-draft] polyline")).not.toBeNull());
    await waitFor(() => expect(ducts()).toBeGreaterThan(before), { timeout: 5000 });
    expect(entries()).toBe(n);
  });

  it("a register about to be placed is marked where it would stand and is in the drawing; the click places it", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => {
      useEditorStore.getState().setSystem("hvac");
      currentLayout().tools!.getState().setTool("register");
    });
    await waitFor(() => expect(count(view, '[data-role="register"]')).toBeGreaterThan(0), { timeout: 10_000 });
    const regs = () => count(view, 'path[data-role="register"]');
    const before = regs();
    const n = entries();
    const near = screenOf({ x: 2000, y: 2000 });
    fireEvent.pointerMove(svg, mouse(near));
    await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan-draft] circle")).not.toBeNull());
    await waitFor(() => expect(regs()).toBeGreaterThan(before), { timeout: 5000 });
    expect(entries()).toBe(n);
    fireEvent.pointerDown(svg, mouse(near));
    await waitFor(() => expect(entries()).toBe(n + 1));
  });
});
