import type { MappieProject, VideoClipOverlay } from "@mappie/schema";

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

export class VideoLayerManager {
  private videos = new Map<string, HTMLVideoElement>();

  async preload(project: MappieProject, baseUrl = ""): Promise<void> {
    if (typeof document === "undefined") return;
    const prefix = baseUrl.replace(/\/+$/, "");
    const clips: VideoClipOverlay[] = [];
    for (const s of project.scenes) {
      for (const vc of s.videoClips ?? []) {
        clips.push(vc);
      }
    }
    if (clips.length === 0) return;

    await Promise.all(
      clips.map(
        (vc) =>
          new Promise<void>((resolve) => {
            if (this.videos.has(vc.id)) {
              resolve();
              return;
            }
            const url =
              vc.file.startsWith("http") || vc.file.startsWith("/") || !prefix
                ? vc.file
                : `${prefix}/${vc.file}`;
            const video = document.createElement("video");
            video.muted = true;
            video.playsInline = true;
            video.preload = "auto";
            video.crossOrigin = "anonymous";

            const timer = window.setTimeout(() => resolve(), 2500);
            const done = () => {
              window.clearTimeout(timer);
              this.videos.set(vc.id, video);
              resolve();
            };
            video.onloadeddata = done;
            video.onerror = () => {
              window.clearTimeout(timer);
              resolve();
            };
            video.src = url;
          }),
      ),
    );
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

      if (clip.layout === "pip-right") {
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

      const video = this.videos.get(clip.id);
      if (video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        if (Math.abs(video.currentTime - mediaTimeSec) > 0.12) {
          try {
            video.currentTime = Math.max(0, mediaTimeSec);
          } catch {
            // Ignore unseekable streams during rapid scrubbing
          }
        }
        ctx.drawImage(video, rx, ry, rw, rh);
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

      if (clip.layout !== "fullscreen") {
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
    for (const v of this.videos.values()) {
      v.src = "";
    }
    this.videos.clear();
  }
}
