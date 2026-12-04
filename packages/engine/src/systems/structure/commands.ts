import { createId } from "@/core/ids";
import { DEFAULTS } from "@/core/model/defaults";
import type { BeamElement, PostElement, WallElement } from "@/core/model/elements";
import type { CommandHandlerMap, CommandTypeMap } from "@/core/commands/types";
import { reduceCore as core } from "@/core/commands/reducer";
import { applyCommands } from "@/systems/commands";
import { distance } from "@/core/geometry/points";
import { isWall } from "@/core/model/guards";
import { levelCarriesFloor, storeysAbove } from "@/core/structure/framing";
import { minBeamDepthMm, minPostSizeMm } from "@/core/structure/sizing";
import { planFrame } from "./auto";

export const structureCommands: CommandHandlerMap = {
  "structure.addBeam": (model, raw) => {
    const p = raw as CommandTypeMap["structure.addBeam"];
    const material = p.material ?? "lvl";
    // A beam drawn without a depth is deep enough for its length, floor or roof.
    const depthMm =
      p.depthMm ?? minBeamDepthMm(material, distance(p.a, p.b), levelCarriesFloor(model, p.levelId) ? "floor" : "roof");
    const element: BeamElement = {
      id: p.id ?? createId("beam"),
      kind: "beam",
      systemId: "structure",
      levelId: p.levelId,
      name: p.name,
      a: p.a,
      b: p.b,
      widthMm: p.widthMm ?? DEFAULTS.beamWidthMm,
      depthMm,
      material,
    };
    return core(model, { type: "element.add", payload: { element } });
  },
  "structure.addPost": (model, raw) => {
    const p = raw as CommandTypeMap["structure.addPost"];
    const material = p.material ?? "timber";
    // A post drawn without a height stands the storey's height; without a size, wide enough for what it carries.
    const level = model.levels.find((l) => l.id === p.levelId);
    const heightMm = p.heightMm ?? level?.heightMm ?? DEFAULTS.wallHeightMm;
    const element: PostElement = {
      id: p.id ?? createId("post"),
      kind: "post",
      systemId: "structure",
      levelId: p.levelId,
      name: p.name,
      position: p.position,
      sizeMm: p.sizeMm ?? minPostSizeMm(material, heightMm, storeysAbove(model, p.levelId)),
      heightMm,
      material,
    };
    return core(model, { type: "element.add", payload: { element } });
  },
  "structure.setLoadBearing": (model, raw) => {
    const p = raw as CommandTypeMap["structure.setLoadBearing"];
    const el = model.elements[p.wallId];
    if (!el || !isWall(el)) return model;
    const next: WallElement = { ...el, isLoadBearing: p.isLoadBearing };
    return core(model, { type: "element.update", payload: { id: next.id, patch: { isLoadBearing: p.isLoadBearing } } });
  },
  "structure.autoFrame": (model, raw) => {
    const p = raw as CommandTypeMap["structure.autoFrame"];
    return applyCommands(model, planFrame(model, { levelId: p.levelId }).commands);
  },
};
