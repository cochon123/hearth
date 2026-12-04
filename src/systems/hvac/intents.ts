import type { IntentDefinition } from "@/systems/contract";
import { findPlantEquipment } from "@/systems/hvac/helpers";
import { seedHvac } from "@/systems/hvac/seed";
import { useHvacUi } from "./store";

export const hvacIntents: IntentDefinition[] = [
  {
    id: "hvac.load",
    label: "Run load calculation",
    keywords: ["load", "manual j", "cfm", "cooling", "heating"],
    group: "HVAC",
    run: ({ api, close }) => {
      api.setSystem("hvac");
      api.setTool("select");
      api.select([]);
      close();
    },
  },
  {
    id: "hvac.auto.registers",
    label: "Auto-place registers on this level",
    keywords: ["register", "supply", "return", "auto", "grille"],
    group: "HVAC",
    run: ({ api, close }) => {
      api.setSystem("hvac");
      api.dispatch(
        {
          type: "hvac.autoRegisters",
          payload: { levelId: api.activeLevelId },
        },
        "Auto-place registers",
      );
      close();
    },
  },
  {
    id: "hvac.auto.ducts",
    label: "Auto-route ducts",
    keywords: ["duct", "trunk", "branch", "auto", "route"],
    group: "HVAC",
    run: ({ api, close }) => {
      api.setSystem("hvac");
      const plant = findPlantEquipment(api.model, api.activeLevelId) ?? findPlantEquipment(api.model);
      if (plant) {
        api.dispatch(
          {
            type: "hvac.autoDuct",
            payload: { levelId: api.activeLevelId, equipmentId: plant.id },
          },
          "Auto-route ducts",
        );
      }
      close();
    },
  },
  {
    id: "hvac.auto.zone",
    label: "Auto-zone",
    keywords: ["zone", "thermostat", "suite"],
    group: "HVAC",
    run: ({ api, close }) => {
      api.setSystem("hvac");
      api.dispatch({ type: "hvac.autoZone", payload: {} }, "Auto-zone");
      close();
    },
  },
  {
    id: "hvac.tool.air-handler",
    label: "Place air handler",
    keywords: ["air handler", "furnace", "plant", "equipment"],
    group: "HVAC",
    run: ({ api, close }) => {
      api.setSystem("hvac");
      useHvacUi.getState().setEquipmentType("air-handler");
      api.setTool("equipment");
      close();
    },
  },
  {
    id: "hvac.issues",
    label: "Show HVAC issues",
    keywords: ["issues", "validation", "warnings"],
    group: "HVAC",
    run: ({ api, close }) => {
      api.setSystem("hvac");
      api.setTool("select");
      api.expandIssues?.();
      close();
    },
  },
  {
    id: "hvac.seed",
    label: "Seed sample HVAC",
    keywords: ["seed", "sample", "demo"],
    group: "HVAC",
    run: ({ api, close }) => {
      api.setSystem("hvac");
      api.dispatchBatch(seedHvac(api.model), "Seed HVAC");
      close();
    },
  },
];
