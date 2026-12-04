import type { LookId } from "../ids";
import type { GeneratedTexture } from "./generators";
import { textureCacheKey } from "./cache";
import { textureResources } from "../resources";

const textures = new Map<string, GeneratedTexture>();
let total = 0;
const bytes = (data: GeneratedTexture) => data.albedo.byteLength + data.normal.byteLength + data.orm.byteLength;

export function sessionTexture(look: LookId, size: number): GeneratedTexture | undefined {
  const key = textureCacheKey(look, size), data = textures.get(key);
  if (data) { textures.delete(key); textures.set(key, data); }
  return data;
}

export function rememberTexture(data: GeneratedTexture): void {
  const key = textureCacheKey(data.look, data.size), old = textures.get(key);
  if (old) { total -= bytes(old); textures.delete(key); }
  textures.set(key, data); total += bytes(data);
  const budget = textureResources().textureCacheBytes;
  for (const [id, row] of textures) {
    if (total <= budget) break;
    textures.delete(id); total -= bytes(row);
  }
}
