import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { buildSampleHouse } from "@/systems/sample";
import { AppShell } from "./AppShell";
import { resetPanelStoreForTests } from "./panel-store";

// The whole studio is real here (shell, chat column, house panel, the plan and the
// window-level shortcuts). Only what needs a graphics card is replaced.
vi.mock("@/three/lazy", () => ({ LazyHouseCanvas: () => <div>3D</div> }));
vi.mock("@/explore/lazy", () => ({ LazyExploreView: () => <div /> }));
vi.mock("@/editor/chat/timeline/MessagesTimeline", () => ({ MessagesTimeline: () => <div data-timeline /> }));

function stubMatchMedia(narrow: boolean) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      // Only the phone-width query matches on a phone; touch, motion and the rest stay off.
      matches: narrow && /max-width/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
      onchange: null,
    }),
  });
}

function openSampleHouse() {
  const model = buildSampleHouse();
  useEditorStore.getState().loadModel(model);
  useExperienceStore.getState().setMode("beginner");
  useExperienceStore.getState().setProject({ name: "Sample house", path: null, kind: "sample", houseId: model.id }, "browser");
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
  resetPanelStoreForTests();
});

afterEach(async () => {
  cleanup();
  // The whole studio starts lazy imports (the compiler, the checks) a moment after it mounts: let them finish before the file ends, or vitest reports a load after the environment was torn down.
  await vi.dynamicImportSettled();
  vi.unstubAllGlobals();
});

describe("the plan from the keyboard, inside the whole studio", () => {
  beforeEach(() => {
    stubMatchMedia(false);
    openSampleHouse();
  });

  async function focusPlan() {
    renderShell();
    const plan = await waitFor(() => {
      const svg = document.querySelector('svg[aria-roledescription="house plan"]');
      if (!svg) throw new Error("plan not on screen yet");
      return svg as SVGSVGElement;
    });
    act(() => plan.focus());
    expect(document.activeElement).toBe(plan);
    return plan;
  }

  it("shows the whole house again with 0 after zooming, even though the plan is an SVG", async () => {
    const plan = await focusPlan();
    const before = useEditorStore.getState().fitGeneration;
    fireEvent.keyDown(plan, { key: "+" });
    fireEvent.keyDown(plan, { key: "0" });
    expect(useEditorStore.getState().fitGeneration).toBe(before + 1);
  });

  it("changes the view with the number keys while the plan has focus", async () => {
    const plan = await focusPlan();
    fireEvent.keyDown(plan, { key: "2" });
    expect(useEditorStore.getState().viewMode).toBe("three");
  });

  it("does not take a number typed in the message box for a view change", async () => {
    renderShell();
    const box = await screen.findByRole("textbox");
    act(() => (box as HTMLElement).focus());
    const before = useEditorStore.getState().viewMode;
    fireEvent.keyDown(box, { key: "2" });
    expect(useEditorStore.getState().viewMode).toBe(before);
  });
});

describe("the conversations drawer on a phone", () => {
  it("gives focus back to the button that opened it when Escape closes it", async () => {
    stubMatchMedia(true);
    openSampleHouse();
    renderShell();
    // A sample house opens straight onto the house; go back to the chat first.
    fireEvent.click(await screen.findByRole("button", { name: "Back to chat" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const opener = await screen.findByRole("button", { name: "Conversations" });
    act(() => opener.focus());
    fireEvent.click(opener);
    await screen.findByRole("dialog");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});
