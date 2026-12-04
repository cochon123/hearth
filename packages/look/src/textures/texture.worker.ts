import { generateTexture, type GeneratedTexture } from "./generators";
import type { LookId } from "../ids";

export interface TextureRequest { id: number; look: LookId; size: number }
export type TextureResponse = { id: number; data: GeneratedTexture } | { id: number; error: string };

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<TextureRequest>) => void) | null;
  postMessage: (message: TextureResponse, transfer?: Transferable[]) => void;
};
scope.onmessage = ({ data: request }) => {
  try {
    const data = generateTexture(request.look, request.size);
    scope.postMessage({ id: request.id, data }, [data.albedo.buffer, data.normal.buffer, data.orm.buffer] as ArrayBuffer[]);
  } catch (cause) {
    scope.postMessage({ id: request.id, error: cause instanceof Error ? cause.message : "Texture generation failed" });
  }
};
