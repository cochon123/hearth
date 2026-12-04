import { Box3, Matrix4, Mesh, Quaternion, Vector3 } from "three";
import type { HouseModel } from "@/core/model/types";
import type { SceneAssembly } from "./scene-assembly";

export interface InteractionSurface {
  mesh: Mesh;
  /** Geometry is baked in world metres; these coordinates follow its moving parent. */
  point: Vector3;
  normal: Vector3;
  rotation: Quaternion;
  width: number;
  size: number;
}

/** A fixed inscription plane, independent of the hovered triangle or pointer position. */
export function interactionSurface(assembly: SceneAssembly, model: HouseModel, id: string, mesh: Mesh, eye: Vector3): InteractionSurface | null {
  const el = model.elements[id];
  if (!el) return null;
  const bounds = new Box3();
  const vertices: Vector3[] = [];
  const point = new Vector3();
  // Only this element's triangles: a merged neighbour must never move the anchor.
  for (const source of assembly.pickMeshes) {
    const batch = assembly.batchesByMesh.get(source)!;
    const geometry = batch.geometry, positions = geometry.getAttribute("position");
    for (const range of batch.ranges) {
      if (range.elementId !== id) continue;
      for (let i = range.start * 3; i < range.end * 3; i++) {
        const index = geometry.index ? geometry.index.getX(i) : i;
        point.fromBufferAttribute(positions, index);
        bounds.expandByPoint(point);
        vertices.push(point.clone());
      }
    }
  }
  if (bounds.isEmpty()) return null;
  const center = bounds.getCenter(new Vector3());
  const localEye = mesh.worldToLocal(eye.clone());
  const normal = new Vector3();
  let width = .5, size = .045;
  if (el.kind === "electrical.device" && ["ceiling-light", "recessed-light", "pendant"].includes(el.deviceType)) {
    normal.set(0, -1, 0);
    center.y = bounds.min.y;
    width = .48;
  } else {
    const wall = el.kind === "electrical.device" && el.wallId ? model.elements[el.wallId] : undefined;
    if (wall?.kind === "wall") normal.set(-(wall.b.y - wall.a.y), 0, wall.b.x - wall.a.x).normalize();
    else {
      const angle = el.kind === "furnishings.object" ? -el.rotation * Math.PI / 180 : 0;
      const front = new Vector3(Math.sin(angle), 0, Math.cos(angle));
      const right = new Vector3(Math.cos(angle), 0, -Math.sin(angle));
      const towardEye = localEye.clone().sub(center);
      normal.copy(Math.abs(towardEye.dot(front)) >= Math.abs(towardEye.dot(right)) ? front : right);
    }
    if (normal.dot(localEye.clone().sub(center)) < 0) normal.negate();
    if (el.kind === "furnishings.object") {
      center.y = bounds.min.y + (bounds.max.y - bounds.min.y) * .9;
      width = Math.min(.3, el.widthMm * .0008);
      size = Math.min(.035, width / 8);
    }
    else if (el.kind === "electrical.device" && ["switch", "three-way-switch", "dimmer"].includes(el.deviceType)) {
      center.y = bounds.max.y + .09;
      width = .4;
      size = .035;
    }
  }
  // Project onto the object's outer face at the label's height, then lift 8 mm.
  const atHeight = vertices.filter(vertex => Math.abs(vertex.y - center.y) < .09);
  const face = atHeight.length ? atHeight : vertices;
  let extent = -Infinity;
  for (const vertex of face) extent = Math.max(extent, vertex.dot(normal));
  center.addScaledVector(normal, extent - center.dot(normal) + .008);
  const up = Math.abs(normal.y) > .9 ? new Vector3(0, 0, -1) : new Vector3(0, 1, 0);
  const right = new Vector3().crossVectors(up, normal).normalize();
  up.crossVectors(normal, right).normalize();
  const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(right, up, normal));
  return { mesh, point: center, normal, rotation, width, size };
}
