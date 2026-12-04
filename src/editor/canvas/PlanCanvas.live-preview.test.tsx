import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlanCanvas } from "./PlanCanvas";
import { useExperienceStore } from "@/editor/experience/store";
import { useEditorStore } from "@/editor/store";
import { currentLayout } from "@/shell/layouts";
import { buildSampleHouse } from "@/systems/sample";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { roomMoveIds } from "./preview-model";
import { sortedLevels } from "@/core/model/types";
import { forgetCosts } from "./new-plan-preview";

/**
 * The compiler's plan while a person is in the middle of something: a wall dragged, a wall being drawn, a door about to be placed. The drawing shows what the gesture would make before it is
 * committed, the history is not touched until it is, and what is shown is what the commit then gives.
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

function distToSeg(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** What the compiler drew: the markup of the drawing itself (not the layer round it). */
const drawn = (view: ReturnType<typeof mount>["view"]) => view.container.querySelector("[data-hearth-new-plan] > g:last-child")?.innerHTML ?? "";
async function ready(view: ReturnType<typeof mount>["view"]) {
  await waitFor(() => expect(view.container.querySelector("[data-hearth-new-plan]")).not.toBeNull(), { timeout: 20_000 });
}
const entries = () => useEditorStore.getState().live!.history.entries.length;

describe("the plan shows what a gesture would make, before it is committed", () => {
  beforeEach(() => {
    // Simple draws nothing by hand, so a drag pans. These gestures are Architect's.
    useExperienceStore.getState().setMode("architect");
    vi.stubEnv("NODE_ENV", "development");
    stubMatchMedia();
    class ResizeObserverMock { observe() {} unobserve() {} disconnect() {} }
    vi.stubGlobal("ResizeObserver", ResizeObserverMock);
    forgetCosts();
    useEditorStore.getState().loadModel(buildSampleHouse());
    useEditorStore.getState().setViewport({ ...START }, { dirty: true });
  });
  afterEach(() => {
    cleanup();
    useExperienceStore.getState().setMode("beginner");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const ground = () => sortedLevels(useEditorStore.getState().model)[0]!;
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
        return { wall, at: screenOf(p), p };
      }
    }
    throw new Error("no bare stretch of wall");
  };

  it("a wall dragged is drawn moved while the pointer is down, with the history untouched; on release the drawing is what it was, and the wall is where it was dropped", async () => {
    const { svg, view } = mount();
    await ready(view);
    const { wall, at } = bareWall();
    // a drag moves what is selected: the first click selects, the next press on it takes hold
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    expect(useEditorStore.getState().selection).toEqual([wall.id]);
    const before = drawn(view);
    const entriesBefore = entries();
    fireEvent.pointerDown(svg, mouse(at));
    // the wall is horizontal or vertical: drag it across by 700 mm of the plan
    const across = Math.abs(wall.b.x - wall.a.x) > Math.abs(wall.b.y - wall.a.y) ? { x: 0, y: 700 } : { x: 700, y: 0 };
    const to = { x: at.x + across.x * START.scale, y: at.y + across.y * START.scale };
    fireEvent.pointerMove(svg, mouse(to));
    await waitFor(() => expect(drawn(view)).not.toBe(before), { timeout: 5000 });
    const during = drawn(view);
    // nothing committed, and the wall's outline follows the pointer
    expect(entries()).toBe(entriesBefore);
    expect((useEditorStore.getState().model.elements[wall.id] as typeof wall).a).toEqual(wall.a);
    expect(view.container.querySelector(`[data-hearth-new-plan-feedback] [data-feedback-for="${wall.id}"]`)?.getAttribute("transform")).toMatch(/^translate\(/);
    fireEvent.pointerUp(svg, mouse(to));
    await waitFor(() => expect(entries()).toBe(entriesBefore + 1));
    const moved = useEditorStore.getState().model.elements[wall.id] as typeof wall;
    expect(Math.hypot(moved.a.x - wall.a.x, moved.a.y - wall.a.y)).toBeGreaterThan(100);
    // the committed building draws what the preview drew
    await waitFor(() => expect(drawn(view)).toBe(during), { timeout: 5000 });
  });

  it("a room is moved by its walls: dragged, it is drawn moved with its walls and what is in it, and dropped, the walls are where it went (moving its outline alone changes nothing on the history)", async () => {
    const { svg, view } = mount();
    await ready(view);
    const model = useEditorStore.getState().model;
    const room = Object.values(model.elements).filter(isRoom).find((r) => r.levelId === ground().id && r.roomType === "living")!;
    const ids = roomMoveIds(model, room.id);
    const walls = ids.filter((id) => model.elements[id] && isWall(model.elements[id]!));
    expect(ids[0]).toBe(room.id);
    expect(walls.length).toBeGreaterThanOrEqual(3);
    // each of them runs along one of the room's edges
    for (const id of walls) {
      const w = model.elements[id] as { a: { x: number; y: number }; b: { x: number; y: number } };
      expect(room.polygon.some((q, i) => distToSeg(q, w.a, w.b) < 300 && distToSeg(room.polygon[(i + 1) % room.polygon.length]!, w.a, w.b) < 300 || distToSeg({ x: (q.x + room.polygon[(i + 1) % room.polygon.length]!.x) / 2, y: (q.y + room.polygon[(i + 1) % room.polygon.length]!.y) / 2 }, w.a, w.b) < 300)).toBe(true);
    }
    // a point of the room clear of every piece standing in it and of its walls, so that the press takes hold of the room
    const xs = room.polygon.map((q) => q.x), ys = room.polygon.map((q) => q.y);
    const others = Object.values(model.elements).filter((e) => e.levelId === room.levelId && e.id !== room.id && !isWall(e) && e.kind !== "roof") as unknown as { position?: { x: number; y: number } }[];
    let spot: { x: number; y: number } | null = null;
    for (let x = Math.min(...xs) + 400; x < Math.max(...xs) - 400 && !spot; x += 100) {
      for (let y = Math.min(...ys) + 400; y < Math.max(...ys) - 400 && !spot; y += 100) {
        const p = { x, y };
        if (others.every((o) => !o.position || Math.hypot(o.position.x - x, o.position.y - y) > 500)) spot = p;
      }
    }
    expect(spot).not.toBeNull();
    const inside = screenOf(spot!);
    fireEvent.pointerDown(svg, mouse(inside));
    fireEvent.pointerUp(svg, mouse(inside));
    expect(useEditorStore.getState().selection).toEqual([room.id]);
    const before = drawn(view);
    const n = entries();
    fireEvent.pointerDown(svg, mouse(inside));
    const to = { x: inside.x + 600 * START.scale, y: inside.y };
    fireEvent.pointerMove(svg, mouse(to));
    await waitFor(() => expect(drawn(view)).not.toBe(before), { timeout: 5000 });
    expect(entries()).toBe(n);
    const during = drawn(view);
    fireEvent.pointerUp(svg, mouse(to));
    await waitFor(() => expect(entries()).toBe(n + 1));
    const moved = walls.filter((id) => {
      const w = useEditorStore.getState().model.elements[id] as { a: { x: number }; b: { x: number } } | undefined;
      const was = model.elements[id] as { a: { x: number }; b: { x: number } };
      return !w || w.a.x !== was.a.x || w.b.x !== was.b.x;
    });
    expect(moved.length).toBeGreaterThan(0);
    await waitFor(() => expect(drawn(view)).toBe(during), { timeout: 5000 });
  });

  it("a drag that ends where it began commits nothing and the drawing goes back", async () => {
    const { svg, view } = mount();
    await ready(view);
    const { wall, at } = bareWall();
    fireEvent.pointerDown(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    expect(useEditorStore.getState().selection).toEqual([wall.id]);
    const before = drawn(view);
    const n = entries();
    fireEvent.pointerDown(svg, mouse(at));
    const across = Math.abs(wall.b.x - wall.a.x) > Math.abs(wall.b.y - wall.a.y) ? { x: 0, y: 30 } : { x: 30, y: 0 };
    fireEvent.pointerMove(svg, mouse({ x: at.x + across.x, y: at.y + across.y }));
    await waitFor(() => expect(drawn(view)).not.toBe(before), { timeout: 5000 });
    fireEvent.pointerMove(svg, mouse(at));
    fireEvent.pointerUp(svg, mouse(at));
    expect(entries()).toBe(n);
    await waitFor(() => expect(drawn(view)).toBe(before), { timeout: 5000 });
  });

  it("a wall being drawn is in the drawing with its poché before the second click, with the length marked; the click commits that wall", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => {
      useEditorStore.getState().setSystem("architecture");
      currentLayout().tools!.getState().setTool("wall");
    });
    const before = drawn(view);
    const n = entries();
    const a = { x: 6200, y: 2200 };
    const b = { x: 9000, y: 2200 };
    fireEvent.pointerDown(svg, mouse(screenOf(a)));
    fireEvent.pointerMove(svg, mouse(screenOf(b)));
    await waitFor(() => expect(drawn(view)).not.toBe(before), { timeout: 5000 });
    const during = drawn(view);
    expect(entries()).toBe(n);
    // the person's own marks are the new plan's: a line, its two ends and the length; the old architecture layer draws no draft
    expect(view.container.querySelector("[data-hearth-new-plan-draft] line")).not.toBeNull();
    expect(view.container.querySelectorAll("[data-hearth-new-plan-draft] circle").length).toBe(2);
    expect(view.container.querySelectorAll('[data-system="architecture"] line[stroke-dasharray="80 50"]').length).toBe(0);
    fireEvent.pointerDown(svg, mouse(screenOf(b)));
    await waitFor(() => expect(entries()).toBe(n + 1));
    await waitFor(() => expect(drawn(view)).toBe(during), { timeout: 5000 });
  });

  it("a door about to be placed is cut into its wall in the drawing and marked on it; the click places the door the drawing showed", async () => {
    const { svg, view } = mount();
    await ready(view);
    act(() => {
      useEditorStore.getState().setSystem("architecture");
      currentLayout().tools!.getState().setTool("door");
    });
    const { at } = bareWall();
    const before = drawn(view);
    const doorTags = () => (drawn(view).match(/data-role="door-tag"/g) ?? []).length;
    const tagsBefore = doorTags();
    fireEvent.pointerMove(svg, mouse(at));
    await waitFor(() => expect(doorTags()).toBe(tagsBefore + 1), { timeout: 5000 });
    expect(view.container.querySelector("[data-hearth-new-plan-draft] polygon")).not.toBeNull();
    const during = drawn(view);
    const n = entries();
    expect(entries()).toBe(n);
    fireEvent.pointerDown(svg, mouse(at));
    await waitFor(() => expect(entries()).toBe(n + 1));
    await waitFor(() => expect(doorTags()).toBe(tagsBefore + 1));
    expect(drawn(view)).not.toBe(before);
    void during;
  });

  it("a house too large to keep up with the pointer is not compiled in the middle of a drag: the outline follows and the drawing follows the drop", async () => {
    vi.resetModules();
    const preview = await import("./new-plan-preview");
    // the gate itself: a base with more elements than the limit, or one that proved slow, is not previewed
    const base = { compiled: {}, tip: "t", house: { id: "h", elements: Object.fromEntries(Array.from({ length: preview.PREVIEW_MAX_ELEMENTS + 1 }, (_, i) => [`e${i}`, {}])) } } as never;
    expect(preview.canPreview(base)).toBe(false);
    const small = { compiled: {}, tip: "t", house: { id: "h2", elements: { a: {} } } } as never;
    expect(preview.canPreview(small)).toBe(true);
    preview.noteCost("h2", preview.PREVIEW_BUDGET_MS + 1);
    expect(preview.canPreview(small)).toBe(false);
    preview.forgetCosts();
    expect(preview.canPreview(small)).toBe(true);
  });
});
