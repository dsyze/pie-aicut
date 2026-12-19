import { describe, expect, it, vi } from "vitest";
import { VideoClipOverlaySchema, type MappieProject } from "@mappie/schema";
import {
  assignVideoPoolKeys,
  computeFrameMidpointSec,
  computeSourceFrameIndex,
  shouldReseekVideo,
  VideoLayerManager,
} from "./video-layer.js";

function makeMinimalProject(clipsByScene: Array<Array<{ id: string; file: string; fromSec: number; toSec: number }>>, sceneDur = 2): MappieProject {
  return {
    schemaVersion: 1,
    meta: {
      id: "test-video-layer",
      title: "Test",
      fps: 60,
      aspect: "16:9",
      resolution: [1920, 1080],
      theme: "editorial-dark",
      stylePreset: "editorial-map",
    },
    map: {
      enabled: false,
      projection: "mercator",
      center: [0, 0],
      zoom: 2,
      pitch: 0,
      bearing: 0,
      basemap: "dark",
    },
    audio: {
      bgm: undefined,
      targetLufs: -14,
      truePeakDb: -1.5,
    },
    media: [],
    scenes: clipsByScene.map((clips, idx) => ({
      id: `s${idx + 1}`,
      title: `Scene ${idx + 1}`,
      leadSec: 0,
      tailSec: 0,
      voice: { durationSec: sceneDur, captions: [] },
      videoClips: clips.map((c) => ({
        id: c.id,
        file: c.file,
        layout: "fullscreen" as const,
        fit: "cover" as const,
        trimInSec: 0,
        playbackRate: 1,
        volume: 1,
        muted: true,
        opacity: 1,
        from: { sec: c.fromSec },
        to: { sec: c.toSec },
      })),
    })),
  } as unknown as MappieProject;
}

describe("P0 frame-accurate video seeking", () => {
  it("1x speed at 60fps produces 60/60 unique source frames with 0 duplicates/skips", () => {
    const srcFps = 60;
    const outFps = 60;
    const indices: number[] = [];
    for (let f = 0; f < 60; f++) {
      const t = f / outFps;
      const idx = computeSourceFrameIndex(t, srcFps);
      indices.push(idx);
      const mid = computeFrameMidpointSec(idx, srcFps);
      expect(mid).toBeCloseTo((f + 0.5) / 60, 6);
    }
    expect(indices).toEqual(Array.from({ length: 60 }, (_, i) => i));
    expect(new Set(indices).size).toBe(60);
  });

  it("0.5x slow-mo repeats each source frame exactly 2 times and triggers reseek despite dt < 0.015s", () => {
    const srcFps = 60;
    const outFps = 60;
    const rate = 0.5;
    const indices: number[] = [];
    let lastSeekedIdx: number | undefined = undefined;
    let videoCurrentTime = 0;
    let reseekCount = 0;

    for (let f = 0; f < 60; f++) {
      const mediaT = (f / outFps) * rate;
      const idx = computeSourceFrameIndex(mediaT, srcFps);
      indices.push(idx);
      const needSeek = shouldReseekVideo(lastSeekedIdx, videoCurrentTime, mediaT, srcFps);
      if (f === 0 || f % 2 === 0) {
        expect(needSeek).toBe(true);
        reseekCount += 1;
        lastSeekedIdx = idx;
        videoCurrentTime = computeFrameMidpointSec(idx, srcFps);
      } else {
        expect(needSeek).toBe(false);
      }
    }
    expect(reseekCount).toBe(30);
    expect(indices).toEqual(Array.from({ length: 60 }, (_, i) => Math.floor(i / 2)));
  });

  it("0.25x slow-mo repeats each source frame exactly 4 times", () => {
    const srcFps = 60;
    const outFps = 60;
    const rate = 0.25;
    const indices: number[] = [];
    for (let f = 0; f < 60; f++) {
      const mediaT = (f / outFps) * rate;
      indices.push(computeSourceFrameIndex(mediaT, srcFps));
    }
    expect(indices).toEqual(Array.from({ length: 60 }, (_, i) => Math.floor(i / 4)));
  });

  it("stepped speed changes (1x -> 2x -> 0.5x -> 4x) produce 0 wrong frames", () => {
    const srcFps = 60;
    const outFps = 60;
    const segments = [
      { frames: 15, rate: 1 },
      { frames: 15, rate: 2 },
      { frames: 16, rate: 0.5 },
      { frames: 14, rate: 4 },
    ];
    let mediaT = 0;
    const indices: number[] = [];
    const expected: number[] = [];
    let expectedSrcFrame = 0;
    for (const seg of segments) {
      for (let i = 0; i < seg.frames; i++) {
        indices.push(computeSourceFrameIndex(mediaT, srcFps));
        expected.push(Math.floor(expectedSrcFrame + 1e-6));
        mediaT += (1 / outFps) * seg.rate;
        expectedSrcFrame += seg.rate;
      }
    }
    expect(indices).toEqual(expected);
  });

  it("pools non-overlapping clips of the same file into a single slot, and splits overlapping clips", () => {
    const proj = makeMinimalProject([
      [
        { id: "c1", file: "a.mp4", fromSec: 0, toSec: 0.5 },
        { id: "c2", file: "a.mp4", fromSec: 0.5, toSec: 1.0 },
        { id: "c3", file: "a.mp4", fromSec: 1.0, toSec: 2.0 },
        // Overlaps c2 & c3 -> needs slot #1
        { id: "c4", file: "a.mp4", fromSec: 0.8, toSec: 1.5 },
      ],
      [
        // Sequential in next scene -> reuses slot #0
        { id: "c5", file: "a.mp4", fromSec: 0, toSec: 1.0 },
      ],
    ]);

    const { clipPoolKey, requiredPool } = assignVideoPoolKeys(proj, "");
    expect(clipPoolKey.get(JSON.stringify(["s1", "c1"]))).toBe("a.mp4#0");
    expect(clipPoolKey.get(JSON.stringify(["s1", "c2"]))).toBe("a.mp4#0");
    expect(clipPoolKey.get(JSON.stringify(["s1", "c3"]))).toBe("a.mp4#0");
    expect(clipPoolKey.get(JSON.stringify(["s1", "c4"]))).toBe("a.mp4#1");
    expect(clipPoolKey.get(JSON.stringify(["s2", "c5"]))).toBe("a.mp4#0");
    expect(requiredPool.size).toBe(2);
  });

  it("allows the same clip ID in different scenes to use different source files", () => {
    const project = makeMinimalProject([
      [{ id: "v", file: "a.mp4", fromSec: 0, toSec: 2 }],
      [{ id: "v", file: "b.mp4", fromSec: 0, toSec: 2 }],
    ]);
    const { clipPoolKey } = assignVideoPoolKeys(project);
    expect(clipPoolKey.get(JSON.stringify(["s1", "v"]))).toBe("a.mp4#0");
    expect(clipPoolKey.get(JSON.stringify(["s2", "v"]))).toBe("b.mp4#0");
  });

  it("holds the decoded preview frame during a seek and keeps real media errors visible", () => {
    const snapshotClear = vi.fn();
    const snapshotDraw = vi.fn();
    const snapshot = { width: 0, height: 0, getContext: () => ({ clearRect: snapshotClear, drawImage: snapshotDraw }) };
    vi.stubGlobal("document", { createElement: () => snapshot });
    try {
      const manager = new VideoLayerManager();
      manager.setCachedSrcFps("a.mp4", 60);
      const repaint = vi.fn();
      manager.setOnFrameReady(repaint);

      const seeked = new Set<() => void>();
      let currentTime = 0;
      const video = {
        readyState: 4,
        error: null as MediaError | null,
        paused: true,
        seeking: false,
        duration: 5,
        videoWidth: 320,
        videoHeight: 180,
        addEventListener: (_event: string, fn: () => void) => seeked.add(fn),
        removeEventListener: (_event: string, fn: () => void) => seeked.delete(fn),
        get currentTime() { return currentTime; },
        set currentTime(value: number) {
          currentTime = value;
          this.readyState = 1;
          this.seeking = true;
        },
      };
      const pool = manager as unknown as { mediaPool: Map<string, unknown>; clipPoolKey: Map<string, string> };
      pool.mediaPool.set("a.mp4#0", { video, url: "a.mp4" });
      pool.clipPoolKey.set(JSON.stringify(["s1", "c1"]), "a.mp4#0");

      const drawImage = vi.fn();
      const fillText = vi.fn();
      const noop = () => {};
      const ctx = {
        globalAlpha: 1, drawImage, fillText, save: noop, restore: noop, translate: noop,
        beginPath: noop, rect: noop, closePath: noop, clip: noop, fillRect: noop, strokeRect: noop,
      } as unknown as CanvasRenderingContext2D;
      const active = {
        sceneId: "s1", progress: 0.5, opacity: 1, mediaTimeSec: 0.5, durationSec: 1,
        clip: VideoClipOverlaySchema.parse({
          id: "c1", file: "a.mp4", layout: "fullscreen", fadeSec: 0, from: { sec: 0 }, to: { sec: 1 },
          speedRamp: { keys: [{ at: { sec: 0 }, rate: 1 }] },
        }),
      };
      manager.drawSingleClip(ctx, 320, 180, active);
      manager.drawSingleClip(ctx, 320, 180, { ...active, mediaTimeSec: 0.6 });
      expect(video.seeking).toBe(true);
      expect(snapshotClear).toHaveBeenCalledExactlyOnceWith(0, 0, 320, 180);
      expect(snapshotDraw).toHaveBeenCalledExactlyOnceWith(video, 0, 0);
      expect(drawImage.mock.calls.map(([source]) => source)).toEqual([snapshot, snapshot]);
      expect(fillText).not.toHaveBeenCalled();

      video.seeking = false;
      video.readyState = 4;
      for (const callback of seeked) callback();
      expect(repaint).toHaveBeenCalledOnce();
      manager.drawSingleClip(ctx, 320, 180, active);
      expect(drawImage.mock.calls.at(-1)?.[0]).toBe(video);

      video.error = { code: 3, message: "decode failed" } as MediaError;
      manager.drawSingleClip(ctx, 320, 180, active);
      expect(drawImage).toHaveBeenCalledTimes(3);
      expect(fillText.mock.calls.some(([message]) => message === "MISSING VIDEO · a.mp4")).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("verifies presented frame via requestVideoFrameCallback, retries on mismatch, and records frameMismatch telemetry", async () => {
    // Provide minimal window shim for seekActiveVideos
    const origWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window: unknown }).window = {
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    };

    try {
      const mgr = new VideoLayerManager();
      mgr.setCachedSrcFps("a.mp4", 60);

      const listeners = new Map<string, Set<() => void>>();
      let currentTime = 0;
      let presentedMediaTime = 0; // stale frame 0!
      let seekAttempts = 0;

      const fakeVideo = {
        readyState: 4,
        error: null,
        paused: true,
        seeking: false,
        duration: 5,
        muted: true,
        videoWidth: 1920,
        videoHeight: 1080,
        pause: vi.fn(),
        addEventListener: (ev: string, fn: () => void) => {
          const set = listeners.get(ev) ?? new Set();
          set.add(fn);
          listeners.set(ev, set);
        },
        removeEventListener: (ev: string, fn: () => void) => {
          listeners.get(ev)?.delete(fn);
        },
        requestVideoFrameCallback: (cb: (now: number, meta: { mediaTime: number }) => void) => {
          if (seekAttempts === 0 || seekAttempts === 1) {
            setTimeout(() => cb(0, { mediaTime: presentedMediaTime }), 0);
          }
          return 1;
        },
        cancelVideoFrameCallback: vi.fn(),
        get currentTime() {
          return currentTime;
        },
        set currentTime(val: number) {
          seekAttempts += 1;
          currentTime = val;
          queueMicrotask(() => {
            for (const fn of listeners.get("seeked") ?? []) fn();
          });
        },
      } as unknown as HTMLVideoElement;

      // Inject into private pool for unit test
      (mgr as unknown as { mediaPool: Map<string, unknown>; clipPoolKey: Map<string, string> }).mediaPool.set(
        "a.mp4#0",
        { video: fakeVideo, url: "a.mp4", rawFile: "a.mp4" },
      );
      (mgr as unknown as { clipPoolKey: Map<string, string> }).clipPoolKey.set(JSON.stringify(["s1", "c1"]), "a.mp4#0");

      mgr.resetExportTelemetry();
      await mgr.seekActiveVideos([
        {
          sceneId: "s1",
          clip: {
            id: "c1",
            file: "a.mp4",
            layout: "fullscreen",
            fit: "cover",
            trimInSec: 0,
            playbackRate: 1,
            volume: 1,
            muted: true,
            opacity: 1,
            from: { sec: 0 },
            to: { sec: 1 },
          },
          mediaTimeSec: 10 / 60, // target frame 10, but rVFC keeps returning frame 0
          progress: 0.1,
          opacity: 1,
        },
      ], 15);

      expect(seekAttempts).toBe(2); // initial + 1 retry
      expect(mgr.getExportTelemetry().frameMismatch).toBe(1);
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window: unknown }).window = origWindow;
      }
    }
  });
});
