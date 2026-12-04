import { OPENING, STAIR } from "@hearth/look";
import { Color, DoubleSide, FrontSide, MeshStandardMaterial } from "three";
import type { Role } from "./families";

/** The colour and finish of each role of mesh. The default is the light render of today's 3D (its walls, roof and glass), so that a picture of the two differs in what is built, not in paint. */
export interface Paint {
  color: string;
  roughness: number;
  metalness?: number;
  opacity?: number;
}

export type Palette = Record<Role, Paint>;

export const DEFAULT_PALETTE: Palette = {
  wall: { color: "#f0ebe2", roughness: 0.9 },
  lowWall: { color: "#ddd6ca", roughness: 0.9 },
  frame: { color: OPENING.color.frame, roughness: 0.7 },
  rail: { color: STAIR.color.rail, roughness: 0.6 },
  metal: { color: OPENING.color.handle, roughness: 0.35, metalness: 0.8 },
  doorFrame: { color: OPENING.color.doorFrame, roughness: 0.6 },
  plinth: { color: "#9e9a93", roughness: 0.95 },
  guard: { color: "#c9c2b6", roughness: 0.8 },
  floor: { color: "#7a624e", roughness: 0.78 },
  roof: { color: "#7a4434", roughness: 0.8 },
  roofFlat: { color: "#6d7277", roughness: 0.85 },
  fascia: { color: "#ede9e1", roughness: 0.7 },
  gutter: { color: "#d9d5cc", roughness: 0.45, metalness: 0.3 },
  stair: { color: "#cbb79a", roughness: 0.7 },
  glass: { color: "#9ec4d4", roughness: 0.08, metalness: 0.1, opacity: 0.45 },
  door: { color: OPENING.color.leaf, roughness: 0.58 },
  beam: { color: "#8a6a4e", roughness: 0.7 },
  post: { color: "#8a6a4e", roughness: 0.7 },
};

export function materialsOf(palette: Palette): Record<Role, MeshStandardMaterial> {
  const out = {} as Record<Role, MeshStandardMaterial>;
  for (const role of Object.keys(palette) as Role[]) {
    const p = palette[role];
    out[role] = new MeshStandardMaterial({ color: new Color(p.color), roughness: p.roughness, metalness: p.metalness ?? 0, transparent: p.opacity !== undefined, opacity: p.opacity ?? 1, side: p.opacity !== undefined ? DoubleSide : FrontSide });
  }
  return out;
}
