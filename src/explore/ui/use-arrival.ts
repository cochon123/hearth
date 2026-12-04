"use client";

import { useEffect, useState } from "react";
import { LOOK } from "../render/look";

/**
 * The opening shot. When the house becomes ready the camera glides in from
 * above (about 2.5 s, `LOOK.glide.intro`); the overlay answers with a title
 * and letterbox bars that hold, then ease away while the controls fade in.
 */

export type ArrivalStage =
  /** The house is still being made ready. */
  | "waiting"
  /** Bars up, the title is showing. */
  | "title"
  /** Bars start leaving, the title fades. */
  | "leaving"
  /** The controls fade in while the bars finish leaving. */
  | "revealing"
  | "done";

/** The title holds until the camera is nearly at the door; the bars then leave as it lands. */
const LANDING_MS = 800;

/** How long each stage lasts, in ms. Reduced motion has no bars, so it is a short title and a short fade. */
export const ARRIVAL_MS = {
  full: { title: LOOK.glide.intro * 1000 - LANDING_MS, leaving: 500, revealing: 1000 },
  reduced: { title: 1100, leaving: 0, revealing: 500 },
} as const;

/** How long the bars take to ease away once they start. */
export const BARS_LEAVE_MS = ARRIVAL_MS.full.leaving + ARRIVAL_MS.full.revealing;

const ORDER = ["title", "leaving", "revealing", "done"] as const;

/** The stage after this one, skipping any that take no time. */
function nextStage(stage: "title" | "leaving" | "revealing", timeline: Record<"title" | "leaving" | "revealing", number>): ArrivalStage {
  let index = ORDER.indexOf(stage) + 1;
  while (ORDER[index] !== "done" && timeline[ORDER[index] as "leaving" | "revealing"] === 0) index += 1;
  return ORDER[index]!;
}

export function useArrival(ready: boolean, reduced: boolean): { stage: ArrivalStage; arriving: boolean; controlsVisible: boolean } {
  // Only a house that becomes ready while the overlay is open gets an arrival. Coming back to a house the camera is already standing in just shows the controls.
  const [stage, setStage] = useState<ArrivalStage>(ready ? "done" : "waiting");
  if (!ready && stage !== "waiting") setStage("waiting");
  if (ready && stage === "waiting") setStage("title");

  useEffect(() => {
    if (stage === "waiting" || stage === "done") return;
    const timeline = reduced ? ARRIVAL_MS.reduced : ARRIVAL_MS.full;
    const timer = window.setTimeout(() => setStage(nextStage(stage, timeline)), timeline[stage]);
    return () => window.clearTimeout(timer);
  }, [stage, reduced]);

  const arriving = stage === "title" || stage === "leaving" || stage === "revealing";
  return { stage, arriving, controlsVisible: stage === "revealing" || stage === "done" };
}
