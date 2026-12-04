import type { PlumbingRunElement } from "@hearth/engine/src/systems/plumbing/elements";
import type { DrainNetwork, DrainRunInfo, FixtureDrainInfo, FixtureFact } from "@hearth/engine/src/systems/plumbing/analysis";
import { describe, expect, it } from "vitest";
import type { Plumbing } from "./measures";

const { ventOf } = await import("./measures");

const run = (id: string, slope: number | undefined, length: number): PlumbingRunElement => ({
  id,
  kind: "plumbing.run",
  systemId: "plumbing",
  levelId: "L",
  runType: "drain",
  points: [{ x: 0, y: 0 }, { x: length, y: 0 }],
  diameterMm: 50,
  material: "PVC",
  slopePercent: slope,
  elevationMm: -120,
});
const runInfo = (r: PlumbingRunElement, length: number, outlet: DrainRunInfo["outlet"]): DrainRunInfo => ({
  run: r, points: r.points, lengthMm: length, reversed: false,
  source: { kind: "none" } as DrainRunInfo["source"], outlet, reaches: { kind: "stack", id: "st" },
  dfu: 1, toilets: 0, fixtureIds: [], building: false, fallToOutletMm: 0,
});
const lav = { id: "lav", kind: "plumbing.fixture", systemId: "plumbing", levelId: "L", fixtureType: "lavatory", position: { x: 10000, y: 0 }, rotation: 0, dfu: 1, sfu: 1, hot: true, cold: true, heightMm: 800, elevationMm: 0 } as unknown as FixtureFact;

const measure = (slope: number | undefined, arm = 1000) => {
  const shared = run("shared", slope, 11000);
  const net = {
    runs: new Map([["shared", runInfo(shared, 11000, { kind: "stack", id: "st" } as DrainRunInfo["outlet"])]]),
    fixtures: new Map([["lav", { fixture: lav, runIds: [], path: ["shared"], developedMm: arm, reaches: { kind: "stack", id: "st" }, dfu: 1 } as FixtureDrainInfo]]),
    vents: new Map(), groups: [], groupOf: new Map(), stackLoad: new Map(), stackToSewer: new Map(), dishwasherSink: new Map(),
  } as DrainNetwork;
  const plumbing = { ctx: { levels: [], fixtures: [lav], runs: [], stacks: [], outside: () => false }, drain: net, supply: {} as never, publicSewer: false, vent: () => ({ vented: true, via: "stack", trapArmMm: arm, limitMm: 1800, trapDiameterMm: 38 }), fixture: () => lav } as unknown as Plumbing;
  return ventOf(plumbing, lav as unknown as FixtureFact)!;
};

describe("3. the trap arm's fall is counted only from where this trap joins the run", () => {
  it("a lavatory joining an 11 000 mm drain at its 10 000 mm point has a 1 000 mm arm, which falls 20 mm at 2 percent", () => {
    const o = measure(2);
    expect(o.state).toBe("proven");
    expect(o.measured).toBe(1000);
    expect(o.provisional).toBe(false);
  });
  it("fails an arm that really falls more than its diameter: 4 percent over 1 000 mm is 40 mm against 38", () => {
    const o = measure(4);
    expect([o.state, o.measured, o.required, o.basis.record]).toEqual(["failed", 40, 38, "npc-2020/2.5.6.3"]);
  });
  it("does not fail what it cannot establish: portions that do not add up to the arm leave the proof provisional", () => {
    const o = measure(2, 5000);
    expect(o.state).not.toBe("failed");
    expect(o.provisional).toBe(true);
    expect(o.trusts).toContain("vent.arm-fall-unmeasured");
  });
  it("leaves it provisional when a run has no stated fall", () => {
    const o = measure(undefined);
    expect(o.state).not.toBe("failed");
    expect(o.trusts).toContain("vent.arm-fall-unmeasured");
  });
});
