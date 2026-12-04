import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HearthDesktopBridge } from "@/desktop/bridge";
import type { CodexProbe } from "@/editor/experience/types";
import { useExperienceStore } from "@/editor/experience/store";
import { setPlatformForTest } from "@/platform";
import { createDesktopPlatform } from "@/platform/desktop";
import { ChoiceGroup } from "@/components/ui/choice-card";
import { OnboardingFlow } from "./OnboardingFlow";

// A slow account check that never answers: the step must not wait on it.
vi.mock("@/editor/experience/account", () => ({ fetchAccountSettings: () => new Promise(() => {}) }));
vi.mock("@/agent/client/endpoint", () => ({ discoverLocalAgentEndpoint: async () => undefined }));
vi.mock("@/editor/ai/DaemonPairing", () => ({ DaemonPairing: () => null }));

const signedIn: CodexProbe = {
  installed: true,
  authenticated: true,
  authMethod: "chatgpt",
  partnerLabel: "ChatGPT",
  source: "daemon",
};

function openConnectStep(mode: "Simple" | "Architect") {
  render(<OnboardingFlow />);
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${mode}`) }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

beforeEach(() => {
  useExperienceStore.setState({ hasSavedWork: false, codex: null, refreshCodex: async () => signedIn });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setPlatformForTest(null);
});

describe("onboarding window", () => {
  it("can be moved in the desktop app, whose own titlebar is hidden", () => {
    const fn = (() => Promise.resolve(undefined)) as (...args: never[]) => Promise<never>;
    setPlatformForTest(createDesktopPlatform({
      platform: "win32",
      getCodexStatus: fn,
      loginCodex: fn,
      createProject: fn,
      openProject: fn,
      saveProject: fn,
      getProject: fn,
      getAgentEndpoint: fn,
      windowAction: fn,
    } as unknown as HearthDesktopBridge));
    render(<OnboardingFlow />);
    const strip = document.querySelector("[data-hearth-drag-strip]");
    expect(strip?.className).toContain("hearth-drag-region");
    expect(strip?.getAttribute("aria-hidden")).toBe("true");
    // Native Electron buttons sit above this strip; Hearth no longer draws its own.
    expect(screen.queryByRole("button", { name: "Close window" })).toBeNull();
  });

  it("has no drag strip in a browser", () => {
    render(<OnboardingFlow />);
    expect(document.querySelector("[data-hearth-drag-strip]")).toBeNull();
  });
});

describe("onboarding choices from the keyboard", () => {
  it("reach the picked way of working with Tab, move with the arrows, and go on with Enter", () => {
    useExperienceStore.setState({ codex: signedIn });
    render(<OnboardingFlow />);
    const simple = screen.getByRole("radio", { name: /^Simple/ });
    const architect = screen.getByRole("radio", { name: /^Architect/ });
    expect(screen.getByRole("radiogroup", { name: "How do you want to work?" })).toBeTruthy();
    expect(simple.getAttribute("aria-checked")).toBe("true");
    expect(simple.tabIndex).toBe(0);
    expect(architect.tabIndex).toBe(-1);

    fireEvent.keyDown(simple, { key: "ArrowRight" });
    expect(architect.getAttribute("aria-checked")).toBe("true");
    expect(document.activeElement).toBe(architect);
    expect(architect.tabIndex).toBe(0);

    fireEvent.keyDown(architect, { key: "Enter" });
    expect(screen.getByRole("heading", { name: "ChatGPT is connected" })).toBeTruthy();
    expect(screen.getByText(/Connected\. Architect mode is ready\./)).toBeTruthy();
  });
});

describe("a choice and Enter on it", () => {
  it("goes on with the card Enter was pressed on, even before the parent has caught up", () => {
    const commit = vi.fn();
    // The picked value stays "scratch": a card can have the focus without a click (pressed, then dragged off).
    render(
      <ChoiceGroup
        aria-label="Start"
        value="scratch"
        onValueChange={() => {}}
        onCommit={commit}
        options={[{ value: "scratch", title: "From scratch", body: "" }, { value: "sample", title: "Sample house", body: "" }]}
      />,
    );
    fireEvent.keyDown(screen.getByRole("radio", { name: /^Sample house/ }), { key: "Enter" });
    expect(commit).toHaveBeenCalledWith("sample");
  });
});

describe("onboarding connection step", () => {
  it("says the AI is connected as soon as the sign-in is known, with the chosen mode", () => {
    useExperienceStore.setState({ codex: signedIn });
    openConnectStep("Architect");
    expect(screen.getByRole("heading", { name: "ChatGPT is connected" })).toBeTruthy();
    expect(screen.getByText(/Connected\. Architect mode is ready\./)).toBeTruthy();
    expect(screen.queryByText("Checking your design partner")).toBeNull();
  });

  it("names the ChatGPT plan once it is known", () => {
    useExperienceStore.setState({ codex: { ...signedIn, plan: "Plus" } });
    openConnectStep("Simple");
    expect(screen.getByRole("heading", { name: "ChatGPT Plus is connected" })).toBeTruthy();
    expect(screen.queryByText(/free plan has limited use/)).toBeNull();
  });

  it("says a free ChatGPT plan has limited use", () => {
    useExperienceStore.setState({ codex: { ...signedIn, plan: "Free" } });
    openConnectStep("Simple");
    expect(screen.getByRole("heading", { name: "ChatGPT Free is connected" })).toBeTruthy();
    expect(screen.getByText(/free plan has limited use/)).toBeTruthy();
  });

  it("stops checking after a moment even when nothing answers", () => {
    vi.useFakeTimers();
    openConnectStep("Simple");
    expect(screen.getByRole("heading", { name: "Checking your design partner" })).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByRole("heading", { name: "Connect your AI" })).toBeTruthy();
  });
});
