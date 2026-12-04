import { beforeEach, describe, expect, it } from "vitest";
import {
  clampCanvasWidthPct,
  DEFAULT_CANVAS_WIDTH_PCT,
  DEFAULT_PANEL_STATE,
  DEFAULT_PROJECT_ID,
  openCanvasOnFirstTurn,
  resetPanelStoreForTests,
  resolveProjectId,
  usePanelStore,
} from "./panel-store";

const PROJECT = "house_willow";

function panelFor(projectId: string) {
  return usePanelStore.getState().byProjectId[projectId] ?? DEFAULT_PANEL_STATE;
}

beforeEach(() => {
  resetPanelStoreForTests();
});

describe("panel-store", () => {
  it("starts with the sidebar and plan closed", () => {
    expect(panelFor(PROJECT)).toEqual(DEFAULT_PANEL_STATE);
    expect(DEFAULT_PANEL_STATE.sidebarOpen).toBe(false);
    expect(DEFAULT_PANEL_STATE.canvasOpen).toBe(false);
    expect(DEFAULT_PANEL_STATE.canvasWidthPct).toBe(DEFAULT_CANVAS_WIDTH_PCT);
    expect(DEFAULT_PANEL_STATE.canvasExpanded).toBe(false);
  });

  it("keeps panel state per project", () => {
    usePanelStore.getState().setSidebarOpen(true, PROJECT);
    usePanelStore.getState().setCanvasOpen(true, "other");
    expect(panelFor(PROJECT).sidebarOpen).toBe(true);
    expect(panelFor(PROJECT).canvasOpen).toBe(false);
    expect(panelFor("other").canvasOpen).toBe(true);
  });

  it("opens the plan on the first turn only", () => {
    openCanvasOnFirstTurn(PROJECT);
    const afterFirst = panelFor(PROJECT);
    expect(afterFirst.canvasOpen).toBe(true);
    expect(afterFirst.canvasOpenedOnce).toBe(true);

    usePanelStore.getState().setCanvasOpen(false, PROJECT);
    openCanvasOnFirstTurn(PROJECT);
    expect(panelFor(PROJECT).canvasOpen).toBe(false);
  });

  it("toggles the plan without clearing a later user close", () => {
    openCanvasOnFirstTurn(PROJECT);
    usePanelStore.getState().toggleCanvas(PROJECT);
    expect(panelFor(PROJECT).canvasOpen).toBe(false);
    usePanelStore.getState().toggleCanvas(PROJECT);
    expect(panelFor(PROJECT).canvasOpen).toBe(true);
  });

  it("expanding the plan opens it and collapsing restore keeps it open", () => {
    usePanelStore.getState().toggleCanvasExpanded(PROJECT);
    expect(panelFor(PROJECT)).toMatchObject({
      canvasOpen: true,
      canvasExpanded: true,
    });
    usePanelStore.getState().toggleCanvasExpanded(PROJECT);
    expect(panelFor(PROJECT)).toMatchObject({
      canvasOpen: true,
      canvasExpanded: false,
    });
  });

  it("clamps plan width so the plan and chat both fit", () => {
    expect(clampCanvasWidthPct(10, 1000)).toBeGreaterThanOrEqual(38);
    expect(clampCanvasWidthPct(90, 1000)).toBeCloseTo(63.4);
    usePanelStore.getState().setCanvasWidthPct(12, PROJECT);
    expect(panelFor(PROJECT).canvasWidthPct).toBe(20);
    usePanelStore.getState().setCanvasWidthPct(99, PROJECT);
    expect(panelFor(PROJECT).canvasWidthPct).toBe(80);
  });

  it("resolves a stable project key", () => {
    expect(resolveProjectId({ projectPath: "/tmp/a", projectName: "A", houseId: "h1" })).toBe("h1");
    expect(resolveProjectId({ projectName: "Willow" })).toBe("Willow");
    expect(resolveProjectId({ houseId: "h1" })).toBe("h1");
    expect(resolveProjectId({})).toBe(DEFAULT_PROJECT_ID);
    // House id beats display name, matching experienceProjectId: the same
    // house must not get two keys when a thread stamp meets panel state.
    expect(resolveProjectId({ projectName: "Willow", houseId: "h1" })).toBe("h1");
  });

  it("closing the plan also leaves expand off", () => {
    usePanelStore.getState().setCanvasExpanded(true, PROJECT);
    usePanelStore.getState().setCanvasOpen(false, PROJECT);
    expect(panelFor(PROJECT).canvasExpanded).toBe(false);
  });
});
