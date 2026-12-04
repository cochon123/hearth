/**
 * The companies this server has, and their plans. For now they are folders (`apps/company/demo/<company>/`: `company.json`, a `logo.svg` or `logo.png`, and `plans/<plan>.json`); the
 * company database takes their place when the dashboard moves into this app (docs/rebuild/step7-company.md).
 */
import fs from "node:fs/promises";
import path from "node:path";

export interface Plan {
  slug: string;
  name: string;
  summary: string | null;
  sortOrder: number;
  /** The plan's house, as the company keeps it. */
  house: unknown;
}

export interface Company {
  slug: string;
  name: string;
  tagline: string | null;
  colors: { primary: string; accent: string };
  logo: { file: string; type: string; wide: boolean } | null;
  plans: Plan[];
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** A wordmark is a logo at least half again as wide as it is tall. */
function wideness(width: number, height: number): boolean {
  return width > 0 && height > 0 && width / height >= 1.5;
}

/** The width and height a logo says it has: an SVG's viewBox (or width and height), a PNG's header. */
export function logoShape(bytes: Buffer, type: string): { width: number; height: number } | null {
  if (type === "image/png") {
    if (bytes.length < 24 || bytes.toString("ascii", 1, 4) !== "PNG") return null;
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  const svg = bytes.toString("utf8", 0, Math.min(bytes.length, 4096));
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
  if (box) return { width: Number(box[1]), height: Number(box[2]) };
  const width = /\swidth\s*=\s*["']([\d.]+)/i.exec(svg), height = /\sheight\s*=\s*["']([\d.]+)/i.exec(svg);
  return width && height ? { width: Number(width[1]), height: Number(height[1]) } : null;
}

/** A plan's address part that the company's own addresses use (`/<company>/logo`). */
const RESERVED_PLANS = new Set(["logo"]);

async function readCompany(dir: string, reserved: ReadonlySet<string>): Promise<Company | null> {
  const slug = path.basename(dir);
  if (!SLUG.test(slug) || reserved.has(slug)) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(await fs.readFile(path.join(dir, "company.json"), "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
  let logo: Company["logo"] = null;
  for (const [file, type] of [["logo.svg", "image/svg+xml"], ["logo.png", "image/png"]] as const) {
    const bytes = await fs.readFile(path.join(dir, file)).catch(() => null);
    if (!bytes) continue;
    const shape = logoShape(bytes, type);
    logo = { file: path.join(dir, file), type, wide: shape ? wideness(shape.width, shape.height) : false };
    break;
  }
  const plans: Plan[] = [];
  const planDir = path.join(dir, "plans");
  for (const name of (await fs.readdir(planDir).catch(() => [])).sort()) {
    if (!name.endsWith(".json")) continue;
    try {
      const plan = JSON.parse(await fs.readFile(path.join(planDir, name), "utf8")) as Record<string, unknown>;
      const planSlug = path.basename(name, ".json");
      if (!SLUG.test(planSlug) || RESERVED_PLANS.has(planSlug) || typeof plan.name !== "string" || !plan.house) continue;
      plans.push({
        slug: planSlug,
        name: plan.name,
        summary: typeof plan.summary === "string" ? plan.summary : null,
        sortOrder: typeof plan.sortOrder === "number" ? plan.sortOrder : plans.length,
        house: plan.house,
      });
    } catch {
      // (a plan that cannot be read is left out; the others are still offered)
    }
  }
  plans.sort((a, b) => a.sortOrder - b.sortOrder);
  const colors = (raw.colors ?? {}) as Record<string, unknown>;
  const hex = (value: unknown, fallback: string) => (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback);
  const primary = hex(colors.primary, "#333333");
  return {
    slug,
    name: typeof raw.name === "string" ? raw.name : slug,
    tagline: typeof raw.tagline === "string" ? raw.tagline : null,
    colors: { primary, accent: hex(colors.accent, primary) },
    logo,
    plans,
  };
}

/**
 * Every company in the folder, by its part of the address. A company whose name is `reserved` is left out: the studio's own addresses start with those (its folders and files, served
 * by Vite: `/src/…`, `/packages/…`), and a company there would hide them.
 */
export async function loadCompanies(root: string, reserved: ReadonlySet<string> = new Set()): Promise<Map<string, Company>> {
  const companies = new Map<string, Company>();
  for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue;
    const company = await readCompany(path.join(root, entry.name), reserved);
    if (!company && reserved.has(entry.name)) console.warn(`[company] "${entry.name}" is one of the studio's own addresses; that company is left out until it has another name.`);
    if (company && company.plans.length > 0) companies.set(company.slug, company);
  }
  return companies;
}
