import { z } from "zod";
import { summarizeModel } from "@/ai/context";
import { formatArea, formatLength } from "@/core/geometry/units";
import { isRoom } from "@/core/model/guards";
import { roomAreaMm2 } from "@/core/model/queries";
import { isIssueBlocking } from "@/core/validation";
import {
  BUILDING_CODES,
  CLIMATE_PRESETS,
  DISPLAY_UNITS,
  houseUnits,
  settingsForLocation,
  type HouseSettings,
} from "@/core/model/settings";
import { createId } from "@/core/ids";
import { EnvelopeSchema, SiteSchema } from "@/core/model/schema";
import { describeSendStats, sendPlatformLabel, sendToolSummary, toSendOutPayload } from "@/core/bim/presentation";
import type { HearthToolDef } from "./types";
import { asCommand, issuesPayload, issuesResultText, runMutating } from "./mutate";
import { plainName } from "./step-names";
import { repairHouse } from "./repair";
import { transformHouseCommands } from "@/core/commands/transform-house";

/** A new location fills in what it implies; explicit values still win. */
function withLocationDefaults(patch: HouseSettings): HouseSettings {
  if (!patch.location) return patch;
  const implied = settingsForLocation(patch.location);
  const explicit = Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
  return { ...implied, ...explicit, location: implied.location };
}

export const houseTools: HearthToolDef[] = [
  {
    name: "house_inspect",
    namespace: "house",
    title: "Inspect house",
    description:
      "Return a fresh summary of storeys, every room, walls and openings on one storey, selection, and grouped findings. The turn's house snapshot already holds this; call it after changes or for another storey's walls and openings.",
    schema: z.object({ levelId: z.string().optional().describe("Storey whose walls and openings to list. Defaults to the active storey.") }),
    mutates: false,
    async run(ctx, args) {
      const model = ctx.getModel();
      const issues = await ctx.validate();
      const text = summarizeModel(model, {
        levelId: args.levelId ?? ctx.activeLevelId(),
        systemId: ctx.activeSystemId(),
        selection: ctx.selection(),
        issues,
      });
      // The summary is the text; repeating it as data doubled every inspect.
      return { ok: true, text };
    },
    summarize: () => "Looked over the house",
  },
  {
    name: "house_list_elements",
    namespace: "house",
    title: "List elements",
    description:
      "List elements (id, kind, name, storey), optionally filtered by kind, level, system, or name. Kind accepts the full kind or its last part, such as fixture for plumbing.fixture or finish for finishes.finish.",
    schema: z.object({
      kind: z.string().optional(),
      levelId: z.string().optional(),
      systemId: z.string().optional(),
      nameContains: z.string().optional(),
    }),
    mutates: false,
    run(ctx, args) {
      const model = ctx.getModel();
      const needle = args.nameContains?.toLowerCase();
      const kind = args.kind?.toLowerCase();
      const all = Object.values(model.elements);
      const matched = all
        .filter((el) => !kind || el.kind === kind || el.kind.endsWith(`.${kind}`) || el.kind.split(".")[0] === kind)
        .filter((el) => !args.levelId || el.levelId === args.levelId)
        .filter((el) => !args.systemId || el.systemId === args.systemId)
        .filter((el) => !needle || (el.name ?? el.id).toLowerCase().includes(needle));
      const rows = matched.slice(0, 80).map((el) => ({
        id: el.id,
        kind: el.kind,
        ...(el.name && el.name !== el.id ? { name: el.name } : {}),
        levelId: el.levelId,
      }));
      if (!rows.length) {
        const kinds = [...new Set(all.map((el) => el.kind))].sort();
        return {
          ok: true,
          text: `Nothing matched. Kinds in this house: ${kinds.join(", ") || "none"}.`,
          data: { elements: [], count: 0 },
        };
      }
      return {
        ok: true,
        text: matched.length > rows.length ? `Listed ${rows.length} of ${matched.length}; narrow the filter for the rest.` : `Listed ${rows.length}.`,
        data: { elements: rows, count: rows.length },
      };
    },
    summarize: (_args, result) => {
      const count = (result?.data as { count?: number } | undefined)?.count ?? 0;
      return count ? `Listed ${count} items` : "Listed items";
    },
  },
  {
    name: "house_get_element",
    namespace: "house",
    title: "Get element",
    description: "Return elements by id: one with id, or up to 40 at once with ids.",
    schema: z.object({
      id: z.string().optional(),
      ids: z.array(z.string()).min(1).max(40).optional(),
    }).refine((args) => Boolean(args.id) !== Boolean(args.ids), { message: "Give either id or ids." }),
    mutates: false,
    run(ctx, args) {
      const model = ctx.getModel();
      if (args.ids) {
        const found = args.ids.map((id: string) => model.elements[id]).filter(Boolean);
        const missing = args.ids.filter((id: string) => !model.elements[id]);
        if (!found.length) return { ok: false, text: `None of those items are on the plan: ${missing.join(", ")}.` };
        return {
          ok: true,
          text: missing.length ? `Found ${found.length}; not on the plan: ${missing.join(", ")}.` : `Found ${found.length}.`,
          data: { elements: found },
        };
      }
      const el = model.elements[args.id ?? ""];
      if (!el) return { ok: false, text: `${args.id} is not on the plan. List elements to find the right id.` };
      return { ok: true, text: el.name ?? el.id, data: el };
    },
    summarize: (args, result) =>
      !result
        ? "Looking up an item"
        : !result.ok
          ? "Couldn't find that item"
          : args.ids
            ? `Opened ${args.ids.length} items`
            : `Opened ${result.text}`,
  },
  {
    name: "house_validate",
    namespace: "house",
    title: "Check the plan",
    description: "Run validation. Optionally scope to one system id.",
    schema: z.object({ systemId: z.string().optional() }),
    mutates: false,
    async run(ctx, args) {
      const issues = (await ctx
        .validate())
        .filter((i) => !args.systemId || i.systemId === args.systemId);
      const payload = issuesPayload(issues);
      // Groups carry codes, counts, advice and ids; the items add the first
      // concrete findings, blocking first, without repeating the advice.
      const ordered = [...issues.filter(isIssueBlocking), ...issues.filter((issue) => !isIssueBlocking(issue))];
      return {
        ok: payload.errors === 0,
        text: issuesResultText(issues),
        issues: payload,
        data: {
          items: ordered.slice(0, 12).map((issue) => ({
            id: issue.id,
            code: issue.code,
            severity: issue.severity,
            message: issue.message,
            elementIds: issue.elementIds.slice(0, 6),
            levelId: issue.levelId,
            blocking: issue.blocking,
            hasFix: Boolean(issue.fix),
          })),
          itemsOmitted: Math.max(0, issues.length - 12),
        },
      };
    },
    summarize: (_args, result) => result?.text || "Checked the plan",
  },
  {
    name: "house_repair",
    namespace: "house",
    title: "Resolve clear findings",
    description:
      "Check the plan and apply only the small set of locally safe, deterministic corrections. Rechecks after each batch and returns the remaining findings for review, blocking first. Optionally scope to one system id, or to the finding ids you want corrected.",
    schema: z.object({
      systemId: z.string().optional(),
      issueIds: z.array(z.string()).min(1).optional().describe("Correct only these findings, by id from house_validate."),
    }),
    mutates: true,
    async run(ctx, args) {
      return repairHouse(ctx, args);
    },
    summarize: (_args, result) => result?.text || "Reviewed clear corrections",
  },
  {
    name: "house_quantities",
    namespace: "house",
    title: "Quantities",
    description: "Return quantity takeoff lines, optionally for one system.",
    schema: z.object({ systemId: z.string().optional() }),
    mutates: false,
    async run(ctx, args) {
      const lines = (await ctx
        .quantities())
        .filter((q) => !args.systemId || q.systemId === args.systemId)
        .slice(0, 80);
      return {
        ok: true,
        text: `${lines.length} quantity lines`,
        data: { lines },
      };
    },
    summarize: (_args, result) => {
      const n = (result?.data as { lines?: unknown[] } | undefined)?.lines?.length ?? 0;
      return n ? `Counted ${n} materials` : "Counted materials";
    },
  },
  {
    name: "house_find_room",
    namespace: "house",
    title: "Find room",
    description: "Find a room by name (case-insensitive substring).",
    schema: z.object({ name: z.string() }),
    mutates: false,
    run(ctx, args) {
      const needle = args.name.toLowerCase();
      const units = ctx.units();
      const rooms = Object.values(ctx.getModel().elements)
        .filter(isRoom)
        .filter((r) => (r.name ?? r.id).toLowerCase().includes(needle));
      if (rooms.length === 0) return { ok: false, text: `No room named ${args.name}` };
      const room = rooms[0]!;
      const area = formatArea(roomAreaMm2(room), units);
      return {
        ok: true,
        text: `${room.name ?? room.id} · ${area}`,
        data: { id: room.id, name: room.name, area, matches: rooms.map((r) => r.id) },
        effect: { selectedIds: [room.id], focusIds: [room.id] },
      };
    },
    summarize: (_args, result) => result?.text || "Looked for a room",
  },
  {
    name: "house_set_name",
    namespace: "house",
    title: "Rename house",
    description: "Set the house document name.",
    schema: z.object({ name: z.string().min(1) }),
    mutates: true,
    run: (ctx, args) =>
      runMutating(ctx, [asCommand("house.setName", args)], "Rename house", `Named the house ${args.name}`),
    summarize: (args) => `Named the house ${args.name}`,
  },
  {
    name: "house_set_description",
    namespace: "house",
    title: "Set description",
    description: "Set the house description.",
    schema: z.object({ description: z.string() }),
    mutates: true,
    run: (ctx, args) =>
      runMutating(
        ctx,
        [asCommand("house.setDescription", args)],
        "Set description",
        "Updated the description",
      ),
    summarize: () => "Updated the description",
  },
  {
    name: "house_update_settings",
    namespace: "house",
    title: "Update settings",
    description:
      "Patch where the house stands, its climate, display units, currency, building rules, lot, ground, services, or build-ups. When the person says where the house is, set location (ISO country code plus region or city); climate, units, currency, and building rules follow from it unless you pass them too. site: lot corners in plan millimetres (same frame as the walls), the street edge index (edge i runs from corner i to the next), northDeg (degrees clockwise from the top of the plan to true north), setbacks, soil, foundation, water and waste, and locality (the town, spelled as in the Alberta climate table, for example Calgary). Fields you leave out stay as they are. Do not invent a town, a lot, soil or services the person has not given: ask. envelope: wall, roof and floor build-ups as layers from the inside face out, plus glazing; a part left out is sized for the climate. Geometry stays millimetres.",
    schema: z.object({
      settings: z.object({
        location: z
          .object({
            country: z.string().describe("ISO 3166-1 alpha-2 country code, e.g. US, FR, CM"),
            region: z.string().optional().describe("State, province, or city"),
          })
          .optional(),
        climate: z.enum(CLIMATE_PRESETS).optional(),
        currency: z.string().optional().describe("ISO 4217 code, e.g. USD, EUR"),
        units: z.enum(DISPLAY_UNITS).optional(),
        buildingCode: z.enum(BUILDING_CODES).optional(),
        site: SiteSchema.optional(),
        envelope: EnvelopeSchema.optional(),
      }),
    }),
    mutates: true,
    run: (ctx, args) =>
      runMutating(
        ctx,
        [asCommand("house.updateSettings", { settings: withLocationDefaults(args.settings as HouseSettings) })],
        "Update settings",
        "Updated house settings",
      ),
    summarize: () => "Updated house settings",
  },
  {
    name: "house_add_level",
    namespace: "house",
    title: "Add level",
    description: "Add a storey. elevationMm is finished floor relative to ground.",
    schema: z.object({
      id: z.string().optional(),
      name: z.string(),
      elevationMm: z.number(),
      heightMm: z.number().positive(),
      order: z.number(),
    }),
    mutates: true,
    run: (ctx, args) =>
      runMutating(
        ctx,
        [
          asCommand("level.add", {
            level: {
              id: args.id ?? createId("lvl"),
              name: args.name,
              elevationMm: args.elevationMm,
              heightMm: args.heightMm,
              order: args.order,
            },
          }),
        ],
        "Add level",
        `Added ${args.name}`,
      ),
    summarize: (args, result) => result?.text || `Added ${args.name ?? "level"}`,
  },
  {
    name: "house_update_level",
    namespace: "house",
    title: "Update level",
    description: "Patch a level by id.",
    schema: z.object({
      id: z.string(),
      patch: z.object({
        name: z.string().optional(),
        elevationMm: z.number().optional(),
        heightMm: z.number().positive().optional(),
        order: z.number().optional(),
      }),
    }),
    mutates: true,
    run: (ctx, args) =>
      runMutating(ctx, [asCommand("level.update", args)], "Update level", "Updated the level"),
    summarize: () => "Updated the level",
  },
  {
    name: "house_remove_level",
    namespace: "house",
    title: "Remove level",
    description: "Remove a level and every element on it. The last remaining level cannot be removed.",
    schema: z.object({ id: z.string() }),
    mutates: true,
    run: (ctx, args) =>
      runMutating(ctx, [asCommand("level.remove", args)], "Remove level", "Removed the level"),
    summarize: () => "Removed the level",
  },
  {
    name: "house_update_element",
    namespace: "house",
    title: "Update element",
    description: "Patch an existing element. id and kind cannot change.",
    schema: z.object({
      id: z.string(),
      patch: z.record(z.string(), z.unknown()),
    }),
    mutates: true,
    run(ctx, args) {
      const model = ctx.getModel();
      const el = model.elements[args.id];
      if (!el) {
        const text = args.id === model.id
          ? "That id is the house itself: rename it with house_set_name and change its settings with house_update_settings."
          : model.levels.some((level) => level.id === args.id)
            ? `${args.id} is a storey: change it with house_update_level.`
            : `${args.id} is not on the plan. List elements to find the right id.`;
        return { ok: false, text, modelChanged: false };
      }
      const label = el.name ?? args.id;
      return runMutating(
        ctx,
        [asCommand("element.update", args)],
        "Update element",
        `Updated ${label}`,
      );
    },
    summarize: (_args, result) => result?.text || "Updated an item",
  },
  {
    name: "house_remove_elements",
    namespace: "house",
    title: "Remove elements",
    description: "Delete one or more elements. Hosted children are removed with their host.",
    schema: z.object({ ids: z.array(z.string()).min(1) }),
    mutates: true,
    run(ctx, args) {
      const model = ctx.getModel();
      const ids = args.ids.filter((id: string) => model.elements[id]);
      const storeys = args.ids.filter((id: string) => model.levels.some((level) => level.id === id));
      const unknown = args.ids.filter((id: string) => !model.elements[id] && !storeys.includes(id));
      // Never report a removal that did not happen.
      if (!ids.length) {
        return {
          ok: false,
          text: storeys.length
            ? `${storeys.join(", ")} ${storeys.length === 1 ? "is a storey" : "are storeys"}; remove a storey with house_remove_level.`
            : `None of those items are on the plan: ${unknown.join(", ")}.`,
          modelChanged: false,
        };
      }
      const n = ids.length;
      const skipped = [...storeys, ...unknown];
      const notRemoved = skipped.length ? `; not removed: ${skipped.join(", ")}` : "";
      return runMutating(
        ctx,
        [asCommand("elements.batch", { remove: ids })],
        "Remove elements",
        `${n === 1 ? "Removed 1 item" : `Removed ${n} items`}${notRemoved}`,
        n === 1 ? `Removed ${plainName(model.elements[ids[0]!]!)}${notRemoved}` : undefined,
      );
    },
    summarize: (args, result) =>
      result?.text ||
      ((args.ids?.length ?? 0) === 1 ? "Removed 1 item" : `Removed ${args.ids?.length ?? 0} items`),
  },
  {
    name: "house_move_elements",
    namespace: "house",
    title: "Move elements",
    description:
      "Translate elements by dxMm, dyMm. Geometry stays millimetres. A moved wall keeps its corners closed and its rooms attached: joined walls stretch and room edges on it follow.",
    schema: z.object({
      ids: z.array(z.string()).min(1),
      dxMm: z.number(),
      dyMm: z.number(),
    }),
    mutates: true,
    run(ctx, args) {
      const units = houseUnits(ctx.getModel().settings);
      // One move for the set: joined walls and rooms follow once, not per id.
      const commands = [asCommand("elements.move", { ids: args.ids, dx: args.dxMm, dy: args.dyMm })];
      const dist = formatLength(Math.hypot(args.dxMm, args.dyMm), units);
      const only = args.ids.length === 1 ? ctx.getModel().elements[args.ids[0]!] : undefined;
      return runMutating(ctx, commands, "Move elements", `Moved ${args.ids.length} items · ${dist}`, only ? `Moved ${plainName(only)} · ${dist}` : undefined);
    },
    summarize: (args, result) => result?.text || ((args.ids?.length ?? 0) === 1 ? "Moved 1 item" : `Moved ${args.ids?.length ?? 0} items`),
  },
  {
    name: "house_transform",
    namespace: "house",
    title: "Mirror or turn",
    description:
      "Mirror the whole house (or the listed elements) left-right or front-back, and/or turn it 90, 180 or 270 degrees clockwise about its centre. Everything follows: walls, rooms, openings, door swings, fixtures, furniture, services and wall finishes.",
    schema: z.object({
      mirror: z.enum(["left-right", "front-back"]).optional(),
      rotateDeg: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional(),
      ids: z.array(z.string()).min(1).optional().describe("Only these elements; omit for the whole house."),
    }).refine((args) => Boolean(args.mirror || args.rotateDeg), { message: "Give mirror, rotateDeg, or both." }),
    mutates: true,
    run(ctx, args) {
      const commands = transformHouseCommands(ctx.getModel(), args);
      const what = args.ids ? `${args.ids.length} items` : "the house";
      const how = [args.mirror ? `mirrored ${args.mirror}` : "", args.rotateDeg ? `turned ${args.rotateDeg}°` : ""].filter(Boolean).join(" and ");
      return runMutating(ctx, commands, "Mirror or turn", `${how.charAt(0).toUpperCase()}${how.slice(1)} · ${what}`);
    },
    summarize: (_args, result) => result?.text || "Mirrored or turned the plan",
  },
  {
    name: "house_batch",
    namespace: "house",
    title: "Batch changes",
    description: "Add, update, and/or remove many elements in one step.",
    schema: z.object({
      add: z.array(z.unknown()).optional(),
      update: z
        .array(z.object({ id: z.string(), patch: z.record(z.string(), z.unknown()) }))
        .optional(),
      remove: z.array(z.string()).optional(),
    }),
    mutates: true,
    run(ctx, args) {
      const n =
        (args.add?.length ?? 0) + (args.update?.length ?? 0) + (args.remove?.length ?? 0);
      return runMutating(
        ctx,
        [asCommand("elements.batch", args)],
        "Batch changes",
        n === 1 ? "Made 1 change" : `Made ${n} changes`,
      );
    },
    summarize: (_args, result) => result?.text || "Made several changes",
  },
  {
    name: "house_send_out",
    namespace: "house",
    title: "Send the house out",
    description:
      "Prepare the house for FreeCAD or Revit. Keeps storeys, walls, openings, rooms, and materials as a building. platform is freecad or revit.",
    schema: z.object({
      platform: z.enum(["freecad", "revit"]),
    }),
    mutates: false,
    async run(ctx, args) {
      if (!ctx.sendOut) {
        return { ok: false, text: "Sending the house to another program needs Hearth's delivery service, which is not connected here." };
      }
      const result = await ctx.sendOut(args.platform);
      const label = sendPlatformLabel(args.platform);
      return {
        ok: true,
        text: `Prepared the house for ${label} · ${describeSendStats(result.stats)}`,
        data: toSendOutPayload(result),
      };
    },
    summarize: (args, result) => result?.text || sendToolSummary(args.platform),
  },
];
