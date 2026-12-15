import { computeProjectTimeline, MappieProjectSchema } from "@mappie/schema";
import { describe, expect, it, vi } from "vitest";
import { MapPieEngine } from "./engine.js";
import { ImageLayerManager } from "./image-layer.js";
import { drawTextClip } from "./text-layer.js";
import { VideoLayerManager } from "./video-layer.js";

const base = { id: "cover", from: { sec: 0 }, to: { sec: 2 } };

// Exercise scene-local timing and export's static-frame checks without initializing WebGPU.
function fixture(media: Record<string, unknown>) {
  const project = MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "cover", title: "Cover", aspect: "9:16" },
    scenes: ["first", "second"].map((id) => ({
      id, leadSec: 0, tailSec: 0, voice: { durationSec: 2 }, ...media,
    })),
  });
  const timeline = computeProjectTimeline(project);
  const engine: MapPieEngine = Object.assign(Object.create(MapPieEngine.prototype), {
    project, timeline, overlayVisible: true, activeAspect: "9:16",
  });
  const noop = () => {};
  const ctx = {
    globalAlpha: 1, save: noop, restore: noop, translate: noop, rotate: noop, scale: noop,
    beginPath: noop, rect: noop, closePath: noop, clip: noop, fillRect: noop, fillText: noop,
    measureText: () => ({ width: 40 }), createLinearGradient: () => ({ addColorStop: noop }),
    stroke: vi.fn(), drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  return { engine, ctx, first: timeline.scenes[0]!, second: timeline.scenes[1]! };
}

describe("implicit media entrances", () => {
  it("draws an opaque cover at frame zero and still renders the original fade-out", () => {
    const { engine, ctx, first } = fixture({ imageClips: [{ ...base, file: "a.png", rect: [0, 0, 1, 1] }] });
    const images = new ImageLayerManager();
    const img = { complete: true, naturalWidth: 360, naturalHeight: 640 } as HTMLImageElement;
    images["images"].set(base.id, { img, url: "a.png" });
    const draw = (t: number) => images.drawSingleClip(ctx, 360, 640,
      engine["computeActiveClips"](first, t, first.scene.imageClips)[0]!);
    expect(draw(0)?.opacity).toBe(1);
    expect(ctx.drawImage).toHaveBeenCalledWith(img, -180, -320, 360, 640);
    expect(engine["computeStaticFrameKey"](0, 360, 640)).not.toBeNull();
    expect(engine["computeStaticFrameKey"](1.9, 360, 640)).toBeNull();
    expect(draw(1.9)?.opacity).toBeLessThan(1);
  });

  it("distinguishes absolute zero from a later scene's local zero for text", () => {
    const { engine, ctx, first, second } = fixture({ textClips: [{ ...base, text: "封面" }] });
    const draw = (scene: typeof first) => drawTextClip(ctx, 360, 640,
      engine["computeActiveClips"](scene, 0, scene.scene.textClips)[0]!);
    expect(draw(first)?.opacity).toBe(1);
    expect(draw(second)).toBeNull();
    expect(engine["computeStaticFrameKey"](2, 360, 640)).toBeNull();
  });

  it.each([{ enter: "fade" }, { fadeSec: 0.2 }])("honors explicit %j and bypasses the static cache", (patch) => {
    const { engine, ctx, first } = fixture({ imageClips: [{ ...base, file: "a.png", rect: [0, 0, 1, 1], ...patch }] });
    const active = engine["computeActiveClips"](first, 0, first.scene.imageClips)[0]!;
    expect(new ImageLayerManager().drawSingleClip(ctx, 360, 640, active)).toBeNull();
    expect(engine["computeStaticFrameKey"](0, 360, 640)).toBeNull();
  });

  it.each([undefined, "ken-burns-in"])("preserves frame borders and honors full rects for video with motion %s", (motion) => {
    const clip = { ...base, file: "a.mp4", motion };
    const { engine, ctx, first, second } = fixture({ videoClips: [
      clip, { ...clip, id: "full", rect: [0, 0, 1, 0.99999] },
      { ...clip, id: "late", from: { sec: 0.001 } }, { ...clip, id: "fade", fadeSec: 0.1 },
    ] });
    const videos = new VideoLayerManager();
    const draw = (scene: typeof first, time: number) => engine["computeActiveVideoClips"](scene, time)
      .map((active) => videos.drawSingleClip(ctx, 360, 640, active)?.opacity ?? 0);
    expect(draw(first, 0)).toEqual([1, 1, 0]);
    expect(ctx.stroke).toHaveBeenCalledTimes(2);
    expect(draw(second, 0)).toEqual([0, 1, 0]);
    expect(draw(first, 0.001)[2]).toBe(0);
  });
});
