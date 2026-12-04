import type { PlumbingRunElement } from "@hearth/engine/src/systems/plumbing/elements";
import type { DrainNetwork, DrainRunInfo, FixtureFact } from "@hearth/engine/src/systems/plumbing/analysis";
import { describe, expect, it } from "vitest";
import type { Plumbing } from "./measures";
import { NPC_BRANCH_LOAD, NPC_BUILDING_DRAIN, NPC_FIXTURE_LOADS } from "./records";

// A drain network we control, so the load on a branch can be anything: the real network would need a hundred fixtures drawn.
let current: DrainRunInfo | null = null;
const network = (): DrainNetwork =>
  current ? ({ runs: new Map([[current.run.id, current]]), fixtures: new Map(), vents: new Map(), groups: [], groupOf: new Map(), stackLoad: new Map(), stackToSewer: new Map(), dishwasherSink: new Map() } as DrainNetwork) : ({ runs: new Map() } as DrainNetwork);
/** The plumbing the measures read: the fixtures given, the network above, and what the house says of its sewer. */
const plumbing = (fixtures: readonly FixtureFact[], publicSewer = false): Plumbing =>
  ({ ctx: { levels: [], fixtures, runs: [], stacks: [], outside: () => false }, drain: network(), supply: {} as never, publicSewer, vent: () => { throw new Error("no vent here"); }, fixture: (id: string) => fixtures.find((f) => f.id === id) });

const { branchSize, buildingDrainSize, drainRunOf, drainFallOf } = await import("./measures");
const run = (over: Partial<PlumbingRunElement> = {}): PlumbingRunElement => ({
  id: "r", kind: "plumbing.run", systemId: "plumbing", levelId: "L", runType: "drain",
  points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }], diameterMm: 100, material: "PVC", slopePercent: 2, elevationMm: -120, ...over,
});

/** `count` fixtures of one type, all draining through the run. */
const fixtures = (type: string, count: number) => {
  const list: FixtureFact[] = [];
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const id = `${type}${i}`;
    list.push({ id, levelId: "L", fixtureType: type as FixtureFact["fixtureType"], position: { x: 0, y: 0 }, rotation: 0, dfu: 0, sfu: 0, hot: false, cold: false });
    ids.push(id);
  }
  return { list, ids };
};

const info = (r: PlumbingRunElement, ids: string[], over: Partial<DrainRunInfo> = {}): DrainRunInfo => ({
  run: r, points: r.points, lengthMm: 5000, reversed: false,
  source: { kind: "fixture", id: "f" } as DrainRunInfo["source"], outlet: { kind: "sewer", id: "s" } as DrainRunInfo["outlet"], reaches: { kind: "sewer", id: "s" },
  dfu: 0, toilets: 0, fixtureIds: ids, building: false, fallToOutletMm: 0, ...over,
});

const size = (r: PlumbingRunElement, type: string, count: number, over: Partial<DrainRunInfo> = {}) => {
  const { list, ids } = fixtures(type, count);
  current = info(r, ids, over);
  return drainRunOf(plumbing(list), r).size!;
};

describe("sizing follows the National Plumbing Code's tables, not the US ones", () => {
  it("reads the loads of Table 2.4.9.3.: a tank water closet is 4 fixture units, not the 3 the US catalogue has", () => {
    expect(NPC_FIXTURE_LOADS.value.toilet!.units).toBe(4);
    expect(NPC_FIXTURE_LOADS.value.lavatory!.units).toBe(1.5);
    expect(NPC_FIXTURE_LOADS.value["kitchen-sink"]!.units).toBe(1.5);
  });
  it("a branch of NPS 4 carries 180 fixture units (the US table said 160)", () => {
    expect(branchSize(0, 180)).toEqual({ kind: "size", mm: 100 });
    expect(branchSize(0, 181)).toEqual({ kind: "size", mm: 125 });
    expect(branchSize(0, 27)).toEqual({ kind: "size", mm: 75 });
    expect(branchSize(0, 28)).toEqual({ kind: "size", mm: 100 });
  });
  it("a water closet's pipe is at least NPS 3, and a pipe carrying three closets is downstream of the third connection: NPS 4 (2.4.9.2.(2))", () => {
    expect(branchSize(1, 4)).toEqual({ kind: "size", mm: 75 });
    expect(branchSize(2, 8)).toEqual({ kind: "size", mm: 75 });
    expect(branchSize(3, 12)).toEqual({ kind: "size", mm: 100 });
    expect(branchSize(4, 16)).toEqual({ kind: "size", mm: 100 });
    // a single closet's fixture drain stays 75 mm
    expect(branchSize(1, 4).kind === "size" && (branchSize(1, 4) as { mm: number }).mm).toBe(75);
  });
  it("sizes three water closets on one branch at NPS 4, end to end", () => {
    const three = size(run({ diameterMm: 75 }), "toilet", 3, { toilets: 3 });
    expect([three.state, three.required]).toEqual(["failed", 100]);
    const four = size(run({ diameterMm: 100 }), "toilet", 3, { toilets: 3 });
    expect(four.state).toBe("proven");
    const one = size(run({ diameterMm: 75 }), "toilet", 1, { toilets: 1 });
    expect([one.state, one.required]).toEqual(["proven", 75]);
  });
  it.each([701, 1000, 5000])("does not prove a branch carrying %i fixture units: the table stops at NPS 6 (700)", (units) => {
    const s = branchSize(0, units);
    expect(s.kind).toBe("none");
  });
  it("sizes a branch end to end: 7 closets would be past the table's NPS 3; 30 sinks of 1½ FU = 45 units need NPS 4", () => {
    const o = size(run({ diameterMm: 75 }), "kitchen-sink", 30);
    expect(o.state).toBe("failed");
    expect([o.required, o.basis.record]).toEqual([100, "npc-2020/2.4.10.6-B"]);
    const fine = size(run({ diameterMm: 100 }), "kitchen-sink", 30);
    expect([fine.state, fine.provisional, fine.basis.jurisdiction]).toEqual(["proven", false, "canada"]);
  });
  it("marks a load that includes a shower or a floor drain as an assumption, so the proof is provisional", () => {
    const o = size(run({ diameterMm: 100 }), "shower", 2);
    expect(o.state).toBe("proven");
    expect(o.provisional).toBe(true);
    expect(o.trusts).toContain("plumbing.fixture-load-assumed");
  });
  it("does not prove a load past the largest row listed for a branch", () => {
    const o = size(run({ diameterMm: 150 }), "kitchen-sink", 500);
    expect(o.state).toBe("needs-input");
    expect(o.missing.map((m) => m.what)).toContain("plumbing.drain-table-row");
  });
});

describe("a building drain is sized by Table 2.4.10.6.-C at the slope it is drawn with", () => {
  it("has no row at a slope flatter than the table's columns", () => {
    expect(NPC_BUILDING_DRAIN.value.slopes).toEqual([400, 200, 133, 100, 50, 25]);
    expect(buildingDrainSize(run({ slopePercent: 0.1 }), 0, 10).kind).toBe("none");
    expect(buildingDrainSize(run({ slopePercent: undefined }), 0, 10).kind).toBe("none");
  });
  it("sizes from the table alone until the house says its waste goes to the public sewer", () => {
    expect(buildingDrainSize(run({ slopePercent: 2 }), 0, 10)).toEqual({ kind: "size", mm: 75 });
    expect(buildingDrainSize(run({ slopePercent: 2 }), 0, 10, true)).toEqual({ kind: "size", mm: 100 });
    expect(buildingDrainSize(run({ slopePercent: 2 }), 0, 27)).toEqual({ kind: "size", mm: 75 });
    expect(buildingDrainSize(run({ slopePercent: 2 }), 0, 28)).toEqual({ kind: "size", mm: 100 });
  });
  it("gets bigger with load and flatter slope (1 in 100: NPS 4 carries 180, NPS 5 390)", () => {
    expect(buildingDrainSize(run({ slopePercent: 1 }), 0, 180)).toEqual({ kind: "size", mm: 100 });
    expect(buildingDrainSize(run({ slopePercent: 1 }), 0, 181)).toEqual({ kind: "size", mm: 125 });
    expect(buildingDrainSize(run({ slopePercent: 2 }), 0, 240)).toEqual({ kind: "size", mm: 100 });
    expect(buildingDrainSize(run({ slopePercent: 2 }), 0, 241)).toEqual({ kind: "size", mm: 125 });
  });
  it("does not call a 75 mm building drain at 2 % carrying 1.5 fixture units too narrow when the waste's destination is not known", () => {
    const withSite = (waste: "sewer" | "septic" | undefined) => {
      const { list, ids } = fixtures("kitchen-sink", 1);
      const r = run({ id: "r", diameterMm: 75, slopePercent: 2 });
      current = info(r, ids, { building: true });
      return drainRunOf(plumbing(list, waste === "sewer"), r).size!;
    };
    const unknown = withSite(undefined);
    expect([unknown.state, unknown.required, unknown.provisional]).toEqual(["proven", 75, false]);
    expect(withSite("septic").state).toBe("proven");
    const sewer = withSite("sewer");
    expect([sewer.state, sewer.required]).toEqual(["failed", 100]);
  });
  it("does not prove a load past the largest building drain listed", () => {
    expect(buildingDrainSize(run({ slopePercent: 2 }), 0, 100000).kind).toBe("none");
  });
});

describe("drain fall: 1 in 50 up to NPS 3, which is the National Plumbing Code's 2.4.8.1.", () => {
  const fall = (r: PlumbingRunElement, over: Partial<DrainRunInfo> = {}) => {
    const { list, ids } = fixtures("kitchen-sink", 1);
    current = info(r, ids, over);
    return drainFallOf(plumbing(list), r).fall;
  };
  it("asks 2 % of a 75 mm drain, where the US rule asked 1 %", () => {
    const o = fall(run({ diameterMm: 75, slopePercent: 1.5 }));
    expect([o.state, o.required, o.basis.record]).toEqual(["failed", 2, "npc-2020/2.4.8.1"]);
    expect(fall(run({ diameterMm: 75, slopePercent: 2 })).state).toBe("proven");
    expect(fall(run({ diameterMm: 38, slopePercent: 2 })).provisional).toBe(false);
  });
  it("gives a larger branch no clause: its least fall is the engine's own, so the result is provisional", () => {
    const o = fall(run({ diameterMm: 100, slopePercent: 1 }));
    expect(o.state).toBe("proven");
    expect(o.provisional).toBe(true);
    expect(o.basis.kind).toBe("rule-of-thumb");
  });
  it("takes a building drain's least fall from its table column", () => {
    const o = fall(run({ diameterMm: 100, slopePercent: 1 }), { building: true });
    expect(o.basis.record).toBe("npc-2020/2.4.10.6-C");
    expect(o.state).toBe("proven");
  });
});

describe("the branch table is the printed one", () => {
  it("lists NPS 1¼ to 6", () => {
    expect(NPC_BRANCH_LOAD.value.map((r) => [r.mm, r.maxUnits])).toEqual([[32, 2], [38, 3], [50, 6], [75, 27], [100, 180], [125, 390], [150, 700]]);
  });
});
