import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { createEmptyHouse } from "@hearth/engine/src/core/samples/empty";
import type { Command } from "@hearth/engine/src/core/commands/types";
import { analyzeFraming, lateralBracing } from "@hearth/engine/src/core/structure/framing";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { isWall } from "@hearth/engine/src/core/model/guards";
import { isPlumbingRun } from "@hearth/engine/src/systems/plumbing/elements";
import { describe, expect, it, vi } from "vitest";

// Each test builds whole ledgers; the repository-wide five seconds is too short when the machine is busy.
vi.setConfig({ testTimeout: 60_000 });
import { sampleHouses } from "./defects/houses";
import { DEFECTS } from "./defects/library";
import { runDefect } from "./defects/run";
import { supportedBy } from "./defects/supports";
import { sweepBearingWalls } from "./defects/sweep";
import { diffLedgers } from "./diff";
import { buildLedger } from "./ledger";
import type { Ledger, Obligation } from "./types";

const [willowEntry, nasEntry] = sampleHouses();
const willow = willowEntry!.house;
const nas = nasEntry!.house;
const find = (l: Ledger, id: string): Obligation => l.obligations.find((o) => o.id === id)!;
const unmark = (wallId: string): Command[] => [{ type: "structure.setLoadBearing", payload: { wallId, isLoadBearing: false } }];

describe("1. the two drain bounds agree with each other and with the finding", () => {
  const run = Object.values(willow.elements).filter(isPlumbingRun).find((r) => r.runType === "drain" && r.slopePercent != null)!;
  const at = (slope: number) => {
    const house = applyCommandsToClone(willow, [{ type: "element.update", payload: { id: run.id, patch: { slopePercent: slope, diameterMm: 50 } } }]);
    const ledger = buildLedger(house);
    return {
      ledger,
      fall: find(ledger, `plumbing.drain-fall:el:${run.id}`),
      limit: find(ledger, `plumbing.drain-fall-limit:el:${run.id}`),
    };
  };
  const slopeFindings = (o: Obligation) => o.findings.filter((f) => f.startsWith("plumbing.run.slope.range"));

  it("fails the ceiling at 4.25 % and sends the finding to the ceiling, not the minimum", () => {
    const { fall, limit } = at(4.25);
    expect(limit.state).toBe("failed");
    expect(fall.state).toBe("proven");
    expect(slopeFindings(limit)).toHaveLength(1);
    expect(slopeFindings(fall)).toHaveLength(0);
  });
  it("fails only the ceiling at 9 %", () => {
    const { fall, limit } = at(9);
    expect([fall.state, limit.state]).toEqual(["proven", "failed"]);
    expect(slopeFindings(fall)).toHaveLength(0);
  });
  it("fails only the minimum below it, and sends the finding there", () => {
    const { fall, limit } = at(0.5);
    expect([fall.state, limit.state]).toEqual(["failed", "proven"]);
    expect(slopeFindings(fall)).toHaveLength(1);
    expect(slopeFindings(limit)).toHaveLength(0);
  });
  it("compares the unrounded fall, as the engine does", () => {
    expect(at(4.004).limit.state).toBe("failed");
    expect(at(4).limit.state).toBe("proven");
    expect(at(1.996).fall.state).toBe("failed");
    expect(at(2).fall.state).toBe("proven");
  });
});

describe("2. new failure evidence on a debt that already failed is not invisible", () => {
  const defect = DEFECTS.find((d) => d.id === "beam-through-duct")!;
  const before = buildLedger(willow);
  const instance = defect.plan(willow, before)!;
  const after = buildLedger(applyCommandsToClone(willow, instance.commands));

  it("shows the difference as changed, though the state stayed failed", () => {
    const diff = diffLedgers(before, after);
    const stayedFailed = diff.changed.filter((c) => c.before.state === "failed" && c.after.state === "failed" && c.after.findings.length > c.before.findings.length);
    expect(stayedFailed.length).toBeGreaterThan(0);
    expect(stayedFailed.some((c) => c.after.kind === "clearance.service-structure")).toBe(true);
  });
  it("counts the fresh finding that names the added beam as a catch", () => {
    expect(runDefect(defect, "willow", willow, before).result).toBe("caught");
  });
  it("does not count a fresh finding that names some other element", () => {
    const stray = { ...instance, expect: { kinds: instance.expect.kinds, findingMentions: ["not_an_element_here"] } };
    const hits = runDefect({ ...defect, plan: () => stray }, "willow", willow, before);
    expect(hits.result).toBe("missed");
  });
  it("reports a changed satisfy or subject as a change", () => {
    const o = before.obligations.find((x) => x.state === "failed")!;
    const edited = structuredClone(before);
    find(edited, o.id).satisfy = { code: "something-else", params: {} };
    expect(diffLedgers(before, edited).changed.map((c) => c.after.id)).toContain(o.id);
  });
});

describe("3. bracing ids do not depend on the order walls are listed in", () => {
  // Three outside walls on one line, offset by 0, 0.75 and 1.5 mm: whether they form one line or two depends on which the engine meets first.
  const build = (): HouseModel => {
    const level = createEmptyHouse("2026-01-01T00:00:00.000Z");
    const levelId = level.levels[0]!.id;
    const wall = (id: string, a: [number, number], b: [number, number]): Command => ({
      type: "architecture.addWall",
      payload: { id, levelId, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] }, wallRole: "external", thicknessMm: 300, heightMm: 2700 },
    });
    return applyCommandsToClone(level, [
      wall("n_a", [0, 0], [3000, 0]),
      wall("n_b", [3000, 0.75], [6000, 0.75]),
      wall("n_c", [6000, 1.5], [9000, 1.5]),
      wall("e", [9000, 1.5], [9000, 6000]),
      wall("s", [9000, 6000], [0, 6000]),
      wall("w", [0, 6000], [0, 0]),
    ]);
  };
  const house = build();
  const reordered = (order: string[]): HouseModel => ({ ...house, elements: Object.fromEntries(order.map((id) => [id, house.elements[id]!])) });
  const ids = (m: HouseModel) => buildLedger(m).obligations.filter((o) => o.kind === "structure.lateral-bracing").map((o) => [o.id, o.elementIds]);

  it("the engine itself groups these walls differently by order (so the test means something)", () => {
    const a = lateralBracing(reordered(["n_a", "n_b", "n_c", "e", "s", "w"]), analyzeFraming(reordered(["n_a", "n_b", "n_c", "e", "s", "w"])));
    const b = lateralBracing(reordered(["n_b", "n_a", "n_c", "e", "s", "w"]), analyzeFraming(reordered(["n_b", "n_a", "n_c", "e", "s", "w"])));
    expect(JSON.stringify(a.map((l) => l.wallIds))).not.toBe(JSON.stringify(b.map((l) => l.wallIds)));
    void isWall;
  });
  it("gives the same ledger ids and groups whichever order they are listed in", () => {
    const base = ids(reordered(["n_a", "n_b", "n_c", "e", "s", "w"]));
    expect(base.length).toBeGreaterThan(0);
    for (const order of [["n_b", "n_a", "n_c", "e", "s", "w"], ["w", "s", "e", "n_c", "n_b", "n_a"], ["n_c", "n_a", "n_b", "s", "w", "e"]]) {
      expect(ids(reordered(order))).toEqual(base);
    }
  });
});

describe("4. a bearing wall is tied to what it explicitly holds up", () => {
  it("finds the roof beam that rests on up_stair_hall and on up_primary_w", () => {
    expect(supportedBy(nas, unmark("up_stair_hall"), "up_stair_hall")).toContain("up_beam_roof");
    expect(supportedBy(nas, unmark("up_primary_w"), "up_primary_w")).toContain("up_beam_roof");
  });
  it("counts both as caught by the beam's own obligations", () => {
    const rows = sweepBearingWalls("not-a-square", nas, undefined, ["up_stair_hall", "up_primary_w"]);
    const unmarked = rows.find((r) => r.action === "removed")!;
    expect(unmarked.silentWalls).not.toContain("up_stair_hall");
    expect(unmarked.silentWalls).not.toContain("up_primary_w");
    expect(unmarked.walls).toBe(2);
    expect(unmarked.ledgerNoticed).toBe(2);
  });
  it("still refuses an unrelated neighbour: a wall nothing rests on is not credited with another wall's failure", () => {
    const rows = sweepBearingWalls("willow", willow);
    const removed = rows.find((r) => r.action === "removed")!;
    expect(removed.ledgerNoticed + removed.ledgerOnlyElsewhere + removed.ledgerSilent).toBe(removed.walls);
    expect(removed.holdingNothing).toBeGreaterThanOrEqual(removed.ledgerSilent);
  });
});
