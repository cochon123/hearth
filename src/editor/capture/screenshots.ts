"use client";

import type { ViewScreenshot } from "@/agent/tools/capture";
import { captureExploreView } from "@/explore/store";

/** Longest edge of a chat picture. Keeps threads light in storage and on the wire. */
const CHAT_PICTURE_MAX_EDGE = 1024;

export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxEdge || longest <= 0) return { width: Math.round(width), height: Math.round(height) };
  const scale = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function drawToPicture(
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  meta: Pick<ViewScreenshot, "name" | "view" | "label">,
  maxEdge = CHAT_PICTURE_MAX_EDGE,
): ViewScreenshot | null {
  if (sourceWidth < 8 || sourceHeight < 8) return null;
  const size = fitWithin(sourceWidth, sourceHeight, maxEdge);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, size.width, size.height);
  let image: string;
  try {
    image = canvas.toDataURL("image/jpeg", 0.87);
  } catch {
    return null;
  }
  if (!image.startsWith("data:image/")) return null;
  return { kind: "screenshot", image, mime: "image/jpeg", ...meta, width: size.width, height: size.height };
}

function loadImage(url: string, timeoutMs: number): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = window.setTimeout(() => {
      img.src = "";
      reject(new Error("Picture timed out"));
    }, timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error("Picture did not load"));
    };
    img.src = url;
  });
}

/**
 * The plan's own SVG. Scoped to its marker — the canvas shell also hosts
 * decorative SVGs (build-sheet art, toolbar icons) that must never be pictured.
 */
export function findPlanSvg(): SVGSVGElement | null {
  if (typeof document === "undefined") return null;
  const svg = document.querySelector("[data-hearth-canvas] svg[data-plan-theme]");
  return svg instanceof SVGSVGElement ? svg : null;
}

/**
 * The 3D view's canvas. The walkthrough lives under the same shell, so a
 * canvas inside `[data-hearth-explore-root]` is never the 3D view.
 */
export function findThreeCanvas(): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvases = document.querySelectorAll("[data-hearth-canvas] canvas");
  for (const node of canvases) {
    if (!(node instanceof HTMLCanvasElement)) continue;
    if (node.closest("[data-hearth-explore-root]")) continue;
    return node;
  }
  return null;
}

function threeCanvas(): HTMLCanvasElement | null {
  return findThreeCanvas();
}

function waitFor(ready: () => boolean, timeoutMs: number): Promise<boolean> {
  if (ready()) return Promise.resolve(true);
  if (timeoutMs <= 0) return Promise.resolve(false);
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (ready()) {
        resolve(true);
        return;
      }
      if (Date.now() - started >= timeoutMs) {
        resolve(false);
        return;
      }
      window.setTimeout(tick, 100);
    };
    window.setTimeout(tick, 100);
  });
}

/** First mount (3D chunk load, plan pane appearing) can lag the camera glide. */
function waitForPlanReady(timeoutMs = 4000): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  return waitFor(() => {
    const svg = findPlanSvg();
    if (!svg) return false;
    const rect = svg.getBoundingClientRect();
    return rect.width >= 8 && rect.height >= 8;
  }, timeoutMs);
}

function waitForThreeReady(timeoutMs = 4000): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  return waitFor(() => {
    const canvas = threeCanvas();
    return Boolean(canvas && canvas.width >= 8 && canvas.height >= 8);
  }, timeoutMs);
}

/** Rasterize the 2D plan SVG. Waits for the pane and the camera glide to land first. */
export async function capturePlanPicture(
  loadTimeoutMs = 4000,
  readyTimeoutMs = 4000,
  maxEdge = CHAT_PICTURE_MAX_EDGE,
): Promise<ViewScreenshot | null> {
  if (!(await waitForPlanReady(readyTimeoutMs))) return null;
  const svg = findPlanSvg();
  if (!svg) return null;
  const rect = svg.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return null;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  clone.setAttribute("width", String(Math.round(rect.width)));
  clone.setAttribute("height", String(Math.round(rect.height)));
  return svgToPicture(clone, { name: "Plan picture", view: "plan", label: "Plan picture" }, maxEdge, loadTimeoutMs);
}

/** Rasterize a plan SVG that carries its own pixel width and height. */
export async function svgToPicture(
  svg: SVGSVGElement,
  meta: Pick<ViewScreenshot, "name" | "view" | "label">,
  maxEdge = CHAT_PICTURE_MAX_EDGE,
  loadTimeoutMs = 4000,
): Promise<ViewScreenshot | null> {
  let url = "";
  try {
    const xml = new XMLSerializer().serializeToString(svg);
    url = URL.createObjectURL(new Blob([xml], { type: "image/svg+xml;charset=utf-8" }));
    const img = await loadImage(url, loadTimeoutMs);
    const naturalWidth = img.naturalWidth || Number(svg.getAttribute("width"));
    const naturalHeight = img.naturalHeight || Number(svg.getAttribute("height"));
    return drawToPicture(img, naturalWidth, naturalHeight, meta, maxEdge);
  } catch {
    return null;
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
}

/**
 * Grab the 3D canvas. Needs `preserveDrawingBuffer` on the scene so the
 * pixels survive until the read, even on the demand-rendered loop.
 */
export async function captureThreePicture(readyTimeoutMs = 4000): Promise<ViewScreenshot | null> {
  if (!(await waitForThreeReady(readyTimeoutMs))) return null;
  const canvas = threeCanvas();
  if (!canvas || canvas.width < 8 || canvas.height < 8) return null;
  try {
    return drawToPicture(canvas, canvas.width, canvas.height, {
      name: "3D picture",
      view: "three",
      label: "3D picture",
    });
  } catch {
    return null;
  }
}

async function captureExplorePicture(): Promise<ViewScreenshot | null> {
  const image = await captureExploreView();
  if (!image?.startsWith("data:image/")) return null;
  return {
    kind: "screenshot",
    image,
    mime: "image/jpeg",
    name: "Walkthrough picture",
    view: "explore",
    width: 1024,
    height: 1024,
    label: "Walkthrough picture",
  };
}

/** Picture of whatever view is showing; in split mode this is the plan side. */
export async function captureActivePicture(
  loadTimeoutMs = 4000,
  readyTimeoutMs = 4000,
): Promise<ViewScreenshot | null> {
  // No camera move precedes this call, so whatever is on screen is already
  // mounted: read what exists right now instead of polling for a pane that
  // will never appear (4s of dead waiting in 3D-only or build-sheet views).
  void readyTimeoutMs;
  if (typeof document !== "undefined" && document.querySelector("[data-hearth-explore]")) {
    const explore = await captureExplorePicture();
    if (explore) return explore;
  }
  if (findPlanSvg()) {
    const plan = await capturePlanPicture(loadTimeoutMs, 0);
    if (plan) return { ...plan, name: "View picture", label: "View picture" };
  }
  return captureThreePicture(0);
}
