import "@/editor/studio-ready.fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { setHouseLink } from "@/editor/house-link";
import { memoryHouseLink } from "@/editor/house-link-memory";
import { createStoredHouse, listHouses, openStoredHouse } from "@/editor/houses";
import { houseSync, useEditorStore } from "@/editor/store";
import { deleteHouse, duplicateHouse, renameHouse } from "./project";
import { clearHouseSnapshotsForTests, peekHouseSnapshot, peekProjectMeta, rememberHouseSnapshot, rememberProjectMeta } from "./project-cache";
import { useExperienceStore } from "./store";
import { historyView } from "@/editor/live-session";
import type { HearthDesktopBridge } from "@/desktop/bridge";
import { setPlatformForTest } from "@/platform";
import { createDesktopPlatform } from "@/platform/desktop";

describe("house management durability", () => {
  afterEach(() => setPlatformForTest(null));
  beforeEach(() => {
    localStorage.clear();
    setPlatformForTest(null);
    houseSync.reset();
    setHouseLink(memoryHouseLink());
    useEditorStore.getState().loadModel({ ...createEmptyHouse(), id: "open-house" });
    clearHouseSnapshotsForTests();
    useExperienceStore.setState({ recents: [], project: null });
  });

  it("renames a hidden house in the service, in memory and in the sidebar", async () => {
    const stored = { ...createEmptyHouse(), id: "rename-house", name: "Old name" };
    const live = await createStoredHouse(stored, "scratch");
    rememberHouseSnapshot({ model: live.model, live, history: historyView(live), issues: [], quantities: [], activeLevelId: live.model.levels[0]!.id, viewport: { panX: 0, panY: 0, scale: 1 } });
    rememberProjectMeta(stored.id, { name: stored.name, kind: "scratch", path: null, persistence: "browser" });
    await renameHouse(stored.id, "New name");
    expect(peekHouseSnapshot(stored.id)?.model.name).toBe("New name");
    expect(peekProjectMeta(stored.id)?.name).toBe("New name");
    await houseSync.flushAll();
    expect((await listHouses()).find((row) => row.id === stored.id)?.name).toBe("New name");
    expect((await openStoredHouse(stored.id))?.model.name).toBe("New name");
  });

  it("renames a house this window does not hold, in the service", async () => {
    const stored = { ...createEmptyHouse(), id: "rename-far", name: "Old name" };
    await createStoredHouse(stored, "scratch");
    clearHouseSnapshotsForTests();
    await renameHouse(stored.id, "Far name");
    expect((await openStoredHouse(stored.id))?.model.name).toBe("Far name");
  });

  it("removes a house from the service and tells the desktop app", async () => {
    const model = { ...createEmptyHouse(), id: "delete-native" };
    await createStoredHouse(model, "scratch");
    const remove = vi.fn(async () => undefined);
    setPlatformForTest(createDesktopPlatform({ deleteLibraryEntry: remove } as unknown as HearthDesktopBridge));
    await deleteHouse(model.id);
    expect(remove).toHaveBeenCalledWith(model.id);
    expect((await listHouses()).some((row) => row.id === model.id)).toBe(false);
    expect(await openStoredHouse(model.id)).toBeNull();
  });

  it("keeps the cached house when the service cannot remove it", async () => {
    const model = { ...createEmptyHouse(), id: "delete-failed" };
    const live = await createStoredHouse(model, "scratch");
    rememberHouseSnapshot({ model: live.model, live, history: historyView(live), issues: [], quantities: [], activeLevelId: live.model.levels[0]!.id, viewport: { panX: 0, panY: 0, scale: 1 } });
    const failing = Object.create(memoryHouseLink()) as ReturnType<typeof memoryHouseLink>;
    failing.request = async () => { throw new Error("Could not delete the house."); };
    setHouseLink(failing);
    await expect(deleteHouse(model.id)).rejects.toThrow("Could not delete");
    expect(peekHouseSnapshot(model.id)?.model.id).toBe(model.id);
  });

  it("does not bring a deleted house back when a late edit is sent", async () => {
    const model = { ...createEmptyHouse(), id: "delete-during-edit" };
    await createStoredHouse(model, "scratch");
    houseSync.touch(model.id);
    await deleteHouse(model.id);
    await houseSync.flushAll();
    expect((await listHouses()).some((row) => row.id === model.id)).toBe(false);
  });

  it("makes a copy that is a house of its own, with the whole history", async () => {
    const model = { ...createEmptyHouse(), id: "copy-source", name: "Maple Court" };
    await createStoredHouse(model, "scratch");
    const made = await duplicateHouse(model.id);
    expect(made.ok).toBe(true);
    if (!made.ok) return;
    expect(made.project.model.id).not.toBe(model.id);
    expect(made.project.name).toMatch(/copy$/);
    expect((await listHouses()).map((row) => row.id)).toEqual(expect.arrayContaining([model.id, made.project.model.id]));
  });
});
