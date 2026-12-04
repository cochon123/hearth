/**
 * The cladding library: the procedural brick, siding, stone, render and roofing,
 * drawn once and shared by a whole house. No file is downloaded; the maps are
 * cooked in a worker the first time a house needs them and kept for the next
 * visit. It loads lazily so a house with nothing to clad pays nothing.
 *
 * Any renderer takes it: the 3D view of the old app and the rebuild's scene.
 */

import type { Material, WebGLRenderer } from "three";
import { materialKeyString, type MaterialKey } from "./ids";
import { liteMaterial, refreshLite } from "./lite";
import { isSoftwareRenderer, lookQuality } from "./software";

export interface CladdingLibrary {
  /** The stand-in until the maps are cooked, then the same material, textured in place. */
  get(key: MaterialKey): Material;
  /** Resolves once every look in `keys` is uploaded. */
  prepare(keys: readonly MaterialKey[]): Promise<void>;
}

const libraries = new WeakMap<WebGLRenderer, Promise<CladdingLibrary>>();

/** One library per renderer; the module that cooks the maps loads on first use. */
export function claddingLibrary(renderer: WebGLRenderer): Promise<CladdingLibrary> {
  let library = libraries.get(renderer);
  if (!library) {
    library = import("./textures").then(({ createMaterialLibrary }) => {
      const software = isSoftwareRenderer(renderer);
      const textured = createMaterialLibrary({ renderer, quality: lookQuality(renderer), lite: software });
      return software ? diffuse(textured) : textured;
    });
    libraries.set(renderer, library);
  }
  return library;
}

/** The same library on diffuse surfaces, for a page drawn by the CPU. */
function diffuse(library: CladdingLibrary): CladdingLibrary {
  const made = new Map<string, { key: MaterialKey; material: Material }>();
  return {
    get(key) {
      const id = materialKeyString(key);
      let hit = made.get(id);
      if (!hit) {
        hit = { key, material: liteMaterial(library.get(key)) };
        made.set(id, hit);
      }
      return hit.material;
    },
    async prepare(keys) {
      await library.prepare(keys);
      for (const key of keys) {
        const hit = made.get(materialKeyString(key));
        if (hit) refreshLite(hit.material, library.get(key));
      }
    },
  };
}
