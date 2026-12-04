"use client";

import { useEditorSession } from "@/editor/session-context";
import { formatModelArea, formatModelLength } from "@/core/geometry/units";
import { houseUnits } from "@/core/model/settings";
import { ROOM_TYPES, ROOM_TYPE_LABELS, type RoomType } from "@/core/model/defaults";
import type { HouseElement } from "@/core/model/elements";
import { isDoor, isRoof, isRoom, isWall, isWindow } from "@/core/model/guards";
import { roomAreaMm2, wallLengthOf } from "@/core/model/queries";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { GenericInspector } from "@/editor/inspectors/GenericInspector";
import { InspectorField } from "@/editor/inspectors/fields";
import { MetresInput, NameField, usePatch } from "@/systems/inspector-fields";
import { BearingToggle } from "@/systems/structure/bearing-toggle";

export function ArchitectureInspector({ element }: { element: HouseElement }) {
  if (isWall(element)) return <WallFields element={element} />;
  if (isDoor(element)) return <DoorFields element={element} />;
  if (isWindow(element)) return <WindowFields element={element} />;
  if (isRoom(element)) return <RoomFields element={element} />;
  if (isRoof(element)) return <RoofFields element={element} />;
  return <GenericInspector element={element} />;
}




function WallFields({ element }: { element: import("@/core/model/elements").WallElement }) {
  const patch = usePatch();
  const { model } = useEditorSession();
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label={houseUnits(model.settings) === "imperial" ? "Thickness (ft)" : "Thickness (m)"}>
          <MetresInput mm={element.thicknessMm} minMm={20} onMm={(mm) => patch(element.id, { thicknessMm: mm })} />
        </InspectorField>
        <InspectorField label={houseUnits(model.settings) === "imperial" ? "Height (ft)" : "Height (m)"}>
          <MetresInput mm={element.heightMm} onMm={(mm) => patch(element.id, { heightMm: mm })} />
        </InspectorField>
      </div>
      <InspectorField label="Length">
        <p className="font-mono text-sm text-foreground">{formatModelLength(model, wallLengthOf(element))}</p>
      </InspectorField>
      <InspectorField label="Role">
        <Select
          value={element.wallRole}
          onValueChange={(v) => {
            if (v) patch(element.id, { wallRole: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="external">External</SelectItem>
            <SelectItem value="internal">Internal</SelectItem>
            <SelectItem value="partition">Partition</SelectItem>
          </SelectContent>
        </Select>
      </InspectorField>
      <BearingToggle element={element} />
    </div>
  );
}

function DoorFields({ element }: { element: import("@/core/model/elements").DoorElement }) {
  const patch = usePatch();
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Width">
          <MetresInput mm={element.widthMm} onMm={(mm) => patch(element.id, { widthMm: mm })} />
        </InspectorField>
        <InspectorField label="Height">
          <MetresInput mm={element.heightMm} onMm={(mm) => patch(element.id, { heightMm: mm })} />
        </InspectorField>
      </div>
      <InspectorField label="Offset from wall start">
        <MetresInput mm={element.offsetMm} onMm={(mm) => patch(element.id, { offsetMm: mm })} />
      </InspectorField>
      <InspectorField label="Type">
        <Select
          value={element.doorType}
          onValueChange={(v) => {
            if (v) patch(element.id, { doorType: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="single">Single swing</SelectItem>
            <SelectItem value="double">Double</SelectItem>
            <SelectItem value="sliding">Sliding</SelectItem>
            <SelectItem value="opening">Cased opening</SelectItem>
          </SelectContent>
        </Select>
      </InspectorField>
      <InspectorField label="Swing">
        <Select
          value={element.swing}
          onValueChange={(v) => {
            if (v) patch(element.id, { swing: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="left">Left</SelectItem>
            <SelectItem value="right">Right</SelectItem>
          </SelectContent>
        </Select>
      </InspectorField>
    </div>
  );
}

function WindowFields({ element }: { element: import("@/core/model/elements").WindowElement }) {
  const patch = usePatch();
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <div className="grid grid-cols-2 gap-3">
        <InspectorField label="Width">
          <MetresInput mm={element.widthMm} onMm={(mm) => patch(element.id, { widthMm: mm })} />
        </InspectorField>
        <InspectorField label="Height">
          <MetresInput mm={element.heightMm} onMm={(mm) => patch(element.id, { heightMm: mm })} />
        </InspectorField>
      </div>
      <InspectorField label="Sill height">
        <MetresInput mm={element.sillHeightMm} onMm={(mm) => patch(element.id, { sillHeightMm: mm })} />
      </InspectorField>
      <InspectorField label="Offset from wall start">
        <MetresInput mm={element.offsetMm} onMm={(mm) => patch(element.id, { offsetMm: mm })} />
      </InspectorField>
    </div>
  );
}

function RoomFields({ element }: { element: import("@/core/model/elements").RoomElement }) {
  const patch = usePatch();
  const { model } = useEditorSession();
  return (
    <div className="grid gap-4">
      <NameField element={element} fallback="Room" />
      <InspectorField label="Type">
        <Select
          value={element.roomType}
          onValueChange={(v) => {
            if (v) patch(element.id, { roomType: v as RoomType });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ROOM_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {ROOM_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </InspectorField>
      <Separator />
      <InspectorField label="Area">
        <p className="font-mono text-sm">{formatModelArea(model, roomAreaMm2(element))}</p>
        <p className="text-xs text-muted-foreground">Computed from the room polygon. Never stored.</p>
      </InspectorField>
    </div>
  );
}

function RoofFields({ element }: { element: import("@/core/model/elements").RoofElement }) {
  const patch = usePatch();
  return (
    <div className="grid gap-4">
      <NameField element={element} />
      <InspectorField label="Type">
        <Select
          value={element.roofType}
          onValueChange={(v) => {
            if (v) patch(element.id, { roofType: v });
          }}
        >
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="hip">Hip</SelectItem>
            <SelectItem value="gable">Gable</SelectItem>
            <SelectItem value="shed">Shed</SelectItem>
            <SelectItem value="flat">Flat</SelectItem>
          </SelectContent>
        </Select>
      </InspectorField>
      <InspectorField label="Pitch (degrees)">
        <Input
          type="number"
          className="font-mono"
          key={element.pitchDeg}
          defaultValue={element.pitchDeg}
          onBlur={(e) => {
            const n = Number.parseFloat(e.target.value);
            if (Number.isFinite(n) && n >= 0 && n <= 75) patch(element.id, { pitchDeg: n });
          }}
        />
      </InspectorField>
    </div>
  );
}

export function ArchitectureEmpty() {
  return (
    <div className="grid gap-3">
      <p className="text-fine tracking-wide text-muted-foreground/80 uppercase">Shortcuts</p>
      <ul className="grid gap-1 font-mono text-xs text-muted-foreground">
        <li>V  Select</li>
        <li>W  Wall</li>
        <li>R  Room</li>
        <li>D  Door</li>
        <li>N  Window</li>
      </ul>
    </div>
  );
}
