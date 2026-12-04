"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Boxes,
  Building2,
  ChevronDown,
  Download,
  DraftingCompass,
  FileSpreadsheet,
  Printer,
  Ruler,
  Share2,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAgentChrome } from "@/editor/chat/AgentSession";
import { readinessPrompt, type Readiness } from "@/core/readiness";
import { analysisIsCurrent, useEditorStore } from "@/editor/store";
import { useActions } from "@/shell/LayoutProvider";
import { shell } from "@hearth/words";
import { useWords } from "@/words/use-words";
import { houseCurrency } from "@/core/model/settings";
import { formatMoney, priceBuildSheet } from "@/systems/build-sheet/aggregate";
import { systemsSorted } from "@/systems/registry";
import {
  exportGate,
  exportGateCopy,
  prepareStudioExport,
  runStudioExport,
  STUDIO_EXPORT_OPTIONS,
  type StudioExportKind,
  type StudioExportSnapshot,
} from "@/editor/studio-export";

const DELIVER_ICONS: Record<StudioExportKind, LucideIcon> = {
  hearth: Share2,
  svg: DraftingCompass,
  dxf: Ruler,
  csv: FileSpreadsheet,
  print: Printer,
  freecad: Boxes,
  revit: Building2,
};

/** `labelled` prints "Deliver" on its button (a phone has no tooltips); `extra` are more rows at the top of its menu. */
export function ExportControl({ labelled = false, extra }: { labelled?: boolean; extra?: ReactNode }) {
  const houseId = useEditorStore((s) => s.model.id);
  // Pending exports belong to the house that requested them. A house switch
  // cancels the request while the design pass can continue in the background.
  return <HouseExportControl key={houseId} labelled={labelled} extra={extra} />;
}

/** Words for a failure, read when it happens (in callbacks that outlive a render). */
function failedWords(): string {
  return shell.t("deliver.failed");
}

function checkFailedWords(): string {
  return shell.t("deliver.checkFailed");
}

/** Same reasons, same answer: once someone exports anyway, the same reasons do not ask again. */
function gateKey(readiness: Readiness): string {
  return readiness.reasons
    .filter((r) => r.kind !== "review")
    .map((r) => `${r.code}:${r.title}`)
    .join("|");
}

/** The gate for the house as it is now, after any running plan check finishes. */
async function currentGate() {
  const snapshot = await prepareStudioExport();
  return { gate: exportGate(snapshot.model, snapshot.issues, snapshot.dismissedIssueKeys), snapshot };
}

function HouseExportControl({ labelled, extra }: { labelled: boolean; extra?: ReactNode }) {
  const houseId = useEditorStore((s) => s.model.id);
  const actions = useActions();
  const w = useWords();
  const quantities = useEditorStore((s) => s.quantities);
  const priceOverrides = useEditorStore((s) => s.priceOverrides);
  const contingencyPct = useEditorStore((s) => s.contingencyPct);
  const currency = useEditorStore((s) => houseCurrency(s.model.settings));
  const drawing = useEditorStore((s) => s.drawing);
  const counting = useEditorStore((s) => !analysisIsCurrent(s));
  const countFailed = useEditorStore((s) => Boolean(s.derivedError));
  const expandIssues = useEditorStore((s) => s.expandIssues);
  const chrome = useAgentChrome();
  const modules = systemsSorted();
  const rollup = useMemo(
    () =>
      priceBuildSheet(quantities, priceOverrides, contingencyPct, {
        labels: Object.fromEntries(modules.map((m) => [m.id, m.label])),
        systemOrder: modules.map((m) => m.id),
        currency,
      }),
    [quantities, priceOverrides, contingencyPct, modules, currency],
  );
  const cost = formatMoney(rollup.grandTotal, rollup.currency);

  const [pendingKind, setPendingKind] = useState<StudioExportKind | null>(null);
  const [gateOpen, setGateOpen] = useState(false);
  const [fixing, setFixing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [settleNonce, setSettleNonce] = useState(0);
  // The dialog shows the gate it was opened for, computed from a finished
  // plan check of that revision, never a check still in progress.
  const [gate, setGate] = useState<Readiness | null>(null);
  const [gateSnapshot, setGateSnapshot] = useState<StudioExportSnapshot | null>(null);
  const [checking, setChecking] = useState(false);
  const checkRequest = useRef(0);
  const attention = gate?.reasons.filter((r) => r.kind !== "review") ?? [];
  const sawWorking = useRef(false);
  const exportedFor = useRef<StudioExportKind | null>(null);
  const acknowledged = useRef<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      checkRequest.current += 1;
    };
  }, []);

  const ownsRequest = useCallback((request: number) => mounted.current && checkRequest.current === request && useEditorStore.getState().model.id === houseId, [houseId]);
  const checkedGate = useCallback(async (request: number) => {
    while (ownsRequest(request)) {
      const result = await currentGate();
      if (!ownsRequest(request)) return;
      if (result.snapshot.model === useEditorStore.getState().model) return result;
    }
  }, [ownsRequest]);

  const busy = drawing || chrome.running;

  useEffect(() => {
    if (!fixing) {
      sawWorking.current = false;
      return;
    }
    if (busy) sawWorking.current = true;
  }, [busy, fixing]);

  const deliver = useCallback((kind: StudioExportKind, snapshot: StudioExportSnapshot) => {
    void runStudioExport(kind, snapshot)
      .then((result) => {
        if (mounted.current && result.notice) setNotice(result.notice);
      })
      .catch((err: unknown) => {
        if (!mounted.current) return;
        exportedFor.current = null;
        setNotice(err instanceof Error ? err.message : failedWords());
      });
  }, [setNotice]);

  useEffect(() => {
    if (!pendingKind || !fixing) return;
    if (busy || !sawWorking.current) return;
    if (exportedFor.current === pendingKind) return;
    const kind = pendingKind;
    exportedFor.current = kind;
    let cancelled = false;
    let settled = false;
    const request = checkRequest.current;
    const finish = () => {
      void checkedGate(request).then(
        (result) => {
          if (cancelled || !result) return;
          const { gate: now, snapshot } = result;
          settled = true;
          if (now.needsAttention) {
            exportedFor.current = null;
            setFixing(false);
            setGate(now);
            setGateSnapshot(snapshot);
            // The user may have closed the dialog to keep designing; bring what is left back.
            setGateOpen(true);
            return;
          }
          setPendingKind(null);
          setFixing(false);
          setGateOpen(false);
          setGate(null);
          deliver(kind, snapshot);
        },
        (err: unknown) => {
          if (cancelled || !ownsRequest(request)) return;
          settled = true;
          exportedFor.current = null;
          setFixing(false);
          setNotice(err instanceof Error ? err.message : checkFailedWords());
        },
      );
    };
    // A superseded check must not leave this export marked as already handled.
    const release = () => {
      cancelled = true;
      if (!settled && exportedFor.current === kind) exportedFor.current = null;
    };
    if (typeof requestIdleCallback === "function") {
      const idle = requestIdleCallback(finish, { timeout: 800 });
      return () => {
        cancelIdleCallback(idle);
        release();
      };
    }
    const timer = window.setTimeout(finish, 0);
    return () => {
      window.clearTimeout(timer);
      release();
    };
  }, [busy, fixing, pendingKind, settleNonce, checkedGate, deliver, ownsRequest]);

  const choose = (kind: StudioExportKind) => {
    exportedFor.current = null;
    const request = ++checkRequest.current;
    // Most checks are already done; only a slow one shows the waiting dialog.
    const slow = window.setTimeout(() => {
      if (ownsRequest(request)) setChecking(true);
    }, 150);
    void checkedGate(request)
      .then((result) => {
        if (!result) return;
        const { gate: now, snapshot } = result;
        setChecking(false);
        if (now.needsAttention && gateKey(now) !== acknowledged.current) {
          setGate(now);
          setGateSnapshot(snapshot);
          setPendingKind(kind);
          setFixing(false);
          sawWorking.current = false;
          setGateOpen(true);
          if (now.reasons.some((r) => r.code === "problems")) expandIssues();
          return;
        }
        deliver(kind, snapshot);
      })
      .catch((err: unknown) => {
        if (!ownsRequest(request)) return;
        setChecking(false);
        setNotice(err instanceof Error ? err.message : checkFailedWords());
      })
      .finally(() => window.clearTimeout(slow));
  };

  const cancelCheck = () => {
    checkRequest.current += 1;
    setChecking(false);
  };

  const exportAnyway = () => {
    const kind = pendingKind;
    if (!kind) return;
    if (!gateSnapshot || gateSnapshot.model !== useEditorStore.getState().model) {
      setGateOpen(false);
      setFixing(false);
      choose(kind);
      return;
    }
    if (gate) acknowledged.current = gateKey(gate);
    exportedFor.current = kind;
    setPendingKind(null);
    setFixing(false);
    setGateOpen(false);
    setGate(null);
    sawWorking.current = false;
    deliver(kind, gateSnapshot);
  };

  const fixWithAi = () => {
    if (!chrome.agent.connected) {
      chrome.agent.login();
      return;
    }
    exportedFor.current = null;
    setFixing(true);
    sawWorking.current = false;
    expandIssues();
    const request = ++checkRequest.current;
    void checkedGate(request)
      .then(async (result) => {
        if (!result) return;
        await chrome.send([{ type: "text", text: readinessPrompt(result.gate, result.snapshot.issues) }]);
        if (!ownsRequest(request)) return;
        window.setTimeout(() => {
          if (!ownsRequest(request) || sawWorking.current) return;
          sawWorking.current = true;
          setSettleNonce((n) => n + 1);
        }, 120);
      })
      .catch(() => {
        if (ownsRequest(request)) setFixing(false);
      });
  };

  const closeGate = (open: boolean) => {
    if (open) {
      setGateOpen(true);
      return;
    }
    setGateOpen(false);
    if (fixing) return;
    setGate(null);
    setPendingKind(null);
    setFixing(false);
    sawWorking.current = false;
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {labelled ? (
            <Button variant="ghost" size="sm" data-hearth-deliver data-hearth-export label={w.t("shell:deliver.label")} title={w.t("shell:deliver.label")}>
              <Download className="max-[379px]:hidden" />
              {w.t("shell:deliver.label")}
              <ChevronDown className="opacity-60 max-[429px]:hidden" />
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="icon-sm"
              data-hearth-deliver
              data-hearth-export
              label={w.t("shell:deliver.label")}
              title={w.t("shell:deliver.label")}
            >
              <Download />
            </Button>
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64" data-hearth-export-menu>
          {extra ? (
            <>
              {extra}
              <DropdownMenuSeparator />
            </>
          ) : null}
          <DropdownMenuLabel>{countFailed ? w.t("shell:deliver.materialsUnavailable") : counting ? w.t("shell:deliver.counting") : w.t("shell:deliver.about", { cost })}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {STUDIO_EXPORT_OPTIONS.filter((row) => actions.has(`export.${row.kind}` as const)).map((row) => {
            const Icon = DELIVER_ICONS[row.kind];
            return (
              <DropdownMenuItem key={row.kind} onClick={() => choose(row.kind)}>
                <Icon />
                {row.label}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={gateOpen} onOpenChange={closeGate}>
        <DialogContent data-hearth-export-gate>
          <DialogHeader>
            <DialogTitle>{fixing ? w.t("shell:deliver.working") : w.t("shell:deliver.notReady")}</DialogTitle>
            <DialogDescription>
              {fixing
                ? w.t("shell:deliver.workingDetail")
                : gate
                  ? exportGateCopy(gate)
                  : ""}
            </DialogDescription>
          </DialogHeader>
          {!fixing && attention.length > 0 && (
            <ul className="flex flex-col gap-2 text-sm" data-hearth-export-reasons>
              {attention.map((reason) => (
                <li key={reason.code} className="flex gap-2">
                  <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-destructive" />
                  <span>
                    <span className="font-medium">{reason.title}</span>
                    <span className="text-muted-foreground"> {reason.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <DialogFooter>
            {fixing ? (
              <>
                <Button type="button" variant="ghost" onClick={() => closeGate(false)}>
                  {w.t("shell:deliver.keepDesigning")}
                </Button>
                <Button type="button" variant="outline" onClick={exportAnyway}>
                  {w.t("shell:deliver.exportAnyway")}
                </Button>
              </>
            ) : (
              <>
                <Button type="button" variant="outline" onClick={exportAnyway}>
                  {w.t("shell:deliver.exportAnyway")}
                </Button>
                <Button type="button" onClick={fixWithAi}>
                  {w.t("shell:deliver.fixWithAi")}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={checking} onOpenChange={(open) => !open && cancelCheck()}>
        <DialogContent data-hearth-export-checking>
          <DialogHeader>
            <DialogTitle>{w.t("shell:deliver.checking")}</DialogTitle>
            <DialogDescription>{w.t("shell:deliver.checkingDetail")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={cancelCheck}>
              {w.t("shell:dialog.cancel")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={notice !== null} onOpenChange={() => setNotice(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{w.t("shell:deliver.notice")}</DialogTitle>
            <DialogDescription>{notice}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setNotice(null)}>
              {w.t("shell:dialog.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
