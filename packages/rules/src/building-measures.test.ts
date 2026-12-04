/**
 * The obligations written from the building's facts: what each measure says of a room, a stair, a wall, an opening and a fitting, with the facts made by hand so that each case stands alone. How the
 * facts are measured on a building is `packages/checks/src/ledger-facts.test.ts`; that the ledger's answers move only by what the building says is `tools/bench/ledger-frozen.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { ROOM_NORMS } from "@hearth/engine/src/systems/architecture/room-norms.ts";
import type { FittingFact, OpeningFacts, RoomFacts, StoreyFacts, WallFacts } from "./building-facts";
import {
  ceilingMinimumFrom,
  doorSizeFrom,
  fittingPlacementFrom,
  fittingRoomFrom,
  openingFitFrom,
  roofCoverFrom,
  roomOverlapFrom,
  roomSizeFrom,
  stairDoorFrom,
  stairStepsFrom,
  storeyStairFrom,
  wallFitFrom,
  wayInFrom,
} from "./building-measures";
import { inIds, Owed } from "./owed";
import { failed, proven, type Subject } from "./make";
import { BASIS } from "./basis";

const room = (over: Partial<RoomFacts> = {}): RoomFacts => ({
  id: "room", storey: "g", roomType: "living", name: "Living", intent: "room", sleeping: false, conditioned: true,
  areaMm2: 20e6, clearWidthMm: 4000, overlaps: [], floorCovered: true, ceilingClearMm: 2400, ceilingRequiredMm: 2300, beamOver: false,
  doors: 1, openPassage: false, openToNeighbour: false, judged: true, reached: true, stair: null, supply: { registers: [], heads: [] }, fixtures: [], ...over,
});
const storey = (over: Partial<StoreyFacts> = {}): StoreyFacts => ({ id: "u", name: "Upper", elevationMm: 2700, emptyCeilingClearMm: 2400, stairAccess: "stacked", stairRooms: 1, ...over });

describe("rooms", () => {
  it("holds a bedroom to the size of the homes the engine ships, by area, width and shape, and says nothing for a room it has no norm for", () => {
    const norm = ROOM_NORMS.rooms.bedroom!;
    const usual = { roomType: "bedroom", areaMm2: norm.areaM2!.typical * 1e6, clearWidthMm: norm.clearWidthM!.typical * 1000 };
    expect(roomSizeFrom(room(usual)).state).toBe("proven");
    const small = roomSizeFrom(room({ ...usual, areaMm2: norm.areaM2!.low * 0.5e6 }));
    expect([small.state, small.detail.code]).toEqual(["failed", "room-small"]);
    const narrow = roomSizeFrom(room({ ...usual, clearWidthMm: norm.clearWidthM!.low * 500 }));
    expect([narrow.state, narrow.detail.code]).toEqual(["failed", "room-narrow"]);
    // wide enough, big enough, and far too long for its width
    const width = norm.clearWidthM!.low + 0.1;
    expect(roomSizeFrom(room({ roomType: "bedroom", clearWidthMm: width * 1000, areaMm2: width * width * (norm.elongation!.high + 0.5) * 1e6 })).detail.code).toBe("room-elongated");
    expect(roomSizeFrom(room({ roomType: "no-such-room" })).detail.code).toBe("no-norm-for-this-room");
  });

  it("fails a room another one overlaps, and proves one nothing does", () => {
    expect(roomOverlapFrom(room()).state).toBe("proven");
    const o = roomOverlapFrom(room({ overlaps: ["other"] }));
    expect([o.state, o.detail.code, o.detail.params]).toEqual(["failed", "rooms-overlap", { with: "other" }]);
  });

  it("owes a cover above every room: failed where the floor is open to the weather", () => {
    expect(roofCoverFrom(room()).state).toBe("proven");
    expect(roofCoverFrom(room({ floorCovered: false })).detail.code).toBe("floor-uncovered");
  });

  it("owes a way in: a path from the entry, a question where the storey has no stair, a bedroom its own door", () => {
    expect(wayInFrom(room(), storey()).state).toBe("proven");
    expect(wayInFrom(room({ reached: false }), storey()).detail.code).toBe("no-path-from-entry");
    expect(wayInFrom(room({ roomType: "bedroom", doors: 0 }), storey()).detail.code).toBe("bedroom-has-no-door");
    // (a bedroom with a door of its own but a side with no wall is open onto the next room)
    expect(wayInFrom(room({ roomType: "bedroom", doors: 1, openToNeighbour: true }), storey()).detail.code).toBe("open-to-neighbour");
    const waiting = wayInFrom(room({ judged: false, reached: false }), storey({ stairAccess: "missing-down" }));
    expect([waiting.state, waiting.detail.code]).toEqual(["needs-input", "floor-has-no-stair"]);
    expect(wayInFrom(room({ judged: false, reached: false }), storey({ stairAccess: "missing-up" })).missing[0]?.what).toBe("stair.from-above");
    expect(wayInFrom(room({ judged: false, reached: false, doors: 1 }), storey()).detail.code).toBe("no-path-from-entry");
  });

  it("holds the ceiling to Table 9.5.3.1, the largest bedroom to the master's row, and keeps the unmeasured-beam doubt on the proof", () => {
    const fine = ceilingMinimumFrom(room({ ceilingClearMm: 2400 }), null)!;
    expect([fine.state, fine.provisional, fine.trusts]).toEqual(["proven", false, []]);
    const low = ceilingMinimumFrom(room({ ceilingClearMm: 2000 }), null)!;
    expect([low.state, low.detail.code]).toEqual(["failed", "ceiling-too-low"]);
    const beamed = ceilingMinimumFrom(room({ beamOver: true }), null)!;
    expect([beamed.state, beamed.provisional, beamed.trusts]).toEqual(["proven", true, ["ceiling.clear-height-under-beams-not-measured"]]);
    const master = ceilingMinimumFrom(room({ roomType: "bedroom", id: "m" }), "m")!;
    const other = ceilingMinimumFrom(room({ roomType: "bedroom", id: "o" }), "m")!;
    expect(master.detail.params.areaM2).toBe(4.9);
    expect(other.detail.params.areaM2).toBe(3.5);
    // a room people sleep in is a bedroom, whatever it is called
    expect(ceilingMinimumFrom(room({ roomType: "study", sleeping: true, ceilingClearMm: 2000 }), null)!.detail.params.roomType).toBe("bedroom");
    // the table does not govern a garage
    expect(ceilingMinimumFrom(room({ roomType: "garage" }), null)).toBeNull();
  });
});

describe("stairs", () => {
  const s: Subject = { key: "stair", elementIds: ["stair"], levelId: "g", roomId: "stair" };
  it("holds the rise to 125 to 200 mm and the going to 255 to 355 mm", () => {
    const fine = stairStepsFrom(s, 175, 260);
    expect([fine.rise.state, fine.run.state]).toEqual(["proven", "proven"]);
    expect(stairStepsFrom(s, 210, 260).rise.detail.code).toBe("riser-too-high");
    expect(stairStepsFrom(s, 100, 260).rise.detail.code).toBe("riser-too-low");
    expect(stairStepsFrom(s, 175, 240).run.detail.code).toBe("going-too-short");
    expect(stairStepsFrom(s, 175, 400).run.detail.code).toBe("going-too-long");
  });
  it("owes a passage onto the floor, and a stair on floors without their own entry", () => {
    expect(stairDoorFrom(room({ roomType: "stair", doors: 2 })).state).toBe("proven");
    expect(stairDoorFrom(room({ roomType: "stair", doors: 0 })).detail.code).toBe("stair-has-no-door");
    expect(stairDoorFrom(room({ roomType: "stair", doors: 0, openPassage: true })).state).toBe("proven");
    expect(storeyStairFrom(storey(), 2).state).toBe("proven");
    expect(storeyStairFrom(storey({ stairAccess: "missing-down" }), 2).detail.code).toBe("no-stair-down");
    expect(storeyStairFrom(storey({ stairAccess: "missing-up" }), 2).detail.code).toBe("no-stair-up");
    // seven floors or more want two stairs
    expect(storeyStairFrom(storey({ stairRooms: 1 }), 7).detail.code).toBe("one-stair-on-a-tall-house");
    expect(storeyStairFrom(storey({ stairRooms: 2 }), 7).state).toBe("proven");
  });
});

describe("walls and openings", () => {
  const wall = (over: Partial<WallFacts> = {}): WallFacts => ({ id: "w", pieces: ["w"], storey: "g", lengthMm: 4000, openingsMm: 900, openings: 1, ...over });
  const opening = (over: Partial<OpeningFacts> = {}): OpeningFacts => ({ id: "d", kind: "door", wall: "w", storey: "g", style: "single", widthMm: 900, heightMm: 2100, marginMm: 500, ...over });
  it("owes a wall long enough to be one and not mostly holes", () => {
    expect(wallFitFrom(wall()).state).toBe("proven");
    expect(wallFitFrom(wall({ lengthMm: 40 })).detail.code).toBe("wall-too-short");
    expect(wallFitFrom(wall({ openingsMm: 3200 })).detail.code).toBe("wall-mostly-openings");
    // a wall with no opening is never mostly openings
    expect(wallFitFrom(wall({ openingsMm: 0, openings: 0 })).state).toBe("proven");
  });
  it("owes an opening that lies inside its wall, and a door that is high enough", () => {
    expect(openingFitFrom(opening(), 4000).state).toBe("proven");
    expect(openingFitFrom(opening({ marginMm: -50 }), 4000).detail.code).toBe("opening-past-wall-end");
    expect(openingFitFrom(opening({ marginMm: -50, widthMm: 4100 }), 4000).detail.code).toBe("opening-wider-than-wall");
    expect(doorSizeFrom(opening()).state).toBe("proven");
    expect(doorSizeFrom(opening({ heightMm: 1800 })).detail.code).toBe("door-too-low");
    // an opening is about its wall as well: the wall is the second element
    expect(openingFitFrom(opening(), 4000).elementIds).toEqual(["d", "w"]);
  });
});

describe("fittings", () => {
  const f = (over: Partial<FittingFact> = {}): FittingFact => ({ id: "x", system: "electrical", storey: "g", room: "room", wall: "w", outside: false, support: "wall", supported: true, clear: true, ...over });
  const s: Subject = { key: "x", elementIds: ["x"], levelId: "g" };
  it("serves a room, or the outdoors; one that serves neither fails, and the way to meet it is to move it into a room", () => {
    expect(fittingRoomFrom(s, f(), false).detail.code).toBe("fitting-in-its-room");
    expect(fittingRoomFrom(s, f({ room: null, outside: true }), false).detail.code).toBe("serves-the-outdoors");
    expect(fittingRoomFrom(s, f({ room: null, wall: null }), true).detail.code).toBe("serves-the-outdoors");
    const lost = fittingRoomFrom(s, f({ room: null, wall: null }), false);
    expect([lost.state, lost.detail.code, lost.satisfy?.code, lost.missing]).toEqual(["failed", "fitting-serves-no-room", "move-it-into-a-room", []]);
  });
  it("has what it hangs on: wall or ceiling; an air outlet is also clear of the others; one that hangs on nothing owes nothing", () => {
    expect(fittingPlacementFrom(s, f())!.state).toBe("proven");
    expect(fittingPlacementFrom(s, f({ supported: false }))!.detail.code).toBe("no-solid-wall-behind");
    expect(fittingPlacementFrom(s, f({ support: "ceiling", supported: false }))!.detail.code).toBe("no-ceiling-above");
    expect(fittingPlacementFrom(s, f({ support: null, supported: null }))).toBeNull();
    // a floor outlet hangs on nothing and is still held to standing clear
    expect(fittingPlacementFrom(s, f({ support: null, supported: null }), true)!.state).toBe("proven");
    expect(fittingPlacementFrom(s, f({ support: null, supported: null, clear: false }), true)!.detail.code).toBe("register-does-not-fit");
  });
});

describe("the ids of an obligation", () => {
  const subject: Subject = { key: "Hall_g", elementIds: ["Hall_g", "Wall_x"], levelId: "G", roomId: "Hall_g" };
  const lower = (id: string) => id.toLowerCase();
  it("are moved to the building's wherever they appear: the id, the elements, the storey and the room, and what is missing", () => {
    const o = failed("room.size", subject, { measured: 1, required: 2, unit: "m2", test: "at-least", basis: BASIS.ruleOfThumb }, { code: "x", params: {} }, { code: "y", params: {} });
    const moved = inIds({ ...o, missing: [{ what: "something", elementIds: ["Wall_x"] }] }, lower);
    expect([moved.id, moved.elementIds, moved.levelId, moved.roomId, moved.missing[0]!.elementIds]).toEqual(["room.size:el:hall_g", ["hall_g", "wall_x"], "g", "hall_g", ["wall_x"]]);
    // an obligation that is about no moved id is the same one
    const plain = proven("house.entry", { key: "house", elementIds: [] }, { measured: 1, required: 1, unit: "count", test: "at-least", basis: BASIS.ruleOfThumb });
    expect(inIds(plain, lower)).toBe(plain);
  });
  it("are moved as a generator that reads the shape writes them, and not for one that already says the building's", () => {
    const out = new Owed();
    const o = proven("room.size", subject, { measured: 1, required: 1, unit: "m2", test: "at-least", basis: BASIS.ruleOfThumb });
    out.fromShape = lower;
    out.add(o);
    out.fromShape = null;
    out.add(proven("room.size", { key: "kept", elementIds: ["kept"] }, { measured: 1, required: 1, unit: "m2", test: "at-least", basis: BASIS.ruleOfThumb }));
    expect(out.entries.map((e) => e.obligation.id)).toEqual(["room.size:el:hall_g", "room.size:el:kept"]);
    // the findings find it by the moved id as well
    expect(out.entries[0]!.anchors).toEqual(["hall_g"]);
  });
});
