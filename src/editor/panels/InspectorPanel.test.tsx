import "@/editor/studio-ready.fixtures";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { EditorSessionContext, type EditorSessionValue } from "@/editor/session-context";
import { useEditorStore } from "@/editor/store";
import { currentLayout } from "@/shell/layouts";
import { IDLE_TOOLS } from "@/shell/tool-state";
import { InspectorPanel } from "./InspectorPanel";

function renderInspector() {
  const state = useEditorStore.getState();
  return render(
    <EditorSessionContext.Provider value={{ ...state, api: state.getApi(currentLayout().tools ?? IDLE_TOOLS) } as EditorSessionValue}>
      <div style={{ position: "relative", width: 800, height: 600 }}>
        <InspectorPanel />
      </div>
    </EditorSessionContext.Provider>,
  );
}

describe("InspectorPanel", () => {
  beforeEach(() => {
    const model = buildSampleHouse();
    useEditorStore.getState().loadModel(model);
    const id = Object.keys(model.elements)[0]!;
    useEditorStore.getState().select([id]);
    useEditorStore.getState().openInspector();
  });

  afterEach(() => {
    cleanup();
  });

  it("lets the user close the inspector", () => {
    renderInspector();
    expect(document.querySelector("[data-hearth-inspector]")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close inspector" }));
    expect(useEditorStore.getState().selection).toHaveLength(1);
    expect(useEditorStore.getState().inspectorOpen).toBe(false);
  });

  it("keeps inspector fields in a scrollable body", () => {
    renderInspector();
    const body = document.querySelector("[data-hearth-inspector-body]");
    expect(body).toBeTruthy();
    expect(body?.className).toContain("overflow-y-auto");
    expect(document.querySelector("[data-hearth-inspector-chrome]")).toBeTruthy();
  });

  it("moves when the header is dragged", () => {
    renderInspector();
    const chrome = document.querySelector("[data-hearth-inspector-chrome]")!;
    const panel = document.querySelector("[data-hearth-inspector]") as HTMLElement;
    fireEvent.pointerDown(chrome, { clientX: 200, clientY: 180, button: 0 });
    fireEvent.pointerMove(window, { clientX: 260, clientY: 120 });
    expect(panel.style.transform).toBe("translate(60px, -60px)");
  });
});
