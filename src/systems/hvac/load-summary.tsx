"use client";

import { useEditorSession } from "@/editor/session-context";
import { formatModelArea, MM2_PER_M2 } from "@/core/geometry/units";
import { houseClimate } from "@/core/model/settings";
import { Button } from "@/components/ui/button";
import { findPlantEquipment } from "@/systems/hvac/helpers";
import { CLIMATE_LABELS, houseLoad, type ClimatePreset } from "@/systems/hvac/loads";

export function HvacLoadSummary({ compact = false }: { compact?: boolean }) {
  const { model, api } = useEditorSession();
  const climate = houseClimate(model.settings);
  const load = houseLoad(model, climate);
  const rooms = load.rooms.filter((r) => r.conditioned);
  const plant = findPlantEquipment(model, api.activeLevelId) ?? findPlantEquipment(model);

  return (
    <div className="grid gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[11px] font-medium tracking-[0.18em] text-muted-foreground uppercase">
          Load summary
        </p>
        <p className="font-mono text-[10px] text-[#6ec9b8]">{CLIMATE_LABELS[climate]}</p>
      </div>
      {!compact ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="text-[10px] tracking-wide text-muted-foreground uppercase">
                <th className="pb-1.5 font-medium">Room</th>
                <th className="pb-1.5 text-right font-medium">Area</th>
                <th className="pb-1.5 text-right font-medium">Heat</th>
                <th className="pb-1.5 text-right font-medium">Cool</th>
                <th className="pb-1.5 text-right font-medium">CFM</th>
              </tr>
            </thead>
            <tbody>
              {rooms.map((r) => (
                <tr key={r.roomId} className="border-t border-border/40">
                  <td className="py-1 pr-2 text-foreground/90">{r.name}</td>
                  <td className="py-1 text-right font-mono text-muted-foreground">
                    {formatModelArea(model, r.areaM2 * MM2_PER_M2)}
                  </td>
                  <td className="py-1 text-right font-mono">{Math.round(r.heatingW)}</td>
                  <td className="py-1 text-right font-mono">{Math.round(r.coolingW)}</td>
                  <td className="py-1 text-right font-mono text-[#6ec9b8]">{Math.round(r.cfm)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {rooms.length === 0 ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          Draw rooms in Architecture to run a load calculation.
        </p>
      ) : null}
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px]">
        <dt className="text-muted-foreground">Heating</dt>
        <dd className="text-right">{Math.round(load.heatingW)} W</dd>
        <dt className="text-muted-foreground">Cooling</dt>
        <dd className="text-right">{Math.round(load.coolingW)} W</dd>
        <dt className="text-muted-foreground">Supply air</dt>
        <dd className="text-right">{Math.round(load.cfm)} CFM</dd>
        <dt className="text-muted-foreground">Suggested plant</dt>
        <dd className="text-right text-[#6ec9b8]">
          {load.suggestedTons.toFixed(1)} t · {load.suggestedKw.toFixed(1)} kW
        </dd>
        <dt className="text-muted-foreground">Trunk / branch</dt>
        <dd className="text-right">
          {load.trunkDiameterMm} / {load.branchDiameterMm} mm
        </dd>
      </dl>
      <HvacQuickActions climate={climate} equipmentId={plant?.id} compact={compact} />
    </div>
  );
}

function HvacQuickActions({
  climate,
  equipmentId,
  compact,
}: {
  climate: ClimatePreset;
  equipmentId?: string;
  compact?: boolean;
}) {
  const { api, dispatch } = useEditorSession();
  const run = (type: "hvac.autoRegisters" | "hvac.autoDuct" | "hvac.autoZone" | "hvac.seed") => {
    if (type === "hvac.autoRegisters") {
      dispatch({ type, payload: { levelId: api.activeLevelId, climate } });
      return;
    }
    if (type === "hvac.autoDuct") {
      if (!equipmentId) return;
      dispatch({ type, payload: { levelId: api.activeLevelId, equipmentId } });
      return;
    }
    if (type === "hvac.autoZone") {
      dispatch({ type, payload: {} });
      return;
    }
    dispatch({ type, payload: {} });
  };
  return (
    <div className="grid gap-1.5">
      <Button size="sm" variant="outline" onClick={() => run("hvac.autoRegisters")}>
        Auto-place registers
      </Button>
      <Button size="sm" variant="outline" disabled={!equipmentId} onClick={() => run("hvac.autoDuct")}>
        Auto-route ducts
      </Button>
      <Button size="sm" variant="outline" onClick={() => run("hvac.autoZone")}>
        Auto-zone
      </Button>
      {!compact ? (
        <Button size="sm" variant="secondary" onClick={() => run("hvac.seed")}>
          Seed sample HVAC
        </Button>
      ) : null}
    </div>
  );
}
