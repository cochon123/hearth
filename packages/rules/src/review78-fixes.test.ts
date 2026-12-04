import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { isRoom } from "@hearth/engine/src/core/model/guards";
import { GROUND, UPPER, houseOf, rectPoly, roof, shell, wall } from "@hearth/engine/src/core/structure/test-fixtures";
import { isElectricalDevice } from "@hearth/engine/src/systems/electrical/elements";
import { isFurnishing } from "@hearth/engine/src/systems/furnishings/elements";
import { isPlumbingFixture, isPlumbingRun } from "@hearth/engine/src/systems/plumbing/elements";
import { drainNetwork } from "@hearth/engine/src/systems/plumbing/network";
import { describe, expect, it, vi } from "vitest";
import { sampleHouses } from "./defects/houses";
import { diffLedgers } from "./diff";
import { buildLedger } from "./ledger";
import type { Ledger, Obligation } from "./types";
import { describeDiff, describeLedger, describeObligation } from "@hearth/words/ledger";

vi.setConfig({ testTimeout: 60_000 });

const [willowEntry, nasEntry] = sampleHouses();
const willow = willowEntry!.house;
const nas = nasEntry!.house;
const remove = (id: string): Command => ({ type: "element.remove", payload: { id } });
const update = (id: string, patch: Record<string, unknown>): Command => ({ type: "element.update", payload: { id, patch } });
const find = (l: Ledger, id: string): Obligation => l.obligations.find((o) => o.id === id)!;
const willowLedger = buildLedger(willow);

describe("1. a duty moves only with verified lineage", () => {
  it("does not let two windows on the same wall stand in for a door's missing fit duty", () => {
    const door = find(willowLedger, "opening.fit:el:gf_door_front");
    const after: Ledger = { ...willowLedger, obligations: willowLedger.obligations.filter((o) => o.id !== door.id), ready: true };
    const diff = diffLedgers(willowLedger, after);
    expect(diff.removed.map((r) => r.code)).toEqual(["dropped-without-proof"]);
    expect(diff.removed[0]!.movedTo).toEqual([]);
    expect(diff.readyAfterLedger).toBe(true);
    expect(diff.readyAfter).toBe(false);
  });
  it("still calls a deleted door's own debts removed with it", () => {
    const diff = diffLedgers(willowLedger, buildLedger(applyCommandsToClone(willow, [remove("gf_door_front")])));
    expect(diff.removed.length).toBeGreaterThan(0);
    expect(diff.removed.every((r) => r.code === "owner-removed" && r.obligation.elementIds[0] === "gf_door_front")).toBe(true);
  });
  it("does not call a debt removed when only the wall it leans on is gone and its owner is still there", () => {
    const door = find(willowLedger, "opening.fit:el:gf_door_front");
    const withoutWall = structuredClone(willowLedger);
    delete withoutWall.facts.elements["gf_ext_s"];
    withoutWall.obligations = withoutWall.obligations.filter((o) => o.id !== door.id);
    const wallId = door.elementIds[1]!;
    delete withoutWall.facts.elements[wallId];
    expect(diffLedgers(willowLedger, withoutWall).removed.find((r) => r.obligation.id === door.id)!.code).toBe("dropped-without-proof");
  });
  it("lets a regrouped wall line take its duty only when every surviving wall stands in the new line on the same storey", () => {
    const bracing = willowLedger.obligations.find((o) => o.kind === "structure.lateral-bracing" && o.elementIds.length >= 1)!;
    const clone = (elementIds: string[], levelId: string | null) => {
      const l = structuredClone(willowLedger);
      l.obligations = l.obligations.filter((o) => o.id !== bracing.id);
      l.obligations.push({ ...structuredClone(bracing), id: "structure.lateral-bracing:regrouped", elementIds, levelId });
      return diffLedgers(willowLedger, l).removed.find((r) => r.obligation.id === bracing.id)!;
    };
    expect(clone([...bracing.elementIds, "extra_wall_not_in_facts"], bracing.levelId).code).toBe("duty-moved");
    expect(clone([...bracing.elementIds], "another_storey").code).toBe("dropped-without-proof");
    if (bracing.elementIds.length > 1) expect(clone([bracing.elementIds[0]!], bracing.levelId).code).toBe("dropped-without-proof");
  });
});

describe("2. a furnished bedroom keeps its duties when it is only renamed", () => {
  const bedroom = Object.values(willow.elements).filter(isRoom).find((r) => r.roomType === "bedroom" && Object.values(willow.elements).some((e) => isFurnishing(e) && e.objectType.startsWith("bed-") && e.levelId === r.levelId))!;
  it("keeps egress, smoke alarm, access, daylight and ceiling height owed, and retires nothing", () => {
    const after = buildLedger(applyCommandsToClone(willow, [update(bedroom.id, { roomType: "closet" })]));
    const diff = diffLedgers(willowLedger, after);
    expect(diff.removed.filter((r) => r.obligation.elementIds.includes(bedroom.id))).toEqual([]);
    for (const kind of ["room.egress", "electrical.smoke-alarm", "room.way-in", "room.daylight", "room.ceiling-height"] as const) {
      expect(after.obligations.some((o) => o.kind === kind && o.elementIds.includes(bedroom.id)), kind).toBe(true);
    }
  });
  it("still retires them, by type, once the bed is gone", () => {
    const beds = Object.values(willow.elements).filter((e) => isFurnishing(e) && e.objectType.startsWith("bed-") && e.levelId === bedroom.levelId).map((e) => e.id);
    const after = buildLedger(applyCommandsToClone(willow, [...beds.map(remove), update(bedroom.id, { roomType: "closet" })]));
    const diff = diffLedgers(willowLedger, after);
    const egress = diff.removed.find((r) => r.obligation.kind === "room.egress" && r.obligation.elementIds.includes(bedroom.id));
    expect(egress?.code).toBe("no-longer-owed-by-type");
  });
});

describe("3. sizing proofs use the catalogue's demand, not the numbers typed on a fixture", () => {
  it("is unchanged by zeroing the typed demand of every fixture", () => {
    const fixtures = Object.values(willow.elements).filter(isPlumbingFixture);
    const zeroed = applyCommandsToClone(willow, fixtures.map((f) => update(f.id, { dfu: 0, sfu: 0 })));
    const sizes = (l: Ledger) => l.obligations.filter((o) => ["plumbing.drain-size", "plumbing.supply-size", "plumbing.supply-hot", "plumbing.supply-cold"].includes(o.kind)).map((o) => [o.id, o.state, o.required]);
    expect(sizes(buildLedger(zeroed))).toEqual(sizes(willowLedger));
  });
  it("fails a narrowed drain even when the typed demand says nothing flows through it", () => {
    const fixtures = Object.values(willow.elements).filter(isPlumbingFixture);
    const runs = Object.values(willow.elements).filter(isPlumbingRun).filter((r) => r.runType === "drain");
    const edited = applyCommandsToClone(willow, [...fixtures.map((f) => update(f.id, { dfu: 0 })), ...runs.map((r) => update(r.id, { diameterMm: 38 }))]);
    const sizes = buildLedger(edited).obligations.filter((o) => o.kind === "plumbing.drain-size");
    expect(sizes.some((o) => o.state === "failed")).toBe(true);
    expect(sizes.filter((o) => o.state === "proven" && !o.provisional && o.measured === 38 && (o.required as number) > 38)).toEqual([]);
  });
});

describe("5. receptacle coverage counts only eligible outlets and complete boundaries", () => {
  it("fails measured coverage when every receptacle is mounted at 2 000 mm", () => {
    const high = applyCommandsToClone(nas, Object.values(nas.elements).filter(isElectricalDevice).filter((d) => d.deviceType.includes("receptacle")).map((d) => update(d.id, { mountHeightMm: 2000 })));
    const before = buildLedger(nas).obligations.filter((o) => o.kind === "electrical.receptacle-coverage" && o.state === "proven" && o.trusts.length === 0);
    expect(before.length).toBeGreaterThan(0);
    const after = buildLedger(high);
    for (const o of before) {
      const measured = find(after, o.id);
      if (measured.measured === null) continue; // Kitchens use their own duty.
      expect(measured.state, o.id).toBe("failed");
      expect(measured.measured, o.id).toBeGreaterThan(0);
    }
    expect(after.obligations.some((o) => before.some((b) => b.id === o.id) && o.kind === "electrical.receptacle-coverage" && o.state === "failed")).toBe(true);
  });
  it("owes a drawn room that could not be kept as an enclosed space", () => {
    const house = houseOf([...shell(GROUND, "g", 4000, 4000)], 1);
    const level = house.levels[0]!.id;
    const withRoom = applyCommandsToClone(house, [
      { type: "architecture.addRoom", payload: { id: "far_bedroom", levelId: level, name: "Bedroom", roomType: "bedroom", polygon: [{ x: 20000, y: 20000 }, { x: 24000, y: 20000 }, { x: 24000, y: 24000 }, { x: 20000, y: 24000 }] } },
      { type: "electrical.addPanel", payload: { id: "panel", levelId: level, position: { x: 100, y: 100 } } } as Command,
    ]);
    const ledger = buildLedger(withRoom);
    expect(ledger.obligations.some((o) => o.id === "electrical.receptacle-coverage:el:far_bedroom")).toBe(false);
    const o = find(ledger, "house.element-kept:el:far_bedroom");
    expect(o.state).toBe("failed");
    expect(o.detail.params.lossEvidence).toContain("room.no-face");
  });
});

describe("6. a vent proof checks the trap arm's fall and claims no distance it did not measure", () => {
  const lav = Object.values(willow.elements).filter(isPlumbingFixture).find((f) => f.fixtureType === "lavatory" && f.levelId === willow.levels.slice().sort((a, b) => a.elevationMm - b.elevationMm)[0]!.id)!;
  const armRuns = drainNetwork(willow).fixtures.get(lav.id)!.path;
  it("fails a trap arm that falls more than its own diameter", () => {
    const steep = applyCommandsToClone(willow, armRuns.map((id) => update(id, { slopePercent: 4 })));
    const v = find(buildLedger(steep), `plumbing.vent:el:${lav.id}`);
    expect(v.state === "proven" && !v.provisional).toBe(false);
  });
  it("leaves a vent pipe's proof provisional with no distance", () => {
    const own = willowLedger.obligations.filter((o) => o.kind === "plumbing.vent" && o.trusts.includes("vent.distance-unmeasured"));
    expect(own.length).toBeGreaterThan(0);
    for (const o of own) expect([o.measured, o.required, o.provisional]).toEqual([null, null, true]);
  });
});

describe("7. drain connection and own drains are separate debts, and no proof states a false comparison", () => {
  it("proves the washing machine's route without a capacity table, and counts its own drains at most one", () => {
    const washer = Object.values(willow.elements).filter(isPlumbingFixture).find((f) => f.fixtureType === "washing-machine");
    if (!washer) return;
    const route = find(willowLedger, `plumbing.drain-path:el:${washer.id}`);
    expect([route.state, route.measured, route.required, route.unit]).toEqual(["proven", 1, 1, "yes-no"]);
    expect(route.basis.kind).not.toBe("code");
    const own = find(willowLedger, `plumbing.drain-own-count:el:${washer.id}`);
    expect([own.test, own.required]).toEqual(["at-most", 1]);
    expect(own.measured as number).toBeLessThanOrEqual(1);
  });
  it("never proves a result whose stated numbers fail their own test", () => {
    for (const l of [willowLedger, buildLedger(nas)]) {
      for (const o of l.obligations.filter((x) => x.state === "proven" && typeof x.measured === "number" && typeof x.required === "number")) {
        const slack = o.unit === "mm" ? 0.5 : 1e-6;
        const m = o.measured as number;
        const holds = o.test === "at-least" ? m >= (o.required as number) - slack : o.test === "at-most" ? m <= (o.required as number) + slack : o.test === "equals" ? o.measured === o.required : true;
        expect(holds, `${o.id}: ${o.measured} ${o.test} ${o.required}`).toBe(true);
      }
    }
  });
  it("cites no sizing table for connection", () => {
    for (const o of willowLedger.obligations.filter((x) => x.kind === "plumbing.drain-path")) expect(o.basis.source ?? "").not.toContain("710.1");
  });
});

describe("8. the removed wall's load transfer is not asserted beyond what the plan demands", () => {
  const house = houseOf([
    ...shell(GROUND, "g", 10000, 10000),
    ...shell(UPPER, "u", 10000, 10000),
    wall("target", UPPER, { x: 0, y: 5000 }, { x: 10000, y: 5000 }, "internal", true),
    wall("replacement", UPPER, { x: 0, y: 6000 }, { x: 10000, y: 6000 }, "internal", false),
    wall("below_replacement", GROUND, { x: 0, y: 6000 }, { x: 10000, y: 6000 }, "internal", true),
    wall("unrelated", GROUND, { x: 0, y: 1000 }, { x: 10000, y: 1000 }, "internal", false),
    roof("roof", UPPER, rectPoly(0, 0, 10000, 10000), "gable"),
  ]);
  it("lists the walls the plan newly needs on that storey, and not a wall that merely got a flag", () => {
    const flagged = applyCommandsToClone(house, [remove("target"), { type: "structure.setLoadBearing", payload: { wallId: "unrelated", isLoadBearing: true } }]);
    // (a wall carries by what rests on it, and the building says the roof rests on the wall at y=6000 already; the premise of the case, that the wall at y=5000 carried and the other did not, is stated)
    const before = buildLedger(house);
    before.facts.elements.target = { ...before.facts.elements.target!, carries: true };
    before.facts.elements.replacement = { ...before.facts.elements.replacement!, carries: false };
    const diff = diffLedgers(before, buildLedger(flagged));
    const gone = diff.removed.filter((r) => r.obligation.elementIds.includes("target"));
    expect(gone.length).toBeGreaterThan(0);
    for (const r of gone) {
      expect(r.newlyNeeded).toContain("replacement");
      expect(r.newlyNeeded).not.toContain("unrelated");
    }
    const text = describeDiff(diff).join("\n");
    expect(text).toContain("the plan now needs replacement");
    expect(text).not.toContain("weight now carried");
  });
});

describe("No proof rests on a US clause any more; a Canadian proof says whose rule it is", () => {
  const nasLedger = buildLedger(nas);
  it("has no proof on a US clause in either sample house", () => {
    for (const l of [willowLedger, nasLedger]) {
      expect(l.summary.provenUs).toBe(0);
      expect(l.obligations.filter((o) => o.basis.jurisdiction === "us")).toEqual([]);
    }
  });
  it("counts proofs on a verified Canadian record apart from provisional ones", () => {
    const s = willowLedger.summary;
    const verified = willowLedger.obligations.filter((o) => o.state === "proven" && !o.provisional);
    expect(verified.length).toBeGreaterThan(0);
    expect(s.proven).toBe(verified.length);
    expect(verified.every((o) => o.basis.kind === "code" && (o.basis.jurisdiction === "alberta" || o.basis.jurisdiction === "canada") && !!o.basis.record)).toBe(true);
    expect(s.proven + s.provenUs + s.provisional + s.failed + s.needsInput).toBe(s.total);
  });
  it("names the edition and clause in the command-line text for each proof", () => {
    const text = describeLedger(willowLedger).join("\n");
    expect(text).toContain("verified Canadian rule record");
    const lines = willowLedger.obligations.filter((o) => o.state === "proven" && !o.provisional).flatMap((o) => describeObligation(o)).join("\n");
    expect(lines).toContain("National Plumbing Code of Canada 2020");
    expect(lines).toContain("National Building Code – 2023 Alberta Edition");
  });
});
