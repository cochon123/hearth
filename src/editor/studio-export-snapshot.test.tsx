import "@/editor/studio-ready.fixtures";
import { afterEach, expect, it, vi } from "vitest";
import { buildSampleHouse } from "@/systems/sample";
import { studioAnalysis, type DerivedAnalysis } from "@/agent/executor/studio-analysis";
import { useEditorStore } from "./store";
import { downloadDelivery } from "@/delivery/client";
import type { HearthDesktopBridge } from "@/desktop/bridge";
import { setPlatformForTest } from "@/platform";
import { createDesktopPlatform } from "@/platform/desktop";
import { prepareStudioExport, runStudioExport } from "./studio-export";

vi.mock("@/delivery/client", () => ({ downloadDelivery: vi.fn(async () => {}) }));

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setPlatformForTest(null); });

it("pairs the requested house, level and readiness even if the user switches during analysis", async () => {
  vi.stubGlobal("Worker", class {});
  let finish!: (analysis: DerivedAnalysis) => void;
  vi.spyOn(studioAnalysis, "derive").mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  const houseA = { ...buildSampleHouse(), name: "Snapshot A", id: "snapshot-export-a" };
  useEditorStore.getState().loadModel(houseA);
  // (the house the store holds: the one given, or, on the history, the shape its head derives)
  const heldA = useEditorStore.getState().model;
  const delivery = runStudioExport("svg");
  useEditorStore.getState().loadModel({ ...buildSampleHouse(), name: "House B", id: "snapshot-export-b" });
  finish({ issues: [], quantities: [] });
  await delivery;
  expect(downloadDelivery).toHaveBeenCalledWith(expect.objectContaining({ kind: "svg", model: heldA, activeLevelId: houseA.levels[0]!.id }));
});

it("passes the checked live revision to the desktop instead of rereading its library copy", async () => {
  const house = { ...buildSampleHouse(), id: "snapshot-desktop" };
  useEditorStore.getState().loadModel(house);
  // (the house the store holds: the one given, or, on the history, the shape its head derives)
  const held = useEditorStore.getState().model;
  const snapshot = await prepareStudioExport();
  const exportFile = vi.fn(async () => {});
  setPlatformForTest(createDesktopPlatform({ exportFile } as unknown as HearthDesktopBridge));
  useEditorStore.getState().loadModel({ ...buildSampleHouse(), id: "snapshot-desktop-other" });
  await runStudioExport("hearth", snapshot);
  // (a house on a history is shared with it: the history of the revision that was checked, as the fourth argument)
  expect(exportFile).toHaveBeenCalledWith(house.id, "hearth", held, expect.stringContaining('"hearth":"studio-house"'));
});
