import * as THREE from "three";
import type { MaterialKey } from "../ids";
import { lookInfo, naturalColor, textureRecipe } from "./recipes";
import type { GeneratedTexture } from "./generators";

export interface TextureMaps { map: THREE.DataTexture; normal: THREE.DataTexture; orm: THREE.DataTexture }

/** Natural surfaces get a 30% multiplicative tint relative to their swatch.
 * Passing the natural swatch (as the finish resolver does) is neutral.
 */
export function materialTint(key: MaterialKey): THREE.Color {
  if (lookInfo(key.look).tintable) return new THREE.Color(key.color ?? naturalColor(key.look));
  const tint = new THREE.Color("#ffffff");
  if (key.color) {
    const chosen = new THREE.Color(key.color), base = new THREE.Color(naturalColor(key.look));
    tint.setRGB(
      1 + .3 * (Math.min(2, chosen.r / Math.max(.02, base.r)) - 1),
      1 + .3 * (Math.min(2, chosen.g / Math.max(.02, base.g)) - 1),
      1 + .3 * (Math.min(2, chosen.b / Math.max(.02, base.b)) - 1),
    );
  }
  return tint;
}

/** Share of the light behind a clear pane that the glass holds back. */
const GLASS_ABSORB = .08;
const GLASS_FROSTED = "#eef2f1";

/** Physical shaders are reserved for clearcoat and velvet sheen. */
export function makeMaterial(key: MaterialKey): THREE.MeshStandardMaterial {
  const { look } = key;
  const recipe = textureRecipe(look);
  const glass = ["glass-clear", "glass-window", "glass-frosted"].includes(look);
  const clearcoat = ["ceramic-sanitary", "lacquer", "tile-zellige", "tile-ceramic", "tile-subway"].includes(look);
  const velvet = look === "fabric-velvet";
  const fabric = ["fabric-velvet", "fabric-linen", "fabric-boucle", "bedding"].includes(look);
  const material = clearcoat || fabric ? new THREE.MeshPhysicalMaterial() : new THREE.MeshStandardMaterial();
  material.name = `Explore ${look}`;
  material.color.set(key.color ?? naturalColor(look));
  material.roughness = recipe.spec.roughness;
  material.metalness = recipe.metalness;
  material.envMapIntensity = glass || recipe.metalness ? 1 : .8;
  material.normalScale.set(1, 1);
  if (glass) {
    // A 6 mm pane bends nothing you could see, so the room or the garden shows
    // straight through and only its reflection is drawn on top. Physical
    // transmission would draw the whole house a second time on every frame.
    material.roughness = look === "glass-frosted" ? .4 : .02;
    material.transparent = true;
    material.depthWrite = false;
    if (look === "glass-frosted") {
      // Frosted glass scatters what is behind it into a pale, lit sheet.
      material.color.set(GLASS_FROSTED);
      material.opacity = .62;
    } else {
      // No diffuse colour: the reflection adds on top and the pane holds back a little light.
      material.color.set("#000000");
      material.opacity = GLASS_ABSORB;
      material.blending = THREE.CustomBlending;
      material.blendSrc = THREE.OneFactor;
      material.blendDst = THREE.OneMinusSrcAlphaFactor;
    }
  }
  if (material instanceof THREE.MeshPhysicalMaterial) {
    if (clearcoat) { material.clearcoat = 1; material.clearcoatRoughness = look === "tile-zellige" ? .14 : .09; }
    if (fabric) { material.sheen = velvet ? 1 : .3; material.sheenRoughness = .8; material.sheenColor.set(key.color ?? naturalColor(look)).lerp(new THREE.Color("#ffffff"), .35); }
  }
  if (look === "emissive-warm") { material.emissive.set("#ffe5b5"); material.emissiveIntensity = 5; }
  if (look === "lampshade") { material.emissive.set("#ffe5ba"); material.emissiveIntensity = .24; }
  return material;
}

/** DataTexture avoids a canvas/bitmap conversion and keeps uploads transferable. */
export function uploadTextureMaps(data: GeneratedTexture, anisotropy: number, lite = false): TextureMaps {
  const create = (bytes: Uint8Array, colorSpace: THREE.ColorSpace) => {
    const texture = new THREE.DataTexture(bytes, data.size, data.size, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.colorSpace = colorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1 / data.spanX, 1 / data.spanY);
    texture.flipY = false;
    texture.generateMipmaps = true;
    // Without a GPU every filter tap is paid for by the CPU: one mip, no blending between them.
    texture.minFilter = lite ? THREE.LinearMipmapNearestFilter : THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = anisotropy;
    texture.channel = 0; // r186 AO reads the same metre-scaled uv channel.
    texture.needsUpdate = true;
    return texture;
  };
  return { map: create(data.albedo, THREE.SRGBColorSpace), normal: create(data.normal, THREE.NoColorSpace), orm: create(data.orm, THREE.NoColorSpace) };
}

/** One painting atlas. The normal and roughness stay flat so the picture is not embossed. */
export function uploadArtAtlas(pixels: Uint8Array, width: number, height: number, anisotropy: number, lite = false): TextureMaps {
  const map = new THREE.DataTexture(pixels, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  // Canvas rows start at the top. The atlas cells are stored with v pointing up.
  map.flipY = true;
  map.generateMipmaps = true;
  map.minFilter = lite ? THREE.LinearMipmapNearestFilter : THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = anisotropy;
  map.needsUpdate = true;
  const tiny = (bytes: Uint8Array) => {
    const texture = new THREE.DataTexture(bytes, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
    texture.colorSpace = THREE.NoColorSpace;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    return texture;
  };
  return {
    map,
    normal: tiny(new Uint8Array([128, 128, 255, 255])),
    // Full light, matte paper, no metal.
    orm: tiny(new Uint8Array([255, 217, 0, 255])),
  };
}

/** Attach maps to the existing stand-in, preserving all scene references. */
export function textureMaterial(material: THREE.MeshStandardMaterial, key: MaterialKey, maps: TextureMaps): void {
  material.map = maps.map; material.normalMap = maps.normal;
  material.aoMap = maps.orm; material.aoMapIntensity = .5;
  material.roughnessMap = maps.orm; material.metalnessMap = maps.orm;
  material.roughness = 1; // G already contains the absolute finish roughness.
  material.metalness = 1; // B is zero for dielectrics, one for metals.
  material.color.copy(materialTint(key));
  // Glass keeps the colour its blending relies on, without a diffuse green cast.
  if (key.look === "glass-frosted") material.color.set(GLASS_FROSTED);
  else if (["glass-clear", "glass-window"].includes(key.look)) material.color.set("#000000");
  material.needsUpdate = true;
}
