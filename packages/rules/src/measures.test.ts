import { applyCommandsToClone } from "@hearth/engine/src/ai/apply";
import { isDoor, isWall } from "@hearth/engine/src/core/model/guards";
import { wallLengthOf } from "@hearth/engine/src/core/model/queries";
import { isHvacDuct } from "@hearth/engine/src/systems/hvac/elements";
import { describe, expect, it, vi } from "vitest";
import { absenceOnly, BLOCKERS } from "./absence";
import { sampleHouses } from "./defects/houses";
import { buildLedger } from "./ledger";
import { NO_FINDING } from "./make";
import type { Ledger } from "./types";

vi.setConfig({ testTimeout: 60_000 });

const houses = sampleHouses();
const [willow, nas] = houses.map((h) => h.house);
const ledgers = new Map<string, Ledger>(houses.map((h) => [h.id, buildLedger(h.house)]));
const absenceCount = (l: Ledger) => l.obligations.filter((o) => o.trusts.includes(NO_FINDING)).length;

describe("what used to rest on 'the check found nothing' is now measured", () => {
  it("brings Willow Street from 957 absence-only obligations to well under half", () => {
    expect(absenceCount(ledgers.get("willow")!)).toBeLessThan(450);
    expect(absenceCount(ledgers.get("not-a-square")!)).toBeLessThan(600);
  });
  it("classifies every kind that is left, so none is unexplained", () => {
    for (const l of ledgers.values()) for (const r of absenceOnly(l)) expect(r.blocker, r.kind).not.toBe("unclassified");
    for (const kind of Object.keys(BLOCKERS)) expect(kind).toMatch(/\./);
  });
  it("agrees with today's checks everywhere: no finding ever lands on an obligation the ledger had measured as met", () => {
    for (const [id, l] of ledgers) {
      const disagree = l.obligations.filter((o) => o.detail.code === "engine-finding" && o.measured !== null);
      expect(disagree.map((o) => o.id), id).toEqual([]);
    }
  });
  it("fails nothing the checks did not already fail: every failed obligation with its own measurement has a finding or a missing duty behind it", () => {
    for (const [id, l] of ledgers) {
      const own = l.obligations.filter((o) => o.state === "failed" && o.detail.code !== "engine-finding" && o.findings.length === 0);
      // Anything the ledger fails on its own account is an admitted difference from today's checks: list it, and keep the list short and known.
      // Today: the 750 mm stair flights (the engine plans them narrower than its own 860 mm), the 250 mm goings (the National Building Code asks
      // 255 mm and the engine 250), a drain the Canadian fixture-unit table loads more than the US one, and one wall the plan needs marked that is not.
      // A shell with no fan and a room whose glass is already under Table 9.32.2.2 cannot meet the natural path, and the engine has no such check.
      // And a piece the importer left out, which is owed from the importer's own record: no check ever had a finding for it.
      // A storey with bedrooms and no smoke alarm at all (the shell has no wiring): the check names each bedroom, never the storey.
      const known = new Set(["stair.width", "stair.run", "plumbing.drain-size", "structure.bearing-declared", "room.fresh-air", "house.element-kept"]);
      const unknown = own.filter((o) => !known.has(o.kind) && o.detail.code !== "no-smoke-alarm-on-storey");
      expect(unknown.map((o) => `${o.id} (${o.kind})`), id).toEqual([]);
    }
  });

  it("measures receptacle spacing on the Canadian rule, which has not been read: every result is provisional, and says so", () => {
    for (const [, l] of ledgers) {
      const coverage = l.obligations.filter((o) => o.kind === "electrical.receptacle-coverage");
      for (const o of coverage) {
        expect([o.basis.kind, o.basis.record, o.basis.jurisdiction], o.id).toEqual(["unverified-code", "cec-c22.1-24/26-712", "canada"]);
        expect(o.provisional || o.state !== "proven", o.id).toBe(true);
      }
    }
  });
  it("measures the hot-water length against National Plumbing Code 2.6.1.1.(2) in millimetres of pipe", () => {
    const wait = ledgers.get("willow")!.obligations.filter((o) => o.kind === "plumbing.hot-water-wait" && o.state === "proven" && o.trusts.length === 0);
    expect(wait.length).toBeGreaterThan(0);
    for (const o of wait) expect([o.unit, o.required, o.basis.record, o.provisional]).toEqual(["mm", 30000, "npc-2020/2.6.1.1", false]);
  });
  it("measures a drain against the fixture units it carries", () => {
    const sized = ledgers.get("willow")!.obligations.filter((o) => o.kind === "plumbing.drain-size" && o.trusts.length === 0);
    expect(sized.length).toBeGreaterThan(0);
    expect(sized.every((o) => typeof o.required === "number" && o.unit === "mm")).toBe(true);
  });

  it("measures how far an opening sits inside its wall; one that runs past the end is not in the building, so it owes no fit", () => {
    const door = Object.values(willow!.elements).filter(isDoor)[0]!;
    const wall = willow!.elements[door.wallId]!;
    expect(isWall(wall)).toBe(true);
    const fine = ledgers.get("willow")!.obligations.find((o) => o.id === `opening.fit:el:${door.id}`)!;
    expect(fine.unit).toBe("mm");
    expect(fine.measured as number).toBeGreaterThanOrEqual(0);
    // The building cannot hold an opening past the end of its wall: the importer leaves it out (and says so, in its report), so the ledger of the building has no debt about it. Every opening the building
    // does hold lies inside its wall.
    const pushed = buildLedger(applyCommandsToClone(willow!, [{ type: "element.update", payload: { id: door.id, patch: { offsetMm: wallLengthOf(wall as never) - 100 } } }]));
    expect(pushed.obligations.find((x) => x.id === fine.id)).toBeUndefined();
    for (const o of ledgers.get("willow")!.obligations.filter((x) => x.kind === "opening.fit")) expect(o.measured as number, o.id).toBeGreaterThanOrEqual(0);
  });
  it("owes a duct length only to a flexible branch, and a fed unit only to a trunk or return that has one", () => {
    const ducts = Object.values(nas!.elements).filter(isHvacDuct);
    const owed = ledgers.get("not-a-square")!.obligations.filter((o) => o.kind === "hvac.duct-length");
    const flex = ducts.filter((d) => d.material === "flex" && d.ductType === "supply-branch");
    expect(owed.length).toBe(flex.length);
    for (const o of owed) expect(o.trusts).toEqual([]);
  });
});

describe("carbon monoxide alarms (9.32.3.9) are proven only where the clause measures them", () => {
  it("an alarm on a floor with no bedroom is never more than provisional", () => {
    let seen = 0;
    for (const l of ledgers.values()) {
      for (const o of l.obligations.filter((x) => x.kind === "electrical.co-alarm" && x.detail.code === "alarm-on-floor")) {
        seen++;
        expect(o.state).toBe("proven");
        expect(o.provisional, o.id).toBe(true);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});
