import type { AnchorContext, CaptionCue, ImageClipOverlay, MappieProject, ThemeTokens } from "@mappie/schema";
import { drawFramedMediaSource, evaluateMediaMotion, resolveMediaRect } from "./media-motion.js";
import type { VideoUrlResolver } from "./video-layer.js";

export interface ActiveImageClip {
  clip: ImageClipOverlay;
  elapsedSec: number;
  durationSec: number;
  clipStartSec: number;
  sceneDurationSec: number;
  captions: readonly CaptionCue[];
  leadSec: number;
  anchorCtx?: AnchorContext;
}

export interface RenderedImageBounds {
  id: string;
  file: string;
  layout: string;
  caption?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

const SANS_FONT = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;

function resolveImageUrl(file: string, urlResolver: VideoUrlResolver): string {
  if (typeof urlResolver === "function") return urlResolver(file);
  const prefix = urlResolver.replace(/\/+$/, "");
  if (
    file.startsWith("http") ||
    file.startsWith("/") ||
    file.startsWith("blob:") ||
    file.startsWith("data:") ||
    !prefix
  ) {
    return file;
  }
  return `${prefix}/${file}`;
}

export class ImageLayerManager {
  private images = new Map<string, { img: HTMLImageElement; url: string }>();
  private failedIds = new Set<string>();

  async preload(project: MappieProject, urlResolver: VideoUrlResolver = ""): Promise<void> {
    if (typeof Image === "undefined") return;
    const clips: ImageClipOverlay[] = [];
    for (const sc of project.scenes) {
      for (const ic of sc.imageClips ?? []) clips.push(ic);
    }
    const activeIds = new Set(clips.map((c) => c.id));
    for (const id of this.images.keys()) {
      if (!activeIds.has(id)) this.images.delete(id);
    }
    for (const id of this.failedIds) {
      if (!activeIds.has(id)) this.failedIds.delete(id);
    }
    if (clips.length === 0) return;

    await Promise.all(
      clips.map(
        (ic) =>
          new Promise<void>((resolve) => {
            const url = resolveImageUrl(ic.file, urlResolver);
            const existing = this.images.get(ic.id);
            if (existing && existing.url === url && existing.img.complete && existing.img.naturalWidth > 0) {
              this.failedIds.delete(ic.id);
              resolve();
              return;
            }
            const img = new Image();
            img.crossOrigin = "anonymous";
            let settled = false;
            const finish = (ok: boolean) => {
              if (settled) return;
              settled = true;
              if (typeof window !== "undefined") window.clearTimeout(timer);
              if (ok && img.naturalWidth > 0) {
                this.images.set(ic.id, { img, url });
                this.failedIds.delete(ic.id);
              } else {
                this.images.delete(ic.id);
                this.failedIds.add(ic.id);
              }
              resolve();
            };
            const timer = typeof window !== "undefined" ? window.setTimeout(() => finish(img.complete), 8000) : 0;
            img.onload = () => finish(true);
            img.onerror = () => finish(false);
            img.src = url;
          }),
      ),
    );
  }

  drawSingleClip(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    active: ActiveImageClip,
    theme?: ThemeTokens,
  ): RenderedImageBounds | null {
    const { clip } = active;
    const baseRect = resolveMediaRect(clip.layout, clip.rect, width, height);
    const isFullscreen = clip.layout === "fullscreen" && !clip.rect;

    const pose = evaluateMediaMotion({
      elapsedSec: active.elapsedSec,
      durationSec: active.durationSec,
      baseRect,
      canvasW: width,
      canvasH: height,
      isFullscreen,
      rect: clip.rect,
      baseOpacity: clip.opacity,
      fadeSec: clip.fadeSec,
      enter: clip.enter,
      exit: clip.exit,
      motion: clip.motion,
      keyframes: clip.keyframes,
      baseBlurPx: clip.blurPx,
      clipStartSec: active.clipStartSec,
      sceneDurationSec: active.sceneDurationSec,
      captions: active.captions,
      leadSec: active.leadSec,
      anchorCtx: active.anchorCtx,
    });

    if (pose.opacity <= 0.01) return null;

    const entry = this.images.get(clip.id);
    const img = entry?.img;
    const ready = Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
    const isMissing = !ready && this.failedIds.has(clip.id);

    drawFramedMediaSource(
      ctx,
      ready ? img! : null,
      ready ? img!.naturalWidth : 0,
      ready ? img!.naturalHeight : 0,
      pose,
      width,
      height,
      {
        fit: clip.fit,
        isFullscreen,
        opaqueContainMatte: false,
        mask: clip.mask,
        radius: clip.radius,
        shadow: clip.shadow,
        borderColor: clip.borderColor,
        borderWidth: clip.borderWidth,
        brightness: clip.brightness,
        contrast: clip.contrast,
        saturate: clip.saturate,
        caption: clip.caption,
        theme,
      },
      (lx, ly, lw, lh, scale) => {
        if (isMissing) {
          ctx.fillStyle = "#1d1314";
          ctx.fillRect(lx, ly, lw, lh);
          ctx.strokeStyle = "rgba(242, 139, 130, 0.55)";
          ctx.lineWidth = Math.max(1.5, 2 * scale);
          ctx.strokeRect(lx + 1, ly + 1, Math.max(0, lw - 2), Math.max(0, lh - 2));
          ctx.font = `700 ${Math.round(13 * scale)}px monospace`;
          ctx.fillStyle = "#f28b82";
          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.fillText(`MISSING IMAGE · ${clip.file}`, lx + 16 * scale, ly + 16 * scale, lw - 32 * scale);
          ctx.font = `600 ${Math.round(18 * scale)}px ${SANS_FONT}`;
          ctx.fillStyle = "#f6d6d3";
          const zh = (clip.caption === undefined || /[\u3400-\u9fff]/.test(clip.caption));
          ctx.fillText(zh ? "图片素材文件缺失" : "Image file missing", lx + 16 * scale, ly + 46 * scale, lw - 32 * scale);
          ctx.font = `500 ${Math.round(13 * scale)}px ${SANS_FONT}`;
          ctx.fillStyle = "#d9a6a1";
          ctx.fillText(zh ? "文件不存在或无法读取" : "The file is missing or unreadable", lx + 16 * scale, ly + 78 * scale, lw - 32 * scale);
          return;
        }

        ctx.fillStyle = "#141923";
        ctx.fillRect(lx, ly, lw, lh);
        const grad = ctx.createLinearGradient(lx, ly, lx + lw, ly + lh);
        grad.addColorStop(0, "rgba(168, 199, 250, 0.2)");
        grad.addColorStop(1, "rgba(134, 208, 194, 0.14)");
        ctx.fillStyle = grad;
        ctx.fillRect(lx, ly, lw, lh);
        ctx.font = `700 ${Math.round(13 * scale)}px monospace`;
        ctx.fillStyle = "#a8c7fa";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(`IMAGELAYER · ${clip.file}`, lx + 16 * scale, ly + 16 * scale, lw - 32 * scale);
        ctx.font = `600 ${Math.round(18 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = "#f4efe6";
        ctx.fillText(clip.caption ?? "图片素材加载中", lx + 16 * scale, ly + 46 * scale, lw - 32 * scale);
      },
    );

    return {
      id: clip.id,
      file: clip.file,
      layout: clip.layout,
      caption: clip.caption,
      x: pose.bounds.x,
      y: pose.bounds.y,
      width: pose.bounds.width,
      height: pose.bounds.height,
      opacity: pose.opacity,
    };
  }

  dispose(): void {
    this.images.clear();
    this.failedIds.clear();
  }
}
