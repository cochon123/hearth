import type { DesignSkill } from "./types";

/**
 * Accessibility and everyday movement. Numbers: ADA/FHA (32 in / 815 mm
 * min clear door width, 36 in / 915 mm halls and routes), step-free entry,
 * turning space 1500 mm.
 */
export const accessibilityEntrySkill: DesignSkill = {
  id: "accessibility-entry",
  title: "Step-free entry and easy movement",
  whenToUse:
    "When placing the entry, halls, doors, bathrooms, or kitchens — and for any home meant to work for all ages.",
  summary:
    "Step-free entry, 860+ mm entry door, 810+ mm interior passage doors, 915+ mm halls, and room to turn in bath and kitchen.",
  content: [
    "ACCESSIBILITY — entry and everyday movement",
    "",
    "- Step-free entry: no step up/down at one entrance; landing ~1500×1500 mm clear of the door swing, weather-covered.",
    "- Doors: entry 860–915 mm, passage 810+ mm clear (a 34 in slab hung normally gives ~32 in clear). Lever handles.",
    "- Halls: 915 mm min clear; 1200 mm where a door opens at a right angle (wheelchair turn).",
    "- Turning: 1500 mm circle in the bathroom and kitchen; avoid pocketing the only bath behind a narrow door swing — swing doors out of small baths.",
    "- Stairs: handrails both sides, closed risers, slip-resistant nosings with visual contrast, good light top and bottom.",
    "- Think suitcase, stroller, wheelchair on every route: entry → hall → bedroom → bath → kitchen with no pinch under 810 mm.",
  ].join("\n"),
};
