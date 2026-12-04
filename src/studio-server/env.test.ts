import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadStudioEnv } from "./env";

const KEYS = ["STUDIO_ENV_A", "STUDIO_ENV_B", "STUDIO_ENV_C", "STUDIO_ENV_D"] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
afterEach(() => {
  for (const key of KEYS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
});

function folder(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "studio-env-"));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

describe("the studio server's .env files", () => {
  it("reads them in Next's order: .env.<mode>.local, .env.local, .env.<mode>, .env; the first to name a setting wins", () => {
    const dir = folder({
      ".env": "STUDIO_ENV_A=base\nSTUDIO_ENV_B=base\nSTUDIO_ENV_C=base\nSTUDIO_ENV_D=base\n",
      ".env.production": "STUDIO_ENV_B=mode\nSTUDIO_ENV_C=mode\nSTUDIO_ENV_D=mode\n",
      ".env.local": "STUDIO_ENV_C=local\nSTUDIO_ENV_D=local\n",
      ".env.production.local": "STUDIO_ENV_D=mode-local\n",
      ".env.development": "STUDIO_ENV_A=development\n",
    });
    for (const key of KEYS) delete process.env[key];
    expect(loadStudioEnv(dir, "production")).toEqual([".env.production.local", ".env.local", ".env.production", ".env"]);
    expect(KEYS.map((key) => process.env[key])).toEqual(["base", "mode", "local", "mode-local"]);
  });

  it("never replaces what the real environment already says, and says nothing when there is no file", () => {
    const dir = folder({ ".env.local": "STUDIO_ENV_A=from-file\nSTUDIO_ENV_B=from-file\n" });
    process.env.STUDIO_ENV_A = "from-the-shell";
    delete process.env.STUDIO_ENV_B;
    expect(loadStudioEnv(dir, "development")).toEqual([".env.local"]);
    expect(process.env.STUDIO_ENV_A).toBe("from-the-shell");
    expect(process.env.STUDIO_ENV_B).toBe("from-file");
    expect(loadStudioEnv(folder({}), "development")).toEqual([]);
  });
});
