"use client";

import { lazyComponent } from "@/lib/lazy-component";

/**
 * Code-split entry for the walkthrough. The renderer, its textures and
 * post-processing stay out of the plan and 3D bundles until Explore opens.
 */
export const LazyExploreView = lazyComponent(
  () => import("./render/ExploreView").then((m) => ({ default: m.ExploreView })),
  (
    <div className="absolute inset-0 flex items-center justify-center bg-background text-muted-foreground">
      <p className="text-sm tracking-[0.18em] uppercase">Opening the house</p>
    </div>
  ),
);
