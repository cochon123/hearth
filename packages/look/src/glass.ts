import { CustomBlending, DoubleSide, FrontSide, MeshStandardMaterial, OneFactor, OneMinusSrcAlphaFactor } from "three";

const cache = new Map<string, MeshStandardMaterial>();

/**
 * Window glass seen from outside: nearly clear, so the room shows through, with
 * the sky mirrored on top. Nothing is drawn twice and nothing is transmitted;
 * the pane only holds back a little light and adds a reflection. `fade` thins it
 * with the storey it belongs to. `tint` is the pane's own colour, added to the
 * reflection: white where instances carry their own colour, a deep blue-grey
 * where the mesh does not. A pane drawn as a closed box (the building's scene) is seen from outside only: with `oneSided` its inner faces are not drawn, which would otherwise add the
 * reflection a second time.
 */
export function glassMaterial(fade = 1, tint = "#ffffff", oneSided = false): MeshStandardMaterial {
  const step = Math.round(Math.min(1, Math.max(0, fade)) * 20);
  const key = `${step}|${tint}|${oneSided ? 1 : 0}`;
  let glass = cache.get(key);
  if (!glass) {
    glass = new MeshStandardMaterial({
      color: tint,
      roughness: 0.04,
      metalness: 0,
      envMapIntensity: 1.6,
      transparent: true,
      opacity: 0.2 * (step / 20),
      depthWrite: false,
      side: oneSided ? FrontSide : DoubleSide,
      blending: CustomBlending,
      blendSrc: OneFactor,
      blendDst: OneMinusSrcAlphaFactor,
    });
    cache.set(key, glass);
  }
  return glass;
}
