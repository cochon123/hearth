/**
 * A company's page: the studio's own page, with what it is about written in (`#hearth-company`, read by `src/company/page.ts`), and the company's name and mark in its first screen and its title.
 */
import type { CompanyPage } from "../../../src/company/page";
import type { Company, Plan } from "./companies.mts";

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** JSON that cannot end the script it is written in. */
function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

export function pageData(company: Company, plan: Plan): CompanyPage {
  return {
    company: {
      slug: company.slug,
      name: company.name,
      tagline: company.tagline,
      colors: company.colors,
      logo: company.logo ? { url: `/${company.slug}/logo`, wide: company.logo.wide } : null,
    },
    plan: { slug: plan.slug, name: plan.name, summary: plan.summary, houseUrl: `/${company.slug}/${plan.slug}/house` },
  };
}

/** The studio's page (`index.html`, after the build or the dev server has made it) made into the company's page for one plan. */
export function companyHtml(studioHtml: string, company: Company, plan: Plan): string {
  const data = pageData(company, plan);
  const name = escapeHtml(company.name);
  const mark = (size: number) =>
    company.logo
      ? `<img src="/${company.slug}/logo" alt="" style="height:${company.logo.wide ? Math.round(size * 0.75) : size}px;width:auto;max-width:70%" />`
      : `<span style="display:inline-grid;place-items:center;width:${size}px;height:${size}px;border-radius:6px;background:${company.colors.primary};color:#fff;font-size:${Math.round(size / 2)}px">${escapeHtml(company.name.slice(0, 1).toUpperCase())}</span>`;
  // (every replacement is a function: a `$` in a company's own words, "From $250,000", is written as it is)
  const description = escapeHtml(plan.summary ?? company.tagline ?? company.name);
  return studioHtml
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(plan.name)} · ${name}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, (_, open: string, close: string) => `${open}${description}${close}`)
    .replace(/<img data-brand-mark="(\d+)"[^>]*>/g, (_, size: string) => mark(Number(size)))
    .replace(/<b data-brand-name>[^<]*<\/b>/, () => (company.logo?.wide ? "" : `<b data-brand-name>${name}</b>`))
    .replace("</head>", () => `<script type="application/json" id="hearth-company">${scriptJson(data)}</script>\n  </head>`);
}

/**
 * How a company's logo is sent. A logo is the company's file, and an SVG is a page of its own when opened by its address: it is sent sandboxed, with nothing of its own allowed to run, so
 * it can never reach what the company's pages keep in this browser.
 */
export function logoHeaders(type: string): Record<string, string> {
  return {
    "content-type": type,
    "cache-control": "public, max-age=300",
    "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  };
}

/** The list of companies and their plans this server has, for trying them on this computer. */
export function indexHtml(companies: Iterable<Company>): string {
  const rows = [...companies]
    .map((c) => `<li><b>${escapeHtml(c.name)}</b><ul>${c.plans.map((p) => `<li><a href="/${c.slug}/${p.slug}">${escapeHtml(p.name)}</a></li>`).join("")}</ul></li>`)
    .join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /><title>Company pages</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem auto;max-width:36rem;padding:0 1rem;line-height:1.6}a{color:inherit}</style></head>
<body><h1>Company pages</h1><p>Each plan opens as its company's clients see it.</p><ul>${rows}</ul></body></html>`;
}
