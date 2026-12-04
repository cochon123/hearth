import "@/editor/studio-ready.fixtures";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { AppShell } from "./AppShell";
import { resetPanelStoreForTests, resolveProjectId, usePanelStore } from "./panel-store";

vi.mock("@/editor/canvas/CenterPane", () => ({
  CenterPane: () => <div data-testid="center-pane">Plan</div>,
}));

vi.mock("@/editor/chat/timeline/MessagesTimeline", () => ({
  MessagesTimeline: () => <div data-timeline />,
}));

vi.mock("@/editor/chat/timeline/DraftHero", async () => {
  const { Button } = await import("@/components/ui/button");
  return {
    DraftHero: ({ onPickPrompt }: { onPickPrompt?: (prompt: string) => void }) => (
      <div data-draft-hero>
        <Button type="button" onClick={() => onPickPrompt?.("A two-bedroom cabin with a south porch")}>
          Sample
        </Button>
      </div>
    ),
    StarterPromptChips: () => null,
    useStarterQuestion: () => ({ title: "What should this house become?", prompts: [] }),
  };
});

function stubMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
      onchange: null,
    }),
  });
  if (typeof window.ResizeObserver === "undefined") {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
}

function currentProjectId(): string {
  const model = useEditorStore.getState().model;
  const project = useExperienceStore.getState().project;
  return resolveProjectId({
    projectPath: project?.path,
    projectName: project?.name,
    houseId: model.id,
  });
}

function renderShell() {
  return render(
    <TooltipProvider>
      <AppShell />
    </TooltipProvider>,
  );
}

beforeEach(() => {
  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverMock);
  stubMatchMedia();
  resetPanelStoreForTests();
  useExperienceStore.getState().setMode("beginner");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AppShell layout", () => {
  it("renders the draft hero without Ask Hearth", async () => {
    renderShell();
    const shell = document.querySelector("[data-hearth-shell]");
    expect(shell?.getAttribute("data-hearth-shell-state")).toBe("draft");
    expect(document.querySelector("[data-hearth-draft-hero]")).toBeTruthy();
    // (the composer is its own chunk, loaded just after the shell paints)
    await waitFor(() => expect(document.querySelector("[data-hearth-composer]")).toBeTruthy());
    expect(document.querySelector("[data-hearth-canvas-panel]")).toBeNull();
    expect(screen.queryByText("Ask Hearth")).toBeNull();
    expect(document.querySelector("[data-hearth-ask]")).toBeNull();
    expect(document.querySelector("[data-hearth-welcome]")).toBeNull();
  });

  it("opens the plan immediately for a sample house", async () => {
    const houseId = useEditorStore.getState().model.id;
    useExperienceStore.getState().setProject(
      { name: "Sample house", path: null, kind: "sample", houseId },
      "browser",
    );
    renderShell();
    await waitFor(() => {
      expect(document.querySelector("[data-hearth-shell]")?.getAttribute("data-hearth-shell-state")).toBe(
        "docked",
      );
    });
    expect(document.querySelector("[data-hearth-draft-hero]")).toBeNull();
    expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy();
  });

  it("renders the docked conversation with the plan open", async () => {
    const projectId = currentProjectId();
    usePanelStore.getState().setCanvasOpen(true, projectId);
    usePanelStore.getState().openCanvasOnFirstTurn(projectId);
    renderShell();
    expect(document.querySelector("[data-hearth-shell]")?.getAttribute("data-hearth-shell-state")).toBe(
      "docked",
    );
    expect(document.querySelector("[data-hearth-draft-hero]")).toBeNull();
    expect(document.querySelector("[data-hearth-messages-timeline]")).toBeTruthy();
    expect(document.querySelector("[data-hearth-canvas-panel]")).toBeTruthy();
    await waitFor(() => expect(document.querySelector("[data-hearth-composer]")?.getAttribute("data-variant")).toBe("docked"));
    expect(screen.queryByText("Ask Hearth")).toBeNull();
    // Simple keeps plan, 3D and the walkthrough; only split stays out of the way.
    expect(screen.getByRole("radio", { name: "Plan view" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "3D view" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Explore view" })).toBeTruthy();
    expect(screen.queryByRole("radio", { name: "Split view" })).toBeNull();
    expect(screen.getByLabelText("Expand canvas")).toBeTruthy();
    expect(screen.queryByLabelText("Layers")).toBeNull();
    // Simple keeps plan check as one plain line: the gaps are never hidden.
    const strip = document.querySelector("[data-hearth-issues]");
    expect(strip?.getAttribute("data-hearth-issues-compact")).toBe("true");
    expect(strip?.textContent).toMatch(/Not ready to build yet · \d+ things? to fix|No problems found in the design( · \d+ things? to confirm)?/);
    expect(screen.queryByRole("button", { name: "Need a fix" })).toBeNull();
    expect(screen.queryByText("HEARTH")).toBeNull();
    expect(screen.queryByText("Connected")).toBeNull();
    expect(screen.queryByText("Ctrl+N")).toBeNull();
  });

  it("shows the current house next to the Hearth wordmark", () => {
    useExperienceStore.getState().setProject(
      { name: "My house", path: null, kind: "opened", houseId: "house_mine" },
      "browser",
    );
    renderShell();
    expect(document.querySelector("[data-hearth-wordmark]")?.textContent).toBe("Hearth");
    expect(document.querySelector("[data-hearth-house-name]")?.textContent).toBe("My house");
    expect(document.querySelector("[data-hearth-house-switcher]")).toBeNull();
  });

  it("keeps architect chrome on the plan", () => {
    useExperienceStore.getState().setMode("architect");
    const projectId = currentProjectId();
    usePanelStore.getState().setCanvasOpen(true, projectId);
    usePanelStore.getState().openCanvasOnFirstTurn(projectId);
    renderShell();
    expect(document.querySelector("[data-hearth-view-switcher]")?.getAttribute("data-hearth-view-switcher")).toBe(
      "architect",
    );
    expect(screen.getByRole("radio", { name: "Plan view" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Split view" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "3D view" })).toBeTruthy();
    expect(screen.getByLabelText("Expand canvas")).toBeTruthy();
    expect(screen.getByLabelText("Architecture")).toBeTruthy();
    expect(screen.queryByLabelText("Layers")).toBeNull();
    expect(document.querySelector("[data-hearth-issues]")).toBeTruthy();
    expect(document.querySelector("[data-hearth-issues]")?.hasAttribute("data-hearth-issues-compact")).toBe(false);
  });
});
