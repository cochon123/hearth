"use client";

import { createElement, lazy, Suspense, type ReactNode } from "react";
import type { Render3DContext } from "./contract";

/** Keep the system registry usable in plan view without importing 3D renderers. */
export function lazy3DRenderer(
  load: () => Promise<(ctx: Render3DContext) => ReactNode>,
): (ctx: Render3DContext) => ReactNode {
  const Renderer = lazy(async () => ({ default: await load() }));
  return function Lazy3DRender(ctx) {
    return createElement(Suspense, { fallback: null }, createElement(Renderer, ctx));
  };
}
