"use client";

import { useMemo } from "react";
import { useEditorSession } from "@/editor/session-context";
import { InspectorField } from "@/editor/inspectors/fields";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { GenericInspector } from "@/editor/inspectors/GenericInspector";
import { houseUnits } from "@/core/model/settings";
import { ROOM_TYPE_LABELS } from "@/core/model/defaults";
import { ftToMm, mmToFt, mmToM, mToMm } from "@/core/geometry/units";
import { isRoom, isWall } from "@/core/model/guards";
import { sortedLevels } from "@/core/model/types";
import type { HouseElement } from "@/core/model/elements";
import { finishMaterial, type FinishMaterialId } from "@/systems/finishes/catalog";
import { isFinish } from "@/systems/finishes/elements";
import { finishHostKind, objectTypeKey, surfaceWord } from "@/systems/finishes/hosts";
import { finishesForSurface } from "@/systems/finishes/parts";
import { createFinishResolver, resolveWallFaceRoom, wallFaceLabel } from "@/systems/finishes/resolve";
import type { FinishElement } from "@/systems/finishes/types";

export function FinishesInspector({ element }: { element: HouseElement }) {
  const { model, dispatch } = useEditorSession();
  if (!isFinish(element)) return <GenericInspector element={element} />;
  const host = model.elements[element.hostId];
  const kind = host ? finishHostKind(host) : null;
  const outside =
    host && isWall(host) && (element.surface === "left" || element.surface === "right")
      ? host.wallRole === "external" && resolveWallFaceRoom(model, host.id, element.surface) === null
      : false;
  const options = host && kind ? finishesForSurface(kind, element.surface, outside, objectTypeKey(host)) : [];
  const material = finishMaterial(element.materialId);
  const where = host ? wherePhrase(model, host, element) : "This finish is no longer attached.";

  const set = (patch: { materialId?: FinishMaterialId; color?: string; upToMm?: number; rotationDeg?: number; clearHeight?: boolean; clearRotation?: boolean }) => {
    const nextMaterial = patch.materialId ?? element.materialId;
    const tintable = finishMaterial(nextMaterial).tintable;
    dispatch({
      type: "finishes.set",
      payload: {
        hostId: element.hostId,
        surface: element.surface,
        materialId: nextMaterial,
        ...(tintable ? { color: patch.color ?? element.color } : {}),
        ...(!patch.clearHeight && patch.upToMm !== undefined
          ? { upToMm: patch.upToMm }
          : !patch.clearHeight && element.upToMm !== undefined
            ? { upToMm: element.upToMm }
            : {}),
        ...(!patch.clearRotation && patch.rotationDeg !== undefined
          ? { rotationDeg: patch.rotationDeg }
          : !patch.clearRotation && element.rotationDeg !== undefined
            ? { rotationDeg: element.rotationDeg }
            : {}),
      },
    });
  };

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{where}</p>
      <InspectorField label="Finish">
        <Select
          value={element.materialId}
          onValueChange={(value) => {
            if (value) set({ materialId: value as FinishMaterialId });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((id) => (
              <SelectItem key={id} value={id}>
                {finishMaterial(id).label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      {material.tintable ? (
        <InspectorField label="Colour">
          <Input
            type="color"
            value={element.color ?? material.defaultColor}
            onChange={(event) => set({ color: event.target.value })}
          />
        </InspectorField>
      ) : (
        <p className="text-xs leading-relaxed text-muted-foreground">{material.label} keeps its natural colour.</p>
      )}
      {element.surface === "left" || element.surface === "right" || element.surface === "walls" ? (
        <InspectorField label="Height from the floor">
          <HeightField
            mm={element.upToMm}
            onMm={(mm) => (mm === undefined ? set({ clearHeight: true }) : set({ upToMm: mm }))}
          />
        </InspectorField>
      ) : null}
      {element.surface === "floor" ? (
        <InspectorField label="Lay direction">
          <Input
            type="number"
            className="font-mono"
            key={element.rotationDeg ?? "flat"}
            defaultValue={element.rotationDeg ?? 0}
            onBlur={(event) => {
              const n = Number.parseFloat(event.target.value);
              if (Number.isFinite(n)) set({ rotationDeg: n });
            }}
          />
        </InspectorField>
      ) : null}
    </div>
  );
}

function HeightField({ mm, onMm }: { mm: number | undefined; onMm: (mm: number | undefined) => void }) {
  const { model } = useEditorSession();
  const imperial = houseUnits(model.settings) === "imperial";
  const display = mm === undefined ? "" : imperial ? mmToFt(mm).toFixed(2) : mmToM(mm).toFixed(2);
  return (
    <Input
      type="number"
      step="0.01"
      className="font-mono"
      placeholder="Full height"
      defaultValue={display}
      key={`${imperial ? "ft" : "m"}-${mm ?? "full"}`}
      onBlur={(event) => {
        const raw = event.target.value.trim();
        if (!raw) {
          onMm(undefined);
          return;
        }
        const n = Number.parseFloat(raw);
        if (!Number.isFinite(n) || n <= 0) return;
        onMm(imperial ? ftToMm(n) : mToMm(n));
      }}
    />
  );
}

function wherePhrase(model: Parameters<typeof wallFaceLabel>[0], host: HouseElement, finish: FinishElement): string {
  if (isWall(host) && (finish.surface === "left" || finish.surface === "right")) {
    const facing = wallFaceLabel(model, host.id, finish.surface);
    return facing === "outside" ? "Outside face of the wall." : `Wall that ${facing}.`;
  }
  if (isRoom(host)) {
    const name = host.name?.trim() || ROOM_TYPE_LABELS[host.roomType];
    return `${name}, ${surfaceWord(finish.surface)}.`;
  }
  return `${host.name?.trim() || "This piece"}, ${surfaceWord(finish.surface)}.`;
}

export function FinishesEmpty() {
  const { model } = useEditorSession();
  const schedule = useMemo(() => {
    const resolver = createFinishResolver(model);
    const levels = sortedLevels(model);
    return levels.map((level) => ({
      id: level.id,
      name: level.name,
      rooms: Object.values(model.elements)
        .filter(isRoom)
        .filter((room) => room.levelId === level.id)
        .map((room) => ({
          id: room.id,
          name: room.name?.trim() || ROOM_TYPE_LABELS[room.roomType],
          floor: resolver.surface(room.id, "floor"),
          walls: resolver.surface(room.id, "walls"),
          ceiling: resolver.surface(room.id, "ceiling"),
        })),
    }));
  }, [model]);
  const any = schedule.some((level) => level.rooms.length > 0);
  if (!any) {
    return (
      <p className="text-xs leading-relaxed text-muted-foreground">
        No rooms yet. Once the plan has rooms, their floors, walls, and ceilings show here.
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      <p className="text-xs leading-relaxed text-muted-foreground">
        What each room is finished in. Ask to change any of it, or pick a surface in the walkthrough.
      </p>
      {schedule.map((level) =>
        level.rooms.length === 0 ? null : (
          <div key={level.id} className="grid gap-2">
            <p className="text-fine tracking-wide text-muted-foreground/80 uppercase">{level.name}</p>
            {level.rooms.map((room) => (
              <div key={room.id} className="grid gap-1">
                <p className="text-sm">{room.name}</p>
                <SwatchRow label="Floor" bands={room.floor} />
                <SwatchRow label="Walls" bands={room.walls} />
                <SwatchRow label="Ceiling" bands={room.ceiling} />
              </div>
            ))}
          </div>
        ),
      )}
    </div>
  );
}

function SwatchRow({
  label,
  bands,
}: {
  label: string;
  bands: { materialId: FinishMaterialId; color: string }[];
}) {
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <span className="w-14 shrink-0">{label}</span>
      <span className="flex min-w-0 items-center gap-1.5">
        {bands.map((band, index) => (
          <span
            key={`${band.materialId}-${index}`}
            className="inline-block size-2.5 shrink-0 rounded-sm border border-black/10"
            style={{ backgroundColor: band.color }}
          />
        ))}
        <span className="truncate">{bands.map((band) => finishMaterial(band.materialId).label).join(", ")}</span>
      </span>
    </div>
  );
}
