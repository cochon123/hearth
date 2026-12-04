import "@hearth/checks";
import { grid } from "@hearth/compiler/testing";
import { importHouse, ledgerOf, STAMP, toEngine } from "@hearth/model/adapter";
import { isElectricalDevice } from "@hearth/engine/src/systems/electrical/elements";
import { continuousLimitVa, DEVICE_SPECS } from "@hearth/engine/src/systems/electrical/catalog";
import { describe, expect, it } from "vitest";
import { sampleHouses } from "./defects/houses";
import { buildContext } from "./context";
import { buildLedger } from "./ledger";
import { diffLedgers } from "./diff";

describe("electrical debts read the document's building", () => {
  it("fails an overload and a thin conductor using the compiled circuit", () => {
    const doc = structuredClone(grid(1, false).head);
    const storey = Object.keys(doc.storeys)[0]!;
    doc.fittings.panel = { id: "panel", storey, system: "electrical", kind: "panel", at: { x: 2000, y: 0 }, rotation: 90, elevation: 15000, width: 0, depth: 0, numbers: { spaces: 1 } } as never;
    doc.fittings.outlet = { id: "outlet", storey, system: "electrical", kind: "receptacle", at: { x: 4000, y: 0 }, rotation: 90, elevation: 5000, width: 0, depth: 0, numbers: { watts: 2700 }, circuit: "c" } as never;
    doc.circuits.c = { id: "c", panel: "panel", amps: 20, poles: 1, gauge: 14, protection: "none", label: "Outlets", slot: 1 } as never;
    const drawing = toEngine(doc, { stamp: STAMP });
    const product = buildContext(drawing).building!.building.electrical;
    expect(product.circuits[0]?.load).toBe(2700);
    expect(ledgerOf(doc).obligations).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "electrical.circuit-load:el:c", measured: product.circuits[0]!.load, state: "failed", missing: [] }),
      expect.objectContaining({ id: "electrical.circuit-wire:el:c", measured: 14, state: "failed", missing: [] }),
    ]));
  });

  it("keeps the catalogue's load when a lower one is typed: twelve outlets typed at 10 W still overload a 20 A circuit", () => {
    const doc = structuredClone(grid(1, false).head);
    const storey = Object.keys(doc.storeys)[0]!;
    doc.fittings.panel = { id: "panel", storey, system: "electrical", kind: "panel", at: { x: 2000, y: 0 }, rotation: 90, elevation: 15000, width: 0, depth: 0, numbers: { spaces: 40 } } as never;
    for (let i = 0; i < 12; i++) {
      doc.fittings[`outlet${i}`] = { id: `outlet${i}`, storey, system: "electrical", kind: "receptacle", at: { x: 5000 + i * 2000, y: 0 }, rotation: 90, elevation: 3000, width: 0, depth: 0, numbers: { watts: 10 }, circuit: "c" } as never;
    }
    doc.circuits.c = { id: "c", panel: "panel", amps: 20, poles: 1, gauge: 12, protection: "none", label: "Outlets", slot: 1 } as never;
    const catalogue = 12 * DEVICE_SPECS.receptacle.wattsOrVa;
    expect(catalogue).toBeGreaterThan(continuousLimitVa(20, 1));
    const product = buildContext(toEngine(doc, { stamp: STAMP })).building!.building.electrical;
    expect(product.circuits[0]?.load).toBe(catalogue);
    expect(ledgerOf(doc).obligations.find((o) => o.id === "electrical.circuit-load:el:c")).toMatchObject({ measured: catalogue, state: "failed" });
  });

  it("fails a circuit whose cable is thinner than the gauge the circuit states, on the ledger's own measure", () => {
    const doc = structuredClone(grid(1, false).head);
    const storey = Object.keys(doc.storeys)[0]!;
    doc.fittings.panel = { id: "panel", storey, system: "electrical", kind: "panel", at: { x: 2000, y: 0 }, rotation: 90, elevation: 15000, width: 0, depth: 0, numbers: { spaces: 40 } } as never;
    doc.fittings.outlet = { id: "outlet", storey, system: "electrical", kind: "receptacle", at: { x: 8000, y: 0 }, rotation: 90, elevation: 3000, width: 0, depth: 0, numbers: {}, circuit: "c" } as never;
    doc.circuits.c = { id: "c", panel: "panel", amps: 20, poles: 1, gauge: 12, protection: "none", label: "Outlets", slot: 1 } as never;
    const stated = ledgerOf(structuredClone(doc)).obligations.find((o) => o.id === "electrical.circuit-wire:el:c");
    expect(stated).toMatchObject({ measured: 12, required: 12, state: "proven" });
    doc.lines.cable = { id: "cable", storey, system: "electrical", kind: "nm-b-14-2", path: [{ x: 2000, y: 0 }, { x: 8000, y: 0 }], elevation: 3000, width: 0, height: 0, material: "copper", numbers: { gauge: 14 }, from: { fitting: "panel" }, to: { fitting: "outlet" }, circuit: "c" } as never;
    const ledger = ledgerOf(doc);
    // failed, not a question: the ledger measured the thin cable itself, and the check's finding only agrees with it
    expect(ledger.obligations.find((o) => o.id === "electrical.circuit-wire:el:c")).toMatchObject({ measured: 14, required: 12, state: "failed", detail: { code: "wire-too-thin" } });
    expect(ledger.unowned.filter((u) => u.code === "electrical.wire.gauge")).toEqual([]);
  });

  it("owes an imported fitting whose electrical type is unknown", () => {
    const house = structuredClone(sampleHouses()[0]!.house);
    const device = Object.values(house.elements).find(isElectricalDevice)!;
    device.deviceType = "unlisted-fitting" as never;
    const imported = importHouse(house);
    expect(imported.ok && imported.history.losses).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "fitting.electrical-unknown", at: `elements/${device.id}` }),
    ]));
    const ledger = buildLedger(house);
    const debt = ledger.obligations.find((o) => o.id === `house.element-kept:el:${device.id}`);
    expect(debt).toMatchObject({
      state: "failed",
      detail: { params: { lossEvidence: expect.stringContaining("fitting.electrical-unknown") } },
    });
    expect(ledger.ready).toBe(false);
    // the check's finding about the same fitting lands on that debt: it is one miss, not a second one standing unowned
    expect(debt!.findings).toEqual(expect.arrayContaining([expect.stringMatching(/^electrical\.fitting\.unknown\./)]));
    expect(ledger.unowned.filter((u) => u.code === "electrical.fitting.unknown")).toEqual([]);
  });
});

describe("a house with no wiring at all", () => {
  const willow = sampleHouses().find((h) => h.id === "willow")!.house;
  const keeping = (keep: (kind: string) => boolean) => {
    const house = structuredClone(willow);
    for (const [id, el] of Object.entries(house.elements)) if (el.kind.startsWith("electrical.") && !keep(el.kind)) delete house.elements[id];
    return buildLedger(house);
  };
  const ROOM_AND_STOREY = new Set(["electrical.lighting", "electrical.receptacle-coverage", "electrical.smoke-alarm", "electrical.co-alarm", "electrical.kitchen-circuits"]);

  it("owes its panel, its lights and its alarms, as the same house with only a panel does", () => {
    const unwired = keeping(() => false);
    const panelOnly = keeping((kind) => kind === "electrical.panel");
    expect(unwired.obligations.find((o) => o.id === "electrical.panel:house")).toMatchObject({ state: "failed", measured: 0 });
    expect(panelOnly.obligations.find((o) => o.id === "electrical.panel:house")).toMatchObject({ state: "proven", measured: 1 });
    const duties = panelOnly.obligations.filter((o) => ROOM_AND_STOREY.has(o.kind));
    expect(new Set(duties.map((o) => o.kind))).toEqual(ROOM_AND_STOREY);
    for (const o of duties) expect(unwired.obligations.find((u) => u.id === o.id), o.id).toMatchObject({ state: o.state, measured: o.measured });
    expect(unwired.obligations.filter((o) => ROOM_AND_STOREY.has(o.kind)).length).toBe(duties.length);
    for (const kind of ["electrical.lighting", "electrical.smoke-alarm"]) expect(unwired.obligations.some((o) => o.kind === kind && o.state === "failed"), kind).toBe(true);
    // an electrical finding has the same debt to land on as on the house with a panel: none is left standing for want of wiring
    const unownedOf = (l: typeof unwired) => l.unowned.filter((u) => u.systemId === "electrical").map((u) => u.issueId).sort();
    expect(unownedOf(unwired)).toEqual(unownedOf(panelOnly));
    expect(unwired.unowned.filter((u) => u.blocking && u.systemId === "electrical")).toEqual([]);
    expect(unwired.ready).toBe(false);
  });

  it("does not retire the panel or the alarms when the last of the wiring is taken out", () => {
    const diff = diffLedgers(keeping((kind) => kind === "electrical.panel"), keeping(() => false));
    const ended = diff.removed.filter((r) => r.code === "condition-ended").map((r) => r.obligation.id);
    expect(ended.filter((id) => id === "electrical.panel:house" || ROOM_AND_STOREY.has(id.slice(0, id.indexOf(":"))))).toEqual([]);
    expect(diff.removed.map((r) => r.obligation.id)).not.toContain("electrical.panel:house");
  });
});
