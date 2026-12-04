import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ControlLabelsProvider } from "@/components/ui/control-labels";
import { createEmptyHouse } from "@/core/samples/empty";
import { useEditorStore } from "@/editor/store";
import { useExploreStore } from "../store";
import { useExploreUiStore } from "./ui-store";
import { Minimap } from "./Minimap";
import { readVisit } from "@hearth/scene";
import { compiledFor } from "../build/compiled-sync";

/** The walkthrough shows the building of the open house: the minimap draws that. */
const showBuilding = () => useExploreStore.getState().setShownVisit(readVisit(compiledFor(useEditorStore.getState().model)));



afterEach(() => {
  cleanup(); useExploreStore.getState().resetVisit();
  useExploreUiStore.setState({ narrow: false, view: { width: 0, height: 0 }, minimapSize: { narrow: null, wide: null } });
});

it("uses the entrance floor outdoors and follows the basement when walking below it", () => {
  const house = createEmptyHouse();
  house.levels = [
    { id: "basement", name: "Basement", order: 0, elevationMm: -3000, heightMm: 3000 },
    { id: "main", name: "Main", order: 1, elevationMm: 0, heightMm: 3000 },
    { id: "upper", name: "Upper", order: 2, elevationMm: 3000, heightMm: 3000 },
  ];
  useEditorStore.getState().loadModel(house);
  useExploreStore.getState().resetVisit();
  showBuilding();
  useExploreUiStore.getState().setMinimapOpen(true);
  render(<Minimap />);
  const main = screen.getByRole("tab", { name: "Main" });
  const basement = screen.getByRole("tab", { name: "Basement" });
  expect(main.getAttribute("aria-selected")).toBe("true");
  expect(main.textContent).toBe("G");
  expect(basement.textContent).toBe("B1");
  act(() => useExploreStore.getState().setPose({ position: [0, -1.35, 0], yaw: 0, pitch: 0, levelId: "basement", roomId: null }));
  expect(basement.getAttribute("aria-selected")).toBe("true");
  expect(main.getAttribute("aria-selected")).toBe("false");
});

it("grows from its free corner by finger or arrow keys, remembers that size, and hides with a cross", () => {
  const house = createEmptyHouse();
  house.levels = [{ id: "main", name: "Main", order: 0, elevationMm: 0, heightMm: 3000 }];
  house.elements.room = { id: "room", kind: "room", systemId: "architecture", levelId: "main", roomType: "living", polygon: [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }] };
  // (a room is the space walls enclose: it has walls round it)
  const corners = [{ x: 0, y: 0 }, { x: 6000, y: 0 }, { x: 6000, y: 4000 }, { x: 0, y: 4000 }];
  corners.forEach((a, i) => {
    const b = corners[(i + 1) % 4]!;
    house.elements[`wall-${i}`] = { id: `wall-${i}`, kind: "wall", systemId: "architecture", levelId: "main", a, b, thicknessMm: 200, heightMm: 3000 } as never;
  });
  useEditorStore.getState().loadModel(house);
  useExploreStore.getState().resetVisit();
  showBuilding();
  useExploreUiStore.getState().setMinimapOpen(true);
  // The test browser has no pointer capture.
  const capture = vi.fn();
  Object.assign(HTMLElement.prototype, { setPointerCapture: capture, hasPointerCapture: () => true, releasePointerCapture: () => {} });
  try {
    render(<Minimap />);
    const plan = () => screen.getByRole("img", { name: /Plan of this floor/ });
    expect([plan().getAttribute("width"), plan().getAttribute("height")]).toEqual(["204", "152"]);
    const corner = screen.getByRole("button", { name: "Resize the map" });

    // A press that never moves leaves nothing to remember.
    fireEvent.pointerDown(corner, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerUp(corner, { pointerId: 1, clientX: 100, clientY: 100 });
    expect(useExploreUiStore.getState().minimapSize.wide).toBeNull();

    // Up and to the right grows it; the plan follows the finger, and is remembered on release.
    fireEvent.pointerDown(corner, { pointerId: 2, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(corner, { pointerId: 2, clientX: 140, clientY: 70 });
    expect([plan().getAttribute("width"), plan().getAttribute("height")]).toEqual(["244", "182"]);
    expect(useExploreUiStore.getState().minimapSize.wide).toBeNull();
    fireEvent.pointerUp(corner, { pointerId: 2, clientX: 140, clientY: 70 });
    expect(useExploreUiStore.getState().minimapSize.wide).toEqual({ width: 244, height: 182 });

    // Never smaller than a readable plan.
    fireEvent.pointerDown(corner, { pointerId: 3, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(corner, { pointerId: 3, clientX: -400, clientY: 600 });
    fireEvent.pointerCancel(corner, { pointerId: 3 });
    expect(useExploreUiStore.getState().minimapSize.wide).toEqual({ width: 150, height: 110 });

    fireEvent.keyDown(corner, { key: "ArrowRight" });
    fireEvent.keyDown(corner, { key: "ArrowUp", shiftKey: true });
    expect(useExploreUiStore.getState().minimapSize.wide).toEqual({ width: 166, height: 158 });
    expect([plan().getAttribute("width"), plan().getAttribute("height")]).toEqual(["166", "158"]);

    // A phone keeps its own size: larger than the corner map by default.
    act(() => useExploreUiStore.setState({ narrow: true, view: { width: 390, height: 844 }, narrowMinimapOpen: true }));
    expect(Number(plan().getAttribute("width"))).toBeGreaterThan(204);

    const hide = screen.getByRole("button", { name: "Hide the map" });
    expect(hide.querySelector("svg")?.getAttribute("class")).toContain("lucide-x");
    fireEvent.click(hide);
    expect(screen.getByRole("button", { name: "Show the map" })).toBeTruthy();
  } finally {
    expect(capture).toHaveBeenCalled();
    Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
    Reflect.deleteProperty(HTMLElement.prototype, "hasPointerCapture");
    Reflect.deleteProperty(HTMLElement.prototype, "releasePointerCapture");
  }
});

it("keeps Resize inside the map when the word is showing", () => {
  const house = createEmptyHouse();
  house.levels = [{ id: "main", name: "Main", order: 0, elevationMm: 0, heightMm: 3000 }];
  useEditorStore.getState().loadModel(house);
  useExploreStore.getState().resetVisit();
  showBuilding();
  useExploreUiStore.getState().setMinimapOpen(true);
  render(
    <ControlLabelsProvider value="always">
      <Minimap />
    </ControlLabelsProvider>,
  );
  const map = document.querySelector("[data-hearth-minimap]") as HTMLElement;
  const resize = screen.getByRole("button", { name: "Resize" });
  expect(map.contains(resize)).toBe(true);
  expect(resize.className).not.toContain("absolute");
  expect(resize.className).not.toMatch(/(?:^|\s)-top-/);
  expect(resize.className).not.toMatch(/(?:^|\s)-right-/);
});
