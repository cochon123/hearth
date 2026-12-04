import { isRoom } from "@hearth/engine/src/core/model/guards";
import { houseClimate } from "@hearth/engine/src/core/model/settings";
import { OVERSIZE_WARN } from "@hearth/engine/src/systems/hvac/catalog";
import { isHvacDuct, isHvacEquipment, isHvacRegister, isHvacThermostat, isHvacZone } from "@hearth/engine/src/systems/hvac/elements";
import { ductCapacityCfm, downstreamCfmMap } from "@hearth/engine/src/systems/hvac/flow";
import { houseLoad } from "@hearth/engine/src/systems/hvac/loads";
import { plantCoolingW } from "@hearth/engine/src/systems/hvac/helpers";
import { exhaustOf } from "../air";
import { registerRoomOf } from "../exposure";
import { BASIS } from "../basis";
import { owes } from "../duties";
import { factsOf } from "../facts";
import type { LedgerContext } from "../context";
import { ductFedOf, flexLengthOf } from "../measures";
import { byCheck, failed, needsInput, ok, proven, round, type Subject } from "../make";
import type { Owed } from "../owed";
import { fittingPlacementFrom } from "../building-measures";

/** Heating and air: no clause is cited anywhere in the engine's rules, so each rests on a rule of thumb. */
export function hvacObligations(ctx: LedgerContext, out: Owed): void {
  const { model } = ctx;
  const fitting = (id: string) => ctx.building?.facts.fittings.get(ctx.building.forward(id));
  const els = Object.values(model.elements);
  const equipment = els.filter(isHvacEquipment);
  const registers = els.filter(isHvacRegister);
  const ducts = els.filter(isHvacDuct);
  const stats = els.filter(isHvacThermostat);
  const zones = els.filter(isHvacZone);
  const rooms = els.filter(isRoom);
  const basis = BASIS.ruleOfThumb;
  const any = equipment.length + registers.length + ducts.length + stats.length + zones.length > 0;

  for (const room of rooms) {
    const rf = factsOf(room, model);
    // (the room's supply is the building's, written with its other duties in `roomObligations`; the exhaust still reads the drawn room)
    if (!owes("hvac.room-supply", rf)) continue;
    if (owes("hvac.exhaust", rf)) out.add(exhaustOf(model, room));
  }
  if (any) for (const level of model.levels) out.add(byCheck("hvac.level-return", { key: `level:${level.id}`, elementIds: [], levelId: level.id }, basis));

  for (const r of registers) {
    out.add(registerRoomOf(model, r));
    const f = fitting(r.id);
    const placed = f ? fittingPlacementFrom({ key: r.id, elementIds: [r.id], levelId: r.levelId }, f, true) : null;
    if (placed) out.add(placed);
  }
  for (const t of stats) {
    const f = fitting(t.id);
    const placed = f ? fittingPlacementFrom({ key: t.id, elementIds: [t.id], levelId: t.levelId }, f) : null;
    if (placed) out.add(placed);
  }
  for (const z of zones) out.add(byCheck("hvac.zone-control", { key: z.id, elementIds: [z.id], levelId: z.levelId }, basis));

  // A duct has to carry the air it is asked for. Both numbers are the engine's own.
  const demand = downstreamCfmMap(model);
  for (const d of ducts) {
    const s: Subject = { key: d.id, elementIds: [d.id], levelId: d.levelId };
    const need = (demand.get(d.id) ?? 0) * 0.95;
    const cap = ductCapacityCfm(d);
    if (need > 0 && cap > 0) {
      const m = { measured: round(cap, 0), required: round(need, 0), unit: "cfm" as const, test: "at-least" as const, basis };
      out.add(
        cap >= need
          ? proven("hvac.duct-size", s, m, ok("duct-carries-air"))
          : failed("hvac.duct-size", s, m, { code: "duct-too-small", params: {} }, { code: "enlarge-duct", params: { carriesCfm: round(need, 0) } }),
      );
    } else {
      out.add(byCheck("hvac.duct-size", s, basis));
    }
    // The engine limits a flexible branch's length and asks a trunk or return to meet its unit on its own floor. Other ducts owe neither.
    const long = flexLengthOf(d as never);
    if (long) out.add(long);
    const fed = ductFedOf(model, d);
    if (fed) out.add(fed);
    out.add(byCheck("clearance.service-run", s, basis));
    out.add(byCheck("clearance.service-structure", s, basis));
  }

  // The plant against the house's own cooling load.
  const plant = equipment.some((e) => ["air-handler", "heat-pump-outdoor", "mini-split-outdoor", "furnace"].includes(e.equipmentType));
  if (rooms.length > 0 && any) {
    const house: Subject = { key: "house", elementIds: [] };
    const climateKnown = !!model.settings?.location?.country;
    const load = houseLoad(model, houseClimate(model.settings));
    const cooling = plantCoolingW(model);
    if (load.coolingW > 50) {
      const m = { measured: round(cooling, 0), required: round(load.coolingW, 0), unit: "watt" as const, test: "at-least" as const, basis };
      const anchors = equipment.map((e) => e.id);
      // No plant at all fails whatever the climate: nothing is cooling nothing. A plant that exists but cannot be sized without the climate waits for it.
      if (!plant) out.add(failed("hvac.plant-capacity", house, m, { code: "no-plant", params: {} }, { code: "size-plant", params: { atLeastWatts: round(load.coolingW, 0), atMostWatts: round(load.coolingW * OVERSIZE_WARN, 0) } }), anchors);
      else if (!climateKnown) out.add(needsInput("hvac.plant-capacity", house, m, [{ what: "house.location", elementIds: [] }], { code: "climate-assumed", params: {} }), anchors);
      else if (cooling < load.coolingW) out.add(failed("hvac.plant-capacity", house, m, { code: "plant-too-small", params: {} }, { code: "size-plant", params: { atLeastWatts: round(load.coolingW, 0), atMostWatts: round(load.coolingW * OVERSIZE_WARN, 0) } }), anchors);
      else out.add(proven("hvac.plant-capacity", house, m, ok("plant-covers-load")), anchors);
    }
  }
  for (const e of equipment) {
    if (owes("hvac.mini-split", factsOf(e))) out.add(byCheck("hvac.mini-split", { key: e.id, elementIds: [e.id], levelId: e.levelId }, basis));
  }
}
