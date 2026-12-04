"use client";

import type { HouseModel } from "@/core/model/types";
import type { Render3DContext } from "@/systems/contract";
import { SYSTEM_MODULES } from "@/systems/registry";

export function SystemLayers3D({
  model,
  levelId,
  levelElevationMm,
  isActiveLevel,
  selection,
  opacity,
  hidden,
  hiddenElementIds,
  onSelect,
  onHover,
}: {
  model: HouseModel;
  levelId: string;
  levelElevationMm: number;
  isActiveLevel: boolean;
  selection: ReadonlySet<string>;
  opacity: number;
  hidden: ReadonlySet<string>;
  hiddenElementIds?: ReadonlySet<string>;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  return (
    <>
      {SYSTEM_MODULES.map((sys) => {
        if (sys.id === "architecture" || sys.id === "structure" || sys.id === "build-sheet") return null;
        if (hidden.has(sys.id)) return null;
        if (!sys.render3D) return null;
        const ctx: Render3DContext = {
          model,
          levelId,
          levelElevationMm,
          isActive: isActiveLevel,
          selection,
          hiddenElementIds,
          opacity,
          onSelect,
          onHover,
        };
        return <group key={sys.id} userData={{ systemId: sys.id }}>{sys.render3D(ctx)}</group>;
      })}
    </>
  );
}
