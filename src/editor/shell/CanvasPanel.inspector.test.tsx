import "@/editor/studio-ready.fixtures";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { isWall } from "@/core/model/guards";
import { EditorSessionContext, type EditorSessionValue } from "@/editor/session-context";
import { useEditorStore } from "@/editor/store";
import { LayoutProvider } from "@/shell/LayoutProvider";
import type { Layout } from "@/shell/layout";
import { architectLayout } from "@/shell/layouts/architect";
import { simpleLayout } from "@/shell/layouts/simple";
import { IDLE_TOOLS } from "@/shell/tool-state";
import { buildSampleHouse } from "@/systems/sample";
import { CanvasPanel } from "./CanvasPanel";

vi.mock("@/editor/canvas/CenterPane", () => ({
  CenterPane: () => <div data-testid="center-pane" />,
}));

/** The house panel in one layout, with the session the inspector edits through. */
function panel(layout: Layout) {
  const state = useEditorStore.getState();
  const session = { ...state, api: state.getApi(layout.tools ?? IDLE_TOOLS), tools: layout.tools } as EditorSessionValue;
  return (
    <EditorSessionContext.Provider value={session}>
      <LayoutProvider layout={layout}>
        <TooltipProvider>
          <CanvasPanel narrow={false} />
        </TooltipProvider>
      </LayoutProvider>
    </EditorSessionContext.Provider>
  );
}

describe("the inspector follows the layout that places it", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false, onchange: null }),
    });
    const model = buildSampleHouse();
    useEditorStore.getState().loadModel(model);
    const wall = Object.values(model.elements).find(isWall)!;
    useEditorStore.getState().select([wall.id]);
    useEditorStore.getState().openInspector();
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().closeInspector();
    vi.unstubAllGlobals();
  });

  it("stops showing and editing a wall opened in Architect once the layout is Simple, even if the inspector was left open", () => {
    const view = render(panel(architectLayout));
    expect(screen.getByText("Thickness (m)")).toBeTruthy();
    const wallId = useEditorStore.getState().selection[0]!;
    const thickness = () => {
      const element = useEditorStore.getState().model.elements[wallId];
      return element && isWall(element) ? element.thicknessMm : null;
    };
    const before = thickness();

    view.rerender(panel(simpleLayout));
    expect(document.querySelector("[data-hearth-inspector]")).toBeNull();
    expect(screen.queryByText("Thickness (m)")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close inspector" })).toBeNull();

    // Store state left behind cannot bring the inspector back into a layout that does not place it.
    useEditorStore.setState({ inspectorOpen: true });
    expect(document.querySelector("[data-hearth-inspector]")).toBeNull();
    expect(screen.queryByText("Thickness (m)")).toBeNull();
    expect(thickness()).toBe(before);
  });
});
