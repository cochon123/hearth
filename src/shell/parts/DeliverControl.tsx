import { FileText } from "lucide-react";
import { useMemo } from "react";
import { Button } from "@/components/ui/button";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { houseCurrency } from "@/core/model/settings";
import { ExportControl } from "@/editor/panels/ExportControl";
import { analysisIsCurrent, useEditorStore } from "@/editor/store";
import { cn } from "@/lib/cn";
import { formatMoney, priceBuildSheet } from "@/systems/build-sheet/aggregate";
import { systemsSorted } from "@/systems/registry";
import { useWords } from "@/words/use-words";

/** The studio's main action on the bar: the deliver menu, and the build sheet with its price beside it (in the menu on a phone, where the bar has no room for both). */
export function DeliverControl({ narrow }: { narrow: boolean }) {
  const activeSystemId = useEditorStore((s) => s.activeSystemId);
  const setSystem = useEditorStore((s) => s.setSystem);
  const quantities = useEditorStore((s) => s.quantities);
  const counting = useEditorStore((s) => !analysisIsCurrent(s));
  const countFailed = useEditorStore((s) => Boolean(s.derivedError));
  const priceOverrides = useEditorStore((s) => s.priceOverrides);
  const contingencyPct = useEditorStore((s) => s.contingencyPct);
  const currency = useEditorStore((s) => houseCurrency(s.model.settings));
  const w = useWords();

  const modules = useMemo(() => systemsSorted(), []);
  const rollup = useMemo(
    () =>
      priceBuildSheet(quantities, priceOverrides, contingencyPct, {
        labels: Object.fromEntries(modules.map((m) => [m.id, m.label])),
        systemOrder: modules.map((m) => m.id),
        currency,
      }),
    [quantities, priceOverrides, contingencyPct, modules, currency],
  );
  // A large house opens before its takeoff is counted: never show that as a price.
  const cost = countFailed ? w.t("shell:topBar.materialsUnavailable") : counting ? w.t("shell:topBar.counting") : formatMoney(rollup.grandTotal, rollup.currency);
  const sheetOpen = activeSystemId === "build-sheet";

  // (the store remembers the system the sheet was opened from, so the way back survives this control being drawn again: a phone's bar and a wide one are two controls)
  const toggleSheet = () => {
    if (!sheetOpen) return setSystem("build-sheet");
    const back = useEditorStore.getState().lastPlanSystemId;
    setSystem(back && back !== "build-sheet" ? back : "architecture");
  };

  if (narrow) {
    return (
      <ExportControl
        labelled
        extra={
          <DropdownMenuItem onClick={toggleSheet} data-hearth-price={sheetOpen ? "on" : "off"} aria-label={sheetOpen ? w.t("shell:topBar.sheetOn", { cost }) : w.t("shell:topBar.sheetOff", { cost })}>
            <FileText />
            {sheetOpen ? w.t("shell:topBar.backToPlan") : w.t("shell:topBar.buildSheet")}
          </DropdownMenuItem>
        }
      />
    );
  }

  return (
    <>
      <ExportControl />
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={toggleSheet}
            aria-pressed={sheetOpen}
            data-hearth-price={sheetOpen ? "on" : "off"}
            title={sheetOpen ? w.t("shell:topBar.backToPlan") : w.t("shell:topBar.openSheet")}
            label={sheetOpen ? w.t("shell:topBar.sheetOn", { cost }) : w.t("shell:topBar.sheetOff", { cost })}
            words={w.t("shell:topBar.buildSheet")}
            className={cn(sheetOpen && "bg-select text-select-foreground hover:bg-select hover:text-select-foreground dark:hover:bg-select dark:hover:text-select-foreground")}
          >
            <FileText />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>{sheetOpen ? w.t("shell:topBar.backToPlan") : w.t("shell:topBar.sheetTip", { cost })}</TooltipContent>
      </Tooltip>
    </>
  );
}
