import type { AnchorContext, CaptionCue, MappieProject, ThemeTokens, VideoClipOverlay } from "@mappie/schema";
import {
  computeClipZoomViewport,
  drawVectorCursor,
  evaluateCursorAtTime,
  parseCursorTrackJsonl,
  type ParsedCursorTrack,
} from "./cursor-track.js";
import { drawFramedMediaSource, evaluateMediaMotion, resolveMediaRect } from "./media-motion.js";

export type VideoUrlResolver = string | ((file: string) => string);

export interface ActiveVideoClip {
  clip: VideoClipOverlay;
  mediaTimeSec: number;
  progress: number;
  opacity: number;
  elapsedSec?: number;
  durationSec?: number;
  clipStartSec?: number;
  sceneDurationSec?: number;
  captions?: readonly CaptionCue[];
  leadSec?: number;
  anchorCtx?: AnchorContext;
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
  private mediaPool = new Map<
    string,
    { video: HTMLVideoElement; url: string; lastClipId?: string; pendingNotify?: () => void }
  >();
  private clipPoolKey = new Map<string, string>();
  private failedPoolKeys = new Set<string>();
  private cursorTracks = new Map<string, { url: string; track: ParsedCursorTrack }>();
  private clipCursorUrl = new Map<string, string>();
  private onFrameReady: (() => void) | null = null;

  private clearPendingNotify(entry: { video: HTMLVideoElement; pendingNotify?: () => void }): void {
    if (entry.pendingNotify) {
      entry.video.removeEventListener("seeked", entry.pendingNotify);
      entry.pendingNotify = undefined;
    }
  }

  setOnFrameReady(cb: (() => void) | null): void {
    this.onFrameReady = cb;
  }

  private getEntryForClip(clipId: string) {
    const key = this.clipPoolKey.get(clipId);
    return key ? this.mediaPool.get(key) : undefined;
  }

  async preload(project: MappieProject, urlResolver: VideoUrlResolver = ""): Promise<void> {
    if (typeof document === "undefined") return;
    const nextClipMap = new Map<string, string>();
    const requiredPool = new Map<string, { url: string; fallbackUrl?: string }>();
    const nextCursorUrlMap = new Map<string, string>();
    const requiredCursorUrls = new Set<string>();
    for (const s of project.scenes) {
      // Pool HTMLVideoElements per unique URL slot within a scene so 60 sequential
      // talking-head jump cuts referencing the same 30-min MP4/proxy share ONE decoder!
      const urlCountInScene = new Map<string, number>();
      for (const vc of s.videoClips ?? []) {
        const url = resolveMediaUrl(vc.proxyFile || vc.file, urlResolver);
        const fallbackUrl =
          vc.proxyFile && vc.proxyFile !== vc.file
            ? resolveMediaUrl(vc.file, urlResolver)
            : undefined;
        const slot = urlCountInScene.get(url) ?? 0;
        urlCountInScene.set(url, slot + 1);
        const poolKey = `${url}#${slot}`;
        nextClipMap.set(vc.id, poolKey);
        if (!requiredPool.has(poolKey)) {
          requiredPool.set(poolKey, { url, fallbackUrl });
        }
        if (vc.cursorTrack?.file) {
          const cursorUrl = resolveMediaUrl(vc.cursorTrack.file, urlResolver);
          if (cursorUrl) {
            nextCursorUrlMap.set(vc.id, cursorUrl);
            requiredCursorUrls.add(cursorUrl);
          }
        }
      }
    }
    this.clipPoolKey = nextClipMap;
    this.clipCursorUrl = nextCursorUrlMap;
    for (const cachedUrl of this.cursorTracks.keys()) {
      if (!requiredCursorUrls.has(cachedUrl)) {
        this.cursorTracks.delete(cachedUrl);
      }
    }

    for (const [poolKey, entry] of this.mediaPool.entries()) {
      if (!requiredPool.has(poolKey)) {
        teardownVideoElement(entry.video);
        this.mediaPool.delete(poolKey);
      }
    }
    for (const key of this.failedPoolKeys) {
      if (!requiredPool.has(key)) this.failedPoolKeys.delete(key);
    }
    if (requiredPool.size === 0) return;

    const loadVideoSrc = (poolKey: string, targetUrl: string) =>
      new Promise<boolean>((resolve) => {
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
          this.mediaPool.set(poolKey, { video, url: targetUrl });
          this.failedPoolKeys.delete(poolKey);
          resolve(true);
        };
        const onError = () => {
          if (settled) return;
          settled = true;
          cleanup();
          teardownVideoElement(video);
          resolve(false);
        };
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          if (video.readyState >= 2 && video.videoWidth > 0) {
            this.mediaPool.set(poolKey, { video, url: targetUrl });
            this.failedPoolKeys.delete(poolKey);
            resolve(true);
          } else {
            teardownVideoElement(video);
            resolve(false);
          }
        }, 8000);

        video.addEventListener("loadeddata", onLoaded);
        video.addEventListener("canplay", onLoaded);
        video.addEventListener("error", onError);
        video.src = targetUrl;
      });

    await Promise.all(
      Array.from(requiredPool.entries()).map(async ([poolKey, spec]) => {
        const existing = this.mediaPool.get(poolKey);
        if (
          existing &&
          (existing.url === spec.url || existing.url === spec.fallbackUrl) &&
          existing.video.error == null &&
          existing.video.readyState >= 2
        ) {
          this.failedPoolKeys.delete(poolKey);
          return;
        }
        if (existing) {
          teardownVideoElement(existing.video);
          this.mediaPool.delete(poolKey);
        }

        let ok = await loadVideoSrc(poolKey, spec.url);
        if (!ok && spec.fallbackUrl && spec.fallbackUrl !== spec.url) {
          ok = await loadVideoSrc(poolKey, spec.fallbackUrl);
        }
        if (!ok) {
          this.failedPoolKeys.add(poolKey);
        }
      }),
    );

    if (typeof fetch === "function" && requiredCursorUrls.size > 0) {
      await Promise.all(
        Array.from(requiredCursorUrls).map(async (cursorUrl) => {
          if (this.cursorTracks.has(cursorUrl)) return;
          try {
            const resp = await fetch(cursorUrl);
            if (!resp.ok) return;
            const text = await resp.text();
            const parsed = parseCursorTrackJsonl(text);
            this.cursorTracks.set(cursorUrl, { url: cursorUrl, track: parsed });
          } catch {
            // Non-fatal: video still draws even if events.jsonl is unavailable
          }
        }),
      );
    }
  }

  async seekActiveVideos(clips: readonly ActiveVideoClip[], timeoutMs = 2000): Promise<void> {
    if (typeof window === "undefined" || clips.length === 0) return;
    await Promise.all(
      clips.map(
        (active) =>
          new Promise<void>((resolve) => {
            const entry = this.getEntryForClip(active.clip.id);
            if (!entry) {
              resolve();
              return;
            }
            const { video } = entry;
            // Cancel any stale drawSingleClip seek-complete callback (e.g. from a prior frame capture's
            // finally { renderAt(prevTime) }) so it cannot snap video.currentTime back when our seek finishes!
            this.clearPendingNotify(entry);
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
              video.removeEventListener("seeked", checkReady);
              video.removeEventListener("error", done);
            };
            const done = () => {
              if (settled) return;
              settled = true;
              cleanup();
              resolve();
            };
            const checkReady = () => {
              // Ignore stale "seeked" events from an earlier in-flight seek until the
              // target timestamp is actually reached and a decoded frame is ready.
              if (!video.seeking && video.readyState >= 2 && Math.abs(video.currentTime - targetSec) <= 0.12) {
                done();
              }
            };
            const timer = window.setTimeout(done, timeoutMs);
            video.addEventListener("seeked", checkReady);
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

  syncPlayback(
    clips: readonly ActiveVideoClip[],
    playing: boolean,
    speedMultiplier = 1,
    masterVolume = 1,
  ): void {
    const mv = Math.max(0, Math.min(1, Number.isFinite(masterVolume) ? masterVolume : 1));
    if (!playing) {
      for (const entry of this.mediaPool.values()) {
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

    const activeByPool = new Map<string, ActiveVideoClip>();
    for (const c of clips) {
      const poolKey = this.clipPoolKey.get(c.clip.id);
      if (poolKey) activeByPool.set(poolKey, c);
    }

    for (const [poolKey, entry] of this.mediaPool.entries()) {
      const active = activeByPool.get(poolKey);
      const { video } = entry;
      this.clearPendingNotify(entry);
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

      const wantMuted =
        Boolean(active.clip.muted) || (active.clip.volume ?? 1) <= 0.001 || mv <= 0.001;
      video.muted = wantMuted;
      if (!wantMuted) {
        video.volume = Math.max(0, Math.min(1, (active.clip.volume ?? 1) * mv));
      }

      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      const targetSec = clampVideoTargetSec(video, active.mediaTimeSec);
      const switchedClip = entry.lastClipId !== active.clip.id;
      const driftLimit = switchedClip ? 0.08 : 0.25;
      entry.lastClipId = active.clip.id;
      if (Math.abs(video.currentTime - targetSec) > driftLimit && (!video.seeking || switchedClip)) {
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

  drawSingleClip(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    active: ActiveVideoClip,
    theme?: ThemeTokens,
  ): RenderedVideoBounds | null {
    const { clip, mediaTimeSec } = active;
    const isFullscreen = clip.layout === "fullscreen" && !clip.rect;
    const baseRect = resolveMediaRect(clip.layout, clip.rect, width, height);
    const hasCustomMotion = Boolean(
      clip.enter || clip.exit || clip.motion || (clip.keyframes && clip.keyframes.length > 0),
    );
    const durationSec = active.durationSec && active.durationSec > 0 ? active.durationSec : 5;
    const elapsedSec =
      typeof active.elapsedSec === "number" ? active.elapsedSec : active.progress * durationSec;

    const pose = evaluateMediaMotion({
      elapsedSec,
      durationSec,
      baseRect,
      canvasW: width,
      canvasH: height,
      isFullscreen,
      baseOpacity: hasCustomMotion ? clip.opacity : active.opacity * clip.opacity,
      fadeSec: hasCustomMotion ? clip.fadeSec : 0,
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

    const poolKey = this.clipPoolKey.get(clip.id);
    const entry = this.getEntryForClip(clip.id);
    const video = entry?.video;
    const ready = Boolean(video && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0);
    const isMissing = !ready && Boolean(poolKey && this.failedPoolKeys.has(poolKey));
    if (ready && video && entry) {
      const targetSec = clampVideoTargetSec(video, mediaTimeSec);
      if (video.paused && !video.seeking && Math.abs(video.currentTime - targetSec) > 0.04) {
        this.clearPendingNotify(entry);
        const notifyReady = () => {
          this.clearPendingNotify(entry);
          this.onFrameReady?.();
        };
        entry.pendingNotify = notifyReady;
        video.addEventListener("seeked", notifyReady, { once: true });
        try {
          video.currentTime = targetSec;
        } catch {
          this.clearPendingNotify(entry);
        }
      }
    }

    const srcW = ready && video ? video.videoWidth : 0;
    const srcH = ready && video ? video.videoHeight : 0;
    const srcCrop =
      srcW > 0 && srcH > 0
        ? computeClipZoomViewport(clip.zoomTracks, mediaTimeSec, elapsedSec, srcW, srcH)
        : null;
    const cursorUrl = clip.cursorTrack ? this.clipCursorUrl.get(clip.id) : undefined;
    const parsedCursor = cursorUrl ? this.cursorTracks.get(cursorUrl)?.track : undefined;

    drawFramedMediaSource(
      ctx,
      ready && video ? video : null,
      srcW,
      srcH,
      pose,
      width,
      height,
      {
        fit: clip.fit ?? "cover",
        isFullscreen,
        opaqueContainMatte: true,
        mask: clip.mask,
        radius: clip.radius,
        shadow: clip.shadow,
        borderColor: clip.borderColor,
        borderWidth: clip.borderWidth,
        brightness: clip.brightness,
        contrast: clip.contrast,
        saturate: clip.saturate,
        caption: clip.caption,
        defaultBorderColor: isFullscreen ? undefined : "#3f9a8c",
        defaultBorderWidth: isFullscreen ? 0 : 2.5,
        theme,
        srcCrop,
        afterDrawSource:
          parsedCursor && clip.cursorTrack && srcW > 0 && srcH > 0
            ? (drawCtx, dest, canvasScale) => {
                const ct = clip.cursorTrack!;
                const state = evaluateCursorAtTime(parsedCursor, mediaTimeSec, ct);
                if (!state) return;
                drawVectorCursor(drawCtx, state, srcW, srcH, srcCrop, dest, {
                  style: ct.style ?? "macos",
                  scale: ct.scale ?? 1,
                  canvasScale,
                  rippleColor: ct.rippleColor ?? theme?.accent ?? "#a8c7fa",
                });
              }
            : undefined,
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
          ctx.fillText(`MISSING VIDEO · ${clip.file}`, lx + 16 * scale, ly + 16 * scale, lw - 32 * scale);

          ctx.font = `600 ${Math.round(18 * scale)}px ${SANS_FONT}`;
          ctx.fillStyle = "#f6d6d3";
          // Diagnostic copy follows the clip's own language (its caption); Chinese by default.
          const zh = (clip.caption === undefined || /[\u3400-\u9fff]/.test(clip.caption));
          ctx.fillText(zh ? "视频素材文件缺失" : "Video file missing", lx + 16 * scale, ly + 46 * scale, lw - 32 * scale);

          ctx.font = `500 ${Math.round(13 * scale)}px ${SANS_FONT}`;
          ctx.fillStyle = "#d9a6a1";
          ctx.fillText(
            zh ? "文件不存在或无法读取，请检查路径或重新定位" : "The file is missing or unreadable; check or relink the path",
            lx + 16 * scale,
            ly + 78 * scale,
            lw - 32 * scale,
          );
          return;
        }

        ctx.fillStyle = "#101824";
        ctx.fillRect(lx, ly, lw, lh);
        const grad = ctx.createLinearGradient(lx, ly, lx + lw, ly + lh);
        grad.addColorStop(0, "rgba(63, 154, 140, 0.22)");
        grad.addColorStop(1, "rgba(232, 200, 122, 0.14)");
        ctx.fillStyle = grad;
        ctx.fillRect(lx, ly, lw, lh);

        ctx.font = `700 ${Math.round(13 * scale)}px monospace`;
        ctx.fillStyle = "#86d0c2";
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.fillText(`VIDEOLAYER · ${clip.file}`, lx + 16 * scale, ly + 16 * scale, lw - 32 * scale);

        ctx.font = `600 ${Math.round(18 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = "#f4efe6";
        ctx.fillText(clip.caption ?? "外挂视频片段", lx + 16 * scale, ly + 48 * scale, lw - 32 * scale);

        ctx.font = `600 ${Math.round(13 * scale)}px monospace`;
        ctx.fillStyle = "#e8c87a";
        ctx.fillText(`t = ${mediaTimeSec.toFixed(2)}s`, lx + 16 * scale, ly + 84 * scale);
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

  drawClips(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    clips: readonly ActiveVideoClip[],
    theme?: ThemeTokens,
  ): RenderedVideoBounds[] {
    if (clips.length === 0) return [];
    const bounds: RenderedVideoBounds[] = [];
    for (const active of clips) {
      const b = this.drawSingleClip(ctx, width, height, active, theme);
      if (b) bounds.push(b);
    }
    return bounds;
  }

  dispose(): void {
    for (const entry of this.mediaPool.values()) {
      teardownVideoElement(entry.video);
    }
    this.mediaPool.clear();
    this.clipPoolKey.clear();
    this.failedPoolKeys.clear();
  }
}
