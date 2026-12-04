"use client";

import { useEditorSession } from "@/editor/session-context";
import { formatModelLength } from "@/core/geometry/units";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { HouseElement } from "@/core/model/elements";
import {
  DRAIN_DIAMETERS_MM,
  FIXTURE_TYPES,
  HEATER_FUELS,
  HEATER_FUEL_LABELS,
  HEATER_VENTS,
  HEATER_VENT_LABELS,
  PIPE_MATERIALS,
  RUN_TYPES,
  RUN_TYPE_LABELS,
  SUPPLY_DIAMETERS_MM,
  heaterVenting,
  specFor,
  type FixtureType,
  type PipeMaterial,
  type RunType,
} from "@/systems/plumbing/catalog";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "@/systems/plumbing/elements";
import { polylineLength } from "@/core/geometry/points";
import { findWaterHeater, nearestStack } from "@/systems/plumbing/routing";
import { GenericInspector } from "@/editor/inspectors/GenericInspector";
import { InspectorField } from "@/editor/inspectors/fields";
import { NameField, RotationField, usePatch } from "@/systems/inspector-fields";



export function PlumbingInspector({ element }: { element: HouseElement }) {
  if (isPlumbingFixture(element)) return <FixtureFields element={element} />;
  if (isPlumbingRun(element)) return <RunFields element={element} />;
  if (isPlumbingStack(element)) return <StackFields element={element} />;
  return <GenericInspector element={element} />;
}

function FixtureFields({
  element,
}: {
  element: import("@/systems/plumbing/elements").PlumbingFixtureElement;
}) {
  const { dispatch, model } = useEditorSession();
  const patch = usePatch();
  const spec = specFor(element.fixtureType);
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Type">
        <Select
          value={element.fixtureType}
          onValueChange={(v) => {
            if (!v) return;
            const next = specFor(v as FixtureType);
            patch(element.id, {
              fixtureType: next.type,
              dfu: next.dfu,
              sfu: next.sfu,
              hot: next.hot,
              cold: next.cold,
              heightMm: next.heightMm,
              elevationMm: next.elevationMm,
              name: element.name && element.name !== spec.label ? element.name : next.label,
            });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FIXTURE_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {specFor(t).label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      {element.fixtureType === "water-heater" ? (
        <>
          <InspectorField label="Runs on">
            <Select
              value={element.fuel ?? "electric"}
              onValueChange={(v) => {
                if (!v) return;
                patch(element.id, v === "gas" ? { fuel: v, venting: element.venting ?? "direct-vent" } : { fuel: v, venting: undefined });
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {HEATER_FUELS.map((fuel) => (
                  <SelectItem key={fuel} value={fuel}>
                    {HEATER_FUEL_LABELS[fuel]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </InspectorField>
          {element.fuel === "gas" ? (
            <InspectorField label="Venting">
              <Select
                value={heaterVenting(element)}
                onValueChange={(v) => {
                  if (v) patch(element.id, { venting: v });
                }}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {HEATER_VENTS.map((vent) => (
                    <SelectItem key={vent} value={vent}>
                      {HEATER_VENT_LABELS[vent]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </InspectorField>
          ) : null}
        </>
      ) : null}
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="DFU">
          <p className="font-mono text-sm">{element.dfu}</p>
        </InspectorField>
        <InspectorField label="Supply FU">
          <p className="font-mono text-sm">{element.sfu}</p>
        </InspectorField>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label className="text-fine font-medium tracking-wide text-muted-foreground uppercase">
          Hot
        </Label>
        <Button
          type="button"
          variant="toggle-outline"
          size="sm"
          pressed={element.hot}
          onClick={() => patch(element.id, { hot: !element.hot })}
        >
          {element.hot ? "Yes" : "No"}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-3">
        <Label className="text-fine font-medium tracking-wide text-muted-foreground uppercase">
          Cold
        </Label>
        <Button
          type="button"
          variant="toggle-outline"
          size="sm"
          pressed={element.cold}
          onClick={() => patch(element.id, { cold: !element.cold })}
        >
          {element.cold ? "Yes" : "No"}
        </Button>
      </div>
      <RotationField rotation={element.rotation} onRotation={(n) => patch(element.id, { rotation: n })} />
      <InspectorField label="Wall snap">
        <p className="text-sm text-foreground">
          {element.wallId ? model.elements[element.wallId]?.name ?? element.wallId : "Free-standing"}
        </p>
        {element.offsetMm != null ? (
          <p className="font-mono text-fine text-muted-foreground">
            offset {Math.round(element.offsetMm)} mm
          </p>
        ) : null}
      </InspectorField>
      <div className="grid gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => {
            const stack = nearestStack(model, element);
            if (!stack) return;
            dispatch({
              type: "plumbing.connectFixtureToStack",
              payload: { fixtureId: element.id, stackId: stack.id },
            });
          }}
        >
          Connect to nearest stack
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full"
          onClick={() => {
            const heater = findWaterHeater(model);
            if (!heater) return;
            dispatch({
              type: "plumbing.supplyFromHeater",
              payload: { heaterId: heater.id, fixtureIds: [element.id] },
            });
          }}
        >
          Add supply from heater
        </Button>
      </div>
    </div>
  );
}

function RunFields({ element }: { element: import("@/systems/plumbing/elements").PlumbingRunElement }) {
  const { dispatch, model } = useEditorSession();
  const patch = usePatch();
  const diameters =
    element.runType === "supply-hot" || element.runType === "supply-cold"
      ? SUPPLY_DIAMETERS_MM
      : DRAIN_DIAMETERS_MM;
  const length = polylineLength(element.points);
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Type">
        <Select
          value={element.runType}
          onValueChange={(v) => {
            if (v) patch(element.id, { runType: v as RunType });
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
      </InspectorField>
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Diameter">
          <Select
            value={String(element.diameterMm)}
            onValueChange={(v) => {
              if (v) patch(element.id, { diameterMm: Number.parseFloat(v) });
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
        </InspectorField>
        <InspectorField label="Material">
          <Select
            value={element.material}
            onValueChange={(v) => {
              if (v) patch(element.id, { material: v as PipeMaterial });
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
        </InspectorField>
      </div>
      {element.runType === "drain" ? (
        <InspectorField label="Slope">
          <Input
            type="number"
            step="0.1"
            className="font-mono"
            key={element.slopePercent}
            defaultValue={element.slopePercent ?? ""}
            onBlur={(e) => {
              const n = Number.parseFloat(e.target.value);
              if (Number.isFinite(n)) patch(element.id, { slopePercent: n });
            }}
          />
          <p className="text-fine text-muted-foreground">Percent fall. Target 1–4%.</p>
        </InspectorField>
      ) : null}
      <InspectorField label="Length">
        <p className="font-mono text-sm">{formatModelLength(model, length)}</p>
      </InspectorField>
      <InspectorField label="Points">
        <p className="font-mono text-sm">{element.points.length}</p>
      </InspectorField>
      <div className="grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => dispatch({ type: "plumbing.reverseRun", payload: { id: element.id } })}
        >
          Reverse
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => dispatch({ type: "plumbing.straightenRun", payload: { id: element.id } })}
        >
          Straighten
        </Button>
      </div>
      <p className="text-fine text-muted-foreground">
        Straighten to orthogonal rebuilds the polyline as Manhattan segments.
      </p>
    </div>
  );
}

function StackFields({ element }: { element: import("@/systems/plumbing/elements").PlumbingStackElement }) {
  const { model } = useEditorSession();
  const patch = usePatch();
  const served = new Set(element.servesLevelIds);
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Diameter">
        <Select
          value={String(element.diameterMm)}
          onValueChange={(v) => {
            if (v) patch(element.id, { diameterMm: Number.parseFloat(v) });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {DRAIN_DIAMETERS_MM.map((d) => (
              <SelectItem key={d} value={String(d)}>
                {d} mm
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <InspectorField label="Levels served">
        <div className="grid gap-1.5">
          {model.levels.map((level) => {
            const on = served.has(level.id);
            return (
              <Button variant="plain"
                key={level.id}
                type="button"
                className={
                  on
                    ? "rounded-md border border-accent/40 bg-accent/10 px-2 py-1 text-left text-sm"
                    : "rounded-md border border-border/60 px-2 py-1 text-left text-sm text-muted-foreground transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/5"
                }
                onClick={() => {
                  const next = new Set(served);
                  if (on) next.delete(level.id);
                  else next.add(level.id);
                  if (next.size === 0) next.add(element.levelId);
                  patch(element.id, { servesLevelIds: [...next] });
                }}
              >
                {level.name}
              </Button>
            );
          })}
        </div>
      </InspectorField>
    </div>
  );
}

export function PlumbingEmpty() {
  return (
    <div className="grid gap-3">
      <p className="text-fine tracking-wide text-muted-foreground/80 uppercase">Shortcuts</p>
      <ul className="grid gap-1 font-mono text-xs text-muted-foreground">
        <li>V  Select</li>
        <li>F  Fixture</li>
        <li>P  Run</li>
        <li>K  Stack</li>
      </ul>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Place a fixture from the catalogue, draw a run, or drop a stack that continues through the storeys it serves.
      </p>
    </div>
  );
}
