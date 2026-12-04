import { Material, MeshLambertMaterial, MeshStandardMaterial } from "three";

/**
 * The cheap look for drawing without a GPU: the finish's colour and picture on
 * a diffuse surface lit by a couple of lights. No normal map, no reflections,
 * no room light capture — a fraction of the work per pixel.
 */
export function liteMaterial(source: Material): Material {
  if (!(source instanceof MeshStandardMaterial)) return source.clone();
  return new MeshLambertMaterial({
    name: source.name,
    color: source.color,
    map: source.map,
    emissive: source.emissive,
    emissiveIntensity: source.emissiveIntensity,
    transparent: source.transparent,
    opacity: source.opacity,
    depthWrite: source.depthWrite,
    side: source.side,
    blending: source.blending,
    blendSrc: source.blendSrc,
    blendDst: source.blendDst,
  });
}


/** Brings a diffuse stand-in up to date once the finish it copies has its picture (they arrive after the material is made). */
export function refreshLite(target: Material, source: Material): void {
  if (!(target instanceof MeshLambertMaterial) || !(source instanceof MeshStandardMaterial)) return;
  target.map = source.map;
  target.color.copy(source.color);
  target.needsUpdate = true;
}
