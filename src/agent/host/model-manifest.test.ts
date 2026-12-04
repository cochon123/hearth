import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BUNDLED_MODEL_MANIFEST,
  compareSemver,
  parseModelManifest,
  type ModelManifestData,
} from "./model-manifest";

function manifest(updatedAt: string, slugs: string[]): ModelManifestData {
  return {
    version: 1, updatedAt, currentModels: {},
    providers: { claudeAgent: { defaults: { chat: slugs[0] }, profiles: {}, models: slugs.map((slug) => ({ slug, name: slug, status: "current" })) } },
  };
}

describe("model manifest", () => {
  it("rejects manifests that point at missing models or profiles", () => {
    const valid = manifest("2026-09-01T00:00:00Z", ["a", "b"]);
    expect(parseModelManifest(valid)).not.toBeNull();
    expect(parseModelManifest({ ...valid, version: 2 })).toBeNull();
    const catalog = valid.providers!.claudeAgent!;
    const withCatalog = (patch: object) => ({ ...valid, providers: { claudeAgent: { ...catalog, ...patch } } });
    expect(parseModelManifest(withCatalog({ defaults: { chat: "missing" } }))).toBeNull();
    expect(parseModelManifest(withCatalog({ models: [...catalog.models, catalog.models[0]] }))).toBeNull();
    expect(parseModelManifest(withCatalog({ models: [{ ...catalog.models[0], profile: "nope" }] }))).toBeNull();
    expect(parseModelManifest(withCatalog({ models: [{ ...catalog.models[0], adapter: { claudeCode: { minVersion: "soon" } } }] }))).toBeNull();
  });

  it("compares release versions numerically", () => {
    expect(compareSemver("2.1.282", "2.1.280")).toBeGreaterThan(0);
    expect(compareSemver("2.1.99", "2.1.100")).toBeLessThan(0);
    expect(compareSemver("2.1", "2.1.0")).toBe(0);
  });
});

describe("the manifest that ships with Hearth", () => {
  it("is valid, names the providers Hearth reads, and says when it was made", () => {
    expect(parseModelManifest(BUNDLED_MODEL_MANIFEST)).not.toBeNull();
    expect(Object.keys(BUNDLED_MODEL_MANIFEST.providers ?? {})).toEqual(expect.arrayContaining(["claudeAgent"]));
    expect(Date.parse(BUNDLED_MODEL_MANIFEST.updatedAt ?? "")).toBeGreaterThan(Date.parse("2026-11-01T00:00:00Z"));
  });

  it("is the only one Hearth reads: nothing in the host fetches a manifest from anywhere", () => {
    const dir = path.dirname(new URL(import.meta.url).pathname);
    for (const file of ["model-manifest.ts", "provider-controller.ts"]) {
      const text = fs.readFileSync(path.join(dir, file), "utf8");
      expect(text, file).not.toMatch(/raw\.githubusercontent|MODEL_MANIFEST_URL|ModelManifestStore|\bfetch\(/);
    }
  });
});
