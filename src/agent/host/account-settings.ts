import type { HearthAccountSettings, StudioPartnerInfo } from "@/desktop/bridge";
import { isStudioProvider } from "@/agent/providers";
import { readAccountPolicy, writeAccountPolicy, type CodexAccountMode } from "./codex-home";
import { accountSnapshot, type StudioPartnerStatus } from "./studio-providers";

function partnerToInfo(partner: StudioPartnerStatus): StudioPartnerInfo {
  return {
    id: partner.id,
    label: partner.label,
    installed: partner.installed,
    authenticated: partner.authenticated,
    canDesign: true,
  };
}

export async function toAccountSettings(): Promise<HearthAccountSettings> {
  const snap = await accountSnapshot();
  return {
    mode: snap.mode,
    provider: snap.provider,
    selected: snap.selected,
    partners: snap.partners.map(partnerToInfo),
  };
}

export async function applyAccountSettings(next: {
  mode?: CodexAccountMode;
  provider?: string;
}): Promise<HearthAccountSettings> {
  const current = readAccountPolicy();
  const mode = next.mode === "hearth" || next.mode === "machine" ? next.mode : current.mode;
  const providerRaw = next.provider ?? current.provider ?? "auto";
  const provider = providerRaw === "auto" || isStudioProvider(providerRaw) ? providerRaw : current.provider;
  writeAccountPolicy({ mode, provider });
  return toAccountSettings();
}

export async function statusFromAccount(): Promise<{
  installed: boolean;
  authenticated: boolean;
  authMethod: "chatgpt" | "api-key" | "none";
  partner?: string;
  partnerLabel?: string;
  message?: string;
}> {
  const snap = await accountSnapshot();
  const selected =
    snap.partners.find((p) => p.id === snap.selected) ??
    snap.partners.find((p) => p.authenticated) ??
    snap.partners.find((p) => p.id === "codex");
  return {
    installed: Boolean(selected?.installed),
    authenticated: Boolean(selected?.authenticated),
    authMethod: selected?.authenticated ? "chatgpt" : "none",
    partner: selected?.id,
    partnerLabel: selected?.label,
    message: selected?.message,
  };
}
