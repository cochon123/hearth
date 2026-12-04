"use client";

import { AirVent } from "lucide-react";
import { useEditorSession } from "@/editor/session-context";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { houseClimate } from "@/core/model/settings";
import {
  DUCT_MATERIAL_LABELS,
  DUCT_SHAPE_LABELS,
  DUCT_TYPE_LABELS,
  EQUIPMENT_LABELS,
  REGISTER_LABELS,
} from "@/systems/hvac/catalog";
import { EQUIPMENT_ICONS } from "./equipment-icons";
import {
  HVAC_DUCT_MATERIALS,
  HVAC_DUCT_SHAPES,
  HVAC_DUCT_TYPES,
  HVAC_EQUIPMENT_TYPES,
  HVAC_REGISTER_TYPES,
  type HvacEquipmentType,
  type HvacRegisterType,
} from "@/systems/hvac/elements";
import { HvacLoadSummary } from "./load-summary";
import { CLIMATE_LABELS, CLIMATE_PRESETS, type ClimatePreset } from "@/systems/hvac/loads";
import { useHvacUi } from "./store";

export function HvacPalette() {
  const { api, model, dispatch } = useEditorSession();
  const climate = houseClimate(model.settings);
  const equipmentType = useHvacUi((s) => s.equipmentType);
  const registerType = useHvacUi((s) => s.registerType);
  const ductType = useHvacUi((s) => s.ductType);
  const ductShape = useHvacUi((s) => s.ductShape);
  const ductMaterial = useHvacUi((s) => s.ductMaterial);
  const diameterMm = useHvacUi((s) => s.diameterMm);

  const pickEquipment = (type: HvacEquipmentType) => {
    useHvacUi.getState().setEquipmentType(type);
    api.setTool("equipment");
  };
  const pickRegister = (type: HvacRegisterType) => {
    useHvacUi.getState().setRegisterType(type);
    api.setTool("register");
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <p className="text-fine font-medium tracking-[0.18em] text-muted-foreground uppercase">Climate</p>
        <Select
          value={climate}
          onValueChange={(v) => {
            if (!v) return;
            dispatch(
              { type: "house.updateSettings", payload: { settings: { climate: v as ClimatePreset } } },
              "Climate",
            );
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CLIMATE_PRESETS.map((c) => (
              <SelectItem key={c} value={c}>
                {CLIMATE_LABELS[c]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="grid gap-2">
        <p className="text-fine font-medium tracking-[0.18em] text-muted-foreground uppercase">Equipment</p>
        <div className="grid grid-cols-2 gap-1.5">
          {HVAC_EQUIPMENT_TYPES.map((type) => {
            const Icon = EQUIPMENT_ICONS[type];
            const on = equipmentType === type;
            return (
              <Button
                key={type}
                type="button"
                size="sm"
                variant={on ? "secondary" : "outline"}
                className="h-auto justify-start gap-2 px-2 py-1.5 text-left text-fine whitespace-normal"
                onClick={() => pickEquipment(type)}
              >
                <Icon className="size-3.5 shrink-0 text-[#6ec9b8]" />
                <span>{EQUIPMENT_LABELS[type]}</span>
              </Button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-fine font-medium tracking-[0.18em] text-muted-foreground uppercase">Registers</p>
        <div className="grid gap-1">
          {HVAC_REGISTER_TYPES.map((type) => {
            const on = registerType === type;
            return (
              <Button variant="plain"
                key={type}
                type="button"
                onClick={() => pickRegister(type)}
                className={`flex items-center justify-between rounded-md border px-2 py-1.5 text-left text-xs ${
                  on
                    ? "border-[#6ec9b8]/50 bg-[#6ec9b8]/10"
                    : "border-border/60 text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5"
                }`}
              >
                <span>{REGISTER_LABELS[type]}</span>
                <AirVent className="size-3.5 text-[#6ec9b8]" />
              </Button>
            );
          })}
        </div>
      </div>

      <div className="grid gap-2">
        <p className="text-fine font-medium tracking-[0.18em] text-muted-foreground uppercase">Duct</p>
        <Select
          value={ductType}
          onValueChange={(v) => {
            if (v) {
              useHvacUi.getState().setDuctType(v as typeof ductType);
              api.setTool("duct");
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HVAC_DUCT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {DUCT_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="grid grid-cols-2 gap-1.5">
          <Select
            value={ductShape}
            onValueChange={(v) => {
              if (v) useHvacUi.getState().setDuctShape(v as typeof ductShape);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HVAC_DUCT_SHAPES.map((t) => (
                <SelectItem key={t} value={t}>
                  {DUCT_SHAPE_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select
            value={ductMaterial}
            onValueChange={(v) => {
              if (v) useHvacUi.getState().setDuctMaterial(v as typeof ductMaterial);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {HVAC_DUCT_MATERIALS.map((t) => (
                <SelectItem key={t} value={t}>
                  {DUCT_MATERIAL_LABELS[t]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {ductShape === "round" ? (
          <Select
            value={String(diameterMm)}
            onValueChange={(v) => {
              if (v) useHvacUi.getState().setDiameterMm(Number(v));
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[100, 125, 150, 175, 200, 250, 300, 350, 400].map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {d} mm
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>

      <Separator />
      <HvacLoadSummary compact />
      <p className="text-[10px] leading-relaxed text-muted-foreground">
        Loads use a simplified Manual-J estimate. Enter finishes a duct run.
      </p>
    </div>
  );
}
