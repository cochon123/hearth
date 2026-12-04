"use client";

import { cn } from "@/lib/cn";
import { useEditorStore } from "@/editor/store";
import { useExploreStore } from "../store";
import { describeDaylight } from "./format";
import { BARS_LEAVE_MS, type ArrivalStage } from "./use-arrival";

/** Thin enough to stay a frame, tall enough to feel like a film. */
const BAR_HEIGHT = "clamp(2.25rem, 8.5vh, 5.5rem)";
const BAR_EASE = "cubic-bezier(0.65, 0, 0.35, 1)";
const SHADOW = "[text-shadow:0_1px_2px_rgb(0_0_0/0.35),0_6px_40px_rgb(0_0_0/0.5)]";

/**
 * The opening shot: letterbox bars, the house's name and one quiet line, laid
 * over the camera's approach. The bars ease away with `stage`; with reduced
 * motion there are no bars and the title simply fades.
 */
export function ArrivalTitle({ stage, reduced }: { stage: ArrivalStage; reduced: boolean }) {
  const name = useEditorStore((s) => s.model.name);
  const hours = useExploreStore((s) => s.timeOfDay);
  const away = stage !== "title";
  const bar = (edge: "top" | "bottom") => (
    <div
      className={cn("absolute inset-x-0 bg-black", edge === "top" ? "top-0 origin-top" : "bottom-0 origin-bottom")}
      style={{
        height: BAR_HEIGHT,
        transform: away ? "scaleY(0)" : "scaleY(1)",
        transition: `transform ${BARS_LEAVE_MS}ms ${BAR_EASE}`,
      }}
    />
  );

  return (
    <div aria-hidden="true" data-hearth-explore-arrival data-stage={stage} className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      {reduced ? null : (
        <>
          {bar("top")}
          {bar("bottom")}
        </>
      )}
      <div
        className={cn(
          "absolute inset-0 flex flex-col items-center justify-center px-8 text-center text-white",
          away ? "animate-out fade-out-0 fill-mode-forwards duration-700" : "animate-in fade-in-0 fill-mode-backwards delay-300 duration-1000",
        )}
      >
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(62%_46%_at_50%_50%,rgb(0_0_0/0.42),transparent_74%)]" />
        <h2
          className={cn(
            "relative max-w-[min(92%,52rem)] text-balance text-[clamp(2.25rem,5.4vw,4.75rem)] leading-[1.05] font-extralight tracking-[-0.01em]",
            SHADOW,
            !away && "motion-safe:animate-in motion-safe:slide-in-from-bottom-3 motion-safe:blur-in-4 motion-safe:fill-mode-backwards motion-safe:delay-300 motion-safe:duration-1000 motion-safe:ease-out",
          )}
        >
          {name || "Your house"}
        </h2>
        <span aria-hidden className="relative mt-5 mb-4 h-px w-10 bg-white/60" />
        <p className={cn("relative text-[12px] font-normal tracking-[0.34em] text-white/90 uppercase", SHADOW)}>{describeDaylight(hours)}</p>
      </div>
    </div>
  );
}
