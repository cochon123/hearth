"use client";

import { memo, useMemo } from "react";
import type { Render3DContext } from "@/systems/contract";
import { planToWorld } from "@/three/geometry";
import { Parts } from "@/three/kit";
import { KitPartsBatch, KitPickProxies, useLevelElements, type KitElementInstance } from "@/three/batched-parts";
import { Selectable } from "@/three/selectable";
import { isFurnishing, type FurnishingElement } from "@/systems/furnishings/elements";
import { partsFor } from "./parts";
import { createStableNodeCache, stableKeyedNodes } from "@/editor/perf/stable-nodes";

const furnishingNodeCache = createStableNodeCache<FurnishingElement>();

const FurnishingSolid = memo(function FurnishingSolid({
  el,
  levelElevationMm,
  opacity,
  selected,
  onSelect,
  onHover,
  inert = false,
}: {
  el: FurnishingElement;
  levelElevationMm: number;
  opacity: number;
  selected: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  inert?: boolean;
}) {
  const yaw = (-el.rotation * Math.PI) / 180;
  const pos = planToWorld(el.position.x, el.position.y, levelElevationMm + el.elevationMm);
  const parts = useMemo(
    () => partsFor(el.objectType, el.widthMm, el.depthMm, el.heightMm),
    [el.objectType, el.widthMm, el.depthMm, el.heightMm],
  );
  return (
    <Selectable id={el.id} selected={selected} onSelect={onSelect} onHover={onHover} inert={inert}>
      <group position={pos} rotation={[0, yaw, 0]} userData={{ id: el.id, name: el.name ?? el.objectType }}>
        <Parts parts={parts} opacity={opacity} />
      </group>
    </Selectable>
  );
}, (prev, next) => (
  prev.el === next.el &&
  prev.levelElevationMm === next.levelElevationMm &&
  prev.opacity === next.opacity &&
  prev.selected === next.selected &&
  prev.inert === next.inert
));

export function renderFurnishings3D(ctx: Render3DContext) {
  return <FurnishingsLayer {...ctx} />;
}

function FurnishingsLayer({
  model,
  levelId,
  levelElevationMm,
  selection,
  hiddenElementIds,
  agentHighlights,
  opacity = 1,
  onSelect = () => undefined,
  onHover = () => undefined,
}: Render3DContext) {
  const levelElements = useLevelElements(model, levelId, hiddenElementIds);
  const objects = useMemo(() => levelElements.filter(isFurnishing), [levelElements]);
  const instances = useMemo<KitElementInstance[]>(
    () =>
      objects.map((el) => ({
        id: el.id,
        name: el.name ?? el.objectType,
        origin: planToWorld(el.position.x, el.position.y, levelElevationMm + el.elevationMm),
        yaw: (-el.rotation * Math.PI) / 180,
        parts: partsFor(el.objectType, el.widthMm, el.depthMm, el.heightMm),
      })),
    [objects, levelElevationMm],
  );
  const overlayIds = useMemo(() => {
    const ids = new Set<string>();
    for (const el of objects) {
      if (selection.has(el.id) || agentHighlights?.has(el.id)) {
        ids.add(el.id);
      }
    }
    return ids;
  }, [objects, selection, agentHighlights]);
  const overlay = useMemo(() => objects.filter((el) => overlayIds.has(el.id)), [objects, overlayIds]);
  return (
    <group>
      <KitPartsBatch elements={instances} opacity={opacity} inactiveIds={overlayIds} />
      <KitPickProxies elements={instances} onSelect={onSelect} onHover={onHover} />
      {stableKeyedNodes(
        furnishingNodeCache,
        overlay,
        (el) => el.id,
        (el) => (
          <FurnishingSolid
            key={el.id}
            el={el}
            levelElevationMm={levelElevationMm}
            opacity={opacity}
            selected={selection.has(el.id)}
            onSelect={onSelect}
            onHover={onHover}
            inert
          />
        ),
      )}
    </group>
  );
}
