import { z } from "zod";
import { documentOfShape } from "@/core/building-source";
import type { Command } from "@/core/commands/types";
import { ROOM_TYPE_LABELS } from "@/core/model/defaults";
import { isRoom } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import type { Doc } from "@hearth/model";
import { readVisit, type VisitBuilding } from "@hearth/scene/visit";
import { changeDressingExclusions, type DressingChoice } from "@/core/model/dressing";
import { DRESSING_KINDS, readDressingPick, type DressingTarget } from "@hearth/look/props/dressing-selection";
import type { HearthToolDef } from "@/agent/tools/types";

function scope(model: HouseModel, roomId: string | null) {
  if (roomId === null) return { label: "the front entrance", dressing: model.settings?.entranceDressing };
  const room = model.elements[roomId];
  return room && isRoom(room) ? { label: room.name?.trim() || ROOM_TYPE_LABELS[room.roomType], dressing: room.dressing } : null;
}

/**
 * The command that leaves a choice out (or puts it back), or null where the house already has it so. The command carries the choice and not the list:
 * it is worked out on the list the house holds when it runs, which is what lets it be replayed on a house the person has changed since.
 */
export function dressingCommand(model: HouseModel, roomId: string | null, target: DressingTarget, hide: boolean): Command | null {
  const host = scope(model, roomId);
  if (!host) return null;
  const choice: DressingChoice = "piece" in target ? { piece: target.piece.key } : target;
  const next = changeDressingExclusions(host.dressing, choice, hide);
  if (JSON.stringify(next) === JSON.stringify(host.dressing ?? {})) return null;
  return { type: "dressing.change", payload: { roomId, choice, hide } };
}

const visits = new WeakMap<HouseModel, Promise<VisitBuilding | null>>();

function visitOf(model: HouseModel): Promise<VisitBuilding | null> {
  const known = visits.get(model);
  if (known) return known;
  const pending = (async () => {
    const { compile } = await import("@hearth/compiler");
    const doc = documentOfShape(model) as Doc | undefined;
    if (doc) {
      const { shapeIdsOf } = await import("@hearth/model/live");
      const ids = shapeIdsOf(doc);
      return readVisit({ building: compile(doc), oldIdOf: ids.idOf, levelOfStorey: ids.levelOfStorey });
    }
    const [{ importHouse }, { compileHouse }] = await Promise.all([import("@hearth/model/adapter"), import("@/editor/compile-view")]);
    const source = compileHouse({ compile, importHouse }, model);
    return source ? readVisit(source) : null;
  })();
  visits.set(model, pending);
  return pending;
}

const inventory = async (model: HouseModel, roomId: string | null) => {
  const visit = await visitOf(model);
  if (!visit) return null;
  const { listVisitDressing } = await import("@hearth/scene");
  return listVisitDressing(visit, roomId);
};

const roomIdSchema = z.string().min(1).nullable().describe("Room ID. Use null for the front entrance outside the house.");
const listSchema = z.strictObject({ roomId: roomIdSchema });
const changeSchema = z.strictObject({
  action: z.enum(["remove", "restore"]),
  target: z.union([
    z.strictObject({ decorationId: z.string().min(1).describe("Exact decoration ID from the person's selection or house_list_dressing.") }),
    z.strictObject({ roomId: roomIdSchema, kind: z.enum(DRESSING_KINDS) }),
    z.strictObject({ roomId: roomIdSchema, all: z.literal(true) }),
  ]),
});

export const dressingTools: HearthToolDef[] = [
  {
    name: "house_list_dressing",
    namespace: "house",
    title: "Look at decorations",
    description: "List automatic walkthrough decorations in one room or at the front entrance. Returns their exact IDs, kinds, names and whether they are hidden. These are separate from furniture placed on the plan.",
    schema: listSchema,
    mutates: false,
    async run(ctx, { roomId }: z.infer<typeof listSchema>) {
      const model = ctx.getModel();
      const host = scope(model, roomId);
      if (!host) return { ok: false, text: "That room is not in this house." };
      const pieces = await inventory(model, roomId);
      if (!pieces) return { ok: false, text: "I couldn't read the decorations in this house." };
      const lines = pieces.map(piece => `${piece.label} [${piece.kind}] (${piece.id})${piece.hidden ? " · hidden" : ""}`);
      const hidden = host.dressing?.all ? " All automatic decorations are hidden." :
        host.dressing?.kinds?.length ? ` Hidden kinds: ${host.dressing.kinds.join(", ")}.` : "";
      return {
        ok: true,
        text: lines.length ? `Decorations in ${host.label}.${hidden}\n${lines.join("\n")}` : `No automatic decorations currently fit in ${host.label}.${hidden}`,
        data: pieces,
      };
    },
    summarize: () => "Looked at decorations",
  },
  {
    name: "house_change_dressing",
    namespace: "house",
    title: "Change decorations",
    description: "Remove or restore automatically placed walkthrough decorations. Give an exact decorationId for a clicked piece, or a roomId with kind (for example plant) or all: true. Whole-room and kind removals cover future decorations too. Restore at the same scope as the removal to show it again.",
    schema: changeSchema,
    mutates: true,
    async run(ctx, { action, target }: z.infer<typeof changeSchema>) {
      const model = ctx.getModel();
      const piece = "decorationId" in target ? readDressingPick(target.decorationId) : null;
      if ("decorationId" in target && !piece) return { ok: false, text: "Choose a decoration or look up the room's decorations first." };
      const roomId = "roomId" in target ? target.roomId : piece!.roomId;
      const host = scope(model, roomId);
      if (!host) return { ok: false, text: "That room is not in this house." };
      if (action === "remove" && piece) {
        const pieces = await inventory(model, roomId);
        if (!pieces?.some(item => item.id === piece.id)) return { ok: false, text: "That decoration is no longer there. Look at the room's decorations again." };
      }
      const choice: DressingTarget = piece ? { piece } : "kind" in target ? { kind: target.kind } : { all: true };
      const covered = action === "restore" && !("all" in choice) &&
        (host.dressing?.all || (piece && host.dressing?.kinds?.includes(piece.kind)));
      const command = dressingCommand(model, roomId, choice, action === "remove");
      if (!command) return { ok: true, text: covered
        ? "Those decorations are hidden by a wider removal. Restore the kind or the whole room first."
        : "Those decoration choices are already in place." };
      const label = action === "remove" ? "Remove decorations" : "Restore decorations";
      const effect = ctx.apply([command], label);
      const updated = scope(ctx.getModel(), roomId);
      if (!updated || JSON.stringify(updated.dressing) === JSON.stringify(host.dressing)) {
        return { ok: false, text: "The decorations could not be changed." };
      }
      const subject = piece?.label.toLowerCase() ??
        ("kind" in choice ? `decorations of kind ${choice.kind}` : "automatic decorations");
      const place = roomId === null ? `at ${host.label}` : `in ${host.label}`;
      const text = covered
        ? `Updated the decoration choices ${place}. The wider removal still applies.`
        : action === "remove" ? `Removed ${subject} ${place}.`
          : `Turned ${subject} back on ${place}.`;
      return { ok: true, text, effect };
    },
    summarize: (args, result) => !result?.ok ? "Tried to change decorations" : args.action === "restore" ? "Restored decorations" : "Removed decorations",
  },
];
