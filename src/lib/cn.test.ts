import { describe, expect, it } from "vitest";
import { cn } from "./cn";

describe("the studio's class-name merger", () => {
  it("keeps a colour and the kit's type size side by side", () => {
    expect(cn("text-foreground/75", "text-ui font-medium")).toBe("text-foreground/75 text-ui font-medium");
    expect(cn("text-fine text-foreground/85")).toBe("text-fine text-foreground/85");
  });

  it("lets a later size win over an earlier one, the kit's sizes included", () => {
    expect(cn("text-sm", "text-ui")).toBe("text-ui");
    expect(cn("text-ui", "text-[14px]")).toBe("text-[14px]");
  });
});
