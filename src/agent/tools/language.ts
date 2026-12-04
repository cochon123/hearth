/**
 * The names of the general language actions. Written out here, not read from the package, so that knowing the names
 * does not load the package (a test keeps the two lists equal).
 */
export const LANGUAGE_TOOL_NAMES: readonly string[] = ["house_read", "house_ask", "house_change", "house_keep", "house_discard"];

/**
 * The general actions (read the whole house, ask by script, change on a private copy) sit in the catalogue so that
 * they resolve and have labels, but are offered to the design partner only when this is switched on: `HEARTH_LANGUAGE_TOOLS=1`
 * in the process that talks to the model. Until the evals say they help, the catalogue alone is what ships.
 */
export function languageToolsOffered(): boolean {
  const mode = typeof process !== "undefined" ? process.env?.HEARTH_LANGUAGE_TOOLS : undefined;
  return mode === "1" || mode === "prefer";
}

/** `HEARTH_LANGUAGE_TOOLS=prefer`: the design partner is also told to make its changes this way (an evaluation setting). */
function languageToolsPreferred(): boolean {
  return typeof process !== "undefined" && process.env?.HEARTH_LANGUAGE_TOOLS === "prefer";
}

/** What the design partner is told about them when they are offered. */
export const LANGUAGE_INSTRUCTIONS = [
  "You can also read and change the whole house at once, beside the specific actions.",
  "house_read gives the entire house as text, one line per piece, nothing left out; filter it by storey, kind or a word when you only need part. house_ask answers any question about the house with a short script that reads it and returns the answer; use it for anything you would otherwise have to count or measure by hand. house_change makes a change in one step, by editing that text or running a script that changes the house, on a private copy: it is accepted whole or refused whole with every reason, and an accepted step tells you every problem it opened, made worse or closed, measured against where this request started. house_keep puts the copy into the house; house_discard throws it away.",
  "While a private copy is open, every action, including the specific ones, works on the copy and nothing reaches the house until you keep it. Prefer house_change when a request touches many pieces or needs measured answers; use the specific actions where they are simpler. Read the problems a step reports and solve the ones your change caused before you keep the copy. What a step lists as owed by what you added comes with the request (a new room owes light, outlets and an alarm): do that work. What it lists as met at the start and not now was fine before: fix it, or say plainly why it cannot stay as it was. Always finish by keeping or discarding the copy.",
].join(" ");

const LANGUAGE_FIRST =
  "Make every change to the house with house_change, by editing the text or with a script, rather than with the specific actions: say the whole change in one step, read the problems it reports, solve the ones it caused in the next step, and keep the copy when the request is carried out. Use the specific actions for what text cannot say: the generators (structure_auto_frame, electrical_auto_place, plumbing and heating helpers), pictures, and the walkthrough.";

/** The developer instructions, with the paragraph about these actions added when they are offered. */
export function withLanguageInstructions(instructions: string): string {
  if (!languageToolsOffered()) return instructions;
  return `${instructions}\n\n${LANGUAGE_INSTRUCTIONS}${languageToolsPreferred() ? ` ${LANGUAGE_FIRST}` : ""}`;
}
