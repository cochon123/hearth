import { create } from "zustand";
import {
  defaultDiameterMm,
  defaultMaterial,
  type FixtureType,
  type PipeMaterial,
  type RunType,
} from "@/systems/plumbing/catalog";

export type PlumbingPlaceMode = "fixture" | "bathroom-group";

interface PlumbingPaletteState {
  fixtureType: FixtureType;
  runType: RunType;
  diameterMm: number;
  material: PipeMaterial;
  placeMode: PlumbingPlaceMode;
  setFixtureType: (type: FixtureType) => void;
  setRunType: (type: RunType) => void;
  setDiameterMm: (mm: number) => void;
  setMaterial: (material: PipeMaterial) => void;
  setPlaceMode: (mode: PlumbingPlaceMode) => void;
}

export const usePlumbingPalette = create<PlumbingPaletteState>((set) => ({
  fixtureType: "toilet",
  runType: "drain",
  diameterMm: defaultDiameterMm("drain"),
  material: defaultMaterial("drain"),
  placeMode: "fixture",
  setFixtureType: (fixtureType) => set({ fixtureType, placeMode: "fixture" }),
  setRunType: (runType) =>
    set({
      runType,
      diameterMm: defaultDiameterMm(runType),
      material: defaultMaterial(runType),
    }),
  setDiameterMm: (diameterMm) => set({ diameterMm }),
  setMaterial: (material) => set({ material }),
  setPlaceMode: (placeMode) => set({ placeMode }),
}));
