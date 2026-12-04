/**
 * Which document a derived house was made from. The model derives today's shape from a document (`toEngine`); whatever reads the compiler's building of that house (the checks, the ledger) must
 * compile the document itself, not import the shape again: the shape has lost what it never held (a roof's overhang, a space open to the sky), and importing it gives those back as defaults.
 *
 * The engine sits below the model and the compiler, so it cannot name a document: it keeps whatever the model gave, by the shape it was given for, and `@hearth/checks` (which knows the document's
 * type) reads it back. A shape that was copied or edited is another object and has no document: it is imported, as before.
 */
import type { HouseModel } from "./model/types";

const documents = new WeakMap<HouseModel, unknown>();

/** Say that `shape` was derived from `document`. */
export function rememberShapeDocument(shape: HouseModel, document: unknown): void {
  documents.set(shape, document);
}

/** The document the shape was derived from, or undefined where it was not derived from one (or has been copied since). */
export function documentOfShape(shape: HouseModel): unknown {
  return documents.get(shape);
}

const losses = new WeakMap<HouseModel, unknown>();

/**
 * Say what the importer left out of the house a shape was derived from (the history's `losses`): the readiness ledger owes each. A shape derived from a document is checked from that document, which has no
 * record of how it was made, so the record goes with the shape the same way the document does.
 */
export function rememberShapeLosses(shape: HouseModel, record: unknown): void {
  losses.set(shape, record);
}

/** What the importer left out of the house the shape was derived from, or undefined where nothing is known of it. */
export function lossesOfShape(shape: HouseModel): unknown {
  return losses.get(shape);
}
