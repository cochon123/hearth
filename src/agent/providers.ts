import { PROVIDER_IDS, type ProviderId, type ProviderInfo } from "@hearth/ai-loop";

/** Shared routing keys. Codex keeps its historic unqualified model ids. */
export const STUDIO_PROVIDER_IDS = PROVIDER_IDS;
export type StudioProviderId = ProviderId;
export type StudioProviderPreference = StudioProviderId | "auto";
export const PROVIDER_LABELS: Record<StudioProviderId, string> = {
  codex: "Codex",
  claude: "Claude",
  cursor: "Cursor",
  opencode: "OpenCode",
  grok: "Grok Build",
  antigravity: "Antigravity",
};

/**
 * A program that another took over: Cursor became Grok Build (2026-11-30), and `cursor-agent` gave way to `grok`. The older one is still detected as it is, and its conversations keep
 * their own id and go on with it (their sessions are the older program's). But where the newer one is on the computer, the older is not chosen by default, a preference for it goes to the
 * newer one, and it is not listed (`offeredProviders`) unless an open conversation uses it; where it is the person's only way in, it is offered as before.
 */
export const REPLACED_BY: Partial<Record<StudioProviderId, StudioProviderId>> = { cursor: "grok" };

/** Whether `id` was taken over by a program that is on this computer. */
export function isSuperseded(id: string, providers: readonly { id: string; installed: boolean }[]): boolean {
  const successor = isStudioProvider(id) ? REPLACED_BY[id] : undefined;
  return Boolean(successor && providers.some((provider) => provider.id === successor && provider.installed));
}

/** The providers worth showing: all but one that was taken over by a program on this computer, or that is neither on it nor `keep` (the open conversation's, or the saved choice). */
export function offeredProviders<P extends { id: string; installed: boolean }>(providers: readonly P[], keep?: string | null): P[] {
  return providers.filter((provider) => provider.id === keep || !isStudioProvider(provider.id) || !REPLACED_BY[provider.id]
    || (provider.installed && !isSuperseded(provider.id, providers)));
}

export type HearthProviderInfo = ProviderInfo;

/** Enough of a catalog row to route and label a selection. */
interface StudioCatalogModel {
  id: string;
  provider?: StudioProviderId;
  displayName?: string;
}

const KNOWN_EFFORTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;

export function isStudioProvider(value: unknown): value is StudioProviderId {
  return typeof value === "string" && (STUDIO_PROVIDER_IDS as readonly string[]).includes(value);
}

export function providerModelId(provider: StudioProviderId, model: string): string {
  return provider === "codex" ? model : `${provider}::${model}`;
}

export function parseProviderModel(value: string): { provider: StudioProviderId; model: string } {
  const separator = value.indexOf("::");
  const provider = value.slice(0, separator);
  if (separator > 0 && isStudioProvider(provider)) return { provider, model: value.slice(separator + 2) };
  return { provider: "codex", model: value };
}

export function stripModelParams(value: string): string {
  const cut = value.indexOf("[");
  return (cut >= 0 ? value.slice(0, cut) : value).trim();
}

export function splitEffortSuffix(value: string): { base: string; effort?: string } {
  const slug = stripModelParams(value);
  const dash = slug.lastIndexOf("-");
  if (dash <= 0) return { base: slug };
  const effort = slug.slice(dash + 1).toLowerCase();
  if (!(KNOWN_EFFORTS as readonly string[]).includes(effort)) return { base: slug };
  const base = slug.slice(0, dash);
  return base ? { base, effort } : { base: slug };
}

function modelProvider(model: StudioCatalogModel): StudioProviderId {
  return model.provider ?? parseProviderModel(model.id).provider;
}

function nativeModelId(model: StudioCatalogModel): string {
  return stripModelParams(parseProviderModel(model.id).model);
}

/**
 * Cursor's own slugs are namespaced (`cursor-grok-4.6`). Shared slugs such as
 * `gpt-5.4` stay Codex when the user picked them without a provider prefix.
 */
export function partnerOwnsUnqualifiedId(id: string, partners: readonly StudioCatalogModel[]): boolean {
  return partners.some((model) => {
    const provider = modelProvider(model);
    if (provider === "codex") return false;
    const native = nativeModelId(model);
    if (id === model.id || id === native) return native.startsWith(`${provider}-`);
    const split = splitEffortSuffix(id);
    return Boolean(split.effort && split.base === native && native.startsWith(`${provider}-`));
  });
}

export function impliedPartner(value: string): StudioProviderId | undefined {
  const native = parseProviderModel(value).model;
  if (native.startsWith("cursor-")) return "cursor";
  return undefined;
}

/** The provider a model id belongs to, as far as the id alone says (no catalog): a `provider::` prefix, or a name that is unmistakably one provider's; ChatGPT's otherwise. */
export function studioProviderOfModel(model: string): StudioProviderId {
  const value = model.trim();
  if (value.includes("::")) return parseProviderModel(value).provider;
  return impliedPartner(value) ?? "codex";
}

export function resolveStudioModel(
  value: string,
  models: readonly StudioCatalogModel[] = [],
): {
  provider: StudioProviderId;
  model: string;
  id: string;
  entry?: StudioCatalogModel;
  effort?: string;
} {
  const trimmed = value.trim();
  const parsed = parseProviderModel(trimmed);
  if (trimmed.includes("::") && parsed.provider !== "codex") {
    const native = stripModelParams(parsed.model);
    const id = providerModelId(parsed.provider, native);
    const entry =
      models.find((model) => stripModelParams(model.id) === id) ??
      models.find((model) => modelProvider(model) === parsed.provider && nativeModelId(model) === native);
    return { provider: parsed.provider, model: native, id, entry };
  }

  const exact = models.find((model) => model.id === trimmed);
  const partners = models.filter((model) => modelProvider(model) !== "codex");
  const codexExact = models.find((model) => modelProvider(model) === "codex" && model.id === trimmed);
  const partnerNative = partners.find((model) => nativeModelId(model) === trimmed);
  const split = splitEffortSuffix(trimmed);
  const partnerBase = split.effort ? partners.find((model) => nativeModelId(model) === split.base) : undefined;
  const namespaced = partners.find((model) => partnerOwnsUnqualifiedId(trimmed, [model]));

  if (partnerNative && !codexExact) {
    return {
      provider: modelProvider(partnerNative),
      model: nativeModelId(partnerNative),
      id: partnerNative.id,
      entry: partnerNative,
    };
  }
  if (namespaced) {
    const native = nativeModelId(namespaced);
    return {
      provider: modelProvider(namespaced),
      model: native,
      id: namespaced.id,
      entry: namespaced,
      effort: split.effort && split.base === native ? split.effort : undefined,
    };
  }
  if (partnerBase && !codexExact) {
    return {
      provider: modelProvider(partnerBase),
      model: nativeModelId(partnerBase),
      id: partnerBase.id,
      entry: partnerBase,
      effort: split.effort,
    };
  }
  if (exact) {
    const provider = modelProvider(exact);
    return { provider, model: nativeModelId(exact), id: exact.id, entry: exact };
  }

  const implied = impliedPartner(trimmed);
  if (implied) {
    const split = splitEffortSuffix(parsed.model);
    const id = providerModelId(implied, split.base);
    return { provider: implied, model: split.base, id, effort: split.effort };
  }

  return { provider: parsed.provider, model: parsed.model, id: providerModelId(parsed.provider, parsed.model) };
}

export function mergeStudioCatalogs<C extends StudioCatalogModel, P extends StudioCatalogModel>(
  codex: readonly C[],
  partners: readonly P[],
): Array<(C | P) & { provider: StudioProviderId }> {
  return [
    ...codex
      .filter((model) => !partnerOwnsUnqualifiedId(model.id, partners))
      .map((model) => ({ ...model, provider: "codex" as const })),
    ...partners.map((model) => ({ ...model, provider: modelProvider(model) })),
  ];
}

export function humanizeModelSlug(value: string): string {
  const base = splitEffortSuffix(parseProviderModel(value).model).base;
  const words: string[] = [];
  for (const part of base.split(/[-_]+/g).filter(Boolean)) {
    const label = /^gpt$/i.test(part) ? "GPT" : /^glm$/i.test(part) ? "GLM"
      : /^[a-z]/.test(part) ? `${part.charAt(0).toUpperCase()}${part.slice(1)}` : part;
    const previous = words[words.length - 1];
    if (previous && /^\d/.test(part) && /\d$/.test(previous)) words[words.length - 1] = `${previous}.${part}`;
    else words.push(label);
  }
  return words.join(" ");
}

export function triggerModelLabel(model: { displayName: string; provider?: StudioProviderId }): string {
  const label = PROVIDER_LABELS[model.provider ?? "codex"].replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const name = model.displayName.trim();
  return name.replace(new RegExp(`^${label}(?:\\s*[.:/-]\\s*|\\s+)`, "iu"), "").trim() || name;
}

export function prettyModelName(model: StudioCatalogModel): string {
  const name = model.displayName?.trim() ?? "";
  // "gpt-5.6-luna" and "GPT-5.6-Luna" are both slugs; the picker always reads "GPT 5.6 Luna".
  const looksLikeSlug = !name || (!/\s/.test(name) && /[-_/]/.test(name));
  const raw = looksLikeSlug ? humanizeModelSlug(name && !name.includes("/") ? name : model.id) : name;
  return triggerModelLabel({ displayName: raw, provider: modelProvider(model) });
}

export function selectedModelLabel(value: string, models: readonly StudioCatalogModel[]): string {
  const resolved = resolveStudioModel(value, models);
  if (resolved.entry) return prettyModelName(resolved.entry);
  return humanizeModelSlug(value);
}

interface CatalogModelChoice extends StudioCatalogModel {
  hidden?: boolean;
  unavailable?: boolean;
  isLegacy?: boolean;
  isDefault?: boolean;
}

export interface CatalogProviderChoice {
  id: StudioProviderId;
  installed: boolean;
  authenticated: boolean;
  status?: HearthProviderInfo["status"];
}

/** Resolve the account's default AI. The bundled Codex executable is not a
 * reason to prefer an unconnected Codex account over an installed partner. */
export function resolvePreferredStudioProvider(
  providers: readonly CatalogProviderChoice[],
  preference: StudioProviderPreference = "auto",
): StudioProviderId | undefined {
  if (preference !== "auto") {
    const wanted = isSuperseded(preference, providers) ? REPLACED_BY[preference]! : preference;
    const chosen = providers.find((provider) => provider.id === wanted && provider.installed);
    if (chosen) return chosen.id;
  }
  const candidates = providers.filter((provider) => !isSuperseded(provider.id, providers));
  return candidates.find((provider) => provider.authenticated || provider.status === "ready")?.id
    ?? candidates.find((provider) => provider.id !== "codex" && provider.installed)?.id
    ?? candidates.find((provider) => provider.installed)?.id;
}

function listedProviderModels(
  models: readonly CatalogModelChoice[],
  provider: StudioProviderId,
): CatalogModelChoice[] {
  return models.filter((model) => {
    if (model.hidden || model.unavailable || model.isLegacy) return false;
    return modelProvider(model) === provider;
  });
}

function chooseListedModel(
  models: readonly CatalogModelChoice[],
  provider: StudioProviderId,
  preferId?: string,
): string | undefined {
  const rows = listedProviderModels(models, provider);
  if (!rows.length) return undefined;
  const exact = preferId
    ? rows.find((model) => model.id === preferId || nativeModelId(model) === preferId)
    : undefined;
  return (exact ?? rows.find((model) => model.isDefault) ?? rows[0])?.id;
}

function exactProviderModel(
  models: readonly CatalogModelChoice[],
  provider: StudioProviderId,
  preferId: string,
): string | undefined {
  return models.find((model) => {
    if (model.unavailable || modelProvider(model) !== provider) return false;
    return model.id === preferId || nativeModelId(model) === preferId;
  })?.id;
}

/** Keep a usable current choice, or move off an unconnected provider. */
export function modelSelectionForCatalog(
  currentModel: string,
  models: readonly CatalogModelChoice[],
  providers: readonly CatalogProviderChoice[],
  preferredProvider?: StudioProviderId,
  applyPreference = false,
): { model: string; provider: StudioProviderId } {
  const resolved = resolveStudioModel(currentModel, models);
  // A model of a program that was taken over is not kept for new conversations (a conversation that uses it locks the composer to it and does not come here).
  const current = isSuperseded(resolved.provider, providers) ? undefined : providers.find((provider) => provider.id === resolved.provider);

  // An explicit settings change can immediately move the selection. On startup,
  // the account preference is only a fallback so it cannot erase a saved model.
  if (preferredProvider && applyPreference) {
    const preferredModel = chooseListedModel(
      models,
      preferredProvider,
      preferredProvider === resolved.provider ? resolved.id : undefined,
    );
    if (preferredModel) return { model: preferredModel, provider: preferredProvider };
  }

  if (current?.status === "loading") return { model: currentModel, provider: resolved.provider };

  if (current?.authenticated || current?.status === "ready") {
    const exact = exactProviderModel(models, resolved.provider, resolved.id);
    if (exact) return { model: exact, provider: resolved.provider };
    const kept = chooseListedModel(models, resolved.provider);
    if (kept) return { model: kept, provider: resolved.provider };
    return { model: currentModel, provider: resolved.provider };
  }

  const fallbackProvider = preferredProvider ?? resolvePreferredStudioProvider(providers);
  if (fallbackProvider) {
    const choice = chooseListedModel(
      models,
      fallbackProvider,
      fallbackProvider === resolved.provider ? resolved.id : undefined,
    );
    if (choice) return { model: choice, provider: fallbackProvider };
  }

  if (!providers.length) {
    for (const id of STUDIO_PROVIDER_IDS) {
      const choice = chooseListedModel(models, id);
      if (choice) return { model: choice, provider: id };
    }
  }

  if (current?.installed) return { model: currentModel, provider: resolved.provider };

  return { model: currentModel, provider: resolved.provider };
}

/** Once a conversation has started, keep later turns on that same AI. */
export function deriveLockedStudioProvider(input: {
  started: boolean;
  threadModel?: string | null;
  selectedModel: string;
  catalog?: ReadonlyArray<StudioCatalogModel>;
}): StudioProviderId | null {
  if (!input.started) return null;
  const source = input.threadModel?.trim() || input.selectedModel.trim();
  if (!source) return null;
  return resolveStudioModel(source, input.catalog ?? []).provider;
}
