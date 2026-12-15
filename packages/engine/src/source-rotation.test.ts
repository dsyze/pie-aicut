import { VideoClipOverlaySchema, type VideoClipOverlay } from "@mappie/schema";
import { describe, expect, it, vi } from "vitest";
import { computeClipZoomViewport, projectCursorIntoContentRect } from "./cursor-track.js";
import { orientedSourceSize } from "./media-motion.js";
import { VideoLayerManager } from "./video-layer.js";

function render(patch: Partial<VideoClipOverlay>, still = false) {
  const clip = VideoClipOverlaySchema.parse({
    id: "c", file: "a.mp4", layout: "fullscreen", from: { sec: 0 }, to: { sec: 2 }, ...patch,
  });
  const video = {
    videoWidth: 1920, videoHeight: 1080, readyState: 4, currentTime: 1, seeking: still, paused: false,
  } as HTMLVideoElement;
  const canvas = { width: 1920, height: 1080 } as HTMLCanvasElement;
  const layer = new VideoLayerManager();
  layer["clipPoolKey"].set(JSON.stringify(["s", "c"]), "slot");
  layer["mediaPool"].set("slot", { video, url: clip.file, previewStill: { canvas, mediaTimeSec: 1 } });
  const noop = () => {};
  const ctx = {
    globalAlpha: 1, save: noop, restore: noop, translate: noop, rotate: vi.fn(), drawImage: vi.fn(),
    beginPath: noop, rect: noop, closePath: noop, clip: noop, fillRect: noop,
  };
  const bounds = layer.drawSingleClip(ctx as unknown as CanvasRenderingContext2D, 540, 720, {
    clip, sceneId: "s", progress: 0.5, mediaTimeSec: 1, elapsedSec: 1, durationSec: 2, opacity: 1,
  });
  return { ctx, bounds, source: still ? canvas : video, clip };
}

describe("video source rotation before zoom and fit", () => {
  it("keeps legacy draws unchanged, and only swaps axes for 90 and 270 degrees", () => {
    for (const rotation of [0, 180] as const) {
      expect(orientedSourceSize(1920, 1080, rotation)).toEqual({ width: 1920, height: 1080 });
    }
    for (const rotation of [90, 270] as const) {
      expect(orientedSourceSize(1920, 1080, rotation)).toEqual({ width: 1080, height: 1920 });
    }
    const { ctx, source } = render({});
    expect(ctx.rotate).not.toHaveBeenCalled();
    expect(ctx.drawImage).toHaveBeenCalledWith(source, -640, -360, 1280, 720);
  });

  it.each([true, false])("rotates pixels inside the original frame (preview still = %s)", (still) => {
    const { ctx, bounds, source } = render({ sourceRotate: 270, fit: "cover" }, still);
    expect(bounds).toMatchObject({ x: 0, y: 0, width: 540, height: 720 });
    expect(ctx.rotate).toHaveBeenCalledWith(1.5 * Math.PI);
    expect(ctx.drawImage).toHaveBeenCalledWith(source, -480, -270, 960, 540);
    const contained = render({ sourceRotate: 90, fit: "contain" }, still);
    expect(contained.ctx.drawImage).toHaveBeenCalledWith(contained.source, -360, -202.5, 720, 405);
  });

  it.each([
    { sourceRotate: 0, sx: 0, sy: 0 },
    { sourceRotate: 90, sx: 0, sy: 540 },
    { sourceRotate: 180, sx: 960, sy: 540 },
    { sourceRotate: 270, sx: 960, sy: 0 },
  ] as const)("maps the upright top-left zoom and recorded pointer at $sourceRotate°", ({ sourceRotate, sx, sy }) => {
    const { ctx, clip, source } = render({
      sourceRotate, fit: "fill",
      zoomTracks: [{ startSec: 0, endSec: 2, x: 0.25, y: 0.25, zoom: 2, easeSec: 0.1, timebase: "media" }],
    });
    const dest = sourceRotate === 90 || sourceRotate === 270 ? [-360, -270, 720, 540] : [-270, -360, 540, 720];
    expect(ctx.drawImage).toHaveBeenCalledWith(source, sx, sy, 960, 540, ...dest);
    const { width, height } = orientedSourceSize(1920, 1080, sourceRotate);
    const crop = computeClipZoomViewport(clip.zoomTracks, 1, 1, width, height);
    const cursor = projectCursorIntoContentRect(
      (sx + 480) / 1920, (sy + 270) / 1080, width, height, crop,
      { dx: 0, dy: 0, dw: 540, dh: 720 }, sourceRotate,
    );
    expect(cursor).toEqual({ px: 270, py: 360 });
  });
});
