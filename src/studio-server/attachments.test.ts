import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const scratch = await mkdtemp(join(tmpdir(), "hearth-attachment-test-"));

import { POST } from "./attachments";

beforeAll(() => { process.env.HEARTH_ATTACHMENT_DIR = scratch; });
afterAll(async () => { delete process.env.HEARTH_ATTACHMENT_DIR; await rm(scratch, { recursive: true, force: true }); });

describe("attachment upload", () => {
  it("saves a file and returns the path the agent can read", async () => {
    const form = new FormData();
    form.set("file", new File(["measurements"], "survey.pdf", { type: "application/pdf" }));
    const response = await POST(new Request("http://localhost/api/attachments", { method: "POST", body: form }));
    expect(response.status).toBe(200);
    const result = await response.json() as { name: string; path: string; bytes: number };
    expect(result.name).toBe("survey.pdf");
    expect(result.bytes).toBe(12);
    expect(await readFile(result.path, "utf8")).toBe("measurements");
  });

  it("rejects uploads from another origin", async () => {
    const response = await POST(new Request("http://localhost/api/attachments", { method: "POST", headers: { origin: "http://elsewhere" } }));
    expect(response.status).toBe(403);
  });
});
