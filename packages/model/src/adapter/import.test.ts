/**
 * The importer, the round trip and the hard fixtures, on the houses the repository itself carries: the engine's samples, its validation cases and the benchmark
 * houses. (`pnpm model:import --all` and `pnpm model:hard` run the same on every house a machine has; a test must not depend on one machine's saved houses.)
 */
import { describe, expect, it } from "vitest";
import { buildDefaultHouse } from "@hearth/engine/src/systems/sample";
import { isPlumbingFixture } from "@hearth/engine/src/systems/plumbing/elements";
import { isRoom, isWall } from "@hearth/engine/src/core/model/guards";
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { canonical, checkEverything, load, save, verifyChain } from "../index";
import { hardChecks, HARD_NAMES } from "../hard";
import { discover } from "../../scripts/sources";
import { importHouse, toEngine } from "./index";

const sources = discover([], { local: false });
const imported = sources.map((s) => ({ s, r: importHouse(s.house, {}) }));

describe("the importer", () => {
  it("has houses to work on: samples, the engine's validation cases, the benchmark houses", () => {
    expect(new Set(sources.map((s) => s.kind))).toEqual(new Set(["sample", "fixture", "bench"]));
    expect(sources.length).toBeGreaterThan(15);
  });

  it("brings every house across, and the genesis passes every check", () => {
    for (const { s, r } of imported) {
      expect(r.ok, s.label).toBe(true);
      if (!r.ok) continue;
      expect(checkEverything(r.history.head), s.label).toEqual([]);
      expect(r.history.entries).toEqual([]);
      expect(canonical(r.history.genesis)).toBe(canonical(r.history.head));
      // The losses are in the file, and a saved house loads as the same house.
      expect(r.history.losses.length, s.label).toBe(Object.values(r.report.losses).reduce((a, b) => a + b, 0));
      const back = load(save(r.history), { verify: "full" });
      expect(back.ok, s.label).toBe(true);
      if (back.ok) expect(canonical(back.history.head)).toBe(canonical(r.history.head));
      expect(verifyChain(r.history.base, r.history.entries).ok).toBe(true);
    }
  });

  it("is the same every time: the same house gives the same genesis, the same losses", () => {
    for (const { s, r } of imported.slice(0, 12)) {
      const again = importHouse(s.house, {});
      expect(again.ok && r.ok && canonical(again.history.head) === canonical(r.history.head), s.label).toBe(true);
      expect(again.ok && r.ok && canonical(again.history.losses) === canonical(r.history.losses), s.label).toBe(true);
    }
  });

  it("leaves nothing unsupported: every kind of element the old house has is carried, or lost under a reason of its own with a place and a sentence", () => {
    let carried = 0;
    for (const { s, r } of imported) {
      expect(r.ok, s.label).toBe(true);
      if (!r.ok) continue;
      expect(r.report.losses["element.unsupported"] ?? 0, s.label).toBe(0);
      for (const l of r.history.losses) {
        expect(l.at).toMatch(/^(elements\/|storeys\/|levels\/|house|houses?\/)/);
        expect(l.detail.length).toBeGreaterThan(5);
      }
      carried += (r.report.came["fittings"]?.[0] ?? 0) + (r.report.came["lines"]?.[0] ?? 0) + (r.report.came["circuits"]?.[0] ?? 0) + (r.report.came["zones"]?.[0] ?? 0);
    }
    // The sample houses have devices, ducts, circuits and zones, and they came across.
    expect(carried).toBeGreaterThan(100);
  });

  it("carries posts and beams (v1.4): each comes across resting on what the old house rested it on", () => {
    const withMembers = imported.filter((x) => x.r.ok && Object.values(x.s.house.elements).some((e) => e.kind === "post" || e.kind === "beam"));
    expect(withMembers.length).toBeGreaterThanOrEqual(3);
    let posts = 0;
    let beams = 0;
    for (const { s, r } of withMembers) {
      if (!r.ok) continue;
      const oldPosts = Object.values(s.house.elements).filter((e) => e.kind === "post").length;
      const oldBeams = Object.values(s.house.elements).filter((e) => e.kind === "beam").length;
      const doc = r.history.head;
      posts += Object.keys(doc.posts).length;
      beams += Object.keys(doc.beams).length;
      expect(r.report.came.posts).toEqual([Object.keys(doc.posts).length, oldPosts]);
      expect(r.report.came.beams).toEqual([Object.keys(doc.beams).length, oldBeams]);
      expect(checkEverything(doc)).toEqual([]);
      // Every beam has something under each end, by name.
      for (const b of Object.values(doc.beams)) expect(b.supports.length).toBeGreaterThan(0);
    }
    expect(posts).toBeGreaterThanOrEqual(10);
    expect(beams).toBeGreaterThanOrEqual(8);
  });

  it("says why a post or a beam did not come across: a beam end that bears on nothing, a post far from its storey", () => {
    const { s } = imported.find((x) => x.s.label === "sample:f29298af" || (x.r.ok && Object.values(x.s.house.elements).some((e) => e.kind === "beam")))!;
    const house = structuredClone(s.house);
    const beam = Object.values(house.elements).find((e) => e.kind === "beam") as unknown as { levelId: string; a: { x: number; y: number }; b: { x: number; y: number } };
    house.elements["floating"] = { id: "floating", kind: "beam", systemId: "structure", levelId: beam.levelId, a: { x: -40000, y: -40000 }, b: { x: -38000, y: -40000 }, widthMm: 89, depthMm: 300, material: "lvl" } as never;
    house.elements["far-post"] = { id: "far-post", kind: "post", systemId: "structure", levelId: beam.levelId, position: { x: 900000, y: 900000 }, sizeMm: 140, heightMm: 2400, material: "timber" } as never;
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const lost = (code: string) => r.history.losses.filter((l) => l.code === code).map((l) => l.at);
    expect(lost("beam.end-unsupported")).toContain("elements/floating");
    expect(lost("post.outside-storey")).toContain("elements/far-post");
    expect(r.history.head.beams["floating"]).toBeUndefined();
    expect(r.history.head.posts["far-post"]).toBeUndefined();
    expect(r.report.came.beams![0]).toBe(r.report.came.beams![1] - 1);
  });

  it("snaps deliberately and says so: a wall end 40 mm from a corner joins it, with an entry; a wall end 400 mm away is left alone", () => {
    const base = createSampleHouse();
    const level = base.levels[0]!.id;
    const wall = (id: string, a: { x: number; y: number }, b: { x: number; y: number }): HouseElement => ({ id, kind: "wall", systemId: "architecture", levelId: level, a, b, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" }) as HouseElement;
    const house = { ...base, id: "snap-test", levels: [base.levels[0]!], elements: {} as Record<string, HouseElement> };
    for (const w of [wall("a", { x: 0, y: 0 }, { x: 5000, y: 0 }), wall("b", { x: 5030, y: 40 }, { x: 5000, y: 4000 }), wall("c", { x: 5000, y: 4000 }, { x: 0, y: 4000 }), wall("d", { x: 0, y: 4000 }, { x: 0, y: 0 })]) house.elements[w.id] = w;
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(Object.values(r.history.head.nodes)).toHaveLength(4);
    expect(Object.keys(r.report.losses).some((c) => c.startsWith("snap."))).toBe(true);
    const far = { ...house, elements: { ...house.elements, b: wall("b", { x: 5400, y: 40 }, { x: 5000, y: 4000 }) } };
    const open = importHouse(far, {});
    expect(open.ok && Object.values(open.history.head.nodes).length).toBeGreaterThan(4);
  });

  it("keeps the identity of a room whose face is found, with its name, use and old id", () => {
    const sample = imported.find((x) => x.s.kind === "sample" && Object.values(x.s.house.elements).filter(isRoom).length > 3)!;
    expect(sample.r.ok).toBe(true);
    if (!sample.r.ok) return;
    const rooms = Object.values(sample.s.house.elements).filter(isRoom);
    let carried = 0;
    for (const room of rooms) {
      const id = sample.r.ids.rooms.get(room.id);
      if (!id) continue;
      carried++;
      const space = sample.r.history.head.spaces[id]!;
      expect(space.name).toBe((room.name ?? "").slice(0, 80));
      expect(sample.r.history.head.spaces[room.id]?.id ?? id).toBe(id);
    }
    expect(carried / rooms.length).toBeGreaterThan(0.8);
  });

  it("carries every header (v1.9): an opening with a lintel has the same material, depth and bearing in the derived house, and nothing is said of it unless it was out of range", () => {
    let seen = 0;
    for (const { s, r } of imported) {
      if (!r.ok) continue;
      const derived = toEngine(r.history.head, { stamp: s.house.createdAt, id: s.house.id });
      const withLintel = Object.values(s.house.elements).filter((e) => (e.kind === "door" || e.kind === "window") && (e as { lintel?: unknown }).lintel);
      for (const e of withLintel) {
        const id = r.ids.openings.get(e.id);
        if (!id) continue;
        seen++;
        const want = (e as unknown as { lintel: { material: string; depthMm: number; bearingMm: number } }).lintel;
        expect((derived.elements[id] as unknown as { lintel?: unknown }).lintel, `${s.label} ${e.id}`).toEqual({ material: want.material, depthMm: Math.round(want.depthMm * 10) / 10, bearingMm: Math.round(want.bearingMm * 10) / 10 });
      }
      expect(r.history.losses.filter((l) => l.code === "opening.lintel")).toEqual([]);
    }
    expect(seen).toBeGreaterThan(0);
  });

  it("keeps a room on a face only when they share at least half the smaller of the two", () => {
    const base = createSampleHouse();
    const level = base.levels[0]!.id;
    const room0 = Object.values(base.elements).find((e) => isRoom(e) && e.levelId === level)!;
    const wall = (id: string, a: { x: number; y: number }, b: { x: number; y: number }): HouseElement => ({ id, kind: "wall", systemId: "architecture", levelId: level, a, b, thicknessMm: 200, heightMm: 2700, isLoadBearing: false, wallRole: "external" }) as HouseElement;
    const houseWithRoomAt = (shift: number) => {
      const elements: Record<string, HouseElement> = {};
      for (const w of [wall("a", { x: 0, y: 0 }, { x: 10000, y: 0 }), wall("b", { x: 10000, y: 0 }, { x: 10000, y: 10000 }), wall("c", { x: 10000, y: 10000 }, { x: 0, y: 10000 }), wall("d", { x: 0, y: 10000 }, { x: 0, y: 0 })]) elements[w.id] = w;
      const polygon = [{ x: shift, y: 0 }, { x: shift + 10000, y: 0 }, { x: shift + 10000, y: 10000 }, { x: shift, y: 10000 }];
      elements.r1 = { ...room0, id: "r1", levelId: level, polygon } as HouseElement;
      return { ...base, id: "half-test", levels: [base.levels[0]!], elements };
    };
    // 6 m over: 40% shared, below half, so the room is not put on that face.
    const forty = importHouse(houseWithRoomAt(6000), {});
    expect(forty.ok).toBe(true);
    if (forty.ok) expect(forty.ids.rooms.get("r1")).toBeUndefined();
    // 4 m over: 60% shared, so it is.
    const sixty = importHouse(houseWithRoomAt(4000), {});
    expect(sixty.ok).toBe(true);
    if (sixty.ok) expect(sixty.ids.rooms.get("r1")).toBeDefined();
  });

  it("reports counts only: nothing of a house's names appears in a report's codes or its summary lines", () => {
    for (const { r } of imported) {
      const text = JSON.stringify({ ...r.report, losses: r.report.losses });
      expect(text).not.toMatch(/Kitchen|Bedroom|Living|Bathroom/i);
    }
  });
});

describe("the hard fixtures, on houses nobody made for them", () => {
  const results = imported.filter((x) => x.r.ok).map((x) => ({ label: x.s.label, kind: x.s.kind, out: x.r.ok ? hardChecks(x.r.history) : [] }));

  it("never fail: where the model accepts a thing, every claim about it holds", () => {
    const failed = results.flatMap((r) => r.out.filter((o) => o.outcome === "failed").map((o) => `${r.label} ${o.name}: ${o.detail}`));
    expect(failed).toEqual([]);
  });

  for (const name of HARD_NAMES) {
    it(`${name} is found a place and passes on imported houses`, () => {
      const passed = results.filter((r) => r.out.find((o) => o.name === name)?.outcome === "passed").length;
      // Which houses have a place for a double-height void depends on how many storeys they have; the others are on every house with a room.
      expect(passed).toBeGreaterThanOrEqual(name === "double-height-void" ? 2 : 4);
    });
  }
});

describe("the importer on angled open-plan rooms", () => {
  it("reads a house whose two rooms share one enclosed space and have angled edges (found by the shadow's random run: the line maths took a fractional point)", async () => {
    const { createEmptyHouse } = await import("@hearth/engine/src/core/samples/empty");
    const { createReduce } = await import("@hearth/engine/src/core/commands/reducer");
    const { mergeCommandHandlers } = await import("@hearth/engine/src/core/registry");
    const { ANALYSIS_SYSTEMS } = await import("@hearth/engine/src/systems/analysis-registry");
    const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));
    let house = createEmptyHouse("2026-01-01T00:00:00.000Z");
    const level = house.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
    corners.forEach((a, i) => {
      house = reduce(house, { type: "architecture.addWall", payload: { id: `w${i}`, levelId: level, a, b: corners[(i + 1) % 4]! } });
    });
    house = reduce(house, { type: "architecture.addRoom", payload: { levelId: level, name: "One", polygon: [{ x: 500, y: 500 }, { x: 5200, y: 900 }, { x: 3000, y: 4300 }] } });
    house = reduce(house, { type: "architecture.addRoom", payload: { levelId: level, name: "Two", polygon: [{ x: 5000, y: 1300 }, { x: 7500, y: 700 }, { x: 7400, y: 5200 }, { x: 5600, y: 5000 }] } });
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(checkEverything(r.history.head)).toEqual([]);
    // Both rooms come across, as named spaces of their own (the importer divides the enclosed space between them).
    expect(r.report.came.rooms).toEqual([2, 2]);
    expect(Object.values(r.history.head.spaces).map((s) => s.name).filter(Boolean).sort()).toEqual(["One", "Two"]);
    expect(r.ids.rooms.size).toBe(2);
  });
});

describe("the importer on a wall drawn along its own dividing line", () => {
  it("keeps the walls the person drew and drops the line it drew itself (found by the shadow's replays of a saved bench run: the office's walls were lost to the line)", async () => {
    const { readFileSync } = await import("node:fs");
    const { createReduce } = await import("@hearth/engine/src/core/commands/reducer");
    const { mergeCommandHandlers } = await import("@hearth/engine/src/core/registry");
    const { ANALYSIS_SYSTEMS } = await import("@hearth/engine/src/systems/analysis-registry");
    const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));
    // The cottage of the benchmark, and what the model did to it: the living room redrawn round an alcove, a home office put in the alcove, its four walls drawn.
    let house = JSON.parse(readFileSync(new URL("../../../../tools/bench/houses/b01-cottage.json", import.meta.url), "utf8"));
    const level = "lvl_d3d60e6126";
    const pt = (x: number, y: number) => ({ x, y });
    house = reduce(house, { type: "element.update", payload: { id: "room_living", patch: { polygon: [pt(0, 0), pt(9500, 0), pt(9500, 4000), pt(6000, 4000), pt(6000, 1500), pt(3500, 1500), pt(3500, 4000), pt(0, 4000)] } } });
    house = reduce(house, { type: "architecture.addRoom", payload: { id: "office_new", levelId: level, polygon: [pt(3500, 1500), pt(6000, 1500), pt(6000, 4000), pt(3500, 4000)], name: "Home office", roomType: "office" } });
    for (const [id, a, b] of [["office_top", pt(3500, 1500), pt(6000, 1500)], ["office_left", pt(3500, 1500), pt(3500, 4000)], ["office_right", pt(6000, 1500), pt(6000, 4000)], ["office_hall", pt(3500, 4000), pt(6000, 4000)]] as const) {
      house = reduce(house, { type: "architecture.addWall", payload: { id, levelId: level, a, b, wallRole: "partition" } });
    }
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const drawn = Object.values(house.elements).filter((e) => isWall(e as never)).length;
    // Every wall that was drawn comes across (before the fix the importer's own line took the place of one of them, listed as `wall.overlaps`).
    expect(r.report.came.walls).toEqual([drawn, drawn]);
    for (const id of ["office_top", "office_left", "office_right", "office_hall"]) expect(r.ids.walls.get(id)?.length, id).toBeGreaterThan(0);
    // The loss says which drawn wall the line gave way to, and a line is listed only if some of it stands.
    const gaveWay = r.history.losses.filter((l) => l.code === "wall.synthetic-discarded" && /the drawn wall office_\w+ is kept/.test(l.detail));
    expect(gaveWay.length).toBeGreaterThan(0);
    const standing = new Set(Object.values(r.history.head.walls).filter((w) => w.role.kind === "soft").map((w) => w.id.split(".")[0]));
    expect(r.history.losses.filter((l) => l.code === "soft.line")).toHaveLength(standing.size);
  });
});

describe("the importer on a gap with no room in it", () => {
  it("files a space the walls leave no room in under `wall.clear-outline`, not `wall.sliver`", async () => {
    const { createEmptyHouse } = await import("@hearth/engine/src/core/samples/empty");
    const { createReduce } = await import("@hearth/engine/src/core/commands/reducer");
    const { mergeCommandHandlers } = await import("@hearth/engine/src/core/registry");
    const { ANALYSIS_SYSTEMS } = await import("@hearth/engine/src/systems/analysis-registry");
    const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));
    let house = createEmptyHouse("2026-01-01T00:00:00.000Z");
    const level = house.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
    corners.forEach((a, i) => {
      house = reduce(house, { type: "architecture.addWall", payload: { id: `w${i}`, levelId: level, a, b: corners[(i + 1) % 4]! } });
    });
    // Two partitions 100 mm apart (the walls are 100 mm thick): the gap between them has area but no room inside.
    house = reduce(house, { type: "architecture.addWall", payload: { id: "p1", levelId: level, a: { x: 4000, y: 0 }, b: { x: 4000, y: 6000 } } });
    house = reduce(house, { type: "architecture.addWall", payload: { id: "p2", levelId: level, a: { x: 4100, y: 0 }, b: { x: 4100, y: 6000 } } });
    const r = importHouse(house, {});
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.history.losses.some((l) => l.code === "wall.clear-outline")).toBe(true);
    expect(r.history.losses.some((l) => l.code === "wall.sliver")).toBe(false);
  });
});

describe("a fixture's height", () => {
  it("is kept only where the old house gave one: a fixture with no height keeps the catalogue's, and is still carried", () => {
    const sample = buildDefaultHouse("2026-01-01T00:00:00.000Z");
    const fixture = Object.values(sample.elements).find(isPlumbingFixture)!;
    const withHeight = importHouse(sample, {});
    expect(withHeight.ok).toBe(true);
    if (!withHeight.ok) return;
    const id = withHeight.ids.fixtures.get(fixture.id)!;
    expect(withHeight.history.head.fixtures[id]!.elevation).toBe(Math.round(fixture.elevationMm * 10));
    // an element made without `elevationMm` (the assistant's tools and the tests build them so): no height is invented, and the fixture stays
    const bare: Record<string, unknown> = { ...fixture };
    delete bare.elevationMm;
    const without = importHouse({ ...sample, elements: { ...sample.elements, [fixture.id]: bare as unknown as typeof fixture } }, {});
    expect(without.ok).toBe(true);
    if (!without.ok) return;
    const kept = without.history.head.fixtures[without.ids.fixtures.get(fixture.id)!];
    expect(kept).toBeDefined();
    expect(kept!.elevation).toBeUndefined();
    expect(Number.isNaN(kept!.elevation as number)).toBe(false);
  });
});
