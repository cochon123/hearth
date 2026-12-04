import { describe, expect, it } from "vitest";
import { createSampleHouse } from "@/core/samples/two-storey";
import { createEmptyHouse } from "@/core/samples/empty";
import { compiledHouseOf, compileHouse, pairStoreys } from "./compiled-house";
import type { HouseModel } from "@/core/model/types";
import { useEditorStore } from "./store";
import { revisionOf as tipOf } from "./live-session";
import { aWindow, edit, open, slide } from "./compile-view.fixtures";

const NOW = "2026-01-01T00:00:00.000Z";
const parts = async () => {
  const [m, c] = await Promise.all([import("@hearth/model/adapter"), import("@hearth/compiler")]);
  return { importHouse: m.importHouse, compile: c.compile };
};

describe("the app's house as the compiler's building", () => {
  it("compiles the sample house, with a storey for every level, in the same order", async () => {
    const house = createSampleHouse(NOW);
    const made = compileHouse(await parts(), house)!;
    expect(made).not.toBeNull();
    expect(made.building.walls.length).toBeGreaterThan(4);
    expect(made.storeyOfLevel.size).toBe(house.levels.length);
    const lowest = [...house.levels].sort((a, b) => a.elevationMm - b.elevationMm)[0]!;
    const floorOfLowest = made.building.storeys.reduce((a, b) => (b.floor < a.floor ? b : a));
    expect(made.storeyOfLevel.get(lowest.id)).toBe(floorOfLowest.id);
    for (const [level, storey] of made.storeyOfLevel) expect(made.levelOfStorey.get(storey)).toBe(level);
  });

  it("finds the old element behind a new product: every wall of the building came from a wall of the house", async () => {
    const house = createSampleHouse(NOW);
    const made = compileHouse(await parts(), house)!;
    let found = 0;
    for (const w of made.building.walls) {
      const old = made.oldIdOf(`walls/${w.wall}`);
      if (!old) continue;
      found++;
      expect(house.elements[old]?.kind, old).toBe("wall");
    }
    expect(found).toBeGreaterThan(0);
    expect(made.oldIdOf("walls/not-a-wall")).toBeNull();
    // and a door or a window answers for its opening
    const openings = made.building.walls.flatMap((w) => w.openings);
    expect(openings.length).toBeGreaterThan(0);
    expect(openings.filter((o) => made.oldIdOf(`openings/${o.id}`)).length).toBeGreaterThan(0);
  });

  it("pairs levels with storeys by height, lowest first, whatever their ids", () => {
    const levels = [
      { id: "roof", name: "Roof", elevationMm: 6000, heightMm: 2800, order: 2 },
      { id: "ground", name: "Ground", elevationMm: 0, heightMm: 3000, order: 0 },
      { id: "first", name: "First", elevationMm: 3000, heightMm: 3000, order: 1 },
    ] as HouseModel["levels"];
    const storeys = [
      { id: "sB", name: "", floor: 30000, top: 60000, slabBottom: 0 },
      { id: "sA", name: "", floor: 0, top: 30000, slabBottom: 0 },
      { id: "sC", name: "", floor: 60000, top: 88000, slabBottom: 0 },
    ] as never;
    const pairs = pairStoreys(levels, storeys);
    expect([...pairs.storeyOfLevel]).toEqual([["ground", "sA"], ["first", "sB"], ["roof", "sC"]]);
  });

  it("answers once per house version, and the same answer when asked again", async () => {
    const house = createSampleHouse(NOW);
    const a = await compiledHouseOf(house);
    const b = await compiledHouseOf(house);
    expect(a).not.toBeNull();
    expect(b).toBe(a);
  });

  it("skips superseded requests and answers each view for its own house", async () => {
    const one = createSampleHouse(NOW), two = { ...createSampleHouse(NOW), name: "second" }, three = { ...createSampleHouse(NOW), name: "third" };
    const superseded = new AbortController();
    const old = compiledHouseOf(one, superseded.signal);
    superseded.abort();
    const [a, b, c] = await Promise.all([old, compiledHouseOf(two), compiledHouseOf(three)]);
    expect(a).toBeNull();
    expect(b?.house).toBe(two);
    expect(c?.house).toBe(three);
  });

  it("makes nothing of a house the importer will not take, and says so with null", async () => {
    const real = await parts();
    const refusing = { importHouse: () => ({ ok: false, report: {} }) as never, compile: real.compile };
    expect(compileHouse(refusing, createSampleHouse(NOW))).toBeNull();
  });

  it("makes an empty building of an empty house: nothing to draw, nothing to fail", async () => {
    const made = await compiledHouseOf(createEmptyHouse(NOW));
    expect(made?.building.walls).toHaveLength(0);
  });

  it("on the history, makes the house the store passes through from its head, and the next one from the last, naming what changed", async () => {
    const live0 = open(createSampleHouse(NOW));
    useEditorStore.setState({ live: live0, model: live0.model });
    const first = await compiledHouseOf(live0.model);
    expect(first?.tip).toBe(tipOf(live0));
    expect(first?.changed).toBeNull();

    const w = aWindow(live0.model);
    const live1 = edit(live0, slide(w.id, w.offsetMm + 150));
    useEditorStore.setState({ live: live1, model: live1.model });
    const second = await compiledHouseOf(live1.model);
    expect(second?.parent).toBe(first);
    expect(second!.changed!.size).toBeGreaterThan(0);
    useEditorStore.setState({ live: null });
  });

  it("makes the version the view is behind on, from the history that version came from, not the store's newest", async () => {
    const live0 = open(createSampleHouse(NOW));
    const w = aWindow(live0.model);
    const live1 = edit(live0, slide(w.id, w.offsetMm + 150));
    useEditorStore.setState({ live: live0, model: live0.model });
    const asked = compiledHouseOf(live0.model);
    // the store moves on before the view's turn
    useEditorStore.setState({ live: live1, model: live1.model });
    const made = await asked;
    expect(made?.tip).toBe(tipOf(live0));
    expect(made?.tip).not.toBe(tipOf(live1));
    useEditorStore.setState({ live: null });
  });
});
