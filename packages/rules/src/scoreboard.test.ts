import { describe, expect, it } from "vitest";
import { sampleHouses } from "./defects/houses";
import { buildLedger } from "./ledger";
import { actionFor, causeOf, classOf, missionOf, renderScoreboard, scoreboard, scoreboardLine, MIN_ROOMS, type ScoredHouse } from "./scoreboard";
import type { Basis, Obligation } from "./types";

const houses: ScoredHouse[] = sampleHouses().map((h, i) => ({ label: `sample:${i.toString(16).padStart(8, "0")}`, ledger: buildLedger(h.house) }));

/** An obligation with only what the classes look at. */
function ob(over: Partial<Obligation> & { basis: Basis }): Obligation {
  return { id: "x", kind: "room.size", category: "correct", elementIds: [], levelId: null, roomId: null, state: "proven", measured: 1, required: 1, unit: null, test: null, provisional: false, detail: { code: "met", params: {} }, satisfy: null, missing: [], trusts: [], findings: [], findingElements: {}, ...over };
}
const CODE: Basis = { kind: "code", source: "NBC", jurisdiction: "alberta", record: "nbc/1" };

describe("the scoreboard's classes", () => {
  it("an obligation is in exactly one class, and a provisional one has exactly one cause", () => {
    expect(classOf(ob({ basis: CODE }))).toBe("proven");
    expect(classOf(ob({ basis: { ...CODE, jurisdiction: "us" } }))).toBe("proven-us");
    expect(classOf(ob({ basis: CODE, provisional: true, trusts: ["wall.isLoadBearing"] }))).toBe("provisional");
    expect(classOf(ob({ basis: CODE, state: "needs-input" }))).toBe("needs-input");
    expect(classOf(ob({ basis: CODE, state: "failed" }))).toBe("failed");
    expect(causeOf(ob({ basis: CODE }))).toBeNull();
    const p = (basis: Basis, trusts: string[] = []) => causeOf(ob({ basis, provisional: true, trusts }));
    expect(p({ kind: "rule-of-thumb", source: null, jurisdiction: null })).toBe("rule-of-thumb");
    expect(p({ kind: "unknown", source: null, jurisdiction: null })).toBe("no-source");
    expect(p({ kind: "unverified-code", source: "CEC", jurisdiction: "canada", record: "cec/1" })).toBe("unverified-record");
    expect(p({ kind: "unverified-code", source: "CEC", jurisdiction: "canada", record: "cec/1", standIn: "US stand-in NEC 210.20" })).toBe("stand-in");
    expect(p(CODE, ["wall.isLoadBearing"])).toBe("typed-in-fact");
    // "no finding" is the first cause whatever else is true
    expect(p({ kind: "rule-of-thumb", source: null, jurisdiction: null }, ["check.no-finding"])).toBe("no-finding");
  });

  it("each kind of open obligation has one thing that would close it", () => {
    expect(actionFor(ob({ basis: CODE }))).toBeNull();
    expect(actionFor(ob({ basis: CODE, state: "failed", kind: "room.egress" }))).toMatchObject({ key: "fix:room.egress", kind: "fix" });
    expect(actionFor(ob({ basis: CODE, state: "needs-input", missing: [{ what: "site.soil", elementIds: [] }] }))).toMatchObject({ key: "answer:site.soil", kind: "answer" });
    expect(actionFor(ob({ basis: CODE, state: "needs-input", missing: [{ what: "rule:cec/9", elementIds: [] }] }))).toMatchObject({ key: "read:cec/9", kind: "read-record" });
    expect(actionFor(ob({ basis: { ...CODE, jurisdiction: "us" } }))).toMatchObject({ kind: "canadian-record" });
    expect(actionFor(ob({ basis: { kind: "rule-of-thumb", source: null, jurisdiction: null }, provisional: true, kind: "opening.fit" }))).toMatchObject({ key: "record:opening.fit", kind: "write-record" });
    expect(actionFor(ob({ basis: CODE, provisional: true, trusts: ["check.no-finding"], kind: "clearance.solid" }))).toMatchObject({ key: "check:clearance.solid", kind: "write-check" });
    expect(actionFor(ob({ basis: CODE, provisional: true, trusts: ["wall.isLoadBearing"] }))).toMatchObject({ key: "measure:wall.isLoadBearing", kind: "measure" });
  });
});

describe("the scoreboard of real ledgers", () => {
  const s = scoreboard(houses);

  it("counts every obligation once: the classes add up to the total and to the ledgers' own summaries", () => {
    const c = s.classes;
    expect(c.proven + c["proven-us"] + c.provisional + c["needs-input"] + c.failed).toBe(s.obligations);
    expect(s.obligations).toBe(houses.reduce((n, h) => n + h.ledger.summary.total, 0));
    expect(c.proven).toBe(houses.reduce((n, h) => n + h.ledger.summary.proven, 0));
    expect(c["proven-us"]).toBe(houses.reduce((n, h) => n + h.ledger.summary.provenUs, 0));
    expect(c.provisional).toBe(houses.reduce((n, h) => n + h.ledger.summary.provisional, 0));
    expect(c["needs-input"]).toBe(houses.reduce((n, h) => n + h.ledger.summary.needsInput, 0));
    expect(c.failed).toBe(houses.reduce((n, h) => n + h.ledger.summary.failed, 0));
  });

  it("splits the provisional into causes that add up to it, the biggest first", () => {
    expect(s.causes.reduce((n, x) => n + x.n, 0)).toBe(s.classes.provisional);
    expect(s.causes.map((x) => x.n)).toEqual([...s.causes.map((x) => x.n)].sort((a, b) => b - a));
  });

  it("says how many houses are ready by the ledger's own word, and how many kinds are not checked", () => {
    expect(s.houses).toBe(houses.length);
    expect(s.ready).toBe(houses.filter((h) => h.ledger.ready).length);
    expect(s.notChecked.kinds).toBe(houses[0]!.ledger.notChecked.length);
    // while any kind is not checked no house is ready
    expect(s.notChecked.kinds).toBeGreaterThan(0);
    expect(s.ready).toBe(0);
  });

  it("ranks the kinds not met or waiting, and the levers by what they close", () => {
    expect(s.kinds.map((k) => k.total)).toEqual([...s.kinds.map((k) => k.total)].sort((a, b) => b - a));
    expect(s.kinds.reduce((n, k) => n + k.failed, 0)).toBe(s.classes.failed);
    expect(s.kinds.reduce((n, k) => n + k.needsInput, 0)).toBe(s.classes["needs-input"]);
    expect(s.levers.map((l) => l.closes)).toEqual([...s.levers.map((l) => l.closes)].sort((a, b) => b - a));
    // every open obligation is closed by exactly one lever (and a blocking finding with no owner by one more)
    const open = s.classes.provisional + s.classes["needs-input"] + s.classes.failed + s.classes["proven-us"];
    const unowned = houses.reduce((n, h) => n + h.ledger.summary.unownedBlocking, 0);
    expect(s.levers.reduce((n, l) => n + l.closes, 0)).toBe(open + unowned);
    expect(s.top.levers).toEqual(s.levers.slice(0, 3));
    expect(s.top.closes).toBe(s.levers.slice(0, 3).reduce((n, l) => n + l.closes, 0));
  });

  it("groups the levers into kinds of work that add up to them, the biggest first, and says what the three biggest would clear", () => {
    expect(s.themes.reduce((n, x) => n + x.closes, 0)).toBe(s.levers.reduce((n, l) => n + l.closes, 0));
    expect(s.themes.map((x) => x.closes)).toEqual([...s.themes.map((x) => x.closes)].sort((a, b) => b - a));
    for (const x of s.themes) {
      expect(x.things).toBe(s.levers.filter((l) => l.action.kind === x.kind).length);
      expect(x.biggest.every((l) => l.action.kind === x.kind)).toBe(true);
    }
    expect(s.topThemes.themes).toEqual(s.themes.slice(0, 3));
    expect(s.topThemes.clearedHouses).toBeLessThanOrEqual(s.houses);
    // the words name the three, and the gate
    const text = renderScoreboard(s);
    for (const x of s.topThemes.themes) expect(text).toContain(x.text);
    expect(text).toContain(`Gate: write the ${s.notChecked.kinds} unchecked kinds`);
  });

  it("names the closest houses by their label and tells what stands between each and ready; houses with fewer rooms than a house has are left out", () => {
    const small = houses.filter((h) => h.ledger.facts.counts.rooms < MIN_ROOMS).length;
    expect(s.empty).toBe(small);
    for (const { house, blockers, needs } of s.closest) {
      expect(house.rooms).toBeGreaterThanOrEqual(MIN_ROOMS);
      expect(blockers.reduce((n, b) => n + b.n, 0)).toBe(house.open);
      expect(needs.length).toBeGreaterThan(0);
    }
    const opens = s.closest.map((c) => c.house.open);
    expect(opens).toEqual([...opens].sort((a, b) => a - b));
  });

  it("is deterministic, and says nothing from inside a house: the words carry labels, numbers, kinds and record ids only", () => {
    expect(JSON.stringify(scoreboard(houses))).toBe(JSON.stringify(s));
    const text = renderScoreboard(s, { markdown: true });
    expect(text).toContain(`Houses ready: ${s.ready} of ${s.houses}`);
    for (const h of houses) for (const o of h.ledger.obligations.slice(0, 20)) for (const e of o.elementIds) if (e.length > 10) expect(text.includes(e), `element id ${e}`).toBe(false);
    for (const h of sampleHouses()) expect(text.toLowerCase().includes(h.id.toLowerCase())).toBe(false);
    expect(scoreboardLine(s)).toContain(`houses ready ${s.ready} of ${s.houses}`);
    expect(scoreboardLine(s)).toContain("proven on a verified record");
    // the flat numbers a report keeps and compares
    const m = missionOf(s);
    expect(m.housesReady).toBe(s.ready);
    expect(m.shareProvenOnVerifiedRecord + m.shareProvisional + m.shareNeedsInput + m.shareNotMet).toBeCloseTo(1, 2);
    expect(m.kindsNotChecked).toBe(s.notChecked.kinds);
    expect(m.housesBlockedOnlyByUnchecked).toBe(s.perHouse.filter((r) => r.rooms >= MIN_ROOMS && r.open === 0 && !r.ready).length);
    expect(s.onlyUnchecked).toBeLessThanOrEqual(s.houses - s.ready);
  });
});
