import { createId } from "@/core/ids";
import { addElement as add } from "@/systems/commands";
import type { CommandHandlerMap } from "@/core/commands/types";
import type { Point2 } from "@/core/geometry/points";
import {
  DEFAULT_FURNISHING_TYPE,
  FURNISHING_CATALOG,
  specFor,
  type FurnishingType,
} from "./catalog";
import type { FurnishingElement } from "./elements";

declare module "@/core/commands/types" {
  interface CommandTypeMap {
    "furnishings.addObject": {
      id?: string;
      levelId: string;
      objectType: FurnishingType;
      position: Point2;
      rotation?: number;
      widthMm?: number;
      depthMm?: number;
      heightMm?: number;
      elevationMm?: number;
      wallId?: string;
      offsetMm?: number;
      name?: string;
    };
  }
}

function resolveType(value: unknown): FurnishingType {
  if (typeof value === "string" && value in FURNISHING_CATALOG) return value as FurnishingType;
  return DEFAULT_FURNISHING_TYPE;
}

function makeFurnishing(
  p: import("@/core/commands/types").CommandTypeMap["furnishings.addObject"],
): FurnishingElement {
  const spec = specFor(resolveType(p.objectType));
  return {
    id: p.id ?? createId("furn"),
    kind: "furnishings.object",
    systemId: "furnishings",
    levelId: p.levelId,
    name: p.name ?? spec.label,
    objectType: spec.type,
    position: p.position ?? { x: 0, y: 0 },
    rotation: p.rotation ?? 0,
    widthMm: p.widthMm ?? spec.widthMm,
    depthMm: p.depthMm ?? spec.depthMm,
    heightMm: p.heightMm ?? spec.heightMm,
    elevationMm: p.elevationMm ?? spec.elevationMm,
    wallId: p.wallId,
    offsetMm: p.offsetMm,
    hostId: p.wallId,
  };
}

export const furnishingsCommands: CommandHandlerMap = {
  "furnishings.addObject": (model, raw) => {
    const p = (raw ?? {}) as import("@/core/commands/types").CommandTypeMap["furnishings.addObject"];
    const levelId =
      p.levelId && model.levels.some((l) => l.id === p.levelId) ? p.levelId : model.levels[0]?.id;
    if (!levelId) return model;
    const objectType = resolveType(p.objectType);
    return add(
      model,
      makeFurnishing({
        ...p,
        levelId,
        objectType,
        position: p.position ?? { x: 0, y: 0 },
        rotation: p.rotation ?? 0,
      }),
    );
  },
};
