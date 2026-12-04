import { describe, expect, it } from "vitest";
import { newThreadId, newTurnId, ulid } from "./ids";

describe("agent ids", () => {
  it("mints Crockford ULIDs of 26 characters", () => {
    expect(ulid()).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("prefixes client-minted ids", () => {
    expect(newThreadId()).toMatch(/^th_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(newTurnId()).toMatch(/^tu_[0-9A-HJKMNP-TV-Z]{26}$/);
  });

  it("is time-sortable", () => {
    const a = ulid(1_700_000_000_000);
    const b = ulid(1_800_000_000_000);
    expect(a < b).toBe(true);
  });
});
