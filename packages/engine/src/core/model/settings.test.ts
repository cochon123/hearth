import { describe, expect, it } from "vitest";
import {
  houseBuildingCode,
  houseCurrency,
  houseSettingsBrief,
  locationLabel,
  mergeHouseSettings,
  settingsForLocation,
} from "./settings";

describe("settingsForLocation", () => {
  it("fills climate, units, money, and rules from the country", () => {
    expect(settingsForLocation({ country: "fr", region: "Lyon" })).toEqual({
      location: { country: "FR", region: "Lyon" },
      currency: "EUR",
      units: "metric",
      buildingCode: "eu",
      climate: "mixed",
    });
  });

  it("uses the US state for climate", () => {
    expect(settingsForLocation({ country: "US", region: "AZ" }).climate).toBe("hot-dry");
    expect(settingsForLocation({ country: "US", region: "Minnesota" }).climate).toBe("cold");
    expect(settingsForLocation({ country: "US" }).units).toBe("imperial");
  });

  it("keeps only the location for an unknown country", () => {
    expect(settingsForLocation({ country: "zz" })).toEqual({ location: { country: "ZZ" } });
  });
});

describe("house setting reads", () => {
  it("normalises half-typed money back to US dollars", () => {
    expect(houseCurrency({ currency: "eu" })).toBe("USD");
    expect(houseCurrency({ currency: "eur" })).toBe("EUR");
    expect(mergeHouseSettings({}, { currency: " gbp " }).currency).toBe("GBP");
  });

  it("falls back to the country's rules when none were picked", () => {
    expect(houseBuildingCode({ location: { country: "CA" } })).toBe("nbc");
    expect(houseBuildingCode({ location: { country: "CA" }, buildingCode: "local" })).toBe("local");
    expect(houseBuildingCode(undefined)).toBeUndefined();
  });

  it("names the place and briefs the design partner", () => {
    expect(locationLabel({ country: "US", region: "TX" })).toBe("Texas, United States");
    const brief = houseSettingsBrief({ location: { country: "GB", region: "Leeds" }, currency: "GBP" });
    expect(brief.location).toBe("Leeds, United Kingdom");
    expect(brief.buildingRules).toContain("UK Building Regulations");
    expect(brief.currency).toBe("GBP");
    expect(houseSettingsBrief(undefined)).not.toHaveProperty("location");
  });
});
