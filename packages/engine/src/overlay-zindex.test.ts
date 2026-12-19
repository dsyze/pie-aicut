import { DEFAULT_THEME_TOKENS, MappieProjectSchema } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { analyzeLayoutElements } from "./engine.js";
import { renderOverlay2D } from "./overlay-canvas.js";

function makeStubCtx(): CanvasRenderingContext2D {
  return {
    font: "",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    textAlign: "left",
    textBaseline: "top",
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetY: 0,
    clearRect: () => {},
    fillRect: () => {},
    strokeRect: () => {},
    save: () => {},
    restore: () => {},
    translate: () => {},
    scale: () => {},
    rotate: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    arc: () => {},
    arcTo: () => {},
    quadraticCurveTo: () => {},
    rect: () => {},
    clip: () => {},
    fill: () => {},
    stroke: () => {},
    setLineDash: () => {},
    fillText: () => {},
    strokeText: () => {},
    measureText: (t: string) => ({ width: t.length * 10 }),
  } as unknown as CanvasRenderingContext2D;
}

describe("unified overlay zIndex stacking & occlusion detection", () => {
  const baseProject = MappieProjectSchema.parse({
    schemaVersion: 1,
    meta: { id: "z-test", title: "Z-Order Test", fps: 30, aspect: "16:9", resolution: [1920, 1080] },
    map: { enabled: false },
    scenes: [
      {
        id: "s1",
        title: "Scene 1",
        leadSec: 0,
        tailSec: 0,
        voice: { durationSec: 5, narration: "Test", captions: [] },
      },
    ],
  });

  const scene = baseProject.scenes[0]!;

  it("draws image-clip with zIndex=20 AFTER default motion-card (zIndex=15) so image is on top", () => {
    const drawOrderLog: string[] = [];
    const ctx = makeStubCtx();

    const res = renderOverlay2D(
      ctx,
      1920,
      1080,
      {
        project: baseProject,
        scene,
        localSec: 1,
        widthKm: 2000,
        activeRoutes: [],
        activeCaption: null,
        showCollisions: false,
        showSafeZone: false,
        theme: DEFAULT_THEME_TOKENS,
        activeImageClips: [
          {
            clip: {
              id: "svg-top",
              file: "chart.svg",
              layout: "center",
              fit: "contain",
              opacity: 1,
              zIndex: 20,
              from: { sec: 0 },
              to: { sec: 5 },
            },
            elapsedSec: 1,
            durationSec: 5,
            clipStartSec: 0,
            sceneDurationSec: 5,
            captions: [],
            leadSec: 0,
          },
        ],
        onDrawImageClip: (active) => {
          drawOrderLog.push(`image:${active.clip.id}`);
          return {
            id: active.clip.id,
            file: active.clip.file,
            layout: active.clip.layout,
            x: 560,
            y: 260,
            width: 800,
            height: 500,
            opacity: 1,
          };
        },
        activeMotionCards: [
          {
            card: {
              id: "card-placeholder",
              template: "title-hero",
              title: "Placeholder",
              anchor: "center",
              backdropDim: 0,
              items: [],
              from: { sec: 0 },
              to: { sec: 5 },
            },
            progress: 1,
            opacity: 1,
          },
        ],
      },
      () => [0, 0, true],
      () => 0,
    );

    expect(drawOrderLog).toEqual(["image:svg-top"]);
    const cardEl = res.elements.find((e) => e.id === "card-placeholder");
    const imgEl = res.elements.find((e) => e.id === "svg-top");
    expect(cardEl?.zIndex).toBe(15);
    expect(imgEl?.zIndex).toBe(20);
    expect(imgEl!.drawOrder!).toBeGreaterThan(cardEl!.drawOrder!);

    const analysis = analyzeLayoutElements(res.elements, 1920, 1080, 0);
    expect(analysis.elementOverlaps).toHaveLength(1);
    expect(analysis.elementOverlaps[0]!.topId).toBe("svg-top");
    expect(analysis.elementOverlaps[0]!.occludedId).toBe("card-placeholder");
  });

  it("draws default image-clip (zIndex=10) BEFORE default motion-card (zIndex=15) and detects card occluding image", () => {
    const ctx = makeStubCtx();
    const res = renderOverlay2D(
      ctx,
      1920,
      1080,
      {
        project: baseProject,
        scene,
        localSec: 1,
        widthKm: 2000,
        activeRoutes: [],
        activeCaption: null,
        showCollisions: false,
        showSafeZone: false,
        theme: DEFAULT_THEME_TOKENS,
        activeImageClips: [
          {
            clip: {
              id: "img-mid",
              file: "photo.png",
              layout: "center",
              fit: "contain",
              opacity: 1,
              from: { sec: 0 },
              to: { sec: 5 },
            },
            elapsedSec: 1,
            durationSec: 5,
            clipStartSec: 0,
            sceneDurationSec: 5,
            captions: [],
            leadSec: 0,
          },
        ],
        onDrawImageClip: (active) => ({
          id: active.clip.id,
          file: active.clip.file,
          layout: active.clip.layout,
          x: 560,
          y: 260,
          width: 800,
          height: 500,
          opacity: 1,
        }),
        activeMotionCards: [
          {
            card: {
              id: "card-default",
              template: "title-hero",
              title: "Hero",
              anchor: "center",
              backdropDim: 0,
              items: [],
              from: { sec: 0 },
              to: { sec: 5 },
            },
            progress: 1,
            opacity: 1,
          },
        ],
      },
      () => [0, 0, true],
      () => 0,
    );

    const cardEl = res.elements.find((e) => e.id === "card-default");
    const imgEl = res.elements.find((e) => e.id === "img-mid");
    expect(imgEl!.drawOrder!).toBeLessThan(cardEl!.drawOrder!);

    const analysis = analyzeLayoutElements(res.elements, 1920, 1080, 0);
    expect(analysis.elementOverlaps).toHaveLength(1);
    expect(analysis.elementOverlaps[0]!.topId).toBe("card-default");
    expect(analysis.elementOverlaps[0]!.occludedId).toBe("img-mid");
  });

  it("ignores background fullscreen video (zIndex=0) but flags foreground fullscreen image (zIndex=20) occluding a card", () => {
    const analysis = analyzeLayoutElements(
      [
        {
          id: "bg-vid",
          kind: "video-clip",
          label: "bg",
          anchor: "fullscreen",
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          normBox: [0, 0, 1, 1],
          opacity: 1,
          zIndex: 0,
          drawOrder: 0,
        },
        {
          id: "card-1",
          kind: "motion-card",
          label: "Card",
          anchor: "center",
          x: 550,
          y: 400,
          width: 820,
          height: 176,
          normBox: [0.28, 0.37, 0.42, 0.16],
          opacity: 1,
          zIndex: 15,
          drawOrder: 1,
        },
        {
          id: "fg-full-img",
          kind: "image-clip",
          label: "fg",
          anchor: "fullscreen",
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          normBox: [0, 0, 1, 1],
          opacity: 1,
          zIndex: 20,
          drawOrder: 2,
        },
      ],
      1920,
      1080,
      0,
    );

    expect(analysis.elementOverlaps).toHaveLength(1);
    expect(analysis.elementOverlaps[0]!.topId).toBe("fg-full-img");
    expect(analysis.elementOverlaps[0]!.occludedId).toBe("card-1");
  });

  it("treats fullscreen scene3d-clip at default zIndex=5 as background without false occlusion warnings", () => {
    const analysis = analyzeLayoutElements(
      [
        {
          id: "hero-3d",
          kind: "scene3d-clip",
          label: "Hero 3D",
          anchor: "fullscreen",
          x: 0,
          y: 0,
          width: 1920,
          height: 1080,
          normBox: [0, 0, 1, 1],
          opacity: 1,
          zIndex: 5,
          drawOrder: 0,
        },
        {
          id: "title-1",
          kind: "text-clip",
          label: "Headline",
          anchor: "center",
          x: 600,
          y: 420,
          width: 720,
          height: 120,
          normBox: [0.3125, 0.3889, 0.375, 0.1111],
          opacity: 1,
          zIndex: 20,
          drawOrder: 1,
        },
      ],
      1920,
      1080,
      0,
    );
    expect(analysis.elementOverlaps).toHaveLength(0);
    expect(analysis.warnings).toHaveLength(0);
  });
});
