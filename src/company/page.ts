/**
 * A company's page: the company's own Hearth, with its name, its mark and one of its plans, for its clients (docs/rebuild/PLAN.md, step 7). The company's server writes what the page is about
 * into the page itself (`#hearth-company`), so nothing has to be asked for before the first screen can say whose it is.
 */

export interface CompanyPage {
  company: {
    /** The company's part of the address. */
    slug: string;
    name: string;
    tagline: string | null;
    /** The company's colours, `#rrggbb`. */
    colors: { primary: string; accent: string };
    /** The company's mark; `wide` when it is a wordmark that already says the company's name. */
    logo: { url: string; wide: boolean } | null;
  };
  plan: {
    slug: string;
    name: string;
    summary: string | null;
    /** Where the plan's house is fetched from, the first time this browser opens it. */
    houseUrl: string;
  };
}

export const COMPANY_PAGE_ELEMENT = "hearth-company";

const HEX = /^#[0-9a-f]{6}$/i;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** What the company's server wrote into this page; null on any other page, or where it is not whole. */
export function parseCompanyPage(raw: unknown): CompanyPage | null {
  if (!raw || typeof raw !== "object") return null;
  const { company, plan } = raw as { company?: Record<string, unknown>; plan?: Record<string, unknown> };
  if (!company || !plan) return null;
  const slug = text(company.slug), name = text(company.name), planSlug = text(plan.slug), planName = text(plan.name), houseUrl = text(plan.houseUrl);
  if (!slug || !name || !planSlug || !planName || !houseUrl) return null;
  const colors = (company.colors ?? {}) as Record<string, unknown>;
  const primary = typeof colors.primary === "string" && HEX.test(colors.primary) ? colors.primary : "#333333";
  const accent = typeof colors.accent === "string" && HEX.test(colors.accent) ? colors.accent : primary;
  const logo = company.logo as { url?: unknown; wide?: unknown } | null | undefined;
  const logoUrl = logo ? text(logo.url) : null;
  return {
    company: { slug, name, tagline: text(company.tagline), colors: { primary, accent }, logo: logoUrl ? { url: logoUrl, wide: logo?.wide === true } : null },
    plan: { slug: planSlug, name: planName, summary: text(plan.summary), houseUrl },
  };
}

let read: { page: CompanyPage | null } | null = null;

/** The company page this window is, read once; null where it is the studio. */
export function companyPage(): CompanyPage | null {
  if (read) return read.page;
  let page: CompanyPage | null = null;
  if (typeof document !== "undefined") {
    const element = document.getElementById(COMPANY_PAGE_ELEMENT);
    try {
      page = element?.textContent ? parseCompanyPage(JSON.parse(element.textContent)) : null;
    } catch {
      page = null;
    }
  }
  read = { page };
  return page;
}

/** The id of a client's own copy of a plan in this browser: one per company and plan, so coming back opens the same house. */
export function companyHouseId(page: CompanyPage): string {
  return `house_${page.company.slug}_${page.plan.slug}`.replace(/[^a-zA-Z0-9_-]/g, "-");
}
