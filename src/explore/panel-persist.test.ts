// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { useEditorStore } from "@/editor/store";
import type { ExplorePanel } from "./contracts";
import { EXPLORE_PANELS_STORAGE_LIMIT, startPanelPersistence } from "./panel-persist";
import { useExploreStore } from "./store";

function panel(id: string, text = "A note"): ExplorePanel {
  return {
    id,
    title: id,
    controls: [{ id: "n", type: "note", text }],
    createdBy: "person",
  };
}

describe("explore panel persistence", () => {
  const originalId = useEditorStore.getState().model.id;

  afterEach(() => {
    useEditorStore.setState({ model: { ...useEditorStore.getState().model, id: originalId } });
    useExploreStore.setState({ panels: [] });
    window.localStorage.removeItem(`hearth.explore.panels.v1:${originalId}`);
    window.localStorage.removeItem("hearth.explore.panels.v1:house-a");
    window.localStorage.removeItem("hearth.explore.panels.v1:house-b");
  });

  it("saves panels for the open house and restores them on return", () => {
    useEditorStore.setState({ model: { ...useEditorStore.getState().model, id: "house-a" } });
    useExploreStore.setState({ panels: [] });
    const stop = startPanelPersistence();
    useExploreStore.getState().upsertPanel(panel("colour"));
    const saved = window.localStorage.getItem("hearth.explore.panels.v1:house-a");
    expect(saved).toContain("colour");

    useEditorStore.setState({ model: { ...useEditorStore.getState().model, id: "house-b" } });
    expect(useExploreStore.getState().panels).toEqual([]);

    useEditorStore.setState({ model: { ...useEditorStore.getState().model, id: "house-a" } });
    expect(useExploreStore.getState().panels.map((item) => item.id)).toEqual(["colour"]);
    stop();
  });

  it("skips malformed stored controls while retaining valid panels", () => {
    useEditorStore.setState({ model: { ...useEditorStore.getState().model, id: "house-a" } });
    localStorage.setItem("hearth.explore.panels.v1:house-a", JSON.stringify([panel("valid"), { ...panel("broken"), controls: [null] }, { ...panel("bad-value"), controls: [{ id: "c", type: "color", label: "Colour", value: 42, bind: { kind: "ask", prompt: "Use it" } }] }]));
    const stop = startPanelPersistence();
    expect(useExploreStore.getState().panels.map(panel => panel.id)).toEqual(["valid"]);
    stop();
  });

  it("drops the oldest panels when the saved list is too large", () => {
    useEditorStore.setState({ model: { ...useEditorStore.getState().model, id: "house-a" } });
    useExploreStore.setState({ panels: [] });
    const stop = startPanelPersistence();
    const bulky = "x".repeat(20_000);
    useExploreStore.getState().upsertPanel(panel("old", bulky));
    useExploreStore.getState().upsertPanel(panel("mid", bulky));
    useExploreStore.getState().upsertPanel(panel("new", bulky));
    const raw = window.localStorage.getItem("hearth.explore.panels.v1:house-a") ?? "";
    expect(raw.length).toBeLessThanOrEqual(EXPLORE_PANELS_STORAGE_LIMIT);
    expect(raw).toContain("new");
    expect(raw).not.toContain("old");
    stop();
  });
});
