import "@/editor/studio-ready.fixtures";
import { beforeEach, describe, expect, it } from "vitest";
import { canUndo } from "@/core/commands/history";
import { createSampleHouse } from "@/core/samples";
import { useExperienceStore } from "./experience/store";
import { clearHouseSnapshotsForTests, evictHouseSnapshot } from "./experience/project-cache";
import { applyPreparedProject, switchOpenProject } from "./experience/project";
import { houseSync, useEditorStore } from "./store";
import { setHouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { openStoredHouse } from "./houses";

// A small two-storey house: what these tests are about (which house is open, its history, its turns, its cache) does not depend on the house's size, and the full sample house, with its services, took
// most of a second to open each time.
function houseWithId(id: string, name: string) {
  return { ...createSampleHouse(), id, name };
}

function preparedFor(model: ReturnType<typeof houseWithId>) {
  return {
    name: model.name,
    path: null as string | null,
    kind: "opened" as const,
    model,
    persistence: "browser" as const,
  };
}

describe("house switch cache", () => {
  beforeEach(() => {
    houseSync.reset();
    setHouseLink(memoryHouseLink());
    clearHouseSnapshotsForTests();
    useEditorStore.getState().loadModel(houseWithId("house-a", "A"));
    clearHouseSnapshotsForTests();
    useEditorStore.setState({ agentTurns: {}, drawing: false });
    useExperienceStore.setState({ recents: [], project: null });
  });

  it("restores undo history when switching back to a house", () => {
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "A edited" } });
    // Edited reference, as stashed when leaving the house for B.
    const modelA = useEditorStore.getState().model;
    expect(canUndo(useEditorStore.getState().history)).toBe(true);

    useEditorStore.getState().loadModel(houseWithId("house-b", "B"));
    expect(useEditorStore.getState().model.id).toBe("house-b");

    // Same reference, as the switch fast path returns the cached object.
    useEditorStore.getState().loadModel(modelA);
    expect(useEditorStore.getState().model.name).toBe("A edited");
    expect(canUndo(useEditorStore.getState().history)).toBe(true);
  });

  it("keeps undo history for a freshly parsed copy of the same house", () => {
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "A edited" } });
    const parsedCopy = JSON.parse(
      JSON.stringify(useEditorStore.getState().model),
    ) as ReturnType<typeof houseWithId>;

    useEditorStore.getState().loadModel(houseWithId("house-b", "B"));
    useEditorStore.getState().loadModel(parsedCopy);
    expect(useEditorStore.getState().model.name).toBe("A edited");
    expect(canUndo(useEditorStore.getState().history)).toBe(true);
  });

  it("restores the cached camera without another fit on revisit", () => {
    useEditorStore.getState().setViewport({ panX: 111, panY: 222, scale: 0.09 });
    const fitBefore = useEditorStore.getState().fitGeneration;
    const modelA = useEditorStore.getState().model;

    useEditorStore.getState().loadModel(houseWithId("house-b", "B"));
    expect(useEditorStore.getState().fitGeneration).toBeGreaterThan(fitBefore);

    const fitAtRevisit = useEditorStore.getState().fitGeneration;
    useEditorStore.getState().loadModel(modelA);
    expect(useEditorStore.getState().viewport).toMatchObject({
      panX: 111,
      panY: 222,
      scale: 0.09,
    });
    expect(useEditorStore.getState().viewportDirty).toBe(true);
    expect(useEditorStore.getState().fitGeneration).toBe(fitAtRevisit);
  });

  it("reuses cached validation instantly on a same-reference revisit", () => {
    // (the store starts on an empty house that has not been checked; open a house first, as the studio does)
    useEditorStore.getState().loadModel(houseWithId("house-a", "A"));
    const issuesBefore = useEditorStore.getState().issues;
    const modelA = useEditorStore.getState().model;

    useEditorStore.getState().loadModel(houseWithId("house-b", "B"));
    useEditorStore.getState().loadModel(modelA);
    expect(useEditorStore.getState().issues).toBe(issuesBefore);
  });

  it("returns the cached house from switchOpenProject without storage", async () => {
    const modelA = houseWithId("house-a", "A");
    const modelB = houseWithId("house-b", "B");
    applyPreparedProject(preparedFor(modelA));
    // (the house the store holds: the one given, or, on the history, the shape its head derives)
    const heldA = useEditorStore.getState().model;
    applyPreparedProject(preparedFor(modelB));
    useExperienceStore.setState({
      recents: [
        { name: "A", path: null, kind: "opened", houseId: "house-a" },
        { name: "B", path: null, kind: "opened", houseId: "house-b" },
      ],
      project: { name: "B", path: null, kind: "opened", houseId: "house-b" },
      persistence: "browser",
    });

    const result = await switchOpenProject({
      name: "A",
      path: null,
      kind: "opened",
      houseId: "house-a",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Same object back: no storage read, no re-parse, exact project meta.
    expect(result.project.model).toBe(heldA);
    expect(result.project.persistence).toBe("browser");
  });

  it("sends the newest revision to the house service when edits follow a switch", async () => {
    applyPreparedProject(preparedFor(houseWithId("house-b", "B")));
    useEditorStore.getState().dispatch({
      type: "house.setName",
      payload: { name: "B edited after switch" },
    });
    await houseSync.flushAll();
    expect((await openStoredHouse("house-b"))?.model.name).toBe("B edited after switch");
  });

  it("keeps every house covered across a rapid double switch", async () => {
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "A edited" } });
    applyPreparedProject(preparedFor(houseWithId("house-b", "B")));
    applyPreparedProject(preparedFor(houseWithId("house-c", "C")));
    useEditorStore.getState().dispatch({ type: "house.setName", payload: { name: "C edited" } });
    await houseSync.flushAll();
    expect((await openStoredHouse("house-a"))?.model.name).toBe("A edited");
    expect((await openStoredHouse("house-c"))?.model.name).toBe("C edited");
  });

  it("does not serve an evicted house from the switch fast path", async () => {
    applyPreparedProject(preparedFor(houseWithId("house-a", "A")));
    applyPreparedProject(preparedFor(houseWithId("house-b", "B")));
    evictHouseSnapshot("house-a");

    const result = await switchOpenProject({
      name: "A",
      path: null,
      kind: "opened",
      houseId: "house-a",
    });
    expect(result.ok).toBe(false);
  });
});
