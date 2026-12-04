import "@/editor/studio-ready.fixtures";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { HearthDesktopBridge, HearthWindowState } from "@/desktop/bridge";
import { ThemeProvider } from "@/editor/experience/ThemeProvider";
import { useExperienceStore } from "@/editor/experience/store";
import { setPlatformForTest } from "@/platform";
import { createDesktopPlatform } from "@/platform/desktop";
import { AppShell } from "./AppShell";
import { resetPanelStoreForTests } from "./panel-store";

vi.mock("@/editor/canvas/CenterPane", () => ({
  CenterPane: () => <div data-testid="center-pane">Plan</div>,
}));

vi.mock("@/editor/chat/timeline/MessagesTimeline", () => ({
  MessagesTimeline: () => <div data-timeline />,
}));

vi.mock("@/editor/chat/timeline/DraftHero", () => ({
  DraftHero: () => <div data-draft-hero />,
}));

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
  setPlatformForTest(null);
  document.documentElement.classList.remove("wco");
  document.documentElement.removeAttribute("data-hearth-desktop");
  document.documentElement.removeAttribute("data-hearth-maximized");
});

describe("custom titlebar verification", () => {
  it("browser shell stays flush with no desktop titlebar", () => {
    render(
      <TooltipProvider>
        <AppShell />
      </TooltipProvider>,
    );
    const topbar = document.querySelector("[data-hearth-topbar]");
    expect(topbar?.className).not.toContain("hearth-drag-region");
    expect(topbar?.hasAttribute("data-hearth-desktop-titlebar")).toBe(false);
    expect(document.documentElement.hasAttribute("data-hearth-desktop")).toBe(false);
  });

  it("desktop shell marks the topbar as the drag strip", () => {
    const fn = (() => Promise.resolve(undefined)) as (...args: never[]) => Promise<never>;
    setPlatformForTest(createDesktopPlatform({
      platform: "linux",
      getCodexStatus: fn,
      loginCodex: fn,
      createProject: fn,
      openProject: fn,
      saveProject: fn,
      getProject: fn,
      getAgentEndpoint: fn,
      onWindowState: (listener: (state: HearthWindowState) => void) => {
        listener({ maximized: true });
        return () => {};
      },
    } as unknown as HearthDesktopBridge));
    render(
      <ThemeProvider>
        <TooltipProvider>
          <AppShell />
        </TooltipProvider>
      </ThemeProvider>,
    );
    const topbar = document.querySelector("[data-hearth-topbar]");
    expect(topbar?.getAttribute("data-hearth-desktop-titlebar")).toBe("true");
    expect(topbar?.className).toContain("hearth-drag-region");
    expect(document.documentElement.getAttribute("data-hearth-desktop")).toBe("linux");
    expect(document.documentElement.getAttribute("data-hearth-maximized")).toBe("true");
  });
});
