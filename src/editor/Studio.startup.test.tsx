import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEmptyHouse } from "@/core/samples/empty";
import { useEditorStore } from "@/editor/store";
import { useExperienceStore } from "@/editor/experience/store";
import { setHouseLink } from "@/editor/house-link";
import { memoryHouseLink } from "@/editor/house-link-memory";
import { createStoredHouse } from "@/editor/houses";
import { loadLiveParts } from "@/editor/live-session";
import { HouseService } from "@/service/house-service";
import { MemoryStorage } from "@/service/storage";
import type { CompanyPage } from "@/company/page";
import { rememberHouse } from "@/editor/last-house";
import { setPlatformForTest } from "@/platform";
import { createCompanyPlatform } from "@/platform/company";
import { Studio } from "./Studio";

vi.mock("@/editor/shell/AppShell", () => ({ AppShell: () => <div>House is open</div> }));
vi.mock("@/editor/onboarding/OnboardingFlow", () => ({ OnboardingFlow: () => <div>Welcome</div> }));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  setHouseLink(memoryHouseLink());
  useEditorStore.setState({ hydrated: false });
  useExperienceStore.setState({ prefsHydrated: false });
  // Keep this test focused on opening an existing house, past the welcome screen.
  localStorage.setItem("hearth.experience.v1", JSON.stringify({ v: 1, onboardingComplete: true }));
});
afterEach(() => {
  cleanup();
  setPlatformForTest(null);
  vi.unstubAllGlobals();
});

describe("opening a house", () => {
  it("opens the house the library holds, from the house service", async () => {
    await loadLiveParts();
    const model = { ...createEmptyHouse(), name: "Maple Court" };
    await createStoredHouse(model, "scratch");
    render(<Studio />);
    expect(await screen.findByText("House is open")).toBeTruthy();
    expect(useEditorStore.getState().model.id).toBe(model.id);
    expect(useEditorStore.getState().model.name).toBe("Maple Court");
  });

  it("opens a house a browser kept before the house service existed (the single slot), once, into the service", async () => {
    await loadLiveParts();
    const model = { ...createEmptyHouse(), name: "Maple Court" };
    localStorage.setItem("hearth.house.v1", JSON.stringify({ v: 1, model, editor: {} }));
    render(<Studio />);
    expect(await screen.findByText("House is open")).toBeTruthy();
    expect(useEditorStore.getState().model.name).toBe("Maple Court");
    expect(useEditorStore.getState().model.id).toBe(model.id);
    // nothing of the old storage was deleted
    expect(localStorage.getItem("hearth.house.v1")).not.toBeNull();
  });

  it("says, by name, that a saved house could not be opened, instead of opening an empty one in its place", async () => {
    const storage = new MemoryStorage();
    storage.metas.set("house_damaged", { name: "Maple Court", updatedAt: "2026-11-18T10:00:00.000Z", createdAt: "2026-11-18T10:00:00.000Z", elementCount: 1 });
    storage.texts.set("house_damaged", "this is not a house");
    setHouseLink(memoryHouseLink(new HouseService({ storage, host: "browser", saveDelayMs: 0 })));
    render(<Studio />);
    expect(await screen.findByText(/Maple Court/)).toBeTruthy();
    expect(screen.queryByText("House is open")).toBeNull();
    expect(useEditorStore.getState().persistStatus).toBe("corrupt");
    // and the house is still there, untouched
    expect(storage.texts.get("house_damaged")).toBe("this is not a house");
  });

  it("opens an empty house, not kept until it is changed, when the library holds none", async () => {
    render(<Studio />);
    expect(await screen.findByText("House is open")).toBeTruthy();
    expect(useEditorStore.getState().persistStatus).toBe("ok");
  });
});

describe("a company's page", () => {
  const page: CompanyPage = {
    company: { slug: "demo-homes", name: "Demo Homes", tagline: null, colors: { primary: "#294B45", accent: "#294B45" }, logo: null },
    plan: { slug: "larkspur", name: "The Larkspur", summary: null, houseUrl: "/demo-homes/larkspur/house" },
  };
  const plan = () => new Response(JSON.stringify({ ...createEmptyHouse(), name: "From the company" }), { headers: { "content-type": "application/json" } });

  async function anotherPlanKeptHere() {
    await loadLiveParts();
    const other = await createStoredHouse({ ...createEmptyHouse(), name: "The Prairie Rose" }, "imported");
    rememberHouse(other.model.id);
    return other.model.id;
  }

  it("opens the client's copy of its plan, never another house kept in this browser", async () => {
    const other = await anotherPlanKeptHere();
    vi.stubGlobal("fetch", vi.fn(async () => plan()));
    setPlatformForTest(createCompanyPlatform(page));
    render(<Studio />);
    expect(await screen.findByText("House is open")).toBeTruthy();
    expect(useEditorStore.getState().model.id).toBe("house_demo-homes_larkspur");
    expect(useEditorStore.getState().model.name).toBe("The Larkspur");
    expect(useEditorStore.getState().model.id).not.toBe(other);
  });

  it("says the plan could not be opened, and offers to try again, when it cannot be fetched", async () => {
    await anotherPlanKeptHere();
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));
    setPlatformForTest(createCompanyPlatform(page));
    render(<Studio />);
    expect(await screen.findByText("The house could not be opened")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
    expect(screen.queryByText("House is open")).toBeNull();
    expect(screen.queryByRole("button", { name: "Continue with an empty house" })).toBeNull();
  });

  it("opens the copy another tab made first, when both made it at once", async () => {
    await loadLiveParts();
    vi.stubGlobal("fetch", vi.fn(async () => {
      // the other tab's copy is made while this one is still fetching the plan
      await createStoredHouse({ ...createEmptyHouse(), id: "house_demo-homes_larkspur", name: "The Larkspur" }, "imported");
      return plan();
    }));
    setPlatformForTest(createCompanyPlatform(page));
    render(<Studio />);
    expect(await screen.findByText("House is open")).toBeTruthy();
    expect(useEditorStore.getState().model.id).toBe("house_demo-homes_larkspur");
  });
});
