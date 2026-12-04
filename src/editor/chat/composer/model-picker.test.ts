import { describe, expect, it } from "vitest";
import type { HearthModelInfo } from "@/agent/contracts";
import {
  coerceEffort,
  cyclePickerSection,
  effortLabel,
  effortsForModel,
  effortsForPicker,
  isPickerSectionDisabled,
  lockedProviderTooltip,
  modelsForPickerSection,
  snapComposerSelection,
  visibleEfforts,
} from "./model-picker";
import { capacitySwitchTarget } from "@/agent/capacity";

const models: HearthModelInfo[] = [
  {
    id: "gpt-5.6-luna",
    displayName: "Luna",
    description: "House design",
    efforts: ["low", "medium", "high", "xhigh", "max"],
    defaultEffort: "medium",
    supportsImages: true,
    isDefault: true,
    hidden: false,
  },
  {
    id: "gpt-6-astra",
    displayName: "Astra",
    description: "Broad",
    efforts: ["low", "medium", "high", "ultra"],
    defaultEffort: "medium",
    supportsImages: true,
    isDefault: false,
    hidden: false,
  },
  {
    id: "internal-hidden",
    displayName: "Hidden",
    description: "not listed",
    efforts: ["low"],
    defaultEffort: "low",
    supportsImages: false,
    isDefault: false,
    hidden: true,
  },
];

describe("picker filters", () => {

  it("lists unique labels for every advertised effort", () => {
    const labels = effortsForModel(models, "gpt-5.6-luna").map(effortLabel);
    expect(labels).toEqual(["Quick", "Balanced", "Careful", "Thorough", "Extra thorough"]);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("lists only the selected model's efforts", () => {
    expect(effortsForModel(models, "gpt-5.6-luna")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
    expect(effortsForModel(models, "gpt-6-astra")).toEqual(["low", "medium", "high", "ultra"]);
  });

  it("uses friendly effort labels", () => {
    expect(effortLabel("low")).toBe("Quick");
    expect(effortLabel("medium")).toBe("Balanced");
    expect(effortLabel("high")).toBe("Careful");
    expect(effortLabel("xhigh")).toBe("Thorough");
    expect(effortLabel("max")).toBe("Extra thorough");
    expect(effortLabel("ultra")).toBe("Maximum");
    const labels = ["low", "medium", "high", "xhigh", "max", "ultra"].map(effortLabel);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("snaps effort onto the selected model", () => {
    const luna = models[0]!;
    expect(coerceEffort(luna, "ultra")).toBe("medium");
    expect(coerceEffort(luna, "high")).toBe("high");
    expect(coerceEffort(luna, "true")).toBe("medium");
    expect(coerceEffort(undefined, "true")).toBe("medium");
  });

  it("keeps reasoning changeable when the catalog omitted the menu", () => {
    const grok: HearthModelInfo = {
      id: "cursor::grok-4.6",
      displayName: "Cursor Grok 4.6",
      description: "",
      efforts: [],
      defaultEffort: "",
      supportsImages: true,
      isDefault: false,
      hidden: false,
      provider: "cursor",
    };
    expect(effortsForPicker([grok], grok.id, "low")).toEqual(["low", "medium", "high", "xhigh"]);
    expect(coerceEffort(grok, "high")).toBe("high");
    expect(effortsForPicker([{ ...grok, efforts: ["low"] }], grok.id, "low")).toEqual([
      "low",
      "medium",
      "high",
      "xhigh",
    ]);
    expect(coerceEffort({ ...grok, efforts: ["low"] }, "high")).toBe("high");
  });

  it("drops duplicate effort values", () => {
    const dup: HearthModelInfo[] = [
      { ...models[0]!, efforts: ["medium", "low", "low", "high"] },
    ];
    expect(effortsForModel(dup, "gpt-5.6-luna")).toEqual(["low", "medium", "high"]);
  });

  it("prefers Terra when Luna is busy", () => {
    expect(capacitySwitchTarget(models, "gpt-5.6-luna")).toEqual({
      id: "gpt-5.6-terra",
      displayName: "Terra",
    });
  });
});

describe("locked picker sections", () => {
  const catalog: HearthModelInfo[] = [
    { ...models[0]!, provider: "codex" },
    {
      id: "cursor::cursor-grok-4.6",
      displayName: "Grok 4.6",
      description: "Cursor",
      efforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      supportsImages: true,
      isDefault: false,
      hidden: false,
      provider: "cursor",
    },
  ];

  it("disables every other AI once a conversation has started", () => {
    expect(isPickerSectionDisabled("cursor", "cursor")).toBe(false);
    expect(isPickerSectionDisabled("favorites", "cursor")).toBe(false);
    expect(isPickerSectionDisabled("codex", "cursor")).toBe(true);
    expect(isPickerSectionDisabled("codex", null)).toBe(false);
  });

  it("keeps keyboard cycling on the conversation's AI", () => {
    const sections = ["favorites", "codex", "cursor", "claude"] as const;
    expect(cyclePickerSection(sections, "cursor", 1, "cursor")).toBe("favorites");
    expect(cyclePickerSection(sections, "favorites", 1, "cursor")).toBe("cursor");
    expect(cyclePickerSection(sections, "codex", 1, null)).toBe("cursor");
  });

  it("hides other AIs from favorites and the model list", () => {
    const favorites = new Set(["gpt-5.6-luna", "cursor::cursor-grok-4.6"]);
    expect(modelsForPickerSection(catalog, "favorites", favorites, "cursor").map((model) => model.id)).toEqual([
      "cursor::cursor-grok-4.6",
    ]);
    expect(modelsForPickerSection(catalog, "codex", favorites, "cursor")).toEqual([]);
    expect(modelsForPickerSection(catalog, "cursor", favorites, "cursor").map((model) => model.id)).toEqual([
      "cursor::cursor-grok-4.6",
    ]);
  });

  it("tells people to start a new conversation instead of switching", () => {
    expect(lockedProviderTooltip("Codex")).toBe(
      "Codex isn’t available in this conversation. Start a new conversation to switch.",
    );
  });

  it("puts a started conversation back on its own AI when picker settings drifted", () => {
    const catalog: HearthModelInfo[] = [
      { ...models[0]!, provider: "codex" },
      {
        id: "cursor::claude-opus-4.7",
        displayName: "Claude Opus 4.7",
        description: "Cursor",
        efforts: ["true"],
        defaultEffort: "true",
        supportsImages: true,
        isDefault: false,
        hidden: false,
        provider: "cursor",
      },
    ];
    expect(snapComposerSelection({
      selectedModel: "cursor::claude-opus-4.7",
      selectedEffort: "true",
      threadModel: "gpt-5.6-luna",
      threadEffort: "high",
      lockedProvider: "codex",
      catalog,
    })).toEqual({ model: "gpt-5.6-luna", effort: "high" });
    expect(snapComposerSelection({
      selectedModel: "gpt-5.6-luna",
      selectedEffort: "medium",
      threadModel: "gpt-5.6-luna",
      lockedProvider: "codex",
      catalog,
    })).toEqual({ model: "gpt-5.6-luna", effort: "medium" });
  });

  it("opens a Claude-only computer on Claude instead of an empty ChatGPT list", () => {
    const claude: HearthModelInfo = {
      id: "claude::claude-fable-5-1",
      provider: "claude",
      displayName: "Claude Fable 5.1",
      description: "",
      efforts: ["low", "medium", "high"],
      defaultEffort: "medium",
      supportsImages: true,
      isDefault: true,
      hidden: false,
    };
    expect(snapComposerSelection({
      selectedModel: "gpt-5.6-luna",
      selectedEffort: "medium",
      lockedProvider: null,
      catalog: [claude],
      providers: [
        { id: "codex", installed: false, authenticated: false, status: "unavailable" },
        { id: "claude", installed: true, authenticated: true, status: "ready" },
      ],
    })).toEqual({ model: "claude::claude-fable-5-1", effort: "medium" });
  });
});

describe("visibleEfforts", () => {
  const all = ["low", "medium", "high", "xhigh"];
  it("leaves out the most thorough level unless it is turned on", () => {
    expect(visibleEfforts(all, "medium", false)).toEqual(["low", "medium", "high"]);
    expect(visibleEfforts(all, "medium", true)).toEqual(all);
  });
  it("keeps the level a chat is already on", () => {
    expect(visibleEfforts(all, "xhigh", false)).toEqual(all);
  });
  it("never trims a short menu", () => {
    expect(visibleEfforts(["low", "high"], "low", false)).toEqual(["low", "high"]);
  });
});
