import { describe, expect, it } from "vitest";
import { createReduce } from "@/core/commands/reducer";
import { applyCommand, applyCommands, createHistory, undo } from "@/core/commands/history";
import { createSampleHouse } from "@/core/samples/two-storey";
import { createEmptyHouse } from "@/core/samples/empty";
import { isDoor, isRoom, isWall, isWindow } from "@/core/model/guards";
import { roomAreaMm2 } from "@/core/model/queries";
import type { HouseModel } from "@/core/model/types";
import type { RoomElement, WallElement } from "@/core/model/elements";
import { architectureCommands } from "@/systems/architecture/commands";

const reduce = createReduce(architectureCommands);

function wall(model: HouseModel, id: string): WallElement {
  const el = model.elements[id];
  if (!el || !isWall(el)) throw new Error(`no wall ${id}`);
  return el;
}

function room(model: HouseModel, id: string): RoomElement {
  const el = model.elements[id];
  if (!el || !isRoom(el)) throw new Error(`no room ${id}`);
  return el;
}

function offsetOf(model: HouseModel, id: string): number {
  const el = model.elements[id];
  if (!el || !(isDoor(el) || isWindow(el))) throw new Error(`no opening ${id}`);
  return el.offsetMm;
}

describe("element.move keeps walls and rooms joined", () => {
  it("moving gf_ext_n outward stretches its corners, T-walls and adjacent rooms", () => {
    const before = createSampleHouse();
    const after = reduce(before, { type: "element.move", payload: { id: "gf_ext_n", dx: 0, dy: -500 } });

    expect(wall(after, "gf_ext_n").a).toEqual({ x: 0, y: -500 });
    expect(wall(after, "gf_ext_n").b).toEqual({ x: 12000, y: -500 });
    // Corners stay closed.
    expect(wall(after, "gf_ext_w").b).toEqual({ x: 0, y: -500 });
    expect(wall(after, "gf_ext_w").a).toEqual({ x: 0, y: 8500 });
    expect(wall(after, "gf_ext_e").a).toEqual({ x: 12000, y: -500 });
    expect(wall(after, "gf_ext_e").b).toEqual({ x: 12000, y: 8500 });
    // The partition that tees into the north wall stays attached.
    expect(wall(after, "gf_int_v7100").a).toEqual({ x: 7100, y: -500 });
    expect(wall(after, "gf_int_v7100").b).toEqual({ x: 7100, y: 8500 });

    const living = roomAreaMm2(room(before, "gf_room_living"));
    const kitchen = roomAreaMm2(room(before, "gf_room_kitchen"));
    expect(roomAreaMm2(room(after, "gf_room_living"))).toBeCloseTo(living + 6800 * 500);
    expect(roomAreaMm2(room(after, "gf_room_kitchen"))).toBeCloseTo(kitchen + 4600 * 500);
    expect(room(after, "gf_room_study")).toBe(room(before, "gf_room_study"));

    // Openings on the moved wall travel with it; on a stretched wall they keep their place.
    expect(offsetOf(after, "gf_win_living_1")).toBe(offsetOf(before, "gf_win_living_1"));
    expect(offsetOf(after, "gf_win_living_w")).toBe(5200);
    expect(offsetOf(after, "gf_win_kitchen_e")).toBe(1400);
    expect(offsetOf(after, "gf_door_kitchen")).toBe(2300);

    // Other levels are untouched.
    for (const el of Object.values(before.elements)) {
      if (el.levelId !== before.elements.gf_ext_n!.levelId) expect(after.elements[el.id]).toBe(el);
    }
  });

  it("sliding a wall along its length while it is joined at both ends changes nothing", () => {
    const before = createSampleHouse();
    const after = reduce(before, { type: "element.move", payload: { id: "gf_ext_n", dx: 300, dy: 0 } });
    // Both ends are held by crossing walls, so only the move across the wall carries.
    expect(after).toBe(before);
  });

  it("keeps joined walls square when a drag drifts off-axis", () => {
    const before = createSampleHouse();
    const after = reduce(before, { type: "element.move", payload: { id: "gf_ext_n", dx: 50, dy: -500 } });
    expect(wall(after, "gf_ext_n").a).toEqual({ x: 0, y: -500 });
    expect(wall(after, "gf_ext_n").b).toEqual({ x: 12000, y: -500 });
    // The side walls stay plumb: they only stretch along their own line.
    expect(wall(after, "gf_ext_w").b).toEqual({ x: 0, y: -500 });
    expect(wall(after, "gf_ext_e").a).toEqual({ x: 12000, y: -500 });
    expect(wall(after, "gf_ext_e").b).toEqual({ x: 12000, y: 8500 });
    for (const el of Object.values(after.elements)) {
      if (!isWall(el)) continue;
      expect(el.a.x === el.b.x || el.a.y === el.b.y).toBe(true);
    }
  });

  it("undo restores walls, rooms and openings in one step", () => {
    const before = createSampleHouse();
    let history = createHistory(before);
    history = applyCommand(
      history,
      { type: "element.move", payload: { id: "gf_ext_n", dx: 0, dy: -500 } },
      reduce,
    );
    expect(history.present).not.toBe(before);
    expect(history.past).toHaveLength(1);
    history = undo(history);
    expect(history.present).toBe(before);
  });

  it("detach relocates the wall without touching its neighbours", () => {
    const before = createSampleHouse();
    const after = reduce(before, {
      type: "element.move",
      payload: { id: "gf_ext_n", dx: 0, dy: -500, detach: true },
    });
    expect(wall(after, "gf_ext_n").a).toEqual({ x: 0, y: -500 });
    expect(after.elements.gf_ext_w).toBe(before.elements.gf_ext_w);
    expect(after.elements.gf_room_living).toBe(before.elements.gf_room_living);
  });

  it("clamps an opening that no longer fits on a shortened wall", () => {
    const empty = createEmptyHouse();
    const levelId = empty.levels[0]!.id;
    let model = reduce(empty, {
      type: "architecture.addWall",
      payload: { id: "w1", levelId, a: { x: 0, y: 0 }, b: { x: 3000, y: 0 } },
    });
    model = reduce(model, {
      type: "architecture.addWall",
      payload: { id: "w2", levelId, a: { x: 3000, y: 0 }, b: { x: 3000, y: 2000 } },
    });
    model = reduce(model, {
      type: "architecture.addWindow",
      payload: { id: "win", levelId, wallId: "w1", offsetMm: 1800, widthMm: 1000 },
    });
    model = reduce(model, { type: "element.move", payload: { id: "w2", dx: -1000, dy: 0 } });
    expect(wall(model, "w1").b).toEqual({ x: 2000, y: 0 });
    expect(offsetOf(model, "win")).toBe(1000);
  });
});

describe("elements.move", () => {
  it("moves a selection of joined walls once, stretching only the walls left behind", () => {
    const before = createSampleHouse();
    const after = reduce(before, {
      type: "elements.move",
      payload: { ids: ["gf_ext_n", "gf_ext_e"], dx: 400, dy: -400 },
    });
    // The shared corner moves exactly once.
    expect(wall(after, "gf_ext_n").b).toEqual({ x: 12400, y: -400 });
    expect(wall(after, "gf_ext_e").a).toEqual({ x: 12400, y: -400 });
    expect(wall(after, "gf_ext_e").b).toEqual({ x: 12400, y: 8500 });
    // The walls left behind stretch along their own line to meet them.
    expect(wall(after, "gf_ext_w").b).toEqual({ x: 0, y: -400 });
    expect(wall(after, "gf_ext_s").b).toEqual({ x: 12400, y: 8500 });
    // The kitchen corner between both moved walls follows fully; its other corners follow one wall.
    expect(room(after, "gf_room_kitchen").polygon).toEqual([
      { x: 7200, y: -200 },
      { x: 12200, y: -200 },
      { x: 12200, y: 5300 },
      { x: 7200, y: 5300 },
    ]);
  });

  it("leaves selected rooms and openings to their own move", () => {
    const before = createSampleHouse();
    const after = reduce(before, {
      type: "elements.move",
      payload: { ids: ["gf_ext_n", "gf_room_living", "gf_win_living_1"], dx: 0, dy: -500 },
    });
    expect(room(after, "gf_room_living").polygon[2]).toEqual({ x: 7000, y: 4800 });
    expect(offsetOf(after, "gf_win_living_1")).toBe(offsetOf(before, "gf_win_living_1"));
    expect(roomAreaMm2(room(after, "gf_room_kitchen"))).toBeGreaterThan(
      roomAreaMm2(room(before, "gf_room_kitchen")),
    );
  });

  it("matches a run of single moves for unrelated elements", () => {
    const before = createSampleHouse();
    const grouped = reduce(before, {
      type: "elements.move",
      payload: { ids: ["gf_post_living", "gf_beam_living"], dx: 100, dy: 50 },
    });
    const history = applyCommands(
      createHistory(before),
      [
        { type: "element.move", payload: { id: "gf_post_living", dx: 100, dy: 50 } },
        { type: "element.move", payload: { id: "gf_beam_living", dx: 100, dy: 50 } },
      ],
      reduce,
    );
    expect(grouped.elements).toEqual(history.present.elements);
  });
});
