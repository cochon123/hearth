/**
 * The history travels with its house through the library's file operations: share, bring in, duplicate and back up, each followed by opening the house the way a fresh session would (from the
 * house service). Real service code on the memory; the window's replica is the real one.
 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { canUndo, undoLabel } from "@/core/commands/history";
import { isDoor } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { clearHouseSnapshotsForTests } from "./experience/project-cache";
import { duplicateHouse } from "./experience/project";
import { setHouseLink } from "./house-link";
import { memoryHouseLink } from "./house-link-memory";
import { backupText, createStoredHouse, importHousePayload, listHouses, openStoredHouse } from "./houses";
import { loadLiveParts } from "./live-session";
import { sharedCopyText } from "./house-copy";
import { houseSync, useEditorStore } from "./store";

const state = () => useEditorStore.getState();
const doors = (m: HouseModel) => Object.values(m.elements).filter((e) => isDoor(e)).length;
const A = "files-house-a";

/** House A, kept by the service, open in the store with a wall round it and two doors, all sent. */
async function savedHouse(): Promise<void> {
  state().newHouse();
  clearHouseSnapshotsForTests();
  const base = state().model;
  const live = await createStoredHouse({ ...base, id: A, name: "Files house" } as HouseModel, "scratch");
  state().loadModel(live.model, live);
  const level = state().model.levels[0]!.id;
  const corners = [{ x: 0, y: 0 }, { x: 9000, y: 0 }, { x: 9000, y: 4000 }, { x: 0, y: 4000 }];
  corners.forEach((p, i) => state().dispatch({ type: "architecture.addWall", payload: { id: `${A}-w${i}`, levelId: level, a: p, b: corners[(i + 1) % 4]! } }, `Wall ${i + 1}`));
  const wall = Object.keys(state().live!.history.head.walls).sort()[0]!;
  const door = (id: string, off: number) => ({ type: "architecture.addDoor" as const, payload: { id, levelId: level, wallId: wall, offsetMm: off, widthMm: 900 } });
  state().dispatch(door("fd-1", 1000), "Add a door");
  state().dispatch(door("fd-2", 3000), "Add another door");
  await houseSync.flushAll();
}

/** Open a house from the service as a fresh session would. */
async function openFromService(id: string): Promise<void> {
  clearHouseSnapshotsForTests();
  const live = await openStoredHouse(id);
  expect(live, "the house is in the library").not.toBeNull();
  state().newHouse();
  clearHouseSnapshotsForTests();
  state().loadModel(live!.model, live!);
}

describe("the history travels with its house (the library)", () => {
  beforeAll(async () => {
    await loadLiveParts();
  });
  beforeEach(() => {
    houseSync.reset();
    setHouseLink(memoryHouseLink());
    clearHouseSnapshotsForTests();
    useEditorStore.setState({ agentTurns: {}, drawing: false });
  });

  it("is kept: the house in the library is the one that was changed, edit for edit", async () => {
    await savedHouse();
    const kept = await openStoredHouse(A);
    expect(kept!.history.entries.length).toBe(state().live!.history.entries.length);
    expect(doors(kept!.model)).toBe(2);
  });

  it("share: a copy is the old-format house with its history beside it; bringing it in gives a new house the whole history, and its undo", async () => {
    await savedHouse();
    const json = JSON.parse(sharedCopyText(state().model)) as Record<string, unknown>;
    expect(typeof json["hearthHistory"]).toBe("string");
    expect(json["id"]).toBe(A);
    expect(Object.keys(json["elements"] as object).length).toBe(Object.keys(state().model.elements).length);

    const { opened } = await importHousePayload(json);
    expect(opened.model.id).not.toBe(A);
    await openFromService(opened.model.id);
    expect(state().model.id).toBe(opened.model.id);
    expect(doors(state().model)).toBe(2);
    expect(state().live!.history.entries).toHaveLength(6);
    expect(canUndo(state().history)).toBe(true);
    expect(undoLabel(state().history)).toBe("Add another door");
  });

  it("share: a copy edited by hand after it was made brings its house in without the history", async () => {
    await savedHouse();
    const json = JSON.parse(sharedCopyText(state().model)) as Record<string, unknown>;
    json["name"] = "Edited by hand";
    const { opened } = await importHousePayload(json);
    await openFromService(opened.model.id);
    expect(state().model.name).toBe("Edited by hand");
    expect(canUndo(state().history)).toBe(false);
  });

  it("duplicate: the copy has the whole history, named as the copy is; the original keeps its own", async () => {
    await savedHouse();
    const original = await openStoredHouse(A);
    const made = await duplicateHouse(A);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    const copyId = made.project.model.id;
    expect(copyId).not.toBe(A);
    expect((await openStoredHouse(A))!.history.entries.length).toBe(original!.history.entries.length);
    await openFromService(copyId);
    expect(state().model.name).toMatch(/ copy$/);
    expect(doors(state().model)).toBe(2);
    expect(state().live!.history.entries).toHaveLength(original!.history.entries.length + 1);
    state().undo();
    expect(undoLabel(state().history)).toBe("Add another door");
    expect(state().model.name).not.toMatch(/ copy$/);
  });

  it("back up: the backup carries each house with its history, and bringing it in gives the houses their histories back", async () => {
    await savedHouse();
    const { text, count } = await backupText();
    expect(count).toBe((await listHouses()).length);
    const backup = JSON.parse(text) as { entries: { id: string; history?: string }[] };
    const mine = backup.entries.find((e) => e.id === A)!;
    expect(typeof mine.history).toBe("string");
    const { opened } = await importHousePayload({ ...backup, entries: [mine] });
    expect(opened.model.id).not.toBe(A);
    await openFromService(opened.model.id);
    expect(state().live!.history.entries.length).toBeGreaterThan(2);
    expect(undoLabel(state().history)).toBe("Add another door");
  });
});
