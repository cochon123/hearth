/**
 * The general actions the design partner gets beside the catalogue. Each is thin: it hands text or a script to this
 * package and returns what came back. Nothing about how a house should be designed is decided here.
 */
import { z } from "zod";
import type { HearthToolDef, ToolContext } from "@hearth/engine/src/agent/tools/types";
import type { ToolResult } from "@hearth/engine/src/agent/tools/result";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { DocError, docToModel, modelToDoc, type DocPiece, type HouseDoc } from "./doc";
import { discardCopy, keepCopy, sessionOf, type Session } from "./copy";
import { allProblems, analyse, describeDifference, namerFor, openProblems, problemLine, addedSince } from "./feedback";
import { SCRIPT_GUIDE } from "./prelude";
import { runScript } from "./script";
import { docToText, houseToText, textToDoc } from "./text";
import { applyTransaction, planTransaction, type Reason } from "./transaction";
import { completePieces, describeUsual, type Defaulted } from "./usual";
import { TextError } from "./value";

const nameKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");

const FORMAT = [
  "The house text has one line for each piece: `kind name field=value ...`. Pieces point at each other by name (wallId=ground_wall_7410).",
  "Values: numbers (millimetres), \"quoted text\", true/false, lists [a, b], points (x, y), records {k: v}. Anything after # is a note and is ignored.",
].join(" ");

function unavailable(): ToolResult {
  return { ok: false, text: "This is not available in this window." };
}

function reasonsText(reasons: readonly Reason[]): string {
  return reasons.map((r) => `- ${r.place ? `${r.place}: ` : ""}${r.message}`).join("\n");
}

/** Pieces of the doc matching what was asked for. */
function select(doc: HouseDoc, input: { storey?: string; kind?: string; contains?: string; names?: string[] }): DocPiece[] {
  const level = input.storey ? doc.levels.filter((l) => l.handle === input.storey || l.id === input.storey || nameKey(String(l.name ?? "")) === nameKey(input.storey!)) : null;
  const kind = input.kind?.toLowerCase();
  const needle = input.contains?.toLowerCase();
  const names = input.names ? new Set(input.names) : null;
  return doc.pieces.filter((p) => {
    if (level && !level.some((l) => l.handle === p.levelId)) return false;
    if (kind && !(p.kind === kind || p.kind.endsWith(`.${kind}`) || p.kind.split(".")[0] === kind)) return false;
    if (names && !names.has(p.handle) && !(typeof p.id === "string" && names.has(p.id))) return false;
    if (needle && !(p.handle.toLowerCase().includes(needle) || JSON.stringify(p).toLowerCase().includes(needle))) return false;
    return true;
  });
}

function applyEdits(text: string, edits: readonly { find: string; replace: string }[]): { ok: true; text: string } | { ok: false; message: string } {
  let out = text;
  for (const [i, edit] of edits.entries()) {
    if (!edit.find) return { ok: false, message: `Edit ${i + 1} has nothing to find. Copy the text to replace from the house text.` };
    const first = out.indexOf(edit.find);
    if (first < 0) return { ok: false, message: `Edit ${i + 1}: this text is not in the house text: ${edit.find.slice(0, 100)}${edit.find.length > 100 ? "…" : ""}\nThe house may have changed; read it again.` };
    if (out.indexOf(edit.find, first + 1) >= 0) return { ok: false, message: `Edit ${i + 1}: this text appears more than once; include more of the line so it matches one place: ${edit.find.slice(0, 100)}` };
    out = out.slice(0, first) + edit.replace + out.slice(first + edit.find.length);
  }
  return { ok: true, text: out };
}

function refused(what: string, reasons: readonly Reason[]): ToolResult {
  return { ok: false, text: `${what} Nothing was changed.\n${reasonsText(reasons)}`, modelChanged: false };
}

/** Run a target house through the transaction and, if accepted, into the private copy. */
function intoCopy(session: Session, written: HouseModel, header: string, defaulted: readonly Defaulted[]): ToolResult {
  const base = session.workingModel();
  // What was written is a house with some fields left out; the catalogue's own actions say what those are.
  const completed = completePieces(base, written, defaulted);
  if (!completed.ok) {
    session.record.refused += 1;
    return refused("This change was refused.", completed.reasons);
  }
  const target = completed.target;
  const plan = planTransaction(base, target);
  if (!plan.ok) {
    session.record.refused += 1;
    return refused("This change was refused.", plan.reasons);
  }
  if (plan.commands.length === 0) return { ok: false, text: "This changed nothing: the house is already like that.", modelChanged: false };
  const applied = applyTransaction(base, plan.commands, target);
  if (!applied.ok) {
    session.record.refused += 1;
    return refused("This change was refused.", applied.reasons);
  }
  const copy = session.open();
  copy.model = applied.model;
  copy.changes += 1;
  session.record.changes += 1;

  const namer = namerFor(applied.model);
  const t = plan.touched;
  const list = (label: string, names: string[]) => (names.length ? `${label} (${names.length}): ${names.join(", ")}` : "");
  const summary = [
    list("Added", [...t.addedLevels.map((n) => `storey ${n}`), ...t.added]),
    list("Changed", [...t.changedLevels.map((n) => `storey ${n}`), ...t.changed]),
    list("Removed", [...t.removedLevels.map((n) => `storey ${n}`), ...t.removed]),
    applied.cascaded.length ? `Also removed with them: ${applied.cascaded.join(", ")}` : "",
  ].filter(Boolean);
  const difference = describeDifference(session.ledgerAtStart(), analyse(applied.model), namer, addedSince(session.turnStart, applied.model));
  const usual = describeUsual(completed.notes, applied.model);
  return {
    ok: true,
    text: [header, ...summary, ...(usual.length ? ["", ...usual] : []), "", "This is on a private copy. The house itself has not changed until you keep it.", "", difference.text].join("\n"),
    modelChanged: false,
  };
}

function targetFromText(base: HouseModel, input: { edit?: { find: string; replace: string }[]; add?: string }): { ok: true; target: HouseModel; defaulted: Defaulted[] } | { ok: false; result: ToolResult } {
  const edited = applyEdits(houseToText(base), input.edit ?? []);
  if (!edited.ok) return { ok: false, result: { ok: false, text: `${edited.message}\nNothing was changed.`, modelChanged: false } };
  const text = input.add ? `${edited.text.replace(/\n*$/, "\n")}${input.add.replace(/\n*$/, "\n")}` : edited.text;
  const defaulted: Defaulted[] = [];
  try {
    return { ok: true, target: docToModel(textToDoc(text), (id, field, value) => defaulted.push({ id, field, value })), defaulted };
  } catch (error) {
    if (error instanceof DocError) return { ok: false, result: refused("The edited text does not describe a house.", error.problems) };
    if (error instanceof TextError) return { ok: false, result: { ok: false, text: `The edited text could not be read. ${error.message}\nNothing was changed.`, modelChanged: false } };
    throw error;
  }
}

export const languageTools: HearthToolDef[] = [
  {
    name: "house_read",
    namespace: "house",
    title: "Look over the house",
    description: `Read the whole house as text, with every piece on its own line and nothing left out (no limit on walls or lists). ${FORMAT} Optional filters keep only some pieces: storey, kind (such as window or plumbing.fixture), names, or contains (any word that appears on the line, for example a room's name). problems: true lists every requirement not met or still waiting for an answer, each with an id, its place, the measured and required value. Reads the private copy while one is open. Does not change the house.`,
    schema: z.object({
      storey: z.string().optional().describe("Only this storey (its name)."),
      kind: z.string().optional().describe("Only this kind of piece, such as wall, window, room, electrical.device."),
      names: z.array(z.string()).optional().describe("Only these pieces, by name (an id from a problem line works too)."),
      contains: z.string().optional().describe("Only lines that mention this word."),
      problems: z.boolean().optional().describe("List what the house still owes instead of the pieces."),
    }),
    mutates: false,
    run(ctx, args) {
      const session = sessionOf(ctx);
      if (!session) return unavailable();
      const model = session.workingModel();
      if (args.problems) {
        const rows = openProblems(analyse(model), model);
        return { ok: true, text: rows.length ? `${rows.length} requirements are not met or waiting for an answer:\n${rows.map(problemLine).join("\n")}` : "Every requirement is met." };
      }
      const doc = modelToDoc(model);
      const filtered = args.storey || args.kind || args.names || args.contains;
      if (!filtered) return { ok: true, text: `${session.copy ? "This is the private copy.\n" : ""}${docToText(doc, model)}` };
      const pieces = select(doc, args);
      const shown: HouseDoc = { house: doc.house, levels: doc.levels, pieces };
      return { ok: true, text: `${pieces.length} of ${doc.pieces.length} pieces${session.copy ? " (private copy)" : ""}:\n${docToText({ ...shown, settings: undefined }, model)}` };
    },
    summarize: () => "Looked over the house",
  },
  {
    name: "house_ask",
    namespace: "house",
    title: "Ask the house a question",
    description: `Answer any question about the house with a short script that reads it and returns the answer. Nothing can be changed, and the script cannot reach anything outside the house. ${SCRIPT_GUIDE} Example: return house.find("window").map(w => ({window: w.handle, rooms: house.roomsOf(w).map(r => r.name), aboveGroundMm: house.heightAboveGroundMm(w)})). Reads the private copy while one is open.`,
    schema: z.object({ script: z.string().describe("The body of a function that returns the answer.") }),
    mutates: false,
    async run(ctx, args) {
      const session = sessionOf(ctx);
      if (!session) return unavailable();
      session.record.questions += 1;
      try {
        const model = session.workingModel();
        const wantsProblems = /\bproblems\b/.test(args.script);
        const out = await runScript(modelToDoc(model), args.script, wantsProblems ? { problems: allProblems(analyse(model), model) } : {});
        if (!out.ok) return { ok: false, text: `${out.message}${out.logs.length ? `\nLog:\n${out.logs.join("\n")}` : ""}` };
        if (out.changed) return { ok: false, text: "A question cannot change the house. The script edited the house, so nothing was kept. Use house_change to change it." };
        return { ok: true, text: [JSON.stringify(out.result), ...(out.logs.length ? ["", "Log:", ...out.logs] : [])].join("\n") };
      } catch (error) {
        return { ok: false, text: `The question could not be answered (${error instanceof Error ? error.message : "unknown problem"}).` };
      }
    },
    summarize: () => "Asked the house a question",
  },
  {
    name: "house_change",
    namespace: "house",
    title: "Try a change on a copy",
    description: `Change the house in one step, on a private copy. Nothing reaches the house until you keep it with house_keep (or throw the copy away with house_discard). While a copy is open every other action works on the copy too. The step is accepted whole or refused whole; a refusal changes nothing and lists every reason with its place. An accepted step returns every problem it opened or made worse (each with an id, its place, the measured and required value), what it closed, all against where this turn started. ${FORMAT} Give edit and/or add, or a script. edit: replacements in the text from house_read; each find must match exactly one place (to remove a piece, replace its whole line with an empty text). add: new lines to add, for example: window kitchen_window levelId=ground wallId=ground_wall_7410 offsetMm=900 widthMm=1200 heightMm=1200 sillHeightMm=900 — a new piece keeps the name you give it. A new piece needs only what a person would say (a door: its wall and where along it; a toilet: its kind and place); whatever you leave out is filled in with the same usual values the specific actions use (a door's swing, a wall's thickness, a beam's depth), and the step lists every value it filled in. A fixture's demand values always come from its kind, never from what is typed. script: ${SCRIPT_GUIDE}`,
    schema: z
      .object({
        edit: z.array(z.object({ find: z.string(), replace: z.string() })).optional().describe("Replacements in the house text; each find matches one place."),
        add: z.string().optional().describe("New lines to add to the house text."),
        script: z.string().optional().describe("The body of a function that changes the house, instead of edit and add."),
      })
      .refine((a) => Boolean(a.edit?.length || a.add || a.script), { message: "Give an edit, add, or a script." })
      .refine((a) => !a.script || !(a.edit?.length || a.add), { message: "Give either a script or edit/add, not both." }),
    mutates: true,
    async run(ctx, args) {
      const session = sessionOf(ctx);
      if (!session) return unavailable();
      try {
        return await session.serially(() => change(session, args));
      } catch (error) {
        // Whatever a script hands back is only data; if it is not a house, say so and change nothing.
        return { ok: false, text: `This could not be checked as a house (${error instanceof Error ? error.message : "unknown problem"}). Nothing was changed.`, modelChanged: false };
      }
    },
    summarize: () => "Tried a change on a copy of the house",
  },
  {
    name: "house_keep",
    namespace: "house",
    title: "Keep the changes",
    description: "Put the private copy into the house as one change, after checking that nothing it touches was changed in the house meanwhile. Returns the full difference against the start of this turn. Use it when the work is done and the problems it opened are solved or named.",
    schema: z.object({}),
    mutates: true,
    run(ctx) {
      const session = sessionOf(ctx);
      if (!session) return unavailable();
      return session.serially((): ToolResult => {
        const kept = keepCopy(session);
        if (!kept.ok) return { ok: false, text: kept.text, modelChanged: false };
        return { ok: true, text: kept.text, effect: kept.effect, modelChanged: true, changes: { sentence: "Kept the changes" } };
      });
    },
    summarize: () => "Kept the changes",
  },
  {
    name: "house_discard",
    namespace: "house",
    title: "Drop the changes",
    description: "Throw the private copy away. The house stays exactly as it was. Use it when a try went wrong and you want to start again from the house.",
    schema: z.object({}),
    mutates: false,
    run(ctx) {
      const session = sessionOf(ctx);
      if (!session) return unavailable();
      return session.serially((): ToolResult => (discardCopy(session) ? { ok: true, text: "The copy is gone. The house is as it was." } : { ok: true, text: "There was no private copy open." }));
    },
    summarize: () => "Dropped the changes",
  },
];

async function change(session: Session, args: { edit?: { find: string; replace: string }[]; add?: string; script?: string }): Promise<ToolResult> {
  const base = session.workingModel();
  if (args.script) {
    const wantsProblems = /\bproblems\b/.test(args.script);
    const out = await runScript(modelToDoc(base), args.script, wantsProblems ? { problems: allProblems(analyse(base), base) } : {});
    if (!out.ok) return { ok: false, text: `${out.message}\nNothing was changed.${out.logs.length ? `\nLog:\n${out.logs.join("\n")}` : ""}`, modelChanged: false };
    if (session.workingModel() !== base) {
      return { ok: false, text: "The house changed while the script ran, so its result no longer fits. Nothing was changed; run it again.", modelChanged: false };
    }
    if (!out.changed || !out.doc) {
      return { ok: false, text: `The script changed nothing.${out.result !== null ? `\nIt returned: ${JSON.stringify(out.result)}` : ""}${out.logs.length ? `\nLog:\n${out.logs.join("\n")}` : ""}`, modelChanged: false };
    }
    let target: HouseModel;
    const defaulted: Defaulted[] = [];
    try {
      target = docToModel(out.doc, (id, field, value) => defaulted.push({ id, field, value }));
    } catch (error) {
      if (error instanceof DocError) return refused("The script left something that is not a house.", error.problems);
      throw error;
    }
    const done = intoCopy(session, target, "Done by script.", defaulted);
    return out.logs.length || out.result !== null ? { ...done, text: `${done.text}${out.result !== null ? `\n\nThe script returned: ${JSON.stringify(out.result)}` : ""}${out.logs.length ? `\nLog:\n${out.logs.join("\n")}` : ""}` } : done;
  }
  const target = targetFromText(base, args);
  if (!target.ok) return target.result;
  return intoCopy(session, target.target, "Done by text edit.", target.defaulted);
}

export type { ToolContext };
