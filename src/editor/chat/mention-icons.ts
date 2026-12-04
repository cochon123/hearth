import type { LucideIcon } from "lucide-react";
import {
  AirVent,
  AppWindow,
  Armchair,
  Bath,
  BedDouble,
  BookOpen,
  BoxSelect,
  Car,
  Columns3,
  DoorOpen,
  Droplets,
  Fan,
  GitBranch,
  Home,
  House,
  Layers,
  LayoutGrid,
  Minus,
  Plug,
  Sofa,
  Spline,
  Square,
  Thermometer,
  UtensilsCrossed,
  WashingMachine,
  Waves,
  Wind,
} from "lucide-react";
import type { HouseElement } from "@/core/model/elements";
import { isRoom } from "@/core/model/guards";
import type { RoomType } from "@/core/model/defaults";
import { ROOM_TYPE_LABELS } from "@/core/model/defaults";
import { elementLabel } from "@/core/model/element-labels";
import { DEVICE_SPECS } from "@/systems/electrical/catalog";
import { DEVICE_ICONS } from "@/systems/electrical/device-icons";
import {
  isElectricalCircuit,
  isElectricalDevice,
  isElectricalPanel,
  isElectricalWireRun,
} from "@/systems/electrical/elements";
import { isFurnishing } from "@/systems/furnishings/elements";
import { specFor as furnishingSpec } from "@/systems/furnishings/catalog";
import { FURNISHING_ICONS } from "@/systems/furnishings/item-icons";
import { EQUIPMENT_ICONS } from "@/systems/hvac/equipment-icons";
import { isHvacDuct, isHvacEquipment, isHvacRegister, isHvacThermostat, isHvacZone } from "@/systems/hvac/elements";
import { specFor as fixtureSpec } from "@/systems/plumbing/catalog";
import { FIXTURE_ICONS } from "@/systems/plumbing/fixture-icons";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "@/systems/plumbing/elements";
import { mentionChipLabel, mentionIdPrefix, type MentionKind } from "./mention-chip";

export const ROOM_ICONS: Record<RoomType, LucideIcon> = {
  living: Sofa,
  dining: UtensilsCrossed,
  kitchen: UtensilsCrossed,
  bedroom: BedDouble,
  bathroom: Bath,
  powder: Bath,
  laundry: WashingMachine,
  study: BookOpen,
  office: BookOpen,
  hall: DoorOpen,
  stair: Layers,
  elevator: Layers,
  lobby: DoorOpen,
  garage: Car,
  pantry: UtensilsCrossed,
  closet: Home,
  other: House,
};

const PREFIX_ICONS: Record<string, LucideIcon> = {
  eldev: Plug,
  elpanel: LayoutGrid,
  elcirc: GitBranch,
  elwire: Spline,
  pfix: Droplets,
  prun: Waves,
  pstack: Waves,
  hvac_eq: Fan,
  hvac_reg: AirVent,
  hvac_duct: Wind,
  hvac_stat: Thermometer,
  hvac_zone: House,
  furn: Armchair,
  wall: Square,
  door: DoorOpen,
  win: AppWindow,
  room: House,
  roof: Home,
  beam: Minus,
  post: Columns3,
  lvl: Layers,
};

const KIND_ICONS: Record<MentionKind, LucideIcon> = {
  selection: BoxSelect,
  element: Square,
  room: House,
  level: Layers,
};

export function iconForMention(input: {
  kind: MentionKind;
  ids?: readonly string[];
  element?: HouseElement;
}): LucideIcon {
  if (input.element) {
    const fromElement = iconForElement(input.element);
    if (fromElement) return fromElement;
  }
  const prefix = mentionIdPrefix(input.ids?.[0] ?? "");
  return PREFIX_ICONS[prefix] ?? KIND_ICONS[input.kind];
}

export function labelForMention(input: {
  label: string;
  element?: HouseElement;
}): string {
  const fallback = mentionChipLabel(input.label);
  if (!input.element) return fallback;
  return objectLabel(input.element) || fallback;
}

export function iconForElement(el: HouseElement): LucideIcon | undefined {
  if (isRoom(el)) return ROOM_ICONS[el.roomType] ?? House;
  if (isElectricalDevice(el)) return DEVICE_ICONS[el.deviceType] ?? Plug;
  if (isElectricalPanel(el)) return LayoutGrid;
  if (isElectricalCircuit(el)) return GitBranch;
  if (isElectricalWireRun(el)) return Spline;
  if (isPlumbingFixture(el)) return FIXTURE_ICONS[el.fixtureType];
  if (isPlumbingRun(el) || isPlumbingStack(el)) return Waves;
  if (isHvacEquipment(el)) return EQUIPMENT_ICONS[el.equipmentType] ?? Fan;
  if (isHvacRegister(el)) return AirVent;
  if (isHvacDuct(el)) return Wind;
  if (isHvacThermostat(el)) return Thermometer;
  if (isHvacZone(el)) return House;
  if (isFurnishing(el)) return FURNISHING_ICONS[el.objectType];
  if (el.kind === "wall") return Square;
  if (el.kind === "door") return DoorOpen;
  if (el.kind === "window") return AppWindow;
  if (el.kind === "roof") return Home;
  if (el.kind === "beam") return Minus;
  if (el.kind === "post") return Columns3;
  return undefined;
}

function objectLabel(el: HouseElement): string {
  if (isElectricalDevice(el)) {
    return el.label?.trim() || el.name?.trim() || DEVICE_SPECS[el.deviceType].label;
  }
  if (isPlumbingFixture(el)) return el.name?.trim() || fixtureSpec(el.fixtureType).label;
  if (isFurnishing(el)) return el.name?.trim() || furnishingSpec(el.objectType).label;
  if (isRoom(el)) return el.name?.trim() || ROOM_TYPE_LABELS[el.roomType];
  return elementLabel(el);
}
