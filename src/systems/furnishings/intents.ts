import { isRoom } from "@/core/model/guards";
import { polygonCentroid } from "@/core/geometry/polygons";
import type { IntentDefinition } from "@/systems/contract";
import { DEFAULT_FURNISHING_TYPE } from "@/systems/furnishings/catalog";
import { seedFurnishings } from "@/systems/furnishings/seed";
import { useFurnishingsPalette } from "./palette-state";

export const furnishingsIntents: IntentDefinition[] = [
  {
    id: "furnishings.placeSofa",
    label: "Place a sofa",
    keywords: ["sofa", "couch", "living", "furnish"],
    group: "Furnishings",
    run: ({ api, close }) => {
      api.setSystem("furnishings");
      useFurnishingsPalette.getState().setObjectType("sofa-3");
      api.setTool("furnishings.place");
      close();
    },
  },
  {
    id: "furnishings.placeBed",
    label: "Place a bed",
    keywords: ["bed", "bedroom", "sleep"],
    group: "Furnishings",
    run: ({ api, close }) => {
      api.setSystem("furnishings");
      useFurnishingsPalette.getState().setObjectType("bed-queen");
      api.setTool("furnishings.place");
      close();
    },
  },
  {
    id: "furnishings.furnishRoom",
    label: "Furnish this room",
    keywords: ["furnish", "furniture", "layout", "place"],
    group: "Furnishings",
    run: ({ api, close }) => {
      api.setSystem("furnishings");
      const selected = api.selection.map((id) => api.model.elements[id]).find((el) => el && isRoom(el));
      const room =
        selected && isRoom(selected)
          ? selected
          : Object.values(api.model.elements).find((el) => isRoom(el) && el.levelId === api.activeLevelId);
      if (!room || !isRoom(room)) {
        useFurnishingsPalette.getState().setObjectType(DEFAULT_FURNISHING_TYPE);
        api.setTool("furnishings.place");
        close();
        return;
      }
      const origin = polygonCentroid(room.polygon);
      const kits: Record<string, { type: import("@/systems/furnishings/catalog").FurnishingType; dx: number; dy: number; rot: number }[]> = {
        living: [
          { type: "sofa-3", dx: -800, dy: -1400, rot: 0 },
          { type: "armchair", dx: 900, dy: -800, rot: -90 },
          { type: "coffee-table", dx: -800, dy: -400, rot: 0 },
          { type: "rug", dx: -400, dy: -200, rot: 0 },
          { type: "tv-stand", dx: -800, dy: 1600, rot: 180 },
          { type: "television", dx: -800, dy: 1750, rot: 180 },
          { type: "floor-lamp", dx: 1400, dy: -1400, rot: 0 },
          { type: "floor-plant", dx: 1600, dy: 1400, rot: 0 },
        ],
        kitchen: [
          { type: "refrigerator", dx: -1600, dy: -1400, rot: 0 },
          { type: "range", dx: -400, dy: -1400, rot: 0 },
          { type: "kitchen-island", dx: 200, dy: 200, rot: 0 },
          { type: "dining-table-4", dx: 1200, dy: 800, rot: 0 },
        ],
        bedroom: [
          { type: "bed-queen", dx: 0, dy: -400, rot: 0 },
          { type: "nightstand", dx: -1000, dy: -900, rot: 0 },
          { type: "nightstand", dx: 1000, dy: -900, rot: 0 },
          { type: "dresser", dx: 0, dy: 1200, rot: 180 },
        ],
        study: [
          { type: "desk", dx: 0, dy: -600, rot: 0 },
          { type: "office-chair", dx: 0, dy: 0, rot: 180 },
          { type: "bookcase-tall", dx: -700, dy: -600, rot: 0 },
        ],
        office: [
          { type: "desk", dx: 0, dy: -400, rot: 0 },
          { type: "office-chair", dx: 0, dy: 200, rot: 180 },
        ],
        dining: [
          { type: "dining-table-6", dx: 0, dy: 0, rot: 0 },
          { type: "dining-chair", dx: 0, dy: -700, rot: 0 },
          { type: "dining-chair", dx: 0, dy: 700, rot: 180 },
        ],
        hall: [
          { type: "entry-console", dx: 0, dy: 0, rot: 0 },
          { type: "coat-rack", dx: 600, dy: 0, rot: 0 },
        ],
      };
      const kit = kits[room.roomType] ?? [{ type: DEFAULT_FURNISHING_TYPE, dx: 0, dy: 0, rot: 0 }];
      api.dispatchBatch(
        kit.map((item, i) => ({
          type: "furnishings.addObject" as const,
          payload: {
            levelId: room.levelId,
            objectType: item.type,
            position: { x: origin.x + item.dx, y: origin.y + item.dy },
            rotation: item.rot,
            name: i === 0 ? undefined : undefined,
          },
        })),
        "Furnish room",
      );
      close();
    },
  },
  {
    id: "furnishings.seedSample",
    label: "Furnish the sample house",
    keywords: ["seed", "sample", "willow", "furniture"],
    group: "Furnishings",
    run: ({ api, close }) => {
      api.setSystem("furnishings");
      api.dispatchBatch(seedFurnishings(api.model), "Furnish house");
      close();
    },
  },
];
