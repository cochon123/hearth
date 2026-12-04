import { describe, expect, it } from "vitest";
import { buildDesktopMain } from "../../desktop/scripts/build-main.mjs";

describe("the desktop's main bundle", () => {
  it("builds: code under packages/ is read as TypeScript, so a generic arrow parses", async () => {
    const result = await buildDesktopMain({ write: false });
    const files = result.outputFiles.map((f: { path: string }) => f.path.split("/").pop());
    expect(files).toEqual(expect.arrayContaining(["main.cjs", "preload.cjs", "hearth-daemon.cjs"]));
  }, 60_000);
});
