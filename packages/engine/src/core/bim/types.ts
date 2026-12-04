export const SEND_PLATFORMS = ["freecad", "revit"] as const;
export type SendPlatform = (typeof SEND_PLATFORMS)[number];

export type IfcSchema = "IFC2X3" | "IFC4";

export interface SendProfile {
  platform: SendPlatform;
  schema: IfcSchema;
  viewDefinition: string;
  doorTypeEntity: "IfcDoorStyle" | "IfcDoorType";
  windowTypeEntity: "IfcWindowStyle" | "IfcWindowType";
}

/** FreeCAD NativeIFC / BIM workbench: IFC4 swept solids + types. */
export const FREECAD_PROFILE: SendProfile = {
  platform: "freecad",
  schema: "IFC4",
  viewDefinition: "ViewDefinition [ReferenceView_V1.2]",
  doorTypeEntity: "IfcDoorType",
  windowTypeEntity: "IfcWindowType",
};

/**
 * Revit: IFC2x3 Coordination View 2.0. Native .rvt writing needs Revit's API;
 * this is the interchange Revit actually imports as walls, levels, and rooms.
 */
export const REVIT_PROFILE: SendProfile = {
  platform: "revit",
  schema: "IFC2X3",
  viewDefinition: "ViewDefinition [CoordinationView_V2.0]",
  doorTypeEntity: "IfcDoorStyle",
  windowTypeEntity: "IfcWindowStyle",
};

export const SEND_PROFILES: Record<SendPlatform, SendProfile> = {
  freecad: FREECAD_PROFILE,
  revit: REVIT_PROFILE,
};

export const DEFAULT_SLAB_THICKNESS_M = 0.2;
export const DEFAULT_ROOF_THICKNESS_M = 0.2;
export const OPENING_CUT_OVERSIZE_M = 0.02;

export interface Vec2M {
  x: number;
  y: number;
}

export interface BimMaterial {
  id: string;
  name: string;
}

export interface BimWallType {
  id: string;
  name: string;
  thicknessM: number;
  role: "external" | "internal" | "partition";
  loadBearing: boolean;
  materialId: string;
}

export interface BimStorey {
  id: string;
  name: string;
  elevationM: number;
  heightM: number;
  order: number;
}

export interface BimWall {
  id: string;
  name: string;
  storeyId: string;
  typeId: string;
  a: Vec2M;
  b: Vec2M;
  thicknessM: number;
  heightM: number;
  lengthM: number;
  isExternal: boolean;
  loadBearing: boolean;
  role: "external" | "internal" | "partition";
}

export interface BimOpening {
  id: string;
  hostId: string;
  wallId: string;
  storeyId: string;
  kind: "door" | "window" | "void";
  offsetM: number;
  widthM: number;
  heightM: number;
  sillM: number;
}

export interface BimDoor {
  id: string;
  name: string;
  storeyId: string;
  wallId: string;
  openingId: string;
  widthM: number;
  heightM: number;
  swing: "left" | "right";
  doorType: "single" | "double" | "sliding" | "opening";
  offsetM: number;
}

export interface BimWindow {
  id: string;
  name: string;
  storeyId: string;
  wallId: string;
  openingId: string;
  widthM: number;
  heightM: number;
  sillM: number;
  offsetM: number;
}

export interface BimSpace {
  id: string;
  name: string;
  storeyId: string;
  roomType: string;
  polygon: Vec2M[];
  heightM: number;
}

export interface BimSlab {
  id: string;
  name: string;
  storeyId: string;
  spaceId?: string;
  kind: "floor" | "roof";
  polygon: Vec2M[];
  thicknessM: number;
  /** Local Z of the slab bottom, relative to the storey. */
  zM: number;
}

export interface BimRoof {
  id: string;
  name: string;
  storeyId: string;
  slabId: string;
  polygon: Vec2M[];
  pitchDeg: number;
  roofType: "gable" | "hip" | "flat" | "shed";
}

export interface BimBeam {
  id: string;
  name: string;
  storeyId: string;
  a: Vec2M;
  b: Vec2M;
  widthM: number;
  depthM: number;
  lengthM: number;
  materialId: string;
  /** Local Z of the beam soffit, relative to the storey. */
  zM: number;
}

export interface BimColumn {
  id: string;
  name: string;
  storeyId: string;
  position: Vec2M;
  sizeM: number;
  heightM: number;
  materialId: string;
}

/**
 * A footing under the lowest storey, derived from the structure: a strip
 * under a bearing or outside wall, or a pad under a post. A footing plate
 * sits at the bottom, with a short stem rising to the underside of the
 * floor slab.
 */
export interface BimFooting {
  id: string;
  name: string;
  storeyId: string;
  kind: "strip" | "pad";
  /** The wall a strip footing carries. */
  wallId?: string;
  /** The post a pad footing carries. */
  postId?: string;
  /** Centreline of a strip; both ends are the centre of a pad. */
  a: Vec2M;
  b: Vec2M;
  /** Width of a strip, side of a square pad. */
  widthM: number;
  /** Thickness of the footing plate. */
  depthM: number;
  /** Local Z of the underside of the footing, relative to the storey (negative below ground). */
  zM: number;
  /** Depth of the underside below ground level. */
  depthBelowGradeM: number;
  /** Storeys resting on the footing, the lowest included. */
  storeysCarried: number;
  /** Width of the stem that rises from the plate (the wall or post above). */
  stemWidthM: number;
  /** Height of that stem, up to the underside of the floor slab. 0 when the plate reaches it. */
  stemHeightM: number;
}

export interface BimStairFlight {
  id: string;
  name: string;
  storeyId: string;
  spaceId: string;
  polygon: Vec2M[];
  /** Total rise of the flight in metres. */
  riseM: number;
  /** Going (run) of the flight in metres. */
  runM: number;
  widthM: number;
  zM: number;
}

/**
 * A run of pipe, duct, or cable. Body is a square section swept per straight
 * piece — schematic but clash-detectable, which is what coordination needs.
 */
export interface BimFlowSegment {
  id: string;
  name: string;
  storeyId: string;
  points: Vec2M[];
  /** Section width in metres (pipe diameter, duct width, cable allowance). */
  widthM: number;
  /** Local Z of the section bottom, relative to the storey. */
  zM: number;
  /** Section bottom at each point when the run is not level (a drain's fall). */
  zPointsM?: number[];
  /** Run kind, e.g. drain, supply-hot, duct, wire. */
  kind: string;
  systemId: string;
}

/** A positioned MEP object: fixture, stack, panel, device, equipment. */
export interface BimFlowTerminal {
  id: string;
  name: string;
  storeyId: string;
  position: Vec2M;
  widthM: number;
  depthM: number;
  heightM: number;
  /** Local Z of the box bottom, relative to the storey. */
  zM: number;
  /** Object kind, e.g. toilet, receptacle, air-handler. */
  kind: string;
  systemId: string;
}

export interface BimDocument {
  projectId: string;
  projectName: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  materials: BimMaterial[];
  wallTypes: BimWallType[];
  storeys: BimStorey[];
  walls: BimWall[];
  openings: BimOpening[];
  doors: BimDoor[];
  windows: BimWindow[];
  spaces: BimSpace[];
  slabs: BimSlab[];
  roofs: BimRoof[];
  beams: BimBeam[];
  columns: BimColumn[];
  footings: BimFooting[];
  stairFlights: BimStairFlight[];
  flowSegments: BimFlowSegment[];
  flowTerminals: BimFlowTerminal[];
}

export interface BimStats {
  storeys: number;
  walls: number;
  doors: number;
  windows: number;
  spaces: number;
  slabs: number;
  roofs: number;
  openings: number;
  beams: number;
  columns: number;
  footings: number;
  stairFlights: number;
  flowSegments: number;
  flowTerminals: number;
}

export function bimStats(doc: BimDocument): BimStats {
  return {
    storeys: doc.storeys.length,
    walls: doc.walls.length,
    doors: doc.doors.length,
    windows: doc.windows.length,
    spaces: doc.spaces.length,
    slabs: doc.slabs.length,
    roofs: doc.roofs.length,
    openings: doc.openings.length,
    beams: doc.beams.length,
    columns: doc.columns.length,
    footings: doc.footings.length,
    stairFlights: doc.stairFlights.length,
    flowSegments: doc.flowSegments.length,
    flowTerminals: doc.flowTerminals.length,
  };
}

/** What sending a house to a BIM tool gives back. The generator itself (`./send`) stays out of the public repository. */
export interface SendHouseResult {
  platform: SendPlatform;
  schema: SendProfile["schema"];
  filename: string;
  mime: "application/x-step";
  body: string;
  document: BimDocument;
  stats: BimStats;
}
