import type { Command } from "../commands/types";

export type IssueSeverity = "error" | "warning" | "info";

/** How widely related findings should coalesce. */
export type IssueScope = "element" | "room" | "level" | "house";

export interface Issue {
  id: string;
  systemId: string;
  severity: IssueSeverity;
  message: string;
  elementIds: string[];
  /** Exact compiled subjects where the drawing shows a single owner for several regions. */
  buildingElementIds?: string[];
  levelId?: string;
  /** Optional reversible command that would address this finding. */
  fix?: Command;
  /** Stable diagnostic code, e.g. `electrical.gfci.missing`. */
  code?: string;
  /** Short human title. Falls back to the first sentence of `message`. */
  title?: string;
  /** Plain-language next step for the person or the design partner. */
  suggestion?: string;
  /** Room this finding lives in, when known. */
  roomId?: string;
  /** Group related findings. Defaults from code + locality. */
  groupKey?: string;
  /** Label for the optional fix action. */
  fixLabel?: string;
  /**
   * Findings that should be cleared before sending the house out.
   * Defaults to true for errors.
   */
  blocking?: boolean;
}

export interface IssueDraft {
  code: string;
  systemId: string;
  severity: IssueSeverity;
  message: string;
  elementIds: string[];
  id?: string;
  levelId?: string;
  roomId?: string;
  fix?: Command;
  title?: string;
  suggestion?: string;
  groupKey?: string;
  fixLabel?: string;
  blocking?: boolean;
}

/** A code's catalogue entry (`catalog.ts`) with its words from the `findings` table of `@hearth/words`. */
export interface DiagnosticMeta {
  code: string;
  systemId: string;
  title: string;
  /** Used when a group has more than one finding. */
  titleMany?: string;
  suggestion: string;
  suggestionMany?: string;
  fixLabel?: string;
  scope?: IssueScope;
  /** Override default (errors block, warnings/notes do not). */
  blocking?: boolean;
}

export interface IssueGroup {
  key: string;
  code: string;
  systemId: string;
  severity: IssueSeverity;
  title: string;
  suggestion?: string;
  count: number;
  issues: Issue[];
  elementIds: string[];
  levelId?: string;
  roomId?: string;
  blocking: boolean;
  fixable: Issue[];
  fixLabel?: string;
}

export interface IssueMark {
  elementId: string;
  severity: IssueSeverity;
  issueId: string;
  code: string;
}
