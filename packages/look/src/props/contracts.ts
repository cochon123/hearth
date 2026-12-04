import type { BufferGeometry } from "three";
import type { DressingExclusions } from "./dressing-selection";
import type { MaterialKey } from "../ids";
import type { Quality } from "../ids";
import type { Pt } from "../plan";
import type { FurnishingType } from "./catalog";
export { materialKeyString, objectMaterial } from "../ids";
export type ExploreMaterialKey = MaterialKey;
export type Point2 = Pt;
export type FinishSurface = "left" | "right" | "floor" | "ceiling" | "walls" | "leaf" | "frame" | "covering" | "body" | "accent";
export interface FinishResolver { surface(id: string, surface: FinishSurface): readonly { materialId: MaterialKey["look"]; color?: string; source?: string }[] }
export interface PropFurniture { id: string; levelId: string; objectType: FurnishingType; position: Pt; rotation: number; widthMm: number; depthMm: number; heightMm: number; elevationMm: number; tags?: string[]; dressingAnchor?: string }
export interface PropFixture { id: string; levelId: string; fixtureType: import("./fixture-spec").FixtureType; position: Pt; rotation: number; elevationMm: number; wallId?: string; offsetMm?: number }
export interface PropRoom { id: string; levelId: string; roomType: string; polygon: Pt[]; holes: Pt[][]; dressing?: DressingExclusions }
export interface PropWall { id: string; segmentId?: string; levelId: string; a: Pt; b: Pt; thicknessMm: number; heightMm: number; wallRole: string; openings: PropOpening[] }
export interface PropOpening { id: string; levelId: string; kind: "door" | "window"; wallId: string; offsetMm: number; widthMm: number; heightMm: number; sillHeightMm: number; doorType: string; dressingAnchor?: string }
export interface WallMountedPlacement { position: Pt; wallId?: string; segmentId?: string; offsetMm?: number; roomId?: string; wallSide?: -1 | 1; rotation?: number }
export interface PropDevice extends WallMountedPlacement { id: string; levelId: string; kind: "electrical.panel" | "electrical.device"; deviceType: string; mountHeightMm: number }
export interface PropHvac extends WallMountedPlacement { id: string; levelId: string; kind: "hvac.thermostat" | "hvac.register" | "hvac.equipment"; equipmentType: string; registerType: string; sizeMm: [number,number]; elevationMm: number; mountHeightMm: number; rotation: number }
export type ExplorePieceLayer = "furniture" | "fixture" | "device";
export interface ExplorePiece { elementId: string; surface?: FinishSurface; levelId: string | null; layer: ExplorePieceLayer; geometry: BufferGeometry; material: MaterialKey; castShadow: boolean; receiveShadow: boolean }
export interface ExploreLight { elementId?: string; levelId: string; roomId?: string; kind: "point" | "spot"; position: [number,number,number]; target?: [number,number,number]; color: string; intensity: number; distance: number }
export interface PropFacts { rooms: PropRoom[]; walls: PropWall[]; openings: PropOpening[]; furniture: PropFurniture[]; fixtures: PropFixture[]; devices: PropDevice[]; hvac: PropHvac[]; entranceDressing?: DressingExclusions; entrance?: { id: string; outward: Point2 } }
export interface ExploreBuildContext { facts: PropFacts; level: { id: string; elevationMm: number; heightMm: number; ceilingMm: number }; ceilingAtMm?: (point: Pt) => number; groundAtMm?: (point: Pt) => number | undefined; finishes: FinishResolver; quality: Quality; lite?: boolean }
export type ExplorePropBuilder = (ctx: ExploreBuildContext) => { pieces: ExplorePiece[]; lights: ExploreLight[] };
