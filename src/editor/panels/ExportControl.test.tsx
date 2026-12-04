import "@/editor/studio-ready.fixtures";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// The plan check is loaded by the studio a moment after its shell paints; this test mocks modules, so the test setup does not load it for it.
import "@/editor/checks";
import { defineIssue } from "@/core/validation";
import { createEmptyHouse } from "@/core/samples/empty";
import { placedHouse } from "@/core/readiness/test-house";
import { studioAnalysis, type DerivedAnalysis } from "@/agent/executor/studio-analysis";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import type { StudioExportSnapshot } from "@/editor/studio-export";
import { buildSampleHouse } from "@/systems/sample";
import { ExportControl } from "./ExportControl";

type Send = (input: { text?: string }[]) => Promise<string>;
type RunExport = (kind: string, snapshot: StudioExportSnapshot) => Promise<Record<string, never>>;

const chrome = vi.hoisted(() => ({
  running: false,
  send: vi.fn<Send>(async () => "tu_1"),
  agent: { connected: true, login: vi.fn() },
}));

const runExport = vi.hoisted(() => vi.fn<RunExport>(async () => ({})));

vi.mock("@/editor/chat/AgentSession", () => ({
  useAgentChrome: () => chrome,
}));

vi.mock("@/editor/studio-export", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/editor/studio-export")>();
  return { ...actual, runStudioExport: (...args: [kind: string, snapshot: StudioExportSnapshot]) => runExport(...args) };
});

function openExportMenu() {
  const trigger = screen.getByRole("button", { name: "Deliver" });
  fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.pointerUp(trigger, { button: 0, pointerType: "mouse" });
  fireEvent.click(trigger);
}

describe("ExportControl", () => {
  beforeEach(() => {
    HTMLElement.prototype.hasPointerCapture = () => false;
    HTMLElement.prototype.setPointerCapture = () => undefined;
    HTMLElement.prototype.releasePointerCapture = () => undefined;
    chrome.running = false;
    chrome.send.mockClear();
    chrome.agent.connected = true;
    runExport.mockClear();
    const house = placedHouse();
    useEditorStore.getState().loadModel(house);
    useEditorStore.setState({ issues: [], dismissedIssueKeys: [], drawing: false });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("exports immediately after a format when the plan is clear", async () => {
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    await waitFor(() => expect(runExport).toHaveBeenCalledWith("svg", expect.any(Object)));
    expect(screen.queryByText("Fix with AI")).toBeNull();
  });

  it("waits for a running plan check instead of exporting with its empty findings", async () => {
    vi.stubGlobal("Worker", class {});
    let finish!: (value: DerivedAnalysis) => void;
    vi.spyOn(studioAnalysis, "derive").mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const house = { ...buildSampleHouse(), id: "export-pending" };
    useEditorStore.getState().loadModel(house);
    expect(useEditorStore.getState()).toMatchObject({ derivedPending: true, issues: [] });
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    expect(await screen.findByText("Checking the plan")).toBeTruthy();
    expect(runExport).not.toHaveBeenCalled();
    await act(async () => finish({
      issues: [defineIssue({ code: "electrical.gfci.missing", systemId: "electrical", severity: "error", message: "Needs protection.", elementIds: ["rec_1"] })],
      quantities: [],
    }));
    expect(await screen.findByText("Fix with AI")).toBeTruthy();
    expect(runExport).not.toHaveBeenCalled();
  });

  it("lists every format in Architect, CAD handoff included", async () => {
    useExperienceStore.setState({ mode: "architect" });
    render(<ExportControl />);
    openExportMenu();
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((row) => row.textContent)).toEqual([
      "Share a Hearth copy",
      "Plan drawing",
      "CAD drawing",
      "Build sheet",
      "Print sheet set",
      "Open in FreeCAD",
      "Use in Revit",
    ]);
  });

  it("keeps Simple to the four plain choices", async () => {
    useExperienceStore.setState({ mode: "beginner" });
    render(<ExportControl />);
    openExportMenu();
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((row) => row.textContent)).toEqual([
      "Share a Hearth copy",
      "Plan drawing",
      "Build sheet",
      "Print sheet set",
    ]);
  });

  it("cancels an initial export check when its house is left", async () => {
    vi.stubGlobal("Worker", class {});
    let finish!: (value: DerivedAnalysis) => void;
    vi.spyOn(studioAnalysis, "derive").mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const initial = { ...buildSampleHouse(), settings: placedHouse().settings, id: "export-leave-a" };
    useEditorStore.getState().loadModel(initial);
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    await act(async () => useEditorStore.getState().loadModel({ ...placedHouse(), id: "export-leave-b" }));
    await act(async () => finish({ issues: [], quantities: [] }));
    expect(runExport).not.toHaveBeenCalled();
    expect(chrome.send).not.toHaveBeenCalled();
  });

  it("rechecks a newer revision before honoring an older approval", async () => {
    useEditorStore.getState().loadModel(createEmptyHouse());
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    expect(await screen.findByText("There is no lot")).toBeTruthy();
    await act(async () => useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Changed after checking" } }));
    fireEvent.click(screen.getByText("Export anyway"));
    expect(runExport).not.toHaveBeenCalled();
    expect(await screen.findByText("Export anyway")).toBeTruthy();
    fireEvent.click(screen.getByText("Export anyway"));
    expect(runExport).toHaveBeenCalledWith("svg", expect.objectContaining({ model: useEditorStore.getState().model }));
  });

  it("rechecks an edit made while the initial check is pending", async () => {
    vi.stubGlobal("Worker", class {});
    const checks: { model: unknown; finish: (value: DerivedAnalysis) => void }[] = [];
    vi.spyOn(studioAnalysis, "derive").mockImplementation((model) => new Promise((finish) => checks.push({ model, finish })));
    const house = buildSampleHouse();
    useEditorStore.getState().loadModel(house);
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    await act(async () => {
      useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "New revision" } });
      for (const check of checks) check.finish({ issues: [], quantities: [] });
    });
    await waitFor(() => expect(checks.some((row) => row.model === useEditorStore.getState().model)).toBe(true));
    expect(runExport).not.toHaveBeenCalled();
    await act(async () => { for (const check of checks) check.finish({ issues: [], quantities: [] }); });
    expect(await screen.findByText("Export anyway")).toBeTruthy();
    fireEvent.click(screen.getByText("Export anyway"));
    expect(runExport).toHaveBeenCalledWith("svg", expect.objectContaining({ model: useEditorStore.getState().model }));
  });

  it("asks to fix with AI before exporting when the plan has errors", async () => {
    const house = useEditorStore.getState().model;
    useEditorStore.setState({
      issues: [
        defineIssue({
          code: "electrical.gfci.missing",
          systemId: "electrical",
          severity: "error",
          message: "Kitchen outlet is not GFCI-protected.",
          elementIds: ["rec_1"],
          levelId: house.levels[0]!.id,
        }),
      ],
    });
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    expect(await screen.findByText("Fix with AI")).toBeTruthy();
    expect(runExport).not.toHaveBeenCalled();
    expect(screen.getByText("Export anyway")).toBeTruthy();
    fireEvent.click(screen.getByText("Fix with AI"));
    await waitFor(() => expect(chrome.send).toHaveBeenCalled());
    expect(String(chrome.send.mock.calls[0]?.[0]?.[0]?.text ?? "")).toMatch(/plan problems/i);
  });

  it("exports anyway when asked, and does not ask again for the same reasons", async () => {
    useEditorStore.getState().loadModel(createEmptyHouse());
    useEditorStore.setState({ issues: [], dismissedIssueKeys: [], drawing: false });
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    expect(await screen.findByText("Not ready to build yet")).toBeTruthy();
    expect(screen.getByText("There is no lot")).toBeTruthy();
    expect(runExport).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Export anyway"));
    expect(runExport).toHaveBeenCalledWith("svg", expect.any(Object));

    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Build sheet" }));
    await waitFor(() => expect(runExport).toHaveBeenCalledWith("csv", expect.any(Object)));
    expect(screen.queryByText("Not ready to build yet")).toBeNull();
  });

  it("asks the design partner for what Hearth was never told", async () => {
    useEditorStore.getState().loadModel(createEmptyHouse());
    useEditorStore.setState({ issues: [], dismissedIssueKeys: [], drawing: false });
    render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    fireEvent.click(await screen.findByText("Fix with AI"));
    await waitFor(() => expect(chrome.send).toHaveBeenCalled());
    const prompt = String(chrome.send.mock.calls[0]?.[0]?.[0]?.text ?? "");
    expect(prompt).toMatch(/ask me/i);
    expect(prompt).toMatch(/no lot/i);
  });

  it.each(["Keep designing", "Close"])(
    "lets the user leave via %s while the fix runs, then exports the cleared plan",
    async (buttonName) => {
      const house = useEditorStore.getState().model;
      useEditorStore.setState({
        issues: [
          defineIssue({
            code: "electrical.gfci.missing",
            systemId: "electrical",
            severity: "error",
            message: "Kitchen outlet is not GFCI-protected.",
            elementIds: ["rec_1"],
            levelId: house.levels[0]!.id,
          }),
        ],
      });
      const view = render(<ExportControl />);
      openExportMenu();
      fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
      fireEvent.click(await screen.findByText("Fix with AI"));
      await waitFor(() => expect(chrome.send).toHaveBeenCalled());

      chrome.running = true;
      view.rerender(<ExportControl />);
      expect(runExport).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: buttonName }));
      await waitFor(() => expect(screen.queryByText("Working on it")).toBeNull());

      useEditorStore.setState({ issues: [] });
      chrome.running = false;
      view.rerender(<ExportControl />);
      await waitFor(() => expect(runExport).toHaveBeenCalledWith("svg", expect.any(Object)));
    },
  );

  it("does not export a different house after leaving a background fix", async () => {
    useEditorStore.setState({
      issues: [defineIssue({ code: "electrical.gfci.missing", systemId: "electrical", severity: "error", message: "Needs protection.", elementIds: ["rec_1"] })],
    });
    const view = render(<ExportControl />);
    openExportMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Plan drawing" }));
    fireEvent.click(await screen.findByText("Fix with AI"));
    await waitFor(() => expect(chrome.send).toHaveBeenCalled());
    chrome.running = true;
    view.rerender(<ExportControl />);
    fireEvent.click(screen.getByRole("button", { name: "Keep designing" }));
    await act(async () => {
      useEditorStore.setState({ model: { ...createEmptyHouse(), id: "another-house" }, issues: [], drawing: false });
    });
    await act(async () => {
      chrome.running = false;
      view.rerender(<ExportControl />);
    });
    // Let the deferred completion callback run.
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(runExport).not.toHaveBeenCalled();
  });
});
