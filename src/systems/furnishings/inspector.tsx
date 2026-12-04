"use client";

import { useEditorSession } from "@/editor/session-context";
import { formatModelLength } from "@/core/geometry/units";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { HouseElement } from "@/core/model/elements";
import { GenericInspector } from "@/editor/inspectors/GenericInspector";
import { FURNISHING_TYPES, specFor, type FurnishingType } from "@/systems/furnishings/catalog";
import { isFurnishing } from "@/systems/furnishings/elements";
import { InspectorField } from "@/editor/inspectors/fields";
import { NameField, RotationField, usePatch } from "@/systems/inspector-fields";

export function FurnishingsInspector({ element }: { element: HouseElement }) {
  if (!isFurnishing(element)) return <GenericInspector element={element} />;
  return <ObjectFields element={element} />;
}

function ObjectFields({ element }: { element: import("@/systems/furnishings/elements").FurnishingElement }) {
  const { model } = useEditorSession();
  const patch = usePatch();
  const spec = specFor(element.objectType);
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Piece">
        <Select
          value={element.objectType}
          onValueChange={(v) => {
            if (!v) return;
            const next = specFor(v as FurnishingType);
            patch(element.id, {
              objectType: next.type,
              widthMm: next.widthMm,
              depthMm: next.depthMm,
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
            {FURNISHING_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {specFor(t).label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <div className="grid grid-cols-3 gap-2">
        <InspectorField label="Width">
          <p className="font-mono text-sm">{formatModelLength(model, element.widthMm)}</p>
        </InspectorField>
        <InspectorField label="Depth">
          <p className="font-mono text-sm">{formatModelLength(model, element.depthMm)}</p>
        </InspectorField>
        <InspectorField label="Height">
          <p className="font-mono text-sm">{formatModelLength(model, element.heightMm)}</p>
        </InspectorField>
      </div>
      <RotationField rotation={element.rotation} onRotation={(n) => patch(element.id, { rotation: n })} />
    </div>
  );
}

export function FurnishingsEmpty() {
  return (
    <div className="grid gap-2 py-2">
      <h3 className="font-heading text-base text-foreground">Furnishings</h3>
      <p className="text-sm leading-relaxed text-muted-foreground">
        Place sofas, beds, tables, cabinets, and the everyday pieces that make a house feel lived in.
        Pick a piece, then click the plan.
      </p>
    </div>
  );
}
