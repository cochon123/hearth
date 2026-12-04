import type { LookId } from "../../ids";
import { textureRecipe } from "../recipes";
import { aoFromHeight, makeFields, normalsFromHeight, packOrm } from "./fields";
import { paintRows, preparePattern, type PaintCtx } from "./surfaces";
import { hash2 } from "./noise";

/** Bump this whenever pattern or packing changes invalidate persisted maps. */
export const GENERATOR_VERSION = 6;

export interface GeneratedTexture {
  look: LookId;
  size: number;
  spanX: number;
  spanY: number;
  albedo: Uint8Array;
  normal: Uint8Array;
  orm: Uint8Array;
}

function setup(look: LookId, size: number) {
  if (!Number.isInteger(size) || size < 4 || size > 2048) throw new RangeError("Texture size must be an integer from 4 to 2048");
  const recipe = textureRecipe(look);
  let seed = 17;
  for (let i = 0; i < look.length; i++) seed = hash2(seed, look.charCodeAt(i), 193);
  const { spanX, spanY } = recipe;
  const fields = makeFields(size, spanX, spanY, recipe.metalness);
  const ctx: PaintCtx = { size, spanX, spanY, seed, fields, courses: null, columns: null, spineRgb: null };
  preparePattern(ctx, recipe.spec);
  return { recipe, ctx };
}

function finish(look: LookId, ctx: PaintCtx, reliefM: number): GeneratedTexture {
  const { fields, size, spanX, spanY } = ctx;
  return {
    look, size, spanX, spanY, albedo: fields.albedo,
    normal: normalsFromHeight(fields.height, size, spanX, spanY, reliefM),
    orm: packOrm(aoFromHeight(fields.height, size, 1.6), fields.rough, fields.metal),
  };
}

/** Pure typed-array generation also powers Node visual QA and worker jobs. */
export function generateTexture(look: LookId, size: number): GeneratedTexture {
  const { ctx, recipe } = setup(look, size);
  paintRows(ctx, recipe.spec, 0, size);
  return finish(look, ctx, recipe.reliefM);
}

/** Yield between short row batches when workers are unavailable. */
export async function generateTextureChunked(look: LookId, size: number): Promise<GeneratedTexture> {
  const { ctx, recipe } = setup(look, size);
  for (let y = 0; y < size; y += 8) {
    paintRows(ctx, recipe.spec, y, Math.min(size, y + 8));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return finish(look, ctx, recipe.reliefM);
}
