import type { DesignSkill } from "./types";

/**
 * Vertical circulation: stairs + lifts. The most common thing the model
 * forgets on multi-storey work (including towers).
 *
 * Numbers: IRC R311.7 (riser max 196 mm, going min 254 mm, stair min
 * 914 mm wide, headroom min 2032 mm, landing every 3658 mm of rise),
 * IBC 1009.2.1 (lift as accessible means of egress at 4+ storeys
 * above/below exit discharge), IBC Ch.30 (hoistway rules).
 */
export const verticalCirculationSkill: DesignSkill = {
  id: "vertical-circulation",
  title: "Stairs and lifts",
  whenToUse:
    "Any house with 2+ levels, when adding a level, or when the person mentions stairs, lift, elevator, tower, or flats.",
  summary:
    "Every level above ground needs a stacked stair down; 3 storeys wants a lift shaft, 4+ storeys needs one; stairs need a door on each floor they serve.",
  content: [
    "VERTICAL CIRCULATION — stairs and lifts",
    "Call house_validate after placing circulation; fix blocking findings first.",
    "",
    "STAIRS (every 2+ level house)",
    "- One stair room per level, stacked vertically (same plan footprint, overlapping).",
    "- Each stair room needs a door onto its own floor.",
    "- Fit: risers max 190 mm, goings min 250 mm, plus 900 mm of clear floor at the foot and past the top. The stair is built inside its room, so size the room for flight and landings:",
    "  - straight: for a 2700 mm climb about 5.4 m long × 1.0 m+ wide (1.7 m+ wide leaves a walkway beside the flight). Lower door near one end, upper door near the other.",
    "  - turning back on itself (U): at least 1.6 m wide and ~3.2–4 m long; it starts and arrives at the same end, so both floors' doors go at that end.",
    "- Comfort targets (IRC R311.7): stair at least 910 mm wide, headroom 2030 mm, landing top and bottom at least as deep as the stair is wide, handrail 860–965 mm high.",
    "- Never draw a level with rooms but no stair down — nobody can get up there.",
    "",
    "LIFTS (3+ storeys, always for towers)",
    "- 3 storeys: draw a stacked lift shaft (room type elevator, ~1600×1800 mm car + shaft) even if the person did not ask — accessibility and resale need it.",
    "- 4+ storeys above/below the exit level: a lift is required as an accessible way out (IBC 1009.2.1). Treat a 4+ storey house without one as blocking.",
    "- Stack the shaft exactly like stairs: same footprint every level, door/lobby onto each floor.",
    "- Tall towers (7+ storeys): plan a second stair at the far end of the plan so no flat is far from an exit.",
    "",
    "HOW TO DRAW IT HERE",
    "- Stair: architecture.addRoom with roomType stair, stacked polygon per level, plus architecture.addDoor from each floor.",
    "- Lift: architecture.addRoom with roomType elevator per level (same footprint), plus a lobby/hall door onto each floor.",
  ].join("\n"),
};
