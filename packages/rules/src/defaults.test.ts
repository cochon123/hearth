import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { isWall } from "@hearth/engine/src/core/model/guards";
import { GROUND, UPPER, houseOf, rectPoly, roof, room, shell, wall } from "@hearth/engine/src/core/structure/test-fixtures";
import { describe, expect, it, vi } from "vitest";
import { sampleHouses } from "./defects/houses";
import { buildLedger } from "./ledger";
import { diffLedgers } from "./diff";

vi.setConfig({ testTimeout: 60_000 });

const [willowEntry, nasEntry] = sampleHouses();
const nas = nasEntry!.house;
const find = (l: ReturnType<typeof buildLedger>, id: string) => l.obligations.find((o) => o.id === id);

describe("a wall owes what a carrying wall owes only when something rests on it, whatever anyone marked", () => {
  it("owes not-a-square's shower partition nothing of a wall that carries: nothing rests on it", () => {
    const l = buildLedger(nas);
    expect(find(l, "structure.footing:el:gf_shower_s")).toBeUndefined();
    expect(find(l, "structure.load-path:el:gf_shower_s")).toBeUndefined();
    // (a piece the importer left out is owed from its own record, not from a finding: that is the one failed debt that has none)
    expect(l.obligations.filter((o) => o.state === "failed" && o.findings.length === 0 && o.kind !== "house.element-kept")).toEqual([]);
  });
  it("owes the wall the plan needs a footing whether or not anyone marked it: the building has no mark to believe", () => {
    // A 10 m square with one inner wall at 5 m carrying the floor above: the floor would span 10 m without it.
    const house = houseOf([
      ...shell(GROUND, "g", 10000, 10000),
      ...shell(UPPER, "u", 10000, 10000),
      wall("mid", GROUND, { x: 0, y: 5000 }, { x: 10000, y: 5000 }, "internal", false),
      room("ground_room", GROUND, "living", 200, 200, 9800, 9800),
      room("upper_room", UPPER, "bedroom", 200, 200, 9800, 9800),
      roof("roof", UPPER, rectPoly(0, 0, 10000, 10000), "gable"),
    ]);
    const before = buildLedger(house);
    expect(find(before, "structure.footing:el:mid")).toBeDefined();
    const marked = applyCommandsToClone(house, [{ type: "structure.setLoadBearing", payload: { wallId: "mid", isLoadBearing: true } }]);
    const diff = diffLedgers(before, buildLedger(marked));
    expect([diff.opened.length, diff.worsened.length, diff.removed.length, diff.changed.length]).toEqual([0, 0, 0, 0]);
  });
  it("keeps a wall that really carries as a debt of a way down or a footing", () => {
    const l = buildLedger(willowEntry!.house);
    const marked = Object.values(willowEntry!.house.elements).filter(isWall).filter((w) => w.isLoadBearing);
    expect(marked.some((w) => ["structure.load-path", "structure.footing"].some((kind) => find(l, `${kind}:el:${w.id}`)))).toBe(true);
  });
});

describe("a defect that breaks a debt the sample already fails is no fair test", () => {
  it("lists it apart, neither caught nor missed", async () => {
    const { runDefect } = await import("./defects/run");
    const { DEFECTS } = await import("./defects/library");
    const willow = willowEntry!.house;
    const before = buildLedger(willow);
    // Willow Street's stair (two 750 mm flights) is already narrower than the Code's 860 mm. A defect that nudges the stair room and expects the width
    // to go wrong has nothing left to break.
    const nudge = {
      id: "nudge-stair-room",
      area: "stairs" as const,
      text: "Nudge the stair room",
      plan: () => ({
        what: "gf_room_stair",
        commands: [{ type: "element.update" as const, payload: { id: "gf_room_stair", patch: { polygon: [{ x: 210, y: 6600 }, { x: 3400, y: 6600 }, { x: 3400, y: 8300 }, { x: 210, y: 8300 }] } } }],
        expect: { kinds: ["stair.width" as const], elementIds: ["gf_room_stair"] },
      }),
    };
    const out = runDefect(nudge, "willow", willow, before);
    expect(buildLedger(willow).obligations.find((o) => o.kind === "stair.width")?.state).toBe("failed");
    expect(out.result).toBe("already-failing");
    const rest = runDefect(DEFECTS.find((d) => d.id === "undersize-beam")!, "willow", willow, before);
    expect(rest.result).toBe("caught");
  });
});

describe("stair width, 9.8.2.1.(4): at least one stair between two floors is 860 mm wide", () => {
  const find2 = (l: ReturnType<typeof buildLedger>, kind: string) => l.obligations.filter((o) => o.kind === kind);
  it("is one obligation per pair of floors, read from the verified record", async () => {
    const { NBC_STAIR_WIDTH } = await import("./records");
    expect(NBC_STAIR_WIDTH.status).toBe("verified");
    expect(NBC_STAIR_WIDTH.value.withinDwellingMm).toBe(860);
    expect(NBC_STAIR_WIDTH.where).toContain("9-21");
    const l = buildLedger(willowEntry!.house);
    const widths = find2(l, "stair.width");
    // Willow's two stair rooms are the lower and upper rooms of one stacked stair: one connection, 750 mm, not met.
    expect(widths).toHaveLength(1);
    expect([widths[0]!.state, widths[0]!.measured, widths[0]!.required, widths[0]!.basis.record]).toEqual(["failed", 750, 860, "nbc-ae-2023/9.8.2.1"]);
    expect(widths[0]!.elementIds.sort()).toEqual(["gf_room_stair", "l1_room_stair"]);
  });
  it("passes when the widest stair between the floors reaches 860 mm, though another is narrower", () => {
    const house = houseOf([
      ...shell(GROUND, "g", 9000, 3000),
      ...shell(UPPER, "u", 9000, 3000),
      room("narrow_g", GROUND, "stair", 200, 200, 3400, 1900),
      room("wide_g", GROUND, "stair", 4000, 200, 8000, 2700),
      room("narrow_u", UPPER, "stair", 200, 200, 3400, 1900),
      room("wide_u", UPPER, "stair", 4000, 200, 8000, 2700),
    ]);
    const o = buildLedger(house).obligations.filter((x) => x.kind === "stair.width");
    expect(o).toHaveLength(1);
    expect(o[0]!.state).toBe("proven");
    expect(o[0]!.measured as number).toBeGreaterThanOrEqual(860);
  });
  it("fails when no stair between the floors reaches 860 mm", () => {
    const house = houseOf([
      ...shell(GROUND, "g", 5000, 3000),
      ...shell(UPPER, "u", 5000, 3000),
      room("narrow_g", GROUND, "stair", 200, 200, 3400, 1900),
      room("narrow_u", UPPER, "stair", 200, 200, 3400, 1900),
    ]);
    expect(buildLedger(house).obligations.find((x) => x.kind === "stair.width")?.state).toBe("failed");
  });
});
