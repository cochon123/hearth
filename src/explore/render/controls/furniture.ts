import { pointInPolygon } from "@/core/geometry/polygons";
import { overlapsBlocker } from "./collision";
import { findWalkLanding } from "./landing";
import { LOOK } from "../look";
import type { WalkerPose } from "./step";
import type { WalkWorld } from "./world";

/** Per-visitor collision state; the prepared house remains reusable. */
export class FurnitureNavigation {
  private readonly passThrough = new Set<string>();
  private source: WalkWorld | null = null;
  private current: WalkWorld | null = null;

  world(source: WalkWorld, visible: boolean): WalkWorld {
    if (source !== this.source) {
      this.source = source;
      this.current = { ...source, colliders: { ...source.colliders, passThroughFurniture: this.passThrough } };
    }
    this.current!.colliders.furnitureVisible = visible;
    return this.current!;
  }

  restore(source: WalkWorld, pose: WalkerPose): { x: number; z: number } | null {
    this.passThrough.clear();
    const world = this.world(source, true);
    const levelId = pose.levelId ?? world.groundLevelId;
    for (const blocker of world.colliders.blockers) {
      if (blocker.furnitureId && blocker.levelId === levelId && overlapsBlocker(pose, blocker, LOOK.walk.radius)) this.passThrough.add(blocker.furnitureId);
    }

    // A low piece can overlap the body without covering the view. Only move the
    // person when the camera itself would be enclosed, including while flying.
    const cameraFurniture = world.furniture.filter(piece => pose.eyeY >= piece.minY && pose.eyeY <= piece.maxY);
    const enclosing = cameraFurniture.find(piece => overlapsBlocker(pose, piece, 0.06));
    if (!enclosing) return null;
    const cameraLevel = enclosing.levelId;
    const room = world.rooms.find(room => room.levelId === cameraLevel && pointInPolygon({ x: pose.x * 1000, y: pose.z * 1000 }, room.polygon));
    const recovery = {
      ...world,
      colliders: {
        ...world.colliders,
        passThroughFurniture: undefined,
        // Elevated and normally walkable pieces must also leave the camera clear.
        blockers: [...world.colliders.blockers, ...cameraFurniture],
      },
    };
    const landing = findWalkLanding(pose, recovery, cameraLevel, room?.polygon);
    if (landing) this.passThrough.clear();
    return landing;
  }

  hide(): void { this.passThrough.clear(); }
}
