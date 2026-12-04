/** Background work adapts to the computer; rendered quality never does here. */
export function textureResources(device: { hardwareConcurrency?: number; deviceMemory?: number } = typeof navigator === "undefined" ? {} : navigator) {
  const cores = Number.isFinite(device.hardwareConcurrency) ? Math.max(1, device.hardwareConcurrency!) : 4;
  const memory = Number.isFinite(device.deviceMemory) && device.deviceMemory! > 0 ? device.deviceMemory! : 8;
  return {
    textureWorkers: Math.min(Math.max(cores >= 2 && memory > 2 ? 2 : 1, Math.floor(cores / 2)), memory <= 2 ? 1 : memory <= 4 ? 2 : 4),
    // A small GPU reserve keeps recent A → B → C → A finish changes warm.
    retiredTextureBytes: (memory <= 2 ? 16 : memory <= 4 ? 24 : 32) * 1024 * 1024,
    // Only the reusable CPU cache is smaller. Textures used by a live scene
    // remain owned by that scene, at the quality the person selected.
    textureCacheBytes: (memory <= 2 ? 32 : memory <= 4 ? 64 : 120) * 1024 * 1024,
  };
}
