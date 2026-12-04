import "@/editor/studio-ready.fixtures";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { shortcutsByGroup } from "@/editor/shell/keybindings";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { resetPanelStoreForTests, resolveProjectId, usePanelStore } from "@/editor/shell/panel-store";
import { EVERY_ACTION } from "./actions";
import type { Layout } from "./layout";
import { LayoutProvider } from "./LayoutProvider";
import { allLayouts, layoutFor, revealChatWhenChosen } from "./layouts";
import { architectLayout } from "./layouts/architect";
import { simpleLayout } from "./layouts/simple";

vi.mock("@/editor/canvas/CenterPane", () => ({
  CenterPane: () => <div data-testid="center-pane" />,
}));

vi.mock("@/editor/chat/timeline/MessagesTimeline", () => ({
  MessagesTimeline: () => <div data-timeline />,
}));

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
  resetPanelStoreForTests();
  useExperienceStore.getState().setMode("beginner");
  const model = useEditorStore.getState().model;
  const project = useExperienceStore.getState().project;
  const projectId = resolveProjectId({ projectPath: project?.path, projectName: project?.name, houseId: model.id });
  usePanelStore.getState().setCanvasOpen(true, projectId);
  usePanelStore.getState().openCanvasOnFirstTurn(projectId);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const placeMark = ({ size, alt = "" }: { size: number; alt?: string }) => <span data-place-mark={size}>{alt}</span>;
/** A place with one house: its own brand, no library, no main action. */
const onePlace: Layout = {
  ...simpleLayout,
  actions: new Set([...simpleLayout.actions].filter((id) => id !== "view.library")),
  slots: { brand: { Mark: placeMark, name: "Prairie Homes" }, primary: null },
};

/** A layout's frame, as the root renders it. The stored mode is left at Simple: what shows must follow the layout handed down, not the setting. */
function renderLayout(layout: Layout) {
  const { Frame } = layout;
  return render(
    <LayoutProvider layout={layout}>
      <TooltipProvider>
        <Frame />
      </TooltipProvider>
    </LayoutProvider>,
  );
}

describe("each layout renders its own arrangement in the shared frame", () => {
  it("Simple: plan, 3D and the walkthrough, the findings summary, no layer switches", async () => {
    renderLayout(simpleLayout);
    await waitFor(() => expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy());
    expect(screen.getByRole("radio", { name: "Plan view" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "3D view" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Explore view" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "Split view" })).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Systems" })).toBeNull();
    expect(document.querySelector("[data-hearth-issues]")?.getAttribute("data-hearth-issues-compact")).toBe("true");
    expect(screen.queryByText("Plan check")).toBeNull();
  });

  it("Architect: split view, the layer switches and the full plan check", async () => {
    renderLayout(architectLayout);
    await waitFor(() => expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy());
    expect(screen.getByRole("radio", { name: "Split view" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Systems" })).toBeTruthy();
    expect(screen.getByLabelText("Architecture")).toBeTruthy();
    expect(document.querySelector("[data-hearth-issues]")?.hasAttribute("data-hearth-issues-compact")).toBe(false);
    expect(screen.getByText("Plan check")).toBeTruthy();
  });

  it("fills the bar with the layout's own brand and main action, and leaves out a library it has none of", async () => {
    const view = renderLayout(simpleLayout);
    await waitFor(() => expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy());
    expect(document.querySelector("[data-hearth-wordmark]")?.textContent).toBe("Hearth");
    expect(screen.getAllByRole("button", { name: /conversations/i }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /deliver/i })).toBeTruthy();

    // the same mounted frame is handed another layout: a brand that is a plain name, after Hearth's, which is a word of the person's language
    usePanelStore.getState().setSidebarOpen(true, usePanelStore.getState().activeProjectId);
    view.rerender(
      <LayoutProvider layout={onePlace}>
        <TooltipProvider>
          <onePlace.Frame />
        </TooltipProvider>
      </LayoutProvider>,
    );
    await waitFor(() => expect(document.querySelector("[data-hearth-wordmark]")?.textContent).toBe("Prairie Homes"));
    expect(document.querySelector("[data-place-mark]")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /conversations/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /deliver/i })).toBeNull();
    expect(document.querySelector("[data-hearth-sidebar]")).toBeNull();
    expect(screen.queryByRole("separator", { name: /conversations/i })).toBeNull();
  });

  it("takes no key for a library the layout has none of, and lists none", async () => {
    const ctrlB = () => new KeyboardEvent("keydown", { key: "b", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true });
    const simple = renderLayout(simpleLayout);
    await waitFor(() => expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy());
    const taken = ctrlB();
    window.dispatchEvent(taken);
    expect(taken.defaultPrevented).toBe(true);
    simple.unmount();

    renderLayout(onePlace);
    await waitFor(() => expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy());
    const projectId = usePanelStore.getState().activeProjectId;
    usePanelStore.getState().setSidebarOpen(false, projectId);
    const key = ctrlB();
    window.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
    expect(usePanelStore.getState().byProjectId[projectId]?.sidebarOpen ?? false).toBe(false);
    const sidePanel = (actions: Layout["actions"]) => shortcutsByGroup(actions).flatMap((group) => group.items).filter((item) => item.keys.join("+") === "mod+B");
    expect(sidePanel(simpleLayout.actions)).toHaveLength(1);
    expect(sidePanel(onePlace.actions)).toHaveLength(0);
  });

  it("goes back from the build sheet to the system it was opened from, even when the bar is drawn again", async () => {
    useEditorStore.getState().setSystem("plumbing");
    const view = renderLayout(architectLayout);
    await waitFor(() => expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy());
    fireEvent.click(document.querySelector("[data-hearth-price]")!);
    expect(useEditorStore.getState().activeSystemId).toBe("build-sheet");
    view.unmount();
    renderLayout(architectLayout);
    await waitFor(() => expect(document.querySelector("[data-hearth-price='on']")).toBeTruthy());
    fireEvent.click(document.querySelector("[data-hearth-price]")!);
    expect(useEditorStore.getState().activeSystemId).toBe("plumbing");
  });

  it("leaves split view in a layout without it, whoever asked", async () => {
    useEditorStore.getState().setViewMode("split");
    renderLayout(simpleLayout);
    await waitFor(() => expect(useEditorStore.getState().viewMode).toBe("three"));
    useEditorStore.getState().setViewMode("split");
    expect(useEditorStore.getState().viewMode).toBe("three");
  });
});

describe("the layouts", () => {
  it("are the two of this release, one per experience", () => {
    expect(allLayouts().map((layout) => layout.id)).toEqual(["simple", "architect"]);
    expect(layoutFor("beginner")).toBe(simpleLayout);
    expect(layoutFor("architect")).toBe(architectLayout);
  });

  it("offer only actions there are", () => {
    for (const layout of allLayouts()) for (const action of layout.actions) expect(EVERY_ACTION.has(action)).toBe(true);
  });

  it("leave file formats, CAD, the layers and drawing tools, hand edits, split, the AI's model and the house's technical settings out of Simple", () => {
    const leftOut = [...EVERY_ACTION].filter((action) => !simpleLayout.actions.has(action)).sort();
    expect(leftOut).toEqual(
      [
        "ai.choose-model",
        "ai.switch-at-capacity",
        "command.export-dxf",
        "command.export-json",
        "command.export-svg",
        "command.import-json",
        "command.send-freecad",
        "command.send-revit",
        "command.switch-layer",
        "command.system-intents",
        "edit.box-select",
        "edit.delete",
        "edit.duplicate",
        "edit.hide",
        "edit.move",
        "export.dxf",
        "export.freecad",
        "export.revit",
        "menu.delete",
        "menu.duplicate",
        "menu.hide",
        "menu.inspect",
        "settings.building",
        "settings.care",
        "settings.model",
        "settings.practice",
        "settings.top-care",
        "tool.keys",
        "view.split",
      ].sort(),
    );
    // Picking a part and asking about it stays; so do undo and redo.
    for (const action of ["menu.ask", "command.undo", "command.redo"] as const) expect(simpleLayout.actions.has(action)).toBe(true);
  });

  it("give Simple no drawing tools, and print the words of every control", () => {
    expect(simpleLayout.tools).toBeNull();
    expect(simpleLayout.profile.controlLabels).toBe("always");
    expect(architectLayout.tools).not.toBeNull();
    expect(architectLayout.profile.controlLabels).toBe("fold");
  });

  it("say save and open a copy in one way each", () => {
    for (const layout of allLayouts()) {
      expect(layout.actions.has("command.save-copy")).not.toBe(layout.actions.has("command.export-json"));
      expect(layout.actions.has("command.open-copy")).not.toBe(layout.actions.has("command.import-json"));
    }
  });

  it("open the conversation when Architect is chosen, and leave it when Simple is", () => {
    const stop = revealChatWhenChosen();
    try {
      useExperienceStore.getState().setChatRevealed(false);
      useExperienceStore.getState().setMode("architect");
      expect(useExperienceStore.getState().chatRevealed).toBe(true);
      useExperienceStore.getState().setChatRevealed(false);
      useExperienceStore.getState().setMode("beginner");
      expect(useExperienceStore.getState().chatRevealed).toBe(false);
    } finally {
      stop();
    }
  });
});
