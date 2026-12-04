import type { IntentDefinition } from "@/systems/contract";
import { buildingFindings } from "@/core/building-checks";

export const structureIntents: IntentDefinition[] = [
  {
    id: "structure.tool.beam",
    label: "Draw beam",
    keywords: ["beam", "span", "lvl"],
    shortcut: "B",
    group: "Structure",
    run: ({ api, close }) => {
      api.setSystem("structure");
      api.setTool("beam");
      close();
    },
  },
  {
    id: "structure.tool.post",
    label: "Place post",
    keywords: ["post", "column"],
    shortcut: "P",
    group: "Structure",
    run: ({ api, close }) => {
      api.setSystem("structure");
      api.setTool("post");
      close();
    },
  },
  {
    id: "structure.autoFrame",
    label: "Frame the structure",
    keywords: ["frame", "structure", "beams", "posts", "bearing", "headers", "spans", "auto"],
    group: "Structure",
    run: ({ api, close }) => {
      api.setSystem("structure");
      api.dispatch({ type: "structure.autoFrame", payload: {} }, "Frame the structure");
      close();
    },
  },
  {
    id: "structure.issues",
    label: "Show structure issues",
    keywords: ["issues", "validation", "span", "warnings"],
    group: "Structure",
    run: ({ api, close }) => {
      api.setSystem("structure");
      const issues = buildingFindings("structure")(api.model);
      const ids = [...new Set(issues.flatMap((i) => i.elementIds))];
      if (ids.length) api.select(ids);
      api.expandIssues?.();
      close();
    },
  },
];
