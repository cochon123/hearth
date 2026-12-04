"use client";

import { lazyComponent } from "@/lib/lazy-component";

/**
 * Code-split 3D entry for the centre pane. Import this instead of HouseCanvas
 * so three.js stays out of the plan-only bundle until the 3D view mounts.
 */
export const LazyHouseCanvas = lazyComponent(
  () => import("./HouseCanvas").then((m) => ({ default: m.HouseCanvas })),
  (
    <div className="absolute inset-0 flex items-center justify-center bg-background text-muted-foreground">
      <p className="text-sm tracking-[0.18em] uppercase">Building the house in three dimensions</p>
    </div>
  ),
);
