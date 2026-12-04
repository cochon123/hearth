// The fake programs of the checks (`scripts/fake-claude.mjs`, `scripts/fake-acp.mjs`, `scripts/fake-codex-app-server.mjs`) are for tests and the real-app-check only: nothing of `scripts/` is in what is shipped.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("what is shipped", () => {
  it("is the built files and nothing from scripts/, so a fake provider never reaches an install", () => {
    const config = fs.readFileSync(path.join(process.cwd(), "desktop/electron-builder.yml"), "utf8");
    const files = config.slice(config.indexOf("\nfiles:"), config.indexOf("\nextraResources:")).split("\n").map((l) => l.trim()).filter((l) => l.startsWith("- "));
    expect(files).toEqual(['- desktop/dist/*.cjs', '- package.json', '- "!**/node_modules/**"', '- "!desktop/dist/**/*.map"']);
    const resources = config.slice(config.indexOf("\nextraResources:"), config.indexOf("\npublish:"));
    expect(resources).not.toMatch(/scripts\//);
    expect(resources).not.toMatch(/fake-/);
  });

  it("is not reachable from the built desktop or daemon files either: they do not name the fake programs", () => {
    for (const built of ["desktop/dist/main.cjs", "desktop/dist/hearth-daemon.cjs"]) {
      const file = path.join(process.cwd(), built);
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, "utf8");
      for (const name of ["fake-claude", "HEARTH_FAKE_CLAUDE", "fake-acp", "HEARTH_FAKE_ACP"]) expect(text, `${built} names ${name}`).not.toContain(name);
    }
  });
});
