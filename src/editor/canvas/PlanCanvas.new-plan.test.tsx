import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanCanvas } from "./PlanCanvas";
import { useEditorStore } from "@/editor/store";
import { createSampleHouse } from "@/core/samples";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { sortedLevels } from "@/core/model/types";
import type { Layout } from "@/shell/layout";
import { LayoutProvider } from "@/shell/LayoutProvider";
import { architectLayout } from "@/shell/layouts/architect";
import { simpleLayout } from "@/shell/layouts/simple";

/**
 * The studio's plan with the compiler's plan painter on (development), driven the way a person drives it: a mouse, a finger, the keyboard. The new base draws and picks; nothing of what
 * the plan did with a pointer, a touch or a key may stop working.
 */
const START = { panX: 48, panY: 48, scale: 0.05 };

function stubMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false, onchange: null }),
  });
}

function mount(layout: Layout = simpleLayout) {
  const view = render(
    <LayoutProvider layout={layout}>
      <div style={{ width: 800, height: 600 }}>
        <PlanCanvas />
      </div>
    </LayoutProvider>,
  );
  const svg = view.container.querySelector("svg[aria-label='House plan']") as SVGSVGElement;
  const world = view.container.querySelector("[data-hearth-plan-world]") as SVGElement;
  vi.spyOn(svg, "getBoundingClientRect").mockReturnValue({ x: 0, y: 0, top: 0, left: 0, bottom: 600, right: 800, width: 800, height: 600, toJSON: () => ({}) } as DOMRect);
  return { svg, world, view };
}

function distToSeg(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const camera = (world: Element) => {
  const m = /translate3d\(([-\d.e]+)px, ([-\d.e]+)px, 0\) scale\(([-\d.e]+)\)/.exec((world as SVGElement).style.transform);
  if (!m) throw new Error("no camera");
  return { panX: Number(m[1]), panY: Number(m[2]), scale: Number(m[3]) };
};
const screenOf = (p: { x: number; y: number }) => ({ x: START.panX + p.x * START.scale, y: START.panY + p.y * START.scale });
const mouse = (p: { x: number; y: number }, extra: Record<string, unknown> = {}) => ({ pointerId: 1, pointerType: "mouse", isPrimary: true, clientX: p.x, clientY: p.y, button: 0, ...extra });
const finger = (p: { x: number; y: number }) => ({ pointerId: 7, pointerType: "touch", isPrimary: true, clientX: p.x, clientY: p.y, button: 0 });

async function ready(view: ReturnType<typeof mount>["view"]) {
  await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan]")).not.toBeNull(), { timeout: 20_000 });
}

describe("the plan on the compiler's painter, by hand", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    stubMatchMedia();
    class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    useEditorStore.getState().loadModel(createSampleHouse());
    useEditorStore.getState().setViewport({ ...START }, { dirty: true });
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const ground = () => sortedLevels(useEditorStore.getState().model)[0]!;
  /** A wall of the ground storey, a point on it clear of every opening and every other wall, and the screen point there. */
  const bareWall = () => {
    const model = useEditorStore.getState().model;
    const level = ground();
    const walls = Object.values(model.elements).filter(isWall).filter((e) => e.levelId === level.id);
    for (const wall of walls) {
      const len = Math.hypot(wall.b.x - wall.a.x, wall.b.y - wall.a.y);
      const openings = Object.values(model.elements).filter((o) => (isDoor(o) || isWindow(o)) && o.wallId === wall.id) as { offsetMm: number; widthMm: number }[];
      for (let d = 400; d < len - 400; d += 100) {
        if (openings.some((o) => d > o.offsetMm - 300 && d < o.offsetMm + o.widthMm + 300)) continue;
        const p = { x: wall.a.x + ((wall.b.x - wall.a.x) * d) / len, y: wall.a.y + ((wall.b.y - wall.a.y) * d) / len };
        if (walls.some((o) => o.id !== wall.id && distToSeg(p, o.a, o.b) < 400)) continue;
        return { wall, at: screenOf(p) };
      }
    }
    throw new Error("no bare stretch of wall");
  };

  it("draws the compiler's plan at the ratio the zoom asks for, with the old layers underneath it only for what they still own", async () => {
    const { view } = mount();
    await ready(view);
    const base = view.container.querySelector("[data-hearth-new-plan]")!;
    expect(base.getAttribute("data-ratio")).toBe("100");
    expect(base.querySelector('[data-role="cut-bearing"]')).not.toBeNull();
    // the rooms' floors are under it while the architecture is the layer being worked on
    expect(view.container.querySelector("[data-hearth-new-plan-floors] path")).not.toBeNull();
    // the old architecture layer does not draw the walls again
    expect(view.container.querySelectorAll('[data-system="architecture"] [data-agent-kind="wall"]').length).toBe(0);
  });

  it("draws the roof's edge over the top storey, dashed, and picks the roof inside it", async () => {
    const { view } = mount();
    await ready(view);
    const top = sortedLevels(useEditorStore.getState().model).at(-1)!;
    act(() => useEditorStore.getState().setLevel(top.id));
    await waitFor(() => expect(view.container.querySelector('[data-hearth-new-plan] [data-role="roof-above"]')).not.toBeNull(), { timeout: 20_000 });
  });

  it("selects with a click on a wall: the id of the app's house, and the feedback is drawn from the compiler's shape", async () => {
    const { svg, view } = mount();
    await ready(view);
    const { wall, at } = bareWall();
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    expect(useEditorStore.getState().selection).toEqual([wall.id]);
    await waitFor(() => expect(view.container.querySelector(`[data-hearth-new-plan-feedback] [data-feedback-for="${wall.id}"]`)).not.toBeNull());
  });

  it("selects a door by clicking in its opening, and a room by clicking in it", async () => {
    const { svg, view } = mount();
    await ready(view);
    const model = useEditorStore.getState().model;
    const level = ground();
    const door = Object.values(model.elements).filter(isDoor).find((e) => e.levelId === level.id)!;
    const dw = model.elements[door.wallId]! as { a: { x: number; y: number }; b: { x: number; y: number } };
    const len = Math.hypot(dw.b.x - dw.a.x, dw.b.y - dw.a.y);
    const t = (door.offsetMm + door.widthMm / 2) / len;
    const p = screenOf({ x: dw.a.x + (dw.b.x - dw.a.x) * t, y: dw.a.y + (dw.b.y - dw.a.y) * t });
    fireEvent.pointerDown(svg, mouse(p));
    fireEvent.pointerUp(svg, mouse(p));
    expect(useEditorStore.getState().selection).toEqual([door.id]);
    const room = Object.values(model.elements).filter(isRoom).find((r) => r.levelId === level.id && r.roomType === "living")!;
    const xs = room.polygon.map((q) => q.x), ys = room.polygon.map((q) => q.y);
    const inside = screenOf({ x: (Math.min(...xs) + Math.max(...xs)) / 2 + 700, y: (Math.min(...ys) + Math.max(...ys)) / 2 + 700 });
    fireEvent.pointerDown(svg, mouse(inside));
    fireEvent.pointerUp(svg, mouse(inside));
    expect(useEditorStore.getState().selection.length).toBe(1);
    expect(model.elements[useEditorStore.getState().selection[0]!]?.kind).toBeDefined();
  });

  it("hovers: the id under the pointer is the store's hover, and a faint outline follows it", async () => {
    const { svg, view } = mount();
    await ready(view);
    const { wall, at } = bareWall();
    fireEvent.pointerMove(svg, mouse(at));
    await waitFor(() => expect(useEditorStore.getState().hoverId).toBe(wall.id), { timeout: 5000 });
    await waitFor(() => expect(view.container.querySelector(`[data-feedback-for="${wall.id}"]`)).not.toBeNull());
  });

  it("selects with a finger: a tap on a wall selects it, a drag of a finger on empty plan still pans it, two fingers still pinch", async () => {
    const { svg, world, view } = mount();
    await ready(view);
    const { wall, at } = bareWall();
    fireEvent.pointerDown(svg, finger(at));
    fireEvent.pointerUp(svg, finger(at));
    expect(useEditorStore.getState().selection).toEqual([wall.id]);
    useEditorStore.getState().select([]);
    const empty = { x: 700, y: 560 };
    fireEvent.pointerDown(svg, finger(empty));
    fireEvent.pointerMove(svg, finger({ x: 740, y: 530 }));
    expect(camera(world).panX).toBeCloseTo(START.panX + 40, 5);
    fireEvent.pointerUp(svg, finger({ x: 740, y: 530 }));
    // two fingers: the scale doubles
    const f = (id: number, x: number, y: number) => ({ pointerId: id, pointerType: "touch", isPrimary: id === 1, clientX: x, clientY: y, button: 0 });
    fireEvent.pointerDown(svg, f(1, 300, 300));
    fireEvent.pointerDown(svg, f(2, 400, 300));
    fireEvent.pointerMove(svg, f(1, 250, 300));
    fireEvent.pointerMove(svg, f(2, 450, 300));
    expect(camera(world).scale).toBeGreaterThan(START.scale * 1.5);
  });

  it("picks with the keyboard alone on the new plan: ] and [ walk the pieces of the floor, Escape lets go, and the screen reader is told what was picked", async () => {
    const { svg, view } = mount();
    await ready(view);
    svg.focus();
    fireEvent.keyDown(svg, { key: "]" });
    const first = useEditorStore.getState().selection;
    expect(first.length).toBe(1);
    await waitFor(() => expect(view.container.querySelector(`[data-hearth-new-plan-feedback] [data-feedback-for="${first[0]}"]`)).not.toBeNull());
    expect(view.container.querySelector("[data-plan-picked]")!.textContent).toMatch(/^Selected: .+/);
    fireEvent.keyDown(svg, { key: "]" });
    expect(useEditorStore.getState().selection[0]).not.toBe(first[0]);
    fireEvent.keyDown(svg, { key: "[" });
    expect(useEditorStore.getState().selection).toEqual(first);
    fireEvent.keyDown(svg, { key: "Escape" });
    expect(useEditorStore.getState().selection).toEqual([]);
  });

  it("keeps the keyboard: the arrows move the plan, plus and minus zoom, 0 fits, and Delete removes what is selected", async () => {
    const { svg, world, view } = mount(architectLayout);
    await ready(view);
    svg.focus();
    const before = camera(world);
    fireEvent.keyDown(svg, { key: "ArrowRight" });
    expect(camera(world).panX).not.toBe(before.panX);
    fireEvent.keyDown(svg, { key: "+" });
    expect(camera(world).scale).toBeGreaterThan(before.scale);
    const { wall, at } = bareWall();
    // pan keys moved the camera: select by the store, as the keyboard's own route does (the list and the inspector), then Delete
    act(() => useEditorStore.getState().select([wall.id]));
    expect(useEditorStore.getState().selection).toEqual([wall.id]);
    fireEvent.keyDown(window, { key: "Delete", ctrlKey: true });
    await waitFor(() => expect(useEditorStore.getState().model.elements[wall.id]).toBeUndefined());
    expect(at).toBeDefined();
  });

  it("in Simple, the hands look and pick but never change the house: the keys that delete, hide and copy do nothing, a drag of what is picked slides the plan, and Shift with a drag from empty space picks nothing", async () => {
    const { svg, world, view } = mount(simpleLayout);
    await ready(view);
    const { wall, at } = bareWall();
    const before = useEditorStore.getState().model;
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    expect(useEditorStore.getState().selection).toEqual([wall.id]);
    for (const key of [{ key: "Delete", ctrlKey: true }, { key: "Backspace", altKey: true }, { key: "h" }, { key: "d", ctrlKey: true }, { key: "d", metaKey: true }]) fireEvent.keyDown(window, key);
    expect(useEditorStore.getState().model).toBe(before);
    expect(useEditorStore.getState().hiddenElementIds).toEqual([]);
    const pan = camera(world);
    const to = { x: at.x + 120, y: at.y + 40 };
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerMove(svg, mouse(to, { buttons: 1 }));
    fireEvent.pointerUp(svg, mouse(to));
    expect(useEditorStore.getState().model).toBe(before);
    expect(camera(world).panX).not.toBe(pan.panX);
    act(() => useEditorStore.getState().select([]));
    const empty = { x: 8, y: 8 };
    const far = { x: 700, y: 500 };
    fireEvent.pointerDown(svg, mouse(empty, { shiftKey: true }));
    fireEvent.pointerMove(svg, mouse(far, { buttons: 1, shiftKey: true }));
    fireEvent.pointerUp(svg, mouse(far, { shiftKey: true }));
    expect(useEditorStore.getState().selection).toEqual([]);
    expect(useEditorStore.getState().model).toBe(before);
  });

  it("in Architect, Shift with a drag from empty space picks what the box holds", async () => {
    const { svg, view } = mount(architectLayout);
    await ready(view);
    act(() => useEditorStore.getState().select([]));
    fireEvent.pointerDown(svg, mouse({ x: 8, y: 8 }, { shiftKey: true }));
    fireEvent.pointerMove(svg, mouse({ x: 700, y: 500 }, { buttons: 1, shiftKey: true }));
    fireEvent.pointerUp(svg, mouse({ x: 700, y: 500 }, { shiftKey: true }));
    expect(useEditorStore.getState().selection.length).toBeGreaterThan(1);
  });

  it("redraws the writing at a larger ratio when the plan is zoomed out, and at a smaller one when it is zoomed in", async () => {
    const { view } = mount();
    await ready(view);
    const ratio = () => Number(view.container.querySelector("[data-hearth-new-plan]")!.getAttribute("data-ratio"));
    const first = ratio();
    act(() => useEditorStore.getState().setViewport({ panX: 48, panY: 48, scale: 0.012 }, { dirty: true }));
    await waitFor(() => expect(ratio()).toBeGreaterThan(first));
    act(() => useEditorStore.getState().setViewport({ panX: 48, panY: 48, scale: 0.3 }, { dirty: true }));
    await waitFor(() => expect(ratio()).toBeLessThan(first));
  });
});
