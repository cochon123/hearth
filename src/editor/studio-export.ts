import { shell } from "@hearth/words";
import { currentHouseAnalysis, useEditorStore } from "@/editor/store";
import { platform } from "@/platform";
import { downloadDelivery } from "@/delivery/client";
import { sendMenuLabel, sendReadyNotice } from "@/core/bim/presentation";
import { deliverPrintSheet } from "@/editor/print-sheet";
import { withoutDismissed, type Issue } from "@/core/validation";
import { constructionReadiness, type Readiness } from "@/core/readiness";
import type { HouseModel } from "@/core/model/types";
import type { QuantityLine } from "@/core/quantities";

export type StudioExportKind = "hearth" | "svg" | "dxf" | "csv" | "print" | "freecad" | "revit";

/** One delivery uses one checked revision, including its level and prices. */
export interface StudioExportSnapshot {
  model: HouseModel;
  issues: Issue[];
  quantities: QuantityLine[];
  activeLevelId: string;
  priceOverrides: Record<string, number>;
  contingencyPct: number;
  dismissedIssueKeys: string[];
}

export async function prepareStudioExport(): Promise<StudioExportSnapshot> {
  const state = useEditorStore.getState();
  const analysis = await currentHouseAnalysis();
  return {
    ...analysis,
    activeLevelId: state.activeLevelId,
    priceOverrides: state.priceOverrides,
    contingencyPct: state.contingencyPct,
    dismissedIssueKeys: state.dismissedIssueKeys,
  };
}

/** Every way the deliver menu can send a house out, in its order; a layout offers those its actions name (`export.<kind>`). */
export const STUDIO_EXPORT_OPTIONS: { kind: StudioExportKind; readonly label: string }[] = [
  { kind: "hearth", get label() { return shell.t("deliver.hearth"); } },
  { kind: "svg", get label() { return shell.t("deliver.svg"); } },
  { kind: "dxf", get label() { return shell.t("deliver.dxf"); } },
  { kind: "csv", get label() { return shell.t("deliver.csv"); } },
  { kind: "print", get label() { return shell.t("deliver.print"); } },
  { kind: "freecad", get label() { return sendMenuLabel("freecad"); } },
  { kind: "revit", get label() { return sendMenuLabel("revit"); } },
];

/**
 * Everything that keeps the house from being built as drawn, for the house as
 * it is now: waits for a running plan check. Dismissed findings still count.
 */
export async function studioReadiness(): Promise<{ model: HouseModel; readiness: Readiness }> {
  const { model, issues } = await currentHouseAnalysis();
  return { model, readiness: constructionReadiness(model, issues) };
}

/**
 * What the export dialog asks about: problems the person has not set aside,
 * and what Hearth was never told. Warnings alone never stop an export; the
 * delivery still says they are there.
 */
export function exportGate(model: HouseModel, issues: readonly Issue[], dismissed: readonly string[]): Readiness {
  return constructionReadiness(model, withoutDismissed(issues, new Set(dismissed)));
}

/** The dialog lists the reasons itself; this line only says what the two buttons do. */
export function exportGateCopy(readiness: Readiness): string {
  if (!readiness.needsAttention) return "The plan looks clear.";
  return "Fix it with AI, or export anyway: the drawings will say why they aren't ready to build from.";
}

export async function runStudioExport(kind: StudioExportKind, checked?: StudioExportSnapshot): Promise<{ notice?: string }> {
  const state = checked ?? await prepareStudioExport();
  const model = state.model;
  const { files } = platform();

  if (kind === "print") {
    await deliverPrintSheet(state.model, {
      priceOverrides: state.priceOverrides,
      contingencyPct: state.contingencyPct,
    });
    return {};
  }

  if (kind === "hearth") {
    await files.shareCopy(model);
    return {};
  }

  if ((kind === "freecad" || kind === "revit") && files.sendToProgram) {
    await files.sendToProgram(kind, model);
    return { notice: sendReadyNotice(kind) };
  }

  await downloadDelivery({
    kind, model, activeLevelId: state.activeLevelId,
    editor: { priceOverrides: state.priceOverrides, contingencyPct: state.contingencyPct },
  });
  return kind === "freecad" || kind === "revit" ? { notice: sendReadyNotice(kind) } : {};
}
