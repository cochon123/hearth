// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { developmentSetting } from "./dev-setting";
import { newExteriorEnabled } from "./new-exterior";

afterEach(() => {
  vi.unstubAllEnvs();
  window.localStorage.clear();
});

describe("a development setting", () => {
  it("is on in development, and the environment and the browser key switch it either way", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(developmentSetting("X_ENV", "x.key")).toBe(true);
    vi.stubEnv("X_ENV", "0");
    expect(developmentSetting("X_ENV", "x.key")).toBe(false);
    vi.stubEnv("X_ENV", "");
    window.localStorage.setItem("x.key", "0");
    expect(developmentSetting("X_ENV", "x.key")).toBe(false);
    window.localStorage.setItem("x.key", "1");
    expect(developmentSetting("X_ENV", "x.key")).toBe(true);
  });

  it("is off in a production build whatever the environment variable and the browser key say: the build is checked first", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("X_ENV", "1");
    window.localStorage.setItem("x.key", "1");
    expect(developmentSetting("X_ENV", "x.key")).toBe(false);
    expect(newExteriorEnabled()).toBe(false);
    vi.stubEnv("HEARTH_NEW_EXTERIOR", "1");
    window.localStorage.setItem("hearth.newExterior", "1");
    expect(newExteriorEnabled()).toBe(false);
  });

  it("is off in the test runs, which are not development", () => {
    vi.stubEnv("NODE_ENV", "test");
    expect(newExteriorEnabled()).toBe(false);
  });

  it("is on in development for the exterior, with its own switch", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(newExteriorEnabled()).toBe(true);
  });
});
