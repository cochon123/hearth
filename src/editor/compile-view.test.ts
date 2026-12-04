import { describe, expect, it } from "vitest";
import { buildingDigest, digestsByKey } from "@hearth/compiler";
import { createSampleHouse } from "@/core/samples/two-storey";
import { compileHouse, compileLive } from "./compile-view";
import { aWindow, edit, open, parts, slide } from "./compile-view.fixtures";

const NOW = "2026-01-01T00:00:00.000Z";

describe("the building of a house on the history", () => {
  it("is made whole the first time, and says nothing changed against an earlier one", async () => {
    const p = await parts();
    const live = open(createSampleHouse(NOW));
    const first = compileLive(p, live.model, live, null);
    expect(first.parent).toBeNull();
    expect(first.changed).toBeNull();
    expect(first.tip).toBe(p.revisionOf(live));
    expect(first.building.storeys.length).toBe(live.model.levels.length);
  });

  it("after an edit is the building a whole compile makes, with the keys of what the edit touched", async () => {
    const p = await parts();
    const live0 = open(createSampleHouse(NOW));
    const first = compileLive(p, live0.model, live0, null);
    const w = aWindow(live0.model);
    const live1 = edit(live0, slide(w.id, w.offsetMm + 150));
    const second = compileLive(p, live1.model, live1, first);

    expect(second.parent).toBe(first);
    expect(second.changed!.size).toBeGreaterThan(0);
    // only what the edit touched, not the house
    expect(second.changed!.size).toBeLessThan(digestsByKey(second.building).size / 3);
    expect(buildingDigest(second.building)).toBe(buildingDigest(p.compileFull(live1.history.head).building));
  });

  it("goes through several edits made since the last building, as the one", async () => {
    const p = await parts();
    const live0 = open(createSampleHouse(NOW));
    const first = compileLive(p, live0.model, live0, null);
    const w = aWindow(live0.model);
    const live1 = edit(live0, slide(w.id, w.offsetMm + 100));
    const live2 = edit(live1, slide(w.id, w.offsetMm + 300));
    // the view skipped the version in between: its last building is of the first, the history is two entries on
    const third = compileLive(p, live2.model, live2, first);
    expect(third.changed!.size).toBeGreaterThan(0);
    expect(buildingDigest(third.building)).toBe(buildingDigest(p.compileFull(live2.history.head).building));
  });

  it("finds what differs between documents when the history it was made from is not this one's", async () => {
    const p = await parts();
    const a = open(createSampleHouse(NOW));
    const first = compileLive(p, a.model, a, null);
    // the same house, opened again: a history of its own, with no entry of the first one's
    const b = open(createSampleHouse(NOW));
    const w = aWindow(b.model);
    const b1 = edit(b, slide(w.id, w.offsetMm + 150));
    const next = compileLive(p, b1.model, b1, first);
    expect(buildingDigest(next.building)).toBe(buildingDigest(p.compileFull(b1.history.head).building));
  });

  it("is the same building, nothing changed, when the model's document is the same", async () => {
    const p = await parts();
    const live = open(createSampleHouse(NOW));
    const first = compileLive(p, live.model, live, null);
    const again = compileLive(p, { ...live.model }, live, first);
    expect(again.compiled).toBe(first.compiled);
    expect(again.changed!.size).toBe(0);
  });

  it("is what the importer makes where the studio is not on the history", async () => {
    const p = await parts();
    const house = createSampleHouse(NOW);
    const imported = compileHouse(p, house)!;
    const onHistory = compileLive(p, open(house).model, open(house), null);
    expect(buildingDigest(imported.building)).toBe(buildingDigest(onHistory.building));
    expect(imported.changed).toBeUndefined();
  });
});
