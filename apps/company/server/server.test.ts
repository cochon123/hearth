import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseCompanyPage } from "../../../src/company/page";
import { loadCompanies, logoShape, type Company } from "./companies.mts";
import { companyHtml, logoHeaders } from "./page.mts";

const STUDIO = `<!doctype html><html><head><title>Hearth</title><meta name="description" content="Design the whole house." /></head>
<body><div class="bar"><img data-brand-mark="24" src="/hearth-logo.png" alt="" /><b data-brand-name>Hearth</b></div><img data-brand-mark="64" src="/hearth-logo.png" alt="" /></body></html>`;

function company(over: Partial<Company> = {}): Company {
  return {
    slug: "demo-homes",
    name: "Demo <Homes>",
    tagline: null,
    colors: { primary: "#294B45", accent: "#9A6846" },
    logo: null,
    plans: [{ slug: "larkspur", name: "The Larkspur", summary: "Two </script> bedrooms", sortOrder: 0, house: {} }],
    ...over,
  };
}

describe("the company's server", () => {
  it("writes the company's page into the studio's, with its name and mark in the first screen", () => {
    const c = company();
    const html = companyHtml(STUDIO, c, c.plans[0]!);
    expect(html).toContain("<title>The Larkspur · Demo &lt;Homes&gt;</title>");
    expect(html).toContain('content="Two &lt;/script&gt; bedrooms"');
    expect(html).toContain("<b data-brand-name>Demo &lt;Homes&gt;</b>");
    expect(html).not.toContain("/hearth-logo.png");
    const json = /<script type="application\/json" id="hearth-company">([^]*?)<\/script>/.exec(html)![1]!;
    expect(json).not.toContain("</script>");
    expect(parseCompanyPage(JSON.parse(json))?.plan).toEqual({ slug: "larkspur", name: "The Larkspur", summary: "Two </script> bedrooms", houseUrl: "/demo-homes/larkspur/house" });
  });

  it("writes the company's own words as they are, dollar signs and all", () => {
    const c = company({ name: "Homes $& Co", plans: [{ slug: "p", name: "Plan $1", summary: "From $250,000", sortOrder: 0, house: {} }] });
    const html = companyHtml(STUDIO, c, c.plans[0]!);
    expect(html).toContain('content="From $250,000"');
    expect(html).toContain("<title>Plan $1 · Homes $&amp; Co</title>");
    const json = /<script type="application\/json" id="hearth-company">([^]*?)<\/script>/.exec(html)![1]!;
    const read = parseCompanyPage(JSON.parse(json))!;
    expect(read.company.name).toBe("Homes $& Co");
    expect(read.plan.summary).toBe("From $250,000");
  });

  it("sends a logo sandboxed, so an SVG opened by its address runs nothing", () => {
    const headers = logoHeaders("image/svg+xml");
    expect(headers["content-security-policy"]).toMatch(/default-src 'none'/);
    expect(headers["content-security-policy"]).toMatch(/\bsandbox\b/);
    expect(headers["x-content-type-options"]).toBe("nosniff");
  });

  it("leaves the name out beside a wordmark, which already says it", () => {
    const c = company({ logo: { file: "/x/logo.svg", type: "image/svg+xml", wide: true } });
    const html = companyHtml(STUDIO, c, c.plans[0]!);
    expect(html).not.toContain("data-brand-name");
    expect(html.match(/<img src="\/demo-homes\/logo"/g)).toHaveLength(2);
  });

  it("tells a wordmark from a square mark by the logo's own size", () => {
    expect(logoShape(Buffer.from('<svg viewBox="4 13 294 58"></svg>'), "image/svg+xml")).toEqual({ width: 294, height: 58 });
    expect(logoShape(Buffer.from('<svg width="64" height="64"></svg>'), "image/svg+xml")).toEqual({ width: 64, height: 64 });
    const png = Buffer.alloc(24);
    png.write("\x89PNG", 0, "latin1");
    png.writeUInt32BE(400, 16);
    png.writeUInt32BE(100, 20);
    expect(logoShape(png, "image/png")).toEqual({ width: 400, height: 100 });
  });

  it("reads the companies in its folder, their plans in order, and only safe colours", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "hearth-company-"));
    const dir = path.join(root, "acme");
    await fs.mkdir(path.join(dir, "plans"), { recursive: true });
    await fs.writeFile(path.join(dir, "company.json"), JSON.stringify({ name: "Acme", colors: { primary: "red;}" } }));
    await fs.writeFile(path.join(dir, "logo.svg"), '<svg viewBox="0 0 300 60"></svg>');
    await fs.writeFile(path.join(dir, "plans", "b.json"), JSON.stringify({ name: "B", sortOrder: 2, house: { id: "b" } }));
    await fs.writeFile(path.join(dir, "plans", "a.json"), JSON.stringify({ name: "A", sortOrder: 1, house: { id: "a" } }));
    await fs.writeFile(path.join(dir, "plans", "broken.json"), "{");
    await fs.writeFile(path.join(dir, "plans", "logo.json"), JSON.stringify({ name: "Logo", house: { id: "l" } }));
    await fs.mkdir(path.join(root, "Not A Slug"));
    await fs.mkdir(path.join(root, "src", "plans"), { recursive: true });
    await fs.writeFile(path.join(root, "src", "company.json"), JSON.stringify({ name: "Shadow" }));
    await fs.writeFile(path.join(root, "src", "plans", "a.json"), JSON.stringify({ name: "A", house: { id: "a" } }));
    const companies = await loadCompanies(root, new Set(["src"]));
    expect([...companies.keys()]).toEqual(["acme"]);
    const acme = companies.get("acme")!;
    expect(acme.plans.map((p) => p.slug)).toEqual(["a", "b"]);
    expect(acme.colors).toEqual({ primary: "#333333", accent: "#333333" });
    expect(acme.logo?.wide).toBe(true);
    await fs.rm(root, { recursive: true, force: true });
  });

  it("offers the demo company's three plans, in the company's order", async () => {
    const companies = await loadCompanies(fileURLToPath(new URL("../demo", import.meta.url)));
    expect(companies.get("demo-homes")?.plans.map((p) => p.slug)).toEqual(["larkspur", "prairie-rose", "aspen-ridge"]);
  });
});
