import type { DynamicToolSpec, HearthToolDef, ToolContext } from "./types";
import { captureTools } from "./capture";
import { editorTools } from "./editor";
import { guidanceTools } from "./guidance";
import { houseTools } from "./house";
import { layoutTools } from "./layout";
import { toolsFromCatalog } from "./catalog-tools";
import { assertObjectSchemaClosed, specNameInNamespace, toolJsonSchema } from "./schema";

const NAMESPACE_DESCRIPTIONS: Record<HearthToolDef["namespace"], string> = {
  house: "Read and write the house document: inspect, list, validate, levels, generic edits, and send the house to FreeCAD or Revit.",
  layout: "Resolve a typical layout and place it onto storeys with a TypeScript module that imports hearth/layout.",
  editor: "Canvas and camera: select, highlight, focus, switch level or view. Does not change the house.",
  explore:
    "Walkthrough: move the person's viewpoint, x-ray for architects, notes in the view, and small control panels. Nothing here changes the house.",
  architecture: "Walls, doors, windows, rooms, and roof.",
  finishes:
    "Surface finishes: paint colours, tiles, floors, cladding, roofing, frames and fabrics. Each wall face, floor, ceiling and piece can have its own.",
  furnishings: "Sofas, beds, tables, cabinets, and everyday pieces.",
  structure: "Beams, posts, and load-bearing walls.",
  plumbing: "Fixtures, pipe runs, stacks, and wet rooms.",
  electrical: "Panel, circuits, devices, and cable.",
  hvac: "Equipment, ducts, registers, and zones.",
};

/**
 * Rarely needed actions load on demand through the model's tool search
 * instead of riding along with every request. Their names and namespaces stay
 * visible, so the model can still find them when the person asks.
 */
export const DEFERRED_TOOLS: ReadonlySet<string> = new Set([
  "explore_open",
  "explore_go_to",
  "explore_set_scene",
  "explore_set_xray",
  "explore_annotate",
  "explore_clear_annotations",
  "explore_take_pictures",
  "explore_show_panel",
  "explore_update_panel",
  "explore_close_panel",
  "editor_capture_plan",
  "editor_capture_three",
  "editor_capture_view",
  "editor_place_three_camera",
  "editor_set_view",
  "editor_set_see_through",
  "editor_set_system",
  "editor_set_level",
  "editor_highlight",
  "editor_clear_selection",
  "structure_add_beam",
  "structure_add_post",
  "structure_set_load_bearing",
  "electrical_add_wire_run",
  "finishes_copy",
  "finishes_clear",
  "hvac_add_duct",
  "hvac_auto_size_duct",
  "plumbing_add_run",
  "plumbing_resize_stack",
  "plumbing_connect_stacks_to_sewer",
  "plumbing_straighten_run",
  "plumbing_reverse_run",
  "electrical_seed",
  "hvac_seed",
  "house_send_out",
  "house_update_settings",
  "house_set_description",
]);

function dedupe(tools: HearthToolDef[]): HearthToolDef[] {
  const seen = new Set<string>();
  const out: HearthToolDef[] = [];
  for (const tool of tools) {
    if (seen.has(tool.name)) continue;
    seen.add(tool.name);
    out.push(tool);
  }
  return out;
}

/**
 * More that can sit beside the catalogue: extra actions, and a way to change what every action sees. The catalogue
 * itself does not know what they are for.
 */
export interface ToolCatalogExtension {
  tools: readonly HearthToolDef[];
  /**
   * Called with the context of every action before it runs. May return another context, for example one that reads
   * and writes a private copy of the house while one is open.
   */
  lens?(ctx: ToolContext): ToolContext;
}

export interface ToolCatalog {
  /** The context an action should run with. The same one when nothing is open. */
  lens(ctx: ToolContext): ToolContext;
  tools: HearthToolDef[];
  toolByName(name: string): HearthToolDef | undefined;
  resolveTool(namespace: string | null | undefined, tool: string): HearthToolDef | undefined;
  /**
   * True when the named tool never changes the house. The cross-house
   * fail-closed guard must only block mutating tools: reads run against
   * whatever house is open so one house switch cannot fail a whole turn.
   */
  isReadOnlyTool(name: string): boolean;
  toDynamicToolSpecs(omit?: readonly string[]): DynamicToolSpec[];
}

/**
 * The AI's actions. Everything here works without a screen; the studio adds
 * the actions that need one (the walkthrough) through `screenTools`, which
 * keep their place in the list after the picture actions.
 */
export function createToolCatalog(screenTools: readonly HearthToolDef[] = [], extension?: ToolCatalogExtension): ToolCatalog {
  const tools = dedupe([
    ...houseTools,
    ...guidanceTools,
    ...layoutTools,
    ...editorTools,
    ...captureTools,
    ...screenTools,
    ...toolsFromCatalog(),
    ...(extension?.tools ?? []),
  ]);
  const byName = new Map(tools.map((t) => [t.name, t]));
  const toolByName = (name: string) => byName.get(name);
  return {
    lens: (ctx) => extension?.lens?.(ctx) ?? ctx,
    tools,
    toolByName,
    resolveTool: (namespace, tool) => toolByName(tool) ?? (namespace ? toolByName(`${namespace}_${tool}`) : undefined),
    isReadOnlyTool: (name) => toolByName(name)?.mutates === false,
    toDynamicToolSpecs: (omit = []) => toDynamicToolSpecs(tools, omit),
  };
}

/** The screen-free catalogue: what a headless run of the engine offers. */
export const ENGINE_TOOL_CATALOG: ToolCatalog = createToolCatalog();

function toDynamicToolSpecs(tools: readonly HearthToolDef[], omit: readonly string[]): DynamicToolSpec[] {
  const groups = new Map<HearthToolDef["namespace"], HearthToolDef[]>();
  for (const tool of tools) {
    if (omit.includes(tool.name)) continue;
    const list = groups.get(tool.namespace) ?? [];
    list.push(tool);
    groups.set(tool.namespace, list);
  }
  const order: HearthToolDef["namespace"][] = [
    "house",
    "layout",
    "editor",
    "explore",
    "architecture",
    "finishes",
    "furnishings",
    "structure",
    "plumbing",
    "electrical",
    "hvac",
  ];
  return order
    .filter((ns) => groups.has(ns))
    .map((ns) => {
      const tools = groups.get(ns)!;
      return {
        type: "namespace" as const,
        name: ns,
        description: NAMESPACE_DESCRIPTIONS[ns],
        tools: tools.map((tool) => {
          const inputSchema = toolJsonSchema(tool.schema);
          assertObjectSchemaClosed(inputSchema);
          return {
            type: "function" as const,
            name: specNameInNamespace(tool.name, ns),
            description: tool.description,
            inputSchema,
            ...(DEFERRED_TOOLS.has(tool.name) ? { deferLoading: true } : {}),
          };
        }),
      };
    });
}
