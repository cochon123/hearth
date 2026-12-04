"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEditorSession } from "@/editor/session-context";
import { analysisIsCurrent, useEditorStore } from "@/editor/store";
import { formatQuantity } from "@/core/geometry/units";
import { houseCurrency, houseUnits, type DisplayUnits } from "@/core/model/settings";
import { sortedLevels } from "@/core/model/types";
import { systemAccent } from "@/systems/accents";
import { systemsSorted } from "@/systems/registry";
import {
  formatMoney,
  formatMoneyPrecise,
  priceBuildSheet,
  type BuildSheetRollup,
  type PricedLine,
} from "@/systems/build-sheet/aggregate";
import { cn } from "@/lib/cn";

/** A category key such as "hvac.thermostat" in words: "thermostat". */
function categoryWords(kind: string): string {
  return (kind.split(".").at(-1) ?? kind).replace(/[-_]+/g, " ");
}

function sharePct(part: number, whole: number): string {
  if (whole <= 0) return "0%";
  const pct = (part / whole) * 100;
  return pct > 0 && pct < 1 ? "<1%" : `${Math.round(pct)}%`;
}

/** Where the money goes: one bar split by kind of work, each in its colour on the plan. */
function CostSplit({ rollup }: { rollup: BuildSheetRollup }) {
  const parts = rollup.systems.filter((s) => s.total > 0);
  const whole = parts.reduce((sum, s) => sum + s.total, 0);
  if (parts.length === 0) return null;
  return (
    <div className="grid min-w-0 gap-3" data-hearth-cost-split>
      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
        {parts.map((s) => (
          <span
            key={s.systemId}
            className="h-full min-w-0.5 first:rounded-l-full last:rounded-r-full"
            style={{ flexGrow: s.total, flexBasis: 0, background: systemAccent(s.systemId) }}
          />
        ))}
      </div>
      <ul className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-xs @lg/sheet:grid-cols-2">
        {parts.map((s) => (
          <li key={s.systemId} className="flex min-w-0 items-center gap-2">
            <span className="size-2 shrink-0 rounded-full" style={{ background: systemAccent(s.systemId) }} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-muted-foreground">{s.label}</span>
            <span className="tabular-nums text-foreground/90">{formatMoney(s.total, rollup.currency)}</span>
            <span className="w-9 text-right tabular-nums text-muted-foreground/80">{sharePct(s.total, whole)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FilterSelect({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  options: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(v)}>
      <SelectTrigger size="sm" aria-label={label} className="min-w-32 bg-background/40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function BuildSheetView({ printable = false }: { printable?: boolean }) {
  const { quantities, model, priceOverrides, setPriceOverride, contingencyPct, setContingencyPct } =
    useEditorSession();
  const modules = systemsSorted();
  const labels = useMemo(
    () => Object.fromEntries(modules.map((m) => [m.id, m.label])),
    [modules],
  );
  const order = useMemo(() => modules.map((m) => m.id), [modules]);
  const counting = useEditorStore((s) => !analysisIsCurrent(s)) && !printable;
  const countFailed = useEditorStore((s) => Boolean(s.derivedError)) && !printable;
  const currency = houseCurrency(model.settings);

  const [query, setQuery] = useState("");
  const [systemFilter, setSystemFilter] = useState<string>("all");
  const [levelFilter, setLevelFilter] = useState<string>("all");

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return quantities.filter((line) => {
      if (systemFilter !== "all" && line.systemId !== systemFilter) return false;
      if (levelFilter !== "all") {
        const hit = line.elementIds.some((id) => model.elements[id]?.levelId === levelFilter);
        if (!hit) return false;
      }
      if (q && !`${line.label} ${line.kind} ${line.systemId}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [quantities, query, systemFilter, levelFilter, model.elements]);

  const rollup = useMemo(
    () => priceBuildSheet(visible, priceOverrides, contingencyPct, { labels, systemOrder: order, currency }),
    [visible, priceOverrides, contingencyPct, labels, order, currency],
  );
  const houseRollup = useMemo(
    () => priceBuildSheet(quantities, priceOverrides, contingencyPct, { labels, systemOrder: order, currency }),
    [quantities, priceOverrides, contingencyPct, labels, order, currency],
  );

  const levels = sortedLevels(model);
  const systemsWithQty = [...new Set(quantities.map((l) => l.systemId))];
  const displayUnits = houseUnits(model.settings);
  const filtered = visible.length !== quantities.length;

  if (quantities.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-8">
        <div className="max-w-md grid gap-3 text-center">
          <p className="text-micro tracking-[0.22em] text-accent uppercase">Build sheet</p>
          {counting ? (
            <h2 className="font-heading text-xl text-foreground">{countFailed ? "Materials unavailable" : "Counting materials…"}</h2>
          ) : (
            <>
              <h2 className="font-heading text-xl text-foreground">No quantities yet</h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                Draw walls or seed a system to see quantities. The sheet rolls up every registered system
                into a priced bill of materials.
              </p>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={cn("@container/sheet flex h-full min-h-0 flex-col bg-background", printable && "bg-white text-zinc-900")} data-hearth-build-sheet>
      {counting && (
        <p role="status" className="border-b border-border/70 px-6 py-2.5 text-sm text-muted-foreground">
          {countFailed ? "Could not update materials. Showing the previous estimate." : "Counting materials… Showing the previous estimate."}
        </p>
      )}
      <div className="hearth-overlay-scroll min-h-0 flex-1 overflow-auto">
        {/* The total and the filters scroll away, so a short window keeps its rows. */}
        <header className="grid gap-x-10 gap-y-5 border-b border-border/70 px-6 pt-5 pb-5 @2xl/sheet:grid-cols-[minmax(0,auto)_minmax(16rem,1fr)] @2xl/sheet:items-end">
          <div className="min-w-0">
            <p className="text-micro font-medium tracking-[0.2em] text-muted-foreground uppercase">Build sheet</p>
            <h2 className="truncate font-heading text-lg text-foreground">{model.name}</h2>
            <p className="mt-4 text-xs text-muted-foreground">{counting ? "Previous estimate" : "Grand total"}</p>
            <p className="font-heading text-3xl font-semibold tracking-tight tabular-nums text-foreground">
              {formatMoney(houseRollup.grandTotal, houseRollup.currency)}
            </p>
            <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
              {formatMoney(houseRollup.subtotal, houseRollup.currency)} plus {houseRollup.contingencyPct}% for the unexpected
            </p>
          </div>
          <CostSplit rollup={houseRollup} />
        </header>
        {printable ? null : (
          <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-6 py-2.5">
            <div className="relative w-full max-w-60">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search items"
                aria-label="Search items"
                className="h-7 bg-background/40 pl-8 text-sm"
              />
            </div>
            <FilterSelect
              value={systemFilter}
              onChange={setSystemFilter}
              label="Kind of work"
              options={[{ value: "all", label: "All work" }, ...systemsWithQty.map((id) => ({ value: id, label: labels[id] ?? id }))]}
            />
            <FilterSelect
              value={levelFilter}
              onChange={setLevelFilter}
              label="Floor"
              options={[{ value: "all", label: "All floors" }, ...levels.map((l) => ({ value: l.id, label: l.name }))]}
            />
            <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
              Contingency
              <span className="relative">
                <Input
                  type="number"
                  min={0}
                  max={50}
                  step={1}
                  value={contingencyPct}
                  onChange={(e) => setContingencyPct(Number(e.target.value))}
                  className="h-7 w-16 bg-background/40 pr-6 text-right tabular-nums"
                />
                <span className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground">%</span>
              </span>
            </label>
          </div>
        )}
        <table className="w-full min-w-[34rem] border-collapse text-sm">
          <thead className="sticky top-0 z-10 bg-background shadow-[inset_0_-1px_0_var(--border)]">
            <tr className="text-micro tracking-[0.14em] text-muted-foreground uppercase">
              <th className="py-2 pr-3 pl-6 text-left font-medium">Item</th>
              <th className="px-3 py-2 text-right font-medium">Quantity</th>
              {/* Lines up with the price inside its field. */}
              <th className="py-2 pr-5.5 pl-3 text-right font-medium">Unit cost</th>
              <th className="py-2 pr-6 pl-3 text-right font-medium">Total</th>
            </tr>
          </thead>
          <tbody>
            {rollup.systems.map((sys) => (
              <SystemBlock
                key={sys.systemId}
                sys={sys}
                setPriceOverride={setPriceOverride}
                printable={printable}
                displayUnits={displayUnits}
                currency={rollup.currency}
              />
            ))}
            {rollup.systems.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-6 py-10 text-center text-sm text-muted-foreground">
                  Nothing matches. Try another word, kind of work or floor.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <footer className="grid gap-1 border-t border-border/80 bg-card px-6 py-3 text-sm" data-hearth-build-sheet-totals>
        <div className="flex items-baseline justify-between gap-4 text-muted-foreground">
          <span>{filtered ? "Subtotal of the items shown" : "Subtotal"}</span>
          <span className="tabular-nums text-foreground/90">{formatMoney(rollup.subtotal, rollup.currency)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-4 text-muted-foreground">
          <span>Contingency ({rollup.contingencyPct}%)</span>
          <span className="tabular-nums text-foreground/90">{formatMoney(rollup.contingency, rollup.currency)}</span>
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-border/60 pt-2">
          <span className="font-medium text-foreground">Grand total</span>
          <span className="text-base font-semibold tabular-nums text-foreground">
            {formatMoney(rollup.grandTotal, rollup.currency)}
          </span>
        </div>
      </footer>
    </div>
  );
}

function SystemBlock({
  sys,
  setPriceOverride,
  printable,
  displayUnits,
  currency,
}: {
  sys: BuildSheetRollup["systems"][number];
  setPriceOverride: (id: string, n: number | null) => void;
  printable: boolean;
  displayUnits: DisplayUnits;
  currency: string;
}) {
  return (
    <>
      <tr className="border-t border-border/80 bg-foreground/[0.025]">
        <td className="py-2.5 pr-3 pl-6 font-medium text-foreground" colSpan={3}>
          <span className="inline-flex items-center gap-2">
            <span className="size-2 rounded-full" style={{ background: systemAccent(sys.systemId) }} aria-hidden />
            {sys.label}
          </span>
        </td>
        <td className="py-2.5 pr-6 pl-3 text-right font-medium tabular-nums">{formatMoney(sys.total, currency)}</td>
      </tr>
      {sys.categories.map((cat) => (
        <CategoryRows
          key={cat.kind}
          kind={cat.kind}
          lines={cat.lines}
          setPriceOverride={setPriceOverride}
          printable={printable}
          displayUnits={displayUnits}
          currency={currency}
        />
      ))}
    </>
  );
}

function CategoryRows({
  kind,
  lines,
  setPriceOverride,
  printable,
  displayUnits,
  currency,
}: {
  kind: string;
  lines: PricedLine[];
  setPriceOverride: (id: string, n: number | null) => void;
  printable: boolean;
  displayUnits: DisplayUnits;
  currency: string;
}) {
  return (
    <>
      <tr>
        <td className="pt-3 pr-3 pb-1 pl-6 text-micro tracking-[0.14em] text-muted-foreground/80 uppercase" colSpan={4}>
          {categoryWords(kind)}
        </td>
      </tr>
      {lines.map((p) => {
        const qty = formatQuantity(p.line.quantity, p.line.unit, displayUnits);
        return (
          <tr
            key={p.line.id}
            className="group/line transition-colors duration-(--duration-quick) ease-out hover:bg-foreground/[0.03]"
          >
            <td className="py-1.5 pr-3 pl-6">
              <span className="text-foreground/90">{p.line.label}</span>
              {p.overridden ? <span className="ml-2 text-micro tracking-wide text-accent">Your price</span> : null}
            </td>
            <td className="px-3 py-1.5 text-right whitespace-nowrap tabular-nums">
              {qty.value}
              {qty.unit ? <span className="ml-1 text-muted-foreground">{qty.unit}</span> : null}
            </td>
            <td className="px-3 py-1 text-right">
              {p.reference ? (
                <span className="text-xs text-muted-foreground">Included above</span>
              ) : printable ? (
                <span className="tabular-nums">{formatMoneyPrecise(p.unitCost, currency)}</span>
              ) : (
                  <Input
                    type="number"
                    min={0}
                    step={1}
                    value={p.unitCost}
                    aria-label={`Unit cost of ${p.line.label}`}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setPriceOverride(p.line.id, Number.isFinite(n) ? n : null);
                    }}
                    className="ml-auto h-7 w-24 border-transparent bg-transparent text-right tabular-nums shadow-none group-hover/line:border-input hover:border-input focus-visible:border-ring dark:bg-transparent dark:group-hover/line:bg-input/30 dark:focus-visible:bg-input/30"
                  />
              )}
            </td>
            <td className="py-1.5 pr-6 pl-3 text-right tabular-nums">
              {p.reference ? <span className="text-muted-foreground">—</span> : formatMoney(p.total, currency)}
            </td>
          </tr>
        );
      })}
    </>
  );
}
