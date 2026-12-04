import fs from "node:fs";
import path from "node:path";
import type { AgentCommand, AgentEvent, AgentSettings, HearthModelInfo } from "@/agent/contracts";
import {
  STUDIO_PROVIDER_IDS,
  PROVIDER_LABELS,
  parseProviderModel,
  providerModelId,
  resolveStudioModel,
  impliedPartner,
  type HearthProviderInfo,
  type StudioProviderId,
} from "@/agent/providers";
import { detectStudioPartners, findStudioPartners, probeClaudeVersion, resolvePartnerBinary, type StudioPartnerStatus } from "./studio-providers";
import { discoverAcpModels, mergePartnerCatalog } from "./acp-design-adapter";
import { spawnPartnerLogin } from "./cli-design-adapter";
import {
  BUNDLED_MODEL_MANIFEST,
  compareSemver,
  type ManifestCompatibility,
  type ManifestProviderCatalog,
  type ModelManifestData,
} from "./model-manifest";

/** How long after a failed read of Claude's version it is read again. */
const CLAUDE_PROBE_RETRY_MS = 60_000;



export function explicitPartnerForModel(model: string): Exclude<StudioProviderId, "codex"> | undefined {
  const parsed = parseProviderModel(model);
  if (model.includes("::") && parsed.provider !== "codex") return parsed.provider;
  const implied = impliedPartner(model);
  return implied && implied !== "codex" ? implied : undefined;
}

function supportsClaudeVersion(compatibility: ManifestCompatibility | undefined, version: string | undefined): boolean {
  if (!compatibility?.minVersion && !compatibility?.maxVersionExclusive) return true;
  if (!version) return false;
  if (compatibility.minVersion && compareSemver(version, compatibility.minVersion) < 0) return false;
  return !(compatibility.maxVersionExclusive && compareSemver(version, compatibility.maxVersionExclusive) >= 0);
}

/**
 * Which of the manifest's Claude models to offer for the Claude Code on this computer, in manifest order, and whether to say something.
 *  - `version: null`: Claude isn't installed, so nothing is gated (the whole list shows as unavailable).
 *  - a version: the models it can run. Where it can run no current model, the newest it can run are offered all the same (an older one is
 *    not hidden as "legacy" then); where it can run none at all, the current list is offered with a note to update Claude Code.
 *  - `undefined`: the version could not be read. The current list is offered, with a note.
 * The list is never empty for an installed Claude.
 */
function claudeCatalogChoice(manifest: ModelManifestData, version: string | undefined | null): { models: ManifestProviderCatalog["models"]; promote: boolean; note?: string } {
  const catalog = manifest.providers?.claudeAgent ?? BUNDLED_MODEL_MANIFEST.providers?.claudeAgent;
  if (!catalog) return { models: [], promote: false };
  if (version === null) return { models: catalog.models, promote: false };
  const current = catalog.models.filter((model) => model.status === "current");
  if (version === undefined) {
    return { models: current.length > 0 ? current : catalog.models, promote: false, note: "Hearth could not tell which version of Claude Code is installed. If a model does not work, update Claude Code." };
  }
  const supported = catalog.models.filter((model) => supportsClaudeVersion(model.adapter?.claudeCode, version));
  if (supported.some((model) => model.status === "current")) return { models: supported, promote: false };
  if (supported.length > 0) {
    return { models: supported, promote: true, note: "The Claude Code on this computer is older than the newest Claude models need. Update Claude Code to use them." };
  }
  return { models: current.length > 0 ? current : catalog.models, promote: false, note: "The Claude Code on this computer is too old for the current Claude models. Update Claude Code to use them." };
}

/** A sentence for the person about why the Claude list is what it is, or undefined where it is as it should be. */
export function claudeCatalogNote(manifest: ModelManifestData, version: string | undefined | null): string | undefined {
  return claudeCatalogChoice(manifest, version).note;
}

/** Claude's picker entries from the model manifest, in manifest order, for the Claude Code on this computer (see `claudeCatalogChoice`). */
export function claudeCatalogModels(manifest: ModelManifestData, version: string | undefined | null): HearthModelInfo[] {
  const catalog = manifest.providers?.claudeAgent ?? BUNDLED_MODEL_MANIFEST.providers?.claudeAgent;
  if (!catalog) return [];
  const { models, promote } = claudeCatalogChoice(manifest, version);
  const defaultSlug = models.some((model) => model.slug === catalog.defaults?.chat)
    ? catalog.defaults?.chat
    : models.find((model) => model.status === "current")?.slug;
  return models.map((model) => {
    const effort = (model.profile ? catalog.profiles[model.profile] : undefined)?.capabilities?.optionDescriptors
      ?.find((option) => option.id === "effort");
    // Only native reasoning values are sent to Claude; prompt recipes aren't effort values.
    const efforts = effort?.options?.map((option) => option.id).filter((id) => !["ultrathink", "ultracode"].includes(id)) ?? [];
    return { id: providerModelId("claude", model.slug), provider: "claude", displayName: model.name, description: "", efforts,
      defaultEffort: efforts.includes("medium") ? "medium" : efforts[0] ?? "", supportsImages: true, hidden: false,
      isDefault: model.slug === defaultSlug, isLegacy: model.status === "legacy" && !promote,
      ...(model.badge === "new" ? { badge: "new" as const } : {}),
    };
  });
}

/**
 * What the host knows of the design partners that is not a conversation: which are installed and signed in, which models each offers (and which of them the person's choice names), signing in, and which version
 * of Claude Code is on this computer. A conversation is its provider's adapter's (`claude-adapter.ts`, `acp-adapter.ts`), which asks this.
 */
export class ProviderController {
  private readonly providers = new Map<StudioProviderId, HearthProviderInfo>();
  private readonly catalogs = new Map<StudioProviderId, HearthModelInfo[]>();
  private readonly refreshes = new Map<StudioProviderId, Promise<void>>();
  private stopped = false;
  private claudeVersion?: { key: string; version: string | undefined; at: number };

  constructor(private readonly options: {
    scratch: () => string;
    onEvent: (event: AgentEvent) => void; onCatalogChange: () => void;
    /** Tests give their own; the product reads the copy that shipped with it. */
    manifest?: ModelManifestData;
    /** Where Claude's program is and what version it says: the machine's, unless a test gives its own. */
    claude?: { bin: () => string | undefined; version: (bin: string) => string | undefined; now?: () => number };
  }) {}

  /**
   * Re-read only when the Claude install changes, so upgrades unlock newer models without a restart. A version that was read is kept; one that
   * could not be read (the program was slow, or busy) is tried again a minute later, not kept for the whole session.
   */
  private installedClaudeVersion(): string | undefined | null {
    const bin = (this.options.claude?.bin ?? (() => resolvePartnerBinary("claude")))();
    if (!bin) return null;
    let key = bin;
    try {
      const real = fs.realpathSync(bin);
      key = `${real}:${fs.statSync(real).mtimeMs}`;
    } catch { /* keep the path-only key */ }
    const now = (this.options.claude?.now ?? Date.now)();
    const known = this.claudeVersion;
    if (!known || known.key !== key || (known.version === undefined && now - known.at >= CLAUDE_PROBE_RETRY_MS)) {
      this.claudeVersion = { key, version: (this.options.claude?.version ?? probeClaudeVersion)(bin), at: now };
    }
    return this.claudeVersion!.version;
  }

  private claudeModels(): HearthModelInfo[] {
    return claudeCatalogModels(this.options.manifest ?? BUNDLED_MODEL_MANIFEST, this.installedClaudeVersion());
  }

  private claudeNote(): string | undefined {
    return claudeCatalogNote(this.options.manifest ?? BUNDLED_MODEL_MANIFEST, this.installedClaudeVersion());
  }

  /** The partner, model and effort the person's choice names, as the catalogs know them (looking at them again where the partner is installed and its catalog was not read yet), or undefined where it names no partner. */
  async select(settings: AgentSettings): Promise<{ provider: StudioProviderId; model: string; effort?: string } | undefined> {
    // This controller only sees partner catalogs. Never let an unprefixed Codex id (for example gpt-5.6-sol) collide with Cursor's namespaced copy of the same model.
    const requestedPartner = explicitPartnerForModel(settings.model);
    if (!requestedPartner) return undefined;
    let selected = resolveStudioModel(settings.model, this.models());
    if (selected.provider === "codex" && this.providers.get(requestedPartner)?.installed) {
      await this.refresh(requestedPartner);
      selected = resolveStudioModel(settings.model, this.models());
    }
    return selected.provider === requestedPartner ? selected : undefined;
  }

  /** The model and effort the person chose, where they are Claude's. */
  async selectClaude(settings: AgentSettings): Promise<{ model: string; effort: string } | undefined> {
    const selected = await this.select(settings);
    return selected?.provider === "claude" ? { model: selected.model, effort: selected.effort ?? settings.effort } : undefined;
  }

  /** The model a partner offers by default (its own name for it), for a conversation that did not name one. */
  defaultModel(provider: StudioProviderId): string {
    const fallback = this.catalogs.get(provider)?.find((model) => model.isDefault) ?? this.catalogs.get(provider)?.[0];
    return fallback ? parseProviderModel(fallback.id).model : "default";
  }

  /** Installed partners and their catalogs, at once. Sign-in comes from `detect()`. */
  detectInstalled() {
    for (const partner of findStudioPartners()) this.notePartner(partner);
  }

  /** Looks again for every partner and checks its sign-in; can take seconds on Windows. */
  async detect() {
    this.detectInstalled();
    const partners = await detectStudioPartners();
    if (this.stopped) return;
    for (const partner of partners) this.notePartner(partner);
    this.options.onCatalogChange();
  }

  private notePartner(partner: StudioPartnerStatus) {
    if (partner.id === "codex") return;
    const previous = this.providers.get(partner.id);
    const authenticated = partner.authenticated || (partner.installed && previous?.authenticated === true);
    this.providers.set(partner.id, {
      id: partner.id, label: PROVIDER_LABELS[partner.id], installed: partner.installed, authenticated,
      status: !partner.installed ? "unavailable" : authenticated ? "ready" : "setup",
      message: !partner.installed ? `${PROVIDER_LABELS[partner.id]} is not installed on this computer.` : partner.message ?? previous?.message,
    });
    if (partner.id === "claude") {
      this.catalogs.set("claude", this.claudeModels());
      const note = partner.installed ? this.claudeNote() : undefined;
      if (note) this.providers.set("claude", { ...this.providers.get("claude")!, message: note });
    }
    else if (!this.catalogs.has(partner.id)) this.catalogs.set(partner.id, this.initialModels(partner.id));
  }

  /** Fetch catalogs for signed-in ACP partners. Never a login side effect. */
  refreshInstalled() {
    if (process.env.VITEST) return;
    for (const id of STUDIO_PROVIDER_IDS) {
      if (id === "codex" || id === "claude") continue;
      const info = this.providers.get(id);
      if (info?.installed && info.authenticated) void this.refresh(id);
    }
  }

  private isPlaceholderCatalog(provider: StudioProviderId): boolean {
    return this.isPlaceholderModels(provider, this.catalogs.get(provider) ?? []);
  }
  private isPlaceholderModels(provider: StudioProviderId, models: HearthModelInfo[]) {
    return models.length === 1 && models[0]?.displayName === `${PROVIDER_LABELS[provider]} Default`;
  }

  private initialModels(provider: StudioProviderId): HearthModelInfo[] {
    return [{ id: providerModelId(provider, "default"), provider, displayName: `${PROVIDER_LABELS[provider]} Default`,
      description: "Uses your account’s default model", efforts: [], defaultEffort: "", supportsImages: true, isDefault: true, hidden: false }];
  }

  snapshot(codex: HearthProviderInfo) {
    return STUDIO_PROVIDER_IDS.map((id) => id === "codex" ? codex : this.providers.get(id) ?? {
      id, label: PROVIDER_LABELS[id], installed: false, authenticated: false, status: "unavailable" as const,
    });
  }
  /** Installed and signed in, as last detected. */
  partnerReady(id: Exclude<StudioProviderId, "codex">): boolean {
    const info = this.providers.get(id);
    return Boolean(info?.installed && info.authenticated);
  }
  models(): HearthModelInfo[] {
    return [...this.catalogs.values()].flat().map((model) => ({ ...model, unavailable: !this.providers.get(model.provider!)?.installed }));
  }
  /** The models a partner's program says it offers. */
  acceptModels(provider: StudioProviderId, models: HearthModelInfo[]) {
    if (!models.length) return;
    const previous = this.catalogs.get(provider) ?? [];
    if (this.isPlaceholderModels(provider, models) && !this.isPlaceholderCatalog(provider)) return;
    this.catalogs.set(provider, mergePartnerCatalog(previous, models));
    this.options.onCatalogChange();
  }
  /** A turn or a session showed that a partner is installed and signed in. */
  signedIn(provider: StudioProviderId) {
    this.providers.set(provider, { id: provider, label: PROVIDER_LABELS[provider], installed: true, authenticated: true, status: "ready" });
    this.options.onCatalogChange();
  }
  async refresh(provider: StudioProviderId, login = false): Promise<void> {
    if (provider === "codex") return;
    if (!login && !this.isPlaceholderCatalog(provider) && this.providers.get(provider)?.status === "ready") return;
    const existing = this.refreshes.get(provider);
    if (existing) return existing;
    const refresh = this.refreshOnce(provider, login);
    this.refreshes.set(provider, refresh);
    try { await refresh; } finally { this.refreshes.delete(provider); }
  }
  private async refreshOnce(provider: Exclude<StudioProviderId, "codex">, login: boolean) {
    if (!resolvePartnerBinary(provider)) { await this.detect(); return; }
    if (provider === "claude") {
      if (login) spawnPartnerLogin((authUrl) => this.options.onEvent({ type: "host.login.pending", method: "chatgpt", authUrl }));
      await this.detect(); return;
    }
    const previous = this.providers.get(provider);
    this.providers.set(provider, {
      id: provider, label: PROVIDER_LABELS[provider], installed: true,
      authenticated: previous?.authenticated ?? false, status: "loading",
      message: previous?.message,
    });
    this.options.onCatalogChange();
    try {
      const models = await discoverAcpModels({
        provider,
        scratch: path.join(this.options.scratch(), provider, "catalog"),
        login,
        onAuthUrl: (authUrl) => this.options.onEvent({ type: "host.login.pending", method: "chatgpt", authUrl }),
      });
      if (!this.stopped && models.length) {
        this.acceptModels(provider, models);
        this.signedIn(provider);
      } else if (!this.stopped) {
        this.needsSetup(provider, `Connect ${PROVIDER_LABELS[provider]} to see its available models.`);
      }
    } catch (error) {
      if (!this.stopped) {
        this.needsSetup(provider, error instanceof Error ? error.message : "Connection could not be completed.");
      }
    }
  }

  private needsSetup(provider: StudioProviderId, message: string) {
    this.providers.set(provider, { id: provider, label: PROVIDER_LABELS[provider], installed: true, authenticated: false, status: "setup", message });
    this.options.onCatalogChange();
  }

  /** The commands that are about a partner's setup, not a conversation: looking again at a partner, and signing in to one. */
  async handle(command: AgentCommand): Promise<boolean> {
    if (command.type === "provider.refresh") {
      if (command.provider === "codex") return false;
      await this.refresh(command.provider);
      return true;
    }
    if (command.type === "auth.login" && command.provider && command.provider !== "codex") {
      await this.refresh(command.provider, true);
      return true;
    }
    return false;
  }

  stop() {
    this.stopped = true;
  }
}
