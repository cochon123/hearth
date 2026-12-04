import type { UserInputPart } from "@/agent/contracts";

export const MAX_ATTACHMENTS = 8;
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_EDGE = 2048;

export const ALLOWED_IMAGE_MIMES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type AllowedImageMime = (typeof ALLOWED_IMAGE_MIMES)[number];

const MIME_BY_TYPE: Record<string, AllowedImageMime> = {
  "image/png": "image/png",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/webp": "image/webp",
  "image/gif": "image/gif",
};

const MIME_BY_EXT: Record<string, AllowedImageMime> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

type ImageRejectReason = "type" | "size" | "limit";

export function mimeForImageFile(file: Pick<File, "type" | "name">): AllowedImageMime | null {
  const fromType = MIME_BY_TYPE[file.type.toLowerCase()];
  if (fromType) return fromType;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXT[ext] ?? null;
}

export function classifyImageFile(
  file: Pick<File, "type" | "name" | "size">,
  currentCount: number,
): { ok: true; mime: AllowedImageMime } | { ok: false; reason: ImageRejectReason } {
  if (currentCount >= MAX_ATTACHMENTS) return { ok: false, reason: "limit" };
  const mime = mimeForImageFile(file);
  if (!mime) return { ok: false, reason: "type" };
  if (file.size > MAX_ATTACHMENT_BYTES) return { ok: false, reason: "size" };
  return { ok: true, mime };
}

export function scaledSize(
  width: number,
  height: number,
  maxEdge = MAX_IMAGE_EDGE,
): { width: number; height: number; scaled: boolean } {
  const edge = Math.max(width, height);
  if (edge <= maxEdge) return { width, height, scaled: false };
  const scale = maxEdge / edge;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scaled: true,
  };
}

function dataUrlBytes(dataUrl: string): number {
  const comma = dataUrl.indexOf(",");
  const payload = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((payload.length * 3) / 4) - padding);
}

export function filesFromDataTransfer(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.files && data.files.length > 0) return [...data.files];
  const items = [...data.items];
  return items
    .filter((item) => item.kind === "file")
    .map((item) => item.getAsFile())
    .filter((file): file is File => file != null);
}

export function filesFromClipboard(data: DataTransfer | null): File[] {
  return filesFromDataTransfer(data);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Could not read the picture"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

async function decodeImage(file: File): Promise<{ width: number; height: number; bitmap: ImageBitmap | HTMLImageElement }> {
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(file);
    return { width: bitmap.width, height: bitmap.height, bitmap };
  }
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not read the picture"));
      img.src = url;
    });
    return { width: image.naturalWidth, height: image.naturalHeight, bitmap: image };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: AllowedImageMime, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error("Could not save the picture"));
        else resolve(blob);
      },
      mime === "image/gif" ? "image/png" : mime,
      quality,
    );
  });
}

async function downscaleFile(file: File, mime: AllowedImageMime): Promise<File> {
  const decoded = await decodeImage(file);
  const next = scaledSize(decoded.width, decoded.height);
  if (!next.scaled) {
    if ("close" in decoded.bitmap && typeof decoded.bitmap.close === "function") {
      decoded.bitmap.close();
    }
    return file;
  }
  const canvas = document.createElement("canvas");
  canvas.width = next.width;
  canvas.height = next.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    if ("close" in decoded.bitmap && typeof decoded.bitmap.close === "function") {
      decoded.bitmap.close();
    }
    return file;
  }
  ctx.drawImage(decoded.bitmap, 0, 0, next.width, next.height);
  if ("close" in decoded.bitmap && typeof decoded.bitmap.close === "function") {
    decoded.bitmap.close();
  }
  const outMime: AllowedImageMime = mime === "image/gif" ? "image/png" : mime;
  const blob = await canvasToBlob(canvas, outMime, 0.9);
  const name = file.name.replace(/\.[^.]+$/, outMime === "image/png" ? ".png" : file.name.slice(file.name.lastIndexOf(".")));
  return new File([blob], name, { type: outMime });
}

export interface PreparedImage extends Extract<UserInputPart, { type: "image" }> {
  id: string;
}

async function prepareImageAttachment(
  file: File,
  currentCount: number,
): Promise<{ ok: true; image: PreparedImage } | { ok: false; reason: ImageRejectReason }> {
  const classified = classifyImageFile(file, currentCount);
  if (!classified.ok) return classified;
  let ready = file;
  try {
    ready = await downscaleFile(file, classified.mime);
  } catch {
    ready = file;
  }
  if (ready.size > MAX_ATTACHMENT_BYTES) return { ok: false, reason: "size" };
  const dataUrl = await readFileAsDataUrl(ready);
  const mime = mimeForImageFile(ready) ?? classified.mime;
  return {
    ok: true,
    image: {
      id: `img_${crypto.randomUUID?.() ?? Math.random().toString(36).slice(2, 10)}`,
      type: "image",
      dataUrl,
      name: ready.name || file.name || "picture",
      mime,
      bytes: ready.size || dataUrlBytes(dataUrl),
    },
  };
}

export async function prepareImageAttachments(
  files: ReadonlyArray<File>,
  currentCount: number,
): Promise<{ images: PreparedImage[]; rejected: { name: string; reason: ImageRejectReason }[] }> {
  const images: PreparedImage[] = [];
  const rejected: { name: string; reason: ImageRejectReason }[] = [];
  for (const file of files) {
    const result = await prepareImageAttachment(file, currentCount + images.length);
    if (result.ok) images.push(result.image);
    else rejected.push({ name: file.name, reason: result.reason });
  }
  return { images, rejected };
}

export function attachmentHint(reason: ImageRejectReason): string {
  switch (reason) {
    case "type":
      return "Pictures need to be PNG, JPEG, WebP, or GIF.";
    case "size":
      return "Each picture needs to be under 10 MB.";
    case "limit":
      return "You can attach up to 8 pictures.";
  }
}

export async function uploadFileAttachment(file: File): Promise<{ name: string; path: string; bytes: number }> {
  if (file.size > MAX_FILE_BYTES) throw new Error("Attachments need to be under 50 MB.");
  const form = new FormData();
  form.set("file", file);
  const response = await fetch("/api/attachments", { method: "POST", body: form });
  const result = await response.json() as { name?: string; path?: string; bytes?: number; error?: string };
  if (!response.ok || !result.path || !result.name || typeof result.bytes !== "number") {
    throw new Error(result.error || "Could not add that attachment.");
  }
  return { name: result.name, path: result.path, bytes: result.bytes };
}
