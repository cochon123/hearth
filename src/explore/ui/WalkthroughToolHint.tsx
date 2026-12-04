"use client";

import { formatModelLength } from "@/core/geometry/units";
import { useEditorStore } from "@/editor/store";
import { useExploreStore } from "../store";
import { Panel } from "@/components/ui/panel";
import { tapeLengthMm } from "./walkthrough-tools";

/** One quiet line so the tools never need a tutorial. */
export function WalkthroughToolHint() {
  const tool = useExploreStore((s) => s.tool);
  const from = useExploreStore((s) => s.measureFrom);
  const hover = useExploreStore((s) => s.measureHover);
  const draft = useExploreStore((s) => s.noteDraft);
  const comparing = useExploreStore((s) => s.comparing);
  const units = useEditorStore((s) => s.model);
  const locked = useExploreStore((s) => s.pointerLocked);
  const liveMm = from && hover ? tapeLengthMm(from, hover) : 0;
  const text = comparing
    ? "Before"
    : tool === "measure"
      ? from
        ? liveMm > 20
          ? `${formatModelLength(units, liveMm)} · click to set the other end`
          : "Walk and look, then click the other end"
        : locked
          ? "Aim the circle and click to start the tape"
          : "Click the view, then aim and click to start the tape"
      : tool === "note" && !draft
        ? "Click where the note should sit"
        : null;
  if (!text) return null;
  return (
    <Panel
      as="p"
      variant="glass"
      role="status"
      className="rounded-full px-3.5 py-1.5 text-ui whitespace-nowrap motion-safe:animate-in motion-safe:fade-in-0 motion-safe:zoom-in-95 motion-safe:duration-(--duration-quick)"
    >
      {text}
    </Panel>
  );
}
