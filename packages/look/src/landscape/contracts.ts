import type { BufferGeometry } from "three";
import type { MaterialKey } from "../ids";
export { materialKeyString } from "../ids";
export type { LookId, Quality, MaterialKey } from "../ids";
export type SiteLayer = "site";
/** Plain mesh output. The caller owns and disposes its geometry. */
export interface LandscapePiece { elementId: string; levelId: null; layer: "site"; geometry: BufferGeometry; material: MaterialKey; castShadow: boolean; receiveShadow: boolean }
