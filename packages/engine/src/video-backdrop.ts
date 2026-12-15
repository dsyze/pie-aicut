import type { VideoBackdrop, VideoSourceRotation } from "@mappie/schema";
import { drawFramedMediaSource, type MediaFrameStyleOptions } from "./media-motion.js";

type Surface = HTMLCanvasElement | OffscreenCanvas;

function surface(width: number, height: number): Surface | undefined {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(width, height);
  if (typeof document === "undefined") return undefined;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

// Preserve at least three samples per sigma and a 108px short edge for
// large radii. The default 1080x1920 backdrop needs a 108x192 blur pass.
export function backdropSize(width: number, height: number, blurPx: number) {
  const short = Math.min(width, height);
  const factor = blurPx > 0 ? Math.min(1, Math.max(108, 3240 / blurPx) / short) : 1;
  const w = Math.max(2, Math.round(width * factor));
  const h = Math.max(2, Math.round(height * factor));
  const sigma = (blurPx * Math.min(w, h)) / 1080;
  return { w, h, sigma, pad: Math.ceil(3 * sigma) };
}

/** One scratch pair per manager, independent of source count. No CPU readback. */
export class VideoBackdropRenderer {
  private input?: Surface;
  private output?: Surface;

  draw(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    source: CanvasImageSource,
    srcW: number,
    srcH: number,
    backdrop: VideoBackdrop,
    sourceRotate: VideoSourceRotation | undefined,
    srcCrop: MediaFrameStyleOptions["srcCrop"],
    opacity: number,
  ): boolean {
    if (srcW <= 0 || srcH <= 0 || width < 2 || height < 2) return false;
    const { w, h, sigma, pad } = backdropSize(width, height, backdrop.blurPx);
    const pw = w + 2 * pad;
    const ph = h + 2 * pad;
    if (this.input?.width !== pw || this.input.height !== ph) this.input = surface(pw, ph);
    const input = this.input;
    const raw = input?.getContext("2d") as CanvasRenderingContext2D | null;
    if (!input || !raw) return false;
    raw.clearRect(0, 0, pw, ph);
    drawFramedMediaSource(
      raw, source, srcW, srcH,
      {
        cx: pw / 2, cy: ph / 2, width: w, height: h, rotRad: 0, opacity: 1,
        bounds: { x: pad, y: pad, width: w, height: h },
        innerScale: backdrop.scale, innerPanX: 0, innerPanY: 0, blurPx: 0, progress: 0,
      },
      w, h,
      { fit: "cover", isFullscreen: true, sourceRotate, srcCrop },
    );

    // Extend the four edges before blurring so the kernel cannot pull in
    // transparent black at the frame boundaries or require extra cropping.
    if (pad > 0) {
      raw.drawImage(input, pad, pad, 1, h, 0, pad, pad, h);
      raw.drawImage(input, pad + w - 1, pad, 1, h, pad + w, pad, pad, h);
      raw.drawImage(input, 0, pad, pw, 1, 0, 0, pw, pad);
      raw.drawImage(input, 0, pad + h - 1, pw, 1, 0, pad + h, pw, pad);
    }
    if (this.output?.width !== w || this.output.height !== h) this.output = surface(w, h);
    const output = this.output;
    const fx = output?.getContext("2d") as CanvasRenderingContext2D | null;
    if (!output || !fx) return false;
    fx.clearRect(0, 0, w, h);
    fx.save();
    if ("filter" in fx) {
      fx.filter = `blur(${sigma.toFixed(2)}px) brightness(${backdrop.brightness})`;
      fx.drawImage(input, -pad, -pad);
    } else {
      // Older WebViews lack Canvas filters. Approximate blur with an
      // additional reduction followed by bilinear magnification.
      this.drawFallback(fx, input, w, h, pad, sigma, backdrop.brightness);
    }
    fx.restore();
    ctx.save();
    ctx.globalAlpha *= opacity;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(output, 0, 0, width, height);
    ctx.restore();
    return true;
  }

  private drawFallback(
    fx: CanvasRenderingContext2D, input: Surface, w: number, h: number,
    pad: number, sigma: number, brightness: number,
  ): void {
    const step = Math.max(1, 2 * sigma);
    const sw = Math.max(1, Math.round(w / step));
    const sh = Math.max(1, Math.round(h / step));
    fx.drawImage(input, pad, pad, w, h, 0, 0, sw, sh);
    if (sw !== w || sh !== h) fx.drawImage(fx.canvas, 0, 0, sw, sh, 0, 0, w, h);
    if (brightness < 1) {
      fx.fillStyle = `rgba(0,0,0,${1 - brightness})`;
      fx.fillRect(0, 0, w, h);
    } else if (brightness > 1) {
      fx.globalCompositeOperation = "lighter";
      fx.globalAlpha = Math.sqrt(brightness) - 1;
      fx.drawImage(fx.canvas, 0, 0);
      fx.drawImage(fx.canvas, 0, 0);
    }
  }

  dispose(): void {
    this.input = undefined;
    this.output = undefined;
  }
}
