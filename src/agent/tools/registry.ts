import { createToolCatalog, type ToolCatalog } from "@/agent/tools/tool-catalog";
import { dressingTools } from "./dressing";
import { exploreTools } from "./explore";

export { DEFERRED_TOOLS } from "@/agent/tools/tool-catalog";

/**
 * The studio's AI actions: the engine's screen-free catalogue plus the walkthrough actions, which need the studio's
 * walkthrough to run.
 *
 * The general language actions (read the whole house, ask by script, change on a private copy) are not part of the
 * first load. `ensureLanguageTools()` brings them in the first time something needs them: the host before it offers
 * them (only when `languageToolsOffered()`), or the house service when it runs one. Until then the catalogue is
 * the catalogue alone, and nothing of the language package has been downloaded.
 */
const studioTools = [...exploreTools, ...dressingTools];
let current: ToolCatalog = createToolCatalog(studioTools);
let loading: Promise<void> | null = null;
let loaded = false;

export function ensureLanguageTools(): Promise<void> {
  loading ??= import("@hearth/language").then((language) => {
    current = createToolCatalog(studioTools, language.LANGUAGE_EXTENSION);
    loaded = true;
  });
  return loading;
}

/** True once the language package has been brought in. */
export function languageToolsLoaded(): boolean {
  return loaded;
}

/** The catalogue as it stands now. Always ask this one, never keep the answer. */
export const STUDIO_TOOL_CATALOG: ToolCatalog = {
  lens: (ctx) => current.lens(ctx),
  get tools() {
    return current.tools;
  },
  toolByName: (name) => current.toolByName(name),
  resolveTool: (namespace, tool) => current.resolveTool(namespace, tool),
  isReadOnlyTool: (name) => current.isReadOnlyTool(name),
  toDynamicToolSpecs: (omit) => current.toDynamicToolSpecs(omit),
};

/** The catalogue without the language actions: what a first load carries. */
export const HEARTH_TOOLS = current.tools;
export const { toolByName, resolveTool, isReadOnlyTool, toDynamicToolSpecs } = STUDIO_TOOL_CATALOG;
export const hearthTools = () => STUDIO_TOOL_CATALOG.tools;
