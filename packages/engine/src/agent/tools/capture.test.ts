import { describe, expect, it } from "vitest";
import { HeadlessExecutor } from "@/agent/executor/headless-executor";
import { forbiddenCopy } from "@/agent/tools/mutate";
import type { ToolContext } from "./types";
import {
  captureTools,
  isViewScreenshot,
  resolvePoseTarget,
  sanitizeToolDataForModel,
  screenshotsFromResult,
  THREE_ANGLE_PRESETS,
  threeCameraPosition,
  type ViewScreenshot,
} from "./capture";
import { buildSampleHouse } from "@/systems/sample";

const shot: ViewScreenshot = {
  kind: "screenshot",
  image: `data:image/jpeg;base64,${"a".repeat(5000)}`,
  mime: "image/jpeg",
  name: "Plan picture",
  view: "plan",
  width: 800,
  height: 600,
  label: "Plan picture",
};

describe("view screenshots", () => {
  it("positions the 3D camera on a sphere around the target", () => {
    const front = threeCameraPosition([0, 0, 0], 0, 90, 10);
    expect(front[0]).toBeCloseTo(0, 8);
    expect(front[1]).toBeCloseTo(0, 8);
    expect(front[2]).toBeCloseTo(10, 8);
    const [x, y, z] = threeCameraPosition([1, 2, 3], 90, 90, 10);
    expect(x).toBeCloseTo(11, 8);
    expect(y).toBeCloseTo(2, 8);
    expect(z).toBeCloseTo(3, 8);
    const top = threeCameraPosition([0, 0, 0], 0, 0, 10);
    expect(top[0]).toBeCloseTo(0, 8);
    expect(top[1]).toBeCloseTo(10, 8);
    expect(top[2]).toBeCloseTo(0, 8);
    const iso = threeCameraPosition([0, 0, 0], 45, 60, 10);
    expect(iso[0]).toBeCloseTo(6.12, 1);
    expect(iso[1]).toBeCloseTo(5, 4);
    expect(iso[2]).toBeCloseTo(6.12, 1);
  });

  it("covers iso, front, side, and top angles", () => {
    expect(Object.keys(THREE_ANGLE_PRESETS).sort()).toEqual(["front", "iso", "side", "top"]);
    for (const preset of Object.values(THREE_ANGLE_PRESETS)) {
      expect(preset.azimuthDeg).toBeGreaterThanOrEqual(0);
      expect(preset.polarDeg).toBeGreaterThanOrEqual(0);
      expect(preset.polarDeg).toBeLessThanOrEqual(180);
    }
  });

  it("recognizes chat pictures", () => {
    expect(isViewScreenshot(shot)).toBe(true);
    expect(isViewScreenshot({ kind: "screenshot", view: "plan" })).toBe(false);
    expect(isViewScreenshot({ kind: "other", image: shot.image, view: "plan" })).toBe(false);
    expect(isViewScreenshot(null)).toBe(false);
  });

  it("collects pictures from tool results", () => {
    expect(screenshotsFromResult({ ok: true, text: "x", data: { screenshot: shot } })).toEqual([shot]);
    expect(screenshotsFromResult({ ok: true, text: "x", data: shot })).toEqual([shot]);
    expect(
      screenshotsFromResult({ ok: true, text: "x", data: { screenshots: [shot, shot] } }),
    ).toEqual([shot, shot]);
    expect(screenshotsFromResult({ ok: true, text: "x" })).toEqual([]);
    expect(screenshotsFromResult(undefined)).toEqual([]);
  });

  it("strips picture bytes before results reach the model", () => {
    const sanitized = sanitizeToolDataForModel({ screenshot: shot, note: "hi" }) as Record<string, unknown>;
    expect(JSON.stringify(sanitized).length).toBeLessThan(500);
    expect(sanitized).toMatchObject({
      note: "hi",
      screenshot: { view: "plan", label: "Plan picture", image: "[picture kept in chat]" },
    });
    expect(sanitizeToolDataForModel({ nested: { list: [shot] } })).toMatchObject({
      nested: { list: [{ image: "[picture kept in chat]" }] },
    });
    expect(sanitizeToolDataForModel({ ok: true })).toEqual({ ok: true });
  });

  it("strips pictures nested past the walk budget", () => {
    let deep: Record<string, unknown> = { screenshot: shot };
    for (let i = 0; i < 8; i += 1) deep = { layer: deep };
    const sanitized = sanitizeToolDataForModel({ deep });
    expect(JSON.stringify(sanitized).includes(shot.image)).toBe(false);
    expect(JSON.stringify(sanitized)).toContain("[picture kept in chat]");
    expect(sanitizeToolDataForModel({ deep: { layer: { value: 1 } } })).toEqual({
      deep: { layer: { value: 1 } },
    });
  });

  it("resolves the camera target to items, else a storey, else the house", () => {
    expect(resolvePoseTarget({ targetIds: ["a"], levelId: "lvl", all: true })).toEqual({ targetIds: ["a"] });
    expect(resolvePoseTarget({ levelId: "lvl" })).toEqual({ levelId: "lvl" });
    expect(resolvePoseTarget({})).toEqual({ all: true });
    expect(resolvePoseTarget({ all: false })).toEqual({});
  });

  it("switches to the framed storey before picturing it", async () => {
    const house = buildSampleHouse();
    const levelId = house.levels[0]!.id;
    const setLevels: string[] = [];
    const views: string[] = [];
    const ctx = {
      getModel: () => house,
      supportsCapture: () => true,
      setLevel: (id: string) => {
        setLevels.push(id);
      },
      setView: (view: "plan" | "three" | "split") => {
        views.push(view);
      },
      focus: () => undefined,
      placeThreeCamera: () => undefined,
      captureView: async () => shot,
    } as unknown as ToolContext;
    const def = captureTools.find((tool) => tool.name === "editor_capture_plan")!;
    const result = await def.run(ctx, { levelId });
    expect(setLevels).toEqual([levelId]);
    expect(views).toEqual(["plan"]);
    expect(result.ok).toBe(true);
    expect(screenshotsFromResult(result)).toEqual([shot]);
  });

  it("leaves the person's view alone while they look around", async () => {
    const house = buildSampleHouse();
    const moves: string[] = [];
    const ctx = {
      getModel: () => house,
      supportsCapture: () => true,
      viewHeld: () => true,
      setLevel: () => moves.push("level"),
      setView: () => moves.push("view"),
      focus: () => moves.push("focus"),
      placeThreeCamera: () => moves.push("camera"),
      captureView: async () => shot,
    } as unknown as ToolContext;
    for (const name of ["editor_capture_plan", "editor_capture_three", "editor_place_three_camera"]) {
      const def = captureTools.find((tool) => tool.name === name)!;
      const result = await def.run(ctx, name === "editor_place_three_camera" ? { azimuthDeg: 45, polarDeg: 60 } : { all: true });
      expect(result.ok).toBe(false);
      expect(def.summarize({}, result)).toBe("Left your view where it was");
    }
    expect(moves).toEqual([]);
  });

  it("runs every capture tool headless without coding vocabulary", async () => {
    const house = buildSampleHouse();
    const kitchen = Object.values(house.elements).find((el) => el.kind === "room");
    const executor = new HeadlessExecutor({ model: structuredClone(house) });
    const examples: Record<string, unknown> = {
      editor_capture_plan: { ids: kitchen ? [kitchen.id] : undefined, all: true },
      editor_capture_three: { all: true, angle: "iso" },
      editor_capture_view: {},
      editor_place_three_camera: { azimuthDeg: 45, polarDeg: 60 },
      editor_review_plan: { systemId: "architecture" },
    };
    expect(captureTools.map((tool) => tool.name).sort()).toEqual([
      "editor_capture_plan",
      "editor_capture_three",
      "editor_capture_view",
      "editor_place_three_camera",
      "editor_review_plan",
    ]);
    for (const tool of captureTools) {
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
      expect(tool.mutates).toBe(false);
    }
  });

  it("captures need the studio but placing the camera works headless", async () => {
    const house = buildSampleHouse();
    const executor = new HeadlessExecutor({ model: structuredClone(house) });
    expect((await executor.run("editor_capture_plan", { all: true })).ok).toBe(false);
    expect((await executor.run("editor_capture_view", {})).ok).toBe(false);
    const placed = await executor.run("editor_place_three_camera", { azimuthDeg: 10, polarDeg: 80 });
    expect(placed.ok).toBe(true);
    expect(placed.effect?.view).toBe("three");
  });

  it("rejects unknown storeys", async () => {
    const house = buildSampleHouse();
    const executor = new HeadlessExecutor({ model: structuredClone(house) });
    const result = await executor.run("editor_place_three_camera", {
      azimuthDeg: 10,
      polarDeg: 80,
      levelId: "missing",
    });
    expect(result.ok).toBe(false);
    expect(result.text).toContain("storey");
  });
});
