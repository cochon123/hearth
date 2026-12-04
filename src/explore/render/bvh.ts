import { acceleratedRaycast, computeBoundsTree, disposeBoundsTree } from "three-mesh-bvh";
import type { BufferGeometry } from "three";

export { acceleratedRaycast };

export function buildBatchBvh(geometry: BufferGeometry): void {
  // Indirect construction preserves builder triangle order for surface picking.
  if (geometry.getAttribute("position")?.count) computeBoundsTree.call(geometry, { indirect: true });
}

/** Release the acceleration structure without changing other views' prototypes. */
export function releaseBatchBvh(geometry: BufferGeometry): void {
  disposeBoundsTree.call(geometry);
}
