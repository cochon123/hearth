import { showPreview, showPreviewStep } from "@/editor/turn-preview.fixtures";
/* eslint-disable @typescript-eslint/no-explicit-any */
/** Real walkthrough lifecycle, with GPU rendering and geometry work stubbed at their boundaries. */
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Group, PerspectiveCamera, Scene } from "three";
import type { HouseModel } from "@/core/model/types";
import { loadLiveParts } from "./live-session";
import { useEditorStore } from "./store";
import { createEmptyHouse } from "@/core/samples/empty";
import { ScreenExecutor } from "@/agent/executor/screen-executor";

const gpu = vi.hoisted(() => ({ state: null as any, built: [] as HouseModel[], drawn: null as HouseModel | null }));
vi.mock("@react-three/fiber", async () => {
  const React = await import("react");
  return {
    Canvas: ({ children }: any) => {
      const [ready, setReady] = React.useState(false);
      React.useEffect(() => setReady(true), []);
      return ready ? children : null;
    },
    useThree: (selector: any) => selector(gpu.state),
    useFrame: () => {},
  };
});
vi.mock("@hearth/look", async (original) => ({ ...await original<any>(), pageIsDrawnBySoftware: () => true }));
vi.mock("@/explore/textures", () => ({ createMaterialLibrary: () => ({ prepare: async () => {}, retain: () => {}, dispose: () => {} }) }));
vi.mock("@/explore/ui/ExploreHud", () => ({ ExploreHud: () => null }));
vi.mock("@/explore/xray/XrayLayer", () => ({ XrayLayer: () => null }));
vi.mock("@/explore/render/InteractionPrompt", () => ({ InteractionPrompt: () => null }));
vi.mock("@/explore/render/lighting", () => ({ LiteLighting: () => null, ExploreLighting: () => null, ExploreLampPool: () => null }));
vi.mock("@/explore/render/post", () => ({ ExplorePost: () => null }));
vi.mock("@/explore/render/controls/navigation", () => ({ ExploreNavigation: class {
  pose = { levelId: null, roomId: null };
  setActive() {} enter() {} dispose() {} syncXray() {}
} }));
vi.mock("@/explore/render/scene-assembly", () => ({ SceneAssembly: class {
  group = new Group();
  textures() { return []; }
  setFurnitureVisible() {} setXray() {} tick() {} dispose() {} setHighlights() {} setHighlightsVisible() {}
} }));
vi.mock("@/explore/render/prepare", () => ({
  buildExploreHouse: async ({ model }: any) => {
    gpu.built.push(model); gpu.drawn = model;
    return { batches: [], lights: [], walk: {}, visit: { levels: [] }, bounds: { minX: 0, minY: 0, minZ: 0, maxX: 5, maxY: 5, maxZ: 5 } };
  },
  disposeBuild() {}, yieldToMain: async () => {}, boundsOf: () => ({ minX: 0, minY: 0, minZ: 0, maxX: 5, maxY: 5, maxZ: 5 }),
}));
const { ExploreView } = await import("@/explore/render/ExploreView");
beforeAll(async () => {
  await loadLiveParts();
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it("review: walkthrough capture renders the AI branch rather than the main line", async () => {
  const canvas = document.createElement("canvas");
  const noop = () => {};
  const get = () => gpu.state;
  gpu.state = { get, invalidate: noop, advance: noop, setDpr: noop, size: { width: 800, height: 600 }, frameloop: "demand",
    camera: new PerspectiveCamera(), scene: new Scene(), gl: { domElement: canvas, info: { render: {}, memory: {} }, shadowMap: {}, compileAsync: async () => {}, getPixelRatio: () => 1 } };
  gpu.built = [];
  gpu.drawn = null;
  const s = () => useEditorStore.getState();
  useEditorStore.setState({ agentTurns: {}, drawing: false, turnBranches: {}, turnLines: null, viewLine: "main" });
  s().loadModel({ ...createEmptyHouse(), id: "walk-review" });
  const levelId = s().model.levels[0]!.id;
  s().setViewMode("explore");
  const ui = render(<ExploreView />);
  await vi.waitFor(() => expect(gpu.built).toHaveLength(1), { timeout: 15_000 });
  await act(async () => {});
  act(() => {
    showPreview("walk-turn", "Add a wall", "walk-review");
    showPreviewStep("walk-turn", [{ type: "architecture.addWall", payload: { id: "ai-wall", levelId, a: { x: 0, y: 0 }, b: { x: 5000, y: 0 } } }]);
  });
  expect(s().turnBranches["walk-turn"]!.turn.branch.model.elements["ai-wall"]).toBeDefined();
  let captured: HouseModel | null = null;
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage() { captured = gpu.drawn; } } as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/jpeg;base64,AA==");
  await act(async () => {
    await new ScreenExecutor({}).run("editor_capture_view", { view: "explore" }, "walk-turn");
  });
  expect(captured).not.toBeNull();
  expect(captured!.elements["ai-wall"]).toBeDefined();
  ui.unmount();
});
