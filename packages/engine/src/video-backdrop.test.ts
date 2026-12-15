import { afterEach, describe, expect, it, vi } from "vitest";
import { createChinaStarterProject, upcastV1ToV2, VideoClipOverlaySchema } from "@mappie/schema";
import { backdropSize } from "./video-backdrop.js";
import { assignVideoPoolKeys, VideoLayerManager } from "./video-layer.js";

const base = {
  id: "v", file: "clip.mp4", from: { sec: 0 }, to: { sec: 2 }, sourceRotate: 270,
  rect: [0.25, 0.25, 0.5, 0.5], radius: 20, opacity: 0.7, borderWidth: 4,
  zoomTracks: [{ startSec: 0, endSec: 2, x: 0.25, y: 0.25, zoom: 2, easeSec: 0.1 }],
};

function fakeContext() {
  const noop = () => {};
  const alphas: number[] = [];
  return {
    filter: "none", globalAlpha: 1, translate: noop, beginPath: noop, closePath: noop,
    save() { alphas.push(this.globalAlpha); }, restore() { this.globalAlpha = alphas.pop()!; },
    moveTo: noop, arcTo: vi.fn(), clip: noop, rect: noop, rotate: vi.fn(), clearRect: noop,
    stroke: vi.fn(), drawImage: vi.fn(), fillRect: vi.fn(),
  };
}

describe("same-frame video backdrop", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("remains opt-in, validates reference units and retains one video decoder and one v2 clip", () => {
    expect(VideoClipOverlaySchema.parse(base).backdrop).toBeUndefined();
    const clip = VideoClipOverlaySchema.parse({ ...base, backdrop: { kind: "blur" } });
    expect(clip.backdrop).toEqual({ kind: "blur", blurPx: 48, brightness: 0.55, scale: 1 });
    for (const patch of [{ blurPx: 121 }, { brightness: 2.51 }, { scale: 0.99 }, { kind: "unknown" }]) {
      expect(VideoClipOverlaySchema.safeParse({ ...base, backdrop: { ...clip.backdrop, ...patch } }).success).toBe(false);
    }
    const project = createChinaStarterProject();
    project.scenes[0]!.videoClips = [clip];
    expect(assignVideoPoolKeys(project).requiredPool.size).toBe(1);
    const video = upcastV1ToV2(project).tracks.find(t => t.id === "t_video");
    expect(video?.clips).toHaveLength(1);
    expect(video?.clips[0]?.props).toMatchObject({ backdrop: clip.backdrop, sourceRotate: 270 });
  });

  it("bounds blur resolution independently of export size and preserves small radii", () => {
    expect(backdropSize(1080, 1920, 48)).toEqual({ w: 108, h: 192, sigma: 4.8, pad: 15 });
    expect(backdropSize(3840, 2160, 120)).toEqual({ w: 192, h: 108, sigma: 12, pad: 36 });
    expect(backdropSize(960, 540, 0)).toMatchObject({ w: 960, h: 540, pad: 0 });
  });

  it.each([false, true])("draws the same rotated crop behind the original frame (held still %s)", (seeking) => {
    const surfaces: Scratch[] = [];
    class Scratch {
      ctx = fakeContext();
      constructor(public width: number, public height: number) { surfaces.push(this); }
      getContext() { return this.ctx; }
    }
    vi.stubGlobal("OffscreenCanvas", Scratch);
    const clip = VideoClipOverlaySchema.parse({ ...base, backdrop: { kind: "blur", scale: 1.5 } });
    const video = { videoWidth: 1920, videoHeight: 1080, readyState: 4, paused: false, seeking } as HTMLVideoElement;
    const canvas = { width: 1920, height: 1080 } as HTMLCanvasElement;
    const source = seeking ? canvas : video;
    const manager = new VideoLayerManager();
    manager["clipPoolKey"].set(JSON.stringify(["s", "v"]), "slot");
    manager["mediaPool"].set("slot", { video, url: clip.file, previewStill: { canvas, mediaTimeSec: 1 } });
    const ctx = fakeContext();
    const draw = () => manager.drawSingleClip(ctx as unknown as CanvasRenderingContext2D, 1080, 1920, {
      clip, sceneId: "s", elapsedSec: 1, durationSec: 2, progress: 0.5, mediaTimeSec: 1, opacity: 1,
    });
    expect(draw()).toMatchObject({ x: 270, y: 480, width: 540, height: 960, opacity: 0.7 });
    expect(surfaces[0]?.ctx.rotate).toHaveBeenCalledWith(1.5 * Math.PI);
    expect(surfaces[0]?.ctx.drawImage).toHaveBeenCalledWith(source, 960, 0, 960, 540, -144, -81, 288, 162);
    expect(surfaces[1]?.ctx.filter).toBe("blur(4.80px) brightness(0.55)");
    expect(ctx.drawImage).toHaveBeenNthCalledWith(1, surfaces[1], 0, 0, 1080, 1920);
    expect(ctx.drawImage).toHaveBeenNthCalledWith(2, source, 960, 0, 960, 540, -480, -270, 960, 540);
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.arcTo).toHaveBeenCalled();
    expect(ctx.globalAlpha).toBe(1);
    draw();
    expect(surfaces).toHaveLength(2);
  });
});
