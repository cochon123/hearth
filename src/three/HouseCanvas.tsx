"use client";

import { lazyComponent } from "@/lib/lazy-component";

const HouseScene = lazyComponent(
  () => import("./HouseScene").then((m) => ({ default: m.HouseScene })),
  (
    <div className="absolute inset-0 flex items-center justify-center bg-background text-muted-foreground">
      <p className="text-sm tracking-[0.18em] uppercase">Building the house in three dimensions</p>
    </div>
  ),
);

/** `active` false puts the view away: it keeps its house and draws nothing. `onDrawn` is called once, when the house has been drawn. */
export function HouseCanvas({ active = true, onDrawn }: { active?: boolean; onDrawn?: () => void }) {
  return <HouseScene active={active} onDrawn={onDrawn} />;
}
