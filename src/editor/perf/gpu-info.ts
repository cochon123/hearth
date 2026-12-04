export type GpuInfo = { renderer: string | null; vendor: string | null };

export function gpuFromContext(
  gl: WebGLRenderingContext | WebGL2RenderingContext | null | undefined,
): GpuInfo {
  if (!gl) return { renderer: null, vendor: null };
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    if (!ext) return { renderer: "unknown (no debug info)", vendor: null };
    return {
      renderer: String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? null),
      vendor: String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? null),
    };
  } catch {
    return { renderer: null, vendor: null };
  }
}

/** Last-resort fallback when the live 3D canvas has not published its GPU yet. */
export function gpuFromScratchCanvas(): GpuInfo {
  if (typeof document === "undefined") return { renderer: null, vendor: null };
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ??
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    return gpuFromContext(gl);
  } catch {
    return { renderer: null, vendor: null };
  }
}
