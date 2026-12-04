import "@/editor/studio-ready.fixtures";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { useEditorStore } from "@/editor/store";
import { useExploreStore } from "@/explore/store";
import { CenterPane } from "./CenterPane";

vi.mock("@/editor/canvas/PlanCanvas", () => ({ PlanCanvas: () => <div>Plan</div> }));
// the 3D view says it has drawn the house when the test says so (`threeDrawn`); `data-active` is whether it is drawing
const threeProps: { onDrawn?: () => void } = {};
vi.mock("@/three/lazy", () => ({
  LazyHouseCanvas: ({ active, onDrawn }: { active: boolean; onDrawn?: () => void }) => {
    threeProps.onDrawn = onDrawn;
    return <div data-testid="three" data-active={active}>3D</div>;
  },
}));
vi.mock("@/explore/lazy", () => ({ LazyExploreView: ({ active }: { active: boolean }) => <div data-testid="explore" data-active={active} /> }));
vi.mock("@/editor/panels/BuildSheetView", () => ({ BuildSheetView: () => <div>Build sheet</div> }));
vi.mock("@/editor/panels/Toolbar", () => ({ Toolbar: () => null }));
vi.mock("@/editor/panels/SaveErrorDialog", () => ({ SaveErrorDialog: () => null }));

beforeEach(() => {
  useEditorStore.getState().loadModel(createEmptyHouse());
  useEditorStore.setState({ viewMode: "plan", activeSystemId: "architecture", persistStatus: "ok" });
  useExploreStore.getState().resetVisit();
  threeProps.onDrawn = undefined;
});
afterEach(cleanup);

describe("retained Explore scene", () => {
  it("loads on first entry and keeps the same scene across other views and the build sheet", () => {
    render(<CenterPane narrow={false} />);
    expect(screen.queryByTestId("explore")).toBeNull();
    act(() => useEditorStore.setState({ viewMode: "explore" }));
    const scene = screen.getByTestId("explore");
    act(() => useExploreStore.getState().setStatus("ready"));

    for (const viewMode of ["plan", "three", "split"] as const) {
      act(() => useEditorStore.setState({ viewMode }));
      if (viewMode !== "plan") act(() => threeProps.onDrawn?.());
      expect(screen.getByTestId("explore")).toBe(scene);
      expect(scene.dataset.active).toBe("false");
      expect(scene.parentElement?.hasAttribute("inert")).toBe(true);
      expect(scene.parentElement?.className).toContain("invisible");
      act(() => useEditorStore.setState({ viewMode: "explore" }));
      expect(screen.getByTestId("explore")).toBe(scene);
      expect(scene.dataset.active).toBe("true");
      expect(scene.parentElement?.hasAttribute("inert")).toBe(false);
    }

    act(() => useEditorStore.setState({ activeSystemId: "build-sheet" }));
    expect(screen.getByText("Build sheet")).toBeTruthy();
    expect(screen.getByTestId("explore")).toBe(scene);
    expect(scene.dataset.active).toBe("false");
    act(() => useEditorStore.setState({ activeSystemId: "architecture" }));
    expect(screen.getByTestId("explore")).toBe(scene);
    expect(scene.dataset.active).toBe("true");
  });

  it("prepares the walkthrough out of sight when the AI asks for pictures, leaving the plan on screen", () => {
    render(<CenterPane narrow={false} />);
    expect(screen.queryByTestId("explore")).toBeNull();
    act(() => useExploreStore.getState().prepareOutOfSight());
    const scene = screen.getByTestId("explore");
    expect(scene.dataset.active).toBe("false");
    expect(scene.parentElement?.className).toContain("invisible");
    expect(useEditorStore.getState().viewMode).toBe("plan");
  });

  it("releases the previous house without preparing the next house until entry", () => {
    useEditorStore.setState({ viewMode: "explore" });
    render(<CenterPane narrow={false} />);
    const scene = screen.getByTestId("explore");
    act(() => useEditorStore.setState({ viewMode: "plan", model: { ...createEmptyHouse(), id: "another-house" } }));
    expect(scene.isConnected).toBe(false);
    expect(screen.queryByTestId("explore")).toBeNull();
    act(() => useEditorStore.setState({ viewMode: "explore" }));
    expect(screen.getByTestId("explore")).not.toBe(scene);
  });

  it("allows a failed scene to be prepared again after leaving", () => {
    useEditorStore.setState({ viewMode: "explore" });
    render(<CenterPane narrow={false} />);
    const scene = screen.getByTestId("explore");
    act(() => useExploreStore.getState().setStatus("error"));
    act(() => useEditorStore.setState({ viewMode: "plan" }));
    expect(scene.isConnected).toBe(false);
    act(() => useEditorStore.setState({ viewMode: "explore" }));
    expect(screen.getByTestId("explore")).not.toBe(scene);
  });
});

describe("switching views", () => {
  const pane = (text: string) => screen.getByText(text).closest("[data-hearth-view-pane]") as HTMLElement;

  it("keeps the view that is leaving on screen until the 3D view has drawn the house, then lets it go", () => {
    render(<CenterPane narrow={false} />);
    expect(pane("Plan").dataset.hearthViewPane).toBe("shown");
    act(() => useEditorStore.setState({ viewMode: "three" }));
    // the 3D view is making the house: the plan is still what is shown, and the 3D view is drawing out of sight
    expect(pane("Plan").dataset.hearthViewPane).toBe("shown");
    expect(pane("3D").dataset.hearthViewPane).toBe("away");
    expect(screen.getByTestId("three").dataset.active).toBe("true");
    act(() => threeProps.onDrawn?.());
    expect(pane("3D").dataset.hearthViewPane).toBe("shown");
    expect(pane("Plan").dataset.hearthViewPane).toBe("away");
  });

  it("keeps the 3D view once it has been opened, drawing nothing while it is away, and shows it at once when it comes back", () => {
    render(<CenterPane narrow={false} />);
    act(() => useEditorStore.setState({ viewMode: "three" }));
    act(() => threeProps.onDrawn?.());
    const three = screen.getByTestId("three");
    act(() => useEditorStore.setState({ viewMode: "plan" }));
    expect(screen.getByTestId("three")).toBe(three);
    expect(three.dataset.active).toBe("false");
    expect(pane("3D").hasAttribute("inert")).toBe(true);
    act(() => useEditorStore.setState({ viewMode: "three" }));
    expect(screen.getByTestId("three")).toBe(three);
    expect(three.dataset.active).toBe("true");
    expect(pane("3D").dataset.hearthViewPane).toBe("shown");
  });
});
