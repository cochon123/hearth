/**
 * What the importer leaves out of a house must not make it read better (review of #187), and the ledger names one thing by one id from the facts it remembers to the words the person is shown.
 *
 * Every test here was written to fail on the ledger of 01f1b36b: it owed nothing for an opening the importer dropped, looked a debt's owner up in the drawing's ids where the debt is in the building's,
 * named a run of two walls by two ids, and planned a stair's landings from the drawing alone.
 */
import { describe, expect, it } from "vitest";
import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { GROUND, doorOn, houseOf, room, shell, wall, windowOn } from "@hearth/engine/src/core/structure/test-fixtures";
import type { WallElement } from "@hearth/engine/src/core/model/elements";
import { CHECK_MAP, buildLedger, diffLedgers, type Ledger } from "@hearth/rules";
import { compile } from "@hearth/compiler";
import { SLICE_HOUSES, loadDoc } from "@hearth/compiler/testing";
import { sourceOf } from "./index";
import { ledgerFactsOf } from "./ledger-facts";

const asWall = (e: unknown) => e as WallElement;

describe("what the importer leaves out is owed", () => {
  // An east wall of 6 m with two windows and a door drawn through the second window: as drawn the wall is 83% openings (not met); the importer drops what overlaps, and what is left is 67%.
  const east = asWall(shell(GROUND, "g", 10000, 6000).find((w) => w.id === "g_e"));
  const crowded = () =>
    houseOf([
      ...shell(GROUND, "g", 10000, 6000).filter((w) => w.id !== "g_e"),
      east,
      windowOn("win_a", east, 300, 2000),
      windowOn("win_b", east, 2700, 2000),
      doorOn("door_through_win_b", east, 3000, 1000),
      room("r_all", GROUND, "living", 0, 0, 10000, 6000),
    ], 1);

  it("fails a door drawn through a window, owned by the door, saying in plain words what was left out and why", () => {
    const house = crowded();
    const source = sourceOf(house)!;
    const dropped = source.losses!.filter((l) => l.code === "opening.dropped").map((l) => l.at);
    expect(dropped.length).toBeGreaterThan(0);

    const ledger = buildLedger(house);
    for (const at of dropped) {
      const id = at.slice("elements/".length);
      const owed = ledger.obligations.find((o) => o.id === `house.element-kept:el:${id}`);
      expect(owed, id).toBeDefined();
      expect(owed!.state).toBe("failed");
      expect(owed!.elementIds).toEqual([id]);
      expect(owed!.satisfy).not.toBeNull();
    }
    // a house that lost something on the way in is not ready
    expect(ledger.ready).toBe(false);
  });

  it("does not let the wall pass for it: the wall reads as it is built, and the openings left out stay owed", () => {
    const ledger = buildLedger(crowded());
    const wallFit = ledger.obligations.find((o) => o.kind === "wall.fit" && o.elementIds.includes("g_e"))!;
    // (the importer's wall is 67% openings, so it is met; that is exactly why the debts of the dropped openings must not go)
    expect(wallFit.state).toBe("proven");
    expect(ledger.obligations.filter((o) => o.kind === "house.element-kept" && o.state === "failed").length).toBeGreaterThan(0);
  });

  it("owes nothing of the kind for a house the importer takes whole", () => {
    // (the room is drawn to the clear space inside the walls: drawn to their centrelines it would be 5% off the space the walls enclose, and the importer says so: `room.polygon-off`, owed)
    const whole = houseOf([...shell(GROUND, "g", 10000, 6000), room("r_all", GROUND, "living", 100, 100, 9900, 5900)], 1);
    expect(sourceOf(whole)!.losses!.filter((l) => l.code === "opening.dropped")).toEqual([]);
    expect(buildLedger(whole).obligations.filter((o) => o.kind === "house.element-kept")).toEqual([]);
  });

  it("says, when the piece is drawn right, that it is no longer owed because the house holds it now", () => {
    const before = buildLedger(crowded());
    const fixed = applyCommandsToClone(crowded(), [{ type: "element.update", payload: { id: "door_through_win_b", patch: { offsetMm: 5200, widthMm: 900 } } }]);
    const after = buildLedger(fixed);
    const gone = diffLedgers(before, after).removed.filter((r) => r.obligation.kind === "house.element-kept");
    expect(gone.every((r) => r.code === "now-kept" || r.code === "owner-removed")).toBe(true);
    expect(diffLedgers(before, after).droppedWithoutProof.filter((r) => r.obligation.kind === "house.element-kept")).toEqual([]);
  });
});

describe("one id for one thing", () => {
  /** A ledger the way `after` would be if a debt simply vanished. */
  const without = (ledger: Ledger, id: string): Ledger => ({ ...ledger, obligations: ledger.obligations.filter((o) => o.id !== id) });

  it("looks a debt's owner up in the building's id: a debt that vanishes from a wall whose id the importer rewrote is dropped without proof", () => {
    // the importer keeps no capital and no leading digit: `000_brace` is `w000_brace` in the building
    const house = houseOf([
      ...shell(GROUND, "g", 10000, 6000),
      wall("000_brace", GROUND, { x: 0, y: 3000 }, { x: 10000, y: 3000 }, "internal", true),
      room("r_all", GROUND, "living", 0, 0, 10000, 6000),
    ], 1);
    const ledger = buildLedger(house);
    const debts = ledger.obligations.filter((o) => o.elementIds.some((e) => e.includes("000_brace")));
    expect(debts.map((o) => o.id)).not.toEqual([]);
    expect(debts.flatMap((o) => o.elementIds).filter((e) => e === "000_brace")).toEqual([]);
    const debt = debts.find((o) => o.id === `${o.kind}:el:w000_brace`);
    expect(debt, `the debt is in the building's id (${debts.map((o) => o.id).join(", ")})`).toBeDefined();
    // the facts the ledger remembers are in the same ids
    expect(ledger.facts.elements["w000_brace"]).toBeDefined();
    expect(ledger.facts.elements["000_brace"]).toBeUndefined();
    const diff = diffLedgers(ledger, without(ledger, debt!.id));
    expect(diff.removed.find((r) => r.obligation.id === debt!.id)?.code).toBe("dropped-without-proof");
    expect(diff.droppedWithoutProof.map((r) => r.obligation.id)).toContain(debt!.id);
    expect(diff.readyAfter).toBe(false);
  });

  it("explains a retyped room whose id was rewritten as no longer owing, not as taken away", () => {
    const house = houseOf([...shell(GROUND, "g", 10000, 6000), room("Kitchen", GROUND, "kitchen", 0, 0, 10000, 6000)], 1);
    const before = buildLedger(house);
    const owedBefore = before.obligations.filter((o) => o.elementIds.includes("kitchen"));
    expect(owedBefore.length).toBeGreaterThan(0);
    const after = buildLedger(applyCommandsToClone(house, [{ type: "element.update", payload: { id: "Kitchen", patch: { roomType: "closet" } } }]));
    const diff = diffLedgers(before, after);
    const retired = diff.removed.filter((r) => r.obligation.elementIds.includes("kitchen"));
    expect(retired.length).toBeGreaterThan(0);
    expect(retired.map((r) => r.code).filter((c) => c === "owner-removed")).toEqual([]);
    expect(retired.every((r) => r.code === "no-longer-owed-by-type")).toBe(true);
  });

  it("names a run of two walls by one id, the run's, everywhere: nothing is owed in the other wall's id", () => {
    // two walls end to end on one line are one wall of the building
    const house = houseOf([
      wall("w_b", GROUND, { x: 5000, y: 0 }, { x: 10000, y: 0 }, "external", true),
      wall("w_a", GROUND, { x: 0, y: 0 }, { x: 5000, y: 0 }, "external", true),
      wall("w_e", GROUND, { x: 10000, y: 0 }, { x: 10000, y: 6000 }, "external", true),
      wall("w_s", GROUND, { x: 10000, y: 6000 }, { x: 0, y: 6000 }, "external", true),
      wall("w_w", GROUND, { x: 0, y: 6000 }, { x: 0, y: 0 }, "external", true),
      room("r_all", GROUND, "living", 0, 0, 10000, 6000),
    ], 1);
    const ledger = buildLedger(house);
    const building = compile(sourceOf(house)!.doc);
    const run = [...ledgerFactsOf(building).walls.values()].find((r) => r.pieces.length >= 1 && r.pieces.some((p) => p === "w_a") && r.pieces.some((p) => p === "w_b"));
    expect(run, "the two walls are one run").toBeDefined();
    const other = run!.id === "w_a" ? "w_b" : "w_a";
    expect(ledger.obligations.some((o) => o.elementIds.includes(run!.id) && o.kind === "wall.fit")).toBe(true);
    expect(ledger.obligations.filter((o) => o.elementIds.includes(other)).map((o) => o.id)).toEqual([]);
    expect(ledger.facts.elements[other]).toBeUndefined();
    expect(ledger.facts.elements[run!.id]).toBeDefined();
  });
});

describe("the stair's landings are measured on the stair the building laid", () => {
  for (const name of SLICE_HOUSES) {
    const doc = loadDoc(name);
    const facts = ledgerFactsOf(compile(doc));
    const stairs = [...facts.rooms.values()].filter((r) => r.stair);
    if (stairs.length === 0) continue;
    it(`${name}: every stair the building planned has the floor at its foot and top measured`, () => {
      for (const r of stairs) {
        expect(r.stair!.footMm, r.id).toBeGreaterThanOrEqual(0);
        expect(r.stair!.topMm, r.id).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(r.stair!.footMm + r.stair!.topMm), r.id).toBe(true);
      }
    });
  }
});

describe("a finding is routed by the shape's own ids", () => {
  it("looks the finding's element up through the way back, so a renamed drain is read as the drain it is", () => {
    const route = CHECK_MAP["plumbing.run.slope.range"]!.route!;
    const model = houseOf([{ id: "Drain", kind: "plumbing.run", levelId: GROUND, slopePercent: 0.5, diameterMm: 75 } as never], 1);
    const issue = { id: "x", systemId: "plumbing", code: "plumbing.run.slope.range", severity: "error", message: "", elementIds: ["drain"] } as never;
    // in the building the drain is `drain` (no capitals); in the shape it is `Drain`
    expect(route(issue, model, (id) => (id === "drain" ? "Drain" : id))).toEqual(["plumbing.drain-fall"]);
    // without the way back the run is not found and the finding is spread over both bounds
    expect(route(issue, model, (id) => id)).toEqual(["plumbing.drain-fall", "plumbing.drain-fall-limit"]);
  });
});

describe("what the importer redefines is owed too", () => {
  it("owes a room drawn to the centrelines of its walls: the house takes the space the walls enclose, and says so", () => {
    const drawn = houseOf([...shell(GROUND, "g", 10000, 6000), room("r_all", GROUND, "living", 0, 0, 10000, 6000)], 1);
    const owed = buildLedger(drawn).obligations.filter((o) => o.kind === "house.element-kept");
    expect(owed.map((o) => [o.id, o.state, o.detail.params.loss])).toEqual([["house.element-kept:el:r_all", "failed", "room.polygon-off"]]);
  });
});
