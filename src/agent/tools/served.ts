import { ENGINE_TOOL_CATALOG, type ToolCatalog } from "@/agent/tools/tool-catalog";

/** Actions that need a screen are requested from a window. Known design actions run on the branch. */
export function isServedTool(tool: string, catalog: ToolCatalog = ENGINE_TOOL_CATALOG): boolean {
  const def = catalog.resolveTool(undefined, tool) ?? catalog.resolveTool(tool.split("_")[0], tool);
  return Boolean(def) && !tool.startsWith("editor_") && !tool.startsWith("explore_") && tool !== "house_send_out";
}
