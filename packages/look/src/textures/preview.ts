import type { LookId } from "../ids";
import { generateTextureChunked, type GeneratedTexture } from "./generators";
import { materialTint } from "./materials";
import { rememberTexture, sessionTexture } from "./session";
import { TexturePool } from "./pool";

const previews = new Map<string, string>();
const pending = new Map<LookId, Promise<GeneratedTexture>>();
let previewPool: TexturePool | undefined;
let activeJobs = 0;
const linear = (v: number) => v <= .04045 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4);
const srgb = (v: number) => v <= .0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - .055;

async function previewData(look: LookId): Promise<GeneratedTexture> {
  for (const size of [512, 256, 1024, 128]) { const ready = sessionTexture(look, size); if (ready) return ready; }
  const active = pending.get(look);
  if (active) return active;
  const pool = typeof Worker === "undefined" ? null : previewPool ??= new TexturePool();
  activeJobs++;
  const task = (pool ? pool.generate(look, 128) : generateTextureChunked(look, 128)).then((data) => { rememberTexture(data); return data; }).finally(() => { pending.delete(look);
    if (--activeJobs === 0) { previewPool?.dispose(); previewPool = undefined; } });
  pending.set(look, task);
  return task;
}

/** Lit crops are cached per swatch; ready looks only need a small canvas upload. */
export async function lookPreview(look: LookId, color?: string, sizePx = 96): Promise<string | null> {
  if (typeof document === "undefined") return null;
  const size = Math.min(512, Math.max(8, Math.round(sizePx) || 96));
  const key = `${look}|${color?.toLowerCase() ?? ""}|${size}`;
  const cached = previews.get(key);
  if (cached) return cached;
  const data = await previewData(look);
  const canvas = document.createElement("canvas"); canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const pixels = ctx.createImageData(size, size);
  const tint = materialTint({ look, color });
  const multipliers = [tint.r, tint.g, tint.b];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const src = (Math.min(data.size - 1, Math.floor((1 - (y + .5) / size) * data.size)) * data.size + Math.floor((x + .5) / size * data.size)) * 4;
    const dst = (y * size + x) * 4;
    const nx = data.normal[src]! / 127.5 - 1, ny = data.normal[src + 1]! / 127.5 - 1, nz = data.normal[src + 2]! / 127.5 - 1;
    const light = .65 + .35 * Math.max(0, nx * -.35 + ny * .45 + nz * .82);
    for (let c = 0; c < 3; c++) pixels.data[dst + c] = Math.min(255, srgb(linear(data.albedo[src + c]! / 255) * multipliers[c]! * light) * 255);
    pixels.data[dst + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  const url = canvas.toDataURL("image/png");
  previews.set(key, url);
  if (previews.size > 512) previews.delete(previews.keys().next().value!);
  return url;
}
