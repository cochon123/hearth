import { readFileSync, globSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FULL_ONLY } from "./vitest.tiers.mts";
import { IS_PUBLIC_COPY, isPrivatePath } from "./scripts/public-paths.mjs";

// The list of what the everyday tier leaves out is read by the test configuration, and shown in a document: this holds the three to each other.
describe("the test tiers", () => {
  const doc = readFileSync("docs/test-tiers.md", "utf8");

  it("name only files that exist, each once", () => {
    const seen = new Set<string>();
    for (const [path] of FULL_ONLY) {
      expect(seen.has(path), `${path} is listed twice`).toBe(false);
      seen.add(path);
      // The public copy has no private tests (scripts/public-paths.mjs); this one keeps them all.
      if (IS_PUBLIC_COPY && isPrivatePath(path)) continue;
      expect(globSync(path).length, `${path} matches no file`).toBeGreaterThan(0);
    }
  });

  it("are all in the document, and the document names the files each glob stands for", () => {
    for (const [path] of FULL_ONLY) {
      for (const file of globSync(path)) expect(doc.includes(`\`${file}\``), `${file} is not in docs/test-tiers.md (node scripts/test-tiers-table.mjs)`).toBe(true);
    }
  });

  it("leave the timing tests to their own project, and no test of the list is one", () => {
    for (const [path] of FULL_ONLY) expect(path).not.toMatch(/\.performance\./);
  });
});
