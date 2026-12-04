import { createId } from "@/core/ids";
import { DEFAULTS } from "@/core/model/defaults";
import type {
  DoorElement,
  RoofElement,
  RoomElement,
  WallElement,
  WindowElement,
} from "@/core/model/elements";
import type { CommandHandlerMap } from "@/core/commands/types";
import { addElement as add } from "@/systems/commands";
import { placeRoofOverExteriorWalls, roofFootprintFromExteriorWalls } from "./roof-footprint";

export const architectureCommands: CommandHandlerMap = {
  "architecture.addWall": (model, raw) => {
    const p = raw as CommandTypeMap["architecture.addWall"];
    const element: WallElement = {
      id: p.id ?? createId("wall"),
      kind: "wall",
      systemId: "architecture",
      levelId: p.levelId,
      name: p.name,
      a: p.a,
      b: p.b,
      // A wall drawn without a thickness gets the one the house states for its role: outside walls are thicker.
      thicknessMm: p.thicknessMm ?? (p.wallRole === "external" ? DEFAULTS.wallThicknessExternalMm : DEFAULTS.wallThicknessInternalMm),
      heightMm: p.heightMm ?? DEFAULTS.wallHeightMm,
      isLoadBearing: p.isLoadBearing ?? false,
      wallRole: p.wallRole ?? "internal",
    };
    return add(model, element);
  },
  "architecture.addDoor": (model, raw) => {
    const p = raw as CommandTypeMap["architecture.addDoor"];
    if (!model.elements[p.wallId]) return model;
    const element: DoorElement = {
      id: p.id ?? createId("door"),
      kind: "door",
      systemId: "architecture",
      levelId: p.levelId,
      name: p.name,
      hostId: p.wallId,
      wallId: p.wallId,
      offsetMm: p.offsetMm,
      widthMm: p.widthMm ?? DEFAULTS.doorWidthMm,
      heightMm: p.heightMm ?? DEFAULTS.doorHeightMm,
      swing: p.swing ?? "left",
      doorType: p.doorType ?? "single",
      ...(p.lintel ? { lintel: p.lintel } : {}),
    };
    return add(model, element);
  },
  "architecture.addWindow": (model, raw) => {
    const p = raw as CommandTypeMap["architecture.addWindow"];
    if (!model.elements[p.wallId]) return model;
    const element: WindowElement = {
      id: p.id ?? createId("win"),
      kind: "window",
      systemId: "architecture",
      levelId: p.levelId,
      name: p.name,
      hostId: p.wallId,
      wallId: p.wallId,
      offsetMm: p.offsetMm,
      widthMm: p.widthMm ?? DEFAULTS.windowWidthMm,
      heightMm: p.heightMm ?? DEFAULTS.windowHeightMm,
      sillHeightMm: p.sillHeightMm ?? DEFAULTS.windowSillMm,
      ...(p.lintel ? { lintel: p.lintel } : {}),
    };
    return add(model, element);
  },
  "architecture.addRoom": (model, raw) => {
    const p = raw as CommandTypeMap["architecture.addRoom"];
    const element: RoomElement = {
      id: p.id ?? createId("room"),
      kind: "room",
      systemId: "architecture",
      levelId: p.levelId,
      name: p.name,
      polygon: p.polygon,
      roomType: p.roomType ?? "other",
      tags: p.tags,
    };
    return add(model, element);
  },
  "architecture.addRoof": (model, raw) => {
    const p = raw as CommandTypeMap["architecture.addRoof"];
    const exteriorFootprint = roofFootprintFromExteriorWalls(model, p.levelId);
    const polygon = p.polygon
      ? p.fitToExteriorWalls === false || !exteriorFootprint
        ? p.polygon
        : placeRoofOverExteriorWalls(p.polygon, exteriorFootprint)
      : exteriorFootprint;
    if (!polygon || polygon.length < 3) {
      throw new Error("Connect the exterior walls into a closed loop before fitting a roof automatically, or provide a roof outline.");
    }
    const element: RoofElement = {
      id: p.id ?? createId("roof"),
      kind: "roof",
      systemId: "architecture",
      levelId: p.levelId,
      name: p.name ?? "Roof",
      polygon,
      pitchDeg: p.pitchDeg ?? 22.5,
      roofType: p.roofType ?? "hip",
    };
    return add(model, element);
  },
};

type CommandTypeMap = import("@/core/commands/types").CommandTypeMap;
