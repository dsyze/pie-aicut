/** Largest texture edge we ask the GPU for; documentary basemaps go up to 20480 px wide. */
const WANTED_TEXTURE_EDGE = 16384;

/** The slice of WebGPU used here (the DOM lib in this repo ships no WebGPU types). */
interface GpuLike {
  requestAdapter(opts: {
    featureLevel: string;
  }): Promise<{ limits: { maxTextureDimension2D?: number } } | null>;
}

/**
 * WebGPU devices default to 8192 px textures even when the adapter supports more. Ask for what the
 * adapter offers (capped) so large Cycles basemaps keep their full resolution in close shots.
 */
export async function pickTextureLimits(): Promise<Record<string, number> | undefined> {
  const gpu = typeof navigator === "undefined" ? undefined : (navigator as { gpu?: GpuLike }).gpu;
  if (!gpu) return undefined;
  try {
    // Same options as three's WebGPUBackend, so the limits belong to the adapter it will pick.
    const adapter = await gpu.requestAdapter({ featureLevel: "compatibility" });
    const max = adapter?.limits.maxTextureDimension2D ?? 0;
    return max > 8192 ? { maxTextureDimension2D: Math.min(max, WANTED_TEXTURE_EDGE) } : undefined;
  } catch {
    return undefined;
  }
}

/** Target size that fits `maxEdge` while keeping the aspect ratio. */
export function fitWithinEdge(width: number, height: number, maxEdge: number): [number, number] {
  const k = Math.min(1, maxEdge / Math.max(1, width, height));
  return [Math.max(1, Math.floor(width * k)), Math.max(1, Math.floor(height * k))];
}

function maxTextureEdge(renderer: unknown): number {
  const backend = (
    renderer as {
      backend?: { device?: { limits?: { maxTextureDimension2D?: number } }; gl?: WebGL2RenderingContext };
    } | null
  )?.backend;
  const gpuMax = backend?.device?.limits?.maxTextureDimension2D;
  if (gpuMax) return gpuMax;
  const glMax = backend?.gl?.getParameter(backend.gl.MAX_TEXTURE_SIZE) as number | undefined;
  return glMax || 8192;
}

/** Downscale a decoded basemap that exceeds the device texture limit (otherwise it renders black). */
export async function fitBasemapBitmap(bitmap: ImageBitmap, renderer: unknown): Promise<ImageBitmap> {
  const maxEdge = maxTextureEdge(renderer);
  if (Math.max(bitmap.width, bitmap.height) <= maxEdge) return bitmap;
  const [w, h] = fitWithinEdge(bitmap.width, bitmap.height, maxEdge);
  const scaled = await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: "high" });
  console.info(`[MapPieEngine] Basemap ${bitmap.width}x${bitmap.height} exceeds ${maxEdge}px, resized to ${w}x${h}`);
  bitmap.close();
  return scaled;
}
