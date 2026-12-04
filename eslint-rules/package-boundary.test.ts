import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Linter } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { packageBoundary } from "./package-boundary.mjs";

let repo = "";

function write(relative: string, text = "export {};\n") {
  const file = path.join(repo, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** Message ids the rule reports for `code` placed in a file of the pretend repo. */
function lint(code: string, file = "packages/engine/src/core/a.js"): string[] {
  const linter = new Linter({ cwd: repo, configType: "flat" });
  const messages = linter.verify(
    code,
    [
      {
        files: ["**/*.js"],
        languageOptions: { ecmaVersion: "latest", sourceType: "module" },
        plugins: { hearth: { rules: { "package-boundary": packageBoundary } } },
        rules: { "hearth/package-boundary": ["error", { forbidden: ["react"] }] },
      },
    ],
    { filename: path.join(repo, file) },
  );
  expect(messages.filter((message) => message.fatal)).toEqual([]);
  return messages.map((message) => message.messageId ?? "");
}

beforeAll(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), "hearth-boundary-"));
  write("src/editor/store.ts");
  write("src/core/file-in-app.ts");
  write("src/core/folder-in-app/index.ts");
  write("packages/engine/src/core/ids.ts");
  write("packages/engine/src/core/folder/index.ts");
  write("packages/engine/scripts/demo.ts");
  write("packages/other/src/thing.ts");
});

afterAll(() => fs.rmSync(repo, { recursive: true, force: true }));

describe("package boundary", () => {
  it("accepts imports that stay inside the package", () => {
    expect(lint('import "@/core/ids"; import "./ids"; import "../../scripts/demo"; import "zod"; import "@hearth/other";')).toEqual([]);
    expect(lint('import "@hearth/other/src/thing"; void import(`@/core/folder`);')).toEqual([]);
  });

  it("refuses the app, however the path is written", () => {
    for (const source of [
      "@/editor/store",
      "../../../../src/editor/store",
      "@/../../../src/editor/store",
      "@hearth/engine/../../src/editor/store",
      "@hearth/other/../../src/editor/store",
      path.join(repo, "src/editor/store"),
    ]) {
      expect(lint(`import ${JSON.stringify(source)};`), source).toEqual(["intoSrc"]);
    }
  });

  it("refuses the app in every kind of import", () => {
    expect(lint('export * from "@/editor/store";')).toEqual(["intoSrc"]);
    expect(lint('export { a } from "@/editor/store";')).toEqual(["intoSrc"]);
    expect(lint('void import("@/editor/store");')).toEqual(["intoSrc"]);
    expect(lint("void import(`@/editor/store`);")).toEqual(["intoSrc"]);
    expect(lint('require("@/editor/store");')).toEqual(["intoSrc"]);
    expect(lint("require(`@/editor/store`);")).toEqual(["intoSrc"]);
    expect(lint('vi.mock("@/editor/store");')).toEqual(["intoSrc"]);
    expect(lint("vi.mock(`@/editor/store`);")).toEqual(["intoSrc"]);
  });

  it("refuses another package reached by path, and the forbidden libraries", () => {
    expect(lint('import "../../../other/src/thing";')).toEqual(["outside"]);
    expect(lint('import "@/../../other/src/thing";')).toEqual(["outside"]);
    expect(lint('import "react"; import "react/jsx-runtime";')).toEqual(["forbidden", "forbidden"]);
  });

  it("reports a package file that the app's own files would hide", () => {
    // Same path in both places.
    expect(lint("", "packages/engine/src/core/file-in-app.js")).toEqual(["shadowed"]);
    // File here, folder with an index there: "@/core/folder-in-app" means both.
    expect(lint("", "packages/engine/src/core/folder-in-app.js")).toEqual(["shadowed"]);
    // Folder with an index here, file there.
    expect(lint("", "packages/engine/src/core/file-in-app/index.js")).toEqual(["shadowed"]);
    expect(lint("", "packages/engine/src/core/ids.js")).toEqual([]);
    expect(lint("", "packages/engine/src/core/folder/index.js")).toEqual([]);
  });
});
