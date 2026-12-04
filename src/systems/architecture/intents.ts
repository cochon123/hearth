import type { IntentDefinition } from "@/systems/contract";

export const architectureIntents: IntentDefinition[] = [
  {
    id: "architecture.tool.wall",
    label: "Draw wall",
    keywords: ["wall", "draw", "line"],
    shortcut: "W",
    group: "Architecture",
    run: ({ api, close }) => {
      api.setSystem("architecture");
      api.setTool("wall");
      close();
    },
  },
  {
    id: "architecture.tool.room",
    label: "Draw room",
    keywords: ["room", "polygon", "area"],
    shortcut: "R",
    group: "Architecture",
    run: ({ api, close }) => {
      api.setSystem("architecture");
      api.setTool("room");
      close();
    },
  },
  {
    id: "architecture.tool.door",
    label: "Place door",
    keywords: ["door", "opening"],
    shortcut: "D",
    group: "Architecture",
    run: ({ api, close }) => {
      api.setSystem("architecture");
      api.setTool("door");
      close();
    },
  },
  {
    id: "architecture.tool.window",
    label: "Place window",
    keywords: ["window", "glazing"],
    shortcut: "N",
    group: "Architecture",
    run: ({ api, close }) => {
      api.setSystem("architecture");
      api.setTool("window");
      close();
    },
  },
  {
    id: "architecture.issues",
    label: "Show architecture issues",
    keywords: ["issues", "validation", "warnings", "errors"],
    group: "Architecture",
    run: ({ api, close }) => {
      api.setSystem("architecture");
      const ids = [...new Set(api.issues.filter((i) => i.systemId === "architecture").flatMap((i) => i.elementIds))];
      if (ids.length) api.select(ids);
      api.expandIssues?.();
      close();
    },
  },
];
