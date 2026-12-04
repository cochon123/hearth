/**
 * Pattern painters. Each one is periodic over the texture span: joints sit
 * on a lattice that divides the span, and every noise call uses that same span
 * as its period, so the right edge continues onto the left.
 *
 * Tintable looks stay near white. The colour lives on the material, and a
 * wide albedo would dye the chosen paint. Relief, roughness and a few percent
 * of value carry the surface instead.
 */

import { writePixel, type FieldBuffers } from "./fields";
import {
  clamp01,
  hash01,
  hash2,
  lerp,
  smoothstep,
  texFbm,
  texNoise,
  texWorley,
  wrap,
} from "./noise";

export type SurfaceKind =
  | "paint"
  | "plaster"
  | "microcement"
  | "weave"
  | "slats"
  | "grain"
  | "planks"
  | "vinyl"
  | "herringbone"
  | "tiles"
  | "zellige"
  | "hex"
  | "terrazzo"
  | "marble"
  | "slate"
  | "quartz"
  | "concrete-soft"
  | "concrete-raw"
  | "brick"
  | "ashlar"
  | "lap"
  | "batten"
  | "charred"
  | "panels"
  | "seam"
  | "roof-clay"
  | "roof-slate"
  | "shingles"
  | "sedum"
  | "gravel"
  | "carpet"
  | "velvet"
  | "boucle"
  | "leather"
  | "brushed"
  | "grass"
  | "asphalt"
  | "paving"
  | "soil"
  | "foliage"
  | "books"
  | "water"
  | "flat";

export interface SurfaceSpec {
  kind: SurfaceKind;
  tintable: boolean;
  /** Natural sRGB colour. Ignored for the albedo of tintable looks. */
  rgb: readonly [number, number, number];
  /** Second sRGB colour for per-piece variation. */
  alt: readonly [number, number, number];
  /** How far a tintable albedo may drop below white. */
  spread: number;
  roughness: number;
  roughVar: number;
  cellW: number;
  cellH: number;
  /** Joint width inside the cell, metres. */
  grout: number;
  /** Extra hue jitter for non-tintable pieces, 0..1. */
  pieceJitter: number;
}

export interface PaintCtx {
  size: number;
  spanX: number;
  spanY: number;
  seed: number;
  fields: FieldBuffers;
  /** Course or spine edges, built once for irregular layouts. */
  courses: Float32Array | null;
  columns: Float32Array[] | null;
  spineRgb: Float32Array | null;
}

type RGB = readonly [number, number, number];

function put(
  ctx: PaintCtx,
  i: number,
  rgb: RGB,
  height: number,
  roughness: number,
): void {
  writePixel(ctx.fields, i, rgb[0], rgb[1], rgb[2], height, roughness);
}

function tone(spec: SurfaceSpec, n: number, towardAlt: number): RGB {
  if (spec.tintable) {
    const v = 1 - spec.spread * (1 - clamp01(n));
    return [v, v, v];
  }
  const t = clamp01(towardAlt);
  return [
    lerp(spec.rgb[0], spec.alt[0], t),
    lerp(spec.rgb[1], spec.alt[1], t),
    lerp(spec.rgb[2], spec.alt[2], t),
  ];
}

function mul(rgb: RGB, k: number): RGB {
  return [clamp01(rgb[0] * k), clamp01(rgb[1] * k), clamp01(rgb[2] * k)];
}

function roughAt(spec: SurfaceSpec, n: number): number {
  return clamp01(spec.roughness + (n - 0.5) * 2 * spec.roughVar);
}

function each(
  ctx: PaintCtx,
  y0: number,
  y1: number,
  body: (i: number, u: number, v: number) => void,
): void {
  const { size, spanX, spanY } = ctx;
  for (let y = y0; y < y1; y++) {
    const v = ((y + 0.5) / size) * spanY;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      body(row + x, ((x + 0.5) / size) * spanX, v);
    }
  }
}

/** Edges that start at 0 and end exactly on `span`, so the join is a joint. */
function fitEdges(span: number, seed: number, min: number, max: number, salt: number): Float32Array {
  const parts: number[] = [];
  let acc = 0;
  let i = 0;
  while (acc < span - min * 0.35 && i < 80) {
    const w = min + hash01(i, salt, seed) * (max - min);
    parts.push(w);
    acc += w;
    i++;
  }
  if (parts.length === 0) parts.push(span);
  const scale = span / acc;
  const edges = new Float32Array(parts.length + 1);
  let x = 0;
  edges[0] = 0;
  for (let k = 0; k < parts.length; k++) {
    x += parts[k]! * scale;
    edges[k + 1] = x;
  }
  edges[edges.length - 1] = span;
  return edges;
}

function findBand(edges: Float32Array, p: number): { index: number; local: number; width: number } {
  const span = edges[edges.length - 1] ?? 1;
  const x = wrap(p, span);
  let lo = 0;
  let hi = edges.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((edges[mid] ?? 0) <= x) lo = mid;
    else hi = mid - 1;
  }
  const start = edges[lo] ?? 0;
  const end = edges[lo + 1] ?? span;
  return { index: lo, local: x - start, width: Math.max(1e-4, end - start) };
}

export function preparePattern(ctx: PaintCtx, spec: SurfaceSpec): void {
  if (spec.kind === "planks" || spec.kind === "vinyl") {
    ctx.columns = Array.from({ length: Math.round(ctx.spanX / spec.cellW) }, (_, col) =>
      fitEdges(ctx.spanY, ctx.seed + col * 313, spec.cellH * .45, spec.cellH * 1.3, col));
    return;
  }
  if (spec.kind === "ashlar") {
    ctx.courses = fitEdges(ctx.spanY, ctx.seed, spec.cellH * 0.55, spec.cellH * 1.35, 3);
    ctx.columns = [];
    for (let c = 0; c < ctx.courses.length - 1; c++) {
      const jitter = hash01(c, 8, ctx.seed);
      ctx.columns.push(
        fitEdges(ctx.spanX, ctx.seed + c * 17, spec.cellW * (0.7 + jitter * 0.2), spec.cellW * (1.5 + jitter), 11 + c),
      );
    }
    return;
  }
  if (spec.kind === "books") {
    ctx.courses = fitEdges(ctx.spanX, ctx.seed, 0.012, 0.042, 2);
    const n = ctx.courses.length - 1;
    const rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const palette: RGB[] = [[.36,.16,.13],[.16,.24,.3],[.3,.36,.25],[.66,.51,.32],[.78,.74,.64],[.29,.22,.31],[.23,.2,.17],[.56,.34,.22]];
      const base = palette[hash2(i, 1, ctx.seed) % palette.length]!;
      const fade = .82 + hash01(i, 3, ctx.seed) * .22;
      const [r, g, b] = mul(base, fade);
      rgb[i * 3] = r;
      rgb[i * 3 + 1] = g;
      rgb[i * 3 + 2] = b;
    }
    ctx.spineRgb = rgb;
  }
}

export function paintRows(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  switch (spec.kind) {
    case "paint":
      paintSoft(ctx, spec, y0, y1, 14, 2, 0.35);
      return;
    case "plaster":
      paintSoft(ctx, spec, y0, y1, 7, 3, 0.7);
      return;
    case "flat":
      paintSoft(ctx, spec, y0, y1, 6, 1, 0.15);
      return;
    case "microcement":
      paintMicrocement(ctx, spec, y0, y1);
      return;
    case "weave":
      paintWeave(ctx, spec, y0, y1, 1);
      return;
    case "carpet":
      paintCarpet(ctx, spec, y0, y1);
      return;
    case "velvet":
      paintVelvet(ctx, spec, y0, y1);
      return;
    case "boucle":
      paintBoucle(ctx, spec, y0, y1);
      return;
    case "leather":
      paintLeather(ctx, spec, y0, y1);
      return;
    case "slats":
      paintDirectionalBoards(ctx, spec, y0, y1, "vertical");
      return;
    case "grain":
      each(ctx, y0, y1, (i, u, v) => {
        // Periodic growth rings without the joints of a flooring texture.
        const warp = texFbm(u, v, ctx.spanX, ctx.spanY, 3, 2, 3, ctx.seed);
        const wave = Math.sin(u / ctx.spanX * Math.PI * 2 * 7 + Math.sin(v / ctx.spanY * Math.PI * 2) * 1.4 + warp * 1.2);
        const late = Math.max(0, wave) ** 7;
        const fine = texNoise(u, v, ctx.spanX, ctx.spanY, 44, 5, ctx.seed + 3);
        put(ctx, i, mul(lerpRgb(spec.rgb, spec.alt, .2 + warp * .35), .98 - late * .10 + (fine - .5) * .05), .5 - late * .12 + fine * .03, roughAt(spec, fine));
      });
      return;
    case "vinyl":
    case "planks":
      paintPlanks(ctx, spec, y0, y1, spec.kind === "vinyl");
      return;
    case "herringbone":
      paintHerringbone(ctx, spec, y0, y1);
      return;
    case "tiles":
      paintTiles(ctx, spec, y0, y1, spec.kind === "tiles" && spec.cellW > spec.cellH * 2);
      return;
    case "zellige":
      paintZellige(ctx, spec, y0, y1);
      return;
    case "hex":
      paintHex(ctx, spec, y0, y1);
      return;
    case "terrazzo":
      paintTerrazzo(ctx, spec, y0, y1);
      return;
    case "marble":
      paintMarble(ctx, spec, y0, y1);
      return;
    case "slate":
      paintSlate(ctx, spec, y0, y1);
      return;
    case "quartz":
      paintQuartz(ctx, spec, y0, y1);
      return;
    case "concrete-soft":
      paintConcreteSoft(ctx, spec, y0, y1);
      return;
    case "concrete-raw":
      paintConcreteRaw(ctx, spec, y0, y1);
      return;
    case "brick":
      paintBrick(ctx, spec, y0, y1);
      return;
    case "ashlar":
      paintAshlar(ctx, spec, y0, y1);
      return;
    case "lap":
      paintLap(ctx, spec, y0, y1);
      return;
    case "batten":
      paintBatten(ctx, spec, y0, y1);
      return;
    case "charred":
      paintCharred(ctx, spec, y0, y1);
      return;
    case "panels":
      paintPanels(ctx, spec, y0, y1);
      return;
    case "seam":
      paintSeam(ctx, spec, y0, y1);
      return;
    case "roof-clay":
      paintClayRoof(ctx, spec, y0, y1);
      return;
    case "roof-slate":
      paintRoofSlate(ctx, spec, y0, y1);
      return;
    case "shingles":
      paintShingles(ctx, spec, y0, y1);
      return;
    case "sedum":
      paintSedum(ctx, spec, y0, y1);
      return;
    case "gravel":
      paintGravel(ctx, spec, y0, y1);
      return;
    case "brushed":
      paintBrushed(ctx, spec, y0, y1);
      return;
    case "grass":
      paintGrass(ctx, spec, y0, y1);
      return;
    case "asphalt":
      paintAsphalt(ctx, spec, y0, y1);
      return;
    case "paving":
      paintTiles(ctx, spec, y0, y1, true);
      return;
    case "soil":
      paintSoil(ctx, spec, y0, y1);
      return;
    case "foliage":
      paintFoliage(ctx, spec, y0, y1);
      return;
    case "books":
      paintBooks(ctx, spec, y0, y1);
      return;
    case "water":
      paintWater(ctx, spec, y0, y1);
      return;
    default: {
      const unknown: never = spec.kind;
      throw new Error(`Unknown surface ${String(unknown)}`);
    }
  }
}

function paintSoft(
  ctx: PaintCtx,
  spec: SurfaceSpec,
  y0: number,
  y1: number,
  freq: number,
  octaves: number,
  amp: number,
): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const n = texFbm(u, v, spanX, spanY, freq, freq, octaves, seed);
    const fine = texNoise(u, v, spanX, spanY, freq * 4, freq * 4, seed + 9);
    put(ctx, i, tone(spec, 0.55 + n * 0.45, n), 0.45 + (n - 0.5) * amp + (fine - 0.5) * amp * 0.35, roughAt(spec, fine));
  });
}

function paintMicrocement(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const cloud = texFbm(u, v, spanX, spanY, 4, 4, 4, seed);
    const trowel = texFbm(u, v, spanX, spanY, 2, 6, 3, seed + 4);
    const grit = texNoise(u, v, spanX, spanY, 40, 40, seed + 8);
    const n = cloud * 0.7 + trowel * 0.3;
    put(
      ctx,
      i,
      tone(spec, n, cloud),
      0.42 + (n - 0.5) * 0.5 + (grit - 0.5) * 0.18,
      roughAt(spec, grit * 0.4 + cloud * 0.6),
    );
  });
}

function paintWeave(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number, scale: number): void {
  const { spanX, spanY, seed } = ctx;
  const pitch = spanX / (Math.max(2, Math.round(spanX / (.0016 * scale) / 2)) * 2);
  each(ctx, y0, y1, (i, u, v) => {
    const fu = wrap(u, pitch * 2) / pitch;
    const fv = wrap(v, pitch * 2) / pitch;
    const warp = Math.abs(fu - 1);
    const weft = Math.abs(fv - 1);
    const over = (Math.floor(u / pitch) + Math.floor(v / pitch)) % 2 === 0;
    const thread = over ? 1 - warp * 0.55 : 1 - weft * 0.55;
    const fibre = texNoise(u, v, spanX, spanY, 80, 24, seed);
    const n = thread * (0.85 + fibre * 0.15);
    const h = 0.35 + n * 0.55;
    put(ctx, i, tone(spec, 0.7 + n * 0.3, fibre), h, roughAt(spec, 1 - thread * 0.2));
  });
}

function paintCarpet(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const pile = texFbm(u, v, spanX, spanY, 28, 36, 3, seed);
    const clump = texFbm(u, v, spanX, spanY, 5, 5, 3, seed + 3);
    const n = pile * 0.65 + clump * 0.35;
    put(ctx, i, tone(spec, n, clump), 0.25 + pile * 0.7, roughAt(spec, pile));
  });
}

function paintVelvet(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const nap = texFbm(u, v, spanX, spanY, 10, 36, 3, seed);
    const crush = texFbm(u, v, spanX, spanY, 3, 3, 3, seed + 6);
    put(ctx, i, tone(spec, 0.6 + nap * 0.4, crush), 0.4 + nap * 0.35 + crush * 0.2, roughAt(spec, nap));
  });
}

function paintBoucle(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const cell = texWorley(u, v, spanX, spanY, 46, 46, seed);
    const loop = smoothstep(0.34, 0.12, cell.f1);
    const yarn = texNoise(u, v, spanX, spanY, 20, 20, seed + 2);
    const n = 0.45 + loop * 0.4 + yarn * 0.15;
    put(ctx, i, tone(spec, n, yarn), 0.2 + loop * 0.75, roughAt(spec, 1 - loop * 0.3));
  });
}

function paintLeather(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const cell = texWorley(u, v, spanX, spanY, 38, 34, seed);
    const pebble = smoothstep(0.28, 0.05, cell.f1);
    const crease = texFbm(u, v, spanX, spanY, 3, 2, 4, seed + 5);
    const pore = texNoise(u, v, spanX, spanY, 50, 50, seed + 9);
    const n = 0.55 + pebble * 0.25 + (crease - 0.5) * 0.2;
    put(ctx, i, tone(spec, n, crease), 0.35 + pebble * 0.4 + crease * 0.15 + pore * 0.05, roughAt(spec, pore));
  });
}

function boardGrain(
  ctx: PaintCtx,
  spec: SurfaceSpec,
  u: number,
  v: number,
  across01: number,
  id: number,
): { rgb: RGB; height: number; rough: number } {
  const { spanX, spanY, seed } = ctx;
  const shiftU = (id % 4096) * 0.001;
  const warp = texFbm(u + shiftU, v, spanX, spanY, 3, 4, 3, seed + (id % 97));
  // Broad growth bands plus narrow latewood: avoid the draft's pinstripe grain.
  const center = .2 + hash01(id, 14, seed) * .6;
  const lengthPhase = Math.sin(v / spanY * Math.PI * 2 + hash01(id, 15, seed) * Math.PI * 2);
  const radius = Math.sqrt((across01 - center) ** 2 + lengthPhase ** 2 * .035);
  const phase = radius * 12 + warp * .9;
  const rings = Math.sin(phase * Math.PI * 2);
  const late = Math.pow(Math.max(0, rings), 8);
  const fine = texFbm(u, v, spanX, spanY, 24, 3, 2, seed + 11);
  const piece = hash01(id, 3, seed);
  const base = tone(spec, .5 + fine * .5, clamp01(piece * spec.pieceJitter + (1 - spec.pieceJitter) * .5));
  const value = spec.tintable ? 1 - spec.spread * late : .99 - late * .11 + (fine - .5) * .17;
  const rgb = mul(base, value);
  const height = clamp01(.65 - late * .1 + fine * .08);
  return { rgb, height, rough: roughAt(spec, 0.4 + late * 0.4 + fine * 0.2) };
}

function paintDirectionalBoards(
  ctx: PaintCtx,
  spec: SurfaceSpec,
  y0: number,
  y1: number,
  axis: "vertical" | "horizontal",
): void {
  const { spanX, spanY, seed } = ctx;
  const width = axis === "vertical" ? spec.cellW : spec.cellH;
  const spanAlong = axis === "vertical" ? spanY : spanX;
  each(ctx, y0, y1, (i, u, v) => {
    const across = axis === "vertical" ? u : v;
    const along = axis === "vertical" ? v : u;
    const col = Math.floor(across / width);
    const local = across - col * width;
    const gap = spec.grout;
    const edge = Math.min(local, width - local);
    if (edge < gap * 0.5) {
      const mortar = spec.tintable ? tone(spec, 0.35, 0) : mul(spec.alt, 0.18);
      put(ctx, i, mortar, 0.08, Math.min(1, spec.roughness + 0.15));
      return;
    }
    const id = hash2(col, 1, seed);
    const across01 = (local - gap * 0.5) / (width - gap);
    const grain = boardGrain(ctx, spec, u, v, across01, id);
    const bevel = smoothstep(0, Math.min(0.004, width * 0.12), edge - gap * 0.5);
    const knot = knotHeight(local / width, wrap(along, spanAlong) / spanAlong, id, seed);
    put(ctx, i, knot.rgb ? mul(grain.rgb, knot.rgb) : grain.rgb, grain.height * (0.35 + bevel * 0.65) * knot.height, grain.rough);
  });
}

function knotHeight(across01: number, along01: number, id: number, seed: number): { rgb: number; height: number } {
  if (hash01(id, 6, seed) < 0.78) return { rgb: 1, height: 1 };
  const kx = 0.35 + hash01(id, 7, seed) * 0.3;
  const ky = hash01(id, 8, seed);
  const dy = Math.min(Math.abs(along01 - ky), 1 - Math.abs(along01 - ky));
  const d = Math.hypot((across01 - kx) * 2.4, dy * 5);
  if (d > 0.16) return { rgb: 1, height: 1 };
  const k = 1 - d / 0.16;
  return { rgb: 1 - k * 0.35, height: 1 - k * 0.25 };
}

function paintPlanks(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number, vinyl: boolean): void {
  const { spanX, spanY, seed } = ctx;
  const plankW = spec.cellW;
  const plankL = spec.cellH;
  each(ctx, y0, y1, (i, u, v) => {
    const col = Math.floor(u / plankW);
    const shift = hash01(col, 2, seed) * plankL;
    const edges = ctx.columns?.[col];
    const piece = edges ? findBand(edges, v + shift) : null;
    const length = piece?.width ?? plankL;
    const along = piece?.local ?? wrap(v + shift, plankL);
    const row = piece?.index ?? wrap(Math.floor((v + shift) / plankL), Math.round(spanY / plankL));
    const local = u - col * plankW;
    const gap = Math.max(spec.grout, spanX / ctx.size * .65);
    const edgeX = Math.min(local, plankW - local);
    const edgeY = Math.min(along, length - along);
    const edge = Math.min(edgeX, edgeY);
    if (edgeX < gap * 0.5 || edgeY < gap * 0.35) {
      const mortar = spec.tintable ? tone(spec, 0.4, 0) : mul(spec.alt, vinyl ? 0.7 : 0.4);
      put(ctx, i, mortar, 0.06, Math.min(1, spec.roughness + 0.1));
      return;
    }
    const id = hash2(wrap(col, Math.round(spanX / spec.cellW)), wrap(row, Math.round(spanY / spec.cellH)), seed);
    const across01 = local / plankW;
    const grain = boardGrain(ctx, spec, u, v, across01, id);
    const bevel = smoothstep(0, 0.005, edge);
    const flat = vinyl ? 0.82 : 0.55;
    put(ctx, i, grain.rgb, lerp(flat, grain.height, bevel), vinyl ? clamp01(spec.roughness + 0.05) : grain.rough);
  });
}

/** Rectangular boards interlock at right angles; no chevron mitres. */
function paintHerringbone(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const units = Math.round(spec.cellH / spec.cellW);
  const period = Math.round(ctx.spanX * Math.SQRT1_2 / spec.cellW);
  each(ctx, y0, y1, (i, u, v) => {
    const xx = (u + v) * Math.SQRT1_2 / spec.cellW;
    const yy = (v - u) * Math.SQRT1_2 / spec.cellW;
    const ix = Math.floor(xx), iy = Math.floor(yy);
    const phase = wrap(ix + iy, units * 2);
    const horizontal = phase < units;
    const sx = horizontal ? ix - phase : ix;
    const sy = horizontal ? iy : iy - (phase - units);
    const along = horizontal ? xx - sx : yy - sy;
    const across = horizontal ? yy - sy : xx - sx;
    const edge = Math.min(across, 1 - across, along, units - along) * spec.cellW;
    if (edge < spec.grout) {
      put(ctx, i, mul(spec.alt, .42), .05, spec.roughness);
      return;
    }
    const id = hash2(wrap(sx, period), wrap(sy, period), ctx.seed);
    const grain = boardGrain(ctx, spec, u, v, across, id);
    put(ctx, i, grain.rgb, grain.height * (.4 + .6 * smoothstep(0, .004, edge)), grain.rough);
  });
}

function cellOf(p: number, cell: number, stagger: number): { index: number; local: number } {
  const shifted = p - stagger;
  const index = Math.floor(shifted / cell);
  return { index, local: shifted - index * cell };
}

function paintTiles(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number, stagger: boolean): void {
  const { spanX, spanY, seed } = ctx;
  const cellW = spec.cellW;
  const cellH = spec.cellH;
  const grout = spec.grout;
  each(ctx, y0, y1, (i, u, v) => {
    const row = Math.floor(v / cellH);
    const off = stagger && row % 2 !== 0 ? cellW * 0.5 : 0;
    const col = cellOf(u, cellW, off);
    const localY = v - row * cellH;
    const edge = Math.min(col.local, cellW - col.local, localY, cellH - localY);
    const ragged = Math.max(grout, Math.min(spanX, spanY) / ctx.size * .55) * (0.9 + texNoise(u, v, spanX, spanY, 24, 24, seed + 3) * .2);
    if (edge < ragged) {
      const g = spec.tintable ? tone(spec, 0.72, 0) : lerpRgb(spec.alt, [0.78, 0.76, 0.7], 0.55);
      put(ctx, i, mul(g, 0.92), 0.12 + edge / Math.max(ragged, 1e-4) * 0.2, Math.min(1, spec.roughness + 0.2));
      return;
    }
    const id = hash2(wrap(col.index, Math.round(spanX / cellW)), row, seed);
    const piece = hash01(id, 1, seed);
    const fine = texFbm(u, v, spanX, spanY, 10, 10, 2, seed + (id % 50));
    const speck = texNoise(u, v, spanX, spanY, 36, 36, seed + 7);
    const rgb = mul(tone(spec, 0.65 + fine * 0.35, piece * spec.pieceJitter), spec.tintable ? 1 : 0.92 + speck * 0.1);
    const bevel = smoothstep(0, Math.min(0.006, cellW * 0.08), edge - ragged);
    put(ctx, i, rgb, 0.55 + bevel * 0.4 + (fine - 0.5) * 0.08, roughAt(spec, speck));
  });
}

function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function paintZellige(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const cell = spec.cellW;
  each(ctx, y0, y1, (i, u, v) => {
    const wobbleU = (texFbm(u, v, spanX, spanY, 4, 4, 3, seed) - 0.5) * cell * 0.16;
    const wobbleV = (texFbm(u, v, spanX, spanY, 4, 4, 3, seed + 5) - 0.5) * cell * 0.16;
    const uu = u + wobbleU;
    const vv = v + wobbleV;
    // Periodic warped joints continue through either side of the texture.
    const edgeU = Math.min(wrap(uu, cell), cell - wrap(uu, cell));
    const edgeV = Math.min(wrap(vv, cell), cell - wrap(vv, cell));
    const edgeWrap = Math.min(edgeU, edgeV);
    if (edgeWrap < spec.grout) {
      put(ctx, i, spec.tintable ? tone(spec, 0.62, 0) : mul(spec.alt, 0.75), 0.18, spec.roughness + 0.15);
      return;
    }
    const id = hash2(wrap(Math.floor(uu / cell), Math.round(spanX / cell)), wrap(Math.floor(vv / cell), Math.round(spanY / cell)), seed);
    const glaze = texFbm(uu, vv, spanX, spanY, 2, 3, 4, seed + (id % 40));
    const piece = hash01(id, 4, seed);
    const rgb = tone(spec, .2 + piece * .65 + glaze * .15, piece);
    const bevel = smoothstep(0, 0.008, edgeWrap - spec.grout);
    put(ctx, i, rgb, 0.4 + bevel * 0.45 + glaze * 0.15, roughAt(spec, 1 - glaze * 0.5 + piece * 0.2));
  });
}

function paintHex(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const radius = spec.cellW;
  const w = Math.sqrt(3) * radius;
  const qPeriod = Math.max(1, Math.round(spanX / w));
  const rPeriod = Math.max(2, Math.round(spanY / (1.5 * radius)));
  const rWrap = rPeriod % 2 === 0 ? rPeriod : rPeriod + 1;
  each(ctx, y0, y1, (i, u, v) => {
    const qf = ((Math.sqrt(3) / 3) * u - (1 / 3) * v) / radius;
    const rf = ((2 / 3) * v) / radius;
    const [q, r] = hexRound(qf, rf);
    const [wq, wr] = wrapHex(q, r, qPeriod, rWrap);
    const [cx, cy] = hexToPixel(q, r, radius);
    const dx = Math.abs(u - cx);
    const dy = Math.abs(v - cy);
    const dist = Math.max(dx, dx * .5 + dy * Math.sqrt(3) * .5);
    const inradius = radius * Math.sqrt(3) * .5;
    if (dist > inradius - spec.grout) {
      put(ctx, i, spec.tintable ? tone(spec, 0.7, 0) : mul(spec.alt, 0.8), 0.16, spec.roughness + 0.12);
      return;
    }
    const piece = hash01(wq, wr, seed);
    const fine = texNoise(u, v, spanX, spanY, 16, 16, seed);
    const rgb = tone(spec, 0.6 + fine * 0.4, piece * spec.pieceJitter);
    const bevel = smoothstep(0, 0.004, inradius - spec.grout - dist);
    put(ctx, i, rgb, 0.5 + bevel * 0.45, roughAt(spec, fine));
  });
}

function hexRound(q: number, r: number): [number, number] {
  const s = -q - r;
  let rq = Math.round(q);
  let rr = Math.round(r);
  const rs = Math.round(s);
  const dq = Math.abs(rq - q);
  const dr = Math.abs(rr - r);
  const ds = Math.abs(rs - s);
  if (dq > dr && dq > ds) rq = -rr - rs;
  else if (dr > ds) rr = -rq - rs;
  return [rq, rr];
}

function hexToPixel(q: number, r: number, radius: number): [number, number] {
  return [radius * Math.sqrt(3) * (q + r / 2), radius * 1.5 * r];
}

function wrapHex(q: number, r: number, qPeriod: number, rPeriod: number): [number, number] {
  const rPrime = wrap(r, rPeriod);
  const k = (r - rPrime) / rPeriod;
  const qAdj = q + k * (rPeriod / 2);
  return [wrap(qAdj, qPeriod), rPrime];
}

function paintTerrazzo(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const warp = texNoise(u, v, spanX, spanY, 12, 12, seed + 19) - .5;
    const cell = texWorley(u + warp * spanX * .015, v - warp * spanY * .015, spanX, spanY, 22, 22, seed);
    const chip = cell.f2 - cell.f1 > .23 + (cell.id % 7) * .04;
    const fine = texNoise(u, v, spanX, spanY, 30, 30, seed + 4);
    const cloud = texFbm(u, v, spanX, spanY, 3, 3, 3, seed + 2);
    let rgb = tone(spec, 0.75 + cloud * 0.25, cloud * 0.3);
    let height = 0.62 + (fine - 0.5) * 0.06;
    if (chip && !spec.tintable) {
      const hue = (cell.id % 5) / 4;
      const chipRgb: RGB = hue < 0.2 ? [0.15, 0.15, 0.16] : hue < 0.4 ? [0.82, 0.8, 0.76] : hue < 0.6 ? [0.55, 0.32, 0.22] : hue < 0.8 ? [0.45, 0.48, 0.46] : [0.72, 0.55, 0.38];
      rgb = chipRgb;
      height = 0.7;
    } else if (chip) {
      const shade = 0.78 + (cell.id % 7) / 40;
      rgb = [shade, shade, shade];
      height = 0.7;
    }
    put(ctx, i, rgb, height, roughAt(spec, chip ? 0.3 : fine));
  });
}

function paintMarble(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const wx = u + (texFbm(u, v, spanX, spanY, 2, 2, 4, seed) - 0.5) * spanX * 0.35;
    const wy = v + (texFbm(u, v, spanX, spanY, 2, 3, 4, seed + 8) - 0.5) * spanY * 0.35;
    const vein = Math.abs(texFbm(wx, wy, spanX, spanY, 3, 2, 5, seed + 2) - 0.5);
    const line = smoothstep(.025, .002, vein);
    const halo = smoothstep(.09, .012, vein);
    const cloud = texFbm(u, v, spanX, spanY, 2, 2, 3, seed + 6);
    const rgb = spec.tintable
      ? tone(spec, 1 - line * spec.spread * 2, 0)
      : lerpRgb(spec.rgb, spec.alt, line * .52 + halo * .14 + (1 - cloud) * .045);
    put(ctx, i, rgb, 0.7 - line * 0.18 + cloud * 0.06, roughAt(spec, line));
  });
}

function paintSlate(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const cleft = texFbm(u, v, spanX, spanY, 5, 2, 4, seed);
    const layer = Math.sin((v / spanY) * Math.PI * 6 + cleft * 3);
    const flake = smoothstep(0.2, 0.85, cleft);
    const piece = hash01(Math.floor(u / spec.cellW), Math.floor(v / spec.cellH), seed);
    const lx = wrap(u, spec.cellW), ly = wrap(v, spec.cellH);
    const joint = Math.min(lx, spec.cellW-lx, ly, spec.cellH-ly) < Math.min(spanX, spanY) / ctx.size * .55;
    const rgb = mul(tone(spec, 0.5 + cleft * 0.5, piece * spec.pieceJitter), joint ? .55 : .94 + layer * .08);
    put(ctx, i, rgb, 0.3 + flake * 0.55 + layer * 0.08, roughAt(spec, flake));
  });
}

function paintQuartz(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const speck = texNoise(u, v, spanX, spanY, 48, 48, seed);
    const cloud = texFbm(u, v, spanX, spanY, 3, 3, 3, seed + 2);
    const spark = speck > 0.82 ? 1 : 0;
    const rgb = tone(spec, 0.8 + cloud * 0.2, spark * 0.4 + cloud * 0.15);
    put(ctx, i, spark && !spec.tintable ? mul(rgb, 1.15) : rgb, 0.72 + spark * 0.2 + (cloud - 0.5) * 0.06, roughAt(spec, speck));
  });
}

function paintConcreteSoft(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const cloud = texFbm(u, v, spanX, spanY, 3, 3, 5, seed);
    const grit = texNoise(u, v, spanX, spanY, 42, 42, seed + 4);
    const aggregate = grit > 0.78 ? (grit - 0.78) / 0.22 : 0;
    const rgb = mul(tone(spec, cloud, cloud * 0.45), 0.9 + aggregate * 0.18);
    put(ctx, i, rgb, 0.55 + (cloud - 0.5) * 0.25 + aggregate * 0.12, roughAt(spec, 1 - aggregate * 0.4));
  });
}

function paintConcreteRaw(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const panelW = spec.cellW;
  const panelH = spec.cellH;
  each(ctx, y0, y1, (i, u, v) => {
    const lx = wrap(u, panelW);
    const ly = wrap(v, panelH);
    const edge = Math.min(lx, panelW - lx, ly, panelH - ly);
    const joint = edge < 0.005;
    const hole =
      blob(lx, ly, panelW * 0.28, panelH * 0.22, 0.014) +
      blob(lx, ly, panelW * 0.72, panelH * 0.55, 0.014) +
      blob(lx, ly, panelW * 0.4, panelH * 0.78, 0.012);
    const grain = texFbm(u, v, spanX, spanY, 8, 2, 3, seed);
    const pore = texNoise(u, v, spanX, spanY, 36, 36, seed + 6);
    const pit = pore > 0.86 ? (pore - 0.86) / 0.14 : 0;
    if (joint) {
      put(ctx, i, mul(spec.rgb, 0.72), 0.15, spec.roughness);
      return;
    }
    const rgb = mul(tone(spec, 0.55 + grain * 0.45, grain), 1 - hole * 0.35);
    put(ctx, i, rgb, (0.5 + grain * 0.2) * (1 - hole) * (1 - pit * 0.7), roughAt(spec, pore));
  });
}

function blob(x: number, y: number, cx: number, cy: number, r: number): number {
  const d = Math.hypot(x - cx, y - cy);
  return d < r ? 1 - d / r : 0;
}

function paintBrick(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const cellW = spec.cellW;
  const cellH = spec.cellH;
  const mortar = spec.grout;
  each(ctx, y0, y1, (i, u, v) => {
    const row = Math.floor(v / cellH);
    const off = row % 2 !== 0 ? cellW * 0.5 : 0;
    const shifted = u - off;
    const col = Math.floor(shifted / cellW);
    const lx = shifted - col * cellW;
    const ly = v - row * cellH;
    const edge = Math.min(lx, cellW - lx, ly, cellH - ly);
    const chip = texNoise(u, v, spanX, spanY, 20, 12, seed + row);
    const ragged = mortar * (0.7 + chip * 0.7);
    if (edge < ragged) {
      const dust = texNoise(u, v, spanX, spanY, 18, 18, seed + 4);
      const g = spec.tintable ? tone(spec, 0.78, dust * 0.2) : lerpRgb([0.62, 0.6, 0.56], [0.78, 0.75, 0.68], dust);
      put(ctx, i, g, 0.18 + (edge / Math.max(ragged, 1e-4)) * 0.25, 0.92);
      return;
    }
    const id = hash2(wrap(col, Math.round(spanX / spec.cellW)), wrap(row, Math.round(spanY / spec.cellH)), seed);
    const piece = hash01(id, 1, seed);
    const mottled = texFbm(u, v, spanX, spanY, 8, 6, 3, seed + (id % 30));
    const pore = texNoise(u, v, spanX, spanY, 40, 28, seed + 9);
    const rgb = mul(tone(spec, mottled, piece), spec.tintable ? 1 : 0.88 + pore * 0.16);
    const bevel = smoothstep(0, 0.004, edge - ragged);
    const arris = chip > 0.86 && edge < mortar * 2.2 ? 0.7 : 1;
    put(ctx, i, mul(rgb, arris), (0.62 + mottled * 0.2) * bevel * arris, roughAt(spec, pore));
  });
}

function paintAshlar(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const courses = ctx.courses;
  const columns = ctx.columns;
  if (!courses || !columns) return;
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const course = findBand(courses, v);
    const cols = columns[course.index] ?? columns[0];
    if (!cols) return;
    const stone = findBand(cols, u);
    const edge = Math.min(stone.local, stone.width - stone.local, course.local, course.width - course.local);
    if (edge < spec.grout) {
      put(ctx, i, mul(spec.alt, 0.7), 0.16, 0.9);
      return;
    }
    const id = hash2(stone.index, course.index, seed);
    const piece = hash01(id, 2, seed);
    const grain = texFbm(u, v, spanX, spanY, 6, 4, 3, seed + (id % 20));
    const pit = texNoise(u, v, spanX, spanY, 28, 28, seed + 6);
    const rgb = mul(tone(spec, grain, piece), 0.9 + pit * 0.12);
    const bevel = smoothstep(0, 0.006, edge - spec.grout);
    put(ctx, i, rgb, (0.5 + grain * 0.35) * bevel, roughAt(spec, pit));
  });
}

function paintLap(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { seed } = ctx;
  const board = spec.cellH;
  each(ctx, y0, y1, (i, u, v) => {
    const row = Math.floor(v / board);
    const local = v - row * board;
    const shadow = smoothstep(0.012, 0, local);
    const id = hash2(1, row, seed);
    const grain = boardGrain(ctx, spec, u, v, local / board, id);
    const end = wrap(u + hash01(row, 5, seed) * 1.2, spec.cellW);
    const joint = end < 0.004 || spec.cellW - end < 0.004;
    const rgb = joint ? mul(grain.rgb, 0.7) : grain.rgb;
    put(ctx, i, mul(rgb, 1 - shadow * 0.45), grain.height * (1 - shadow * 0.65), grain.rough);
  });
}

function paintBatten(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { seed } = ctx;
  const pitch = spec.cellW;
  const batten = Math.min(0.038, pitch * 0.28);
  each(ctx, y0, y1, (i, u, v) => {
    const local = wrap(u, pitch);
    const onBatten = local < batten;
    const id = hash2(Math.floor(u / pitch), 1, seed);
    const grain = boardGrain(ctx, spec, u, v, onBatten ? local / batten : (local - batten) / (pitch - batten), id);
    const seam = Math.min(Math.abs(local - batten), Math.abs(local)) < 0.0015;
    const h = onBatten ? 0.92 : 0.45;
    put(ctx, i, seam ? mul(grain.rgb, 0.65) : grain.rgb, seam ? 0.2 : h * grain.height, grain.rough);
  });
}

function paintCharred(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const board = spec.cellW;
  each(ctx, y0, y1, (i, u, v) => {
    const local = wrap(u, board);
    const gap = local < spec.grout || board - local < spec.grout;
    const cell = texWorley(u, v, spanX, spanY, 26, 18, seed);
    const crack = smoothstep(0.09, 0.025, cell.f2 - cell.f1);
    const char = texFbm(u, v, spanX, spanY, 8, 4, 3, seed + 3);
    const rgb = gap ? mul(spec.rgb, 0.4) : lerpRgb(spec.rgb, spec.alt, crack * 0.65 + char * 0.2);
    put(ctx, i, rgb, gap ? 0.08 : 0.55 - crack * 0.4 + char * 0.15, roughAt(spec, crack));
  });
}

function paintPanels(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const lx = wrap(u, spec.cellW);
    const ly = wrap(v, spec.cellH);
    const edge = Math.min(lx, spec.cellW - lx, ly, spec.cellH - ly);
    const joint = edge < Math.max(spec.grout, Math.min(spanX, spanY) / ctx.size * .55);
    const screw =
      blob(lx, ly, 0.03, 0.04, 0.008) +
      blob(lx, ly, spec.cellW - 0.03, 0.04, 0.008) +
      blob(lx, ly, 0.03, spec.cellH * 0.5, 0.008) +
      blob(lx, ly, spec.cellW - 0.03, spec.cellH * 0.5, 0.008);
    const fine = texFbm(u, v, spanX, spanY, 6, 6, 2, seed);
    const rgb = tone(spec, 0.7 + fine * 0.3, fine * 0.2);
    put(ctx, i, mul(rgb, joint ? 0.75 : 1), joint ? 0.25 : 0.7 - screw * 0.45, roughAt(spec, fine));
  });
}

function paintSeam(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const pitch = spec.cellW;
  each(ctx, y0, y1, (i, u, v) => {
    const local = wrap(u, pitch);
    const rib = Math.min(local, pitch - local);
    const raised = smoothstep(0.018, 0.004, rib);
    const brush = texFbm(u, v, spanX, spanY, 4, 28, 2, seed);
    const rgb = tone(spec, 0.75 + brush * 0.25, brush * 0.15);
    put(ctx, i, mul(rgb, 0.9 + raised * 0.1), 0.45 + raised * 0.5, roughAt(spec, brush * 0.3 + raised * 0.2));
  });
}

function paintClayRoof(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const tileW = spec.cellW;
  const exposure = spec.cellH * 0.62;
  each(ctx, y0, y1, (i, u, v) => {
    const row = Math.floor(v / exposure);
    const localY = v - row * exposure;
    const off = row % 2 !== 0 ? tileW * 0.5 : 0;
    const localX = wrap(u + off, tileW);
    const arch = Math.sin((localX / tileW) * Math.PI);
    const lip = smoothstep(0.02, 0, localY);
    const id = hash2(Math.floor((u + off) / tileW), row, seed);
    const piece = hash01(id, 1, seed);
    const mottled = texFbm(u, v, spanX, spanY, 6, 4, 2, seed + (id % 20));
    const rgb = mul(tone(spec, mottled, piece), 0.78 + arch * 0.28);
    put(ctx, i, mul(rgb, 1 - lip * 0.55), arch * (0.35 + (1 - lip) * 0.6), roughAt(spec, mottled));
  });
}

function paintRoofSlate(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const tileW = spec.cellW;
  const exposure = spec.cellH * 0.45;
  each(ctx, y0, y1, (i, u, v) => {
    const row = Math.floor(v / exposure);
    const localY = v - row * exposure;
    const off = row % 2 !== 0 ? tileW * 0.5 : 0;
    const localX = wrap(u - off, tileW);
    const edge = Math.min(localX, tileW - localX);
    const lip = localY < 0.008 || edge < 0.004;
    const cleft = texFbm(u, v, spanX, spanY, 5, 3, 3, seed);
    const piece = hash01(Math.floor((u - off) / tileW), row, seed);
    const rgb = mul(tone(spec, cleft, piece * 0.7), lip ? 0.55 : 1);
    put(ctx, i, rgb, lip ? 0.15 : 0.55 + cleft * 0.3 - localY * 0.15, roughAt(spec, cleft));
  });
}

function paintShingles(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const tab = spec.cellW / 3;
  const exposure = spec.cellH * 0.42;
  each(ctx, y0, y1, (i, u, v) => {
    const row = Math.floor(v / exposure);
    const localY = v - row * exposure;
    const off = (row % 2) * tab * 0.5;
    const localX = wrap(u + off, tab);
    const cut = hash01(row, 4, seed);
    const scallop = localY > exposure * (0.82 + cut * 0.1) && localX > tab * 0.15 && localX < tab * 0.85;
    const granule = texNoise(u, v, spanX, spanY, 50, 40, seed);
    const lip = localY < 0.01 || localX < 0.006 || localX > tab - 0.006;
    const rgb = tone(spec, 0.45 + granule * 0.55, granule);
    put(ctx, i, mul(rgb, scallop || lip ? 0.6 : 1), scallop || lip ? 0.12 : 0.48 + granule * 0.35, roughAt(spec, granule));
  });
}

function paintSedum(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const clump = texWorley(u, v, spanX, spanY, 14, 12, seed);
    const leaf = texFbm(u, v, spanX, spanY, 18, 16, 3, seed + 2);
    const grow = smoothstep(.64, .18, clump.f1);
    const hue = hash01(clump.id, 1, seed);
    const greens: RGB[] = [
      [0.32, 0.46, 0.22],
      [0.55, 0.58, 0.28],
      [0.28, 0.4, 0.24],
      [0.62, 0.48, 0.3],
      [0.4, 0.52, 0.3],
    ];
    const pick = greens[clump.id % greens.length] ?? spec.rgb;
    const soil: RGB = [0.42, 0.36, 0.26];
    const rgb = lerpRgb(soil, pick, grow);
    const n = lerp(0.85, 0.7 + leaf * 0.4, grow);
    put(ctx, i, mul(rgb, n), lerp(0.25, 0.4 + leaf * 0.55, grow) * (0.7 + hue * 0.3), roughAt(spec, leaf));
  });
}

function paintGravel(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const cell = texWorley(u, v, spanX, spanY, 28, 26, seed);
    const stone = smoothstep(0.38, 0.1, cell.f1);
    const piece = hash01(cell.id, 2, seed);
    const grit = texNoise(u, v, spanX, spanY, 40, 40, seed + 5);
    const rgb = mul(tone(spec, 0.5 + grit * 0.5, piece), 0.75 + stone * 0.3);
    put(ctx, i, rgb, 0.15 + stone * 0.8, roughAt(spec, 1 - stone * 0.25));
  });
}

function paintBrushed(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const streak = texFbm(u, v, spanX, spanY, 2, 36, 3, seed);
    const micro = texNoise(u, v, spanX, spanY, 8, 60, seed + 4);
    const rgb = tone(spec, 0.8 + streak * 0.2, micro * 0.25);
    put(ctx, i, rgb, 0.55 + streak * 0.2 + micro * 0.1, roughAt(spec, streak));
  });
}

function paintGrass(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  // Features are sized in metres, so a longer span adds area, not bigger blades.
  const per = (m: number) => Math.max(1, Math.round(spanX / m));
  const patch = per(0.5), mass = per(0.09), tuft = per(0.05), fine = per(0.012), speck = per(0.007), bend = per(0.16);
  each(ctx, y0, y1, (i, u, v) => {
    const patches = texFbm(u, v, spanX, spanY, patch, patch, 3, seed + 7);
    // Hue drifts smoothly (never cell by cell) so the lawn cannot read as paving.
    const drift = texFbm(u, v, spanX, spanY, mass, mass, 3, seed + 9);
    const wu = u + (texNoise(u, v, spanX, spanY, bend, bend, seed + 11) - 0.5) * 0.05;
    const wv = v + (texNoise(u, v, spanX, spanY, bend, bend, seed + 13) - 0.5) * 0.05;
    const cell = texWorley(wu, wv, spanX, spanY, tuft, tuft, seed + 1);
    const grain = texNoise(u, v, spanX, spanY, fine, fine, seed + 3);
    const hair = texNoise(u, v, spanX, spanY, fine * 3, fine * 3, seed + 4);
    const tip = texWorley(u, v, spanX, spanY, speck, speck, seed + 5);
    const lean = smoothstep(0.35, 0.8, drift) * 0.55 + smoothstep(0.5, 0.85, patches) * 0.25;
    // Soft shade between tufts: a gentle crease, not an outline.
    const body = 1 - smoothstep(0.15, 1.0, cell.f1);
    const lit = tip.f1 < 0.22 ? 1 + (hash01(tip.id, 8, seed) - 0.3) * 0.5 : 1;
    const rgb = lerpRgb(spec.rgb, spec.alt, Math.min(0.7, lean));
    const value = (0.8 + body * 0.17 + (grain - 0.5) * 0.28 + (hair - 0.5) * 0.22 + (patches - 0.5) * 0.1) * lit;
    put(ctx, i, mul(rgb, value), 0.18 + body * 0.35 + grain * 0.25 + hair * 0.15 + (lit > 1 ? 0.1 : 0), roughAt(spec, grain));
  });
}

function paintAsphalt(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const grit = texNoise(u, v, spanX, spanY, 46, 46, seed);
    const stone = grit > 0.72 ? (grit - 0.72) / 0.28 : 0;
    const crackN = Math.abs(texFbm(u, v, spanX, spanY, 3, 3, 5, seed + 4) - 0.5);
    const crack = smoothstep(.009, .001, crackN);
    const rgb = lerpRgb(mul(spec.rgb, 0.85 + stone * 0.5), spec.alt, crack * 0.8);
    put(ctx, i, rgb, 0.4 + stone * 0.25 - crack * 0.28, roughAt(spec, 1 - stone * 0.3));
  });
}

function paintSoil(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const clod = texFbm(u, v, spanX, spanY, 6, 6, 4, seed);
    const crumb = texWorley(u, v, spanX, spanY, 20, 20, seed + 3);
    const pebble = crumb.f1 < 0.16 ? 1 : 0;
    const rgb = mul(lerpRgb(spec.rgb, spec.alt, clod), pebble ? 1.25 : 0.9 + clod * 0.2);
    put(ctx, i, rgb, 0.3 + clod * 0.4 + pebble * 0.25, roughAt(spec, clod));
  });
}

function paintFoliage(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  const per = (m: number) => Math.max(1, Math.round(spanX / m));
  const small = per(0.02), clumps = per(0.075);
  each(ctx, y0, y1, (i, u, v) => {
    const leaf = texWorley(u, v, spanX, spanY, small, Math.round(small * 0.9), seed);
    const clump = texWorley(u, v, spanX, spanY, clumps, clumps, seed + 6);
    const vein = texFbm(u, v, spanX, spanY, 4, 8, 3, seed + 2);
    const cover = smoothstep(0.68, 0.15, leaf.f1);
    const piece = hash01(leaf.id, 1, seed);
    const shift = (hash01(clump.id, 2, seed) - 0.5) * 2;
    // Leaf masses: bright in the middle of a clump, dark where one clump meets the next.
    const mass = 0.52 + 0.62 * smoothstep(0.78, 0.12, clump.f1);
    const sunlit = piece > 0.93 ? 1.22 : 1;
    const base = lerpRgb(spec.rgb, spec.alt, piece * 0.8);
    const tinted: RGB = [clamp01(base[0] * (1 + 0.14 * shift)), clamp01(base[1] * (1 + 0.04 * shift)), clamp01(base[2] * (1 - 0.14 * shift))];
    const rgb = lerpRgb([0.1, 0.15, 0.07], tinted, cover);
    put(ctx, i, mul(rgb, mass * sunlit * (0.84 + vein * 0.3)), lerp(0.15, 0.4 + vein * 0.4, cover) * (0.7 + mass * 0.3), roughAt(spec, vein));
  });
}

function paintBooks(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const edges = ctx.courses;
  const rgb = ctx.spineRgb;
  if (!edges || !rgb) return;
  const { spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const spine = findBand(edges, u);
    const o = spine.index * 3;
    const base: RGB = [rgb[o] ?? 0.5, rgb[o + 1] ?? 0.3, rgb[o + 2] ?? 0.2];
    const wear = texNoise(u, v, ctx.spanX, spanY, 8, 20, seed);
    const band = Math.sin((v / spanY) * Math.PI * 2 * (3 + (spine.index % 4)));
    const title = smoothstep(0.35, 0.7, band * 0.5 + 0.5) * 0.18;
    const edge = Math.min(spine.local, spine.width - spine.local) < 0.0008;
    const top = Math.min(v, spanY - v) < .002;
    const color = edge || top ? mul(base, 0.55) : mul(base, 0.82 + wear * 0.22 - title);
    put(ctx, i, color, edge ? 0.25 : 0.6 + wear * 0.15, roughAt(spec, wear));
  });
}

function paintWater(ctx: PaintCtx, spec: SurfaceSpec, y0: number, y1: number): void {
  const { spanX, spanY, seed } = ctx;
  each(ctx, y0, y1, (i, u, v) => {
    const ripple = Math.sin((u / spanX * 9 + texFbm(u, v, spanX, spanY, 2, 2, 3, seed) * 2) * Math.PI * 2);
    const cross = Math.sin((v / spanY * 6 + u / spanX * 2) * Math.PI * 2);
    const n = ripple * 0.6 + cross * 0.4;
    const rgb = mul(spec.rgb, 0.85 + n * 0.12);
    put(ctx, i, rgb, 0.5 + n * 0.18, roughAt(spec, 0.5 + n * 0.15));
  });
}
