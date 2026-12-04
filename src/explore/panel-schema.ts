import { z } from "zod";
import { finishesFor, isFinishMaterialId, type FinishPlacement } from "@/systems/finishes/catalog";
import { readExploreQuality, type PanelControl, type PanelValue } from "./contracts";

const PLACEMENTS = [
  "interior-wall",
  "exterior-wall",
  "floor",
  "ceiling",
  "roof",
  "frame",
  "leaf",
  "furniture",
  "countertop",
] as const satisfies readonly FinishPlacement[];

const commandTemplateSchema = z.object({
  type: z.string().min(1),
  payload: z.unknown(),
});

const bindingSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("commands"),
    commands: z.array(commandTemplateSchema).min(1),
    label: z.string().optional(),
  }),
  z.object({
    kind: z.literal("scene"),
    setting: z.enum(["timeOfDay", "exposure", "xrayOpacity", "quality"]),
  }),
  z.object({
    kind: z.literal("ask"),
    prompt: z.string(),
  }),
]);

export const controlSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string().min(1),
    type: z.literal("color"),
    label: z.string().min(1),
    value: z.string().optional(),
    swatches: z.array(z.string()).optional(),
    bind: bindingSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("finish"),
    label: z.string().min(1),
    placement: z.enum(PLACEMENTS),
    value: z.string().optional(),
    options: z.array(z.string()).optional(),
    bind: bindingSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("slider"),
    label: z.string().min(1),
    min: z.number(),
    max: z.number(),
    step: z.number().positive().optional(),
    unit: z.enum(["mm", "deg", "%", "h", "m2"]).optional(),
    value: z.number().optional(),
    bind: bindingSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("choice"),
    label: z.string().min(1),
    options: z.array(z.object({ label: z.string().min(1), value: z.string().min(1) })).min(1),
    value: z.string().optional(),
    bind: bindingSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("toggle"),
    label: z.string().min(1),
    value: z.boolean().optional(),
    bind: bindingSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("button"),
    label: z.string().min(1),
    tone: z.enum(["default", "primary"]).optional(),
    bind: bindingSchema,
  }),
  z.object({
    id: z.string().min(1),
    type: z.literal("note"),
    text: z.string().min(1),
  }),
]);

export function sceneValueError(control: PanelControl, value: PanelValue): string | null {
  if (control.type === "note" || control.bind.kind !== "scene") return null;
  const setting = control.bind.setting;
  if (setting === "quality") return readExploreQuality(value) ? null : "Choose one of the view qualities.";
  if (typeof value !== "number" || !Number.isFinite(value)) return "That view setting needs a number.";
  const percent = control.type === "slider" && control.unit === "%";
  const [min, max] = setting === "timeOfDay" ? [0, 24] : setting === "exposure" ? [-3, 3] : [0, percent ? 100 : 1];
  return value >= min && value <= max ? null : "The values on this control exceed the view setting's range.";
}

export function panelValueError(control: PanelControl, value: PanelValue): string | null {
  switch (control.type) {
    case "color":
      return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? null : "Colours are written like #87ceeb.";
    case "finish":
      return typeof value === "string" && isFinishMaterialId(value) && finishesFor(control.placement).includes(value) &&
        (!control.options || control.options.includes(value)) ? null : "Choose a material offered for this surface.";
    case "slider":
      return typeof value === "number" && Number.isFinite(value) && value >= control.min && value <= control.max ? null : "Choose a number within this slider's range.";
    case "choice":
      return typeof value === "string" && control.options.some(option => option.value === value) ? null : "Choose one of the options on this control.";
    case "toggle":
      return typeof value === "boolean" ? null : "This control needs an on or off value.";
    case "button": return typeof value === "boolean" ? null : "This control needs an on or off value.";
    case "note": return "That control cannot take a value.";
  }
}

export const panelSchema = z.object({
  id: z.string().min(1), title: z.string().min(1), anchorId: z.string().optional(),
  createdBy: z.enum(["ai", "person"]), controls: z.array(controlSchema).min(1),
}).superRefine((panel, ctx) => {
  const ids = new Set<string>();
  for (const raw of panel.controls) {
    const control = raw as PanelControl;
    if (ids.has(control.id)) ctx.addIssue({ code: "custom", message: "Duplicate control." });
    ids.add(control.id);
    if (control.type === "slider" && control.min > control.max) ctx.addIssue({ code: "custom", message: "Invalid range." });
    if (control.type === "finish" && control.options?.some(id => !isFinishMaterialId(id) || !finishesFor(control.placement).includes(id))) ctx.addIssue({ code: "custom", message: "Invalid material." });
    if (control.type === "color" && control.swatches?.some(value => panelValueError(control, value))) ctx.addIssue({ code: "custom", message: "Invalid colour." });
    if ("value" in control && control.value !== undefined) {
      const message = panelValueError(control, control.value);
      if (message) ctx.addIssue({ code: "custom", message });
    }
    const samples: PanelValue[] = control.type === "slider" ? [control.min, control.max] : control.type === "choice" ? control.options.map(option => option.value) : control.type === "note" ? [] : ["value" in control && control.value !== undefined ? control.value : control.type === "color" ? "#87ceeb" : true];
    for (const value of samples) {
      const message = sceneValueError(control, value);
      if (message) ctx.addIssue({ code: "custom", message });
    }
  }
});
