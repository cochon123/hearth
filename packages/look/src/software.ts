import type { WebGLRenderer } from "three";
import type { Quality } from "./ids";

/**
 * Is this page drawn by the CPU? Software drawing (SwiftShader, llvmpipe and
 * the like) pays for every pixel and every filter tap, so everything that
 * adapts to the machine asks here first.
 */
const SOFTWARE_NAMES = /swiftshader|llvmpipe|software/i;

/** True where the renderer is software drawing. */
export function isSoftwareRenderer(renderer: WebGLRenderer): boolean {
  const ctx = renderer.getContext();
  const info = ctx.getExtension("WEBGL_debug_renderer_info");
  const name = info ? String(ctx.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  return SOFTWARE_NAMES.test(name);
}

/** Software drawing gets the lighter maps: they are a quarter of the work to sample. */
export function lookQuality(renderer: WebGLRenderer): Quality {
  return isSoftwareRenderer(renderer) ? "smooth" : "beautiful";
}

let drawnBySoftware: boolean | null = null;

/** In development a page can be made to take the software path on any machine: `?lite=1`. */
function liteForced(): boolean {
  if (typeof process !== "undefined" && process.env?.NODE_ENV === "production") return false;
  if (typeof location === "undefined") return false;
  return new URLSearchParams(location.search).get("lite") === "1";
}

/**
 * Whether this page is drawn by the CPU, asked before any renderer exists (a
 * throwaway context, made once). Lets a view pick its lightest finish before
 * it draws a single frame.
 */
export function pageIsDrawnBySoftware(): boolean {
  if (drawnBySoftware !== null) return drawnBySoftware;
  if (typeof document === "undefined") return false;
  if (liteForced()) return (drawnBySoftware = true);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
  if (!ctx) return (drawnBySoftware = false);
  const info = ctx.getExtension("WEBGL_debug_renderer_info");
  const name = info ? String(ctx.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  ctx.getExtension("WEBGL_lose_context")?.loseContext();
  drawnBySoftware = SOFTWARE_NAMES.test(name);
  return drawnBySoftware;
}
