"use client";

import { useEditorSession } from "@/editor/session-context";
import type { HouseElement } from "@/core/model/elements";
import { Input } from "@/components/ui/input";
import { elementLabel, kindLabel } from "@/core/model/element-labels";
import { getSystem } from "@/systems/registry";
import { InspectorField } from "./fields";

const GEOMETRY_KEYS = new Set([
  "a",
  "b",
  "position",
  "points",
  "polygon",
  "offsetMm",
  "wallId",
  "hostId",
]);

export function GenericInspector({ element }: { element: HouseElement }) {
  const { dispatch, model } = useEditorSession();
  const system = getSystem(element.systemId);
  const level = model.levels.find((l) => l.id === element.levelId);
  const rec = element as unknown as Record<string, unknown>;
  const tags = Array.isArray(element.tags) ? element.tags.join(", ") : "";

  return (
    <div className="grid gap-4">
      <InspectorField label="Name">
        <Input
          key={`${element.id}-name`}
          defaultValue={element.name ?? ""}
          onBlur={(e) => {
            const name = e.target.value.trim();
            dispatch({
              type: "element.update",
              payload: { id: element.id, patch: { name: name || undefined } },
            });
          }}
        />
      </InspectorField>
      <InspectorField label="Kind">
        <p className="text-sm text-foreground">{kindLabel(element.kind)}</p>
        <p className="font-mono text-micro text-muted-foreground">{element.kind}</p>
      </InspectorField>
      <InspectorField label="System">
        <p className="text-sm text-foreground">{system?.label ?? element.systemId}</p>
      </InspectorField>
      <InspectorField label="Level">
        <p className="text-sm text-foreground">{level?.name ?? element.levelId}</p>
      </InspectorField>
      <InspectorField label="Tags">
        <Input
          key={`${element.id}-tags`}
          defaultValue={tags}
          placeholder="comma separated"
          onBlur={(e) => {
            const next = e.target.value
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean);
            dispatch({
              type: "element.update",
              payload: { id: element.id, patch: { tags: next.length ? next : undefined } },
            });
          }}
        />
      </InspectorField>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {elementLabel(element)} is edited through its system inspector when one exists. Geometry
        fields are not exposed here so plan coordinates cannot be corrupted.
      </p>
      {Object.keys(rec).some((key) => GEOMETRY_KEYS.has(key)) ? (
        <p className="text-micro text-muted-foreground">
          Position and shape stay on the canvas. Move the element there, or ask Hearth.
        </p>
      ) : null}
    </div>
  );
}
