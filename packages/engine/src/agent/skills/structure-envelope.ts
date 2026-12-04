import type { DesignSkill } from "./types";

/**
 * Structure and envelope basics the model can respect at concept stage:
 * what carries what, how far things span, and letting Hearth frame the house.
 * Numbers mirror the rules the structure checks use.
 */
export const structureEnvelopeSkill: DesignSkill = {
  id: "structure-envelope",
  title: "Structure and envelope",
  whenToUse:
    "When drawing walls, opening up rooms, choosing roof shape, or when house_validate reports structure findings (spans, beams, headers, posts, bracing, roof support).",
  summary:
    "Structure is not optional: run the frame action once the layout settles and after any change that moves walls or opens rooms; floors span 4.5 m, flat roofs 4.8 m, pitched roofs 9 m; keep 25% of each outside wall solid.",
  content: [
    "STRUCTURE AND ENVELOPE (concept stage)",
    "",
    "- FRAME IT: call structure_auto_frame (no level for the whole house) once the layout settles, and again after anything that moves walls, opens rooms or adds a storey. It marks the walls that must carry the floor or roof, sizes headers, puts beams and posts where a span is too long and carries every load down to the ground. Running it twice changes nothing. Read its result: it tells you what it added and what is left for you to decide.",
    "- WHAT CARRIES WHAT: every outside wall under a floor or roof, and every wall directly under a bearing wall or post above, carries load. Interior walls become bearing when they are needed to keep a floor or roof span legal. Foundations are derived from the bearing walls and posts on the lowest floor; you do not draw them.",
    "- LOAD PATH: every bearing wall or post above the ground floor lands on a bearing wall, beam or post below, all the way down. Line upper walls up over lower ones; avoid open ground floors under closed bedrooms unless a beam is framed for it.",
    "- SPANS: floor joists reach about 4.5 m between supports; ceiling joists and flat or shed roofs about 4.8 m; pitched (gable or hip) roofs are trusses good to about 9 m. Beyond that the frame action adds a bearing wall or a beam with posts. A wide open-plan ground floor under bedrooms will get a beam across it: place rooms so posts do not fall in doorways or on stairs.",
    "- BEAMS AND POSTS: beams bear on a bearing wall or post at each end and reach up to 8 m in steel, 6 m in laminated timber, 3.6 m in plain timber; a deeper beam carries more, so long spans mean a deep beam. Posts stand the full storey height, get wider under more floors, and need support directly below on every floor.",
    "- OPENINGS: any opening wider than 1.2 m in a bearing wall needs a header specified on the opening itself (material, depth, bearing at each side). Tags and plan-view beams do not count. The frame action sizes them; keep the head low enough that the header still fits under the top of the wall.",
    "- STAIRWELLS: the cut edge of a stairwell longer than 4.5 m needs a wall or beam under it; keep stairwells compact.",
    "- BRACING: wind and quakes push the house sideways, so each outside wall line of 2.4 m or more needs at least 25% of its length solid (no door or window), and lines of 3.6 m or more need a solid stretch of 0.9 m within 1.5 m of each end. This is a design choice Hearth cannot make for you: narrow or drop openings, or leave solid corners.",
    "- ENVELOPE: exterior walls form a closed loop per floor; omitting a roof outline makes Hearth trace that loop and add eaves; a supplied roof shape is centered over the loop without changing its shape or size; preserve a separate position only for an intentional detached or partial roof; gable/hip/shed with pitch ≥ 15° sheds water, flat needs falls + drains. A roof edge more than 1.2 m past its walls needs a wall, beam or posts under it.",
    "- STOREY HEIGHTS: 2600 mm+ floor-to-floor target so finished ceilings land near 2400 mm after buildup; below 2300 mm is not a home.",
    "- HONESTY: member sizes are concept-stage rules of thumb. Say that an engineer confirms the sizes and the ground before anything is built.",
  ].join("\n"),
};
