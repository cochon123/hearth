import { accessibilityEntrySkill } from "./accessibility-entry";
import { exploreFinishesSkill } from "./explore-finishes";
import { completenessChecklistSkill } from "./completeness-checklist";
import { daylightVentilationSkill } from "./daylight-ventilation";
import { lifeSafetyEgressSkill } from "./life-safety-egress";
import { structureEnvelopeSkill } from "./structure-envelope";
import { verticalCirculationSkill } from "./vertical-circulation";
import { wetRoomsServicesSkill } from "./wet-rooms-services";
import type { DesignSkill } from "./types";

const DESIGN_SKILLS: readonly DesignSkill[] = [
  verticalCirculationSkill,
  lifeSafetyEgressSkill,
  completenessChecklistSkill,
  accessibilityEntrySkill,
  daylightVentilationSkill,
  wetRoomsServicesSkill,
  structureEnvelopeSkill,
  exploreFinishesSkill,
];

const byId = new Map(DESIGN_SKILLS.map((s) => [s.id, s]));

/** All skills, in prompt order (circulation and safety first). */
export function listDesignSkills(): readonly DesignSkill[] {
  return DESIGN_SKILLS;
}

export function getDesignSkill(topic: string): DesignSkill | undefined {
  const key = topic.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (byId.has(key)) return byId.get(key);
  // Loose aliases the model may guess.
  for (const skill of DESIGN_SKILLS) {
    if (skill.title.toLowerCase() === key) return skill;
  }
  if (key.includes("stair") || key.includes("lift") || key.includes("elevator") || key.includes("tower")) {
    return byId.get("vertical-circulation");
  }
  if (key.includes("egress") || key.includes("exit") || key.includes("fire") || key.includes("bedroom")) {
    return byId.get("life-safety-egress");
  }
  if (key.includes("access") || key.includes("entry") || key.includes("door") || key.includes("hall")) {
    return byId.get("accessibility-entry");
  }
  if (key.includes("daylight") || key.includes("window") || key.includes("vent") || key.includes("light")) {
    return byId.get("daylight-ventilation");
  }
  if (
    key.includes("bath") ||
    key.includes("kitchen") ||
    key.includes("plumb") ||
    key.includes("laundry") ||
    key.includes("plant") ||
    key.includes("panel")
  ) {
    return byId.get("wet-rooms-services");
  }
  if (
    key.includes("explore") ||
    key.includes("walkthrough") ||
    key.includes("x-ray") ||
    key.includes("xray") ||
    key.includes("finish") ||
    key.includes("colour") ||
    key.includes("color")
  ) {
    return byId.get("explore-finishes");
  }
  if (key.includes("struct") || key.includes("beam") || key.includes("roof") || key.includes("span") || key.includes("wall")) {
    return byId.get("structure-envelope");
  }
  if (key.includes("check") || key.includes("forget") || key.includes("complete") || key.includes("review")) {
    return byId.get("completeness-checklist");
  }
  return undefined;
}

/**
 * Compact one-paragraph-per-skill digest for developer instructions.
 * Keeps the base prompt small; full text comes via house_design_guide.
 */
export function designSkillsDigest(): string {
  return DESIGN_SKILLS.map((s) => `- ${s.title}: ${s.summary}`).join("\n");
}

/** Full catalogue text for the house_design_guide tool (no topic). */
export function designSkillsCatalog(): string {
  const lines: string[] = ["HEARTH DESIGN GUIDES — call again with one topic for the full checklist:"];
  for (const s of DESIGN_SKILLS) {
    lines.push(`- ${s.id}: ${s.title} — ${s.whenToUse}`);
  }
  return lines.join("\n");
}
