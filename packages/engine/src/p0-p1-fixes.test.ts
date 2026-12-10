import { DEFAULT_THEME_TOKENS, MappieProjectSchema } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { renderMotionGraphicsLayer } from "./motion-graphics-layer.js";
import { renderOverlay2D } from "./overlay-canvas.js";

interface DrawRecorder {
  ctx: CanvasRenderingContext2D;
  fillRects: Array<{ x: number; y: number; w: number; h: number; fillStyle: string; globalAlpha: number }>;
  strokes: Array<{ strokeStyle: string; lineWidth: number; globalAlpha: number }>;
  texts: Array<{ text: string; x: number; y: number }>;
}

function makeRecordingCtx(): DrawRecorder {
  const fillRects: DrawRecorder["fillRects"] = [];
  const strokes: DrawRecorder["strokes"] = [];
  const texts: DrawRecorder["texts"] = [];
  const stack: Array<{
    fillStyle: string;
    strokeStyle: string;
    lineWidth: number;
    globalAlpha: number;
    font: string;
  }> = [];

  const ctxObj = {
    font: "600 16px sans-serif",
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
    fillRect: (x: number, y: number, w: number, h: number) => {
      fillRects.push({
        x,
        y,
        w,
        h,
        fillStyle: String(ctxObj.fillStyle),
        globalAlpha: ctxObj.globalAlpha,
      });
    },
    strokeRect: () => {},
    save: () => {
      stack.push({
        fillStyle: String(ctxObj.fillStyle),
        strokeStyle: String(ctxObj.strokeStyle),
        lineWidth: ctxObj.lineWidth,
        globalAlpha: ctxObj.globalAlpha,
        font: ctxObj.font,
      });
    },
    restore: () => {
      const top = stack.pop();
      if (top) {
        ctxObj.fillStyle = top.fillStyle;
        ctxObj.strokeStyle = top.strokeStyle;
        ctxObj.lineWidth = top.lineWidth;
        ctxObj.globalAlpha = top.globalAlpha;
        ctxObj.font = top.font;
      }
    },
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
    stroke: () => {
      strokes.push({
        strokeStyle: String(ctxObj.strokeStyle),
        lineWidth: ctxObj.lineWidth,
        globalAlpha: ctxObj.globalAlpha,
      });
    },
    setLineDash: () => {},
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y });
    },
    strokeText: () => {},
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    measureText: (t: string) => ({ width: t.length * 10 }),
  };

  return {
    ctx: ctxObj as unknown as CanvasRenderingContext2D,
    fillRects,
    strokes,
    texts,
  };
}

describe("P0/P1 engine fixes: chapter-card backdropDim, letterbox safe zone, and vector rivers", () => {
  it("honors backdropDim and params.backdropOpacity on centered chapter-card without double-dimming", () => {
    const baseCard = {
      id: "ch1",
      template: "chapter-card" as const,
      kicker: "第一章 · 01",
      title: "四渡赤水",
      subtitle: "战略转移的决定性转折",
      anchor: "center" as const,
      items: [],
      backdropDim: 0,
      from: { sec: 0 },
      to: { sec: 5 },
    };

    const recDefault = makeRecordingCtx();
    renderMotionGraphicsLayer(
      recDefault.ctx,
      1920,
      1080,
      [{ card: baseCard, progress: 0.5, opacity: 1, elapsedSec: 2, durationSec: 5 }],
      DEFAULT_THEME_TOKENS,
    );
    const fullBgDefault = recDefault.fillRects.filter((r) => r.x === 0 && r.y === 0 && r.w === 1920 && r.h === 1080);
    expect(fullBgDefault).toHaveLength(1);
    expect(fullBgDefault[0]!.fillStyle).toContain("0.960");

    const recLowDim = makeRecordingCtx();
    renderMotionGraphicsLayer(
      recLowDim.ctx,
      1920,
      1080,
      [{ card: { ...baseCard, backdropDim: 0.05 }, progress: 0.5, opacity: 1, elapsedSec: 2, durationSec: 5 }],
      DEFAULT_THEME_TOKENS,
    );
    // Must draw only the chapter-card's own 0.05 slate (no shared scrim rect on top/under it)
    const fullBgLow = recLowDim.fillRects.filter((r) => r.x === 0 && r.y === 0 && r.w === 1920 && r.h === 1080);
    expect(fullBgLow).toHaveLength(1);
    expect(fullBgLow[0]!.fillStyle).toContain("0.050");

    const recTransparent = makeRecordingCtx();
    renderMotionGraphicsLayer(
      recTransparent.ctx,
      1920,
      1080,
      [
        {
          card: { ...baseCard, backdropDim: 0, params: { backdropOpacity: 0 } },
          progress: 0.5,
          opacity: 1,
          elapsedSec: 2,
          durationSec: 5,
        },
      ],
      DEFAULT_THEME_TOKENS,
    );
    const fullBgNone = recTransparent.fillRects.filter((r) => r.x === 0 && r.y === 0 && r.w === 1920 && r.h === 1080);
    expect(fullBgNone).toHaveLength(0);
  });

  it("insets top-left motion-card cleanly below 2.35:1 letterbox bar in renderOverlay2D", () => {
    const project = MappieProjectSchema.parse({
      schemaVersion: 1,
      meta: { id: "lb-test", title: "Letterbox SafeZone", fps: 30, aspect: "16:9", resolution: [1920, 1080] },
      map: { enabled: false },
      effects: [{ asset: "asset://official/effect-letterbox", enabled: true, params: { ratio: "2.35:1" } }],
      scenes: [
        {
          id: "s1",
          title: "S1",
          leadSec: 0,
          tailSec: 0,
          voice: { durationSec: 5, narration: "test", captions: [] },
        },
      ],
    });
    const rec = makeRecordingCtx();
    const res = renderOverlay2D(
      rec.ctx,
      1920,
      1080,
      {
        project,
        scene: project.scenes[0]!,
        localSec: 2,
        widthKm: 2000,
        activeRoutes: [],
        activeCaption: null,
        showCollisions: false,
        showSafeZone: false,
        theme: DEFAULT_THEME_TOKENS,
        activeMotionCards: [
          {
            card: {
              id: "kpi1",
              template: "kpi-counter",
              title: "兵力对比",
              anchor: "top-left",
              backdropDim: 0,
              items: [{ label: "红军", value: 3, unit: "万人" }],
              from: { sec: 0 },
              to: { sec: 5 },
            },
            progress: 0.6,
            opacity: 1,
            elapsedSec: 2,
            durationSec: 5,
          },
        ],
      },
      () => [960, 540, true],
      () => 0,
    );
    const kpiBox = res.elements.find((e) => e.id === "kpi1");
    expect(kpiBox).toBeDefined();
    // 2.35:1 bar at 1080p is 131.5px; card top must sit strictly below it (>= 155px)
    expect(kpiBox!.y).toBeGreaterThanOrEqual(155);
  });

  it("renders Natural Earth rivers filtered by minScaleRank and custom rivers with labels on 8K baked basemaps", () => {
    const project = MappieProjectSchema.parse({
      schemaVersion: 1,
      meta: { id: "river-test", title: "Chishui Rivers", fps: 30, aspect: "16:9", resolution: [1920, 1080] },
      map: {
        enabled: true,
        bakedBasemap: {
          url: "asset://official/geopack-china-cycles-8k/basemap.webp",
          boundsMeters: [-3000000, -2000000, 3000000, 2000000],
        },
        rivers: {
          enabled: true,
          minScaleRank: 2,
          color: "#3d85b8",
          custom: [
            {
              id: "chishui",
              name: "赤水河",
              waypoints: [
                [105.1, 27.6],
                [105.8, 28.1],
                [105.85, 28.8],
              ],
              widthPx: 3.4,
              label: { text: "赤水河", at: "middle" },
            },
          ],
        },
      },
      scenes: [
        {
          id: "s1",
          title: "S1",
          leadSec: 0,
          tailSec: 0,
          voice: { durationSec: 5, narration: "四渡赤水", captions: [] },
        },
      ],
    });

    const waterGeo = {
      bounds: [42, 4, 166, 66] as [number, number, number, number],
      land: [],
      lakes: [],
      rivers: [
        {
          sr: 1,
          coords: [
            [104.0, 28.5],
            [106.5, 29.5],
          ],
        },
        {
          sr: 6,
          coords: [
            [107.0, 27.0],
            [108.5, 28.0],
          ],
        },
      ],
    };

    const dummyToScreen = (xKm: number, yKm: number): [number, number, boolean] => [
      960 + xKm * 0.5,
      540 - yKm * 0.5,
      true,
    ];

    // Case 1: minScaleRank = 2 + 1 custom river -> draws 2 rivers (1 pack + 1 custom), each with bank+core = 4 strokes
    const recRank2 = makeRecordingCtx();
    renderOverlay2D(
      recRank2.ctx,
      1920,
      1080,
      {
        project,
        scene: project.scenes[0]!,
        localSec: 1,
        widthKm: 1200,
        activeRoutes: [],
        waterGeo,
        activeCaption: null,
        showCollisions: false,
        showSafeZone: false,
        theme: DEFAULT_THEME_TOKENS,
      },
      dummyToScreen,
      () => 0,
    );
    expect(recRank2.strokes).toHaveLength(4);
    expect(recRank2.texts.some((t) => t.text === "赤水河")).toBe(true);

    // Case 2: minScaleRank = 6 -> draws both pack rivers + 1 custom river = 3 rivers -> 6 strokes
    const recRank6 = makeRecordingCtx();
    const projectRank6 = {
      ...project,
      map: { ...project.map, rivers: { ...project.map.rivers, minScaleRank: 6 } },
    };
    renderOverlay2D(
      recRank6.ctx,
      1920,
      1080,
      {
        project: projectRank6,
        scene: projectRank6.scenes[0]!,
        localSec: 1,
        widthKm: 1200,
        activeRoutes: [],
        waterGeo,
        activeCaption: null,
        showCollisions: false,
        showSafeZone: false,
        theme: DEFAULT_THEME_TOKENS,
      },
      dummyToScreen,
      () => 0,
    );
    expect(recRank6.strokes).toHaveLength(6);

    // Case 3: rivers.enabled = false -> 0 river strokes and no custom river label
    const recDisabled = makeRecordingCtx();
    const projectOff = {
      ...project,
      map: { ...project.map, rivers: { ...project.map.rivers, enabled: false } },
    };
    renderOverlay2D(
      recDisabled.ctx,
      1920,
      1080,
      {
        project: projectOff,
        scene: projectOff.scenes[0]!,
        localSec: 1,
        widthKm: 1200,
        activeRoutes: [],
        waterGeo,
        activeCaption: null,
        showCollisions: false,
        showSafeZone: false,
        theme: DEFAULT_THEME_TOKENS,
      },
      dummyToScreen,
      () => 0,
    );
    expect(recDisabled.strokes).toHaveLength(0);
    expect(recDisabled.texts.some((t) => t.text === "赤水河")).toBe(false);
  });
});
