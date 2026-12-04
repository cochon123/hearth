import type { DesignSkill } from "./types";

/**
 * Wet rooms and services coordination: stacking, kitchen workflow,
 * panel/HVAC/plant space — the unglamorous rooms models skip.
 */
export const wetRoomsServicesSkill: DesignSkill = {
  id: "wet-rooms-services",
  title: "Baths, kitchen, and plant space",
  whenToUse:
    "When adding bathrooms, kitchens, laundry, or when a design has no utility space yet.",
  summary:
    "Stack wet rooms floor-over-floor on one wet wall; stacks in walls that line up on every floor; water service and sewer connection at the street side; lay plumbing with the connect and supply commands.",
  content: [
    "WET ROOMS AND SERVICES",
    "",
    "STACKING (saves pipes, leaks, money)",
    "- Stack bathrooms, powder rooms, laundry, and kitchen risers floor-over-floor on a shared wet wall or shaft.",
    "- Upper baths over lower baths/kitchens — never over a bedroom if avoidable (noise + leak risk).",
    "- Keep runs short and grouped so one or two stacks serve the whole house.",
    "",
    "KITCHEN WORKFLOW",
    "- Sink, hob, fridge within 1.2–2.7 m legs of each other; no through-traffic cutting the triangle.",
    "- 1000–1200 mm clear in front of counters; island only if 900+ mm walkways survive on all sides.",
    "- Hood over hob ducted outside; counter + bin + pantry storage near the work zone.",
    "",
    "NEVER-FORGET PLANT",
    "- Electrical panel: accessible wall, clear standing space, near the entry side of the house.",
    "- Heating/cooling plant + water heater: dedicated footprint (closet/utility/garage), with duct/pipe paths to every floor.",
    "- Water heater: never in a stair, lift, bedroom or bath; beside a floor drain, the laundry, or an outside wall for its relief valve.",
    "- Laundry: space + doors + extract; powder room near living areas on the entry floor; storage/closet on every floor.",
    "",
    "PLUMBING, IN THIS ORDER",
    "1. Fixtures against walls, facing into the room. Dishwasher right beside the kitchen sink (it drains through the sink). Washer on a wall (its standpipe is its drain).",
    "2. Water service: on an outside wall of the lowest floor, street side (meter and main shutoff). Sewer connection: just outside the wall nearest the street, lowest floor.",
    "3. Stacks: one per wet cluster, placed on the TOP floor's wet wall; it runs down to the building drain and snaps into a wall that lines up on every floor. Check where it lands downstairs — never in a living room, kitchen run, stair or outside.",
    "4. plumbing.connectAllToNearestStack: branches, vents, building drain to the sewer, all sized. Then plumbing.supplyAllFromHeater: main to heater, hot and cold to every tap, risers, sized. Both are safe to rerun after changes.",
    "5. Validate. Drains, vents and water must trace to the sewer, the roof and the street: never leave a pipe starting or ending in mid-air, and never draw a second drain to a fixture that has one.",
  ].join("\n"),
};
