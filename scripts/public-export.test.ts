import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { findPrivateImports } from "./public-export.mjs";
import { isPrivatePath } from "./public-paths.mjs";

const root = path.resolve(import.meta.dirname, "..");
const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" })
  .split("\0")
  .filter((file) => file && fs.existsSync(path.join(root, file)));

describe("the public copy", () => {
  it("leaves out the deliverable generators", () => {
    for (const file of ["src/export/pdf.ts", "src/delivery/server/main.ts", "packages/compiler/src/drawings/dxf.ts", "packages/compiler/src/drawings/sheet.ts", "deploy/vps/README.md"]) {
      expect(isPrivatePath(file), file).toBe(true);
    }
    for (const file of ["src/export/send.ts", "src/delivery/client.ts", "SETUP.md", "LICENSE"]) {
      expect(isPrivatePath(file), file).toBe(false);
    }
  });

  it("finds every way of importing a private file", () => {
    // Written broken up ("imp_ort"), so that this test's own source does not read as importing them.
    const code = (text: string) => text.replaceAll("_", "");
    const tree: Record<string, string> = {
      "packages/compiler/package.json": JSON.stringify({ name: "@hearth/compiler", exports: { ".": "./src/index.ts", "./drawings": "./src/drawings/index.ts" } }),
      "packages/compiler/src/drawings/index.ts": "",
      "src/export/pdf.ts": "",
      "src/a.ts": code('const m = await imp_ort(/* @vite-ignore */ "./export/pdf");'),
      "src/b.ts": code("const m = await imp_ort(`./export/pdf.ts`);"),
      "src/c.test.ts": code('vi.do_Mock("@/export/pdf", () => ({}));'),
      "src/d.ts": code('imp_ort text fr_om "./export/pdf.ts?raw";'),
      "src/e.ts": code('export { drawingDxf } fr_om "@hearth/compiler/drawings";'),
      "src/f.ts": code('const m = imp_ort /* note */ ("./export/pdf");'),
      "src/fine.ts": code('imp_ort { x } fr_om "./export/download";'),
    };
    const leaks = findPrivateImports(Object.keys(tree), (file: string) => tree[file]!);
    expect(leaks.map((leak: string) => leak.split(" -> ")[0]).sort()).toEqual(["src/a.ts", "src/b.ts", "src/c.test.ts", "src/d.ts", "src/e.ts", "src/f.ts"]);
  });

  it("has no public file importing a private one", () => {
    const leaks = findPrivateImports(files, (file: string) => fs.readFileSync(path.join(root, file), "utf8"));
    expect(leaks).toEqual([]);
  });
});
