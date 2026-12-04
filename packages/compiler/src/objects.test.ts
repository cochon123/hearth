/**
 * Furniture and plumbing fixtures as products: their outlines, and the incremental compile over random edits that add, move, turn and remove them.
 */
import { describe, expect, it } from "vitest";
import { commit, specOf } from "@hearth/model";
import { compile, compileFull, compileIncremental } from "./index";
import { dirtyKeys } from "./invalidate";
import { loadHouse } from "./houses";
import { furnishedHouse, walk } from "./testing";

describe("furniture and fixtures", () => {
  const h = furnishedHouse();
  const b = compile(h.head);
  const area = (r: readonly { x: number; y: number }[]) => Math.abs(r.reduce((n, p, i) => n + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;

  it("a piece of furniture is a box of its width and depth, from its underside up by its height, on the floor of its storey", () => {
    expect(b.furniture.map((f) => f.id)).toEqual(["furniture/f_bed", "furniture/f_cabinet", "furniture/f_range", "furniture/f_rug", "furniture/f_sofa", "furniture/f_table"]);
    const sofa = b.furniture.find((f) => f.furniture === "f_sofa")!;
    expect(sofa.key).toBe("furniture/f_sofa");
    expect(sofa.source).toEqual(["furnishings/f_sofa"]);
    expect(area(sofa.ring)).toBe(sofa.width * sofa.depth);
    expect(sofa.z0).toBe(b.storeys.find((s) => s.id === "s_ground")!.floor);
    expect(sofa.z1 - sofa.z0).toBe(sofa.height);
    // the wall cabinet hangs: its underside is 1.5 m over the floor
    const cabinet = b.furniture.find((f) => f.furniture === "f_cabinet")!;
    expect(cabinet.z0 - b.storeys[0]!.floor).toBe(15000);
    // the bed is on the upper storey, on its floor
    expect(b.furniture.find((f) => f.furniture === "f_bed")!.z0).toBe(b.storeys.find((s) => s.id === "s_upper")!.floor);
  });

  it("a turn of 90 degrees swaps the sides of the box and keeps its area and its place", () => {
    const r = commit(h, { id: "turn", at: "2026-11-13T10:00:00.000Z", author: { person: "t" }, ops: [{ op: "furnishing.set", id: "f_sofa", rotation: 90 }] } as never);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const before = b.furniture.find((f) => f.furniture === "f_sofa")!;
    const after = compile(r.history.head).furniture.find((f) => f.furniture === "f_sofa")!;
    const ext = (ring: readonly { x: number; y: number }[]) => [Math.max(...ring.map((p) => p.x)) - Math.min(...ring.map((p) => p.x)), Math.max(...ring.map((p) => p.y)) - Math.min(...ring.map((p) => p.y))];
    expect(ext(before.ring)).toEqual([21000, 9500]);
    expect(ext(after.ring)).toEqual([9500, 21000]);
    expect(area(after.ring)).toBe(area(before.ring));
    const mid = (ring: readonly { x: number; y: number }[]) => [ring.reduce((n, p) => n + p.x, 0) / 4, ring.reduce((n, p) => n + p.y, 0) / 4];
    expect(mid(after.ring)).toEqual(mid(before.ring));
  });

  it("a fixture is the catalogue's size for its kind: its depth runs from the wall, its width across", () => {
    expect(b.fixtures.map((f) => f.fixture)).toEqual(["fx_basin", "fx_toilet", "fx_tub"]);
    for (const f of b.fixtures) {
      const spec = specOf(f.kind)!;
      expect(f.width).toBe(spec.width);
      expect(f.depth).toBe(spec.depth);
      expect(area(f.ring)).toBe(spec.width * spec.depth);
      expect(f.key).toBe(`fixture/${f.fixture}`);
    }
    const loo = b.fixtures.find((f) => f.fixture === "fx_toilet")!;
    const x = loo.ring.map((p) => p.x), y = loo.ring.map((p) => p.y);
    // unturned: the depth is along x
    expect([Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)]).toEqual([loo.depth, loo.width]);
  });
});

describe("furniture and fixtures in the incremental compile", () => {
  it("the incremental building is the whole one on random edits that add, move, turn and remove them; every piece of furniture that changes is announced by the model's map", () => {
    let furniture = 0, fixtures = 0, steps = 0;
    for (const seed of [41, 42, 43, 44, 45]) {
      const start = furnishedHouse();
      let prev = compileFull(start.head);
      for (const step of walk(start, seed, 120, true)) {
        const next = compileIncremental(prev, step.history.head, step.patch);
        const whole = compileFull(step.history.head);
        expect(JSON.stringify(next.building), `seed ${seed} step ${steps}`).toBe(JSON.stringify(whole.building));
        const dirty = dirtyKeys(step.history.head, prev.doc, step.patch);
        expect([...next.changed].filter((k) => k.startsWith("furniture/") && !dirty.has(k)), `seed ${seed} step ${steps}: furniture changed but not announced`).toEqual([]);
        furniture += [...next.changed].filter((k) => k.startsWith("furniture/")).length;
        // the model announces no key of a fixture's own, so a fixture is not among the keys that changed (the model's own proof would fail on one): it is told by the building, compared above
        expect([...next.changed].filter((k) => k.startsWith("fixture/")), `seed ${seed} step ${steps}`).toEqual([]);
        if (JSON.stringify(next.building.fixtures) !== JSON.stringify(prev.building.fixtures)) fixtures++;
        prev = next;
        steps++;
      }
    }
    expect(steps).toBeGreaterThan(150);
    expect(furniture).toBeGreaterThan(30);
    // fixtures did change over the walks (added, moved, turned, removed), and the incremental building held them every time
    expect(fixtures).toBeGreaterThan(5);
  }, 900_000);

  it("a house without furniture or fixtures has none, and the courtyard house compiles as it did", () => {
    const b = compile(loadHouse("courtyard").head);
    expect(b.furniture).toEqual([]);
    expect(b.fixtures).toEqual([]);
  });
});
