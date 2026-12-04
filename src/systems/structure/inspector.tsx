"use client";

import { useEditorSession } from "@/editor/session-context";
import { formatModelLength } from "@/core/geometry/units";
import { distance } from "@/core/geometry/points";
import { useMemo } from "react";
import type { BeamElement, HouseElement, PostElement } from "@/core/model/elements";
import { isBeam, isPost, isWall } from "@/core/model/guards";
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
import { BearingToggle } from "./bearing-toggle";
import { beamAdvice, postAdvice } from "./analysis-view";


export function StructureInspector({ element }: { element: HouseElement }) {
  const { model } = useEditorSession();
  const patch = usePatch();
  if (isWall(element)) {
    return (
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          A load-bearing wall holds up the floor or roof above it.
        </p>
        <BearingToggle element={element} />
      </div>
    );
  }
  if (isBeam(element)) {
    return (
      <div className="grid gap-4">
        <NameField element={element} />
        <InspectorField label="Length">
          <p className="font-mono text-sm">{formatModelLength(model, distance(element.a, element.b))}</p>
        </InspectorField>
        <div className="grid grid-cols-2 gap-3">
          <InspectorField label="Width">
            <MetresInput minMm={1} mm={element.widthMm} onMm={(mm) => patch(element.id, { widthMm: mm })} />
          </InspectorField>
          <InspectorField label="Depth">
            <MetresInput minMm={1} mm={element.depthMm} onMm={(mm) => patch(element.id, { depthMm: mm })} />
          </InspectorField>
        </div>
        <BeamSizeNote beam={element} />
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
              <SelectItem value="lvl">LVL</SelectItem>
              <SelectItem value="timber">Timber</SelectItem>
              <SelectItem value="steel">Steel</SelectItem>
            </SelectContent>
          </Select>
        </InspectorField>
      </div>
    );
  }
  if (isPost(element)) {
    return (
      <div className="grid gap-4">
        <NameField element={element} />
        <InspectorField label="Size">
          <MetresInput minMm={1} mm={element.sizeMm} onMm={(mm) => patch(element.id, { sizeMm: mm })} />
        </InspectorField>
        <InspectorField label="Height">
          <MetresInput minMm={1} mm={element.heightMm} onMm={(mm) => patch(element.id, { heightMm: mm })} />
        </InspectorField>
        <PostSizeNote post={element} />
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
              <SelectItem value="timber">Timber</SelectItem>
              <SelectItem value="steel">Steel</SelectItem>
            </SelectContent>
          </Select>
        </InspectorField>
      </div>
    );
  }
  return <GenericInspector element={element} />;
}



function SizeNote({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <p className={ok ? "text-xs leading-relaxed text-muted-foreground" : "text-xs leading-relaxed text-amber-600 dark:text-amber-400"}>
      {children}
    </p>
  );
}

function BeamSizeNote({ beam }: { beam: BeamElement }) {
  const { model } = useEditorSession();
  const advice = useMemo(() => beamAdvice(model, beam), [model, beam]);
  const carrying = advice.carries === "floor" ? "the floor above" : "the roof";
  const run = formatModelLength(model, advice.clearSpanMm);
  return (
    <div className="grid gap-1">
      <SizeNote ok={advice.deepEnough && advice.wideEnough}>
        {advice.deepEnough && advice.wideEnough
          ? `Deep enough to carry ${carrying} over ${run}.`
          : !advice.deepEnough
            ? `Too shallow to carry ${carrying} over ${run}: about ${formatModelLength(model, advice.minDepthMm)} deep is needed (now ${formatModelLength(model, beam.depthMm)}).`
            : `Too narrow: a ${beam.material === "steel" ? "steel" : beam.material === "lvl" ? "LVL" : "timber"} beam needs at least ${formatModelLength(model, advice.minWidthMm)} of width.`}
      </SizeNote>
      <p className="text-fine leading-relaxed text-muted-foreground/70">
        A starting size for the plan. The engineer confirms it before building.
      </p>
    </div>
  );
}

function PostSizeNote({ post }: { post: PostElement }) {
  const { model } = useEditorSession();
  const advice = useMemo(() => postAdvice(model, post), [model, post]);
  const under =
    advice.storeysAbove === 0
      ? "the roof"
      : advice.storeysAbove === 1
        ? "a floor and the roof"
        : `${advice.storeysAbove} floors and the roof`;
  return (
    <div className="grid gap-1">
      <SizeNote ok={advice.bigEnough}>
        {advice.bigEnough
          ? `Wide enough to stand under ${under}.`
          : `Too slim to stand under ${under}: about ${formatModelLength(model, advice.minSizeMm)} square is needed (now ${formatModelLength(model, post.sizeMm)}).`}
      </SizeNote>
      <p className="text-fine leading-relaxed text-muted-foreground/70">
        A starting size for the plan. The engineer confirms it before building.
      </p>
    </div>
  );
}

export function StructureEmpty() {
  return (
    <div className="grid gap-3">
      <p className="text-xs leading-relaxed text-muted-foreground">
        Hearth works out which walls carry the floors and the roof, and checks how far each floor and roof spans
        between supports. Walls that must carry load show as solid orange; a dashed red wall still needs switching
        on. Arrows show which way the joists run, with the span beside them.
      </p>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Pick <span className="font-medium text-foreground">Frame the structure</span> to have Hearth mark the walls,
        add beams and posts where a span is too long, and size them. Faint outlines on the ground floor are the footings.
      </p>
      <p className="text-fine tracking-wide text-muted-foreground/80 uppercase">Shortcuts</p>
      <ul className="grid gap-1 font-mono text-xs text-muted-foreground">
        <li>B  Beam</li>
        <li>P  Post</li>
      </ul>
    </div>
  );
}
