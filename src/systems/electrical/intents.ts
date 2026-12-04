import type { IntentDefinition } from "@/systems/contract";
import { isElectricalPanel } from "@/systems/electrical/elements";
import { seedElectrical } from "@/systems/electrical/seed";
import { setElectricalDeviceType } from "./ui-state";

export const electricalIntents: IntentDefinition[] = [
  {
    id: "electrical.autoPlace",
    label: "Auto-place receptacles and lighting on this level",
    keywords: ["receptacle", "outlet", "lighting", "nec", "auto"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      api.dispatch(
        { type: "electrical.autoPlace", payload: { levelId: api.activeLevelId } },
        "Auto-place devices",
      );
      close();
    },
  },
  {
    id: "electrical.autoCircuit",
    label: "Auto-circuit from panel",
    keywords: ["circuit", "breaker", "panel", "auto"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      const panel =
        api.selection.map((id) => api.model.elements[id]).find((el) => el && isElectricalPanel(el)) ??
        Object.values(api.model.elements).find(isElectricalPanel);
      if (panel && isElectricalPanel(panel)) {
        api.dispatch({ type: "electrical.autoCircuit", payload: { panelId: panel.id } }, "Auto-circuit");
        api.select([panel.id]);
      }
      close();
    },
  },
  {
    id: "electrical.autoWire",
    label: "Auto-wire all circuits",
    keywords: ["wire", "cable", "home run", "auto"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      const panel = Object.values(api.model.elements).find(isElectricalPanel);
      api.dispatch({ type: "electrical.autoWireAll", payload: { panelId: panel?.id } }, "Auto-wire");
      close();
    },
  },
  {
    id: "electrical.tool.panel",
    label: "Place panel",
    keywords: ["panel", "switchboard", "load centre", "200a"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      api.setTool("electrical.panel");
      close();
    },
  },
  {
    id: "electrical.issues",
    label: "Show electrical issues",
    keywords: ["issues", "validation", "nec", "gfci", "smoke"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      const issues = api.issues.filter((i) => i.systemId === "electrical");
      const first = issues[0];
      if (first?.levelId) api.setLevel(first.levelId);
      api.select(issues.flatMap((i) => i.elementIds).filter(Boolean).slice(0, 24));
      api.expandIssues?.();
      close();
    },
  },
  {
    id: "electrical.panelSchedule",
    label: "Open panel schedule",
    keywords: ["schedule", "breaker", "panel", "load"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      const panel =
        Object.values(api.model.elements).find(
          (el) => isElectricalPanel(el) && el.levelId === api.activeLevelId,
        ) ?? Object.values(api.model.elements).find(isElectricalPanel);
      if (panel) {
        api.select([panel.id]);
        if (panel.levelId) api.setLevel(panel.levelId);
      } else {
        api.setTool("electrical.panel");
      }
      close();
    },
  },
  {
    id: "electrical.seed",
    label: "Seed sample electrical",
    keywords: ["seed", "sample", "auto", "demo"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      api.dispatchBatch(seedElectrical(api.model), "Seed electrical");
      const panel = Object.values(api.model.elements).find(isElectricalPanel);
      if (panel) api.select([panel.id]);
      close();
    },
  },
  {
    id: "electrical.tool.device",
    label: "Place electrical device",
    keywords: ["outlet", "receptacle", "switch", "light"],
    group: "Electrical",
    run: ({ api, close }) => {
      api.setSystem("electrical");
      setElectricalDeviceType("receptacle");
      api.setTool("electrical.device");
      close();
    },
  },
];
