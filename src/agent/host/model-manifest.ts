// Adapted from T3 Code; MIT license in licenses/T3-Code.txt. `model-manifest.json` is a copy of T3 Code's
// `apps/server/src/provider/model-manifest.json`; the T3 commit it came from is in docs/rebuild/t3-copied-files.md.
/**
 * Provider-model metadata, shipped with each release.
 *
 * Hearth's own copy of the manifest is the only one it reads: nothing is fetched at run time, from T3 Code or from anywhere
 * else. A newer manifest arrives with a newer Hearth (see docs/rebuild/t3-copied-files.md for how the copy is refreshed).
 */
import bundledManifestJson from "./model-manifest.json";

interface ManifestOptionDescriptor {
  id: string;
  options?: Array<{ id: string; isDefault?: boolean }>;
}
interface ManifestModelProfile {
  capabilities?: { optionDescriptors?: ManifestOptionDescriptor[] };
  adapter?: unknown;
}
export interface ManifestCompatibility { minVersion?: string; maxVersionExclusive?: string }
interface ManifestProviderModel {
  slug: string;
  name: string;
  shortName?: string;
  aliases?: string[];
  status: "current" | "legacy";
  badge?: "new";
  profile?: string;
  adapter?: { claudeCode?: ManifestCompatibility };
}
export interface ManifestProviderCatalog {
  defaults?: { chat?: string };
  profiles: Record<string, ManifestModelProfile>;
  models: ManifestProviderModel[];
}
export interface ModelManifestData {
  version: 1;
  updatedAt?: string;
  currentModels: Record<string, string[]>;
  providers?: Record<string, ManifestProviderCatalog>;
}

type ParsedSemver = [number, number, number];

function parseSemver(value: string): ParsedSemver | null {
  const match = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-[0-9A-Za-z.-]+)?$/.exec(value.trim());
  return match ? [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)] : null;
}

export function compareSemver(left: string, right: string): number {
  const a = parseSemver(left);
  const b = parseSemver(right);
  if (!a || !b) return left.localeCompare(right);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isOptional = (value: unknown, check: (value: unknown) => boolean) => value === undefined || check(value);
const isVersion = (value: unknown) => isText(value) && parseSemver(value) !== null;

function isCompatibility(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!isOptional(value.minVersion, isVersion) || !isOptional(value.maxVersionExclusive, isVersion)) return false;
  return value.minVersion === undefined || value.maxVersionExclusive === undefined ||
    compareSemver(value.minVersion as string, value.maxVersionExclusive as string) < 0;
}

function isCatalog(value: unknown): value is ManifestProviderCatalog {
  if (!isRecord(value) || !isRecord(value.profiles) || !Array.isArray(value.models)) return false;
  const profiles = value.profiles;
  if (!Object.values(profiles).every((profile) => isRecord(profile) &&
    isOptional(profile.capabilities, (caps) => isRecord(caps) && isOptional(caps.optionDescriptors, Array.isArray)))) return false;
  const slugs = new Set<string>();
  for (const model of value.models) {
    if (!isRecord(model) || !isText(model.slug) || !isText(model.name) || slugs.has(model.slug)) return false;
    if (model.status !== "current" && model.status !== "legacy") return false;
    if (!isOptional(model.badge, (badge) => badge === "new")) return false;
    if (!isOptional(model.aliases, (aliases) => Array.isArray(aliases) && aliases.every(isText))) return false;
    if (!isOptional(model.profile, (profile) => isText(profile) && isRecord(profiles[profile]))) return false;
    if (!isOptional(model.adapter, (adapter) => isRecord(adapter) && isOptional(adapter.claudeCode, isCompatibility))) return false;
    slugs.add(model.slug);
  }
  const defaults = value.defaults;
  return isOptional(defaults, (defaults) => isRecord(defaults) &&
    isOptional(defaults.chat, (chat) => isText(chat) && slugs.has(chat)));
}

/** Validates a manifest; anything unexpected is rejected so the last good copy stays in use. */
export function parseModelManifest(value: unknown): ModelManifestData | null {
  if (!isRecord(value) || value.version !== 1) return null;
  if (!isOptional(value.updatedAt, (updatedAt) => typeof updatedAt === "string")) return null;
  if (!isRecord(value.currentModels) ||
    !Object.values(value.currentModels).every((slugs) => Array.isArray(slugs) && slugs.every((slug) => typeof slug === "string"))) return null;
  if (!isOptional(value.providers, (providers) => isRecord(providers) && Object.values(providers).every(isCatalog))) return null;
  return value as unknown as ModelManifestData;
}

export const BUNDLED_MODEL_MANIFEST: ModelManifestData = (() => {
  const parsed = parseModelManifest(bundledManifestJson);
  if (!parsed) throw new Error("Bundled model manifest is invalid.");
  return parsed;
})();
