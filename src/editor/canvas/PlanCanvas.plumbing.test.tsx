import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanCanvas } from "./PlanCanvas";
import { useEditorStore } from "@/editor/store";
import { currentLayout } from "@/shell/layouts";
import { buildSampleHouse } from "@/systems/sample";
import { isPlumbingRun } from "@/systems/plumbing/elements";
import { isWall } from "@/core/model/guards";
import { sortedLevels } from "@/core/model/types";
import { forgetCosts } from "./new-plan-preview";
import { useExperienceStore } from "@/editor/experience/store";

/**
 * The plumbing on the compiler's plan: the pipes, the stacks and the fixtures are the painter's, in the role the layer has in the view (the one worked on, shown and faint, or switched off),
 * picked from the compiler's geometry, and the plumbing tools show what they are about to do. The old plumbing layer draws nothing while the compiler's plan is on.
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
const mouse = (p: { x: number; y: number }, extra: Record<string, unknown> = {}) => ({ pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: p.x, clientY: p.y, button: 0, ...extra });

const count = (view: ReturnType<typeof mount>["view"], selector: string) => view.container.querySelectorAll(`[data-hearth-new-plan] ${selector}`).length;
async function ready(view: ReturnType<typeof mount>["view"]) {
  await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan]")).not.toBeNull(), { timeout: 20_000 });
}
const entries = () => useEditorStore.getState().live!.history.entries.length;

describe("the plumbing on the plan the compiler draws", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    stubMatchMedia();
    class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    forgetCosts();
    // Architect mode: the layers are the person's to switch (Simple keeps the trades out of sight until they are asked for)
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

  it("shows the pipes faint while another layer is worked on, at full when plumbing is, and the old plumbing layer draws none of it", async () => {
    const { view } = mount();
    await ready(view);
    // the architecture is worked on: the pipes are there, ghosted, with neither flow arrows nor joints nor stack tags
    await waitFor(() => expect(count(view, '[data-role^="pipe-"]')).toBeGreaterThan(0), { timeout: 10_000 });
    const faint = view.container.querySelectorAll('[data-hearth-new-plan] [data-role^="pipe-"]');
    for (const el of faint) expect(el.getAttribute("opacity")).toBe("0.4");
    expect(count(view, '[data-role="stack-tag"]')).toBe(0);
    expect(count(view, '[data-role="flow-arrow"]')).toBe(0);
    expect(view.container.querySelectorAll('[data-system="plumbing"]').length).toBe(0);
    act(() => useEditorStore.getState().setSystem("plumbing"));
    await waitFor(() => expect(count(view, '[data-role="stack-tag"]')).toBeGreaterThan(0), { timeout: 10_000 });
    for (const el of view.container.querySelectorAll('[data-hearth-new-plan] [data-role^="pipe-"]')) expect(el.getAttribute("opacity")).toBeNull();
    expect(count(view, '[data-role="flow-arrow"]')).toBeGreaterThan(0);
    expect(count(view, '[data-role="pipe-node"]')).toBeGreaterThan(0);
    expect(view.container.querySelectorAll('[data-system="plumbing"]').length).toBe(0);
  });

  it("draws nothing of the plumbing, fixtures included, when its layer is switched off", async () => {
    const { view } = mount();
    await ready(view);
    await waitFor(() => expect(count(view, '[data-role^="pipe-"]')).toBeGreaterThan(0), { timeout: 10_000 });
    expect(count(view, '[data-role="fixture"]')).toBeGreaterThan(0);
    act(() => useEditorStore.setState({ hiddenSystemIds: ["plumbing"] }));
    await waitFor(() => expect(count(view, '[data-role^="pipe-"]')).toBe(0));
    expect(count(view, '[data-role="fixture"]')).toBe(0);
    expect(count(view, '[data-role="stack"]')).toBe(0);
  });

  it("picks a pipe by a click on it: the id of the app's house, outlined from the compiler's shape; and not while the layer is off", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => useEditorStore.getState().setSystem("plumbing"));
    const model = useEditorStore.getState().model;
    const run = Object.values(model.elements).filter(isPlumbingRun).find((r) => r.levelId === ground().id && Math.abs(r.points[0]!.x - r.points[1]!.x) > 800 && Math.abs(r.points[0]!.y - r.points[1]!.y) < 5)!;
    const at = screenOf({ x: (run.points[0]!.x + run.points[1]!.x) / 2, y: run.points[0]!.y });
    await waitFor(() => expect(count(view, '[data-role^="pipe-"]')).toBeGreaterThan(0), { timeout: 10_000 });
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    const picked = useEditorStore.getState().selection;
    expect(picked.length).toBe(1);
    expect(model.elements[picked[0]!]?.systemId).toBe("plumbing");
    await waitFor(() => expect(view.container.querySelector(`[data-hearth-new-plan-feedback] [data-feedback-for="${picked[0]}"]`)).not.toBeNull());
    useEditorStore.getState().select([]);
    act(() => useEditorStore.setState({ hiddenSystemIds: ["plumbing"] }));
    await waitFor(() => expect(count(view, '[data-role^="pipe-"]')).toBe(0));
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    const again = useEditorStore.getState().selection;
    expect(again.every((id) => model.elements[id]?.systemId !== "plumbing")).toBe(true);
  });

  it("a pipe being drawn is in the drawing before the second click, with its length marked, and nothing is committed until it is finished", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => {
      useEditorStore.getState().setSystem("plumbing");
      currentLayout().tools!.getState().setTool("run");
    });
    await waitFor(() => expect(count(view, '[data-role^="pipe-"]')).toBeGreaterThan(0), { timeout: 10_000 });
    const pipes = () => count(view, 'path[data-role^="pipe-"]');
    const before = pipes();
    const n = entries();
    const a = { x: 5200, y: 2200 }, b = { x: 8200, y: 2200 };
    fireEvent.pointerDown(svg, mouse(screenOf(a)));
    fireEvent.pointerMove(svg, mouse(screenOf(b)));
    await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan-draft] polyline")).not.toBeNull());
    await waitFor(() => expect(pipes()).toBe(before + 1), { timeout: 5000 });
    expect(entries()).toBe(n);
    // the old plumbing layer draws no draft of it
    expect(view.container.querySelectorAll('[data-system="plumbing"]').length).toBe(0);
  });

  it("a fixture about to be placed is outlined where it would stand, turned to its wall, and is in the drawing; the click places it there", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => {
      useEditorStore.getState().setSystem("plumbing");
      currentLayout().tools!.getState().setTool("fixture");
    });
    const model = useEditorStore.getState().model;
    const wall = Object.values(model.elements).filter(isWall).find((w) => w.levelId === ground().id && Math.abs(w.a.y - w.b.y) < 5 && Math.abs(w.a.x - w.b.x) > 6000)!;
    const near = screenOf({ x: (wall.a.x + wall.b.x) / 2 + 1500, y: wall.a.y + 450 });
    await waitFor(() => expect(count(view, '[data-role="fixture"]')).toBeGreaterThan(0), { timeout: 10_000 });
    const fixtures = () => count(view, 'path[data-role="fixture"]');
    const before = fixtures();
    const n = entries();
    fireEvent.pointerMove(svg, mouse(near));
    await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan-draft] rect")).not.toBeNull());
    await waitFor(() => expect(fixtures()).toBe(before + 1), { timeout: 5000 });
    expect(entries()).toBe(n);
    fireEvent.pointerDown(svg, mouse(near));
    await waitFor(() => expect(entries()).toBe(n + 1));
    await waitFor(() => expect(fixtures()).toBe(before + 1));
  });
});
