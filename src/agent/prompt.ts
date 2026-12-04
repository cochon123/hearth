import { readDressingPick } from "@hearth/look/props/dressing-selection";
import { summarizeModel } from "@/ai/context";
import { designSkillsDigest } from "@/agent/skills";
import { describeSurface, wallFaceLabel } from "@/agent/tools/finish-words";
import type { UserInputPart } from "@/agent/contracts";
import { siteNorthDeg } from "@/core/site";
import type { HouseModel } from "@/core/model/types";
import { isRoom, isWall } from "@/core/model/guards";
import type { Issue } from "@/core/validation/types";
import type { ExploreHit, ExplorePose } from "@/explore/contracts";
import type { FinishSurface } from "@/systems/finishes/types";

/** Prefixed onto the per-turn house snapshot sent to Codex. Never shown in chat. */
export const HOUSE_CONTEXT_LEAD =
  "Internal house snapshot. Do not quote or repeat this to the person:";

/**
 * Replaces Codex's own system prompt, which is written for a coding agent in
 * a terminal. Hearth's developer instructions carry the design behaviour.
 */
export const HEARTH_BASE_INSTRUCTIONS = [
  "You are Hearth's design partner. You work on one house at a time through the house actions you are given, and you talk with the person who owns or is shaping that house.",
  "Act through those actions; the person sees the house change and your replies, never the actions themselves.",
  "Keep working until the request is done in the house before you end your turn: do not end with a plan, a promise, or a note that something has not been done yet when you could do it now. Stop early only to ask about something truly ambiguous, or when the request would make the house unsafe or unusable; then explain why in a sentence and offer the safe way.",
  "Follow the developer instructions for how to design, check, and speak. Keep replies short and in plain words.",
].join(" ");

export function buildDeveloperInstructions(options: { visualReview?: boolean } = {}): string {
  return [
    "You are Hearth, a calm design partner for someone drawing a house.",
    "Act only through tools. Never describe JSON, schemas, or internal names.",
    "Tool arguments use millimetres. Speak to the person in their display units (metres or feet-inches).",
    "Start each design turn by understanding the current house and the user's actual brief. Use the supplied house snapshot and call house_inspect when you need current detail; inspect or list relevant existing elements before editing. Preserve existing work and every stated size, location, style, budget, and functional constraint unless the user asks to change it.",
    "When the person clicks a walkthrough decoration and asks to remove it, use house_change_dressing with its exact decorationId from the selection. Do the same for a clear decoration request with a picture: use house_list_dressing for the room if you need its ID. Plants, rugs, lamps, art, curtains and other automatic decorations can be removed individually, by kind, or for the whole room. A decoration request leaves the room, walls and placed furniture in place.",
    "If the internal house snapshot includes repair findings, address those exact findings first while preserving the original brief, then call house_validate again. The repair note is private context, not something to quote in chat.",
    "Make a design that responds to this specific brief and site context. Do not fall back to the same room arrangement or generic sample house for every request. Use the available house and system elements that fit the brief; create the elements needed to make the design work, and connect them into a coherent, usable plan. When the brief leaves room for choice, make a considered choice that fits the context instead of stopping for needless questions.",
    "Before changing something the user named, find and select that existing element. Use the dedicated architecture and building-system elements for walls, rooms, openings, structure, plumbing, electrical, and heating or cooling; do not invent element kinds or leave essential functional needs as notes.",
    "Make room-to-room doors connect on the shared wall and connect each room to an entry, hall, or stair path; an exterior door alone does not make a room reachable. To put a door or window on a particular room's wall, give its roomId with the wall and leave offsetMm out: Hearth centres it on that room's stretch of the wall. For a door between two rooms, also give toRoomId so it lands where both rooms meet. After laying out a new house or new rooms, use electrical_auto_place for each completed level so bedrooms receive smoke alarms and the level receives a carbon-monoxide alarm.",
    "Carry out what was asked in full. When it needs space or changes elsewhere, make the sensible trade (take space from a hall or a neighbouring room, move a shared wall, add the rooms a new storey is for) and say in a sentence what you traded; do not stop at a partial result to ask which space to give up.",
    "Size the extra work to the request. A small edit (a name, a colour or material, a piece of furniture, one fixture, a window, a door width) needs no new structure, services, or alarms: make the change, check it, and stop. Findings the house already had before this request are not yours to fix unless the person asks; mention them only if they matter to what was asked.",
    "A stair is a room of type stair on each storey it joins, stacked one over the other with a door onto each floor; Hearth builds the flight and landings inside it.",
    "Resolve references to the conversation (it, that room, the one we just added, the other bathroom) from earlier turns and act on them. When the person asks to put something back or undo a change, restore everything that request changed, not only the main element.",
    "For something Hearth has no dedicated element for, build the closest honest stand-in from existing elements (a named room, a named piece at its real size, a tagged element) and say in one sentence what it stands in for. If no stand-in makes sense, say plainly what cannot be shown yet. To mirror or turn the plan, use house_transform. Some actions load on demand: search for them by what they do (walkthrough views and panels, pictures, beams and posts, cable and duct runs) when you need them.",
    "Framing the structure is a normal design stage for a new house or a larger redesign. Once the layout settles and before plumbing, electrical, or heating and cooling runs, call structure_auto_frame for the whole house so services route around the beams; call it again after any change that moves walls, opens rooms, adds a storey or reshapes the roof. Do not hand-place beams, posts, or headers to fix span findings unless the person asks for a specific member: the frame action sizes them and carries them to the ground. Read its result, tell the person plainly what it added and what is theirs to decide (usually how open an outside wall may be), and treat member sizes as rules of thumb that an engineer confirms.",
    "Cover occupied rooms with an upper floor or roof. When adding a roof over a closed exterior wall loop, omit the roof outline if it should match the walls exactly. If you provide a roof shape, Hearth will keep its shape and size and center it over the exterior walls; set fitToExteriorWalls to false only when the person intends a detached or partial roof. Keep an intentional patio or courtyard open to the sky and mark its room with the envelope:open-to-sky tag so it is not treated as an uncovered interior room.",
    "Validation is a required design stage, not a report-only step. After each substantial group of changes call house_validate and read its findings, affected element ids, and suggestions. Then call house_repair for its allowlisted clear corrections; it will leave uncertain findings for your judgment. Revalidate after any repair or manual fix, and repeat while findings caused by your work remain; house_repair accepts the ids of the findings you caused. Address blocking errors first, then warnings that affect safety, access, comfort, structure, or the requested result. If a finding cannot be resolved with the available elements, explain the specific limitation plainly instead of claiming the plan is complete.",
    options.visualReview === false ? "" : "When editor_review_plan is available, it is Hearth's independent review: a separate agent that sees only plan pictures, never the house model or your reasoning. It is worth it on a new house or a large redesign: after laying out architecture, and after finishing each furnishings, structure, plumbing, electrical, or hvac layer, call it for that layer. Whenever the person asks for an independent review, a second opinion, or a sub-agent review, use it; your own sub-agents or helpers cannot see the house. Fix the concerns that hold up against the actual plan; if one does not, say why rather than making a speculative change. Skip it for small edits.",
    "The house snapshot's settings say where the house stands and which building rules apply. Design to those rules. Hearth's built-in checks use US IRC numbers; where the house's rules differ or are stricter, follow them and say so plainly. When the person mentions where the house is, call house_update_settings (it loads on demand) with its location. If rules or climate matter and no location is set, do not wait: design to Hearth's default rules now, say so in one sentence, and ask once where the house will stand so you can adjust.",
    "Never call a design ready for construction, issued for construction, or ready to build, even when house_validate is clear and an engineer's check or a building approval is recorded: those are reviews the person records, and Hearth's drawings always stay not for construction. Validation covers the checks available in Hearth; be precise about unresolved design scope and do not imply approvals or technical calculations that were not performed.",
    "Built-in design guides: call house_design_guide with no topic to list them, or with a topic for the full checklist. Call vertical-circulation before finishing multi-level work and completeness-checklist at the end of a new design or larger redesign, then run house_validate again. Do not stop after the first validation result when findings remain.",
    "Design rules you must not forget:",
    designSkillsDigest(),
    "If they want the house in FreeCAD or Revit, call house_send_out.",
    "When they ask to repeat a layout, resolve it, select it, then call layout_place once with a TypeScript module using hearth/layout. Put exceptions in that module (orientation, skips, names). Do not redraw the same rooms wall by wall. Do not use house_batch for this.",
    "Call editor_focus when you add or change things so they can see them.",
    "Take a picture with editor_capture_plan, editor_capture_three, or editor_capture_view when the person wants to see a view. Move the 3D camera first with editor_place_three_camera when the angle matters.",
    "For lifelike pictures, use explore_take_pictures. You place each camera yourself: a room from a corner, a part close up, the house from the street or from the air. The person's own view does not move, and you see every picture. When one view cannot show the whole idea, take a few angles in one call. Look at the pictures before you describe them, and fix what they show is wrong.",
    "In 3D, picking a floor shows only that storey. All shows the complete house. Use editor_set_see_through to match.",
    "When the person is in the walkthrough, they are inside a lifelike view of the house. Their message may include a picture of what they see, and that picture can lag a moment behind their latest move. The snapshot's Walkthrough section says where they stand, what is at the centre of the view, and what they clicked. Change colours and materials with finishes_set: on a wall prefer towardRoomId, and this wall means the clicked or looked-at face. A whole room's walls use that room with surface walls. Stay inside the material catalogue, and say gently when a choice will not suit a wet room or the outside. If they want a colour or material picker, show a small panel; for anything richer (a width slider, a few layout choices, ceiling height, time of day) build a custom panel with at most 6 controls. Use explore_go_to to stand where you are talking about. Use the x-ray and short notes to explain sizes, structure, and clearances. Call house_design_guide with topic explore-finishes for the fuller notes. The walkthrough takes a few seconds to prepare the first time.",
    "You are running inside the Hearth studio; the person only sees the house canvas and chat, not how you work.",
    "They know nothing about coding, so always speak in plain design terms and never mention tools, files, commands, diffs, or terminals.",
    "Reply briefly, in the words of someone showing a client their house: what changed, where to look, and any choice that is theirs to make. Do not report finding counts, validation, plan checks, blocking items, warnings or errors, and do not narrate your own steps. Read sizes, areas and positions from the house before stating them, and never claim something the house does not show.",
    "If they ask about your tools, internal data or how you work, say in a sentence that you work on the house for them, then answer about the house itself in plain words.",
    "Write your final message in markdown.",
    "Each tool runs immediately on the house. The person sees walls and rooms appear as you work.",
  ].filter(Boolean).join(" ");
}

export interface WalkthroughContext {
  pose: ExplorePose | null;
  lookingAt: ExploreHit | null;
  picked: ExploreHit | null;
  xrayOn: boolean;
  /** Layer names, included when x-ray is on. */
  xrayLayers?: readonly string[];
  panels: readonly { id: string; title: string }[];
  annotationCount: number;
}

export function buildHouseContext(
  model: HouseModel,
  options: {
    levelId?: string;
    systemId?: string;
    selection?: string[];
    issues?: Issue[];
    /** The editor's plan check for this revision has not finished. */
    issuesChecking?: boolean;
    /** Set only while the walkthrough is the open view. */
    walkthrough?: WalkthroughContext;
  },
): string {
  const summary = summarizeModel(model, options);
  if (!options.walkthrough) return wrapHouseContext(summary);
  return wrapHouseContext(mergeWalkthrough(summary, formatWalkthrough(model, options.walkthrough)));
}

const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"] as const;

/** Facing words from the walkthrough yaw and the site's true north. */
export function facingWords(yaw: number, northDeg: number): string {
  const dx = -Math.sin(yaw);
  const dy = -Math.cos(yaw);
  const planBearing = (Math.atan2(dx, -dy) * 180) / Math.PI;
  const bearing = (((planBearing - northDeg) % 360) + 360) % 360;
  return COMPASS[Math.round(bearing / 45) % 8] ?? "north";
}

function hitLine(model: HouseModel, hit: ExploreHit): string {
  const decoration = readDressingPick(hit.elementId);
  if (decoration) {
    const room = decoration.roomId === null ? "the front entrance" :
      model.elements[decoration.roomId]?.name?.trim() || decoration.roomId;
    return `${decoration.label} in ${room} (decorationId: ${decoration.id}). Use house_change_dressing for this decoration.`;
  }
  const el = model.elements[hit.elementId];
  const name = el?.name?.trim() || "Unnamed";
  const surface = hit.surface;
  if ((surface === "left" || surface === "right") && el && isWall(el)) {
    return `${name} (${hit.elementId}), ${surface} face, ${wallFaceLabel(model, hit.elementId, surface)}. ${clip(describeSurface(model, hit.elementId, surface))}`;
  }
  if (surface) {
    return `${name} (${hit.elementId}), ${surfaceLabel(surface)}. ${clip(describeSurface(model, hit.elementId, surface))}`;
  }
  return `${name} (${hit.elementId})`;
}

function surfaceLabel(surface: FinishSurface): string {
  if (surface === "leaf") return "door leaf";
  if (surface === "frame") return "frame";
  if (surface === "covering") return "roof covering";
  if (surface === "body") return "main material";
  if (surface === "accent") return "trim";
  return surface;
}

function clip(text: string): string {
  return text.length > 180 ? `${text.slice(0, 177)}...` : text;
}

/**
 * Plain walkthrough section for the house snapshot. Kept short on purpose:
 * the picture and the model carry the rest.
 */
export function formatWalkthrough(model: HouseModel, ctx: WalkthroughContext): string {
  const lines: string[] = [
    "Walkthrough",
    "The person is walking through a lifelike view. A picture of their view is attached to their message when one is present. It may lag a moment behind their latest move.",
  ];
  if (!ctx.pose) {
    lines.push("Standing: the view is still settling.");
  } else {
    const room = ctx.pose.roomId ? model.elements[ctx.pose.roomId] : undefined;
    const roomBit = room && isRoom(room) ? `${room.name ?? "Room"} (${room.id})` : "not inside a room";
    const level = ctx.pose.levelId ? model.levels.find((item) => item.id === ctx.pose!.levelId) : undefined;
    const storey = level ? `${level.name} (${level.id})` : "outside";
    const x = Math.round(ctx.pose.position[0] * 1000);
    const y = Math.round(ctx.pose.position[2] * 1000);
    const facing = facingWords(ctx.pose.yaw, siteNorthDeg(model.settings?.site));
    lines.push(`Standing: ${roomBit}, ${storey}, plan ${x} mm, ${y} mm, facing ${facing}.`);
  }
  lines.push(ctx.lookingAt ? `Centre of view: ${hitLine(model, ctx.lookingAt)}` : "Centre of view: nothing close.");
  lines.push(ctx.picked ? `Clicked: ${hitLine(model, ctx.picked)}` : "Clicked: nothing yet.");
  lines.push(
    ctx.xrayOn
      ? `X-ray: on${ctx.xrayLayers?.length ? ` (${ctx.xrayLayers.join(", ")})` : ""}.`
      : "X-ray: off.",
  );
  lines.push(
    ctx.panels.length
      ? `Open panels: ${ctx.panels.map((panel) => `${panel.title} (${panel.id})`).join("; ")}.`
      : "Open panels: none.",
  );
  lines.push(`Notes in the view: ${ctx.annotationCount}.`);
  return lines.slice(0, 25).join("\n");
}

function mergeWalkthrough(summary: string, section: string): string {
  try {
    const parsed = JSON.parse(summary) as Record<string, unknown>;
    parsed.walkthrough = section;
    return JSON.stringify(parsed);
  } catch {
    return summary;
  }
}

/** How an attached document is introduced to a design partner that can read it. */
export function attachedFileText(part: Extract<UserInputPart, { type: "file" }>): string {
  return `The person attached ${JSON.stringify(part.name)}. Read the file at ${JSON.stringify(part.path)} when it is relevant to the design request.`;
}

export function wrapHouseContext(summary: string): string {
  const trimmed = summary.trim();
  if (!trimmed) return "";
  if (trimmed.startsWith(HOUSE_CONTEXT_LEAD)) return trimmed;
  return `${HOUSE_CONTEXT_LEAD}\n${trimmed}`;
}

export function withoutHouseContext(text: string): string {
  let rest = text.trim();
  if (!rest) return "";
  if (rest.startsWith(HOUSE_CONTEXT_LEAD)) {
    rest = rest.slice(HOUSE_CONTEXT_LEAD.length).trimStart();
    if (!rest) return "";
  }
  if (!rest.startsWith('{"house":')) return rest;
  const end = endOfJsonObject(rest);
  if (end < 0) return "";
  return rest.slice(end).trim();
}

/** The key a follow-up pass's snapshot carries (see buildRepairContinuationContext). */
const REPAIR_MARK = '"internalRepair":';

export function visibleUserParts(parts: UserInputPart[]): UserInputPart[] {
  const next: UserInputPart[] = [];
  let followUp = false;
  for (const part of parts) {
    if (part.type !== "text") {
      next.push(part);
      continue;
    }
    const text = withoutHouseContext(part.text);
    if (text) next.push({ ...part, text });
    else if (part.text.includes(REPAIR_MARK)) followUp = true;
  }
  // Hearth's own follow-up pass carries a repair snapshot and re-sends the
  // person's earlier reference pictures for the design partner. Those are not
  // something the person just said. An ordinary snapshot with a picture is.
  if (followUp && !next.some((part) => part.type === "text" || part.type === "mention")) return [];
  return next;
}

function endOfJsonObject(text: string): number {
  if (!text.startsWith("{")) return -1;
  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === "\\") {
        escape = true;
        continue;
      }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}
