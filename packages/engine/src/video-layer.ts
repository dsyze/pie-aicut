import type { MappieProject, VideoClipOverlay } from "@mappie/schema";

export type VideoUrlResolver = string | ((file: string) => string);

export interface ActiveVideoClip {
  clip: VideoClipOverlay;
  mediaTimeSec: number;
  progress: number;
  opacity: number;
}

export interface RenderedVideoBounds {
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

function resolveMediaUrl(file: string, urlResolver: VideoUrlResolver): string {
  if (typeof urlResolver === "function") {
    return urlResolver(file);
  }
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

function clampVideoTargetSec(video: HTMLVideoElement, mediaTimeSec: number): number {
  const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
  const maxSec = Number.isFinite(dur) ? Math.max(0, dur - 0.02) : mediaTimeSec;
  return Math.max(0, Math.min(mediaTimeSec, maxSec));
}

function teardownVideoElement(video: HTMLVideoElement): void {
  try {
    video.pause();
  } catch {
    // ignore
  }
  video.removeAttribute("src");
  try {
    video.load();
  } catch {
    // ignore
  }
}

export class VideoLayerManager {
  private videos = new Map<string, { video: HTMLVideoElement; url: string }>();
  private onFrameReady: (() => void) | null = null;

  setOnFrameReady(cb: (() => void) | null): void {
    this.onFrameReady = cb;
  }

  async preload(project: MappieProject, urlResolver: VideoUrlResolver = ""): Promise<void> {
    if (typeof document === "undefined") return;
    const clips: VideoClipOverlay[] = [];
    for (const s of project.scenes) {
      for (const vc of s.videoClips ?? []) {
        clips.push(vc);
      }
    }
    const activeIds = new Set(clips.map((c) => c.id));
    for (const [id, entry] of this.videos.entries()) {
      if (!activeIds.has(id)) {
        teardownVideoElement(entry.video);
        this.videos.delete(id);
      }
    }
    if (clips.length === 0) return;

    await Promise.all(
      clips.map(
        (vc) =>
          new Promise<void>((resolve) => {
            const url = resolveMediaUrl(vc.file, urlResolver);
            const existing = this.videos.get(vc.id);
            if (existing && existing.url === url && existing.video.error == null && existing.video.readyState >= 2) {
              resolve();
              return;
            }
            if (existing) {
              teardownVideoElement(existing.video);
              this.videos.delete(vc.id);
            }

            const video = document.createElement("video");
            video.muted = true;
            video.playsInline = true;
            video.preload = "auto";
            video.crossOrigin = "anonymous";

            let settled = false;
            const cleanup = () => {
              window.clearTimeout(timer);
              video.removeEventListener("loadeddata", onLoaded);
              video.removeEventListener("canplay", onLoaded);
              video.removeEventListener("error", onError);
            };
            const onLoaded = () => {
              if (settled) return;
              settled = true;
              cleanup();
              this.videos.set(vc.id, { video, url });
              resolve();
            };
            const onError = () => {
              if (settled) return;
              settled = true;
              cleanup();
              teardownVideoElement(video);
              resolve();
            };
            const timer = window.setTimeout(() => {
              if (settled) return;
              settled = true;
              cleanup();
              if (video.readyState >= 2 && video.videoWidth > 0) {
                this.videos.set(vc.id, { video, url });
              } else {
                teardownVideoElement(video);
              }
              resolve();
            }, 8000);

            video.addEventListener("loadeddata", onLoaded);
            video.addEventListener("canplay", onLoaded);
            video.addEventListener("error", onError);
            video.src = url;
          }),
      ),
    );
  }

  async seekActiveVideos(clips: readonly ActiveVideoClip[], timeoutMs = 2000): Promise<void> {
    if (typeof window === "undefined" || clips.length === 0) return;
    await Promise.all(
      clips.map(
        (active) =>
          new Promise<void>((resolve) => {
            const entry = this.videos.get(active.clip.id);
            if (!entry) {
              resolve();
              return;
            }
            const { video } = entry;
            if (video.readyState < 1 || video.error) {
              resolve();
              return;
            }
            if (!video.paused) {
              try {
                video.pause();
              } catch {
                // ignore
              }
            }
            video.muted = true;
            const targetSec = clampVideoTargetSec(video, active.mediaTimeSec);
            if (Math.abs(video.currentTime - targetSec) <= 0.015 && video.readyState >= 2 && !video.seeking) {
              resolve();
              return;
            }

            let settled = false;
            const cleanup = () => {
              window.clearTimeout(timer);
              video.removeEventListener("seeked", done);
              video.removeEventListener("error", done);
            };
            const done = () => {
              if (settled) return;
              settled = true;
              cleanup();
              resolve();
            };
            const timer = window.setTimeout(done, timeoutMs);
            video.addEventListener("seeked", done);
            video.addEventListener("error", done);
            try {
              video.currentTime = targetSec;
            } catch {
              done();
            }
          }),
      ),
    );
  }

  syncPlayback(clips: readonly ActiveVideoClip[], playing: boolean, speedMultiplier = 1): void {
    if (!playing) {
      for (const entry of this.videos.values()) {
        if (!entry.video.paused) {
          try {
            entry.video.pause();
          } catch {
            // ignore
          }
        }
      }
      return;
    }

    const activeMap = new Map<string, ActiveVideoClip>();
    for (const c of clips) {
      activeMap.set(c.clip.id, c);
    }

    for (const [id, entry] of this.videos.entries()) {
      const active = activeMap.get(id);
      const { video } = entry;
      if (!active) {
        if (!video.paused) {
          try {
            video.pause();
          } catch {
            // ignore
          }
        }
        continue;
      }
      if (video.readyState < 2 || video.error) continue;

      const rate = Math.max(0.25, Math.min(4, (active.clip.playbackRate ?? 1) * speedMultiplier));
      if (Math.abs(video.playbackRate - rate) > 0.01) {
        try {
          video.playbackRate = rate;
        } catch {
          // ignore unsupported rate
        }
      }

      const wantMuted = Boolean(active.clip.muted) || (active.clip.volume ?? 1) <= 0.001;
      video.muted = wantMuted;
      if (!wantMuted) {
        video.volume = Math.max(0, Math.min(1, active.clip.volume ?? 1));
      }

      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      const targetSec = clampVideoTargetSec(video, active.mediaTimeSec);
      if (Math.abs(video.currentTime - targetSec) > 0.25 && !video.seeking) {
        try {
          video.currentTime = targetSec;
        } catch {
          // ignore
        }
      }

      if (video.paused && (!Number.isFinite(dur) || targetSec < dur - 0.04)) {
        void video.play().catch(() => {
          video.muted = true;
          return video.play().catch(() => {});
        });
      }
    }
  }

  drawClips(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    clips: readonly ActiveVideoClip[],
  ): RenderedVideoBounds[] {
    if (clips.length === 0) return [];
    const scale = Math.min(width / 1920, height / 1080);
    const bounds: RenderedVideoBounds[] = [];

    for (const active of clips) {
      const { clip, mediaTimeSec, opacity } = active;
      if (opacity <= 0.01) continue;

      let rx = 0;
      let ry = 0;
      let rw = width;
      let rh = height;
      const padX = Math.round(48 * scale);
      const padBottom = Math.round(height > width ? height * 0.22 : 126 * scale);

      if (clip.rect) {
        rx = Math.round(clip.rect[0] * width);
        ry = Math.round(clip.rect[1] * height);
        rw = Math.max(2, Math.round(clip.rect[2] * width));
        rh = Math.max(2, Math.round(clip.rect[3] * height));
      } else if (clip.layout === "pip-right") {
        rw = Math.round(460 * scale);
        rh = Math.round(280 * scale);
        rx = width - padX - rw;
        ry = height - padBottom - rh;
      } else if (clip.layout === "pip-left") {
        rw = Math.round(460 * scale);
        rh = Math.round(280 * scale);
        rx = padX;
        ry = height - padBottom - rh;
      } else if (clip.layout === "split-right") {
        rw = Math.round(width * 0.44);
        rh = Math.round(height - 180 * scale);
        rx = width - padX - rw;
        ry = Math.round(54 * scale);
      } else if (clip.layout === "split-left") {
        rw = Math.round(width * 0.44);
        rh = Math.round(height - 180 * scale);
        rx = padX;
        ry = Math.round(54 * scale);
      }

      bounds.push({
        id: clip.id,
        file: clip.file,
        layout: clip.layout,
        caption: clip.caption,
        x: rx,
        y: ry,
        width: rw,
        height: rh,
        opacity: opacity * clip.opacity,
      });

      ctx.save();
      ctx.globalAlpha = opacity * clip.opacity;

      const entry = this.videos.get(clip.id);
      const video = entry?.video;
      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        const targetSec = clampVideoTargetSec(video, mediaTimeSec);
        if (video.paused && !video.seeking && Math.abs(video.currentTime - targetSec) > 0.04) {
          const notifyReady = () => {
            video.removeEventListener("seeked", notifyReady);
            this.onFrameReady?.();
          };
          video.addEventListener("seeked", notifyReady, { once: true });
          try {
            video.currentTime = targetSec;
          } catch {
            video.removeEventListener("seeked", notifyReady);
          }
        }

        const vw = video.videoWidth;
        const vh = video.videoHeight;
        const fit = clip.fit ?? "cover";
        if (fit === "fill") {
          ctx.drawImage(video, rx, ry, rw, rh);
        } else if (fit === "contain") {
          ctx.fillStyle = "#080c12";
          ctx.fillRect(rx, ry, rw, rh);
          const srcAspect = vw / Math.max(1, vh);
          const dstAspect = rw / Math.max(1, rh);
          let dw = rw;
          let dh = rh;
          if (srcAspect > dstAspect) {
            dh = Math.round(rw / srcAspect);
          } else {
            dw = Math.round(rh * srcAspect);
          }
          const dx = rx + Math.round((rw - dw) * 0.5);
          const dy = ry + Math.round((rh - dh) * 0.5);
          ctx.drawImage(video, dx, dy, dw, dh);
        } else {
          const srcAspect = vw / Math.max(1, vh);
          const dstAspect = rw / Math.max(1, rh);
          let sx = 0;
          let sy = 0;
          let sw = vw;
          let sh = vh;
          if (srcAspect > dstAspect) {
            sw = vh * dstAspect;
            sx = (vw - sw) * 0.5;
          } else {
            sh = vw / dstAspect;
            sy = (vh - sh) * 0.5;
          }
          ctx.drawImage(video, sx, sy, sw, sh, rx, ry, rw, rh);
        }
      } else {
        // Stylized VideoLayer preview frame when no external MP4 is attached yet
        ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
        ctx.shadowBlur = 18 * scale;
        ctx.fillStyle = "#101824";
        ctx.fillRect(rx, ry, rw, rh);
        ctx.shadowBlur = 0;

        // Subtle scanline & focal grid
        const grad = ctx.createLinearGradient(rx, ry, rx + rw, ry + rh);
        grad.addColorStop(0, "rgba(63, 154, 140, 0.22)");
        grad.addColorStop(1, "rgba(232, 200, 122, 0.14)");
        ctx.fillStyle = grad;
        ctx.fillRect(rx, ry, rw, rh);

        ctx.font = `700 ${Math.round(13 * scale)}px monospace`;
        ctx.fillStyle = "#86d0c2";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(`VIDEOLAYER · ${clip.file}`, rx + 16 * scale, ry + 16 * scale, rw - 32 * scale);

        ctx.font = `600 ${Math.round(18 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = "#f4efe6";
        ctx.fillText(clip.caption ?? "外挂视频片段", rx + 16 * scale, ry + 48 * scale, rw - 32 * scale);

        ctx.font = `600 ${Math.round(13 * scale)}px monospace`;
        ctx.fillStyle = "#e8c87a";
        ctx.fillText(`t = ${mediaTimeSec.toFixed(2)}s`, rx + 16 * scale, ry + 84 * scale);
      }

      const isFullscreen = clip.layout === "fullscreen" && !clip.rect;
      if (!isFullscreen) {
        if (clip.caption) {
          const barH = Math.round(32 * scale);
          ctx.fillStyle = "rgba(8, 12, 18, 0.82)";
          ctx.fillRect(rx, ry + rh - barH, rw, barH);
          ctx.font = `600 ${Math.round(14 * scale)}px ${SANS_FONT}`;
          ctx.fillStyle = "#f4efe6";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          ctx.fillText(clip.caption, rx + 14 * scale, ry + rh - barH / 2, rw - 28 * scale);
        }
        ctx.strokeStyle = "#3f9a8c";
        ctx.lineWidth = 2.5 * scale;
        ctx.strokeRect(rx, ry, rw, rh);
      }

      ctx.restore();
    }
    return bounds;
  }

  dispose(): void {
    for (const entry of this.videos.values()) {
      teardownVideoElement(entry.video);
    }
    this.videos.clear();
  }
}
