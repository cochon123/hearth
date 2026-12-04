import { describe, expect, it } from "vitest";
import {
  designSkillsCatalog,
  designSkillsDigest,
  getDesignSkill,
  listDesignSkills,
} from "@/agent/skills";
import { buildDeveloperInstructions } from "@/agent/prompt";
import { toolByName } from "@/agent/tools/registry";
import { forbiddenCopy } from "@/agent/tools/mutate";

describe("design skills", () => {
  it("publishes one skill per forgotten basics area", () => {
    const ids = listDesignSkills().map((s) => s.id);
    expect(ids).toEqual([
      "vertical-circulation",
      "life-safety-egress",
      "completeness-checklist",
      "accessibility-entry",
      "daylight-ventilation",
      "wet-rooms-services",
      "structure-envelope",
      "explore-finishes",
    ]);
  });

  it("resolves topics and model-guessed aliases", () => {
    expect(getDesignSkill("vertical-circulation")?.id).toBe("vertical-circulation");
    expect(getDesignSkill("elevator")?.id).toBe("vertical-circulation");
    expect(getDesignSkill("stairs")?.id).toBe("vertical-circulation");
    expect(getDesignSkill("tower")?.id).toBe("vertical-circulation");
    expect(getDesignSkill("egress")?.id).toBe("life-safety-egress");
    expect(getDesignSkill("daylight")?.id).toBe("daylight-ventilation");
    expect(getDesignSkill("kitchen")?.id).toBe("wet-rooms-services");
    expect(getDesignSkill("structure")?.id).toBe("structure-envelope");
    expect(getDesignSkill("did-you-forget")?.id).toBe("completeness-checklist");
    expect(getDesignSkill("walkthrough")?.id).toBe("explore-finishes");
    expect(getDesignSkill("colour")?.id).toBe("explore-finishes");
    expect(getDesignSkill("nonsense-topic-xyz")).toBeUndefined();
  });

  it("keeps skill copy free of coding vocabulary", () => {
    for (const skill of listDesignSkills()) {
      expect(skill.content.length).toBeGreaterThan(200);
      expect(forbiddenCopy(skill.content), skill.id).toBe(false);
    }
    expect(forbiddenCopy(designSkillsCatalog())).toBe(false);
  });

  it("injects the digest into developer instructions", () => {
    const instructions = buildDeveloperInstructions();
    expect(instructions).toContain("house_design_guide");
    expect(instructions).toContain("vertical-circulation");
    for (const skill of listDesignSkills()) {
      expect(instructions).toContain(skill.summary);
    }
  });

  it("exposes house_design_guide in the tool registry", () => {
    const tool = toolByName("house_design_guide");
    expect(tool?.namespace).toBe("house");
    expect(tool?.mutates).toBe(false);
    const catalog = tool?.run({} as never, {});
    expect((catalog as { ok: boolean }).ok).toBe(true);
    const full = tool?.run({} as never, { topic: "vertical-circulation" });
    expect((full as { ok: boolean }).ok).toBe(true);
    expect((full as { text: string }).text).toContain("LIFTS");
    const missing = tool?.run({} as never, { topic: "nope" });
    expect((missing as { ok: boolean }).ok).toBe(false);
  });

  it("mentions stairs and lifts in the digest the model always sees", () => {
    expect(designSkillsDigest()).toContain("lift");
    expect(designSkillsDigest()).toContain("stair");
  });
});
