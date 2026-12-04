import "@/editor/studio-ready.fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { studioAnalysis, type DerivedAnalysis } from "@/agent/executor/studio-analysis";
import { createSampleHouse } from "@/core/samples";
import type { HouseElement } from "@/core/model/elements";
import { SYSTEM_MODULES } from "@/systems/registry";
import { createEmptyHouse } from "@/core/samples/empty";
import { analysisIsCurrent, currentHouseAnalysis, flushEditorDeriveForTests, useEditorStore } from "./store";



// What these tests are about is the house being over the size the studio hands its check to a worker for (more than 120 elements), not what is in it: the small two-storey house with posts added to pass the
// size takes a few milliseconds to open, and the full sample house, with its services, took most of a second each time.
function largeHouse() {
  const house = createSampleHouse();
  const levelId = house.levels[0]!.id;
  const elements: Record<string, HouseElement> = { ...house.elements };
  for (let i = 0; Object.keys(elements).length <= 130; i += 1) {
    elements[`pad_${i}`] = { id: `pad_${i}`, kind: "post", systemId: "structure", levelId, position: { x: 500 + 40 * i, y: 500 }, sizeMm: 100, heightMm: 2400, material: "timber" };
  }
  return { ...house, elements };
}

function deferred() {
  let resolve!: (value: DerivedAnalysis) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<DerivedAnalysis>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(async () => {
  await flushEditorDeriveForTests();
  useEditorStore.setState({ agentTurns: {}, drawing: false });
  useEditorStore.getState().loadModel({ ...largeHouse(), id: crypto.randomUUID() });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("editor worker isolation", () => {
  it("coalesces edits, keeps interaction available, and discards obsolete results", async () => {
    vi.stubGlobal("Worker", class {});
    const first = deferred();
    const latest = deferred();
    const derive = vi.spyOn(studioAnalysis, "derive")
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(latest.promise);
    const originalIssues = useEditorStore.getState().issues;
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "First" } });
    await vi.waitFor(() => expect(derive).toHaveBeenCalledTimes(1));
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Intermediate" } });
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Latest" } });
    useEditorStore.getState().setHover("wall");
    useEditorStore.getState().setViewport({ panX: 12, panY: 24, scale: 0.1 });
    expect(useEditorStore.getState()).toMatchObject({ hoverId: "wall", derivedPending: true, model: { name: "Latest" } });
    expect(derive).toHaveBeenCalledTimes(1);
    first.resolve({ issues: [], quantities: [] });
    await vi.waitFor(() => expect(derive).toHaveBeenCalledTimes(2));
    expect(derive.mock.calls[1]![0].name).toBe("Latest");
    expect(useEditorStore.getState().issues).toBe(originalIssues);
    const result = { issues: [], quantities: [] };
    latest.resolve(result);
    await flushEditorDeriveForTests();
    expect(useEditorStore.getState().issues).toBe(result.issues);
    expect(useEditorStore.getState().derivedPending).toBe(false);
  });

  it("opens a large house immediately and never applies another house's findings", async () => {
    vi.stubGlobal("Worker", class {});
    const first = deferred();
    const second = deferred();
    const derive = vi.spyOn(studioAnalysis, "derive")
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const houseA = { ...largeHouse(), id: "worker-house-a" };
    const houseB = { ...largeHouse(), id: "worker-house-b" };
    useEditorStore.getState().loadModel(houseA);
    // (the house the store holds: the one given, or, on the history, the shape its head derives)
    expect(useEditorStore.getState().model.id).toBe(houseA.id);
    expect(useEditorStore.getState().derivedPending).toBe(true);
    expect(derive).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(derive).toHaveBeenCalledTimes(1));
    useEditorStore.getState().loadModel(houseB);
    const pendingIssues = useEditorStore.getState().issues;
    first.resolve({ issues: [], quantities: [] });
    await vi.waitFor(() => expect(derive).toHaveBeenCalledTimes(2));
    expect(useEditorStore.getState().model.id).toBe(houseB.id);
    expect(useEditorStore.getState().issues).toBe(pendingIssues);
    second.resolve({ issues: [], quantities: [] });
    await flushEditorDeriveForTests();
    expect(useEditorStore.getState().derivedPending).toBe(false);
  });

  it("gives deliveries the finished check of the current house, never a running one", async () => {
    vi.stubGlobal("Worker", class {});
    const check = deferred();
    vi.spyOn(studioAnalysis, "derive").mockReturnValue(check.promise);
    useEditorStore.getState().loadModel({ ...largeHouse(), id: "worker-delivery" });
    expect(useEditorStore.getState()).toMatchObject({ derivedPending: true, issues: [], quantities: [] });
    let delivered: Awaited<ReturnType<typeof currentHouseAnalysis>> | undefined;
    void currentHouseAnalysis().then((value) => { delivered = value; });
    await Promise.resolve();
    expect(delivered).toBeUndefined();
    const result = { issues: [], quantities: [{ id: "q" } as never] };
    check.resolve(result);
    await vi.waitFor(() => expect(delivered?.quantities).toBe(result.quantities));
    expect(delivered?.model).toBe(useEditorStore.getState().model);
  });

  it("keeps redo when revisiting an unchanged house with a pending check", async () => {
    vi.stubGlobal("Worker", class {});
    const check = deferred();
    vi.spyOn(studioAnalysis, "derive").mockReturnValue(check.promise);
    const state = useEditorStore.getState();
    state.dispatch({ type: "house.setName", payload: { name: "Redo me" } });
    state.undo();
    const { model, history } = useEditorStore.getState();
    expect(history.future).toHaveLength(1);
    state.loadModel({ ...largeHouse(), id: "worker-redo-other" });
    state.loadModel(model);
    expect(useEditorStore.getState().history).toBe(history);
    check.resolve({ issues: [], quantities: [] });
    await flushEditorDeriveForTests();
    state.redo();
    expect(useEditorStore.getState().model.name).toBe("Redo me");
    await flushEditorDeriveForTests();
  });

  it("runs a delivery's check here when the worker cannot answer", async () => {
    vi.stubGlobal("Worker", class {});
    useEditorStore.setState({ derivedPending: false, derivedError: "Could not finish the plan check." });
    vi.spyOn(studioAnalysis, "derive").mockRejectedValue(new Error("Worker failed"));
    const analysis = await currentHouseAnalysis();
    expect(analysis.model).toBe(useEditorStore.getState().model);
    expect(analysis.quantities.length).toBeGreaterThan(0);
  });

  it("reports a failed background check without publishing an empty successful result", async () => {
    vi.stubGlobal("Worker", class {});
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(studioAnalysis, "derive").mockRejectedValue(new Error("Worker failed"));
    const originalIssues = useEditorStore.getState().issues;
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Still editable" } });
    await flushEditorDeriveForTests();
    expect(useEditorStore.getState()).toMatchObject({ derivedPending: false, derivedError: "Could not finish the plan check." });
    expect(useEditorStore.getState().issues).toBe(originalIssues);
    expect(log).toHaveBeenCalled();
  });

  it("does not mark a failed synchronous initial check as current", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(SYSTEM_MODULES[0]!, "validate").mockImplementation(() => { throw new Error("Check failed"); });
    useEditorStore.getState().loadModel(createEmptyHouse());
    expect(analysisIsCurrent(useEditorStore.getState())).toBe(false);
    expect(useEditorStore.getState().derivedError).toBe("Could not finish the plan check.");
    await expect(currentHouseAnalysis()).rejects.toThrow("Check failed");
  });

  it("keeps previous findings when a small-house recheck fails", async () => {
    useEditorStore.getState().loadModel(createEmptyHouse());
    const previous = useEditorStore.getState().issues;
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(SYSTEM_MODULES[0]!, "validate").mockImplementation(() => { throw new Error("Check failed"); });
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "Failed recheck" } });
    await Promise.resolve();
    expect(analysisIsCurrent(useEditorStore.getState())).toBe(false);
    expect(useEditorStore.getState().derivedError).toBe("Could not finish the plan check.");
    expect(useEditorStore.getState().issues).toBe(previous);
    await expect(currentHouseAnalysis()).rejects.toThrow("Check failed");
  });
});
