"use client";

import { useEditorSession } from "@/editor/session-context";
import { formatModelLength } from "@/core/geometry/units";
import type { HouseElement } from "@/core/model/elements";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DEVICE_SPECS, SWITCH_TYPES, continuousLimitVa, gaugeForAmps } from "@/systems/electrical/catalog";
import {
  BREAKER_AMPS,
  CABLE_TYPES,
  CIRCUIT_PROTECTIONS,
  ELECTRICAL_DEVICE_TYPES,
  MAIN_AMPS,
  WIRE_GAUGES,
  isElectricalCircuit,
  isElectricalDevice,
  isElectricalPanel,
  isElectricalWireRun,
  type BreakerAmps,
  type CableType,
  type CircuitProtection,
  type ElectricalCircuitElement,
  type ElectricalDeviceElement,
  type ElectricalDeviceType,
  type ElectricalPanelElement,
  type ElectricalWireRunElement,
  type MainAmps,
  type WireGauge,
} from "@/systems/electrical/elements";
import {
  circuitLoadVa,
  circuitsForPanel,
  devicesIn,
  devicesOnCircuit,
  devicesOnLevel,
  panelsIn,
} from "@/systems/electrical/geometry";
import { polylineLength } from "@/core/geometry/points";
import { setElectricalCircuitId } from "./ui-state";
import { GenericInspector } from "@/editor/inspectors/GenericInspector";
import { InspectorField } from "@/editor/inspectors/fields";
import { NameField, usePatch } from "@/systems/inspector-fields";



export function ElectricalInspector({ element }: { element: HouseElement }) {
  if (isElectricalDevice(element)) return <DeviceFields element={element} />;
  if (isElectricalWireRun(element)) return <WireFields element={element} />;
  if (isElectricalCircuit(element)) return <CircuitFields element={element} />;
  if (isElectricalPanel(element)) return <PanelFields element={element} />;
  return <GenericInspector element={element} />;
}

function DeviceFields({ element }: { element: ElectricalDeviceElement }) {
  const { model, dispatch } = useEditorSession();
  const patch = usePatch();
  const circuits = Object.values(model.elements).filter(isElectricalCircuit);
  const switches = devicesOnLevel(model, element.levelId).filter((d) => SWITCH_TYPES.has(d.deviceType));
  const isSwitch = SWITCH_TYPES.has(element.deviceType);
  const lights = devicesOnLevel(model, element.levelId).filter(
    (d) => d.deviceType.includes("light") || d.deviceType === "fan" || d.deviceType === "pendant",
  );

  return (
    <div className="grid gap-4">
      <InspectorField label="Type">
        <Select
          value={element.deviceType}
          onValueChange={(v) => {
            if (!v) return;
            const type = v as ElectricalDeviceType;
            const spec = DEVICE_SPECS[type];
            patch(element.id, {
              deviceType: type,
              wattsOrVa: spec.wattsOrVa,
              name: element.label ?? spec.label,
            });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ELECTRICAL_DEVICE_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {DEVICE_SPECS[t].label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <InspectorField label="Circuit">
        <Select
          value={element.circuitId ?? "__none__"}
          onValueChange={(v) => {
            if (!v) return;
            patch(element.id, { circuitId: v === "__none__" ? undefined : v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Unassigned" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">Unassigned</SelectItem>
            {circuits.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.label} · {c.breakerAmps} A
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <InspectorField label="Mount height (mm)">
        <Input
          type="number"
          className="font-mono"
          key={element.mountHeightMm}
          defaultValue={element.mountHeightMm}
          onBlur={(e) => {
            const n = Number.parseFloat(e.target.value);
            if (Number.isFinite(n) && n >= 0) patch(element.id, { mountHeightMm: n });
          }}
        />
      </InspectorField>
      <InspectorField label="Label">
        <Input
          key={element.label ?? element.name}
          defaultValue={element.label ?? ""}
          onBlur={(e) =>
            patch(element.id, { label: e.target.value || undefined, name: e.target.value || undefined })
          }
        />
      </InspectorField>
      {isSwitch ? (
        <InspectorField label="Controls">
          <div className="grid max-h-40 gap-1 overflow-y-auto">
            {lights.length === 0 ? (
              <p className="text-xs text-muted-foreground">No lighting devices on this level.</p>
            ) : (
              lights.map((light) => {
                const on = (element.controlledByIds ?? []).includes(light.id);
                return (
                  <Button variant="plain"
                    key={light.id}
                    type="button"
                    className="flex items-center justify-between rounded-md border border-border/60 px-2 py-1 text-left text-xs transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5"
                    onClick={() => {
                      const cur = new Set(element.controlledByIds ?? []);
                      if (cur.has(light.id)) cur.delete(light.id);
                      else cur.add(light.id);
                      patch(element.id, { controlledByIds: [...cur] });
                    }}
                  >
                    <span>{light.label ?? light.name ?? DEVICE_SPECS[light.deviceType].label}</span>
                    <span className="font-mono text-muted-foreground">{on ? "On" : "Off"}</span>
                  </Button>
                );
              })
            )}
          </div>
        </InspectorField>
      ) : null}
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!element.circuitId}
        onClick={() => {
          if (!element.circuitId) return;
          setElectricalCircuitId(element.circuitId);
          dispatch({
            type: "electrical.assignDevices",
            payload: { circuitId: element.circuitId, deviceIds: [element.id] },
          });
        }}
      >
        Assign to circuit
      </Button>
      {!isSwitch && switches.length > 0 ? (
        <p className="text-fine leading-relaxed text-muted-foreground">
          Load {element.wattsOrVa} VA. Switches that list this device under Controls will draw a dashed arc on the plan when either is selected.
        </p>
      ) : (
        <p className="text-fine text-muted-foreground">Load {element.wattsOrVa} VA.</p>
      )}
    </div>
  );
}

function WireFields({ element }: { element: ElectricalWireRunElement }) {
  const { model } = useEditorSession();
  const patch = usePatch();
  const circuits = Object.values(model.elements).filter(isElectricalCircuit);
  const length = polylineLength(element.points);
  return (
    <div className="grid gap-4">
      <InspectorField label="Circuit">
        <Select
          value={element.circuitId ?? "__none__"}
          onValueChange={(v) => {
            if (!v) return;
            patch(element.id, { circuitId: v === "__none__" ? undefined : v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__none__">Unassigned</SelectItem>
            {circuits.map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Gauge (AWG)">
          <Select
            value={String(element.gauge)}
            onValueChange={(v) => {
              if (!v) return;
              patch(element.id, { gauge: Number(v) as WireGauge });
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {WIRE_GAUGES.map((g) => (
                <SelectItem key={g} value={String(g)}>
                  {g} AWG
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </InspectorField>
        <InspectorField label="Length">
          <p className="font-mono text-sm">{formatModelLength(model, length)}</p>
        </InspectorField>
      </div>
      <InspectorField label="Cable">
        <Select
          value={element.cableType}
          onValueChange={(v) => {
            if (v) patch(element.id, { cableType: v as CableType });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CABLE_TYPES.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
    </div>
  );
}

function CircuitFields({ element }: { element: ElectricalCircuitElement }) {
  const { model, dispatch } = useEditorSession();
  const patch = usePatch();
  const onCircuit = devicesOnCircuit(model, element.id);
  const load = circuitLoadVa(model, element.id);
  const limit = continuousLimitVa(element.breakerAmps, element.poles);
  const pct = limit === 0 ? 0 : Math.min(140, (load / limit) * 100);

  return (
    <div className="grid gap-4">
      <InspectorField label="Label">
        <Input
          key={element.label}
          defaultValue={element.label}
          onBlur={(e) => patch(element.id, { label: e.target.value || element.label, name: e.target.value })}
        />
      </InspectorField>
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Breaker">
          <Select
            value={String(element.breakerAmps)}
            onValueChange={(v) => {
              if (!v) return;
              const amps = Number(v) as BreakerAmps;
              patch(element.id, { breakerAmps: amps, wireGauge: gaugeForAmps(amps) });
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {BREAKER_AMPS.map((a) => (
                <SelectItem key={a} value={String(a)}>
                  {a} A
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </InspectorField>
        <InspectorField label="Poles">
          <Select
            value={String(element.poles)}
            onValueChange={(v) => {
              if (v) patch(element.id, { poles: Number(v) as 1 | 2 });
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="1">1-pole</SelectItem>
              <SelectItem value="2">2-pole</SelectItem>
            </SelectContent>
          </Select>
        </InspectorField>
      </div>
      <InspectorField label="Protection">
        <Select
          value={element.protection}
          onValueChange={(v) => {
            if (v) patch(element.id, { protection: v as CircuitProtection });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CIRCUIT_PROTECTIONS.map((p) => (
              <SelectItem key={p} value={p}>
                {p.toUpperCase()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <LoadBar pct={pct} load={load} limit={limit} />
      <Separator />
      <p className="text-fine font-medium tracking-wide text-muted-foreground uppercase">Devices</p>
      {onCircuit.length === 0 ? (
        <p className="text-xs text-muted-foreground">No devices on this circuit. Use the Circuit tool to assign them.</p>
      ) : (
        <ul className="grid gap-1 text-xs">
          {onCircuit.map((d) => (
            <li key={d.id} className="flex justify-between gap-2 font-mono text-muted-foreground">
              <span className="truncate text-foreground">{d.label ?? d.name ?? DEVICE_SPECS[d.deviceType].label}</span>
              <span>{d.wattsOrVa} VA</span>
            </li>
          ))}
        </ul>
      )}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => dispatch({ type: "electrical.autoWire", payload: { circuitId: element.id } })}
      >
        Auto-wire this circuit
      </Button>
    </div>
  );
}

function PanelFields({ element }: { element: ElectricalPanelElement }) {
  const { dispatch } = useEditorSession();
  const patch = usePatch();
  return (
    <div className="grid gap-4">
      <NameField element={element} fallback="Main panel" />
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Main">
          <Select
            value={String(element.mainAmps)}
            onValueChange={(v) => {
              if (v) patch(element.id, { mainAmps: Number(v) as MainAmps });
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MAIN_AMPS.map((a) => (
                <SelectItem key={a} value={String(a)}>
                  {a} A
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </InspectorField>
        <InspectorField label="Spaces">
          <Input
            type="number"
            className="font-mono"
            key={element.spaces}
            defaultValue={element.spaces}
            onBlur={(e) => {
              const n = Number.parseInt(e.target.value, 10);
              if (Number.isFinite(n) && n > 0) patch(element.id, { spaces: n });
            }}
          />
        </InspectorField>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => dispatch({ type: "electrical.autoCircuit", payload: { panelId: element.id } })}
      >
        Auto-circuit from this panel
      </Button>
      <Separator />
      <PanelSchedule panel={element} variant="full" />
    </div>
  );
}

function LoadBar({ pct, load, limit }: { pct: number; load: number; limit: number }) {
  const tone = pct > 100 ? "bg-destructive" : pct > 80 ? "bg-amber-400" : "bg-[#e8c547]";
  return (
    <div className="grid gap-1.5">
      <div className="flex justify-between text-fine tracking-wide text-muted-foreground uppercase">
        <span>Load</span>
        <span className="font-mono">
          {Math.round(load)} / {Math.round(limit)} VA
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/8">
        <div className={`h-full ${tone}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}

function protectionBadge(p: CircuitProtection) {
  if (p === "none") return null;
  const label = p === "dual" ? "GFCI/AFCI" : p.toUpperCase();
  return (
    <Badge variant="outline" className="h-4 px-1.5 text-[9px] tracking-wide">
      {label}
    </Badge>
  );
}

function PanelSchedule({
  panel,
  variant = "full",
}: {
  panel: ElectricalPanelElement;
  variant?: "full" | "compact";
}) {
  const { model, api } = useEditorSession();
  const circuits = circuitsForPanel(model, panel.id).sort((a, b) => a.slot - b.slot);
  const bySlot = new Map<number, ElectricalCircuitElement>();
  for (const c of circuits) {
    bySlot.set(c.slot, c);
    if (c.poles === 2) bySlot.set(c.slot + 1, c);
  }
  const rows: { leftN: number; rightN: number }[] = [];
  for (let i = 1; i <= panel.spaces; i += 2) {
    rows.push({ leftN: i, rightN: i + 1 });
  }
  const totalLoad = circuits.reduce((s, c) => s + circuitLoadVa(model, c.id), 0);

  if (variant === "compact") {
    return (
      <div className="grid gap-2">
        <p className="text-fine font-medium tracking-wide text-muted-foreground uppercase">
          Panel schedule
        </p>
        <p className="font-mono text-xs text-muted-foreground">
          {panel.mainAmps} A · {circuits.length} circuits · {Math.round(totalLoad)} VA
        </p>
        <div className="grid gap-0.5">
          {circuits.slice(0, 8).map((c) => (
            <Button variant="plain"
              key={c.id}
              type="button"
              className="flex items-center justify-between gap-2 text-left text-fine text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:text-foreground"
              onClick={() => api.select([c.id])}
            >
              <span className="truncate">{c.label}</span>
              <span className="font-mono text-muted-foreground">{c.breakerAmps}A</span>
            </Button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-2">
      <div className="flex items-baseline justify-between">
        <p className="text-fine font-medium tracking-wide text-muted-foreground uppercase">
          Panel schedule
        </p>
        <p className="font-mono text-fine text-muted-foreground">{Math.round(totalLoad)} VA connected</p>
      </div>
      <div className="grid gap-px rounded-md border border-border/70 bg-border/40">
        {rows.map((row) => (
          <div key={row.leftN} className="grid grid-cols-2 gap-px bg-border/40">
            <SlotCell
              slot={row.leftN}
              circuit={bySlot.get(row.leftN)}
              modelLoad={(id) => circuitLoadVa(model, id)}
              onSelect={api.select}
              spaces={panel.spaces}
            />
            <SlotCell
              slot={row.rightN}
              circuit={bySlot.get(row.rightN)}
              modelLoad={(id) => circuitLoadVa(model, id)}
              onSelect={api.select}
              spaces={panel.spaces}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function SlotCell({
  slot,
  circuit,
  modelLoad,
  onSelect,
  spaces,
}: {
  slot: number;
  circuit?: ElectricalCircuitElement;
  modelLoad: (id: string) => number;
  onSelect: (ids: string[]) => void;
  spaces: number;
}) {
  if (slot > spaces) return <div className="bg-muted px-2 py-1.5" />;
  if (!circuit) {
    return (
      <div className="flex items-center gap-2 bg-muted px-2 py-1.5">
        <span className="w-4 font-mono text-[10px] text-muted-foreground/70">{slot}</span>
        <span className="text-[10px] text-muted-foreground/50">Spare</span>
      </div>
    );
  }
  const isPrimary = circuit.slot === slot;
  const load = modelLoad(circuit.id);
  const limit = continuousLimitVa(circuit.breakerAmps, circuit.poles);
  const pct = limit === 0 ? 0 : (load / limit) * 100;
  return (
    <Button variant="plain"
      type="button"
      className="flex flex-col gap-0.5 bg-muted px-2 py-1.5 text-left transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5"
      onClick={() => onSelect([circuit.id])}
    >
      <div className="flex items-center gap-1.5">
        <span className="w-4 font-mono text-[10px] text-muted-foreground">{slot}</span>
        <span className="truncate text-fine text-foreground">
          {isPrimary || circuit.poles === 1 ? circuit.label : `${circuit.label} (2P)`}
        </span>
      </div>
      {isPrimary ? (
        <div className="flex items-center gap-1.5 pl-5">
          <span className="font-mono text-[10px] text-[#e8c547]">
            {circuit.breakerAmps}A{circuit.poles === 2 ? " 2P" : ""}
          </span>
          {protectionBadge(circuit.protection)}
          <span className="ml-auto font-mono text-[10px] text-muted-foreground">{Math.round(load)} VA</span>
        </div>
      ) : null}
      {isPrimary ? (
        <div className="ml-5 h-0.5 overflow-hidden rounded-full bg-white/8">
          <div
            className={`h-full ${pct > 100 ? "bg-destructive" : "bg-[#e8c547]"}`}
            style={{ width: `${Math.min(100, pct)}%` }}
          />
        </div>
      ) : null}
    </Button>
  );
}

export function ElectricalEmpty() {
  const { model, issues } = useEditorSession();
  const panels = panelsIn(model);
  const devices = devicesIn(model);
  const circuits = Object.values(model.elements).filter(isElectricalCircuit);
  const elecIssues = issues.filter((i) => i.systemId === "electrical");
  const load = circuits.reduce((s, c) => s + circuitLoadVa(model, c.id), 0);
  const panel = panels[0];

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-2 font-mono text-xs text-muted-foreground">
        <span>Load</span>
        <span className="text-right text-foreground">{Math.round(load)} VA</span>
        <span>Circuits</span>
        <span className="text-right text-foreground">{circuits.length}</span>
        <span>Devices</span>
        <span className="text-right text-foreground">{devices.length}</span>
        <span>Issues</span>
        <span className="text-right text-foreground">{elecIssues.length}</span>
      </div>
      {panel ? <PanelSchedule panel={panel} variant="compact" /> : (
        <p className="text-xs text-muted-foreground">
          No panel yet. Use Place panel (M) or run Seed sample electrical from the intent bar.
        </p>
      )}
      <ul className="grid gap-1 font-mono text-xs text-muted-foreground">
        <li>V  Select</li>
        <li>E  Place device</li>
        <li>L  Wire run</li>
        <li>M  Panel</li>
        <li>C  Assign circuit</li>
      </ul>
    </div>
  );
}

