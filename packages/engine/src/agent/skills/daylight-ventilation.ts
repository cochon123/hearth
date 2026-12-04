import type { DesignSkill } from "./types";

/**
 * Daylight and fresh air. Rule of thumb used by plan checks worldwide:
 * window glass worth ~8%+ of floor area for living rooms/bedrooms;
 * bathrooms/kitchens always need an extract path.
 */
export const daylightVentilationSkill: DesignSkill = {
  id: "daylight-ventilation",
  title: "Daylight and fresh air",
  whenToUse:
    "When adding or moving rooms and windows, or when house_validate reports a dark room.",
  summary:
    "Living rooms and bedrooms want window glass worth ~8% of the floor; every bath and kitchen needs an extract path to outside air.",
  content: [
    "DAYLIGHT AND FRESH AIR",
    "",
    "DAYLIGHT",
    "- Living, dining, kitchen, bedrooms: total window glass ≥ 8% of floor area. A 12 m² bedroom wants ~1 m² of glass.",
    "- Put glass on exterior walls; deep rooms want windows on two sides or a wider opening.",
    "- Do not strand a habitable room windowless between other rooms — rearrange the plan first.",
    "",
    "VENTILATION",
    "- Bathroom/shower: opening window or a 15 l/s intermittent extract fan ducted to outside (not into the loft).",
    "- Kitchen: 30 l/s intermittent hood extract over the hob, ducted outside; trickle vents elsewhere for make-up air.",
    "- Laundry/drying: extract path too — moisture rots houses.",
    "- Combustion or garage air must never connect to bedroom/bathroom air paths.",
  ].join("\n"),
};
