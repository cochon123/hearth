import { expect, it } from "vitest";
import { assertTrustedStudioFrame } from "./ipc-security";
it("accepts only the live studio main frame, including when a subframe shares its origin", () => {
  const origin = "http://127.0.0.1:4791";
  const mainFrame = { url: origin + "/" };
  const studio = { mainFrame, isDestroyed: () => false };
  expect(() => assertTrustedStudioFrame({ sender: studio, senderFrame: mainFrame }, studio, origin)).not.toThrow();
  for (const senderFrame of [null, { url: origin }, { url: "https://evil.test" }]) {
    expect(() => assertTrustedStudioFrame({ sender: studio, senderFrame }, studio, origin)).toThrow();
  }
  expect(() => assertTrustedStudioFrame({ sender: { ...studio }, senderFrame: mainFrame }, studio, origin)).toThrow();
  expect(() => assertTrustedStudioFrame({ sender: studio, senderFrame: mainFrame }, undefined, origin)).toThrow();
  mainFrame.url = "https://evil.test";
  expect(() => assertTrustedStudioFrame({ sender: studio, senderFrame: mainFrame }, studio, origin)).toThrow();
});
