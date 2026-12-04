import { showPreview } from "@/editor/turn-preview.fixtures";
import "@/editor/studio-ready.fixtures";
import { beforeEach, describe, expect, it } from "vitest";
import { experienceProjectId, resolveProjectId } from "./experience/recents";
import { switchToThreadProject } from "./experience/project";
import { useExperienceStore } from "./experience/store";
import { clearHouseSnapshotsForTests, HOUSE_CACHE_LIMIT, peekHouseSnapshot } from "./experience/project-cache";
import { useEditorStore } from "./store";
import { createSampleHouse } from "@/core/samples";



// A small two-storey house: what these tests are about (which house is open, its history, its turns, its cache) does not depend on the house's size, and the full sample house, with its services, took
// most of a second to open each time.
function houseWithId(id: string, name: string) {
  return { ...createSampleHouse(), id, name };
}

describe("project identity", () => {
  it("uses one canonical key: house id wins, then path, then name", () => {
    expect(resolveProjectId({ projectPath: "/tmp/a", projectName: "A", houseId: "h1" })).toBe(
      "h1",
    );
    expect(resolveProjectId({ projectPath: "/tmp/a", projectName: "A" })).toBe("/tmp/a");
    expect(resolveProjectId({ projectName: "Willow", houseId: "h1" })).toBe("h1");
    expect(resolveProjectId({ projectName: "Willow" })).toBe("Willow");
    // Same precedence as the experience store, so shell + threads agree.
    expect(
      experienceProjectId({ path: null, houseId: "h1", name: "Willow" }),
    ).toBe(resolveProjectId({ projectName: "Willow", houseId: "h1" }));
    expect(experienceProjectId({ path: "/tmp/a", houseId: "h1", name: "A" })).toBe(
      resolveProjectId({ projectPath: "/tmp/a", projectName: "A", houseId: "h1" }),
    );
  });
});

describe("cross-project turn isolation", () => {
  beforeEach(() => {
    clearHouseSnapshotsForTests();
    useEditorStore.getState().loadModel(houseWithId("house-a", "A"));
    // Drop any turns leaked from a previous test so each case starts clean.
    useEditorStore.getState().commitRevertedTurns(Object.keys(useEditorStore.getState().agentTurns));
    useEditorStore.setState({ agentTurns: {}, drawing: false });
  });

  it("keeps a house with an open pass in memory past the switch cache limit", () => {
    showPreview("tu_old", "Old work");
    for (let i = 0; i < HOUSE_CACHE_LIMIT + 2; i += 1) {
      useEditorStore.getState().loadModel(houseWithId(`house-${i}`, `House ${i}`));
    }
    expect(peekHouseSnapshot("house-a")).toBeDefined();
    expect(useEditorStore.getState().turnBranches.tu_old?.houseId).toBe("house-a");
  });



  it("keeps the canvas detailed when only a foreign turn is open", () => {
    showPreview("tu_old", "Old work");
    expect(useEditorStore.getState().drawing).toBe(true);
    useEditorStore.getState().loadModel(houseWithId("house-b", "B"));
    // The old turn is still open, but it must not downgrade the new house.
    expect(useEditorStore.getState().agentTurns.tu_old?.open).toBe(true);
    expect(useEditorStore.getState().drawing).toBe(false);
  });

});

describe("switchToThreadProject", () => {
  it("reuses the open house when the thread stamp still matches recents", async () => {
    useEditorStore.getState().loadModel(houseWithId("house-a", "A"));
    useExperienceStore.setState({
      recents: [{ name: "A", path: null, kind: "opened", houseId: "house-a" }],
      project: { name: "A", path: null, kind: "opened", houseId: "house-a" },
      persistence: "browser",
    });
    const result = await switchToThreadProject({
      threadProjectId: "house-a",
      threadProjectName: "A",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.project.model.id).toBe("house-a");
  });

  it("fails closed when the stamped house is gone", async () => {
    useExperienceStore.setState({ recents: [], project: null });
    const result = await switchToThreadProject({
      threadProjectId: "house-gone",
      threadProjectName: "Gone",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toMatch(/no longer saved/i);
  });
});

describe("layer visibility across houses", () => {
  beforeEach(() => {
    clearHouseSnapshotsForTests();
  });

  it("opens a new house with every layer shown", () => {
    useEditorStore.getState().loadModel(houseWithId("house-layers-a", "A"));
    for (const id of ["architecture", "furnishings", "structure"]) useEditorStore.getState().toggleSystemVisibility(id);
    expect(useEditorStore.getState().hiddenSystemIds).toHaveLength(3);
    useEditorStore.getState().loadModel(houseWithId("house-layers-b", "B"));
    expect(useEditorStore.getState().hiddenSystemIds).toEqual([]);
  });

  it("shows every layer again on request", () => {
    useEditorStore.getState().loadModel(houseWithId("house-layers-c", "C"));
    useEditorStore.getState().toggleSystemVisibility("architecture");
    useEditorStore.getState().showAllSystems();
    expect(useEditorStore.getState().hiddenSystemIds).toEqual([]);
  });
});
