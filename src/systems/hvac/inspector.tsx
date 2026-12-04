"use client";

import { useEditorSession } from "@/editor/session-context";
import { formatModelLength } from "@/core/geometry/units";
import { houseClimate } from "@/core/model/settings";
import type { HouseElement } from "@/core/model/elements";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DUCT_MATERIAL_LABELS,
  DUCT_TYPE_LABELS,
  EQUIPMENT_LABELS,
  REGISTER_LABELS,
  registerSizeMm,
} from "@/systems/hvac/catalog";
import {
  HVAC_DUCT_MATERIALS,
  HVAC_DUCT_SHAPES,
  HVAC_DUCT_TYPES,
  HVAC_EQUIPMENT_TYPES,
  HVAC_REGISTER_TYPES,
  isHvacDuct,
  isHvacEquipment,
  isHvacRegister,
  isHvacThermostat,
  isHvacZone,
} from "@/systems/hvac/elements";
import { polylineLength } from "@/core/geometry/points";
import { hvacEquipmentOf, hvacZonesOf, roomsOf } from "@/systems/hvac/helpers";
import { HvacLoadSummary } from "./load-summary";
import { GenericInspector } from "@/editor/inspectors/GenericInspector";
import { InspectorField } from "@/editor/inspectors/fields";
import { NameField, usePatch } from "@/systems/inspector-fields";



function NumberField({
  value,
  onCommit,
  step = 1,
}: {
  value: number;
  onCommit: (n: number) => void;
  step?: number;
}) {
  return (
    <Input
      type="number"
      step={step}
      className="font-mono"
      key={value}
      defaultValue={value}
      onBlur={(e) => {
        const n = Number.parseFloat(e.target.value);
        if (Number.isFinite(n) && n >= 0) onCommit(n);
      }}
    />
  );
}

export function HvacInspector({ element }: { element: HouseElement }) {
  if (isHvacEquipment(element)) return <EquipmentFields element={element} />;
  if (isHvacRegister(element)) return <RegisterFields element={element} />;
  if (isHvacDuct(element)) return <DuctFields element={element} />;
  if (isHvacThermostat(element)) return <ThermostatFields element={element} />;
  if (isHvacZone(element)) return <ZoneFields element={element} />;
  return <GenericInspector element={element} />;
}

function EquipmentFields({
  element,
}: {
  element: import("@/systems/hvac/elements").HvacEquipmentElement;
}) {
  const patch = usePatch();
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Type">
        <Select
          value={element.equipmentType}
          onValueChange={(v) => {
            if (v) patch(element.id, { equipmentType: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HVAC_EQUIPMENT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {EQUIPMENT_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Capacity kW">
          <NumberField
            value={element.capacityKw ?? 0}
            step={0.1}
            onCommit={(n) => patch(element.id, { capacityKw: n })}
          />
        </InspectorField>
        <InspectorField label="CFM">
          <NumberField value={element.cfm ?? 0} onCommit={(n) => patch(element.id, { cfm: n })} />
        </InspectorField>
      </div>
      <InspectorField label="Rotation (degrees)">
        <NumberField value={element.rotation} onCommit={(n) => patch(element.id, { rotation: n })} />
      </InspectorField>
    </div>
  );
}

function RegisterFields({
  element,
}: {
  element: import("@/systems/hvac/elements").HvacRegisterElement;
}) {
  const patch = usePatch();
  const { model, dispatch } = useEditorSession();
  const climate = houseClimate(model.settings);
  const rooms = roomsOf(model, element.levelId);
  const [widthMm, heightMm] = registerSizeMm(element);
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Type">
        <Select
          value={element.registerType}
          onValueChange={(v) => {
            if (v) patch(element.id, { registerType: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HVAC_REGISTER_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {REGISTER_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Width mm">
          <NumberField
            value={widthMm}
            onCommit={(n) => patch(element.id, { sizeMm: [n, heightMm] })}
          />
        </InspectorField>
        <InspectorField label="Height mm">
          <NumberField
            value={heightMm}
            onCommit={(n) => patch(element.id, { sizeMm: [widthMm, n] })}
          />
        </InspectorField>
      </div>
      <InspectorField label="Design CFM">
        <NumberField value={element.cfmDesign} onCommit={(n) => patch(element.id, { cfmDesign: n })} />
      </InspectorField>
      <InspectorField label="Room">
        <Select
          value={element.roomId ?? ""}
          onValueChange={(v) => {
            if (v) patch(element.id, { roomId: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Unassigned" />
          </SelectTrigger>
          <SelectContent>
            {rooms.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <Button
        size="sm"
        variant="outline"
        onClick={() => dispatch({ type: "hvac.balanceRegister", payload: { id: element.id, climate } })}
      >
        Balance to design CFM
      </Button>
    </div>
  );
}

function DuctFields({ element }: { element: import("@/systems/hvac/elements").HvacDuctElement }) {
  const patch = usePatch();
  const { dispatch, model } = useEditorSession();
  const len = polylineLength(element.points);
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Type">
        <Select
          value={element.ductType}
          onValueChange={(v) => {
            if (v) patch(element.id, { ductType: v });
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
      </InspectorField>
      <InspectorField label="Shape">
        <Select
          value={element.shape}
          onValueChange={(v) => {
            if (v) patch(element.id, { shape: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {HVAC_DUCT_SHAPES.map((t) => (
              <SelectItem key={t} value={t}>
                {t === "round" ? "Round" : "Rectangular"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      {element.shape === "round" ? (
        <InspectorField label="Diameter mm">
          <NumberField
            value={element.diameterMm ?? 150}
            onCommit={(n) => patch(element.id, { diameterMm: n })}
          />
        </InspectorField>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <InspectorField label="Width mm">
            <NumberField
              value={element.sizeMm?.[0] ?? 300}
              onCommit={(n) => patch(element.id, { sizeMm: [n, element.sizeMm?.[1] ?? 150] })}
            />
          </InspectorField>
          <InspectorField label="Height mm">
            <NumberField
              value={element.sizeMm?.[1] ?? 150}
              onCommit={(n) => patch(element.id, { sizeMm: [element.sizeMm?.[0] ?? 300, n] })}
            />
          </InspectorField>
        </div>
      )}
      <InspectorField label="Material">
        <Select
          value={element.material}
          onValueChange={(v) => {
            if (v) patch(element.id, { material: v });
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
      </InspectorField>
      <InspectorField label="Length">
        <p className="font-mono text-sm">{formatModelLength(model, len)}</p>
      </InspectorField>
      <Button
        size="sm"
        variant="outline"
        onClick={() => dispatch({ type: "hvac.autoSizeDuct", payload: { id: element.id } })}
      >
        Auto-size from downstream
      </Button>
    </div>
  );
}

function ThermostatFields({
  element,
}: {
  element: import("@/systems/hvac/elements").HvacThermostatElement;
}) {
  const patch = usePatch();
  const { model } = useEditorSession();
  const zones = hvacZonesOf(model);
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Zone">
        <Select
          value={element.zoneId ?? ""}
          onValueChange={(v) => {
            if (v) patch(element.id, { zoneId: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Unassigned" />
          </SelectTrigger>
          <SelectContent>
            {zones.map((z) => (
              <SelectItem key={z.id} value={z.id}>
                {z.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <InspectorField label="Mount height mm">
        <NumberField
          value={element.mountHeightMm}
          onCommit={(n) => patch(element.id, { mountHeightMm: n })}
        />
      </InspectorField>
    </div>
  );
}

function ZoneFields({ element }: { element: import("@/systems/hvac/elements").HvacZoneElement }) {
  const patch = usePatch();
  const { model } = useEditorSession();
  const rooms = roomsOf(model);
  const plant = hvacEquipmentOf(model).filter(
    (e) =>
      e.equipmentType === "air-handler" ||
      e.equipmentType === "furnace" ||
      e.equipmentType === "heat-pump-outdoor" ||
      e.equipmentType === "mini-split-outdoor",
  );
  const toggleRoom = (id: string) => {
    const has = element.roomIds.includes(id);
    patch(element.id, {
      roomIds: has ? element.roomIds.filter((r) => r !== id) : [...element.roomIds, id],
    });
  };
  return (
    <div className="grid gap-4">
      <NameField element={element} fallback="Zone" />
      <InspectorField label="Equipment">
        <Select
          value={element.equipmentId ?? ""}
          onValueChange={(v) => {
            if (v) patch(element.id, { equipmentId: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Unassigned" />
          </SelectTrigger>
          <SelectContent>
            {plant.map((e) => (
              <SelectItem key={e.id} value={e.id}>
                {e.name ?? e.equipmentType}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <div className="grid gap-1.5">
        <span className="text-fine font-medium tracking-wide text-muted-foreground uppercase">Rooms</span>
        <ul className="grid gap-1">
          {rooms.map((r) => {
            const on = element.roomIds.includes(r.id);
            return (
              <li key={r.id}>
                <Button variant="plain"
                  type="button"
                  onClick={() => toggleRoom(r.id)}
                  className={`flex w-full items-center justify-between rounded-md border px-2 py-1 text-left text-xs ${
                    on
                      ? "border-[#6ec9b8]/50 bg-[#6ec9b8]/10 text-foreground"
                      : "border-border/60 text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5"
                  }`}
                >
                  <span>{r.name}</span>
                  <span className="font-mono text-[10px]">{on ? "in" : "out"}</span>
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export function HvacEmpty() {
  const { api, model } = useEditorSession();
  const zones = hvacZonesOf(model);
  return (
    <div className="grid gap-4">
      <HvacLoadSummary />
      {zones.length > 0 ? (
        <>
          <Separator />
          <p className="text-fine font-medium tracking-[0.18em] text-muted-foreground uppercase">Zones</p>
          <ul className="grid gap-1">
            {zones.map((z) => (
              <li key={z.id}>
                <Button variant="plain"
                  type="button"
                  onClick={() => api.select([z.id])}
                  className="flex w-full items-center justify-between rounded-md border border-border/60 px-2 py-1.5 text-left text-xs transition-colors duration-(--duration-quick) ease-out hover:border-[#6ec9b8]/40"
                >
                  <span>{z.name}</span>
                  <span className="font-mono text-[10px] text-muted-foreground">{z.roomIds.length} rooms</span>
                </Button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="text-fine tracking-wide text-muted-foreground/80 uppercase">Shortcuts</p>
      <ul className="grid gap-1 font-mono text-xs text-muted-foreground">
        <li>V  Select</li>
        <li>E  Equipment</li>
        <li>G  Register</li>
        <li>U  Duct</li>
        <li>T  Thermostat</li>
      </ul>
    </div>
  );
}
