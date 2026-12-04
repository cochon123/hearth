/**
 * The painting atlas, decoded once and shared. A machine without a canvas
 * (the tests) gets nothing, and the walkthrough keeps the flat stand-in.
 */

const atlasUrl = new URL("./atlas.webp", import.meta.url);
const decoded = new Map<number, Promise<{ pixels: Uint8Array; width: number; height: number } | null>>();

export function artAtlasPixels(maxEdge: number): Promise<{ pixels: Uint8Array; width: number; height: number } | null> {
  const cached = decoded.get(maxEdge);
  if (cached) return cached;
  const job = decode(maxEdge).catch((error: unknown) => {
    decoded.delete(maxEdge);
    throw error;
  });
  decoded.set(maxEdge, job);
  return job;
}

async function decode(maxEdge: number): Promise<{ pixels: Uint8Array; width: number; height: number } | null> {
  if (typeof fetch !== "function" || typeof createImageBitmap !== "function") return null;
  const response = await fetch(atlasUrl);
  if (!response.ok) throw new Error("The painting atlas did not load");
  const bitmap = await createImageBitmap(await response.blob());
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = typeof OffscreenCanvas === "function"
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement("canvas"), { width, height });
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    return null;
  }
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const image = context.getImageData(0, 0, width, height);
  return { pixels: new Uint8Array(image.data), width, height };
}
