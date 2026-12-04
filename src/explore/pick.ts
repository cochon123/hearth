"use client";

import { useEditorStore } from "@/editor/store";
import type { ExploreHit } from "./contracts";
import { useExploreStore } from "./store";

/**
 * The person's one choice in the walkthrough. The card, the house selection
 * and the glow move together, so closing the card also lets go of the glow
 * and a new click never leaves an older piece lit.
 */
export function pickInWalkthrough(hit: ExploreHit | null): void {
  const explore = useExploreStore.getState();
  // The person's own colour or material panel belongs to what they clicked:
  // letting go, or clicking something else, puts it away so it can never
  // change the wrong piece. Panels from the design partner stay.
  if (!samePiece(explore.picked, hit)) {
    const stale = explore.panels.filter((panel) => panel.createdBy === "person");
    for (const panel of stale) explore.removePanel(panel.id);
  }
  explore.setPicked(hit);
  const editor = useEditorStore.getState();
  editor.select(hit ? [hit.elementId] : []);
  // Something the design partner pointed at has been seen once the person chooses for themselves.
  if (editor.agentHighlights.some((h) => h.kind === "attention")) editor.clearAgentHighlights("attention");
}

function samePiece(a: ExploreHit | null, b: ExploreHit | null): boolean {
  return a !== null && b !== null && a.elementId === b.elementId && a.surface === b.surface;
}
