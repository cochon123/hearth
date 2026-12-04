import { beforeEach, describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { createEmptyHouse } from "@/core/samples/empty";
import { isRoom } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import { DEFAULT_XRAY } from "@/explore/contracts";
import { useExploreStore } from "@/explore/store";
import { buildSampleHouse } from "@/systems/sample";
import { STUDIO_TOOL_CATALOG, toDynamicToolSpecs, toolByName } from "./registry";
import { assertObjectSchemaClosed, toolJsonSchema } from "@/agent/tools/schema";
import type { ToolContext } from "@/agent/tools/types";

function studio(model: HouseModel, view: { mode: string }): ToolContext {
  return {
    getModel: () => model,
    supportsCapture: () => true,
    setView: (mode) => {
      view.mode = mode;
    },
    activeLevelId: () => model.levels[0]?.id ?? "",
    activeSystemId: () => "architecture",
    selection: () => [],
    apply: () => ({ addedIds: [], changedIds: [], removedIds: [] }),
    validate: () => [],
    quantities: () => [],
    select: () => undefined,
    highlight: () => undefined,
    focus: () => undefined,
    setLevel: () => undefined,
    setSystem: () => undefined,
    setShowAllLevels: () => undefined,
    captureView: async () => null,
    placeThreeCamera: () => undefined,
    units: () => "metric",
  } as ToolContext;
}

async function run(name: string, args: unknown, ctx: ToolContext) {
  const tool = toolByName(name);
  expect(tool, name).toBeTruthy();
  const parsed = tool!.schema.safeParse(args);
  expect(parsed.success, name).toBe(true);
  return tool!.run(ctx, parsed.success ? parsed.data : args);
}

describe("explore tools", () => {
  beforeEach(() => {
    useExploreStore.setState({
      status: "idle",
      xray: { ...DEFAULT_XRAY, on: false },
      annotations: [],
      panels: [],
      navRequest: null,
      pose: null,
      lookingAt: null,
      picked: null,
    });
  });

  it("rejects mismatched panel values without changing the panel", async () => {
    const model = buildSampleHouse(), ctx = studio(model, { mode: "explore" });
    const shown = await run("explore_show_panel", { id: "colour", title: "Colour", controls: [{ id: "c", type: "color", label: "Colour", value: "#87ceeb", bind: { kind: "ask", prompt: "Use $value" } }] }, ctx);
    expect(shown.ok).toBe(true);
    const before = useExploreStore.getState().panels;
    const updated = await run("explore_update_panel", { id: "colour", values: [{ id: "c", value: 42 }] }, ctx);
    expect(updated.ok).toBe(false);
    expect(useExploreStore.getState().panels).toBe(before);
  });

  it("checks every offered slider endpoint and rejects incompatible scene controls", async () => {
    const model = buildSampleHouse(), ctx = studio(model, { mode: "explore" });
    const window = Object.values(model.elements).find(el => el.kind === "window")!;
    const badRange = await run("explore_show_panel", { title: "Width", controls: [{ id: "width", type: "slider", label: "Width", min: -20, max: 1400, value: 900, bind: { kind: "commands", commands: [{ type: "elements.batch", payload: { update: [{ id: window.id, patch: { widthMm: "$value" } }] } }] } }] }, ctx);
    expect(badRange.ok).toBe(false);
    const badScene = await run("explore_show_panel", { title: "Time", controls: [{ id: "c", type: "color", label: "Colour", bind: { kind: "scene", setting: "timeOfDay" } }] }, ctx);
    expect(badScene.ok).toBe(false);
  });

  it("lists closed schemas under the explore namespace and leaves the house alone", () => {
    const specs = toDynamicToolSpecs();
    const explore = specs.find((spec) => spec.name === "explore");
    expect(explore?.type).toBe("namespace");
    if (explore?.type !== "namespace") return;
    expect(explore.tools.map((tool) => tool.name).sort()).toEqual([
      "annotate",
      "clear_annotations",
      "close_panel",
      "go_to",
      "open",
      "set_scene",
      "set_xray",
      "show_panel",
      "take_pictures",
      "update_panel",
    ]);
    for (const tool of explore.tools) assertObjectSchemaClosed(tool.inputSchema);
    for (const tool of ["explore_open", "explore_go_to", "explore_set_xray", "explore_show_panel"]) {
      const def = toolByName(tool);
      expect(def?.namespace).toBe("explore");
      expect(def?.mutates).toBe(false);
      assertObjectSchemaClosed(toolJsonSchema(def!.schema));
    }
  });

  it("moves the view, the x-ray and the notes", async () => {
    const house = buildSampleHouse();
    const kitchen = Object.values(house.elements).find((el) => isRoom(el) && /kitchen/i.test(el.name ?? ""));
    expect(kitchen).toBeTruthy();
    const view = { mode: "plan" };
    const ctx = studio(house, view);

    const opened = await run("explore_open", {}, ctx);
    expect(opened.ok).toBe(true);
    expect(opened.text).toContain("few seconds");
    expect(view.mode).toBe("explore");

    const gone = await run("explore_go_to", { target: { kind: "room", roomId: kitchen!.id } }, ctx);
    expect(gone.ok).toBe(true);
    expect(gone.text).toContain(kitchen!.name);
    expect(useExploreStore.getState().navRequest?.target).toEqual({ kind: "room", roomId: kitchen!.id });

    const missing = await run("explore_go_to", { target: { kind: "room", roomId: "no-such-room" } }, ctx);
    expect(missing.ok).toBe(false);
    expect(missing.text).toContain("room");

    const xray = await run("explore_set_xray", { on: true, layers: ["dimensions", "structure"], wallOpacity: 0.2 }, ctx);
    expect(xray.ok).toBe(true);
    expect(useExploreStore.getState().xray.on).toBe(true);
    expect(useExploreStore.getState().xray.layers).toEqual(["dimensions", "structure"]);

    const noted = await run(
      "explore_annotate",
      { items: [{ type: "label", at: { elementId: kitchen!.id }, text: "Keep this clear" }] },
      ctx,
    );
    expect(noted.ok).toBe(true);
    expect(useExploreStore.getState().annotations).toHaveLength(1);
    expect(useExploreStore.getState().annotations[0]?.id).toBeTruthy();

    await run("explore_clear_annotations", {}, ctx);
    expect(useExploreStore.getState().annotations).toEqual([]);

    // A label names a place; a whole explanation stays in the reply instead of running across a ceiling.
    const label = (text: string) => toolByName("explore_annotate")!.schema.safeParse({ items: [{ type: "label", at: { elementId: kitchen!.id }, text }] }).success;
    expect(label("Keep 1000 mm clear")).toBe(true);
    expect(label("The landing and flights visibly overlap. The stair rooms align in plan, but this cannot be fixed here.")).toBe(false);

    await run("explore_set_scene", { timeOfDay: 7 }, ctx);
    expect(useExploreStore.getState().timeOfDay).toBe(7);
    useExploreStore.getState().setTimeOfDay(15.5);
    // An older conversation's cinematic picture is the beautiful one; only the two are offered.
    useExploreStore.getState().setQuality("smooth");
    await run("explore_set_scene", { quality: "cinematic" }, ctx);
    expect(useExploreStore.getState().quality).toBe("beautiful");
    expect(toolJsonSchema(toolByName("explore_set_scene")!.schema)).toMatchObject({ properties: { quality: { enum: ["smooth", "beautiful"] } } });
    expect(toolByName("explore_set_scene")!.schema.safeParse({ quality: "ultra" }).success).toBe(false);
  });

  it("refuses unknown, destructive and failing panels, and accepts a sound one", async () => {
    const house = buildSampleHouse();
    const windowEl = Object.values(house.elements).find((el) => el.kind === "window");
    expect(windowEl).toBeTruthy();
    const ctx = studio(house, { mode: "plan" });
    const width = {
      id: "width",
      type: "slider" as const,
      label: "Width",
      min: 600,
      max: 1400,
      value: 900,
      unit: "mm" as const,
      bind: {
        kind: "commands" as const,
        commands: [{ type: "element.update", payload: { id: windowEl!.id, patch: { widthMm: "$value" } } }],
      },
    };

    const kitchen = Object.values(house.elements).find((el) => isRoom(el) && /kitchen/i.test(el.name ?? ""));
    expect(kitchen).toBeTruthy();
    const painted = await run(
      "explore_show_panel",
      {
        title: "Kitchen walls",
        controls: [
          {
            id: "colour",
            type: "color",
            label: "Colour",
            value: "#87ceeb",
            bind: {
              kind: "commands",
              commands: [
                {
                  type: "finishes.set",
                  payload: { hostId: kitchen!.id, surface: "walls", materialId: "paint-matte", color: "$value" },
                },
              ],
            },
          },
        ],
      },
      ctx,
    );
    expect(painted.ok, painted.text).toBe(true);

    const good = await run("explore_show_panel", { title: "Window width", anchorId: windowEl!.id, controls: [width] }, ctx);
    expect(good.ok).toBe(true);
    const panelId = (good.data as { panelId: string }).panelId;
    expect(panelId).toBeTruthy();
    expect(useExploreStore.getState().panels[0]?.createdBy).toBe("ai");

    const unknown = await run(
      "explore_show_panel",
      {
        title: "Nope",
        controls: [{ id: "go", type: "button", label: "Go", bind: { kind: "commands", commands: [{ type: "not.a.real.action", payload: {} }] } }],
      },
      ctx,
    );
    expect(unknown.ok).toBe(false);
    expect(unknown.text).toContain("not available");

    const destructive = await run(
      "explore_show_panel",
      {
        title: "Remove",
        controls: [
          {
            id: "gone",
            type: "button",
            label: "Remove",
            bind: { kind: "commands", commands: [{ type: "element.remove", payload: { id: windowEl!.id } }] },
          },
        ],
      },
      ctx,
    );
    expect(destructive.ok).toBe(false);
    expect(destructive.text).toContain("cannot sit on a panel");

    const batch = await run(
      "explore_show_panel",
      {
        title: "Batch",
        controls: [
          {
            id: "gone",
            type: "button",
            label: "Remove",
            bind: { kind: "commands", commands: [{ type: "elements.batch", payload: { remove: [windowEl!.id] } }] },
          },
        ],
      },
      ctx,
    );
    expect(batch.ok).toBe(false);
    expect(batch.text).toContain("cannot sit on a panel");

    const dry = await run(
      "explore_show_panel",
      {
        title: "Too small",
        controls: [{ ...width, id: "bad", value: undefined, min: -20, max: -1 }],
      },
      ctx,
    );
    expect(dry.ok).toBe(false);
    expect(dry.text.length).toBeGreaterThan(8);

    const empty = createEmptyHouse();
    const thrown = await run(
      "explore_show_panel",
      {
        title: "Roof",
        controls: [
          {
            id: "roof",
            type: "button",
            label: "Add a roof",
            bind: {
              kind: "commands",
              commands: [{ type: "architecture.addRoof", payload: { levelId: empty.levels[0]!.id } }],
            },
          },
        ],
      },
      studio(empty, { mode: "plan" }),
    );
    expect(thrown.ok).toBe(false);
    expect(thrown.text.toLowerCase()).toContain("roof");

    const carpet = await run(
      "explore_show_panel",
      {
        title: "Roof finish",
        controls: [
          {
            id: "mat",
            type: "finish",
            label: "Material",
            placement: "roof",
            options: ["carpet"],
            bind: { kind: "ask", prompt: "Which roof?" },
          },
        ],
      },
      ctx,
    );
    expect(carpet.ok).toBe(false);
    expect(carpet.text).toContain("Wool carpet");

    const ask = await run(
      "explore_show_panel",
      {
        title: "Ask",
        controls: [{ id: "q", type: "button", label: "Ask", bind: { kind: "ask", prompt: "   " } }],
      },
      ctx,
    );
    expect(ask.ok).toBe(false);
    expect(ask.text).toContain("empty");

    const updated = await run("explore_update_panel", { id: panelId, title: "A wider window" }, ctx);
    expect(updated.ok).toBe(true);
    expect(useExploreStore.getState().panels.find((panel) => panel.id === panelId)?.title).toBe("A wider window");

    const closed = await run("explore_close_panel", { id: panelId }, ctx);
    expect(closed.ok).toBe(true);
    expect(useExploreStore.getState().panels.some((panel) => panel.id === panelId)).toBe(false);
  });

  it("stays quiet outside the studio", async () => {
    const house = buildSampleHouse();
    const executor = new HeadlessExecutor({ model: structuredClone(house), tools: STUDIO_TOOL_CATALOG });
    const kitchen = Object.values(house.elements).find((el) => isRoom(el));
    const result = await executor.run("explore_go_to", { target: { kind: "room", roomId: kitchen!.id } });
    expect(result).toMatchObject({ ok: false, text: "The walkthrough is only available in the studio." });
    expect(executor.view).toBe("plan");
    expect(useExploreStore.getState().navRequest).toBeNull();
    const xray = await executor.run("explore_set_xray", { on: true });
    expect(xray.ok).toBe(false);
    expect(useExploreStore.getState().xray.on).toBe(false);
  });
});

describe("walkthrough pictures", () => {
  const picture = (n: number) => `data:image/jpeg;base64,${String(n).repeat(40)}`;

  beforeEach(() => {
    useExploreStore.setState({ photographer: null, outOfSight: false, status: "idle" });
  });

  it("frames each picture without moving the person, and shows them to the AI too", async () => {
    const model = buildSampleHouse();
    const view = { mode: "plan" };
    const kitchen = Object.values(model.elements).find((el) => isRoom(el) && el.name === "Kitchen")!;
    const seen: unknown[] = [];
    useExploreStore.setState({
      photographer: async (shots) => {
        seen.push(...shots);
        return shots.map((_, index) => index === 2 ? { ok: false as const, reason: "The walkthrough closed." } : { ok: true as const, image: picture(index), width: 900, height: 600, roomId: null, levelId: null });
      },
    });
    const result = await run("explore_take_pictures", {
      shots: [
        { of: "room", roomId: kitchen.id, angleDeg: 90 },
        { of: "outside", lens: "wide", caption: "Street side" },
        { of: "overview" },
      ],
    }, studio(model, view));
    expect(result.ok).toBe(true);
    expect(view.mode).toBe("plan");
    expect(seen).toEqual([
      { subject: { kind: "room", roomId: kitchen.id, angleDeg: 90 } },
      { subject: { kind: "outside" }, lens: "wide" },
      { subject: { kind: "overview" } },
    ]);
    const shots = (result.data as { screenshots: { name: string; image: string; seenByAgent?: boolean; view: string }[] }).screenshots;
    expect(shots.map((shot) => shot.name)).toEqual(["Kitchen", "Street side"]);
    expect(shots.every((shot) => shot.seenByAgent && shot.view === "explore")).toBe(true);
    expect(result.text).toContain("1. Kitchen; 2. Street side");
    expect(result.text).toContain("From above: The walkthrough closed.");
  });

  it("prepares the walkthrough out of sight when the person has not opened it", async () => {
    const model = buildSampleHouse();
    const pending = run("explore_take_pictures", { shots: [{ of: "overview" }] }, studio(model, { mode: "plan" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(useExploreStore.getState().outOfSight).toBe(true);
    useExploreStore.setState({ photographer: async () => [{ ok: true, image: picture(7), width: 900, height: 600, roomId: null, levelId: null }] });
    const result = await pending;
    expect(result.ok).toBe(true);
  });

  it("refuses subjects that are not in the house before taking anything", async () => {
    const model = buildSampleHouse();
    let called = false;
    useExploreStore.setState({ photographer: async () => { called = true; return []; } });
    const ctx = studio(model, { mode: "explore" });
    expect((await run("explore_take_pictures", { shots: [{ of: "room", roomId: "nowhere" }] }, ctx)).ok).toBe(false);
    expect((await run("explore_take_pictures", { shots: [{ of: "point", at: { x: 1000, y: 1000 } }] }, ctx)).text).toContain("lookAt");
    expect(called).toBe(false);
  });
});
