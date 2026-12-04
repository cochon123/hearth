import { describe, expect, it } from "vitest";
import { claudeCatalogModels, claudeCatalogNote, explicitPartnerForModel, ProviderController } from "./provider-controller";
import { BUNDLED_MODEL_MANIFEST, type ModelManifestData } from "./model-manifest";

describe("provider controller model ownership", () => {
  it("leaves shared unprefixed model ids with Codex", () => {
    expect(explicitPartnerForModel("gpt-5.6-sol")).toBeUndefined();
  });

  it("routes explicitly namespaced partner models", () => {
    expect(explicitPartnerForModel("cursor::gpt-5.6-sol")).toBe("cursor");
    expect(explicitPartnerForModel("claude::claude-sonnet-5")).toBe("claude");
  });

  it("keeps unmistakable Cursor-native slugs on Cursor", () => {
    expect(explicitPartnerForModel("cursor-grok-4.6-low")).toBe("cursor");
  });
});

describe("Claude catalog", () => {
  const manifest: ModelManifestData = {
    version: 1, currentModels: {},
    providers: { claudeAgent: {
      defaults: { chat: "claude-fable-5-1" },
      profiles: { opus: { capabilities: { optionDescriptors: [{ id: "effort", options: [{ id: "low" }, { id: "medium" }, { id: "ultrathink" }] }] } } },
      models: [
        { slug: "claude-opus-5-5", name: "Claude Opus 5.5", status: "current", badge: "new", profile: "opus", adapter: { claudeCode: { minVersion: "2.1.280" } } },
        { slug: "claude-fable-5-1", name: "Claude Fable 5.1", status: "current", adapter: { claudeCode: { minVersion: "2.1.257" } } },
        { slug: "claude-sonnet-5", name: "Claude Sonnet 5", status: "current" },
        { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5", status: "legacy" },
      ],
    } },
  };

  it("lists every model the installed Claude supports, in manifest order", () => {
    const models = claudeCatalogModels(manifest, "2.1.282");
    expect(models.map((model) => model.id)).toEqual([
      "claude::claude-opus-5-5", "claude::claude-fable-5-1", "claude::claude-sonnet-5", "claude::claude-haiku-4-5",
    ]);
    expect(models[0]).toMatchObject({ badge: "new", efforts: ["low", "medium"], defaultEffort: "medium", isDefault: false });
    expect(models.find((model) => model.isDefault)?.id).toBe("claude::claude-fable-5-1");
    expect(models[3]?.isLegacy).toBe(true);
  });

  it("hides models that need a newer Claude and moves the default", () => {
    const models = claudeCatalogModels(manifest, "2.1.260");
    expect(models.map((model) => model.id)).not.toContain("claude::claude-opus-5-5");
    expect(claudeCatalogModels(manifest, "2.1.200").find((model) => model.isDefault)?.id).toBe("claude::claude-sonnet-5");
    // a version that cannot be read is not a reason to offer nothing
    expect(claudeCatalogModels(manifest, undefined).length).toBeGreaterThan(0);
  });

  describe("with the manifest Hearth ships, where every current model needs a recent Claude Code", () => {
    const shipped = BUNDLED_MODEL_MANIFEST;
    const current = (shipped.providers?.claudeAgent?.models ?? []).filter((model) => model.status === "current");

    it("offers a model to someone whose Claude Code is older than every current model needs, with a note to update it", () => {
      const needs = current.map((model) => model.adapter?.claudeCode?.minVersion).filter(Boolean) as string[];
      expect(needs.length).toBeGreaterThan(0);
      const models = claudeCatalogModels(shipped, "2.1.10");
      expect(models.length).toBeGreaterThan(0);
      expect(models.some((model) => !model.isLegacy)).toBe(true);
      expect(claudeCatalogNote(shipped, "2.1.10")).toMatch(/Update Claude Code/);
    });

    it("offers the current models, with a note, when the version cannot be read", () => {
      const models = claudeCatalogModels(shipped, undefined);
      expect(models.length).toBeGreaterThan(0);
      expect(models.every((model) => !model.isLegacy)).toBe(true);
      expect(claudeCatalogNote(shipped, undefined)).toMatch(/could not tell which version/);
    });

    it("says nothing, and offers what it did before, to someone whose Claude Code is new enough, or who has none", () => {
      expect(claudeCatalogNote(shipped, "9.9.9")).toBeUndefined();
      expect(claudeCatalogNote(shipped, null)).toBeUndefined();
      expect(claudeCatalogModels(shipped, "9.9.9").length).toBeGreaterThan(0);
    });
  });

  it("offers the newest models an old Claude Code can run, not hidden as legacy, when it can run no current one", () => {
    const old: ModelManifestData = {
      version: 1, currentModels: {},
      providers: { claudeAgent: { profiles: {}, models: [
        { slug: "new-one", name: "New one", status: "current", adapter: { claudeCode: { minVersion: "3.0.0" } } },
        { slug: "old-one", name: "Old one", status: "legacy" },
      ] } },
    };
    const models = claudeCatalogModels(old, "2.0.0");
    expect(models.map((model) => model.id)).toEqual(["claude::old-one"]);
    expect(models[0]!.isLegacy).toBe(false);
    expect(claudeCatalogNote(old, "2.0.0")).toBeTruthy();
    // and where it can run none at all, the current list, with the note
    const none: ModelManifestData = { ...old, providers: { claudeAgent: { profiles: {}, models: [old.providers!.claudeAgent!.models[0]!] } } };
    expect(claudeCatalogModels(none, "2.0.0").map((model) => model.id)).toEqual(["claude::new-one"]);
  });

  it("does not keep a failed reading of Claude's version for the whole session: it reads it again a minute later", () => {
    let version: string | undefined = undefined;
    let now = 0;
    const reads: string[] = [];
    const controller = new ProviderController({
      scratch: () => "", onEvent: () => undefined, onCatalogChange: () => undefined,
      manifest,
      claude: { bin: () => process.execPath, version: () => { reads.push("read"); return version; }, now: () => now },
    });
    const models = () => (controller as unknown as { claudeModels(): { id: string }[] }).claudeModels().map((model) => model.id);
    const first = models();
    expect(first.length).toBeGreaterThan(0); // never empty
    now = 30_000;
    models();
    expect(reads).toHaveLength(1); // not read on every call
    version = "2.1.282";
    now = 61_000;
    expect(models()).toContain("claude::claude-opus-5-5"); // the version is known now, and what needs it is offered
    now = 200_000;
    models();
    expect(reads).toHaveLength(2); // a version that was read is kept
  });

  it("shows the whole list when Claude isn't installed", () => {
    expect(claudeCatalogModels(manifest, null)).toHaveLength(4);
  });
});

describe("partner setup", () => {
  const controller = () => new ProviderController({ scratch: () => "", onEvent: () => undefined, onCatalogChange: () => undefined });
  const model = (id: string, extra: Record<string, unknown> = {}) => ({
    id, provider: "cursor" as const, displayName: id, description: "", efforts: [], defaultEffort: "", supportsImages: true, hidden: false, isDefault: false, ...extra,
  });

  it("takes a partner's refresh and sign-in, and leaves ChatGPT's and every conversation command to the others", async () => {
    const providers = controller();
    expect(await providers.handle({ type: "provider.refresh", provider: "codex" })).toBe(false);
    expect(await providers.handle({ type: "auth.login", method: "chatgpt" })).toBe(false);
    expect(await providers.handle({ type: "auth.login", provider: "codex", method: "chatgpt" })).toBe(false);
    expect(await providers.handle({ type: "turn.interrupt", threadId: "th_1" })).toBe(false);
  });

  it("names no partner for a model that is ChatGPT's, even where a partner offers a model of the same name", async () => {
    const providers = controller();
    providers.acceptModels("cursor", [model("cursor::gpt-5.6-sol")]);
    expect(await providers.select({ model: "gpt-5.6-sol", effort: "medium" })).toBeUndefined();
  });

  it("names the partner a choice is for, with the model as the partner calls it", async () => {
    const providers = controller();
    providers.acceptModels("cursor", [model("cursor::auto", { isDefault: true }), model("cursor::composer-2")]);
    expect(await providers.select({ model: "cursor::composer-2", effort: "medium" })).toMatchObject({ provider: "cursor", model: "composer-2" });
  });

  it("offers the model a partner has by default under the partner's own name, or `default` where it has said nothing", () => {
    const providers = controller();
    providers.acceptModels("cursor", [model("cursor::composer-2"), model("cursor::auto", { isDefault: true })]);
    expect(providers.defaultModel("cursor")).toBe("auto");
    expect(providers.defaultModel("grok")).toBe("default");
  });
});
