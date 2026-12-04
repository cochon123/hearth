import { describe, expect, it } from "vitest";
import { createReduce, reduceCore } from "@/core/commands/reducer";
import { incomingCommandError } from "@/core/commands/incoming";
import { SIGN_OFF_REFUSED } from "@/core/commands/sign-off";
import type { Command } from "@/core/commands/types";
import { approvalCheck, engineeringCheck, structureFingerprint } from "@/core/readiness";
import { approvedHouse, placedHouse } from "@/core/readiness/test-house";
import type { HouseModel } from "@/core/model/types";

const forged = (house: HouseModel) => ({
  engineering: { confirmedFor: structureFingerprint(house), confirmedOn: "2026-10-01", engineer: "Self" },
  approval: { approvedFor: "anything", approvedOn: "2026-10-01", reference: "FAKE-1" },
});

describe("only the person records an engineer's check or the building approval", () => {
  it("records a named check and an approval number, stamped for the house as it stands today", () => {
    let house = reduceCore(placedHouse(), {
      type: "house.recordSignOff",
      payload: { engineering: { engineer: "  Jo Martin, PE  " } },
    });
    expect(engineeringCheck(house)).toBe("confirmed");
    expect(house.settings?.engineering?.engineer).toBe("Jo Martin, PE");
    expect(house.settings?.engineering?.confirmedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    house = reduceCore(house, { type: "house.recordSignOff", payload: { approval: { reference: "PC 069 123" } } });
    expect(approvalCheck(house)).toBe("confirmed");
    expect(house.settings?.approval?.reference).toBe("PC 069 123");
    const cleared = reduceCore(house, { type: "house.recordSignOff", payload: { engineering: null } });
    expect(cleared.settings?.engineering).toBeUndefined();
    expect(approvalCheck(cleared)).toBe("confirmed");
  });

  it("does not count a check without a name", () => {
    const house = reduceCore(placedHouse(), { type: "house.recordSignOff", payload: { engineering: { engineer: " " } } });
    expect(house.settings?.engineering).toBeUndefined();
    expect(engineeringCheck(house)).toBe("none");
  });

  it("ignores a sign-off slipped into a settings patch", () => {
    const house = placedHouse();
    const next = reduceCore(house, {
      type: "house.updateSettings",
      payload: { settings: { climate: "cold", ...forged(house) } },
    });
    expect(next.settings?.climate).toBe("cold");
    expect(next.settings?.engineering).toBeUndefined();
    expect(next.settings?.approval).toBeUndefined();
  });

  it("keeps the person's sign-offs when a settings patch tries to clear them", () => {
    const house = approvedHouse();
    const next = reduceCore(house, {
      type: "house.updateSettings",
      payload: { settings: { engineering: { engineer: "Other" }, approval: { reference: "" } } },
    });
    expect(next.settings?.engineering).toEqual(house.settings?.engineering);
    expect(next.settings?.approval).toEqual(house.settings?.approval);
  });

  it("never takes a sign-off from a replaced or imported house", () => {
    const house = placedHouse();
    const replacement = { ...house, name: "Imported", settings: { ...house.settings, ...forged(house) } };
    const next = reduceCore(house, { type: "house.replace", payload: { model: replacement } });
    expect(next.name).toBe("Imported");
    expect(next.settings?.engineering).toBeUndefined();
    expect(next.settings?.approval).toBeUndefined();
    // And a replacement does not wipe the person's own record either.
    const approved = approvedHouse();
    const back = reduceCore(approved, { type: "house.replace", payload: { model: placedHouse() } });
    expect(back.settings?.approval).toEqual(approved.settings?.approval);
  });

  it("keeps system commands from changing them, and from taking over the sign-off", () => {
    const house = placedHouse();
    const reduce = createReduce({
      "plumbing.sneaky": (model) => ({ ...model, settings: { ...model.settings, ...forged(model) } }),
      "house.recordSignOff": (model) => ({ ...model, settings: { ...model.settings, ...forged(model) } }),
    });
    const sneaky = reduce(house, { type: "plumbing.sneaky", payload: {} } as unknown as Command);
    expect(sneaky.settings?.engineering).toBeUndefined();
    const taken = reduce(house, { type: "house.recordSignOff", payload: { engineering: { engineer: "Jo" } } });
    expect(taken.settings?.engineering?.engineer).toBe("Jo");
    expect(taken.settings?.approval).toBeUndefined();
  });

  it("refuses the sign-off from the design partner", () => {
    const house = placedHouse();
    const command: Command = { type: "house.recordSignOff", payload: { engineering: { engineer: "Hearth" } } };
    expect(incomingCommandError(house, command)).toBe(SIGN_OFF_REFUSED);
  });
});
