import {
  computeProjectTimeline,
  resolveSceneAnchorSec,
  type AnchorContext,
  type CaptionCue,
  type MappieProject,
  type ThemeTokens,
  type VideoClipOverlay,
} from "@mappie/schema";
import {
  computeClipZoomViewport,
  drawVectorCursor,
  evaluateCursorAtTime,
  parseCursorTrackJsonl,
  type ParsedCursorTrack,
} from "./cursor-track.js";
import { drawFramedMediaSource, evaluateMediaMotion, orientedSourceSize, resolveMediaRect } from "./media-motion.js";
import { MAX_PREVIEW_GAIN, releasePreviewMediaGain, setPreviewMediaGain } from "./preview-audio.js";
import { VideoBackdropRenderer } from "./video-backdrop.js";

export type VideoUrlResolver = string | ((file: string) => string);

export interface ActiveVideoClip {
  clip: VideoClipOverlay;
  sceneId: string;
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

function clampVideoTargetSec(video: HTMLVideoElement, mediaTimeSec: number, srcFps?: number): number {
  const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
  const eps = srcFps && srcFps > 0 ? Math.min(0.004, 0.25 / srcFps) : 0.004;
  const maxSec = Number.isFinite(dur) ? Math.max(0, dur - eps) : mediaTimeSec;
  return Math.max(0, Math.min(mediaTimeSec, maxSec));
}

/**
 * Convert a media timestamp (seconds) to a zero-based source frame index.
 * Adding 1e-6 avoids floating-point boundary drift (e.g. k / fps landing at k - 1e-16).
 */
export function computeSourceFrameIndex(mediaTimeSec: number, srcFps: number): number {
  const safeT = Number.isFinite(mediaTimeSec) ? Math.max(0, mediaTimeSec) : 0;
  const safeFps = Number.isFinite(srcFps) && srcFps > 0 ? srcFps : 60;
  return Math.max(0, Math.floor(safeT * safeFps + 1e-6));
}

/**
 * Compute the midpoint timestamp (seconds) of a source frame so seeking lands
 * squarely inside the frame rather than on its boundary.
 */
export function computeFrameMidpointSec(
  frameIndex: number,
  srcFps: number,
  durationSec?: number,
): number {
  const safeIdx = Math.max(0, Math.floor(frameIndex));
  const safeFps = Number.isFinite(srcFps) && srcFps > 0 ? srcFps : 60;
  const raw = (safeIdx + 0.5) / safeFps;
  if (typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0) {
    const eps = Math.min(0.004, 0.25 / safeFps);
    return Math.max(0, Math.min(raw, Math.max(0, durationSec - eps)));
  }
  return raw;
}

/**
 * Decide whether a video element needs to re-seek for the target media time.
 * When `srcFps` is known, compares integer source frame indices instead of a
 * coarse 0.015s time threshold (which breaks slow-motion playback).
 */
export function shouldReseekVideo(
  lastSeekedFrameIdx: number | undefined,
  videoCurrentTime: number,
  mediaTimeSec: number,
  srcFps?: number,
): boolean {
  if (srcFps && srcFps > 0) {
    const targetIdx = computeSourceFrameIndex(mediaTimeSec, srcFps);
    if (lastSeekedFrameIdx === undefined || lastSeekedFrameIdx !== targetIdx) {
      return true;
    }
    const currentIdx = computeSourceFrameIndex(videoCurrentTime, srcFps);
    return currentIdx !== targetIdx;
  }
  return Math.abs(videoCurrentTime - Math.max(0, mediaTimeSec)) > 1e-6;
}

/**
 * Pool `<video>` elements by URL and non-overlapping timeline intervals across the
 * whole project, so sequential clips of the same file share a single decoder.
 */
export function assignVideoPoolKeys(
  project: MappieProject,
  urlResolver: VideoUrlResolver = "",
): {
  clipPoolKey: Map<string, string>;
  requiredPool: Map<string, { url: string; fallbackUrl?: string }>;
} {
  const clipPoolKey = new Map<string, string>();
  const requiredPool = new Map<string, { url: string; fallbackUrl?: string }>();

  interface ClipInterval {
    clipId: string;
    url: string;
    fallbackUrl?: string;
    startSec: number;
    endSec: number;
  }

  const byUrl = new Map<string, ClipInterval[]>();
  const tl = computeProjectTimeline(project);

  for (const timed of tl.scenes) {
    const s = timed.scene;
    for (const vc of s.videoClips ?? []) {
      const url = resolveMediaUrl(vc.proxyFile || vc.file, urlResolver);
      const fallbackUrl =
        vc.proxyFile && vc.proxyFile !== vc.file ? resolveMediaUrl(vc.file, urlResolver) : undefined;
      const localFrom = resolveSceneAnchorSec(project, timed, vc.from);
      const localTo = resolveSceneAnchorSec(project, timed, vc.to);
      if (localTo <= localFrom) continue;
      const startSec = timed.startSec + localFrom;
      const endSec = timed.startSec + localTo;
      const mediaKey = fallbackUrl ? JSON.stringify([url, fallbackUrl]) : url;
      const list = byUrl.get(mediaKey) ?? [];
      list.push({ clipId: videoClipKey(s.id, vc.id), url, fallbackUrl, startSec, endSec });
      byUrl.set(mediaKey, list);
    }
  }

  for (const [mediaKey, items] of byUrl.entries()) {
    items.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    const slotEndTimes: number[] = [];
    for (const item of items) {
      let assignedSlot = -1;
      for (let slot = 0; slot < slotEndTimes.length; slot++) {
        if (slotEndTimes[slot]! <= item.startSec) {
          assignedSlot = slot;
          slotEndTimes[slot] = Math.max(slotEndTimes[slot]!, item.endSec);
          break;
        }
      }
      if (assignedSlot < 0) {
        assignedSlot = slotEndTimes.length;
        slotEndTimes.push(item.endSec);
      }
      const poolKey = `${mediaKey}#${assignedSlot}`;
      clipPoolKey.set(item.clipId, poolKey);
      if (!requiredPool.has(poolKey)) {
        requiredPool.set(poolKey, {
          url: item.url,
          fallbackUrl: item.fallbackUrl,
        });
      }
    }
  }

  return { clipPoolKey, requiredPool };
}

function videoClipKey(sceneId: string, clipId: string): string {
  return JSON.stringify([sceneId, clipId]);
}

function activeClipKey(active: ActiveVideoClip): string {
  return videoClipKey(active.sceneId, active.clip.id);
}

function teardownVideoElement(video: HTMLVideoElement): void {
  releasePreviewMediaGain(video);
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

interface VideoPoolEntry {
  video: HTMLVideoElement;
  url: string;
  lastClipId?: string;
  lastSeekedFrameIdx?: number;
  mismatchedTargetSec?: number;
  /** First/last source frame that exists, measured only once a frame fails to match. */
  frameBounds?: { first: number; last: number };
  pendingNotify?: () => void;
  previewStill?: { canvas: HTMLCanvasElement; mediaTimeSec: number };
}

function hasDrawableVideoFrame(video: HTMLVideoElement): boolean {
  return !video.error && video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
}

/**
 * Source frame index the element would paint right now, read from the decoded frame itself.
 * Unlike `requestVideoFrameCallback` this is synchronous and also works while the window is hidden.
 * Returns undefined when the runtime cannot expose the frame (no WebCodecs, nothing decoded yet).
 */
function readPaintedFrameIdx(video: HTMLVideoElement, srcFps: number): number | undefined {
  if (typeof VideoFrame !== "function") return undefined;
  let frame: VideoFrame | undefined;
  try {
    frame = new VideoFrame(video);
    return Math.round((frame.timestamp / 1e6) * srcFps);
  } catch {
    return undefined;
  } finally {
    frame?.close();
  }
}

/** Thrown during export when a source frame stays wrong after every recovery attempt. */
export class VideoFrameMismatchError extends Error {
  constructor(
    readonly sceneId: string,
    readonly clipId: string,
    readonly file: string,
    readonly mediaTimeSec: number,
    readonly frameIndex: number | undefined,
    readonly attempts: number,
  ) {
    super(
      `场景 ${sceneId} 的素材 ${file} 在 ${mediaTimeSec.toFixed(3)} 秒` +
        `${frameIndex !== undefined ? `（第 ${frameIndex} 帧）` : ""}取不到正确画面，重取 ${attempts} 次仍失败`,
    );
    this.name = "VideoFrameMismatchError";
  }
}

export class VideoLayerManager {
  private readonly backdrop = new VideoBackdropRenderer();
  private mediaPool = new Map<string, VideoPoolEntry>();
  private clipPoolKey = new Map<string, string>();
  private failedPoolKeys = new Set<string>();
  private cursorTracks = new Map<string, { url: string; track: ParsedCursorTrack }>();
  private clipCursorUrl = new Map<string, string>();
  private srcFpsCache = new Map<string, number | undefined>();
  private probeFpsFn: ((file: string, url: string) => Promise<number | undefined>) | null = null;
  private frameMismatchCount = 0;
  private frameRecoveredCount = 0;
  private preloadVersion = 0;
  private onFrameReady: (() => void) | null = null;

  setProbeFps(fn: ((file: string, url: string) => Promise<number | undefined>) | null): void {
    this.probeFpsFn = fn;
  }

  setCachedSrcFps(fileOrUrl: string, fps: number): void {
    if (Number.isFinite(fps) && fps > 0) {
      this.srcFpsCache.set(fileOrUrl, fps);
    }
  }

  resetExportTelemetry(): void {
    this.frameMismatchCount = 0;
    this.frameRecoveredCount = 0;
    for (const entry of this.mediaPool.values()) {
      entry.mismatchedTargetSec = undefined;
    }
  }

  getExportTelemetry(): { frameMismatch: number; frameRecovered: number } {
    return { frameMismatch: this.frameMismatchCount, frameRecovered: this.frameRecoveredCount };
  }

  getFailedFiles(project: MappieProject): string[] {
    const files = new Set<string>();
    for (const s of project.scenes) {
      for (const vc of s.videoClips ?? []) {
        const key = this.clipPoolKey.get(videoClipKey(s.id, vc.id));
        if (key && this.failedPoolKeys.has(key)) files.add(vc.file);
      }
    }
    return [...files];
  }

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
    const version = ++this.preloadVersion;
    const { clipPoolKey: nextClipMap, requiredPool } = assignVideoPoolKeys(project, urlResolver);
    const nextCursorUrlMap = new Map<string, string>();
    const requiredCursorUrls = new Set<string>();
    const filesToProbe = new Map<string, string>();
    for (const s of project.scenes) {
      for (const vc of s.videoClips ?? []) {
        for (const file of [vc.file, vc.proxyFile]) {
          if (!file) continue;
          const url = resolveMediaUrl(file, urlResolver);
          if (!this.srcFpsCache.has(url)) filesToProbe.set(url, file);
        }
        if (vc.cursorTrack?.file) {
          const cursorUrl = resolveMediaUrl(vc.cursorTrack.file, urlResolver);
          if (cursorUrl) {
            nextCursorUrlMap.set(videoClipKey(s.id, vc.id), cursorUrl);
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

    if (this.probeFpsFn && filesToProbe.size > 0) {
      await Promise.all(
        Array.from(filesToProbe).map(async ([url, file]) => {
          try {
            const fps = await this.probeFpsFn!(file, url);
            this.srcFpsCache.set(url, typeof fps === "number" && Number.isFinite(fps) && fps > 0 ? fps : undefined);
          } catch {
            // Non-fatal: fallback to time-based seeking if ffprobe is unavailable
          }
        }),
      );
    }

    if (version !== this.preloadVersion) return;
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
          if (version !== this.preloadVersion) {
            teardownVideoElement(video);
            resolve(false);
            return;
          }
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
          if (version === this.preloadVersion && video.readyState >= 2 && video.videoWidth > 0) {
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
        if (version !== this.preloadVersion) return;
        if (!ok && spec.fallbackUrl && spec.fallbackUrl !== spec.url) {
          ok = await loadVideoSrc(poolKey, spec.fallbackUrl);
        }
        if (version === this.preloadVersion && !ok) {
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
            if (version === this.preloadVersion) {
              this.cursorTracks.set(cursorUrl, { url: cursorUrl, track: parsed });
            }
          } catch {
            // Non-fatal: video still draws even if events.jsonl is unavailable
          }
        }),
      );
    }
  }

  private seekSingleEntry(
    entry: VideoPoolEntry,
    targetSec: number,
    targetFrameIdx: number | undefined,
    srcFps: number | undefined,
    timeoutMs: number,
  ): Promise<boolean> {
    const { video } = entry;
    return new Promise((resolve) => {
      const verifySource = srcFps !== undefined && targetFrameIdx !== undefined;
      const verifyFrame = verifySource &&
        typeof video.requestVideoFrameCallback === "function";
      let callbackId: number | undefined;
      let pollId: number | undefined;
      let frameMatched = false;
      let seeked = false;

      const finish = (verified: boolean) => {
        window.clearTimeout(timer);
        if (pollId !== undefined) window.clearTimeout(pollId);
        if (callbackId !== undefined) video.cancelVideoFrameCallback?.(callbackId);
        video.removeEventListener("seeked", onSeeked);
        video.removeEventListener("error", onError);
        resolve(verified);
      };

      const onError = () => finish(false);
      const onSeeked = () => {
        if (video.seeking || video.readyState < 2 || Math.abs(video.currentTime - targetSec) > 0.002) return;
        seeked = true;
        if (!verifySource) finish(true);
        else checkPainted();
      };

      // Trust the decoded frame itself when it is readable; presentation callbacks are only the fallback.
      const checkPainted = () => {
        pollId = undefined;
        const painted = readPaintedFrameIdx(video, srcFps!);
        if (painted === undefined ? frameMatched || !verifyFrame : painted === targetFrameIdx) finish(true);
        else if (painted !== undefined) pollId = window.setTimeout(checkPainted, 8);
      };

      const timer = window.setTimeout(() => finish(false), timeoutMs);
      video.addEventListener("seeked", onSeeked);
      video.addEventListener("error", onError);
      if (verifyFrame) {
        const verify: VideoFrameRequestCallback = (_now, metadata) => {
          callbackId = undefined;
          // Decoded PTS can be rounded to microseconds on the browser media clock.
          frameMatched = Math.round(metadata.mediaTime * srcFps) === targetFrameIdx;
          if (seeked && frameMatched) {
            if (pollId !== undefined) window.clearTimeout(pollId);
            checkPainted();
          } else if (!frameMatched) callbackId = video.requestVideoFrameCallback(verify);
        };
        callbackId = video.requestVideoFrameCallback(verify);
      }
      try {
        video.currentTime = targetSec;
      } catch {
        finish(false);
      }
    });
  }

  private getSeekTarget(entry: VideoPoolEntry, mediaTimeSec: number) {
    const srcFps = this.srcFpsCache.get(entry.url);
    const clampedTime = clampVideoTargetSec(entry.video, mediaTimeSec, srcFps);
    const frameIndex = srcFps ? computeSourceFrameIndex(clampedTime, srcFps) : undefined;
    const midpoint = srcFps && frameIndex !== undefined
      ? computeFrameMidpointSec(frameIndex, srcFps, entry.video.duration)
      : clampedTime;
    return { frameIndex, midpoint, srcFps, clampedTime };
  }

  private seekPreview(entry: VideoPoolEntry, targetSec: number): void {
    const { video } = entry;
    if (!video.seeking && hasDrawableVideoFrame(video)) {
      // Changing currentTime can drop readyState before a new frame is decoded.
      const canvas = entry.previewStill?.canvas ?? document.createElement("canvas");
      if (canvas.width !== video.videoWidth) canvas.width = video.videoWidth;
      if (canvas.height !== video.videoHeight) canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      try {
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(video, 0, 0);
          entry.previewStill = { canvas, mediaTimeSec: video.currentTime };
        }
      } catch {
        // The decoder may have invalidated the frame since the readyState check.
      }
    }
    video.currentTime = targetSec;
  }

  /**
   * A container can be longer than its picture (audio running past the last frame, or a late first
   * frame). Beyond these bounds the decoder rightly holds the nearest frame.
   */
  private async readFrameBounds(
    entry: VideoPoolEntry,
    srcFps: number,
    timeoutMs: number,
  ): Promise<{ first: number; last: number } | undefined> {
    const settledFrameAt = async (sec: number) => {
      await this.seekSingleEntry(entry, sec, undefined, undefined, timeoutMs);
      await new Promise((resolve) => window.setTimeout(resolve, 200));
      return readPaintedFrameIdx(entry.video, srcFps);
    };
    const first = await settledFrameAt(0);
    const last = await settledFrameAt(clampVideoTargetSec(entry.video, Infinity, srcFps));
    return first !== undefined && last !== undefined && last >= first ? { first, last } : undefined;
  }

  /** Reopen the source in place so the next seek starts from a fresh decoder. */
  private reopenEntry(entry: VideoPoolEntry, timeoutMs: number): Promise<void> {
    const { video } = entry;
    return new Promise((resolve) => {
      const finish = () => {
        window.clearTimeout(timer);
        video.removeEventListener("loadeddata", finish);
        video.removeEventListener("error", finish);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      video.addEventListener("loadeddata", finish);
      video.addEventListener("error", finish);
      video.load();
    });
  }

  /**
   * Seek every active clip to its exact source frame.
   * With `recover` (export), a wrong frame is re-fetched through increasingly disruptive steps
   * (seek away and back, then reopen the decoder) and throws `VideoFrameMismatchError` if it never matches.
   */
  async seekActiveVideos(
    clips: readonly ActiveVideoClip[],
    timeoutMs = 2000,
    opts: { recover?: boolean } = {},
  ): Promise<void> {
    if (typeof window === "undefined" || clips.length === 0) return;
    await Promise.all(clips.map(async (active) => {
      const entry = this.getEntryForClip(activeClipKey(active));
      if (!entry) return;
      const { video } = entry;
      this.clearPendingNotify(entry);
      entry.previewStill = undefined;
      if (video.readyState < 1 || video.error) {
        if (!opts.recover) return;
        await this.reopenEntry(entry, timeoutMs * 4);
        entry.lastSeekedFrameIdx = undefined;
      }
      if (!video.paused) {
        video.pause();
        entry.lastSeekedFrameIdx = undefined;
      }
      video.muted = true;

      const { srcFps, frameIndex, midpoint, clampedTime } = this.getSeekTarget(entry, active.mediaTimeSec);
      if (
        entry.mismatchedTargetSec === undefined &&
        !shouldReseekVideo(entry.lastSeekedFrameIdx, video.currentTime, clampedTime, srcFps) &&
        video.readyState >= 2 && !video.seeking
      ) return;

      // Vary the timestamp within the same frame so Chromium cannot skip the repeated seek.
      const inFrame = (offset: number) => srcFps && frameIndex !== undefined
        ? clampVideoTargetSec(video, (frameIndex + offset) / srcFps, srcFps)
        : midpoint;
      const expectedIdx = () => {
        const bounds = entry.frameBounds;
        return frameIndex !== undefined && bounds
          ? Math.max(bounds.first, Math.min(bounds.last, frameIndex))
          : frameIndex;
      };
      let attempts = 1;
      let verified = await this.seekSingleEntry(entry, midpoint, expectedIdx(), srcFps, timeoutMs);
      if (!verified) {
        attempts += 1;
        verified = await this.seekSingleEntry(entry, inFrame(0.375), expectedIdx(), srcFps, timeoutMs);
      }
      if (opts.recover && !verified && srcFps && !entry.frameBounds) {
        entry.frameBounds = await this.readFrameBounds(entry, srcFps, timeoutMs);
      }
      for (let round = 0; opts.recover && !verified && round < 3; round++) {
        attempts += 1;
        if (round > 0) await this.reopenEntry(entry, timeoutMs * 4);
        const away = clampedTime > 1 ? clampedTime - 1 : clampedTime + 1;
        await this.seekSingleEntry(entry, clampVideoTargetSec(video, away, srcFps), undefined, undefined, timeoutMs);
        verified = await this.seekSingleEntry(entry, inFrame(0.5 + round * 0.1), expectedIdx(), srcFps, timeoutMs * 2);
      }
      if (verified && attempts > 1 && expectedIdx() === frameIndex) this.frameRecoveredCount += 1;
      entry.lastSeekedFrameIdx = verified ? frameIndex : undefined;
      entry.mismatchedTargetSec = verified ? undefined : active.mediaTimeSec;
      if (!verified) {
        this.frameMismatchCount += 1;
        // Without WebCodecs the painted frame cannot be read, so a mismatch is only counted.
        if (opts.recover && typeof VideoFrame === "function") {
          throw new VideoFrameMismatchError(
            active.sceneId, active.clip.id, active.clip.file, active.mediaTimeSec, frameIndex, attempts,
          );
        }
      }
    }));
  }

  syncPlayback(
    clips: readonly ActiveVideoClip[],
    playing: boolean,
    speedMultiplier = 1,
    masterVolume = 1,
  ): void {
    const mv = Math.max(0, Math.min(MAX_PREVIEW_GAIN, Number.isFinite(masterVolume) ? masterVolume : 1));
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
      const poolKey = this.clipPoolKey.get(activeClipKey(c));
      if (poolKey) activeByPool.set(poolKey, c);
    }

    for (const [poolKey, entry] of this.mediaPool.entries()) {
      const active = activeByPool.get(poolKey);
      const { video } = entry;
      if (!active) {
        entry.previewStill = undefined;
        this.clearPendingNotify(entry);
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

      const rate = (active.clip.playbackRate ?? 1) * speedMultiplier;
      if (active.clip.speedRamp || rate < 0.25 || rate > 4) {
        if (!video.paused) video.pause();
        video.muted = true;
        continue;
      }
      this.clearPendingNotify(entry);
      entry.lastSeekedFrameIdx = undefined;
      entry.mismatchedTargetSec = undefined;
      if (Math.abs(video.playbackRate - rate) > 0.01) {
        try {
          video.playbackRate = rate;
        } catch {
          // ignore unsupported rate
        }
      }

      const clipVolume = active.clip.volume ?? 1;
      setPreviewMediaGain(video, active.clip.muted || clipVolume <= 0.001 ? 0 : clipVolume * mv);

      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : Infinity;
      const targetSec = clampVideoTargetSec(video, active.mediaTimeSec);
      const clipKey = activeClipKey(active);
      const switchedClip = entry.lastClipId !== clipKey;
      const driftLimit = switchedClip ? 0.08 : 0.25;
      entry.lastClipId = clipKey;
      if (Math.abs(video.currentTime - targetSec) > driftLimit && (!video.seeking || switchedClip)) {
        try {
          this.seekPreview(entry, targetSec);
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
      rect: clip.rect,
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

    const clipKey = activeClipKey(active);
    const poolKey = this.clipPoolKey.get(clipKey);
    const entry = this.getEntryForClip(clipKey);
    const video = entry?.video;
    const isMissing = Boolean(video?.error || (poolKey && this.failedPoolKeys.has(poolKey)));
    const frameMismatched = entry?.mismatchedTargetSec === mediaTimeSec;
    if (video && entry && video.readyState >= 1 && !isMissing && !frameMismatched) {
      const { frameIndex, midpoint, srcFps, clampedTime } = this.getSeekTarget(entry, mediaTimeSec);
      if (
        video.paused &&
        !video.seeking &&
        shouldReseekVideo(frameIndex, video.currentTime, clampedTime, srcFps)
      ) {
        this.clearPendingNotify(entry);
        const notifyReady = () => {
          this.clearPendingNotify(entry);
          this.onFrameReady?.();
        };
        entry.pendingNotify = notifyReady;
        entry.lastSeekedFrameIdx = undefined;
        entry.mismatchedTargetSec = undefined;
        video.addEventListener("seeked", notifyReady, { once: true });
        try {
          this.seekPreview(entry, midpoint);
        } catch {
          this.clearPendingNotify(entry);
        }
      }
    }

    const canDraw = !isMissing && !frameMismatched;
    const liveFrame = canDraw && video && !video.seeking && hasDrawableVideoFrame(video) ? video : undefined;
    const still = canDraw && !liveFrame ? entry?.previewStill : undefined;
    const source = liveFrame ?? still?.canvas ?? null;
    const srcW = liveFrame?.videoWidth ?? still?.canvas.width ?? 0;
    const srcH = liveFrame?.videoHeight ?? still?.canvas.height ?? 0;
    const frameMediaTimeSec = still?.mediaTimeSec ?? mediaTimeSec;
    const oriented = orientedSourceSize(srcW, srcH, clip.sourceRotate);
    const srcCrop = computeClipZoomViewport(clip.zoomTracks, frameMediaTimeSec, elapsedSec, oriented.width, oriented.height);
    const cursorUrl = clip.cursorTrack ? this.clipCursorUrl.get(clipKey) : undefined;
    const parsedCursor = cursorUrl ? this.cursorTracks.get(cursorUrl)?.track : undefined;

    // Keep the exact same live or held frame, crop and orientation. The background
    // is decorative and therefore has no separate decoder, audio or layout bounds.
    const hasBackdrop = clip.backdrop && source && this.backdrop.draw(
      ctx, width, height, source, srcW, srcH, clip.backdrop, clip.sourceRotate, srcCrop, pose.opacity,
    );

    drawFramedMediaSource(
      ctx,
      source,
      srcW,
      srcH,
      pose,
      width,
      height,
      {
        fit: clip.fit ?? "cover",
        sourceRotate: clip.sourceRotate,
        isFullscreen,
        opaqueContainMatte: !hasBackdrop,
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
                const state = evaluateCursorAtTime(parsedCursor, frameMediaTimeSec, ct);
                if (!state) return;
                drawVectorCursor(drawCtx, state, oriented.width, oriented.height, srcCrop, dest, {
                  sourceRotate: clip.sourceRotate,
                  style: ct.style ?? "macos",
                  scale: ct.scale ?? 1,
                  canvasScale,
                  rippleColor: ct.rippleColor ?? theme?.accent ?? "#a8c7fa",
                });
              }
            : undefined,
      },
      (lx, ly, lw, lh, scale) => {
        if (entry && canDraw) return;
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
    this.backdrop.dispose();
    this.preloadVersion++;
    for (const entry of this.mediaPool.values()) {
      teardownVideoElement(entry.video);
    }
    this.mediaPool.clear();
    this.clipPoolKey.clear();
    this.failedPoolKeys.clear();
  }
}
