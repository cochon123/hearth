/**
 * What a service item is called where nobody named it (the `catalogue` table): the plain display labels of the electrical, heating and plumbing catalogues, by the catalogue's own type id.
 */
import table from "./compiled/en/catalogue";
import { domain } from "./runtime";
import type { Language } from "./types";

export const catalogue = domain("catalogue", table);

/** The groups of the table: a catalogue and the kind of item in it (`electrical.device`), or a single item (`electrical.panel`). */
export type CatalogueGroup = "electrical.device" | "hvac.register" | "hvac.duct" | "hvac.equipment" | "plumbing.fixture" | "plumbing.run";
export type CatalogueItem = "electrical.panel" | "electrical.cable" | "hvac.thermostat" | "plumbing.stack";

/** The display label of a catalogue type, or undefined where the table has none for it. */
export function catalogueLabel(group: CatalogueGroup, type: string, lang?: Language): string | undefined {
  return catalogue.get(`${group}.${type}`, undefined, lang);
}

/** The display label of an item that has no types of its own. */
export function catalogueItemLabel(item: CatalogueItem, lang?: Language): string {
  return catalogue.t(item, undefined, lang);
}
