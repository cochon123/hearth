import { Material, Texture, WebGLRenderTarget } from "three";
import { Pass } from "postprocessing";

interface AmbientPass extends Pass { configuration: { gammaCorrection: boolean; transparencyAware: boolean } }

/** N8AO's fullscreen shaders are nested resources its inherited disposal misses. */
export function configureAmbientPass(value: unknown): void {
  if (!(value instanceof Pass) || !("configuration" in value)) return;
  const pass = value as AmbientPass;
  // The final composer output applies the only display transfer function.
  pass.configuration.gammaCorrection = false;
  // Opaque architecture writes depth. Avoid two full scene passes for highlights
  // and ghost surfaces, which intentionally do not need contact shadows.
  pass.configuration.transparencyAware = false;
  const dispose = pass.dispose.bind(pass);
  let disposed = false;
  pass.dispose = () => {
    if (disposed) return;
    disposed = true;
    const released = new Set<unknown>();
    for (const property of Object.values(pass)) {
      // The base Pass releases direct targets, textures, and materials.
      if (property instanceof WebGLRenderTarget || property instanceof Texture || property instanceof Material) continue;
      if (property && typeof property === "object" && "material" in property && property.material instanceof Material && !released.has(property.material)) {
        property.material.dispose(); released.add(property.material);
      }
    }
    dispose();
  };
}
