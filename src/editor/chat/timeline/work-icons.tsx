"use client";

import { createElement, type ComponentProps } from "react";
import type { LucideIcon } from "lucide-react";
import {
  AirVent,
  AppWindow,
  Armchair,
  BoxSelect,
  Camera,
  Columns3,
  DoorOpen,
  Droplets,
  Eye,
  Fan,
  Footprints,
  GitBranch,
  Home,
  House,
  Layers,
  LayoutGrid,
  Minus,
  Paintbrush,
  PenLine,
  Plug,
  Spline,
  Square,
  Thermometer,
  Waves,
  Wind,
  Zap,
} from "lucide-react";
import { toolByName } from "@/agent/tools/registry";
import type { HearthToolDef } from "@/agent/tools/types";
import { ROOM_TYPES } from "@/core/model/defaults";
import { iconForElement, ROOM_ICONS } from "@/editor/chat/mention-icons";
import { useEditorStore } from "@/editor/store";
import { DEVICE_ICONS } from "@/systems/electrical/device-icons";
import { ELECTRICAL_DEVICE_TYPES } from "@/systems/electrical/elements";
import { FURNISHING_TYPES } from "@/systems/furnishings/catalog";
import { FURNISHING_ICONS } from "@/systems/furnishings/item-icons";
import { EQUIPMENT_ICONS } from "@/systems/hvac/equipment-icons";
import { HVAC_EQUIPMENT_TYPES } from "@/systems/hvac/elements";
import { FIXTURE_TYPES } from "@/systems/plumbing/catalog";
import { FIXTURE_ICONS } from "@/systems/plumbing/fixture-icons";
import { cn } from "@/lib/cn";
import type { ToolRow } from "./types";
import { isLookTool } from "./tool-label";

const NAMESPACE_ICONS = {
  architecture: House,
  furnishings: Armchair,
  structure: Columns3,
  plumbing: Droplets,
  electrical: Zap,
  hvac: Wind,
  editor: BoxSelect,
  house: House,
  layout: Layers,
  finishes: Paintbrush,
  explore: Footprints,
} as const satisfies Record<HearthToolDef["namespace"], LucideIcon>;

function lucideForWorkTool(tool: string, args?: unknown): LucideIcon {
  const fields = argFields(args);
  const equipment = asMember(fields.equipmentType, HVAC_EQUIPMENT_TYPES);
  if (equipment) return EQUIPMENT_ICONS[equipment];
  const device = asMember(fields.deviceType, ELECTRICAL_DEVICE_TYPES);
  if (device) return DEVICE_ICONS[device];
  const fixture = asMember(fields.fixtureType, FIXTURE_TYPES);
  if (fixture) return FIXTURE_ICONS[fixture];
  const furnishing = asMember(fields.objectType, FURNISHING_TYPES);
  if (furnishing) return FURNISHING_ICONS[furnishing];
  const room = asMember(fields.roomType, ROOM_TYPES);
  if (room) return ROOM_ICONS[room];

  const name = tool.toLowerCase();
  if (/(?:capture|picture|screenshot|camera)/.test(name)) return Camera;
  if (/(?:equipment|furnace|air_handler|heat_pump|mini_split|erv|range_hood)/.test(name)) return Fan;
  if (/(?:register)/.test(name)) return AirVent;
  if (/(?:duct)/.test(name)) return Wind;
  if (/(?:thermostat)/.test(name)) return Thermometer;
  if (/(?:receptacle|outlet|device)/.test(name)) return Plug;
  if (/(?:panel)/.test(name)) return LayoutGrid;
  if (/(?:circuit)/.test(name)) return GitBranch;
  if (/(?:wire|cable)/.test(name)) return Spline;
  if (/(?:fixture)/.test(name)) return Droplets;
  if (/(?:stack|run|pipe)/.test(name)) return Waves;
  if (/(?:furnish|object|sofa|chair)/.test(name)) return Armchair;
  if (/(?:beam)/.test(name)) return Minus;
  if (/(?:post|column)/.test(name)) return Columns3;
  if (/(?:door)/.test(name)) return DoorOpen;
  if (/(?:window)/.test(name)) return AppWindow;
  if (/(?:roof)/.test(name)) return Home;
  if (/(?:wall)/.test(name)) return Square;
  if (/(?:room)/.test(name)) return House;
  if (isLookTool(tool) || /(?:list|get|validate|quantit|find|inspect|look|select|focus|highlight)/.test(name)) {
    return Eye;
  }

  const namespace = toolByName(tool)?.namespace;
  if (namespace) return NAMESPACE_ICONS[namespace];
  return PenLine;
}

export function lucideForWorkGroup(tools: readonly ToolRow[]): LucideIcon {
  const mutating = tools.filter((tool) => tool.mutates);
  const pool = mutating.length > 0 ? mutating : tools.filter((tool) => tool.look);
  const source = pool.length > 0 ? pool : tools;
  if (source.length === 0) return PenLine;
  const icons = source.map((tool) => lucideForWorkTool(tool.tool, tool.args));
  const shared = icons[0];
  if (shared && icons.every((icon) => icon === shared)) return shared;
  if (source.every((tool) => /equipment/i.test(tool.tool))) return Fan;
  const namespaces = new Set(
    source.map((tool) => toolByName(tool.tool)?.namespace).filter((ns): ns is keyof typeof NAMESPACE_ICONS => Boolean(ns)),
  );
  if (namespaces.size === 1) {
    const ns = [...namespaces][0];
    if (ns) return NAMESPACE_ICONS[ns];
  }
  return icons[0] ?? PenLine;
}

export function WorkToolGlyph({
  tool,
  className,
}: {
  tool: Pick<ToolRow, "tool" | "args" | "ids">;
  className?: string;
}) {
  const element = useEditorStore((s) => {
    const id = tool.ids[0];
    return id ? s.model.elements[id] : undefined;
  });
  const Icon = (element ? iconForElement(element) : undefined) ?? lucideForWorkTool(tool.tool, tool.args);
  return <HearthWorkIcon icon={Icon} className={className} />;
}

export function HearthWorkIcon({
  icon,
  tool,
  args,
  className,
}: {
  icon?: LucideIcon;
  tool?: string;
  args?: unknown;
  className?: string;
}) {
  const Icon = icon ?? lucideForWorkTool(tool ?? "", args);
  const props = {
    className: cn("size-4 shrink-0", className),
    strokeWidth: 1.8,
    "aria-hidden": true,
    "data-hearth-work-icon": workIconName(Icon),
  } as ComponentProps<typeof Icon>;
  return createElement(Icon, props);
}

function workIconName(icon: LucideIcon): string {
  const raw = icon.displayName ?? icon.name ?? "work";
  return raw.replace(/Icon$/u, "").replace(/\s+/gu, "-").toLowerCase();
}

function argFields(args: unknown): Record<string, unknown> {
  if (!args || typeof args !== "object") return {};
  return args as Record<string, unknown>;
}

function asMember<T extends string>(value: unknown, list: readonly T[]): T | undefined {
  return typeof value === "string" && (list as readonly string[]).includes(value) ? (value as T) : undefined;
}
