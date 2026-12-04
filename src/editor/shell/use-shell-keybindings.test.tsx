import { cleanup, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { architectLayout } from "@/shell/layouts/architect";
import { IDLE_TOOLS } from "@/shell/tool-state";
import { useShellKeybindings } from "./use-shell-keybindings";
import { handViewBack, viewFollowsAgent } from "@/editor/view-hold";

const noop = () => {};

beforeEach(() => {
  useEditorStore.setState({ activeSystemId: "architecture" });
  architectLayout.tools.getState().setTool("select");
  useExperienceStore.setState({ mode: "architect" });
});

afterEach(() => {
  cleanup();
});

describe("useShellKeybindings", () => {
  it("picks the wall tool with W in 3D", () => {
    useEditorStore.setState({ viewMode: "three" });
    renderHook(() => useShellKeybindings({ onOpenPalette: noop, onClosePalette: noop }));
    fireEvent.keyDown(window, { key: "w" });
    expect(architectLayout.tools.getState().activeToolId).toBe("wall");
  });

  it("keeps drawing letters inert in Simple, where no drawing tools are shown", () => {
    useExperienceStore.setState({ mode: "beginner" });
    useEditorStore.setState({ viewMode: "plan" });
    renderHook(() => useShellKeybindings({ onOpenPalette: noop, onClosePalette: noop }));
    fireEvent.keyDown(window, { key: "w" });
    expect(IDLE_TOOLS.getState().activeToolId).toBe("select");
    expect(architectLayout.tools.getState().activeToolId).toBe("select");
  });

  it("leaves W to walking while exploring", () => {
    useEditorStore.setState({ viewMode: "explore" });
    renderHook(() => useShellKeybindings({ onOpenPalette: noop, onClosePalette: noop }));
    for (const key of ["w", "a", "s", "d", "e", "q"]) fireEvent.keyDown(window, { key });
    expect(architectLayout.tools.getState().activeToolId).toBe("select");
  });
});

describe("view shortcuts from anywhere", () => {
  afterEach(() => handViewBack());

  it("count as the person taking the view, even typed outside it", () => {
    renderHook(() => useShellKeybindings({ onOpenPalette: noop, onClosePalette: noop }));
    expect(viewFollowsAgent()).toBe(true);
    fireEvent.keyDown(document.body, { key: "0", ctrlKey: true });
    expect(viewFollowsAgent()).toBe(false);
  });
});
