import type { DesignSkill } from "./types";

/**
 * How to act while the person is walking through the house: finishes,
 * panels, and the architect's view. Operational, not a building code.
 */
export const exploreFinishesSkill: DesignSkill = {
  id: "explore-finishes",
  title: "Walkthrough, colour, and materials",
  whenToUse:
    "When the person is walking through the house, choosing a colour or material, asking for a picker, or wanting an architect's view of sizes and services.",
  summary:
    "In the walkthrough, set finishes with finishes_set, show a small colour or material panel when they ask for a picker, and use the view, x-ray, and notes to point at what you mean.",
  content: [
    "WALKTHROUGH, COLOUR, AND MATERIALS",
    "",
    "The person may be inside a lifelike view of the house. A picture of their view can arrive with their message, and it may lag a moment behind their latest step. The house snapshot's Walkthrough section says where they stand, what is at the centre of the view, and what they clicked.",
    "",
    "COLOURS AND MATERIALS",
    "- Use finishes_set. On a wall, prefer towardRoomId when you know the room. \"This wall\" means the face they clicked or are looking at. A whole room's walls use that room with surface walls.",
    "- Stay inside the material catalogue. If a choice will not suit a wet room or the outside, the checks will say so; mention that gently in plain words.",
    "- When they ask for a colour picker, show a small colour panel bound to finishes_set (color control, color \"$value\", and a tintable material such as matte paint). When they ask for materials, show a finish control whose placement matches the surface.",
    "",
    "CUSTOM PANELS",
    "- Richer requests get one custom panel with at most 6 controls.",
    "- Window width: a slider in millimetres bound to element.update, patching widthMm with \"$value\".",
    "- \"Try three kitchen layouts\": a choice whose binding asks in the chat, the prompt naming the three layouts.",
    "- Ceiling height: a slider in millimetres bound to level.update.",
    "- Time of day: a scene setting (timeOfDay), not a change to the house. Or call explore_set_scene.",
    "",
    "SHOWING WHAT YOU MEAN",
    "- explore_go_to stands in a room, at the entrance, or in front of a part you are describing. The first opening can take a few seconds.",
    "- explore_take_pictures shows a room, a part, or the outside from cameras you choose, without moving the person. Use it to check your own work from a few angles, and to show the person a place they are not standing in.",
    "- For sizes, structure, or clearances, turn on the x-ray and add a few short notes. Do not cover the view in labels.",
    "- Speak in plain words. Never read internal names aloud.",
  ].join("\n"),
};
