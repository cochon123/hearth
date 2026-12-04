"use client";

import { useMemo } from "react";
import { useEditorSession } from "@/editor/session-context";
import { houseCurrency } from "@/core/model/settings";
import { formatMoney, priceBuildSheet } from "@/systems/build-sheet/aggregate";

export function BuildSheetSummary() {
  const { quantities, priceOverrides, contingencyPct, model } = useEditorSession();
  const currency = houseCurrency(model.settings);
  const rollup = useMemo(
    () => priceBuildSheet(quantities, priceOverrides ?? {}, contingencyPct ?? 10, { currency }),
    [quantities, priceOverrides, contingencyPct, currency],
  );
  if (quantities.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Draw walls or seed a system to see quantities. The full sheet opens in the centre when this
        system is active.
      </p>
    );
  }
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        The priced rollup is in the centre. Unit costs can be overridden there; this house totals{" "}
        <span className="font-mono text-accent">{formatMoney(rollup.grandTotal, rollup.currency)}</span> including{" "}
        {rollup.contingencyPct}% contingency.
      </p>
      <ul className="grid gap-1 text-sm">
        {rollup.systems.map((s) => (
          <li key={s.systemId} className="flex justify-between gap-3">
            <span className="text-muted-foreground">{s.label}</span>
            <span className="font-mono tabular-nums">{formatMoney(s.total, rollup.currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
