"use client";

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
import { DEVICE_GROUPS, DEVICE_SPECS } from "@/systems/electrical/catalog";
import { DEVICE_ICONS } from "./device-icons";
import {
  BREAKER_AMPS,
  CIRCUIT_PROTECTIONS,
  type BreakerAmps,
  type CircuitProtection,
  type ElectricalDeviceType,
} from "@/systems/electrical/elements";
import { isElectricalCircuit, isElectricalPanel } from "@/systems/electrical/elements";
import { circuitsForPanel, circuitLoadVa, panelsIn } from "@/systems/electrical/geometry";
import { setElectricalCircuitId, setElectricalDeviceType, electricalUi } from "./ui-state";
import { useState } from "react";

export function ElectricalPalette() {
  const { model, dispatch, api } = useEditorSession();
  const [deviceType, setDeviceType] = useState<ElectricalDeviceType>(electricalUi.deviceType);
  const [circuitId, setCircuitId] = useState<string | null>(electricalUi.circuitId);
  const panels = panelsIn(model);
  const panel =
    api.selection.map((id) => model.elements[id]).find((el) => el && isElectricalPanel(el)) ??
    panels.find((p) => p.levelId === api.activeLevelId) ??
    panels[0];
  const circuits = panel && isElectricalPanel(panel) ? circuitsForPanel(model, panel.id) : [];

  const pickDevice = (type: ElectricalDeviceType) => {
    setElectricalDeviceType(type);
    setDeviceType(type);
    api.setTool("electrical.device");
  };

  const pickCircuit = (id: string) => {
    setElectricalCircuitId(id);
    setCircuitId(id);
    api.select([id]);
    api.setTool("electrical.circuit");
  };

  return (
    <div className="grid gap-4">
      <p className="text-fine font-medium tracking-wide text-muted-foreground uppercase">Catalog</p>
      {DEVICE_GROUPS.map((group) => {
        const items = Object.values(DEVICE_SPECS).filter((s) => s.group === group.id);
        return (
          <div key={group.id} className="grid gap-1.5">
            <p className="text-[10px] tracking-[0.16em] text-muted-foreground/80 uppercase">{group.label}</p>
            <div className="grid gap-0.5">
              {items.map((spec) => {
                const Icon = DEVICE_ICONS[spec.type];
                const on = deviceType === spec.type;
                return (
                  <Button variant="plain"
                    key={spec.type}
                    type="button"
                    onClick={() => pickDevice(spec.type)}
                    className={`flex items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors duration-(--duration-quick) ease-out ${
                      on ? "bg-foreground/8 text-foreground" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                    }`}
                  >
                    <Icon className="mt-0.5 size-3.5 shrink-0 text-[#e8c547]" />
                    <span className="grid min-w-0">
                      <span className="text-xs">{spec.label}</span>
                      <span className="truncate font-mono text-[10px] text-muted-foreground/80">{spec.specs}</span>
                    </span>
                  </Button>
                );
              })}
            </div>
          </div>
        );
      })}

      <Separator />

      <p className="text-fine font-medium tracking-wide text-muted-foreground uppercase">Circuits</p>
      {!panel ? (
        <p className="text-xs text-muted-foreground">Place a panel to add circuits.</p>
      ) : (
        <div className="grid gap-2">
          <p className="font-mono text-fine text-muted-foreground">
            {panel.name} · {panel.mainAmps} A · {panel.spaces} spaces
          </p>
          {circuits.length === 0 ? (
            <p className="text-xs text-muted-foreground">No circuits yet.</p>
          ) : (
            <ul className="grid gap-0.5">
              {circuits
                .slice()
                .sort((a, b) => a.slot - b.slot)
                .map((c) => {
                  const on = circuitId === c.id;
                  const load = circuitLoadVa(model, c.id);
                  return (
                    <Button variant="plain"
                      key={c.id}
                      type="button"
                      onClick={() => pickCircuit(c.id)}
                      className={`flex items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs ${
                        on ? "bg-foreground/8 text-foreground" : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
                      }`}
                    >
                      <span className="truncate">
                        {c.slot}. {c.label}
                      </span>
                      <span className="font-mono text-[10px]">
                        {c.breakerAmps}A · {Math.round(load)} VA
                      </span>
                    </Button>
                  );
                })}
            </ul>
          )}
          <AddCircuitRow
            onAdd={(payload) => {
              if (!isElectricalPanel(panel)) return;
              dispatch({ type: "electrical.addCircuit", payload: { panelId: panel.id, ...payload } });
            }}
          />
          {circuits.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="justify-start text-muted-foreground"
              onClick={() => {
                const current = circuitId ? model.elements[circuitId] : undefined;
                if (current && isElectricalCircuit(current)) {
                  dispatch({ type: "element.remove", payload: { id: current.id } });
                  setElectricalCircuitId(null);
                  setCircuitId(null);
                }
              }}
            >
              Remove selected circuit
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              if (!isElectricalPanel(panel)) return;
              dispatch({
                type: "electrical.autoCircuit",
                payload: { panelId: panel.id, levelId: api.activeLevelId },
              });
            }}
          >
            Auto-circuit this level
          </Button>
        </div>
      )}
    </div>
  );
}

function AddCircuitRow({
  onAdd,
}: {
  onAdd: (p: { breakerAmps: BreakerAmps; protection: CircuitProtection; label: string }) => void;
}) {
  const [amps, setAmps] = useState<BreakerAmps>(20);
  const [protection, setProtection] = useState<CircuitProtection>("afci");
  return (
    <div className="grid gap-2">
      <div className="grid grid-cols-2 gap-2">
        <Select
          value={String(amps)}
          onValueChange={(v) => {
            if (v) setAmps(Number(v) as BreakerAmps);
          }}
        >
          <SelectTrigger className="w-full" size="sm">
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
        <Select
          value={protection}
          onValueChange={(v) => {
            if (v) setProtection(v as CircuitProtection);
          }}
        >
          <SelectTrigger className="w-full" size="sm">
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
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onAdd({ breakerAmps: amps, protection, label: `${amps} A circuit` })}
      >
        Add circuit
      </Button>
    </div>
  );
}
