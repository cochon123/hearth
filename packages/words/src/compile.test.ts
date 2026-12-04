import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compile, compiledTableSource, flatten, SOURCE_LANGUAGES } from "./compile";

const SRC = new URL(".", import.meta.url).pathname;

describe("the compiled tables", () => {
  it("are what their sources compile to (run `pnpm --filter @hearth/words compile` after changing a table)", async () => {
    for (const language of SOURCE_LANGUAGES) {
      const files = readdirSync(join(SRC, language)).filter((f) => f.endsWith(".ts"));
      expect(readdirSync(join(SRC, "compiled", language)).sort()).toEqual([...files].sort());
      for (const file of files) {
        const source = (await import(join(SRC, language, file))).default;
        expect(readFileSync(join(SRC, "compiled", language, file), "utf8"), `${language}/${file}`).toBe(compiledTableSource(language, file.replace(/\.ts$/, ""), source));
      }
    }
  });

  it("flattens a table by the paths to its messages", () => {
    expect(flatten({ a: "A", b: { c: "C", "d.e": { f: "F" } } })).toEqual([["a", "A"], ["b.c", "C"], ["b.d.e.f", "F"]]);
  });

  it("refuses a message without a placeholder that ICU would not read back as itself", () => {
    expect(compile("x", "It's the stand-in's number")).toBe("It's the stand-in's number");
    expect(compile("x", "{n} walls")).toEqual([["n"], " walls"]);
    expect(() => compile("x", "Two quotes '' make one")).toThrow(/does not compile to its own text/);
  });
});
