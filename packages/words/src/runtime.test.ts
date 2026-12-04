import { afterEach, describe, expect, it } from "vitest";
import { catalogueItemLabel } from "./catalogue";
import { findingWords } from "./findings";
import { formatWhen } from "./format";
import { describeNotChecked, kindWords } from "./ledger";
import { language, onLanguage, say, setLanguage, shell } from "./index";
import { accent, outsideTables, pseudoMessage } from "./pseudo";

afterEach(() => setLanguage("en"));

describe("the words at run time", () => {
  it("speak the language that is set, and tell who listens when it changes", () => {
    const heard: string[] = [];
    const stop = onLanguage(() => heard.push(language()));
    expect(shell.t("view.plan")).toBe("Plan");
    setLanguage("qps");
    setLanguage("qps");
    expect(shell.t("view.plan")).toBe("⟦Þłàñ⟧");
    stop();
    setLanguage("en");
    expect(heard).toEqual(["qps"]);
    expect(shell.t("view.plan")).toBe("Plan");
  });

  it("can be asked for one language whatever is set", () => {
    setLanguage("qps");
    expect(kindWords("room.egress", "en")).toBe("Bedroom has a way out in an emergency");
    expect(findingWords("arch.wall.short", "en")?.title).toBe("This wall is too short to build");
    expect(findingWords("arch.wall.short")?.title).toBe("⟦Ţĥîš ŵàłł îš ţöö šĥöŕţ ţö ƀûîłð⟧");
  });

  it("write a value as it is given, backslashes and all", () => {
    const odd = "C:\\x41 \\u0042 \\";
    expect(say({ code: "formats:when.yesterday", params: { time: odd } })).toBe(`yesterday at ${odd}`);
  });

  it("refuse a code with no words", () => {
    expect(() => shell.t("view.nowhere" as never)).toThrow(/No words for shell:view.nowhere/);
    expect(shell.get("view.nowhere")).toBeUndefined();
  });

  it("say a code and its parameters, writing a measure, an amount, a moment and a name for the reader", () => {
    expect(say({ code: "shell:view.three" })).toBe("3D");
    expect(say({ code: "formats:measure.metre", params: { value: "3.20" } })).toBe("3.20 m");
    expect(say({ code: "formats:when.yesterday", params: { time: { value: 3600, unit: "mm" } } }, { units: "imperial" })).toBe(`yesterday at 11'-10"`);
    expect(say({ code: "formats:when.yesterday", params: { time: { amount: 12, currency: "USD" } } })).toBe("yesterday at $12.00");
    const now = new Date(2026, 8, 16, 14, 46).getTime();
    expect(say({ code: "formats:when.yesterday", params: { time: { at: new Date(2026, 8, 16, 9, 5).getTime() } } }, { now })).toBe(`yesterday at ${formatWhen(new Date(2026, 8, 16, 9, 5).getTime(), { now })}`);
    expect(say({ code: "formats:when.yesterday", params: { time: { ref: "room", id: "r1" } } }, { nameOf: (ref) => (ref.id === "r1" ? "Kitchen" : undefined) })).toBe("yesterday at Kitchen");
    expect(say({ code: "formats:when.yesterday", params: { time: { ref: "room", id: "r2" } } })).toBe("yesterday at r2");
  });
});

describe("the pseudo-locale", () => {
  it("wraps every message once and accents its letters, keeping what it is given as it is", () => {
    expect(accent("Add a wall 3")).toBe("Àðð à ŵàłł 3");
    expect(pseudoMessage(["Hello ", ["name"]])).toEqual(["⟦", "Ĥéłłö ", ["name"], "⟧"]);
    expect(pseudoMessage([["n", "plural", { one: ["#", " wall"], other: ["#", " walls"] }]])).toEqual(["⟦", ["n", "plural", { one: ["#", " ŵàłł"], other: ["#", " ŵàłłš"] }], "⟧"]);
    setLanguage("qps");
    expect(describeNotChecked({ kind: "room.daylight", category: "correct", why: "no-model" })).toBe("⟦⟦Ŕööɱ ĝéţš éñöûĝĥ ðàýłîĝĥţ⟧: ñöţ çĥéçķéð, ƀéçàûšé ⟦ţĥé ĥöûšé ðöéš ñöţ ĥöłð ŵĥàţ îţ ñééðš ýéţ⟧⟧");
    expect(catalogueItemLabel("electrical.panel")).toBe("⟦Éłéçţŕîçàł þàñéł⟧");
  });

  it("finds the letters a person reads that did not come from the tables", () => {
    expect(outsideTables("⟦Þłàñ⟧")).toBeNull();
    expect(outsideTables("⟦Þłàñ⟧ 3 · 12")).toBeNull();
    expect(outsideTables("⟦Þłàñ⟧ view")).toBe("view");
    expect(outsideTables("Kitchen")).toBe("Kitchen");
    expect(outsideTables("⟦à ⟦ñéşţéð⟧ ţŵö⟧ ok")).toBe("ok");
  });
});
