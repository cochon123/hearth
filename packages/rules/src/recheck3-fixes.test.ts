import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { GROUND, UPPER, houseOf, rectPoly, roof, shell, wall } from "@hearth/engine/src/core/structure/test-fixtures";
import { describe, expect, it, vi } from "vitest";
import { sampleHouses } from "./defects/houses";
import { DEFECTS } from "./defects/library";
import { judge } from "./defects/run";
import { supportedBy } from "./defects/supports";
import { sweepBearingWalls } from "./defects/sweep";
import { carryingWallIds } from "./context";
import { buildLedger } from "./ledger";

vi.setConfig({ testTimeout: 60_000 });

const [willowEntry, nasEntry] = sampleHouses();
const willow = willowEntry!.house;
const nas = nasEntry!.house;

describe("1. a wall the plan newly demands is not something the removed wall held up", () => {
  // A 10 m square house. Removing the upper wall at y=5000 makes the plan demand the unmarked wall at y=6000, which stands on a bearing wall below.
  const house = houseOf([
    ...shell(GROUND, "g", 10000, 10000),
    ...shell(UPPER, "u", 10000, 10000),
    wall("target", UPPER, { x: 0, y: 5000 }, { x: 10000, y: 5000 }, "internal", true),
    wall("replacement", UPPER, { x: 0, y: 6000 }, { x: 10000, y: 6000 }, "internal", false),
    wall("below_replacement", GROUND, { x: 0, y: 6000 }, { x: 10000, y: 6000 }, "internal", true),
    roof("roof", UPPER, rectPoly(0, 0, 10000, 10000), "gable"),
  ]);
  const removal = [{ type: "element.remove" as const, payload: { id: "target" } }];

  it("does not list the promoted wall among what rests on the target", () => {
    expect(supportedBy(house, removal, "target")).not.toContain("replacement");
  });
  it("does not believe the mark: the wall the building finds carrying nothing is not swept, and the roof still passes when it goes", () => {
    // The wall at y=5000 is marked as load-bearing, and the building says the roof rests on the wall at y=6000: the mark is not believed, so the removal is no removal of a carrying wall.
    expect([...carryingWallIds(house)]).toEqual(expect.arrayContaining(["replacement", "below_replacement"]));
    expect(carryingWallIds(house).has("target")).toBe(false);
    const row = sweepBearingWalls("repro", house, buildLedger(house), ["target"]).find((r) => r.action === "removed")!;
    expect(row.walls).toBe(0);
    const after = buildLedger(applyCommandsToClone(house, removal));
    expect(after.obligations.find((o) => o.id === "structure.roof-span:el:roof")!.state).toBe("proven");
    expect(row.ledgerNoticed).toBe(0);
  });
  it("catches the removal of a wall through what rests on it", () => {
    const before = buildLedger(nas);
    const row = sweepBearingWalls("nas", nas, before, ["up_stair_hall"]).find((r) => r.action === "removed")!;
    expect(row.ledgerNoticed).toBe(1);
  });
});

describe("2. a finding is attributed by the elements it names, not by its dotted id", () => {
  const house = applyCommandsToClone(willow, [{ type: "structure.addBeam", payload: { id: "arch", levelId: willow.levels[0]!.id, a: { x: 100000, y: 100000 }, b: { x: 101000, y: 100000 } } }]);
  const before = buildLedger(house);
  const actual = DEFECTS.find((d) => d.id === "beam-through-duct")!.plan(house, before)!;
  const after = buildLedger(applyCommandsToClone(house, actual.commands));
  const try_ = (name: string) => judge(before, after, { ...actual, what: name, expect: { kinds: ["clearance.service-structure"], findingMentions: [name] } });

  it("gives no credit to an unrelated beam called arch, or to a word from the finding's id", () => {
    for (const name of ["arch", "spatial", "mep-structure", "unrelated"]) expect(try_(name).caughtBy, name).toEqual([]);
  });
  it("still credits the beam the defect really added, from the finding's own elements", () => {
    expect(try_("defect_beam_through_duct").caughtBy.length).toBeGreaterThan(0);
  });
  it("carries the elements each finding named", () => {
    const o = after.obligations.find((x) => x.kind === "clearance.service-structure" && x.findings.some((f) => f.includes("defect_beam_through_duct")))!;
    const f = o.findings.find((x) => x.includes("defect_beam_through_duct"))!;
    expect(o.findingElements[f]).toContain("defect_beam_through_duct");
    expect(o.findingElements[f]).not.toContain("arch");
  });
});

