"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { describeCodex, fetchDaemonCodexStatus } from "@/editor/experience/codex";
import { useWords } from "@/words/use-words";
import { capturePairingTokenFromUrl, loadDaemonToken } from "./daemon-token";

/**
 * Shown in a browser while no AI answers through Hearth on this computer. The desktop app shows no link and no code, so this says only what is true, and checks only when this tab already holds a way through.
 */
export function DaemonPairing({
  onPaired,
}: {
  onPaired?: (authenticated: boolean) => void;
}) {
  const [token] = useState(() => capturePairingTokenFromUrl() || loadDaemonToken());
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const w = useWords();
  const held = token.trim();

  const check = async () => {
    if (!held) return;
    setBusy(true);
    setStatus("");
    try {
      const probe = await fetchDaemonCodexStatus(held);
      setStatus(describeCodex(probe));
      onPaired?.(probe.authenticated);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-3 rounded-xl border border-border/80 bg-card px-4 py-3">
      <p className="text-xs leading-relaxed text-muted-foreground">{w.t("shell:onboarding.needsPairing")}</p>
      {held ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" onClick={() => void check()} disabled={busy}>
            {busy ? w.t("shell:onboarding.link.checking") : w.t("shell:onboarding.refresh")}
          </Button>
        </div>
      ) : null}
      {status ? <p className="text-xs leading-relaxed text-foreground/80">{status}</p> : null}
    </div>
  );
}
