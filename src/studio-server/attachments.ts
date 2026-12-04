import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** The whole request, form framing included. Nothing larger is read, whatever the request claims about its own length. */
const MAX_REQUEST_BYTES = MAX_FILE_BYTES + 1024 * 1024;

/** The request body, counted as it streams in. Stops and gives up the rest as soon as it passes `limit`: a chunked upload has no length to check first. */
async function readBounded(request: Request, limit: number): Promise<Uint8Array | undefined> {
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) { body.set(chunk, at); at += chunk.byteLength; }
  return body;
}

function isSameOrigin(origin: string, requestUrl: URL): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.origin === requestUrl.origin) return true;
  const localHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  return parsed.protocol === requestUrl.protocol &&
    parsed.port === requestUrl.port &&
    localHosts.has(parsed.hostname) &&
    localHosts.has(requestUrl.hostname);
}

export async function POST(request: Request): Promise<Response> {
  const origin = request.headers.get("origin");
  if (origin && !isSameOrigin(origin, new URL(request.url))) {
    return Response.json({ error: "Could not add that file." }, { status: 403 });
  }
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > MAX_REQUEST_BYTES) {
    return Response.json({ error: "Files need to be under 50 MB." }, { status: 413 });
  }
  try {
    const body = await readBounded(request, MAX_REQUEST_BYTES);
    if (!body) return Response.json({ error: "Files need to be under 50 MB." }, { status: 413 });
    const form = await new Response(body as BodyInit, { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData();
    const file = form.get("file");
    if (!(file instanceof File)) return Response.json({ error: "Choose a file to add." }, { status: 400 });
    if (file.size > MAX_FILE_BYTES) return Response.json({ error: "Files need to be under 50 MB." }, { status: 413 });
    const name = file.name.replace(/[\\/\x00-\x1f\x7f]/g, "_").slice(0, 180) || "attachment";
    const directory = process.env.HEARTH_ATTACHMENT_DIR || join(homedir(), ".hearth", "attachments");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, `${randomUUID()}-${name}`);
    await writeFile(path, Buffer.from(await file.arrayBuffer()), { flag: "wx", mode: 0o600 });
    return Response.json({ name, path, bytes: file.size }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error
      ? String(error.code)
      : "";
    const message = code === "ENOSPC"
      ? "There isn’t enough free space to add that file."
      : code === "EACCES" || code === "EPERM"
        ? "Hearth can’t save a copy of that file here."
        : "Could not save that file. Try again.";
    console.error("[attachments] Save failed", error);
    return Response.json({ error: message }, { status: 500 });
  }
}
