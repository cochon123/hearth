/**
 * Run a script against a house document inside the sandbox.
 *
 * The script sees a copy. Whatever it does to that copy is handed back as a new document, and the caller decides
 * whether that is a question (the copy must come back unchanged) or a change (the difference becomes a transaction).
 */
import type { HouseDoc } from "./doc";
import { PRELUDE } from "./prelude";
import { DEFAULT_LIMITS, runSandboxed, type SandboxLimits } from "./sandbox";
import type { Json } from "./value";

export type ScriptOutcome =
  | { ok: true; result: Json; logs: string[]; changed: boolean; doc: HouseDoc | null }
  | { ok: false; message: string; logs: string[] };

interface Answer {
  result: Json;
  logs: string[];
  error: { name: string; message: string; stack: string } | null;
  changed: boolean;
  doc: HouseDoc | null;
}

const SCRIPT_LINE_SHIFT = 2;

function readableError(error: NonNullable<Answer["error"]>): string {
  if (/out of memory/i.test(error.message)) return "The script used more memory than it is allowed and was stopped.";
  if (/stack overflow|too much recursion/i.test(error.message)) return "The script called itself too deeply and was stopped.";
  const at = /script\.js:(\d+)/.exec(error.stack);
  const line = at ? Number(at[1]) - SCRIPT_LINE_SHIFT : 0;
  return `${error.name}: ${error.message}${line > 0 ? ` (script line ${line})` : ""}`;
}

export async function runScript(
  doc: HouseDoc,
  script: string,
  options: { problems?: Json; limits?: Partial<SandboxLimits> } = {},
): Promise<ScriptOutcome> {
  if (!script.trim()) return { ok: false, message: "The script is empty.", logs: [] };
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const input: Json = { doc: doc as unknown as Json, ...(options.problems === undefined ? {} : { problems: options.problems }) };
  const sandboxed = await runSandboxed(PRELUDE, script, input, limits);
  if (!sandboxed.ok) return { ok: false, message: sandboxed.message, logs: [] };
  const answer = sandboxed.value as unknown as Answer;
  if (answer.error) return { ok: false, message: readableError(answer.error), logs: answer.logs ?? [] };
  return { ok: true, result: answer.result, logs: answer.logs ?? [], changed: answer.changed, doc: answer.doc };
}
