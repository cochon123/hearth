import { afterEach, expect, it } from "vitest";
import { DEFAULT_XRAY, type ExplorePanel, type PanelControl } from "./contracts";
import { runPanelControl } from "./panel-actions";
import { useExploreStore } from "./store";

afterEach(() => { useExploreStore.setState({ panels: [], xray: DEFAULT_XRAY }); });
it.each([0, 1, 50, 100])("treats %s as a percentage on an opacity slider", value => {
  const control: PanelControl = { id: "opacity", type: "slider", label: "Opacity", min: 0, max: 100, unit: "%", bind: { kind: "scene", setting: "xrayOpacity" } };
  const panel: ExplorePanel = { id: "xray", title: "X-ray", createdBy: "ai", controls: [control] };
  useExploreStore.getState().upsertPanel(panel);
  expect(runPanelControl(panel, control, value).ok).toBe(true);
  expect(useExploreStore.getState().xray.wallOpacity).toBe(value / 100);
});

it("takes a saved panel's cinematic picture as beautiful, and refuses an unknown one", () => {
  const control: PanelControl = { id: "picture", type: "choice", label: "Picture", options: [{ label: "Smooth", value: "smooth" }, { label: "Cinematic", value: "cinematic" }, { label: "Ultra", value: "ultra" }], bind: { kind: "scene", setting: "quality" } };
  const panel: ExplorePanel = { id: "picture", title: "Picture", createdBy: "ai", controls: [control] };
  useExploreStore.getState().upsertPanel(panel);
  useExploreStore.getState().setQuality("smooth");
  expect(runPanelControl(panel, control, "cinematic").ok).toBe(true);
  expect(useExploreStore.getState().quality).toBe("beautiful");
  useExploreStore.getState().setQuality("smooth");
  expect(runPanelControl(panel, control, "ultra").ok).toBe(false);
  expect(useExploreStore.getState().quality).toBe("smooth");
  useExploreStore.getState().setQuality("beautiful");
});
