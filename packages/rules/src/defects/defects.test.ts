import { describe, expect, it } from "vitest";
import { buildLedger } from "../ledger";
import { sampleHouses } from "./houses";
import { DEFECTS } from "./library";
import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { catchRate, freshDebts, judge, runAll, runDefect } from "./run";
import { EXPECTED_EXCEPTIONS } from "./expected";

const houses = sampleHouses();
const outcomes = runAll(houses);

describe("seeded defects", () => {
  it("has at least 25 named defects across structure, plumbing, electrical, heating, rooms and stairs", () => {
    expect(DEFECTS.length).toBeGreaterThanOrEqual(25);
    expect(new Set(DEFECTS.map((d) => d.id)).size).toBe(DEFECTS.length);
    const areas = new Set(DEFECTS.map((d) => d.area));
    for (const area of ["structure", "plumbing", "electrical", "heating", "rooms", "stairs"]) expect(areas).toContain(area);
  });

  it("includes both ways of losing a bearing wall", () => {
    expect(DEFECTS.map((d) => d.id)).toEqual(expect.arrayContaining(["remove-bearing-wall", "float-upper-wall"]));
  });

  it("does what is expected of every defect on every house, one cell at a time, and says why where it is not caught", () => {
    const expected = (defect: string, house: string) => EXPECTED_EXCEPTIONS.find((e) => e.defect === defect && e.house === house);
    const wrong: string[] = [];
    for (const d of DEFECTS) for (const h of houses) {
      const got = outcomes.find((o) => o.defectId === d.id && o.houseId === h.id)!;
      const want = expected(d.id, h.id)?.result ?? "caught";
      if (got.result !== want) wrong.push(`${d.id} on ${h.id}: ${got.result}, expected ${want}`);
    }
    expect(wrong).toEqual([]);
    for (const e of EXPECTED_EXCEPTIONS) {
      expect(e.why.length, `${e.defect} on ${e.house} says why`).toBeGreaterThan(20);
      expect(DEFECTS.some((d) => d.id === e.defect) && houses.some((h) => h.id === e.house), `${e.defect} on ${e.house} is a cell`).toBe(true);
    }
    expect(new Set(EXPECTED_EXCEPTIONS.map((e) => `${e.defect}|${e.house}`)).size).toBe(EXPECTED_EXCEPTIONS.length);
    expect(outcomes.filter((o) => o.result === "no-effect")).toEqual([]);
  });

  it("applies every defect that is not listed as inapplicable on every house to at least one house", () => {
    for (const d of DEFECTS) {
      const everywhere = houses.every((h) => EXPECTED_EXCEPTIONS.some((e) => e.defect === d.id && e.house === h.id && e.result === "not-applicable"));
      if (everywhere) continue;
      expect(outcomes.some((o) => o.defectId === d.id && (o.result === "caught" || o.result === "missed" || o.result === "already-failing")), d.id).toBe(true);
    }
  });

  it("credits a debt the importer holds for the member: a post made too short is caught by the importer's debt on the post", () => {
    const o = outcomes.find((x) => x.defectId === "short-post" && x.houseId === "willow")!;
    expect(o.result).toBe("caught");
    expect(o.byImporterDebt).toBe(true);
    expect(o.caughtBy.every((id) => id.startsWith("house.element-kept:"))).toBe(true);
  });

  it("scores a seed that makes the importer hold a member back for a new reason as caught, not as already failing", () => {
    // Willow's living-room beam is already held back (its ends were moved onto what they rest on); the seeds drop it, each for a reason the beam did not have
    for (const [id, code] of [["thin-beam", "beam.size"], ["slide-beam-off-supports", "beam.end-unsupported"]] as const) {
      for (const house of ["willow", "willow-shell"]) {
        const o = outcomes.find((x) => x.defectId === id && x.houseId === house)!;
        expect(o.result, `${id} on ${house}`).toBe("caught");
        expect(o.byImporterDebt, `${id} on ${house}`).toBe(true);
        expect(o.caughtBy, `${id} on ${house}`).toEqual(["house.element-kept:el:gf_beam_living"]);
        void code;
      }
    }
  });

  it("is already failing only when the member's causes after the seed are the ones it had before: suppress the new cause and the seed is not caught", () => {
    const willow = houses.find((h) => h.id === "willow")!;
    const before = buildLedger(willow.house);
    for (const [id, code] of [["thin-beam", "beam.size"], ["slide-beam-off-supports", "beam.end-unsupported"]] as const) {
      const instance = DEFECTS.find((d) => d.id === id)!.plan(willow.house, before)!;
      const after = buildLedger(applyCommandsToClone(willow.house, instance.commands));
      const member = instance.expect.elementIds![0]!;
      const debt = `house.element-kept:el:${member}`;
      // the new cause is there, and it is what the catch rests on
      expect(JSON.stringify(after.obligations.find((o) => o.id === debt)!.detail.params), id).toContain(code);
      expect(judge(before, after, instance).caughtBy, id).toContain(debt);
      // with the new cause suppressed (the debt as it was before the seed), nothing of the seed is left: no catch, and the member's causes are unchanged
      const suppressed = { ...after, obligations: after.obligations.map((o) => (o.id === debt ? before.obligations.find((x) => x.id === debt)! : o)) };
      expect(freshDebts(before, suppressed, [member]), id).toEqual([]);
      expect(judge(before, suppressed, instance).caughtBy.filter((x) => x === debt), id).toEqual([]);
      // and a seed that changes nothing about a member already held back leaves its debt as it was
      expect(freshDebts(before, before, [member]), id).toEqual([]);
    }
  });

  it("credits the new missing-alarm finding on a storey whose alarm placement was already open", () => {
    const o = outcomes.find((x) => x.defectId === "remove-co-alarm" && x.houseId === "not-a-square")!;
    expect(o.result).toBe("caught");
    expect(o.onlyByFinding).toBe(true);
    expect(o.caughtBy).toEqual([expect.stringMatching(/^electrical\.co-alarm:level:/)]);
  });

  it("tries the wide window on a carrying wall with room for it, not only on a bare one", () => {
    for (const h of houses) expect(outcomes.find((o) => o.defectId === "wide-window-no-header" && o.houseId === h.id)!.result, h.id).toBe("caught");
  });

  it("does not credit a defect to an unrelated failure: breaking nothing catches nothing", () => {
    const ledger = buildLedger(houses[0]!.house);
    const none = { id: "nothing", area: "structure" as const, text: "Nothing", plan: () => ({ what: "", commands: [{ type: "house.setName" as const, payload: { name: "x" } }], expect: { kinds: ["structure.load-path" as const], levelIds: houses[0]!.house.levels.map((l) => l.id) } }) };
    expect(runDefect(none, "willow", houses[0]!.house, ledger).result).toBe("no-effect");
  });

  it("catches most defects and reports the rest honestly", () => {
    const r = catchRate(outcomes);
    expect(r.caught + r.missed).toBeGreaterThan(50);
    // A floor, not a goal: the misses are what the next steps are for.
    expect(r.rate).toBeGreaterThan(0.85);
  });
});
