import { compile } from "@hearth/compiler";
import { importHouse } from "@hearth/model/adapter";
import { compileHouse } from "@/editor/compile-view";
import { readVisit } from "@hearth/scene";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { HouseModel } from "@/core/model/types";
import { DEFAULT_XRAY } from "@/explore/contracts";
import { useExploreStore } from "@/explore/store";

const model: HouseModel = { schemaVersion: 1, id: "test", name: "Test", levels: [{ id: "ground", name: "Ground", order: 0, heightMm: 2700, elevationMm: 0 }], elements: {}, createdAt: "2026-01-01", updatedAt: "2026-01-01" };
function showHouse(house: HouseModel) {
  useExploreStore.setState({ shownModel: house, shownVisit: readVisit(compileHouse({ compile, importHouse }, house)!) });
}
const observed = vi.hoisted(() => ({ editorReads: 0, labels: vi.fn(), services: vi.fn(), build: vi.fn() }));
vi.mock("@/editor/store", () => ({ useEditorStore: (selector: (state: { model: HouseModel; activeLevelId: string }) => unknown) => {
  observed.editorReads++;
  return selector({ model, activeLevelId: "ground" });
} }));
vi.mock("@/editor/use-document-theme", () => ({ useDocumentTheme: () => "light" }));
vi.mock("./Geometry", () => ({ Dimensions: () => null, Structure: () => null, Highlight: () => null, Zone: () => null, FadeIn: ({ children }: { children: React.ReactNode }) => children }));
vi.mock("./Labels", () => ({ Labels: (props: unknown) => { observed.labels(props); return null; } }));
vi.mock("./SurfaceMarks", () => ({ SurfaceMarks: () => null }));
vi.mock("./Services", () => ({ Services: (props: unknown) => { observed.services(props); return null; } }));
vi.mock("./specs", async (importOriginal) => {
  const original = await importOriginal<typeof import("./specs")>();
  return { ...original, readXray: (...args: Parameters<typeof original.readXray>) => { observed.build(); return original.readXray(...args); } };
});
import { XrayLayer } from "./XrayLayer";

beforeEach(() => showHouse(model));
afterEach(() => {
  cleanup();
  useExploreStore.setState({ shownModel: null, shownVisit: null, xray: DEFAULT_XRAY, xrayLevelIds: null, annotations: [], pose: null, comparing: false, hasBefore: false });
  observed.editorReads = 0;
  vi.clearAllMocks();
});

describe("XrayLayer mounting", () => {
  it("does no model, geometry or label work when dormant", () => {
    render(<XrayLayer />);
    expect(observed.editorReads).toBe(0);
    expect(observed.build).not.toHaveBeenCalled();
    expect(observed.labels).not.toHaveBeenCalled();
    expect(observed.services).not.toHaveBeenCalled();
  });

  it("hides overlays while showing the previous house", () => {
    useExploreStore.setState({
      comparing: true,
      hasBefore: true,
      annotations: [{ id: "note", type: "label", at: { x: 1000, y: 2000, heightMm: 1600 }, text: "Keep this clear", tone: "good" }],
    });
    render(<XrayLayer />);
    expect(observed.labels).not.toHaveBeenCalled();
    expect(observed.build).not.toHaveBeenCalled();
  });

  it("draws annotations with X-ray off and never enables services for them", () => {
    useExploreStore.setState({ annotations: [{ id: "note", type: "label", at: { x: 1000, y: 2000, heightMm: 1600 }, text: "Keep this clear", tone: "good" }] });
    render(<XrayLayer />);
    expect(observed.labels).toHaveBeenCalledWith(expect.objectContaining({ items: [expect.objectContaining({ text: "Keep this clear", position: [1, 1.6, 2] })] }));
    expect(observed.build).not.toHaveBeenCalled();
    expect(observed.services).not.toHaveBeenCalled();
  });

  it("reuses model specs across opacity and layer changes", () => {
    useExploreStore.setState({ xray: { ...DEFAULT_XRAY, on: true } });
    render(<XrayLayer />);
    expect(observed.build).toHaveBeenCalledTimes(1);
    act(() => useExploreStore.getState().setLookingAt({ elementId: "wall", point: [0, 1, 2], distanceM: 2 }));
    act(() => useExploreStore.getState().setXray({ focusIds: ["wall"] }));
    act(() => useExploreStore.getState().setXray({ wallOpacity: 0.3 }));
    act(() => useExploreStore.getState().setXray({ layers: ["plumbing"] }));
    expect(observed.build).toHaveBeenCalledTimes(1);
    expect(observed.services).toHaveBeenLastCalledWith(expect.objectContaining({ levelIds: ["ground"], layers: ["plumbing"] }));
  });

  it("prepares destination overlays during the move and keeps them on arrival without waiting for the pose", () => {
    showHouse({ ...model, levels: [...model.levels, { id: "upper", name: "Upper", order: 1, heightMm: 2700, elevationMm: 2700 }] });
    useExploreStore.setState({ xray: { ...DEFAULT_XRAY, on: true } });
    useExploreStore.getState().setXrayLevels(["ground", "upper"]);
    render(<XrayLayer />);
    expect(observed.services).toHaveBeenLastCalledWith(expect.objectContaining({ levelIds: ["ground", "upper"] }));
    act(() => useExploreStore.getState().setXrayLevels(["upper"]));
    expect(useExploreStore.getState().pose).toBeNull();
    expect(observed.services).toHaveBeenLastCalledWith(expect.objectContaining({ levelIds: ["upper"] }));
    act(() => showHouse(model));
    expect(observed.services).toHaveBeenLastCalledWith(expect.objectContaining({ levelIds: [] }));
  });
});
