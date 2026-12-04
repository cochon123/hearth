import { beforeEach, describe, expect, it } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import {
  HOUSE_CACHE_LIMIT,
  clearHouseSnapshotsForTests,
  evictHouseSnapshot,
  houseCacheKeysForTests,
  peekHouseModel,
  peekHouseSnapshot,
  peekProjectMeta,
  recallHouseSnapshot,
  rememberHouseSnapshot,
  rememberProjectMeta,
  setHouseCachePin,
} from "./project-cache";
import type { HouseSnapshot } from "./project-cache";
import { createHistory } from "@/core/commands/history";

function snapshotFor(id: string): HouseSnapshot {
  const model = { ...createEmptyHouse(), id, name: id };
  return {
    model,
    history: createHistory(model),
    issues: [],
    quantities: [],
    activeLevelId: model.levels[0]!.id,
    viewport: { panX: 0, panY: 0, scale: 0.05 },
  };
}

describe("project-cache", () => {
  beforeEach(() => {
    clearHouseSnapshotsForTests();
  });

  it("round-trips a snapshot by house id", () => {
    rememberHouseSnapshot(snapshotFor("house-a"));
    expect(peekHouseModel("house-a")?.id).toBe("house-a");
    expect(recallHouseSnapshot("house-a")?.model.id).toBe("house-a");
    expect(recallHouseSnapshot("missing")).toBeUndefined();
  });

  it("evicts the least-recently-used house beyond the limit", () => {
    for (let i = 0; i < HOUSE_CACHE_LIMIT + 1; i += 1) {
      rememberHouseSnapshot(snapshotFor(`house-${i}`));
    }
    expect(houseCacheKeysForTests()).toHaveLength(HOUSE_CACHE_LIMIT);
    expect(peekHouseSnapshot("house-0")).toBeUndefined();
    expect(peekHouseModel(`house-${HOUSE_CACHE_LIMIT}`)?.id).toBe(
      `house-${HOUSE_CACHE_LIMIT}`,
    );
  });

  it("treats a recall as a use, keeping that house", () => {
    for (let i = 0; i < HOUSE_CACHE_LIMIT; i += 1) {
      rememberHouseSnapshot(snapshotFor(`house-${i}`));
    }
    recallHouseSnapshot("house-0");
    rememberHouseSnapshot(snapshotFor("house-new"));
    expect(peekHouseModel("house-0")?.id).toBe("house-0");
    expect(peekHouseSnapshot("house-1")).toBeUndefined();
  });

  it("evicts a single house on demand", () => {
    rememberHouseSnapshot(snapshotFor("house-a"));
    evictHouseSnapshot("house-a");
    expect(peekHouseSnapshot("house-a")).toBeUndefined();
  });

  it("remembers project meta alongside the model", () => {
    rememberHouseSnapshot(snapshotFor("house-a"));
    rememberProjectMeta("house-a", {
      name: "Cabin",
      path: null,
      kind: "opened",
      persistence: "browser",
    });
    expect(peekProjectMeta("house-a")).toMatchObject({
      name: "Cabin",
      persistence: "browser",
    });
    expect(peekProjectMeta("missing")).toBeUndefined();
  });

  it("clears meta together with snapshots", () => {
    rememberHouseSnapshot(snapshotFor("house-a"));
    rememberProjectMeta("house-a", {
      name: "Cabin",
      path: null,
      kind: "opened",
      persistence: "browser",
    });
    clearHouseSnapshotsForTests();
    expect(peekProjectMeta("house-a")).toBeUndefined();
  });
});


it("keeps the storage path of a house with a running design pass beyond the cache limit", () => {
  setHouseCachePin((id) => id === "pinned");
  try {
    rememberProjectMeta("pinned", { name: "Pinned", path: "/houses/pinned.hearth", kind: "opened", persistence: "desktop" });
    for (let i = 0; i < HOUSE_CACHE_LIMIT + 2; i += 1) {
      rememberProjectMeta(`extra-${i}`, { name: "Extra", path: null, kind: "scratch", persistence: "browser" });
    }
    expect(peekProjectMeta("pinned")?.path).toBe("/houses/pinned.hearth");
  } finally { setHouseCachePin(() => false); }
});
