"use client";

import { useEditorSession } from "@/editor/session-context";
import { InspectorField } from "@/editor/inspectors/fields";
import { houseUnits } from "@/core/model/settings";
import { ftToMm, mmToFt, mToMm, mmToM } from "@/core/geometry/units";
import { Input } from "@/components/ui/input";

export function usePatch() {
  const { dispatch } = useEditorSession();
  return (id: string, next: Record<string, unknown>) => {
    dispatch({ type: "element.update", payload: { id, patch: next } });
  };
}

/** Editable name; an empty entry falls back to `fallback`. */
export function NameField({ element, fallback }: { element: { id: string; name?: string }; fallback?: string }) {
  const patch = usePatch();
  return (
    <InspectorField label="Name">
      <Input
        key={element.name}
        defaultValue={element.name ?? ""}
        onBlur={(e) => patch(element.id, { name: e.target.value || fallback })}
      />
    </InspectorField>
  );
}

/** A length typed in metres or feet, whichever the house uses. */
export function MetresInput({
  mm,
  onMm,
  minMm = 0,
}: {
  mm: number;
  onMm: (mm: number) => void;
  minMm?: number;
}) {
  const { model } = useEditorSession();
  const imperial = houseUnits(model.settings) === "imperial";
  const display = imperial ? mmToFt(mm).toFixed(2) : mmToM(mm).toFixed(2);
  return (
    <Input
      type="number"
      step="0.01"
      className="font-mono"
      defaultValue={display}
      key={`${imperial ? "ft" : "m"}-${mm}`}
      onBlur={(e) => {
        const n = Number.parseFloat(e.target.value);
        if (!Number.isFinite(n) || n < 0) return;
        const next = imperial ? ftToMm(n) : mToMm(n);
        if (next >= minMm) onMm(next);
      }}
    />
  );
}

export function RotationField({ rotation, onRotation }: { rotation: number; onRotation: (deg: number) => void }) {
  return (
    <InspectorField label="Rotation">
      <Input
        type="number"
        className="font-mono"
        key={rotation}
        defaultValue={Math.round(rotation)}
        onBlur={(e) => {
          const n = Number.parseFloat(e.target.value);
          if (Number.isFinite(n)) onRotation(n);
        }}
      />
    </InspectorField>
  );
}
