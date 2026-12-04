import { unitHash } from "../../hash";
import { WALL_ART, type WallArt } from "./catalog";

/** Tall, square, or wide. A frame only looks among paintings of its own kind. */
export function artShape(aspect: number): "tall" | "square" | "wide" {
  if (aspect < 0.9) return "tall";
  if (aspect > 1.12) return "wide";
  return "square";
}

/**
 * The painting for one frame. The same id always returns the same work, chosen
 * from the paintings whose proportions sit nearest the frame. A wide landscape
 * is never asked to sit in a tall frame.
 */
export function pictureForFrame(frameId: string, frameAspect: number, avoid: readonly string[] = []): WallArt {
  const distance = (art: WallArt) => Math.abs(Math.log(art.aspect) - Math.log(frameAspect));
  const ranked = [...WALL_ART].sort((a, b) => distance(a) - distance(b) || (a.id < b.id ? -1 : 1));
  const nearest = distance(ranked[0]!);
  // About 15% either way of the closest fit. Near works stay in the draw; a
  // landscape does not.
  const close = ranked.filter((art) => distance(art) <= nearest + Math.log(1.15));
  const same = ranked.filter((art) => artShape(art.aspect) === artShape(frameAspect));
  const pool = close.length >= 3 ? close : same.length > 0 ? same : ranked;
  let index = Math.floor(unitHash(frameId, 7) * pool.length);
  // A neighbour on the same wall takes the next fit, so a pair is not two copies.
  if (avoid.length > 0 && pool.length > 1) {
    let guard = 0;
    while (avoid.includes(pool[index]!.id) && guard < pool.length) {
      index = (index + 1) % pool.length;
      guard += 1;
    }
  }
  return pool[index]!;
}
