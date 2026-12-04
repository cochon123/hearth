import { Box3, BufferAttribute, BufferGeometry, Quaternion, Vector3 } from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import type { MergedBatch, PieceRange } from "./assemble";

/** Recover the two broad faces of a thin mirror from its already placed triangles.
 * Local plane geometry is essential: Reflector derives its clipping plane from
 * the mesh's transform, rather than from world-space vertices.
 */
export function mirrorPlanes(batch: MergedBatch, range: PieceRange) {
  const position = batch.geometry.getAttribute("position");
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const groups = new Map<string, { normal: Vector3; vertices: number[]; area: number }>();
  for (let i = range.start * 3; i < range.end * 3; i += 3) {
    a.fromBufferAttribute(position, i); b.fromBufferAttribute(position, i + 1); c.fromBufferAttribute(position, i + 2);
    const cross = b.clone().sub(a).cross(c.clone().sub(a));
    const area = cross.length() / 2;
    if (area < 1e-8) continue;
    const normal = cross.normalize();
    if (Math.abs(normal.y) > .2) continue;
    const key = `${normal.toArray().map(n => n.toFixed(3)).join(",")}:${normal.dot(a).toFixed(3)}`;
    let group = groups.get(key);
    if (!group) { group = { normal, vertices: [], area: 0 }; groups.set(key, group); }
    group.area += area; group.vertices.push(...a.toArray(), ...b.toArray(), ...c.toArray());
  }
  return [...groups.values()].sort((a, b) => b.area - a.area).slice(0, 2).filter(g => g.area > .02).map(group => {
    const geometry = new BufferGeometry();
    const vertices = new BufferAttribute(new Float32Array(group.vertices), 3);
    geometry.setAttribute("position", vertices);
    const center = new Box3().setFromBufferAttribute(vertices).getCenter(new Vector3());
    const rotation = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), group.normal);
    geometry.translate(-center.x, -center.y, -center.z).applyQuaternion(rotation.clone().invert());
    geometry.computeVertexNormals();
    return { geometry, center: center.addScaledVector(group.normal, .001), rotation };
  });
}

/** Bounded 512 px room reflections. Suppress other mirrors during a reflection
 * so several mirrors cannot recursively render the house into one another.
 */
export function createMirrors(batch: MergedBatch, siblings: Reflector[]): Reflector[] {
  const mirrors = batch.ranges.flatMap(range => mirrorPlanes(batch, range).map(plane => {
    const mirror = new Reflector(plane.geometry, { textureWidth: 512, textureHeight: 512, multisample: 0, clipBias: .003 });
    mirror.position.copy(plane.center); mirror.quaternion.copy(plane.rotation);
    mirror.raycast = () => {};
    const render = mirror.onBeforeRender;
    mirror.onBeforeRender = (...args) => {
      const visible = siblings.filter(other => other !== mirror && other.visible);
      visible.forEach(other => { other.visible = false; });
      try { render.call(mirror, ...args); }
      finally { visible.forEach(other => { other.visible = true; }); }
    };
    return mirror;
  }));
  siblings.push(...mirrors);
  return mirrors;
}
