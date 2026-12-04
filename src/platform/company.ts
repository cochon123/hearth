/**
 * A company's page's Platform (docs/rebuild/step6-layouts.md, 2.2): a browser's, with the AI supplied by the place and one house, the client's own copy of the company's plan.
 *
 * For now the houses are kept by this browser's own worker and the AI is Practice, as in the studio before any pairing; nothing here looks for Hearth on the person's computer. The company's
 * server takes both over next (docs/rebuild/step7-company.md), behind these same members.
 */
import type { HouseModel } from "@/core/model/types";
import type { HearthAccountSettings } from "@/desktop/bridge";
import { PRACTICE_ADDRESS } from "@/agent/client/practice-socket";
import { companyHouseId, type CompanyPage } from "@/company/page";
import { workerHouseLink } from "@/editor/house-link";
import { createBrowserPlatform } from "./browser";
import type { Platform } from "./types";

/** The client's copy of the plan, made from the company's the first time this browser opens it. */
async function clientsHouse(page: CompanyPage) {
  const [{ listHouses, openStoredHouse, createStoredHouse }] = await Promise.all([import("@/editor/houses")]);
  const id = companyHouseId(page);
  if (!(await listHouses()).some((row) => row.id === id)) {
    const response = await fetch(page.plan.houseUrl, { headers: { accept: "application/json" } });
    if (!response.ok) throw new Error(`${page.plan.name} could not be opened. Reload the page to try again.`);
    const house = (await response.json()) as HouseModel;
    try {
      await createStoredHouse({ ...house, id, name: page.plan.name }, "imported");
    } catch (error) {
      // (another tab of this browser made it first: that copy is the client's, and it opens below)
      if (!(await listHouses()).some((row) => row.id === id)) throw error;
    }
  }
  const live = await openStoredHouse(id);
  if (!live) throw new Error(`${page.plan.name} could not be opened. Reload the page to try again.`);
  return { id, name: live.model.name, path: "", model: live.model };
}

const SUPPLIED: HearthAccountSettings = { hosted: true, mode: "hearth", provider: "practice", selected: null, partners: [] };

export function createCompanyPlatform(page: CompanyPage): Platform {
  const browser = createBrowserPlatform();
  let opening: ReturnType<typeof clientsHouse> | null = null;
  return {
    ...browser,
    kind: "company",
    houses: {
      ...browser.houses,
      link: workerHouseLink,
      appLibrary: false,
      single: true,
      // (asked once: the studio's opening can run twice at once, and two firsts would make the house twice)
      current: () => (opening ??= clientsHouse(page).catch((error: unknown) => {
        opening = null;
        throw error;
      })),
      // (there is no helper on the computer to hand houses to)
      handOver: async () => null,
    },
    ai: {
      ...browser.ai,
      needsPairing: false,
      supplied: true,
      endpoint: async () => ({ url: PRACTICE_ADDRESS, token: "", hosted: true }),
      status: async () => ({ installed: true, authenticated: true, source: "none" }),
      // (the AI comes with the page: there is no account of the client's to choose)
      account: async () => SUPPLIED,
      setAccount: async () => SUPPLIED,
    },
  };
}
