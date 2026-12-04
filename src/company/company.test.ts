import { describe, expect, it } from "vitest";
import { onboardingSteps } from "@/editor/onboarding/rules";
import { settingsRowOffered } from "@/editor/settings/StudioSettings";
import { companyLayout } from "@/shell/layouts/company";
import { simpleLayout } from "@/shell/layouts/simple";
import { companyColours, wordsOn } from "./colours";
import { companyHouseId, parseCompanyPage, type CompanyPage } from "./page";

const PAGE: CompanyPage = {
  company: { slug: "demo-homes", name: "Demo Homes", tagline: null, colors: { primary: "#294B45", accent: "#9A6846" }, logo: { url: "/demo-homes/logo", wide: true } },
  plan: { slug: "prairie-rose", name: "The Prairie Rose", summary: null, houseUrl: "/demo-homes/prairie-rose/house" },
};

describe("a company's page", () => {
  it("reads what the company's server wrote, and nothing that is not whole", () => {
    expect(parseCompanyPage(JSON.parse(JSON.stringify(PAGE)))).toEqual(PAGE);
    expect(parseCompanyPage({ company: { slug: "x", name: "X" } })).toBeNull();
    expect(parseCompanyPage(null)).toBeNull();
    const odd = parseCompanyPage({ ...PAGE, company: { ...PAGE.company, colors: { primary: "red;}body{x", accent: 3 }, logo: null } });
    expect(odd?.company.colors).toEqual({ primary: "#333333", accent: "#333333" });
  });

  it("keeps one copy of each plan per company in the browser", () => {
    expect(companyHouseId(PAGE)).toBe("house_demo-homes_prairie-rose");
    expect(companyHouseId({ ...PAGE, plan: { ...PAGE.plan, slug: "a b/c" } })).toBe("house_demo-homes_a-b-c");
  });

  it("writes on the company's colour in whichever of white or near-black reads better", () => {
    expect(wordsOn("#294B45")).toBe("#ffffff");
    expect(wordsOn("#F2D16B")).toBe("#1a1a1a");
    expect(companyColours(PAGE.company.colors)).toContain(":root:not(.dark) { --primary: #294B45; --primary-foreground: #ffffff;");
  });
});

describe("the company's layout", () => {
  const layout = companyLayout(PAGE);

  it("is Simple with the company's brand, no library, no plan check and no deliver menu", () => {
    expect(layout.id).toBe("company");
    expect(layout.arrangement).toEqual({ ...simpleLayout.arrangement, planCheck: "none" });
    expect(layout.actions.has("view.library")).toBe(false);
    expect(layout.slots.primary).toBeNull();
    expect(layout.slots.brand.name).toBe("Demo Homes");
    expect(layout.slots.brand.markSaysName).toBe(true);
    expect(companyLayout({ ...PAGE, company: { ...PAGE.company, logo: null } }).slots.brand.markSaysName).toBe(false);
    expect(layout.profile.views).toEqual(simpleLayout.profile.views);
    expect(layout.profile.showHouseOnStart({ projectKind: "opened" })).toBe(true);
    expect(simpleLayout.profile.showHouseOnStart({ projectKind: "opened" })).toBe(false);
  });

  it("offers no choice of layout, no library backups and no copies of the house", () => {
    for (const id of ["start.choose-layout", "settings.layout", "settings.backup", "command.save-copy", "command.open-copy", "command.print", "export.hearth"] as const) {
      expect(simpleLayout.actions.has(id), id).toBe(true);
      expect(layout.actions.has(id), id).toBe(false);
    }
    expect(layout.actions.has("command.undo")).toBe(true);
    expect(layout.actions.has("menu.ask")).toBe(true);
    expect(settingsRowOffered("experience", layout.actions)).toBe(false);
    expect(settingsRowOffered("backup", layout.actions)).toBe(false);
    expect(settingsRowOffered("experience", simpleLayout.actions)).toBe(true);
  });

  it("asks nothing on the first screen: the plan is open, the AI comes with the page, and there is one layout", () => {
    expect(onboardingSteps({ hasSavedWork: true, aiSupplied: true, chooseLayout: false })).toEqual([]);
    expect(onboardingSteps({ hasSavedWork: true, aiSupplied: true, chooseLayout: true })).toEqual(["experience"]);
  });
});
