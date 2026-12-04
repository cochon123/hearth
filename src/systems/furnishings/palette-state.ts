import { create } from "zustand";
import { DEFAULT_FURNISHING_TYPE, type FurnishingType } from "@/systems/furnishings/catalog";

interface FurnishingsPaletteState {
  objectType: FurnishingType;
  setObjectType: (type: FurnishingType) => void;
}

export const useFurnishingsPalette = create<FurnishingsPaletteState>((set) => ({
  objectType: DEFAULT_FURNISHING_TYPE,
  setObjectType: (objectType) => set({ objectType }),
}));
