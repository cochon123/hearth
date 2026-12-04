import type { ExploreLight, ExplorePiece } from "../contracts";
import { LOOK } from "./look";

/** A slab can lower the finished ceiling below a fixture's nominal mount height. */
export function fitRoomLights(lights: readonly ExploreLight[], architecture: readonly ExplorePiece[]): ExploreLight[] {
  const ceilings = new Map<string, number>();
  for (const piece of architecture) {
    if (piece.layer !== "ceiling") continue;
    const position = piece.geometry.getAttribute("position");
    let height = Infinity;
    for (let i = 0; i < position.count; i++) height = Math.min(height, position.getY(i));
    ceilings.set(piece.elementId, Math.min(height, ceilings.get(piece.elementId) ?? Infinity));
  }
  return lights.map((light) => {
    const ceiling = light.roomId ? ceilings.get(light.roomId) : undefined;
    if (ceiling === undefined || light.position[1] < ceiling - LOOK.lamps.ceilingClearance) return light;
    return { ...light, position: [light.position[0], ceiling - LOOK.lamps.ceilingClearance, light.position[2]] };
  });
}
