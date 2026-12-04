import { describe, expect, it } from "vitest";
import {
  humanizeModelSlug,
  impliedPartner,
  mergeStudioCatalogs,
  modelSelectionForCatalog,
  parseProviderModel,
  partnerOwnsUnqualifiedId,
  providerModelId,
  resolveStudioModel,
  selectedModelLabel,
  prettyModelName,
  splitEffortSuffix,
  triggerModelLabel,
  deriveLockedStudioProvider,
  offeredProviders,
  PROVIDER_LABELS,
  resolvePreferredStudioProvider,
  STUDIO_PROVIDER_IDS,
} from "./providers";
import { snapComposerSelection } from "@/editor/chat/composer/model-picker";

const cursorGrok = {
  id: "cursor::cursor-grok-4.6",
  provider: "cursor" as const,
  displayName: "Cursor Grok 4.6",
};
const cursorComposer = {
  id: "cursor::composer-2",
  provider: "cursor" as const,
  displayName: "Composer 2.5",
};
const cursorGpt = {
  id: "cursor::gpt-5.4",
  provider: "cursor" as const,
  displayName: "GPT-5.4",
};
const codexGpt = {
  id: "gpt-5.4",
  provider: "codex" as const,
  displayName: "GPT-5.4",
};
const catalog = [codexGpt, cursorGrok, cursorComposer, cursorGpt];

describe("provider model routing", () => {
  it("keeps Codex model ids compatible with existing conversations", () => {
    expect(providerModelId("codex", "gpt-6-astra")).toBe("gpt-6-astra");
    expect(parseProviderModel("gpt-6-astra")).toEqual({ provider: "codex", model: "gpt-6-astra" });
  });

  it("round-trips every additional provider without ambiguous model ids", () => {
    for (const provider of ["claude", "cursor", "opencode", "grok", "antigravity"] as const) {
      const value = providerModelId(provider, "model:latest/v2");
      expect(parseProviderModel(value)).toEqual({ provider, model: "model:latest/v2" });
    }
  });

  it("does not treat a Cursor native slug as a Codex model", () => {
    const resolved = resolveStudioModel("cursor-grok-4.6-low", catalog);
    expect(resolved).toMatchObject({
      provider: "cursor",
      model: "cursor-grok-4.6",
      id: "cursor::cursor-grok-4.6",
      effort: "low",
    });
  });

  it("keeps shared slugs on Codex when the user picked them without a prefix", () => {
    expect(resolveStudioModel("gpt-5.4", catalog)).toMatchObject({
      provider: "codex",
      model: "gpt-5.4",
      id: "gpt-5.4",
    });
  });

  it("routes partner-only slugs to that partner", () => {
    expect(resolveStudioModel("composer-2", catalog)).toMatchObject({
      provider: "cursor",
      model: "composer-2",
      id: "cursor::composer-2",
    });
  });

  it("honors an explicit provider prefix", () => {
    expect(resolveStudioModel("cursor::gpt-5.4", catalog)).toMatchObject({
      provider: "cursor",
      model: "gpt-5.4",
      id: "cursor::gpt-5.4",
    });
  });

  it("routes namespaced Cursor slugs even before the catalog loads", () => {
    expect(resolveStudioModel("cursor-grok-4.6-low", [])).toMatchObject({
      provider: "cursor",
      model: "cursor-grok-4.6",
      id: "cursor::cursor-grok-4.6",
      effort: "low",
    });
  });
});

describe("studio catalogs", () => {
  it("hides Cursor-owned slugs from the ChatGPT list", () => {
    const merged = mergeStudioCatalogs(
      [
        { id: "cursor-grok-4.6-low", provider: "codex" as const, displayName: "cursor-grok-4.6-low" },
        { id: "gpt-5.4", provider: "codex" as const, displayName: "GPT-5.4" },
      ],
      [cursorGrok, cursorGpt],
    );
    expect(merged.map((model) => model.id)).toEqual(["gpt-5.4", "cursor::cursor-grok-4.6", "cursor::gpt-5.4"]);
  });

  it("recognizes namespaced Cursor slugs even with an effort suffix", () => {
    expect(partnerOwnsUnqualifiedId("cursor-grok-4.6-low", [cursorGrok])).toBe(true);
    expect(partnerOwnsUnqualifiedId("gpt-5.4", [cursorGpt])).toBe(false);
    expect(impliedPartner("cursor-grok-4.6-low")).toBe("cursor");
    expect(splitEffortSuffix("cursor-grok-4.6-low")).toEqual({ base: "cursor-grok-4.6", effort: "low" });
  });
});

describe("model labels", () => {
  it("shows the catalog name, not the wire id", () => {
    expect(selectedModelLabel("cursor-grok-4.6-low", catalog)).toBe("Grok 4.6");
    expect(triggerModelLabel(cursorComposer)).toBe("Composer 2.5");
    expect(prettyModelName({ id: "cursor::grok-4.6", provider: "cursor", displayName: "grok-4.6" })).toBe("Grok 4.6");
    expect(prettyModelName({ id: "cursor::cursor-grok-4.6", provider: "cursor", displayName: "grok-4.6" })).toBe("Grok 4.6");
    expect(prettyModelName({
      id: "cursor::grok-4.6[effort=high,fast=true]",
      provider: "cursor",
      displayName: "grok-4.6[effort=high,fast=true]",
    })).toBe("Grok 4.6");
    expect(humanizeModelSlug("cursor-grok-4.6-low")).toBe("Cursor Grok 4.6");
    expect(humanizeModelSlug("claude-opus-4-8")).toBe("Claude Opus 4.8");
  });
});

describe("locked provider", () => {
  it("stays unset until a conversation has started", () => {
    expect(deriveLockedStudioProvider({
      started: false,
      threadModel: "cursor::cursor-grok-4.6",
      selectedModel: "cursor::cursor-grok-4.6",
      catalog,
    })).toBeNull();
  });

  it("locks to the conversation's AI, not a later picker draft", () => {
    expect(deriveLockedStudioProvider({
      started: true,
      threadModel: "cursor::cursor-grok-4.6",
      selectedModel: "gpt-5.4",
      catalog,
    })).toBe("cursor");
  });

  it("falls back to the selected model while the first turn is starting", () => {
    expect(deriveLockedStudioProvider({
      started: true,
      selectedModel: "claude::claude-sonnet-5",
      catalog,
    })).toBe("claude");
  });
});

describe("model selection when ChatGPT is missing", () => {
  const claude = {
    id: "claude::claude-fable-5-1",
    provider: "claude" as const,
    displayName: "Claude Fable 5.1",
    isDefault: true,
  };
  const luna = { id: "gpt-5.6-luna", provider: "codex" as const, displayName: "Luna", isDefault: true };

  it("moves a fresh install onto the signed-in Claude model", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [claude], [
      { id: "codex", installed: false, authenticated: false, status: "unavailable" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ])).toEqual({ model: "claude::claude-fable-5-1", provider: "claude" });
  });

  it("still lists Claude when it is installed but not signed in yet", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [claude], [
      { id: "codex", installed: false, authenticated: false, status: "unavailable" },
      { id: "claude", installed: true, authenticated: false, status: "setup" },
    ]).provider).toBe("claude");
  });

  it("keeps ChatGPT when that model is actually available", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [luna, claude], [
      { id: "codex", installed: true, authenticated: true, status: "ready" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ])).toEqual({ model: "gpt-5.6-luna", provider: "codex" });
  });

  it("does not jump away while a provider catalog is still loading", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [claude], [
      { id: "codex", installed: true, authenticated: false, status: "loading" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ]).provider).toBe("codex");
  });

  it("moves off installed but unconnected ChatGPT when Claude is signed in", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [claude], [
      { id: "codex", installed: true, authenticated: false, status: "setup" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ])).toEqual({ model: "claude::claude-fable-5-1", provider: "claude" });
  });

  it("uses the account's explicit provider preference as the default", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [luna, claude], [
      { id: "codex", installed: true, authenticated: false, status: "setup" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ], "claude")).toEqual({ model: "claude::claude-fable-5-1", provider: "claude" });
  });

  it("keeps a saved usable model when the account default differs", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [luna, claude], [
      { id: "codex", installed: true, authenticated: true, status: "ready" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ], "claude")).toEqual({ model: "gpt-5.6-luna", provider: "codex" });
  });

  it("applies a provider preference immediately when the user changes it", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [luna, claude], [
      { id: "codex", installed: true, authenticated: true, status: "ready" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ], "claude", true)).toEqual({ model: "claude::claude-fable-5-1", provider: "claude" });
  });

  it("offers an installed partner for sign-in when no provider is connected", () => {
    const cursor = { ...claude, id: "cursor::default", provider: "cursor" as const, displayName: "Cursor Default" };
    expect(modelSelectionForCatalog("gpt-5.6-luna", [cursor], [
      { id: "codex", installed: true, authenticated: false, status: "setup" },
      { id: "cursor", installed: true, authenticated: false, status: "setup" },
    ])).toEqual({ model: "cursor::default", provider: "cursor" });
  });

  it("keeps a signed-in ChatGPT choice when its model list is empty", () => {
    expect(modelSelectionForCatalog("gpt-5.6-luna", [claude], [
      { id: "codex", installed: true, authenticated: true, status: "ready" },
      { id: "claude", installed: true, authenticated: true, status: "ready" },
    ])).toEqual({ model: "gpt-5.6-luna", provider: "codex" });
  });
});

describe("Grok Build, which Cursor became", () => {
  const providers = (cursorInstalled: boolean, grokInstalled: boolean) => [
    { id: "codex" as const, installed: true, authenticated: false },
    { id: "grok" as const, installed: grokInstalled, authenticated: grokInstalled },
    { id: "cursor" as const, installed: cursorInstalled, authenticated: cursorInstalled },
  ];

  it("is named Grok Build and comes before the older Cursor", () => {
    expect(PROVIDER_LABELS.grok).toBe("Grok Build");
    expect(STUDIO_PROVIDER_IDS.indexOf("grok")).toBeLessThan(STUDIO_PROVIDER_IDS.indexOf("cursor"));
  });

  it("moves a saved preference for Cursor to Grok Build where Grok Build is on the computer", () => {
    expect(resolvePreferredStudioProvider(providers(true, true), "cursor")).toBe("grok");
    expect(resolvePreferredStudioProvider(providers(false, true), "cursor")).toBe("grok");
    expect(resolvePreferredStudioProvider(providers(true, false), "cursor")).toBe("cursor");
  });

  it("never picks the older Cursor by itself beside Grok Build, even signed in where Grok Build is not", () => {
    const both = [
      { id: "codex" as const, installed: false, authenticated: false },
      { id: "grok" as const, installed: true, authenticated: false },
      { id: "cursor" as const, installed: true, authenticated: true },
    ];
    expect(resolvePreferredStudioProvider(both)).toBe("grok");
    // where it is the only way in, it is chosen as before
    expect(resolvePreferredStudioProvider(providers(true, false))).toBe("cursor");
  });

  it("lists the older Cursor only where it is the way in, or the open conversation's", () => {
    expect(offeredProviders(providers(true, true)).map((p) => p.id)).toEqual(["codex", "grok"]);
    expect(offeredProviders(providers(false, true)).map((p) => p.id)).toEqual(["codex", "grok"]);
    expect(offeredProviders(providers(true, true), "cursor").map((p) => p.id)).toEqual(["codex", "grok", "cursor"]);
    expect(offeredProviders(providers(true, false)).map((p) => p.id)).toEqual(["codex", "grok", "cursor"]);
    expect(offeredProviders(providers(false, false)).map((p) => p.id)).toEqual(["codex", "grok"]);
  });

  it("moves new conversations off a Cursor model, but a Cursor conversation keeps it", () => {
    const models = [
      { id: "grok::grok-4.7", provider: "grok" as const, displayName: "Grok 4.7", isDefault: true },
      { id: "cursor::grok-4.6", provider: "cursor" as const, displayName: "Grok 4.6", isDefault: false },
    ];
    const ready = [
      { id: "grok" as const, installed: true, authenticated: true, status: "ready" as const },
      { id: "cursor" as const, installed: true, authenticated: true, status: "ready" as const },
    ];
    expect(modelSelectionForCatalog("cursor::grok-4.6", models, ready)).toEqual({ model: "grok::grok-4.7", provider: "grok" });
    expect(snapComposerSelection({
      selectedModel: "grok::grok-4.7", selectedEffort: "high", threadModel: "cursor::grok-4.6", threadEffort: "high",
      lockedProvider: "cursor", switchedThread: true, catalog: models.map((m) => ({ ...m, efforts: [], defaultEffort: "", supportsImages: true, hidden: false, description: "" })), providers: ready,
    }).model).toBe("cursor::grok-4.6");
  });

  it("keeps a saved Cursor conversation's model routed to Cursor", () => {
    expect(resolveStudioModel("cursor::grok-4.6", [])).toMatchObject({ provider: "cursor", model: "grok-4.6" });
    expect(resolveStudioModel("cursor-grok-4.6-low", [])).toMatchObject({ provider: "cursor" });
  });

  it("names a Grok Build model by its own name", () => {
    expect(prettyModelName({ id: "grok::grok-4.7", provider: "grok", displayName: "Grok 4.7" })).toBe("Grok 4.7");
  });
});
