import { collectProjectSfxCues, MappieProjectSchema } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { evaluateMediaMotion, resolveMediaRect } from "./media-motion.js";

describe("unified media motion engine", () => {
  it("evaluates shorthand enter/exit transitions cleanly across clip lifespan", () => {
    const baseRect = { x: 200, y: 200, width: 600, height: 400 };
    const start = evaluateMediaMotion({
      elapsedSec: 0.05,
      durationSec: 4,
      baseRect,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: false,
      baseOpacity: 1,
      enter: "slide-up",
      exit: "fade",
    });
    const mid = evaluateMediaMotion({
      elapsedSec: 2,
      durationSec: 4,
      baseRect,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: false,
      baseOpacity: 1,
      enter: "slide-up",
      exit: "fade",
    });
    const end = evaluateMediaMotion({
      elapsedSec: 3.95,
      durationSec: 4,
      baseRect,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: false,
      baseOpacity: 1,
      enter: "slide-up",
      exit: "fade",
    });

    // Slide-up enters from below base center and settles at mid
    expect(start.cy).toBeGreaterThan(mid.cy);
    expect(mid.cy).toBeCloseTo(400, 3);
    expect(mid.opacity).toBeCloseTo(1, 3);
    expect(end.opacity).toBeLessThan(0.5);
  });

  it("evaluates wipe-left reveal fraction during entrance and clears once settled", () => {
    const baseRect = { x: 100, y: 100, width: 800, height: 500 };
    const entering = evaluateMediaMotion({
      elapsedSec: 0.2,
      durationSec: 4,
      baseRect,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: false,
      baseOpacity: 1,
      enter: { kind: "wipe-left", durationSec: 0.5 },
    });
    const settled = evaluateMediaMotion({
      elapsedSec: 1.0,
      durationSec: 4,
      baseRect,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: false,
      baseOpacity: 1,
      enter: { kind: "wipe-left", durationSec: 0.5 },
    });
    expect(entering.wipe?.side).toBe("left");
    expect(entering.wipe?.frac).toBeGreaterThan(0.3);
    expect(entering.wipe?.frac).toBeLessThan(0.99);
    expect(settled.wipe).toBeUndefined();
  });

  it("applies continuous Ken Burns zoom, float bob, and fullscreen handheld overscan deterministically", () => {
    const full = { x: 0, y: 0, width: 1920, height: 1080 };
    const kbStart = evaluateMediaMotion({
      elapsedSec: 0,
      durationSec: 5,
      baseRect: full,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: true,
      baseOpacity: 1,
      motion: { kind: "ken-burns-in", intensity: 1 },
    });
    const kbEnd = evaluateMediaMotion({
      elapsedSec: 5,
      durationSec: 5,
      baseRect: full,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: true,
      baseOpacity: 1,
      motion: { kind: "ken-burns-in", intensity: 1 },
    });
    expect(kbStart.innerScale).toBeCloseTo(1, 4);
    expect(kbEnd.innerScale).toBeCloseTo(1.14, 4);

    const hh = evaluateMediaMotion({
      elapsedSec: 1.7,
      durationSec: 5,
      baseRect: full,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: true,
      baseOpacity: 1,
      motion: { kind: "handheld", intensity: 1 },
    });
    // Fullscreen handheld automatically overscans so borders stay covered
    expect(hh.width).toBeGreaterThan(1920);
    expect(hh.height).toBeGreaterThan(1080);
  });

  it("interpolates sparse keyframe channels with caption keyword alignment for punch-in zoom", () => {
    const captions = [
      { text: "先看整体架构", start: 0.5, end: 2.0 },
      { text: "这里出现核心突破", start: 2.2, end: 4.0 },
    ];
    const kfs = [
      { at: { sec: 0 }, scale: 1.0, y: 0 },
      { at: { keyword: "核心突破", offsetSec: -0.2 }, scale: 1.0, y: 0 },
      { at: { keyword: "核心突破", offsetSec: 0.2 }, scale: 1.25, y: -0.05, ease: "easeOutCubic" as const },
    ];
    const baseRect = { x: 0, y: 0, width: 1920, height: 1080 };
    // Scene leadSec=0.3, clipStartSec=0 -> keyword "核心突破" resolves to 0.3 + 2.2 = 2.5s
    const before = evaluateMediaMotion({
      elapsedSec: 1.5,
      durationSec: 6,
      baseRect,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: true,
      baseOpacity: 1,
      keyframes: kfs,
      clipStartSec: 0,
      sceneDurationSec: 6,
      captions,
      leadSec: 0.3,
    });
    const after = evaluateMediaMotion({
      elapsedSec: 3.0,
      durationSec: 6,
      baseRect,
      canvasW: 1920,
      canvasH: 1080,
      isFullscreen: true,
      baseOpacity: 1,
      keyframes: kfs,
      clipStartSec: 0,
      sceneDurationSec: 6,
      captions,
      leadSec: 0.3,
    });
    expect(before.width).toBeCloseTo(1920, 1);
    expect(after.width).toBeCloseTo(1920 * 1.25, 1);
    expect(after.cy).toBeCloseTo(540 - 1080 * 0.05, 1);
  });

  it("resolves portrait and landscape media layouts within canvas bounds", () => {
    const land = resolveMediaRect("center", undefined, 1920, 1080);
    expect(land.x).toBeGreaterThan(0);
    expect(land.x + land.width).toBeLessThan(1920);
    const port = resolveMediaRect("split-right", undefined, 1080, 1920);
    expect(port.x).toBeGreaterThan(0);
    expect(port.y + port.height).toBeLessThan(1920);
  });

  it("collects entrance SFX cues declared on videoClips and imageClips", () => {
    const proj = MappieProjectSchema.parse({
      schemaVersion: 1,
      meta: { id: "sfx-media", title: "SFX Media", fps: 30, aspect: "16:9", resolution: [1920, 1080], renderMode: "2d" },
      scenes: [
        {
          id: "S1",
          title: "Clip SFX",
          leadSec: 0,
          tailSec: 0,
          voice: { durationSec: 5, narration: "", captions: [] },
          camera: [{ at: { pct: 0 }, center: [104, 35], widthKm: 1000, ease: "linear" }],
          videoClips: [
            { id: "v1", file: "a.mp4", sfx: "whoosh-fast", from: { sec: 0.5 }, to: { sec: 4.0 } },
          ],
          imageClips: [
            { id: "img1", file: "cutout.png", enter: "pop", motion: "float", sfx: "pop-soft", from: { sec: 1.5 }, to: { sec: 4.5 } },
          ],
        },
      ],
    });
    const cues = collectProjectSfxCues(proj);
    expect(cues.map((c) => c.origin)).toEqual(["video-clip", "image-clip"]);
    expect(cues[0]!.timeSec).toBeCloseTo(0.5, 3);
    expect(cues[1]!.timeSec).toBeCloseTo(1.5, 3);
  });
});
