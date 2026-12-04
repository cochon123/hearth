import { roomNormsDigest } from "@/systems/architecture/room-norms";
import type { DesignSkill } from "./types";

/**
 * Master "did you forget anything?" pass. This is the one injected into
 * developer instructions in compact form, and the full version is one
 * house_design_guide call away.
 */
export const completenessChecklistSkill: DesignSkill = {
  id: "completeness-checklist",
  title: "Did-you-forget checklist",
  whenToUse:
    "At the end of every design pass, before the final message — especially towers and multi-level homes.",
  summary:
    "Stairs, lift, entry, bath, kitchen extract, panel, plant, laundry, storage, daylight, and a validation run — every pass ends here.",
  content: [
    "DID-YOU-FORGET CHECKLIST — run at the end of every design pass",
    "1. Stair down from every level above ground (stacked, with a door on each floor)?",
    "2. Lift shaft stacked on every floor (3 storeys: draw it; 4+: blocking if missing)?",
    "3. Second stair at the far end for tall/large floors?",
    "4. Generous exterior entry door (860–910 mm) on the ground floor?",
    "5. Every bedroom has its own door + a big low exterior window (or exterior door)?",
    "6. Every room reachable by a door path from entry/stair?",
    "7. Baths stacked over baths/kitchen; kitchen sink–hob–fridge close with a hood to outside?",
    `8. Rooms sized like real homes (98 in 100 real homes clear these): ${roomNormsDigest()}. Enough baths for the bedrooms?`,
    "9. Panel + heating plant + water heater + laundry + storage placed — not left for later? Water service and sewer connection at the street side, stacks in walls that line up on every floor?",
    "10. Living rooms/bedrooms daylit (~8% glass), baths vented?",
    "11. house_validate called; blocking findings fixed before signing off?",
    "12. New house or large redesign: had an independent review (editor_review_plan, when available) of each finished layer?",
    "If any answer is no, fix it now — do not describe it as future work.",
  ].join("\n"),
};
