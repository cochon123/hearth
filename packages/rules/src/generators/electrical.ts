import { continuousLimitVa, minGaugeForAmps } from "@hearth/engine/src/systems/electrical/catalog";
import { BASIS } from "../basis";
import { owes } from "../duties";
import type { LedgerContext } from "../context";
import type { ElementFacts } from "../facts";
import { byCheck, compare, failed, ok, proven, round, type Subject } from "../make";
import { circuitPanelFrom, deviceConnectedFrom, fittingPlacementFrom, fittingRoomFrom, gfciFrom, panelSpacesFrom, switchFrom, wireConnectedFrom } from "../building-measures";
import type { Owed } from "../owed";

/**
 * Wiring debts use the compiler’s circuit measures and the checks’ fitting and cable facts.
 * Room lighting, outlet coverage, kitchen circuits and alarms are owed with the room and storey duties.
 * A house with no wiring at all owes its panel as any other does: having none of it cannot read better than having some.
 */
export function electricalObligations(ctx: LedgerContext, out: Owed): void {
  const built = ctx.building;
  if (!built) return;
  const { panels, circuits, devices, wires } = built.facts.electrical;

  {
    const house: Subject = { key: "house", elementIds: [] };
    const m = { measured: panels.length, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
    out.add(panels.length > 0 ? proven("electrical.panel", house, m, ok("panel-drawn")) : failed("electrical.panel", house, m, { code: "no-panel", params: {} }, { code: "add-panel", params: {} }));
  }
  for (const p of panels) {
    out.add(panelSpacesFrom(p));
    const f = built.facts.fittings.get(p.id);
    const placed = f ? fittingPlacementFrom({ key: p.id, elementIds: [p.id], levelId: p.storey }, f) : null;
    if (placed) out.add(placed);
  }

  for (const c of circuits) {
    const s: Subject = { key: c.id, elementIds: [c.id], levelId: c.storey };
    const limit = continuousLimitVa(c.amps, c.poles);
    out.add(
      compare(
        "electrical.circuit-load",
        s,
        { measured: round(c.loadVa, 0), required: round(limit, 0), unit: "va", test: "at-most", exact: c.loadVa, basis: BASIS.cecCircuitLoading },
        { measuredAgainstStandIn: true, detail: { code: "circuit-overloaded", params: { breakerAmps: c.amps } }, satisfy: { code: "split-circuit-or-raise-breaker", params: { limitVa: round(limit, 0) } } },
      ),
    );
    const need = minGaugeForAmps(c.amps);
    out.add(
      compare(
        "electrical.circuit-wire",
        s,
        { measured: c.gauge, required: need, unit: "awg", test: "at-most", basis: BASIS.cecConductorAmpacity },
        { measuredAgainstStandIn: true, detail: { code: "wire-too-thin", params: { breakerAmps: c.amps } }, satisfy: { code: "thicken-wire", params: { toAwg: need } } },
      ),
    );
    const onPanel = circuitPanelFrom(c);
    out.add(onPanel.protection);
    out.add(onPanel.connected);
  }

  for (const d of devices) {
    const s: Subject = { key: d.id, elementIds: [d.id], levelId: d.storey };
    out.add(deviceConnectedFrom(d));
    const f = built.facts.fittings.get(d.id);
    if (f) out.add(fittingRoomFrom({ ...s, roomId: f.room }, f, d.kind === "exterior-light"));
    const df: ElementFacts = { kind: "electrical.device", type: d.kind, levelId: d.storey };
    if (owes("electrical.gfci", df)) out.add(gfciFrom(d));
    if (owes("electrical.switch", df)) out.add(switchFrom(d));
    const placed = f ? fittingPlacementFrom(s, f) : null;
    if (placed) out.add(placed);
  }
  for (const w of wires) {
    const s: Subject = { key: w.id, elementIds: [w.id], levelId: w.storey };
    out.add(wireConnectedFrom(w));
    out.add(byCheck("clearance.service-run", s, BASIS.ruleOfThumb));
    out.add(byCheck("clearance.service-structure", s, BASIS.ruleOfThumb));
  }
}
