import type { DesignSkill } from "./types";

/**
 * Life-safety egress: entry, bedroom rescue openings, exits per floor.
 * Numbers: IRC R310 (5.7 sq ft / 0.53 m² clear, min 510×610 mm,
 * sill max 1118 mm), IRC R311 (entry door 810+ mm), IBC 1006
 * (2+ exits per storey at higher occupant loads; single exit only
 * for small low-rise cases).
 */
export const lifeSafetyEgressSkill: DesignSkill = {
  id: "life-safety-egress",
  title: "Exits and rescue openings",
  whenToUse:
    "When adding bedrooms, doors, windows, levels, or finishing any design pass — run this before calling house_validate.",
  summary:
    "One generous exterior entry; every bedroom needs its own door plus a big low exterior window (or exterior door); tall/large floors need two ways out.",
  content: [
    "LIFE SAFETY — exits and rescue openings",
    "These are blocking issues: fix them before anything cosmetic.",
    "",
    "ENTRY",
    "- One exterior door at least 860–910 mm wide on the ground floor (movers, furniture, wheelchair).",
    "- Passage doors ~2000–2100 mm tall; bedroom doors at least 760–820 mm wide.",
    "",
    "BEDROOMS (each one)",
    "- Its own door from a hall or landing — never a walk-through bedroom.",
    "- A rescue opening: exterior window with clear opening 0.53 m² (5.0 m² at grade counts as 0.47 m²), at least 510 mm wide and 610 mm tall clear, sill below 1120 mm — or an exterior door from the room.",
    "",
    "FLOORS",
    "- Every occupied room needs a door path from the entry (ground) or from the stair (upper floors).",
    "- Large or tall floors need two stairs/exits at opposite ends — never one exit serving a whole tower floor.",
    "- Keep exit paths simple: hall or landing straight to the stair, no dead-end maze.",
  ].join("\n"),
};
