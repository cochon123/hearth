import type { ToolCatalogExtension } from "@hearth/engine/src/agent/tools/tool-catalog";
import { languageLens } from "./copy";
import { languageTools } from "./tools";

export { houseToText, textToHouse, textToDoc, docToText, TEXT_VERSION } from "./text";
export { modelToDoc, docToModel, DocError, type HouseDoc, type DocPiece, type DocLevel } from "./doc";
export { assignNames } from "./names";
export { TextError, type Json } from "./value";
export { runScript, type ScriptOutcome } from "./script";
export { SCRIPT_GUIDE } from "./prelude";
export { planTransaction, applyTransaction, type Plan, type Reason } from "./transaction";
export { describeDifference, openProblems, problemLine, type Problem, type Difference } from "./feedback";
export { Session, sessionOf, existingSession, keepCopy, discardCopy, settleCopy, languageLens, type PrivateCopy } from "./copy";
export { languageTools } from "./tools";

/** The names of the actions this package adds. */
export const LANGUAGE_TOOL_NAMES: readonly string[] = languageTools.map((tool) => tool.name);

/** What to hand to `createToolCatalog` to put these actions beside the catalogue. */
export const LANGUAGE_EXTENSION: ToolCatalogExtension = { tools: languageTools, lens: languageLens };
