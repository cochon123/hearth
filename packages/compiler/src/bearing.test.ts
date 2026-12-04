/**
 * The walls the model derives as bearing against the walls today's structure analysis (`analyzeFraming`) says bear, on the bench house b02-family. Before the span rule (`packages/model/src/span.ts`) six walls were classed differently; with it the model promotes walls to hold a floor, as today's analysis does, and the choice differs on the walls below.
 * What each is, and which reader is right, is written in `docs/rebuild/step5-quantities.md`; these are the cases, pinned.
 */
import { describe, expect, it } from "vitest";
import { analyzeFraming, floorSpans } from "@hearth/engine/src/core/structure/framing";
import { spans } from "@hearth/model";
import { compile } from "./index";
import { realHouses } from "../scripts/real-houses";

const h = realHouses().find((x) => x.label === "bench:b02-family")!;
const building = compile(h.doc);
const model = new Set(building.bearing);
const today = analyzeFraming(h.old);
const todayNew = new Set([...today.bearingWallIds].flatMap((id) => h.wallIds.get(id) ?? []));
const walls = [...new Set(building.walls.map((w) => w.wall))].sort();
const oldOf = (w: string) => [...h.wallIds].find(([, ns]) => ns.includes(w))?.[0];

describe("b02-family: the model's bearing walls and today's analysis", () => {
  it("differ only where the span rule chooses other walls: today holds the floor up with g_part1 alone, the model with three runs, and a partition under a partition still carries nothing", () => {
    const differ = walls.filter((w) => model.has(w) !== todayNew.has(w));
    const olds = new Set(differ.map(oldOf));
    // today promotes g_part1 (one wall that shortens the north-south span to 3 400); the model's greedy choice, made on whole walls (runs: g_hall_sep and g_part4 are one straight wall of 9 000), takes the 9 000 run and g_part2
    expect([...olds].sort()).toEqual(["g_hall_sep", "g_part1", "g_part2", "g_part4"]);
    for (const w of differ.filter((x) => oldOf(x) === "g_part1")) {
      expect(today.requirementById.get("g_part1")?.reason).toBe("span");
      expect(todayNew.has(w)).toBe(true);
      expect(model.has(w)).toBe(false);
    }
    for (const w of differ.filter((x) => oldOf(x) !== "g_part1")) expect(model.has(w) && !todayNew.has(w)).toBe(true);
  });

  it("g_part5 carries nothing in either: a partition of the upper floor stands on it, and a partition puts its weight into the floor; g_part4 bears in the model for its span, not for what stands on it", () => {
    for (const w of h.wallIds.get("g_part5")!) {
      expect(model.has(w), `${w} in the model`).toBe(false);
      expect(todayNew.has(w), `${w} in today's analysis`).toBe(false);
    }
    expect(h.old.elements["u_part5"]).toMatchObject({ kind: "wall", wallRole: "partition" });
    expect(today.bearingWallIds.has("u_part5")).toBe(false);
    for (const w of h.wallIds.get("u_part5") ?? []) expect(model.has(w)).toBe(false);
    expect(h.old.elements["u_part4"]).toMatchObject({ kind: "wall", wallRole: "partition" });
    for (const w of h.wallIds.get("u_part4") ?? []) expect(model.has(w)).toBe(false);
  });

  it("g_part1 is the floor above's only support between the north and south walls in today's analysis: without it the floor spans past what joists reach; the model's floors are legal where it can mend them", () => {
    const ground = h.old.levels[0]!.id;
    const spansWith = floorSpans(h.old, ground, today);
    const without = { ...today, bearingWallIds: new Set([...today.bearingWallIds].filter((i) => i !== "g_part1")) };
    const spansWithout = floorSpans(h.old, ground, without);
    const bed = (s: typeof spansWith) => s.find((x) => x.roomId === "r_bed1")!;
    const util = (s: typeof spansWith) => s.find((x) => x.roomId === "r_util")!;
    // with it, bedroom 1 and the utility room span 3 400 mm of a limit of 4 500; without, 5 100
    for (const f of [bed, util]) {
      expect(f(spansWith).spanMm).toBe(3400);
      expect(f(spansWith).ok).toBe(true);
      expect(f(spansWithout).spanMm).toBe(5100);
      expect(f(spansWithout).spanMm).toBeGreaterThan(f(spansWithout).limitMm);
    }
    // the model: nothing rests on it (no beam, no wall above), and the span rule finds a legal floor for every room but the open living area, which no wall can help
    for (const w of h.wallIds.get("g_part1")!) expect(h.doc.walls[w]).toBeDefined();
    expect(Object.keys(h.doc.beams)).toEqual([]);
    const bearing = new Set(building.bearing);
    const floors = spans(h.doc, bearing).floors.filter((f) => !f.ok);
    expect(floors.map((f) => f.space)).toEqual(["r_open"]);
  });
});
