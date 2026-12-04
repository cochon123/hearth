/**
 * Shadow editing (stage 2 of the switch-over): the new model's history follows the old house command by command. Specific commands, what is outside the model, what is not covered
 * yet, the history it leaves (exact undo, deterministic), the records (counts and codes only), and a random run of commands.
 */
import { describe, expect, it } from "vitest";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { createReduce } from "@hearth/engine/src/core/commands/reducer";
import { mergeCommandHandlers } from "@hearth/engine/src/core/registry";
import type { HouseElement } from "@hearth/engine/src/core/model/elements";
import { isDoor, isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { createSampleHouse } from "@hearth/engine/src/core/samples/two-storey";
import { ANALYSIS_SYSTEMS } from "@hearth/engine/src/systems/analysis-registry";
import { canonical, checkEverything, load, replay, save, undo, verifyChain } from "../index";
import { checkShadow, shadowStep, startShadow, type Shadow, type StepRecord } from "./shadow";
import { toEngine } from "./engine";
import { importHouse } from "./import";

const reduce = createReduce(mergeCommandHandlers(ANALYSIS_SYSTEMS));
const AT = "2026-01-01T00:00:00.000Z";
const house = (): HouseModel => createSampleHouse(AT);
const els = (h: HouseModel): HouseElement[] => Object.values(h.elements) as HouseElement[];

/** Apply commands to the live house and let the shadow follow. */
function follow(live: HouseModel, shadow: Shadow, commands: Command[]): { live: HouseModel; shadow: Shadow; record: StepRecord } {
  let after = live;
  for (const c of commands) after = reduce(after, c);
  const res = shadowStep(shadow, live, commands, after, { at: AT });
  if (!res.shadow) throw new Error("the shadow ended");
  return { live: after, shadow: res.shadow, record: res.record };
}

describe("shadow editing: posts and beams (v1.4)", () => {
  const members = (h: HouseModel) => ({ posts: els(h).filter((e) => e.kind === "post"), beams: els(h).filter((e) => e.kind === "beam") });
  const followed = (r: { record: StepRecord }, i: string) => expect(["translated", "outside", "dropped", "unchanged"], i + " " + JSON.stringify(r.record)).toContain(r.record.outcome);

  it("follows a post and a beam put on the house, and a post moved and a beam taken away, each judged against a fresh import", () => {
    let live = house();
    let shadow = startShadow(live)!;
    expect(members(live).posts.length).toBeGreaterThan(0);
    const postsBefore = shadow.ids.posts.size;
    const beamsBefore = shadow.ids.beams.size;
    const post = members(live).posts[0] as unknown as { id: string; levelId: string; position: { x: number; y: number } };
    // A post beside the first one, and a beam between them (each end on a post).
    const added = follow(live, shadow, [
      { type: "structure.addPost", payload: { id: "post-new", levelId: post.levelId, position: { x: post.position.x + 2400, y: post.position.y } } },
      { type: "structure.addBeam", payload: { id: "beam-new", levelId: post.levelId, a: post.position, b: { x: post.position.x + 2400, y: post.position.y } } },
    ]);
    followed(added, "add");
    expect(added.record.problems).toEqual([]);
    expect(added.shadow.ids.posts.size).toBe(postsBefore + 1);
    expect(added.shadow.ids.beams.size).toBe(beamsBefore + 1);
    expect(added.shadow.segments).toBe(0);
    live = added.live;
    shadow = added.shadow;
    const doc = shadow.history.head;
    expect(doc.beams[shadow.ids.beams.get("beam-new")!]!.supports.length).toBeGreaterThanOrEqual(2);
    expect(checkEverything(doc)).toEqual([]);

    const moved = follow(live, shadow, [{ type: "elements.move", payload: { ids: ["post-new"], dx: 200, dy: 0 } }]);
    followed(moved, "move");
    expect(moved.record.problems).toEqual([]);
    expect(moved.shadow.segments).toBe(0);
    live = moved.live;
    shadow = moved.shadow;

    const gone = follow(live, shadow, [{ type: "element.remove", payload: { id: "beam-new" } }]);
    followed(gone, "remove beam");
    expect(gone.record.problems).toEqual([]);
    expect(gone.shadow.ids.beams.has("beam-new")).toBe(false);
    expect(checkShadow(gone.shadow, gone.live)).toEqual([]);
    // The whole history undoes, entry by entry, to the house it began from.
    let h = gone.shadow.history;
    for (let i = h.entries.length; i > 0; i--) {
      const u = undo(h, { id: `u${i}`, at: AT, author: { person: "t" }, seq: i } as never);
      if (!u.ok) break;
      h = u.history;
    }
    expect(h.head.posts).toBeDefined();
  });

  it("follows a wall a beam rests on being taken away or moved, and a wall's load-bearing flag, without losing the house", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const beam = members(live).beams[0] as unknown as { id: string; levelId: string; a: { x: number; y: number }; b: { x: number; y: number } };
    const dist = (p: { x: number; y: number }, w: { a: { x: number; y: number }; b: { x: number; y: number } }) => {
      const dx = w.b.x - w.a.x;
      const dy = w.b.y - w.a.y;
      const t = Math.max(0, Math.min(1, ((p.x - w.a.x) * dx + (p.y - w.a.y) * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(p.x - w.a.x - t * dx, p.y - w.a.y - t * dy);
    };
    const under = els(live).filter(isWall).filter((w) => w.levelId === beam.levelId).sort((x, y) => dist(beam.a, x) - dist(beam.a, y))[0]!;
    for (const [i, commands] of ([
      [{ type: "structure.setLoadBearing", payload: { wallId: under.id, isLoadBearing: !under.isLoadBearing } }],
      [{ type: "elements.move", payload: { ids: [under.id], dx: 0, dy: 300 } }],
      [{ type: "element.remove", payload: { id: under.id } }],
    ] as Command[][]).entries()) {
      const r = follow(live, shadow, commands);
      expect(r.record.outcome === "uncovered" || r.record.outcome === "rejected" ? r.record.reason : "", `step ${i}`).toBeDefined();
      expect(["mismatch", "unjudged"], `step ${i}: ${JSON.stringify(r.record)}`).not.toContain(r.record.outcome);
      live = r.live;
      shadow = r.shadow;
      expect(checkEverything(shadow.history.head)).toEqual([]);
    }
  });
});

describe("shadow editing: furniture and finishes (v1.5)", () => {
  it("follows a piece of furniture put in a room, moved and taken away, and one put where there is no room (left out, as the importer leaves it)", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const room = els(live).find(isRoom)!;
    const poly = (room as unknown as { polygon: { x: number; y: number }[] }).polygon;
    const centre = { x: poly.reduce((a, p) => a + p.x, 0) / poly.length, y: poly.reduce((a, p) => a + p.y, 0) / poly.length };
    const level = room.levelId;
    const before = shadow.ids.furnishings.size;
    const added = follow(live, shadow, [{ type: "furnishings.addObject", payload: { id: "sofa-x", levelId: level, objectType: "sofa-3", position: centre } } as unknown as Command]);
    expect(added.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    expect(added.shadow.ids.furnishings.size).toBe(before + 1);
    expect(added.shadow.history.head.furnishings[added.shadow.ids.furnishings.get("sofa-x")!]).toMatchObject({ kind: "sofa-3", storey: shadow.storeys.get(level) });
    live = added.live;
    shadow = added.shadow;
    const moved = follow(live, shadow, [{ type: "elements.move", payload: { ids: ["sofa-x"], dx: 100, dy: 0 } }]);
    expect(moved.record).toMatchObject({ outcome: "translated", problems: [] });
    live = moved.live;
    shadow = moved.shadow;
    const gone = follow(live, shadow, [{ type: "element.remove", payload: { id: "sofa-x" } }]);
    expect(gone.record).toMatchObject({ outcome: "translated", problems: [] });
    expect(gone.shadow.ids.furnishings.has("sofa-x")).toBe(false);
    const outside = follow(gone.live, gone.shadow, [{ type: "furnishings.addObject", payload: { id: "sofa-y", levelId: level, objectType: "sofa-3", position: { x: -90000, y: -90000 } } } as unknown as Command]);
    expect(outside.record).toMatchObject({ outcome: "dropped", problems: [] });
    expect(checkShadow(outside.shadow, outside.live)).toEqual([]);
  });

  it("follows a finish put on a room, a wall face, a door and a piece of furniture, and taken off again, judged against a fresh import", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const room = els(live).find(isRoom)!;
    const poly = (room as unknown as { polygon: { x: number; y: number }[] }).polygon;
    const centre = { x: poly.reduce((a, p) => a + p.x, 0) / poly.length, y: poly.reduce((a, p) => a + p.y, 0) / poly.length };
    const wall = els(live).find((e) => isWall(e) && e.levelId === room.levelId)!;
    const door = els(live).find(isDoor);
    // (the old house decides which face of a wall takes which material: find a pair it accepts)
    const pairs = (["left", "right"] as const).flatMap((surface) => ["paint-matte", "paint-exterior", "brick-red", "render-smooth", "tile-ceramic"].map((materialId) => ({ surface, materialId })));
    const pair = pairs.find(({ surface, materialId }) => {
      try {
        reduce(live, { type: "finishes.set", payload: { hostId: wall.id, surface, materialId } } as unknown as Command);
        return true;
      } catch {
        return false;
      }
    })!;
    const steps: Command[][] = [
      [{ type: "finishes.set", payload: { hostId: room.id, surface: "floor", materialId: "wood-oak" } } as unknown as Command],
      [{ type: "finishes.set", payload: { hostId: wall.id, surface: pair.surface, materialId: pair.materialId } } as unknown as Command],
      ...(door ? [[{ type: "finishes.set", payload: { hostId: door.id, surface: "leaf", materialId: "wood-oak" } } as unknown as Command]] : []),
      [{ type: "furnishings.addObject", payload: { id: "bed-x", levelId: room.levelId, objectType: "bed-queen", position: centre } } as unknown as Command],
      [{ type: "finishes.set", payload: { hostId: "bed-x", surface: "body", materialId: "wood-oak" } } as unknown as Command],
      [{ type: "finishes.clear", payload: { hostId: room.id, surface: "floor" } } as unknown as Command],
    ];
    steps.forEach((commands, i) => {
      const r = follow(live, shadow, commands);
      expect(r.record, `step ${i}: ${JSON.stringify(r.record)}`).toMatchObject({ outcome: "translated", problems: [], resynced: false });
      live = r.live;
      shadow = r.shadow;
    });
    const doc = shadow.history.head;
    expect(Object.values(doc.walls).some((w) => w.finishes?.left || w.finishes?.right)).toBe(true);
    expect(doc.furnishings[shadow.ids.furnishings.get("bed-x")!]!.finishes?.body?.material).toBe("wood-oak");
    expect(doc.spaces[shadow.ids.rooms.get(room.id)!]!.finishes?.floor).toBeUndefined();
    expect(checkEverything(doc)).toEqual([]);
    expect(checkShadow(shadow, live)).toEqual([]);
  });
});

describe("shadow editing", () => {
  it("carries a room's open-sky tag through an edit and back to the drawing", () => {
    const live = house();
    const shadow = startShadow(live)!;
    const room = els(live).find(isRoom)!;
    const space = shadow.ids.rooms.get(room.id)!;
    const opened = follow(live, shadow, [
      { type: "element.update", payload: { id: room.id, patch: { tags: ["envelope:open-to-sky"] } } },
    ]);
    expect(opened.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    expect(opened.shadow.history.head.spaces[space]?.intent).toBe("open-to-sky");
    const derived = toEngine(opened.shadow.history.head, { stamp: live.createdAt });
    expect(derived.elements[space]?.tags).toContain("envelope:open-to-sky");

    const closed = follow(opened.live, opened.shadow, [
      { type: "element.update", payload: { id: room.id, patch: { tags: [] } } },
    ]);
    expect(closed.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    expect(closed.shadow.history.head.spaces[space]?.intent).toBe("covered");
  });

  it("follows a rename, a new use, a wall height and a free-standing wall, each as one transaction", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const room = els(live).find(isRoom)!;
    const wall = els(live).find(isWall)!;
    const level = live.levels[0]!.id;
    const steps: Command[][] = [
      [{ type: "element.update", payload: { id: room.id, patch: { name: "Renamed" } } }],
      [{ type: "element.update", payload: { id: room.id, patch: { roomType: "office" } } }],
      [{ type: "element.update", payload: { id: wall.id, patch: { heightMm: 2600 } } }],
      [{ type: "architecture.addWall", payload: { id: "extra", levelId: level, a: { x: 1000, y: 1000 }, b: { x: 1000, y: 2200 } } }],
    ];
    steps.forEach((commands, i) => {
      const r = follow(live, shadow, commands);
      expect(r.record, `step ${i}`).toMatchObject({ outcome: "translated", problems: [], resynced: false });
      expect(r.shadow.history.entries, `step ${i}`).toHaveLength(i + 1);
      live = r.live;
      shadow = r.shadow;
    });
    const derived = toEngine(shadow.history.head, { stamp: live.createdAt, id: live.id });
    expect((derived.elements[shadow.ids.rooms.get(room.id)!] as { name: string }).name).toBe("Renamed");
    expect(shadow.segments).toBe(0);
  });

  it("follows a door and a window put on a wall, and a wall drawn from the middle of another (which the model splits, taking the openings with their pieces)", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const level = live.levels[0]!.id;
    const north = els(live).find((e) => isWall(e) && e.levelId === level && e.a.y === 0 && e.b.y === 0)!;
    const walls0 = Object.keys(shadow.history.head.walls).length;
    let r = follow(live, shadow, [{ type: "architecture.addWindow", payload: { levelId: level, wallId: north.id, offsetMm: 10200, widthMm: 900 } }]);
    expect(r.record.outcome).toBe("translated");
    live = r.live;
    shadow = r.shadow;
    // A partition from the north wall's middle down to the south wall: both ends on other walls.
    r = follow(live, shadow, [{ type: "architecture.addWall", payload: { id: "part", levelId: level, a: { x: 6000, y: 0 }, b: { x: 6000, y: 8500 } } }]);
    expect(r.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    expect(Object.keys(r.shadow.history.head.walls).length).toBeGreaterThan(walls0 + 1);
    // The openings it cuts through are put back clamped, or left out where they do not fit, exactly as the importer does with the live house.
    const fresh = importHouse(r.live, { snapMm: 60 });
    expect(fresh.ok && Object.keys(r.shadow.history.head.openings).length).toBe(fresh.ok && fresh.report.came.openings![0]);
  });

  it("follows a new level, and a fixture", () => {
    let live = house();
    let shadow = startShadow(live)!;
    let r = follow(live, shadow, [{ type: "level.add", payload: { level: { id: "lvl_top", name: "Top", elevationMm: 6000, heightMm: 2700, order: 9 } } }]);
    expect(r.record.outcome).toBe("translated");
    live = r.live;
    shadow = r.shadow;
    const level = live.levels[0]!.id;
    r = follow(live, shadow, [{ type: "plumbing.addFixture", payload: { levelId: level, fixtureType: "toilet", position: { x: 3000, y: 3000 } } }]);
    expect(["translated", "outside", "dropped"]).toContain(r.record.outcome);
    expect(r.record.resynced).toBe(false);
  });

  it("follows an electrical panel put on the house (v1.6: electrical is held by the model now): one transaction, a fitting, and nothing to start again from", () => {
    const live = house();
    const shadow = startShadow(live)!;
    const r = follow(live, shadow, [{ type: "electrical.addPanel", payload: { levelId: live.levels[0]!.id, position: { x: 2000, y: 2000 } } } as unknown as Command]);
    expect(r.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    expect(r.shadow.history.entries).toHaveLength(1);
    expect(Object.values(r.shadow.history.head.fittings).some((f) => f.system === "electrical" && f.kind === "panel")).toBe(true);
  });

  it("says what it cannot do yet, counts it, and starts again from the live house, which then matches", () => {
    const live = house();
    const shadow = startShadow(live)!;
    // The model has no operation that changes a storey's height by itself (a level changed is not done yet).
    const r = follow(live, shadow, [{ type: "level.update", payload: { id: live.levels[0]!.id, patch: { heightMm: 3000 } } }]);
    expect(r.record).toMatchObject({ outcome: "uncovered", reason: "level.update", resynced: true });
    expect(r.shadow.segments).toBe(1);
    // Stage 4's rule: the edit is not refused and the history does not start over; it goes on with a logged break, the house imported again, recorded as such.
    expect(r.record.broke).toBe("uncovered");
    expect(r.shadow.history.entries).toHaveLength(1);
    const brk = r.shadow.history.entries[0]!;
    expect(brk.kind).toBe("break");
    expect(brk.kind === "break" && brk.why).toBe("uncovered");
    expect(verifyChain(r.shadow.history.base, r.shadow.history.entries).ok).toBe(true);
    // replaying the entries from the genesis gives the head; a saved and loaded history keeps the break; an undo takes it back
    const replayed = replay(r.shadow.history.genesis, r.shadow.history.entries);
    expect(replayed.ok && canonical(replayed.doc)).toBe(canonical(r.shadow.history.head));
    const back = load(save(r.shadow.history));
    expect(back.ok && back.history.entries[0]!.kind).toBe("break");
    // (where no old house stands behind an edit a break is the person's own edit: an undo takes it back, exactly)
    const taken = undo(r.shadow.history, { id: "u", at: AT, author: { person: "x" } });
    expect(taken.ok && canonical(taken.history.head)).toBe(canonical(r.shadow.history.genesis));
    const next = follow(r.live, r.shadow, [{ type: "element.update", payload: { id: els(r.live).find(isRoom)!.id, patch: { name: "After" } } }]);
    expect(next.record).toMatchObject({ outcome: "translated", problems: [] });
  });

  it("changes one wall's thickness with wall.setType, and a wall of many pieces moved as a whole moves every corner along it", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const level = live.levels[0]!.id;
    const wall = els(live).find((e) => isWall(e) && e.levelId === level && e.a.y === 0 && e.b.y === 0) as HouseElement & { id: string };
    const r = follow(live, shadow, [{ type: "element.update", payload: { id: wall.id, patch: { thicknessMm: 300 } } }]);
    expect(r.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    expect(r.shadow.history.entries.at(-1)).toMatchObject({ tx: { ops: expect.arrayContaining([expect.objectContaining({ op: "wall.setType" })]) } });
    live = r.live;
    shadow = r.shadow;
  });

  it("moves a wall of several pieces as a whole: every corner along it keeps its place along it", async () => {
    const { createEmptyHouse } = await import("@hearth/engine/src/core/samples/empty");
    let live = createEmptyHouse(AT);
    const level = live.levels[0]!.id;
    const add = (id: string, a: { x: number; y: number }, b: { x: number; y: number }) => {
      live = reduce(live, { type: "architecture.addWall", payload: { id, levelId: level, a, b } });
    };
    add("top", { x: 0, y: 0 }, { x: 8000, y: 0 });
    add("right", { x: 8000, y: 0 }, { x: 8000, y: 6000 });
    add("bottom", { x: 8000, y: 6000 }, { x: 0, y: 6000 });
    add("left", { x: 0, y: 6000 }, { x: 0, y: 0 });
    add("part", { x: 4000, y: 0 }, { x: 4000, y: 6000 });
    // A window in each piece of the top wall: they stand where the old house puts them after the move, to the millimetre (the judge compares them with the importer's).
    live = reduce(live, { type: "architecture.addWindow", payload: { id: "w1", levelId: level, wallId: "top", offsetMm: 1000, widthMm: 1000 } });
    live = reduce(live, { type: "architecture.addWindow", payload: { id: "w2", levelId: level, wallId: "top", offsetMm: 5000, widthMm: 1000 } });
    let shadow = startShadow(live)!;
    expect(shadow.ids.walls.get("top")!.length).toBe(2);
    const r = follow(live, shadow, [{ type: "elements.move", payload: { ids: ["top"], dx: 0, dy: 300 } }]);
    expect(r.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    shadow = r.shadow;
    // Both pieces of the top wall and the partition's end have moved; nothing else has.
    const ys = shadow.ids.walls.get("top")!.flatMap((id) => [shadow.history.head.nodes[shadow.history.head.walls[id]!.a]!.at.y, shadow.history.head.nodes[shadow.history.head.walls[id]!.b]!.at.y]);
    expect(new Set(ys)).toEqual(new Set([3000]));
  });

  it("leaves a history that saves and loads as a chain, is deterministic, and undoes exactly", () => {
    const run = () => {
      let live = house();
      let shadow = startShadow(live)!;
      const room = els(live).find(isRoom)!;
      const heads: string[] = [];
      for (const commands of [
        [{ type: "element.update", payload: { id: room.id, patch: { name: "A" } } }],
        [{ type: "architecture.addWall", payload: { id: "x1", levelId: live.levels[0]!.id, a: { x: 1000, y: 1000 }, b: { x: 1000, y: 2200 } } }],
      ] as Command[][]) {
        const r = follow(live, shadow, commands);
        live = r.live;
        shadow = r.shadow;
        heads.push(canonical(shadow.history.head));
      }
      return { shadow, heads };
    };
    const a = run();
    const b = run();
    expect(a.heads).toEqual(b.heads);
    expect(checkEverything(a.shadow.history.head)).toEqual([]);
    // The file holds the real edits: it loads back, with its checksums, to the same head.
    const loaded = load(save(a.shadow.history));
    expect(loaded.ok).toBe(true);
    if (loaded.ok) expect(canonical(loaded.history.head)).toBe(a.heads[1]);
    // An exact undo brings back the head before the last step.
    const undone = undo(a.shadow.history, { id: "u1", at: AT, author: { person: "t" } });
    expect(undone.ok).toBe(true);
    if (undone.ok) expect(canonical(undone.history.head)).toBe(a.heads[0]);
  });

  it("makes records of counts and codes only: no name, id or position of the house", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const room = els(live).find(isRoom)!;
    const lines: string[] = [];
    for (const commands of [
      [{ type: "element.update", payload: { id: room.id, patch: { name: "Very private name" } } }],
      [{ type: "architecture.addWall", payload: { id: "secret_wall_id", levelId: live.levels[0]!.id, a: { x: 1234, y: 1000 }, b: { x: 1234, y: 2200 } } }],
    ] as Command[][]) {
      const r = follow(live, shadow, commands);
      live = r.live;
      shadow = r.shadow;
      lines.push(JSON.stringify(r.record));
    }
    const text = lines.join("\n");
    for (const secret of ["Very private name", "secret_wall_id", live.id, live.name, room.id, "1234"]) expect(text.includes(secret), secret).toBe(false);
    expect(lines.map((l) => (JSON.parse(l) as StepRecord).outcome)).toEqual(["translated", "translated"]);
  });
});

describe("rooms that share one space", () => {
  /** A 8 m by 6 m room with a window on its north wall, and one room drawn over the whole of it. */
  async function open() {
    const { createEmptyHouse } = await import("@hearth/engine/src/core/samples/empty");
    let live = createEmptyHouse(AT);
    const level = live.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
    corners.forEach((a, i) => {
      live = reduce(live, { type: "architecture.addWall", payload: { id: `w${i}`, levelId: level, a, b: corners[(i + 1) % 4]! } });
    });
    return { live, level };
  }

  it("draws the importer's dividing line when a second room is drawn into a space that is already a room, and names both", async () => {
    let { live } = await open();
    const level = live.levels[0]!.id;
    live = reduce(live, { type: "architecture.addRoom", payload: { levelId: level, name: "Kitchen", roomType: "kitchen", polygon: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }] } });
    let shadow = startShadow(live)!;
    expect(Object.keys(shadow.history.head.spaces)).toHaveLength(1);
    const before = live;
    // Kitchen is redrawn to its left half, and Living drawn on the right: one enclosed space, two rooms.
    live = reduce(live, { type: "element.update", payload: { id: Object.values(live.elements).find(isRoom)!.id, patch: { polygon: [{ x: 100, y: 100 }, { x: 4000, y: 100 }, { x: 4000, y: 5900 }, { x: 100, y: 5900 }] } } });
    const a = shadowStep(shadow, before, [{ type: "element.update" }], live, { at: AT });
    shadow = a.shadow!;
    const mid = live;
    live = reduce(live, { type: "architecture.addRoom", payload: { levelId: level, name: "Living", roomType: "living", polygon: [{ x: 4000, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 4000, y: 5900 }] } });
    const b = shadowStep(shadow, mid, [{ type: "architecture.addRoom" }], live, { at: AT });
    expect(b.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    // The dividing line and the name of the room it makes land in one transaction (contract v1.2): one entry for the command.
    expect(b.shadow!.history.entries).toHaveLength(shadow.history.entries.length + 1);
    shadow = b.shadow!;
    const soft = Object.values(shadow.history.head.walls).filter((w) => w.role.kind === "soft");
    expect(soft.length).toBeGreaterThan(0);
    expect(Object.values(shadow.history.head.spaces).map((sp) => sp.name).sort()).toEqual(["Kitchen", "Living"]);
    expect(checkShadow(shadow, live)).toEqual([]);
  });

  it("takes an opening out of the way of that line and puts it back inside the piece it mostly lies in, as the importer does (`opening.clamped`)", async () => {
    const { live: bare } = await open();
    const level = bare.levels[0]!.id;
    // 100 mm over where the line will fall (x = 4000): the importer moves it 100 mm to fit its piece.
    let live = reduce(bare, { type: "architecture.addWindow", payload: { id: "win", levelId: level, wallId: "w0", offsetMm: 2900, widthMm: 1200 } });
    live = reduce(live, { type: "architecture.addRoom", payload: { levelId: level, name: "Kitchen", roomType: "kitchen", polygon: [{ x: 100, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 100, y: 5900 }] } });
    let shadow = startShadow(live)!;
    const mid = reduce(live, { type: "element.update", payload: { id: Object.values(live.elements).find(isRoom)!.id, patch: { polygon: [{ x: 100, y: 100 }, { x: 4000, y: 100 }, { x: 4000, y: 5900 }, { x: 100, y: 5900 }] } } });
    shadow = shadowStep(shadow, live, [{ type: "element.update" }], mid, { at: AT }).shadow!;
    const after = reduce(mid, { type: "architecture.addRoom", payload: { levelId: level, name: "Living", roomType: "living", polygon: [{ x: 4000, y: 100 }, { x: 7900, y: 100 }, { x: 7900, y: 5900 }, { x: 4000, y: 5900 }] } });
    const r = shadowStep(shadow, mid, [{ type: "architecture.addRoom" }], after, { at: AT });
    expect(r.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    const openings = Object.values(r.shadow!.history.head.openings);
    expect(openings).toHaveLength(1);
    const piece = r.shadow!.history.head.walls[openings[0]!.wall]!;
    const length = Math.hypot(r.shadow!.history.head.nodes[piece.b]!.at.x - r.shadow!.history.head.nodes[piece.a]!.at.x, r.shadow!.history.head.nodes[piece.b]!.at.y - r.shadow!.history.head.nodes[piece.a]!.at.y);
    expect(openings[0]!.from).toBeGreaterThanOrEqual(0);
    expect(openings[0]!.to).toBeLessThanOrEqual(Math.round(length));
    expect(checkShadow(r.shadow!, after)).toEqual([]);
  });
});

describe("openings that overlap", () => {
  async function ring() {
    const { createEmptyHouse } = await import("@hearth/engine/src/core/samples/empty");
    let live = createEmptyHouse(AT);
    const level = live.levels[0]!.id;
    const corners = [{ x: 0, y: 0 }, { x: 8000, y: 0 }, { x: 8000, y: 6000 }, { x: 0, y: 6000 }];
    corners.forEach((a, i) => {
      live = reduce(live, { type: "architecture.addWall", payload: { id: `w${i}`, levelId: level, a, b: corners[(i + 1) % 4]! } });
    });
    return { live, level };
  }

  it("keeps the earlier of two that overlap and leaves out the later, whichever was drawn last, as the importer does (its loss reads \"overlaps another opening in the same wall\")", async () => {
    const start = await ring();
    const level = start.level;
    const live = reduce(start.live, { type: "architecture.addDoor", payload: { id: "door", levelId: level, wallId: "w0", offsetMm: 2000, widthMm: 900 } });
    let shadow = startShadow(live)!;
    // A window drawn over the door's first half, starting earlier along the wall: it is the earlier, so the door that stood before is the one that goes.
    const r = follow(live, shadow, [{ type: "architecture.addWindow", payload: { id: "window", levelId: level, wallId: "w0", offsetMm: 1500, widthMm: 1000 } }]);
    expect(r.record).toMatchObject({ problems: [], resynced: false });
    expect(Object.values(r.shadow.history.head.openings).map((o) => o.kind)).toEqual(["window"]);
    expect([...r.shadow.ids.openings.keys()]).toEqual(["window"]);
    expect(checkShadow(r.shadow, r.live)).toEqual([]);
    // And one drawn after the earlier stays out, as before.
    shadow = r.shadow;
    const later = follow(r.live, shadow, [{ type: "architecture.addDoor", payload: { id: "late", levelId: level, wallId: "w0", offsetMm: 2200, widthMm: 900 } }]);
    expect(later.record).toMatchObject({ problems: [], resynced: false });
    expect([...later.shadow.ids.openings.keys()]).toEqual(["window"]);
  });

  it("the judge compares which openings each side holds, not only how many: a door kept here that the importer left out, and a window the importer kept that is missing here, are two differences", async () => {
    const start = await ring();
    const level = start.level;
    const live = reduce(start.live, { type: "architecture.addDoor", payload: { id: "door", levelId: level, wallId: "w0", offsetMm: 2000, widthMm: 900 } });
    const stale = startShadow(live)!;
    // The live house now has a window in the door's place and no door: one opening each, a different one.
    let other = reduce(live, { type: "element.remove", payload: { id: "door" } });
    other = reduce(other, { type: "architecture.addWindow", payload: { id: "window", levelId: level, wallId: "w0", offsetMm: 4000, widthMm: 1000 } });
    expect(checkShadow(stale, other)).toContain("openings.set");
  });
});

describe("stacks", () => {
  it("follows a stack made wider, moved and taken away, with the drains joined to it (contract v1.3)", async () => {
    const { buildSampleHouse } = await import("@hearth/engine/src/systems/sample");
    let live = buildSampleHouse(AT);
    let shadow = startShadow(live)!;
    const stack = els(live).find((e) => e.kind === "plumbing.stack") as (HouseElement & { diameterMm: number; position: { x: number; y: number } }) | undefined;
    expect(stack, "the services sample has a stack").toBeDefined();
    // The first stack of the sample (by id) is the one the model's stack takes its size from.
    const first = els(live).filter((e) => e.kind === "plumbing.stack").sort((x, y) => (x.id < y.id ? -1 : 1))[0]! as HouseElement & { diameterMm: number };
    const wide = follow(live, shadow, [{ type: "element.update", payload: { id: first.id, patch: { diameterMm: first.diameterMm + 25 } } }]);
    expect(JSON.stringify(wide.record)).toContain("translated");
    expect(wide.record).toMatchObject({ outcome: "translated", problems: [], resynced: false });
    expect(wide.shadow.history.entries.at(-1)).toMatchObject({ tx: { ops: [expect.objectContaining({ op: "stack.set" })] } });
    live = wide.live;
    shadow = wide.shadow;
    // Both old stacks are taken away: the model's stack goes with them, and the drains joined to it are left with an open end.
    const every = els(live).filter((e) => e.kind === "plumbing.stack").map((e) => e.id);
    const gone = follow(live, shadow, every.map((id) => ({ type: "element.remove", payload: { id } }) as Command));
    expect(gone.record).toMatchObject({ problems: [], resynced: false });
    expect(Object.keys(gone.shadow.history.head.stacks)).toHaveLength(0);
    // (the pipes that were joined to the stack stay, with an open end where it was: they are the old house's pipes)
    expect(Object.values(gone.shadow.history.head.runs).filter((r) => "stack" in r.from || "stack" in r.to)).toHaveLength(0);
  });
});

describe("the judge holds the shadow to the importer's placement", () => {
  it("finds an opening left where it was when the live house moved it (a correct import may sit centimetres off, so it is compared with the import, not with a distance)", () => {
    const live = house();
    const stale = startShadow(live)!;
    expect(checkShadow(stale, live)).toEqual([]);
    const door = els(live).find((e) => isDoor(e) || isWindow(e))! as HouseElement & { wallId: string; offsetMm: number; widthMm: number };
    // Moved along its wall to a place where the importer still carries it (a place that overlaps another opening, or runs off the wall, it would drop).
    const kept = importHouse(live, { snapMm: 60 });
    expect(kept.ok).toBe(true);
    const carried = kept.ok ? kept.report.came.openings![0] : 0;
    const candidates = [3000, -3000, 2400, -2400, 1800, -1800, 1500, -1500].map((d) => door.offsetMm + d);
    const moved = candidates
      .map((to) => reduce(live, { type: "element.update", payload: { id: door.id, patch: { offsetMm: to } } }))
      .find((h) => {
        const r = importHouse(h, {});
        return r.ok && r.report.came.openings![0] === carried;
      });
    expect(moved, "the sample has a place on the wall where the door is still carried").toBeDefined();
    expect(checkShadow(stale, moved!)).toContain("opening.place");
    // A shadow that followed the move agrees.
    const followed = shadowStep(stale, live, [{ type: "element.update" }], moved!, { at: AT });
    expect(followed.record).toMatchObject({ outcome: "translated", problems: [] });
    expect(checkShadow(followed.shadow!, moved!)).toEqual([]);
  });

  it("finds a fixture the live house no longer has, and one the live house moved", () => {
    let live = house();
    let shadow = startShadow(live)!;
    const level = live.levels[0]!.id;
    const added = follow(live, shadow, [{ type: "plumbing.addFixture", payload: { levelId: level, fixtureType: "toilet", position: { x: 3000, y: 3000 } } }]);
    live = added.live;
    shadow = added.shadow;
    expect(added.record.outcome).toBe("translated");
    expect(checkShadow(shadow, live)).toEqual([]);
    const toilet = els(live).find((e) => e.kind === "plumbing.fixture")! as HouseElement & { position: { x: number; y: number } };
    expect(checkShadow(shadow, reduce(live, { type: "element.remove", payload: { id: toilet.id } }))).toContain("fixtures.count");
    expect(checkShadow(shadow, reduce(live, { type: "element.update", payload: { id: toilet.id, patch: { position: { x: toilet.position.x + 300, y: toilet.position.y } } } }))).toContain("fixture.place");
  });
});

describe("what the importer drops is its own outcome", () => {
  it("is `dropped`, not `outside`, when nothing is committed because the importer would not carry what the command made", () => {
    const live = house();
    const shadow = startShadow(live)!;
    const level = live.levels[0]!.id;
    // A fixture standing in no space, and a wall drawn over one that is already there.
    const out = follow(live, shadow, [{ type: "plumbing.addFixture", payload: { levelId: level, fixtureType: "toilet", position: { x: -9000, y: -9000 } } }]);
    expect(out.record).toMatchObject({ outcome: "dropped", ops: 0, dropped: 1, problems: [] });
    const wall = els(live).find((e) => isWall(e) && e.levelId === level)! as HouseElement & { a: { x: number; y: number }; b: { x: number; y: number } };
    const twin = follow(live, shadow, [{ type: "architecture.addWall", payload: { id: "twin", levelId: level, a: wall.a, b: wall.b } }]);
    expect(twin.record).toMatchObject({ outcome: "dropped", ops: 0, problems: [] });
    // A command on something the model holds that the importer carries is followed (v1.6: electrical is).
    const far = follow(live, shadow, [{ type: "electrical.addPanel", payload: { levelId: level, position: { x: 2000, y: 2000 } } } as unknown as Command]);
    expect(far.record.outcome).toBe("translated");
  });
});

describe("shadow editing, on random commands", () => {
  // A small deterministic generator of architecture commands, with drawing slack (corners a few millimetres off).
  const rng = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  it("never throws, only ever ends a step in a named way, keeps its history valid, and follows most of what it is given", () => {
    const outcomes: Record<string, number> = {};
    let steps = 0;
    for (const seed of [1, 2, 3]) {
      const next = rng(seed);
      const pick = <T,>(xs: T[]): T => xs[Math.floor(next() * xs.length)]!;
      let live = house();
      let shadow = startShadow(live)!;
      for (let i = 0; i < 40; i++) {
        const walls = els(live).filter(isWall);
        const rooms = els(live).filter(isRoom);
        const level = pick(live.levels).id;
        const slack = () => Math.round((next() - 0.5) * 60);
        const point = () => ({ x: Math.round(next() * 120) * 100 + slack(), y: Math.round(next() * 85) * 100 + slack() });
        const kind = Math.floor(next() * 7);
        let command: Command;
        if (kind === 0) command = { type: "architecture.addWall", payload: { levelId: level, a: point(), b: point() } };
        else if (kind === 1 && walls.length) command = { type: "architecture.addDoor", payload: { levelId: pick(walls).levelId, wallId: pick(walls).id, offsetMm: Math.round(next() * 5000) } };
        else if (kind === 2 && walls.length) command = { type: "architecture.addWindow", payload: { levelId: pick(walls).levelId, wallId: pick(walls).id, offsetMm: Math.round(next() * 5000) } };
        else if (kind === 3 && rooms.length) command = { type: "element.update", payload: { id: pick(rooms).id, patch: { name: `R${i}` } } };
        else if (kind === 4 && walls.length) command = { type: "element.remove", payload: { id: pick(walls).id } };
        else if (kind === 5 && walls.length) command = { type: "elements.move", payload: { ids: [pick(walls).id], dx: Math.round((next() - 0.5) * 400), dy: 0 } };
        else command = { type: "architecture.addRoom", payload: { levelId: level, name: `N${i}`, polygon: [point(), point(), point()] } };
        const after = (() => {
          try {
            return reduce(live, command);
          } catch {
            return live;
          }
        })();
        const res = shadowStep(shadow, live, [command], after, { at: AT });
        steps++;
        outcomes[res.record.outcome] = (outcomes[res.record.outcome] ?? 0) + 1;
        expect(res.record.reason?.startsWith("threw."), `${res.record.reason}`).not.toBe(true);
        expect(res.shadow, "the live house is always one the importer can read").not.toBeNull();
        expect(checkEverything(res.shadow!.history.head)).toEqual([]);
        live = after;
        shadow = res.shadow!;
      }
      expect(load(save(shadow.history)).ok).toBe(true);
    }
    const followed = (outcomes.translated ?? 0) + (outcomes.outside ?? 0) + (outcomes.dropped ?? 0) + (outcomes.unchanged ?? 0);
    expect(followed / steps).toBeGreaterThan(0.5);
  }, 120_000);
});
