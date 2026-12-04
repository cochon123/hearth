"use client";

import { create } from "zustand";
import type {
  HvacDuctMaterial,
  HvacDuctShape,
  HvacDuctType,
  HvacEquipmentType,
  HvacRegisterType,
} from "@/systems/hvac/elements";
import { DEFAULT_REGISTER_SIZE } from "@/systems/hvac/catalog";

export interface HvacUiState {
  equipmentType: HvacEquipmentType;
  registerType: HvacRegisterType;
  registerSizeMm: [number, number];
  ductType: HvacDuctType;
  ductShape: HvacDuctShape;
  ductMaterial: HvacDuctMaterial;
  diameterMm: number;
  sizeMm: [number, number];
  setEquipmentType: (equipmentType: HvacEquipmentType) => void;
  setRegisterType: (registerType: HvacRegisterType) => void;
  setRegisterSizeMm: (sizeMm: [number, number]) => void;
  setDuctType: (ductType: HvacDuctType) => void;
  setDuctShape: (ductShape: HvacDuctShape) => void;
  setDuctMaterial: (ductMaterial: HvacDuctMaterial) => void;
  setDiameterMm: (diameterMm: number) => void;
  setSizeMm: (sizeMm: [number, number]) => void;
}

export const useHvacUi = create<HvacUiState>((set) => ({
  equipmentType: "air-handler",
  registerType: "supply-floor",
  registerSizeMm: DEFAULT_REGISTER_SIZE["supply-floor"],
  ductType: "supply-branch",
  ductShape: "round",
  ductMaterial: "sheet-metal",
  diameterMm: 150,
  sizeMm: [300, 150],
  setEquipmentType: (equipmentType) => set({ equipmentType }),
  setRegisterType: (registerType) =>
    set({ registerType, registerSizeMm: DEFAULT_REGISTER_SIZE[registerType] }),
  setRegisterSizeMm: (registerSizeMm) => set({ registerSizeMm }),
  setDuctType: (ductType) => set({ ductType }),
  setDuctShape: (ductShape) => set({ ductShape }),
  setDuctMaterial: (ductMaterial) => set({ ductMaterial }),
  setDiameterMm: (diameterMm) => set({ diameterMm }),
  setSizeMm: (sizeMm) => set({ sizeMm }),
}));
