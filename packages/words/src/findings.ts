/**
 * The plan check's words for each finding code (the `findings` table). The engine reads them to name a finding and say what to do; the code itself, its system, its scope and whether it blocks stay
 * in the engine's catalogue.
 */
import table from "./compiled/en/findings";
import { domain } from "./runtime";
import type { Language } from "./types";

export const findings = domain("findings", table);

export interface FindingWords {
  title: string;
  titleMany?: string;
  suggestion: string;
  suggestionMany?: string;
  fixLabel?: string;
}

/** A finding code's words, or undefined for a code the table does not know. */
export function findingWords(code: string, lang?: Language): FindingWords | undefined {
  if (!findings.has(`finding.${code}.title`)) return undefined;
  const get = (field: keyof FindingWords) => findings.get(`finding.${code}.${field}`, undefined, lang);
  return { title: get("title")!, titleMany: get("titleMany"), suggestion: get("suggestion")!, suggestionMany: get("suggestionMany"), fixLabel: get("fixLabel") };
}

/** The next step for a finding that has no words of its own, by how serious it is. */
export function fallbackSuggestion(severity: "error" | "warning" | "info", lang?: Language): string {
  return findings.t(`fallback.suggestion.${severity}`, undefined, lang);
}

/** The words on a fix button that has none of its own; with `n`, a group's button for `n` fixes. */
export function fixLabel(n?: number, lang?: Language): string {
  return n === undefined ? findings.t("fallback.fix", undefined, lang) : findings.t("fallback.fix-group", { n }, lang);
}
