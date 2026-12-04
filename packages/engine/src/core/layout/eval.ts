import { DEFAULT_LAYOUT_MODULE } from "./api";
import { MAX_LAYOUT_SOURCE_CHARS } from "./types";

const BLOCKED = /\b(?:require|process|fetch|XMLHttpRequest|importScripts|eval|Function|window|document|globalThis|Deno|Bun)\b/;

export function transpileLayoutModule(source: string): string {
  let s = source.replace(/^\uFEFF/, "");
  s = s.replace(/import\s+type\s+[\s\S]*?from\s+["']hearth\/layout["']\s*;?/g, "");
  s = s.replace(/import\s*\*\s*as\s+(\w+)\s*from\s*["']hearth\/layout["']\s*;?/g, "const $1 = hearthLayout;");
  s = s.replace(/import\s*\{([^}]*)\}\s*from\s*["']hearth\/layout["']\s*;?/g, (_m, inner: string) => {
    const names = inner
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && !part.startsWith("type "))
      .map((part) => {
        const aliased = part.match(/^(\w+)\s+as\s+(\w+)$/);
        if (aliased) return aliased[2]!;
        return part;
      });
    return `const { ${names.join(", ")} } = hearthLayout;`;
  });
  if (/from\s+["']hearth\/layout["']/.test(s)) {
    throw new Error("That layout program could not import the layout helpers.");
  }
  if (/\bimport\s+/.test(s)) {
    throw new Error("Layout programs may only use the layout helpers.");
  }
  s = s.replace(/export\s+type\s+[^;]+;?/g, "");
  s = s.replace(/export\s+interface\s+\w+\s*\{[\s\S]*?\n\}/g, "");
  s = s.replace(/export\s+default\s+/, "return ");
  s = s.replace(/function\s+(\w*)\s*\(([^)]*)\)/g, (_m, name: string, inner: string) => {
    const params = inner.replace(/(\w+)\s*:\s*[A-Za-z_$][\w$.<>[\]|&\s]*/g, "$1");
    return `function ${name}(${params})`.replace("function  (", "function (");
  });
  s = s.replace(/\(([^)]*)\)\s*(?::\s*[A-Za-z_$][\w$.<>[\]|&\s,]*)?\s*=>/g, (_m, inner: string) => {
    const params = inner.replace(/(\w+)\s*:\s*[A-Za-z_$][\w$.<>[\]|&\s]*/g, "$1");
    return `(${params}) =>`;
  });
  s = s.replace(/\)\s*:\s*[A-Za-z_$][\w$.<>[\]|&\s,]*\{/g, ") {");
  s = s.replace(/:\s*[A-Za-z_$][\w$.<>[\]|&\s,]*(\s*=)/g, "$1");
  s = s.replace(/\sas\s+[A-Za-z_$][\w$.<>[\]|]*/g, "");
  s = s.replace(/\ssatisfies\s+[A-Za-z_$][\w$.<>[\]|]*/g, "");
  return s;
}

export function compileLayoutProgram(source: string | undefined): (hearthLayout: unknown, ctx: unknown) => unknown {
  const text = (source ?? DEFAULT_LAYOUT_MODULE).trim();
  if (!text) throw new Error("The layout program is empty.");
  if (text.length > MAX_LAYOUT_SOURCE_CHARS) {
    throw new Error("That layout program is too large.");
  }
  if (BLOCKED.test(text)) {
    throw new Error("That layout program is not allowed to use those helpers.");
  }
  const js = transpileLayoutModule(text);
  if (BLOCKED.test(js)) {
    throw new Error("That layout program is not allowed to use those helpers.");
  }
  return new Function("hearthLayout", "ctx", `"use strict";\n${js}`) as (
    hearthLayout: unknown,
    ctx: unknown,
  ) => unknown;
}
