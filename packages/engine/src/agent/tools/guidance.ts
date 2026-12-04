import { z } from "zod";
import { designSkillsCatalog, getDesignSkill, listDesignSkills } from "@/agent/skills";
import type { HearthToolDef } from "./types";

/**
 * On-demand design knowledge ("skills"). The base developer instructions
 * carry only the compact digest; the model pulls full checklists here
 * when the task touches stairs, egress, daylight, services, or structure.
 */
export const guidanceTools: HearthToolDef[] = [
  {
    name: "house_design_guide",
    namespace: "house",
    title: "Design guide",
    description:
      "Read a built-in design checklist (stairs and lifts, exits, entry, daylight, baths and kitchen, structure, or the did-you-forget pass). Call with no topic to list guides, or with a topic for the full text. Call vertical-circulation before finishing any multi-level work.",
    schema: z.object({
      topic: z
        .string()
        .optional()
        .describe(
          "Guide id or keyword: vertical-circulation, life-safety-egress, completeness-checklist, accessibility-entry, daylight-ventilation, wet-rooms-services, structure-envelope.",
        ),
    }),
    mutates: false,
    run(_ctx, args) {
      const topic = typeof args.topic === "string" ? args.topic.trim() : "";
      if (!topic) {
        const ids = listDesignSkills().map((s) => s.id);
        return {
          ok: true,
          text: designSkillsCatalog(),
          data: { topics: ids },
        };
      }
      const skill = getDesignSkill(topic);
      if (!skill) {
        return {
          ok: false,
          text: `No design guide named ${topic}. ${designSkillsCatalog()}`,
        };
      }
      return {
        ok: true,
        text: skill.content,
        data: { topic: skill.id, title: skill.title },
      };
    },
    summarize: (args, result) =>
      result?.ok ? `Opened the ${typeof args.topic === "string" && args.topic ? args.topic : "design guides"}` : "Looked for a design guide",
  },
];
