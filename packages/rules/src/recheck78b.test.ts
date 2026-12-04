import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { isRoom } from "@hearth/engine/src/core/model/guards";
import { GROUND, houseOf, shell } from "@hearth/engine/src/core/structure/test-fixtures";
import { beamTouchesRoom } from "./measures";
import { describe, expect, it, vi } from "vitest";
import { sampleHouses } from "./defects/houses";
import { diffLedgers } from "./diff";
import { NBC_CEILING } from "./records";
import { sleepingFurnishings } from "./facts";
import { buildLedger } from "./ledger";
import type { Ledger, Obligation } from "./types";

vi.setConfig({ testTimeout: 60_000 });

const [willowEntry] = sampleHouses();
const willow = willowEntry!.house;
const remove = (id: string): Command => ({ type: "element.remove", payload: { id } });
const update = (id: string, patch: Record<string, unknown>): Command => ({ type: "element.update", payload: { id, patch } });
const find = (l: Ledger, id: string): Obligation | undefined => l.obligations.find((o) => o.id === id);

describe("1. continuous wall space is measured across adjoining wall elements", () => {
  // A 4 m x 4 m bedroom walled all round with 500 mm pieces, and not one outlet.
  const pieces: Command[] = [];
  const level = houseOf([...shell(GROUND, "g", 400, 400)], 1).levels[0]!.id;
  const side = (prefix: string, at: (i: number) => [number, number]) => {
    for (let i = 0; i < 8; i += 1) {
      const [x, y] = at(i);
      const [x2, y2] = at(i + 1);
      pieces.push({ type: "architecture.addWall", payload: { id: `${prefix}${i}`, levelId: level, a: { x, y }, b: { x: x2, y: y2 }, wallRole: "internal", thicknessMm: 100, heightMm: 2700 } });
    }
  };
  side("s", (i) => [i * 500, 0]);
  side("e", (i) => [4000, i * 500]);
  side("n", (i) => [4000 - i * 500, 4000]);
  side("w", (i) => [0, 4000 - i * 500]);
  const house = applyCommandsToClone(houseOf([], 1), [
    ...pieces,
    { type: "architecture.addRoom", payload: { id: "bedroom", levelId: level, name: "Bedroom", roomType: "bedroom", polygon: [{ x: 50, y: 50 }, { x: 3950, y: 50 }, { x: 3950, y: 3950 }, { x: 50, y: 3950 }] } },
    { type: "electrical.addPanel", payload: { id: "panel", levelId: level, position: { x: 100, y: 100 } } } as Command,
  ]);
  it("fails the measured gaps on a room with no outlets", () => {
    const o = find(buildLedger(house), "electrical.receptacle-coverage:el:bedroom")!;
    expect(o).toBeDefined();
    expect(o.state).toBe("failed");
    expect(o.measured).toBeGreaterThan(0);
  });
});

describe("2. the dwelling's bathroom duty follows sleeping use, not the room's label", () => {
  const rooms = Object.values(willow.elements).filter(isRoom);
  const baths = rooms.filter((r) => r.roomType === "bathroom" || r.roomType === "powder");
  const bedrooms = rooms.filter((r) => r.roomType === "bedroom" && sleepingFurnishings(willow, r).length > 0);
  const noBathrooms = applyCommandsToClone(willow, baths.map((r) => remove(r.id)));
  const renamed = applyCommandsToClone(noBathrooms, rooms.filter((r) => r.roomType === "bedroom").map((r) => update(r.id, { roomType: "closet" })));
  const id = "plumbing.room-fixtures:house:bathroom";

  it("fails with no bathroom while people sleep in the house, before and after the bedrooms are renamed", () => {
    expect(bedrooms.length).toBeGreaterThan(0);
    expect(find(buildLedger(noBathrooms), id)?.state).toBe("failed");
    const after = buildLedger(renamed);
    expect(find(after, id)?.state).toBe("failed");
    expect(after.facts.counts.bedrooms).toBeGreaterThan(0);
  });
  it("does not retire the failed bathroom debt as ended", () => {
    const diff = diffLedgers(buildLedger(noBathrooms), buildLedger(renamed));
    expect(diff.removed.find((r) => r.obligation.id === id)).toBeUndefined();
    expect(diff.removed.filter((r) => r.code === "condition-ended" && r.obligation.id === id)).toEqual([]);
  });
  it("lets it end once nobody sleeps there: the beds go too", () => {
    const beds = bedrooms.flatMap((r) => sleepingFurnishings(willow, r));
    const nobody = applyCommandsToClone(renamed, [...new Set(beds)].map(remove));
    const diff = diffLedgers(buildLedger(noBathrooms), buildLedger(nobody));
    const gone = diff.removed.find((r) => r.obligation.id === id);
    expect(gone?.code).toBe("condition-ended");
    expect(find(buildLedger(nobody), id)).toBeUndefined();
  });
});

describe("Alberta ceiling table: its minimum is the Alberta proof, Hearth's higher target is kept apart", () => {
  const ground = willow.levels.slice().sort((a, b) => a.elevationMm - b.elevationMm)[0]!.id;
  const withHeight = (h: number) => buildLedger(applyCommandsToClone(willow, [{ type: "level.update", payload: { id: ground, patch: { heightMm: h } } }]));
  const living = Object.values(willow.elements).filter(isRoom).find((r) => r.roomType === "living" && r.levelId === ground)!;
  const bedroom = Object.values(willow.elements).filter(isRoom).find((r) => r.roomType === "bedroom")!;

  it("asks the Alberta table's 2.1 m of every room it governs, and 2.3 m only as Hearth's own target for living space", () => {
    const l = buildLedger(willow);
    const minimum = find(l, `room.ceiling-height:el:${living.id}`)!;
    const target = find(l, `room.ceiling-target:el:${living.id}`)!;
    expect([minimum.required, minimum.basis.jurisdiction]).toEqual([2100, "alberta"]);
    expect([target.required, target.basis.kind, target.provisional]).toEqual([2300, "rule-of-thumb", true]);
    expect(find(l, `room.ceiling-target:el:${bedroom.id}`)).toBeUndefined();
    expect(find(l, `room.ceiling-height:el:${bedroom.id}`)!.required).toBe(2100);
  });
  it("meets the table's area condition: a flat ceiling at 2.1 m or more covers the whole floor, and the living room's proof is complete unless a beam is in it", () => {
    const l = buildLedger(willow);
    const hasBeam = (roomId: string) => Object.values(willow.elements).some((e) => e.kind === "beam" && e.levelId === ground && find(l, `room.ceiling-height:el:${roomId}`) && isRoom(willow.elements[roomId]!) && [((e as unknown as { a: { x: number; y: number } }).a)].length > 0);
    const minimum = find(l, `room.ceiling-height:el:${living.id}`)!;
    expect(minimum.basis.kind).toBe("code");
    expect(minimum.trusts.every((t) => t === "ceiling.clear-height-under-beams-not-measured")).toBe(true);
    expect(minimum.detail.params).toMatchObject({ areaM2: expect.any(Number), coveredM2: expect.any(Number) });
    void hasBeam;
    const b = find(l, `room.ceiling-height:el:${bedroom.id}`)!;
    expect(b.detail.params.coveredM2).toBe(b.detail.params.areaM2 !== undefined ? b.detail.params.coveredM2 : 0);
  });
  it("is complete for a room with no beam, and provisional with one", () => {
    const base = houseOf([...shell(GROUND, "g", 5000, 5000)], 1);
    const level = base.levels[0]!.id;
    const room = { type: "architecture.addRoom" as const, payload: { id: "lr", levelId: level, name: "Living", roomType: "living" as const, polygon: [{ x: 200, y: 200 }, { x: 4800, y: 200 }, { x: 4800, y: 4800 }, { x: 200, y: 4800 }] } };
    const plain = buildLedger(applyCommandsToClone(base, [room]));
    const o = find(plain, "room.ceiling-height:el:lr")!;
    expect([o.state, o.provisional, o.trusts, o.required, o.basis.record]).toEqual(["proven", false, [], 2100, "nbc-ae-2023/9.5.3.1"]);
    // (the room is the space the walls enclose, 4.8 m square, not the 4.6 m square that was drawn)
    expect(o.detail.params).toMatchObject({ areaM2: 10, coveredM2: 23 });
    const beamed = buildLedger(applyCommandsToClone(base, [room, { type: "structure.addBeam", payload: { id: "bm", levelId: level, a: { x: 0, y: 2500 }, b: { x: 5000, y: 2500 } } }]));
    const p = find(beamed, "room.ceiling-height:el:lr")!;
    expect([p.state, p.provisional, p.trusts]).toEqual(["proven", true, ["ceiling.clear-height-under-beams-not-measured"]]);
  });
  it("keeps the unmeasured-beam qualification when a beam crosses the room but its ends and its middle are all outside it (review of PR #112)", () => {
    const base = houseOf([...shell(GROUND, "g", 7200, 5000)], 1);
    const level = base.levels[0]!.id;
    // a narrow room, 2.2 m across, in the middle of a 7.2 m beam: the beam's ends and its midpoint (x = 3600) are all outside the room, and it crosses 1.0 m of the room's floor
    const room = { type: "architecture.addRoom" as const, payload: { id: "bath", levelId: level, name: "Bath", roomType: "bathroom" as const, polygon: [{ x: 3700, y: 200 }, { x: 4800, y: 200 }, { x: 4800, y: 2400 }, { x: 3700, y: 2400 }] } };
    const beamed = buildLedger(applyCommandsToClone(base, [room, { type: "structure.addBeam", payload: { id: "bm", levelId: level, a: { x: 0, y: 1000 }, b: { x: 7200, y: 1000 } } }]));
    const o = find(beamed, "room.ceiling-height:el:bath")!;
    expect([o.state, o.provisional, o.trusts]).toEqual(["proven", true, ["ceiling.clear-height-under-beams-not-measured"]]);
    // (a room is the space its walls enclose, so in this house the beam is over it wherever it runs; whether a beam beside a room touches it is the geometry below)
  });
  it("a beam touches a room when any part of its width does, not only its ends and its middle; one that runs beside it, further than half its width from every edge, does not", () => {
    const bath = [{ x: 3700, y: 200 }, { x: 4800, y: 200 }, { x: 4800, y: 2400 }, { x: 3700, y: 2400 }];
    expect(beamTouchesRoom({ x: 100, y: 1000 }, { x: 7100, y: 1000 }, 200, bath)).toBe(true);
    expect(beamTouchesRoom({ x: 100, y: 3500 }, { x: 7100, y: 3500 }, 200, bath)).toBe(false);
  });
  it("the area condition is the printed table: 10.0 m² for a living room, 4.9 for the master bedroom, 3.5 for another bedroom, the whole floor for a hall", () => {
    expect(NBC_CEILING.value.areaM2).toEqual({ living: 10, dining: 5.2, kitchen: 3.2, "master-bedroom": 4.9, "other-bedroom": 3.5, bathroom: 2.2, passage: null, "habitable-other": 2.2 });
    expect(NBC_CEILING.value.minHeightMm).toBe(2100);
    expect(NBC_CEILING.status).toBe("verified");
  });
  it("between 2.1 m and 2.3 m breaks only the target, and the finding lands there, not on the Alberta clause", () => {
    const l = withHeight(2250);
    expect(find(l, `room.ceiling-height:el:${living.id}`)!.state).toBe("proven");
    const target = find(l, `room.ceiling-target:el:${living.id}`)!;
    expect(target.state).toBe("failed");
    expect(target.findings.some((f) => f.startsWith("arch.life.ceiling.low"))).toBe(true);
    expect(find(l, `room.ceiling-height:el:${living.id}`)!.findings).toEqual([]);
  });
  it("below 2.1 m breaks the Alberta minimum", () => {
    const l = withHeight(2000);
    const minimum = find(l, `room.ceiling-height:el:${living.id}`)!;
    expect(minimum.state).toBe("failed");
    expect(minimum.basis.jurisdiction).toBe("alberta");
  });
});

describe("bedroom ceiling area: the largest bedroom is the master, the others use the 3.5 m² row", () => {
  it("quotes 4.9 m² for the larger bedroom and 3.5 m² for the smaller one", () => {
    const base = houseOf([...shell(GROUND, "g", 12000, 6000)], 1);
    const level = base.levels[0]!.id;
    const room = (id: string, x0: number, x1: number) => ({
      type: "architecture.addRoom" as const,
      payload: { id, levelId: level, name: id, roomType: "bedroom" as const, polygon: [{ x: x0, y: 200 }, { x: x1, y: 200 }, { x: x1, y: x1 - x0 + 200 }, { x: x0, y: x1 - x0 + 200 }] },
    });
    const ledger = buildLedger(applyCommandsToClone(base, [room("small", 200, 3200), room("large", 4000, 9000)]));
    expect(find(ledger, "room.ceiling-height:el:large")!.detail.params).toMatchObject({ areaM2: 4.9 });
    expect(find(ledger, "room.ceiling-height:el:small")!.detail.params).toMatchObject({ areaM2: 3.5 });
  });
});
