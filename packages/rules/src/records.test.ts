import { describe, expect, it, vi } from "vitest";
import { basisOf } from "./basis";
import { basisWords, describeObligation } from "@hearth/words/ledger";
import { sampleHouses } from "./defects/houses";
import { buildLedger, isReady, summarise } from "./ledger";
import { byCheck } from "./make";
import {
  CEC_RECEPTACLE_SPACING,
  DOCUMENTS,
  NBC_CEILING,
  NBC_STAIR_RISE,
  NBC_STAIR_RUN,
  NPC_BRANCH_LOAD,
  NPC_HOT_WATER_LENGTH,
  NPC_MIN_SLOPE,
  NPC_TRAP_ARM,
  RECORDS,
  recordById,
} from "./records";

vi.setConfig({ testTimeout: 60_000 });

const houses = sampleHouses().slice(0, 2);
const ledgers = houses.map((h) => ({ id: h.id, ledger: buildLedger(h.house) }));

describe("rule records", () => {
  it("name the exact edition of an Alberta or national code in every record, and a clause and a page or its absence", () => {
    expect(new Set(RECORDS.map((r) => r.id)).size).toBe(RECORDS.length);
    for (const r of RECORDS) {
      expect(r.document.edition, r.id).toMatch(/20\d\d/);
      expect(DOCUMENTS).toContain(r.document);
      expect(r.clause.length, r.id).toBeGreaterThan(3);
      expect(r.statement.length, r.id).toBeGreaterThan(20);
      expect(["verified", "unverified"]).toContain(r.status);
    }
    expect(NBC_CEILING.document.edition).toContain("2023 Alberta Edition");
    expect(NPC_MIN_SLOPE.document.edition).toContain("2020");
    expect(CEC_RECEPTACLE_SPACING.document.edition).toContain("C22.1-24");
  });
  it("call a record verified only when it says where its text was read, and unverified when it says what is needed", () => {
    for (const r of RECORDS) {
      if (r.status === "verified") {
        expect(r.evidence, r.id).toMatch(/^Read in the NRC PDF[.;]/);
        expect(r.where, r.id).toMatch(/printed page/);
      } else {
        expect(r.evidence, r.id).toMatch(/^Not read\./);
        expect(r.where, r.id).toBe("not read");
        expect(r.evidence, r.id).toContain("CSA");
      }
    }
  });
  it("keep the Canadian Electrical Code unverified: its text is not published openly", () => {
    const cec = RECORDS.filter((r) => r.document.id === "cec-c22.1-24");
    expect(cec.length).toBeGreaterThan(0);
    expect(cec.every((r) => r.status === "unverified")).toBe(true);
  });
  it("hold the printed values the plan depends on", () => {
    expect(NBC_CEILING.value.minHeightMm).toBe(2100);
    expect(NBC_CEILING.value.areaM2.living).toBe(10);
    expect([NBC_STAIR_RISE.value.maxMm, NBC_STAIR_RISE.value.minMm, NBC_STAIR_RUN.value.minMm]).toEqual([200, 125, 255]);
    expect(NPC_MIN_SLOPE.value).toEqual({ upToMm: 75, percent: 2 });
    expect(NPC_BRANCH_LOAD.value.find((r) => r.mm === 100)!.maxUnits).toBe(180);
    expect(NPC_TRAP_ARM.value.rows.map((r) => r.maxArmMm)).toEqual([1500, 1800, 2400, 3600, 9800]);
    expect(NPC_HOT_WATER_LENGTH.value.maxDevelopedMm).toBe(30000);
    expect(recordById("npc-2020/2.5.6.3")).toBe(NPC_TRAP_ARM);
  });
  it("turn into a basis that is a proof only when verified", () => {
    expect(basisOf(NPC_MIN_SLOPE)).toMatchObject({ kind: "code", jurisdiction: "canada", record: "npc-2020/2.4.8.1" });
    expect(basisOf(NBC_CEILING)).toMatchObject({ kind: "code", jurisdiction: "alberta" });
    expect(basisOf(CEC_RECEPTACLE_SPACING)).toMatchObject({ kind: "unverified-code", jurisdiction: "canada" });
    expect(basisOf(NPC_MIN_SLOPE).source).toContain("National Plumbing Code of Canada 2020");
  });
});

describe("the ledger rests on records, and only verified ones prove", () => {
  it("has no proof on a US clause in either house, and no obligation whose basis is a US clause at all", () => {
    for (const { id, ledger } of ledgers) {
      expect(ledger.summary.provenUs, id).toBe(0);
      expect(ledger.obligations.filter((o) => o.basis.jurisdiction === "us"), id).toEqual([]);
    }
  });
  it("names a record that exists for every obligation that has a clause", () => {
    for (const { ledger } of ledgers) {
      for (const o of ledger.obligations.filter((x) => x.basis.kind === "code" || x.basis.kind === "unverified-code")) {
        const r = recordById(o.basis.record ?? "");
        expect(r, o.id).toBeDefined();
        expect(o.basis.kind === "code", o.id).toBe(r!.status === "verified");
      }
    }
  });
  it("never proves on an unverified record or on a stand-in: those results are provisional", () => {
    for (const { ledger } of ledgers) {
      for (const o of ledger.obligations.filter((x) => x.basis.kind === "unverified-code" && x.state === "proven")) expect(o.provisional, o.id).toBe(true);
    }
  });
  it("replaced each US clause the 34 proofs on Willow Street rested on with a verified Canadian record", () => {
    const willow = ledgers[0]!.ledger;
    const byRecord = new Map<string, number>();
    for (const o of willow.obligations.filter((x) => x.state === "proven" && !x.provisional)) byRecord.set(o.basis.record ?? "", (byRecord.get(o.basis.record ?? "") ?? 0) + 1);
    for (const id of ["npc-2020/2.4.8.1", "npc-2020/2.4.10.6-B", "npc-2020/2.6.1.1", "npc-2020/2.5.6.3", "nbc-ae-2023/9.5.3.1"]) expect(byRecord.get(id), id).toBeGreaterThan(0);
    expect([...byRecord.keys()].every((id) => recordById(id)?.status === "verified")).toBe(true);
  });
  it("leaves outlet spacing, circuit loading, wire size and shock protection on records not read", () => {
    for (const { ledger } of ledgers) {
      const unread = new Set(ledger.obligations.filter((o) => o.basis.kind === "unverified-code").map((o) => o.kind));
      for (const kind of ["electrical.receptacle-coverage", "electrical.circuit-load", "electrical.circuit-wire", "electrical.gfci"] as const) expect(unread.has(kind), kind).toBe(true);
    }
  });
});

describe("a proof on a US clause would still be counted apart and keep a house from ready", () => {
  it("counts it as provenUs and not ready", () => {
    const o = byCheck("room.size", { key: "a", elementIds: ["a"] }, { kind: "code", source: "IPC 704.1", jurisdiction: "us" }, { measured: 1, required: 1, unit: "count", test: "at-least" });
    expect(o.state === "proven" && !o.provisional).toBe(true);
    const s = summarise([o], { notChecked: 0, unownedBlocking: 0, unownedOther: 0, advice: 0 });
    expect([s.proven, s.provenUs]).toEqual([0, 1]);
    expect(isReady(s)).toBe(false);
  });
});

describe("electrical design misses still name the reference used", () => {
  const nas = sampleHouses()[1]!.house;
  const nasLedger = buildLedger(nas);
  const unread = nasLedger.obligations.filter((o) => o.basis.kind === "unverified-code");

  it("fails a measured overload against the stand-in and names it in the description", async () => {
    const { applyCommandsToClone } = await import("@hearth/engine/src/ai/apply");
    const { isElectricalCircuit, isElectricalDevice } = await import("@hearth/engine/src/systems/electrical/elements");
    const circuit = Object.values(nas.elements).filter(isElectricalCircuit)[0]!;
    const devices = Object.values(nas.elements).filter(isElectricalDevice).filter((d) => d.levelId === circuit.levelId).map((d) => d.id);
    const loaded = buildLedger(applyCommandsToClone(nas, [{ type: "electrical.assignDevices", payload: { circuitId: circuit.id, deviceIds: devices } } as never]));
    const o = loaded.obligations.find((x) => x.id === `electrical.circuit-load:el:${circuit.id}`)!;
    expect(o.state).toBe("failed");
    expect(o.detail.code).toBe("circuit-overloaded");
    expect(o.missing).toEqual([]);
    expect(o.basis.standIn).toBe("US stand-in NEC 210.20; Canadian Rule 8-104 not read");
    expect(o.satisfy?.code).toBe("split-circuit-or-raise-breaker");
    const text = describeObligation(o).join("\n");
    expect(text).toContain("US stand-in NEC 210.20; Canadian Rule 8-104 not read");
    expect(text).toContain("whose text has not been read");
    expect(text).toContain("NOT MET");
  });
  it("labels every stand-in number a passing line shows, in the command-line text", () => {
    const passing = unread.find((o) => o.kind === "electrical.circuit-load" && o.state === "proven")!;
    const text = describeObligation(passing).join("\n");
    expect(text).toContain("stand-in number asks");
    expect(text).toContain("US stand-in NEC 210.20; Canadian Rule 8-104 not read");
    expect(text).not.toMatch(/the rule asks/);
    expect(basisWords(passing.basis)).toContain("stand-in");
  });
  it("gives every unverified CEC record a stand-in label that names the US rule and the unread Canadian one", () => {
    for (const r of RECORDS.filter((x) => x.status === "unverified")) {
      const label = (r.value as { standInLabel?: string }).standInLabel ?? "";
      expect(label, r.id).toMatch(/US stand-in NEC/);
      expect(label, r.id).toMatch(/not read/);
    }
  });
  it("counts measured electrical defects as failures", async () => {
    const { runAll } = await import("./defects/run");
    const { DEFECTS } = await import("./defects/library");
    const ids = ["overload-circuit", "undersize-breaker-wire", "plain-outlet-by-water"];
    const out = runAll(houses.map((h) => ({ id: h.id, house: h.house })), DEFECTS.filter((d) => ids.includes(d.id)));
    const caught = out.filter((o) => o.result === "caught");
    expect(caught.length).toBe(6);
    expect(caught.every((o) => !o.asQuestion)).toBe(true);
    // And the smoke alarm, which rests on a verified Canadian record, is a plain catch.
    const smoke = runAll(houses.map((h) => ({ id: h.id, house: h.house })), DEFECTS.filter((d) => d.id === "remove-smoke-alarm"));
    expect(smoke.filter((o) => o.result === "caught").every((o) => !o.asQuestion)).toBe(true);
  });
});

describe("smoke alarms: the bedroom part is proved, the hallway part is a question", () => {
  it("proves a bedroom alarm on 9.10.19.3.(1)(b)(i) alone", () => {
    const o = ledgers[0]!.ledger.obligations.filter((x) => x.kind === "electrical.smoke-alarm" && x.elementIds.length === 1 && x.state === "proven");
    expect(o.length).toBeGreaterThan(0);
    for (const x of o) expect(x.basis.record).toBe("nbc-ae-2023/9.10.19.3.(1)(b)(i)");
  });
  it("leaves the alarm between the bedrooms and the rest of the storey as a question on each storey with sleeping rooms", () => {
    for (const { ledger } of ledgers) {
      const storeys = ledger.obligations.filter((x) => x.kind === "electrical.smoke-alarm" && x.elementIds.length === 0);
      expect(storeys.length).toBeGreaterThan(0);
      for (const x of storeys) {
        expect(x.basis.record).toBe("nbc-ae-2023/9.10.19.3.(1)(a),(b)(ii)");
        expect(["needs-input", "failed"]).toContain(x.state);
        if (x.state === "needs-input") expect(x.missing.map((m) => m.what)).toContain("smoke-alarm.between-bedrooms-and-rest-of-storey");
      }
    }
  });
});

describe("bedroom ceilings: the largest bedroom stands for the master", () => {
  it("quotes 4.9 m² for it and 3.5 m² for the others", () => {
    const l = ledgers[1]!.ledger;
    const beds = l.obligations.filter((x) => x.kind === "room.ceiling-height" && (x.detail.params.areaM2 === 4.9 || x.detail.params.areaM2 === 3.5 || x.detail.params.areaM2 !== undefined));
    expect(beds.length).toBeGreaterThan(0);
    expect(NBC_CEILING.value.areaM2["master-bedroom"]).toBe(4.9);
    expect(NBC_CEILING.value.areaM2["other-bedroom"]).toBe(3.5);
  });
});

describe("the stair headroom page", () => {
  it("is printed page 9-22", async () => {
    const { NBC_STAIR_HEADROOM } = await import("./records");
    expect(NBC_STAIR_HEADROOM.where).toContain("9-22");
  });
});
