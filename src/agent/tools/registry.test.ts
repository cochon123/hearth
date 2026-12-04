import { describe, expect, it, vi } from "vitest";
// The check of a whole house reads the compiler's building through the checks package. The studio loads it a moment after its shell paints; a test that mocks a module is not given it by the setup.
import "@hearth/checks";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { forbiddenCopy } from "@/agent/tools/mutate";
import { DEFERRED_TOOLS, HEARTH_TOOLS, STUDIO_TOOL_CATALOG, resolveTool, toDynamicToolSpecs, toolByName } from "@/agent/tools/registry";
import { remoteSendHouse } from "@/delivery/send";
import { assertObjectSchemaClosed, toolJsonSchema } from "@/agent/tools/schema";
import { isRoom } from "@/core/model/guards";
import { buildSampleHouse } from "@/systems/sample";

vi.mock("@/delivery/send", () => ({
  remoteSendHouse: vi.fn(async () => ({
    platform: "freecad", filename: "house.ifc", mime: "application/x-step", body: "IFC",
    stats: { storeys: 2, walls: 10, spaces: 5 },
  })),
}));

describe("hearth tool registry", () => {
  it("exports namespaced dynamic tool specs with closed object schemas", () => {
    const specs = toDynamicToolSpecs();
    const names = specs.map((s) => s.name);
    const expected = [
      "house",
      "layout",
      "editor",
      "explore",
      "architecture",
      "furnishings",
      "structure",
      "plumbing",
      "electrical",
      "hvac",
    ];
    if (names.includes("finishes")) expected.splice(expected.indexOf("furnishings"), 0, "finishes");
    expect(names).toEqual(expected);
    const explore = specs.find((s) => s.name === "explore");
    expect(explore?.type).toBe("namespace");
    if (explore?.type === "namespace") expect(explore.description).toContain("Walkthrough");
    const finishes = specs.find((s) => s.name === "finishes");
    if (finishes?.type === "namespace") {
      expect(finishes.description.toLowerCase()).toContain("paint");
      for (const tool of finishes.tools) assertObjectSchemaClosed(tool.inputSchema);
    }
    for (const ns of specs) {
      expect(ns.type).toBe("namespace");
      if (ns.type !== "namespace") continue;
      expect(ns.tools.length).toBeGreaterThan(0);
      for (const fn of ns.tools) {
        assertObjectSchemaClosed(fn.inputSchema);
        expect(fn.name.includes("_") || fn.name.length > 0).toBe(true);
        expect(fn.name.startsWith(`${ns.name}_`)).toBe(false);
      }
    }
  });

  it("resolves prefixed and namespace+tool names", () => {
    expect(toolByName("architecture_add_room")?.title).toBe("Add room");
    expect(resolveTool("architecture", "add_room")?.name).toBe("architecture_add_room");
    expect(resolveTool("editor", "select")?.name).toBe("editor_select");
  });

  it("runs every tool against the sample house without coding vocabulary", async () => {
    const house = buildSampleHouse();
    const kitchen = Object.values(house.elements).find((el) => isRoom(el) && /kitchen/i.test(el.name ?? ""));
    expect(kitchen).toBeTruthy();
    const levelId = house.levels[0]!.id;
    const executor = new HeadlessExecutor({ model: structuredClone(house), tools: STUDIO_TOOL_CATALOG, sendOut: remoteSendHouse });

    const examples: Record<string, unknown> = {
      house_inspect: {},
      house_list_elements: { kind: "room" },
      house_get_element: { id: kitchen!.id },
      house_validate: {},
      house_quantities: {},
      house_find_room: { name: "Kitchen" },
      house_list_dressing: { roomId: kitchen!.id },
      house_change_dressing: { action: "remove", target: { roomId: kitchen!.id, all: true } },
      house_set_name: { name: "Probe house" },
      house_set_description: { description: "A test" },
      house_update_settings: { settings: { units: "metric" } },
      house_update_element: { id: kitchen!.id, patch: { name: kitchen!.name } },
      house_move_elements: { ids: [kitchen!.id], dxMm: 0, dyMm: 0 },
      house_batch: { update: [{ id: kitchen!.id, patch: { name: kitchen!.name } }] },
      house_send_out: { platform: "freecad" },
      editor_select: { ids: [kitchen!.id] },
      editor_highlight: { ids: [kitchen!.id], kind: "pulse" },
      editor_focus: { ids: [kitchen!.id] },
      editor_set_level: { levelId },
      editor_set_view: { view: "plan" },
      editor_set_see_through: { seeThrough: true },
      editor_set_system: { systemId: "architecture" },
      editor_clear_selection: {},
      editor_capture_plan: { all: true },
      editor_capture_three: { all: true, angle: "iso" },
      editor_capture_view: {},
      editor_place_three_camera: { azimuthDeg: 45, polarDeg: 60 },
      explore_open: {},
      explore_go_to: { target: { kind: "room", roomId: kitchen!.id } },
      explore_set_xray: { on: true, layers: ["dimensions"] },
      explore_annotate: { items: [{ type: "label", at: { elementId: kitchen!.id }, text: "Keep this clear" }] },
      explore_clear_annotations: {},
      explore_show_panel: {
        title: "Width",
        controls: [
          {
            id: "width",
            label: "Width",
            type: "slider",
            min: 600,
            max: 900,
            unit: "mm",
            bind: { kind: "ask", prompt: "How wide should this be?" },
          },
        ],
      },
      explore_update_panel: { id: "missing-panel", title: "Width" },
      explore_close_panel: { id: "missing-panel" },
      explore_set_scene: { timeOfDay: 15 },
      finishes_set: { hostId: kitchen!.id, surface: "walls", materialId: "paint-matte", color: "#87ceeb" },
      finishes_clear: { hostId: kitchen!.id, surface: "walls" },
      layout_resolve: { source: { kind: "level", levelId } },
      layout_place: { source: { kind: "level", levelId }, stack: { count: 1 } },
      layout_api: {},
      architecture_add_room: {
        levelId,
        name: "Probe bedroom",
        roomType: "bedroom",
        polygon: [
          { x: 20000, y: 200 },
          { x: 23000, y: 200 },
          { x: 23000, y: 3200 },
          { x: 20000, y: 3200 },
        ],
      },
      architecture_add_wall: {
        levelId,
        a: { x: 20000, y: 200 },
        b: { x: 23000, y: 200 },
        name: "Probe wall",
      },
      furnishings_add_object: {
        levelId,
        objectType: "sofa-3",
        position: { x: 24000, y: 800 },
        name: "Probe sofa",
      },
    };

    for (const tool of HEARTH_TOOLS) {
      const schema = toolJsonSchema(tool.schema);
      assertObjectSchemaClosed(schema);
      const args = examples[tool.name] ?? {};
      const result = await executor.run(tool.name, args);
      expect(result.text.length).toBeGreaterThan(0);
      expect(forbiddenCopy(result.text)).toBe(false);
      const parsed = tool.schema.safeParse(args);
      const summary = tool.summarize((parsed.success ? parsed.data : args) as never, result);
      expect(summary.length).toBeGreaterThan(0);
      expect(summary.includes("_"), `${tool.name}: ${summary}`).toBe(false);
      expect(summary.includes("{")).toBe(false);
      expect(forbiddenCopy(summary)).toBe(false);
      if (tool.mutates && examples[tool.name]) {
        expect(result.effect).toBeTruthy();
      }
    }
  }, 60_000);

  it("loads rare actions on demand and keeps everyday ones at hand", () => {
    for (const name of DEFERRED_TOOLS) expect(toolByName(name), name).toBeDefined();
    const fns = toDynamicToolSpecs().flatMap((spec) => (spec.type === "namespace" ? spec.tools : [spec]));
    expect(fns.find((fn) => fn.name.endsWith("show_panel"))?.deferLoading).toBe(true);
    expect(fns.find((fn) => fn.name === "validate")?.deferLoading).toBeUndefined();
    expect(fns.filter((fn) => !fn.deferLoading).length).toBeGreaterThan(40);
  });
});
