import { isRoom } from "@/core/model/guards";
import { polygonCentroid } from "@/core/geometry/polygons";
import type { IntentDefinition } from "@/systems/contract";
import { seedPlumbing } from "@/systems/plumbing/seed";
import { usePlumbingPalette } from "./palette-state";

export const plumbingIntents: IntentDefinition[] = [
  {
    id: "plumbing.bathroomGroup",
    label: "Add bathroom group here",
    keywords: ["bathroom", "group", "toilet", "shower", "lavatory"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      const selected = api.selection
        .map((id) => api.model.elements[id])
        .find((el) => el && isRoom(el) && el.levelId === api.activeLevelId);
      const room =
        selected && isRoom(selected)
          ? selected
          : Object.values(api.model.elements).find(
              (el) => isRoom(el) && el.levelId === api.activeLevelId && (el.roomType === "bathroom" || el.roomType === "powder"),
            );
      if (room && isRoom(room)) {
        const origin = polygonCentroid(room.polygon);
        api.dispatch(
          {
            type: "plumbing.addBathroomGroup",
            payload: { levelId: api.activeLevelId, origin },
          },
          "Bathroom group",
        );
        close();
        return;
      }
      usePlumbingPalette.getState().setPlaceMode("bathroom-group");
      api.setTool("fixture");
      close();
    },
  },
  {
    id: "plumbing.connectAllStacks",
    label: "Lay drains, vents and the building drain",
    keywords: ["drain", "stack", "waste", "connect", "vent", "sewer"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      api.dispatch({ type: "plumbing.connectAllToNearestStack", payload: {} }, "Connect drains");
      close();
    },
  },
  {
    id: "plumbing.supplyAll",
    label: "Run water from the main and heater to every fixture",
    keywords: ["supply", "hot", "cold", "heater", "pex", "main", "water"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      api.dispatch({ type: "plumbing.supplyAllFromHeater", payload: {} }, "Run supply");
      close();
    },
  },
  {
    id: "plumbing.placeService",
    label: "Place water service",
    keywords: ["water service", "main", "meter", "shutoff", "street"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      usePlumbingPalette.getState().setFixtureType("water-service");
      api.setTool("fixture");
      close();
    },
  },
  {
    id: "plumbing.placeSewer",
    label: "Place sewer connection",
    keywords: ["sewer", "septic", "building drain", "cleanout"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      usePlumbingPalette.getState().setFixtureType("sewer-connection");
      api.setTool("fixture");
      close();
    },
  },
  {
    id: "plumbing.placeHeater",
    label: "Place water heater",
    keywords: ["heater", "hot water", "plant", "cylinder"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      const laundry = Object.values(api.model.elements).find(
        (el) => isRoom(el) && el.levelId === api.activeLevelId && el.roomType === "laundry",
      );
      if (laundry && isRoom(laundry)) {
        const origin = polygonCentroid(laundry.polygon);
        api.dispatch(
          {
            type: "plumbing.addFixture",
            payload: {
              levelId: api.activeLevelId,
              fixtureType: "water-heater",
              position: origin,
              name: "Water heater",
            },
          },
          "Place water heater",
        );
        close();
        return;
      }
      usePlumbingPalette.getState().setFixtureType("water-heater");
      api.setTool("fixture");
      close();
    },
  },
  {
    id: "plumbing.showIssues",
    label: "Show plumbing issues",
    keywords: ["issues", "validate", "warnings", "errors"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      const ids = [...new Set(api.issues.filter((i) => i.systemId === "plumbing").flatMap((i) => i.elementIds))];
      if (ids.length) api.select(ids);
      api.expandIssues?.();
      close();
    },
  },
  {
    id: "plumbing.seedSample",
    label: "Seed sample plumbing",
    keywords: ["seed", "sample", "willow", "demo"],
    group: "Plumbing",
    run: ({ api, close }) => {
      api.setSystem("plumbing");
      api.dispatchBatch(seedPlumbing(api.model), "Seed plumbing");
      close();
    },
  },
];
