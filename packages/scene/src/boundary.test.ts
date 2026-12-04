/**
 * The lint boundary, run on the repository's own configuration: `three` is allowed in the scene and in no other package; React and the other screen libraries are allowed in none of them; the
 * scene does not reach into the model, the engine or the compiler's files.
 */
import { resolve } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repo = resolve(__dirname, "../../..");
const eslint = new ESLint({ cwd: repo });

/** The rules that fire on `code` placed in a file of the package. */
async function lint(pkg: string, code: string, file = "src/probe.ts"): Promise<string[]> {
  const results = await eslint.lintText(code, { filePath: resolve(repo, "packages", pkg, file) });
  return results.flatMap((r) => r.messages).filter((m) => m.severity === 2).map((m) => `${m.ruleId}: ${m.message}`);
}

describe("the scene's lint boundary", () => {
  it("three is allowed in the scene", async () => {
    expect(await lint("scene", 'import { Group } from "three";\nexport const g = new Group();\n')).toEqual([]);
  });

  for (const pkg of ["engine", "rules", "model", "compiler"]) {
    it(`three is refused in ${pkg}`, async () => {
      const out = await lint(pkg, 'import { Group } from "three";\nexport const g = new Group();\n');
      expect(out.some((m) => m.includes("package-boundary") && m.includes("three")), `${pkg}: ${out.join("; ")}`).toBe(true);
    });
  }

  it("React, the React renderer for three, and the rest of the screen libraries are refused in the scene", async () => {
    for (const name of ["react", "react-dom", "@react-three/fiber", "@react-three/drei", "zustand", "next/image"]) {
      const out = await lint("scene", `import x from "${name}";\nexport default x;\n`);
      expect(out.some((m) => m.includes("package-boundary")), name).toBe(true);
    }
  });

  it("the scene does not read the model, the engine, the rules or the compiler's files", async () => {
    for (const name of ["@hearth/model", "@hearth/engine/src/core/model/types", "@hearth/rules", "@hearth/compiler/src/compile"]) {
      const out = await lint("scene", `import x from "${name}";\nexport default x;\n`);
      expect(out.length, name).toBeGreaterThan(0);
    }
  });

  it("and it does not import from src/", async () => {
    const out = await lint("scene", 'import x from "../../../src/three/geometry";\nexport default x;\n');
    expect(out.some((m) => m.includes("package-boundary"))).toBe(true);
  });
});
