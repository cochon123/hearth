import { describe, expect, it } from "vitest";
import {
  attachmentHint,
  classifyImageFile,
  scaledSize,
  MAX_ATTACHMENTS,
  MAX_ATTACHMENT_BYTES,
} from "./attachments";

function file(partial: { type?: string; name?: string; size?: number }) {
  return {
    type: partial.type ?? "image/png",
    name: partial.name ?? "plan.png",
    size: partial.size ?? 1024,
  };
}

describe("attachment limits", () => {
  it("accepts png/jpeg/webp/gif", () => {
    expect(classifyImageFile(file({ type: "image/png" }), 0)).toEqual({ ok: true, mime: "image/png" });
    expect(classifyImageFile(file({ type: "image/jpeg" }), 0)).toEqual({
      ok: true,
      mime: "image/jpeg",
    });
    expect(classifyImageFile(file({ type: "image/webp" }), 0)).toEqual({
      ok: true,
      mime: "image/webp",
    });
    expect(classifyImageFile(file({ type: "image/gif" }), 0)).toEqual({ ok: true, mime: "image/gif" });
    expect(classifyImageFile(file({ type: "", name: "snap.JPG" }), 0)).toEqual({
      ok: true,
      mime: "image/jpeg",
    });
  });

  it("rejects other types", () => {
    expect(classifyImageFile(file({ type: "application/pdf", name: "plan.pdf" }), 0)).toEqual({
      ok: false,
      reason: "type",
    });
    expect(attachmentHint("type")).toMatch(/PNG/);
  });

  it("rejects files over 10 MB", () => {
    expect(classifyImageFile(file({ size: MAX_ATTACHMENT_BYTES + 1 }), 0)).toEqual({
      ok: false,
      reason: "size",
    });
  });

  it("caps at 8 attachments", () => {
    expect(classifyImageFile(file({}), MAX_ATTACHMENTS)).toEqual({ ok: false, reason: "limit" });
  });
});

describe("downscale math", () => {
  it("leaves images within 2048px alone", () => {
    expect(scaledSize(1920, 1080)).toEqual({ width: 1920, height: 1080, scaled: false });
  });

  it("scales the long edge to 2048", () => {
    expect(scaledSize(4096, 2048)).toEqual({ width: 2048, height: 1024, scaled: true });
  });
});
