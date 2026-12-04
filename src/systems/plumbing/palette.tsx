"use client";

import { Bath } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useEditorSession } from "@/editor/session-context";
import {
  DRAIN_DIAMETERS_MM,
  FIXTURE_TYPES,
  PIPE_MATERIALS,
  RUN_TYPES,
  RUN_TYPE_LABELS,
  SUPPLY_DIAMETERS_MM,
  specFor,
  type FixtureType,
  type PipeMaterial,
  type RunType,
} from "@/systems/plumbing/catalog";
import { FIXTURE_ICONS } from "./fixture-icons";
import { usePlumbingPalette } from "./palette-state";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <span className="text-fine font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </span>
      {children}
    </div>
  );
}

export function PlumbingPalette() {
  const { api } = useEditorSession();
  const fixtureType = usePlumbingPalette((s) => s.fixtureType);
  const runType = usePlumbingPalette((s) => s.runType);
  const diameterMm = usePlumbingPalette((s) => s.diameterMm);
  const material = usePlumbingPalette((s) => s.material);
  const placeMode = usePlumbingPalette((s) => s.placeMode);
  const setFixtureType = usePlumbingPalette((s) => s.setFixtureType);
  const setRunType = usePlumbingPalette((s) => s.setRunType);
  const setDiameterMm = usePlumbingPalette((s) => s.setDiameterMm);
  const setMaterial = usePlumbingPalette((s) => s.setMaterial);
  const setPlaceMode = usePlumbingPalette((s) => s.setPlaceMode);

  const diameters = runType === "supply-hot" || runType === "supply-cold" ? SUPPLY_DIAMETERS_MM : DRAIN_DIAMETERS_MM;

  return (
    <div className="grid gap-5">
      <Field label="Fixtures">
        <div className="grid grid-cols-1 gap-1">
          {FIXTURE_TYPES.map((type) => {
            const spec = specFor(type);
            const Icon = FIXTURE_ICONS[type];
            const on = fixtureType === type && placeMode === "fixture";
            return (
              <Button variant="plain"
                key={type}
                type="button"
                onClick={() => {
                  setFixtureType(type);
                  api.setTool("fixture");
                }}
                className={
                  on
                    ? "flex items-start gap-2.5 rounded-md border border-accent/50 bg-accent/10 px-2 py-1.5 text-left"
                    : "flex items-start gap-2.5 rounded-md border border-transparent px-2 py-1.5 text-left transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5"
                }
              >
                <Icon className="mt-0.5 size-3.5 shrink-0 text-[#c9a27a]" />
                <span className="min-w-0">
                  <span className="block text-ui text-foreground">{spec.label}</span>
                  <span className="block font-mono text-[10px] text-muted-foreground">{spec.spec}</span>
                </span>
              </Button>
            );
          })}
        </div>
      </Field>

      <Button
        type="button"
        variant={placeMode === "bathroom-group" ? "default" : "outline"}
        size="sm"
        className="w-full justify-start gap-2"
        onClick={() => {
          setPlaceMode("bathroom-group");
          api.setTool("fixture");
        }}
      >
        <Bath className="size-3.5" />
        Bathroom group
      </Button>
      <p className="text-fine leading-relaxed text-muted-foreground">
        Toilet, lavatory, and shower along the nearest wall from the next click.
      </p>

      <Field label="Run">
        <Select
          value={runType}
          onValueChange={(v) => {
            if (v) {
              setRunType(v as RunType);
              api.setTool("run");
            }
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {RUN_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {RUN_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Diameter">
          <Select
            value={String(diameterMm)}
            onValueChange={(v) => {
              if (v) setDiameterMm(Number.parseFloat(v));
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {diameters.map((d) => (
                <SelectItem key={d} value={String(d)}>
                  {Number.isInteger(d) ? `${d} mm` : `${d.toFixed(1)} mm`}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Material">
          <Select
            value={material}
            onValueChange={(v) => {
              if (v) setMaterial(v as PipeMaterial);
            }}
          >
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PIPE_MATERIALS.map((m) => (
                <SelectItem key={m} value={m}>
                  {m === "cast-iron" ? "Cast iron" : m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      </div>
    </div>
  );
}

export type { FixtureType };
