import { DEFAULT_THEME_TOKENS, MotionCardItemSchema } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { renderMotionGraphicsLayer } from "./motion-graphics-layer.js";

interface RecordedFillText {
  text: string;
  x: number;
  y: number;
}

interface RecordedRoundRect {
  x: number;
  y: number;
  w: number;
  h: number;
  fillStyle: string;
}

function makeRecordingCtx() {
  const texts: RecordedFillText[] = [];
  const rects: RecordedRoundRect[] = [];
  let lastRoundRect: { x: number; y: number; w: number; h: number } | null = null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const trackPt = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    lastRoundRect = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  };

  const ctx = {
    font: "",
    fillStyle: "#000000",
    strokeStyle: "#000000",
    lineWidth: 1,
    globalAlpha: 1,
    textAlign: "left",
    textBaseline: "top",
    shadowColor: "transparent",
    shadowBlur: 0,
    shadowOffsetY: 0,
    save: () => {},
    restore: () => {},
    translate: () => {},
    scale: () => {},
    rotate: () => {},
    beginPath: () => {
      minX = Infinity;
      minY = Infinity;
      maxX = -Infinity;
      maxY = -Infinity;
      lastRoundRect = null;
    },
    closePath: () => {},
    moveTo: (x: number, y: number) => trackPt(x, y),
    lineTo: (x: number, y: number) => trackPt(x, y),
    arc: () => {},
    arcTo: (x1: number, y1: number, x2: number, y2: number) => {
      trackPt(x1, y1);
      trackPt(x2, y2);
    },
    quadraticCurveTo: (_cx: number, _cy: number, x: number, y: number) => trackPt(x, y),
    rect: (x: number, y: number, w: number, h: number) => {
      lastRoundRect = { x, y, w, h };
    },
    clip: () => {},
    fill: () => {
      if (lastRoundRect) {
        rects.push({ ...lastRoundRect, fillStyle: String(ctx.fillStyle) });
      }
    },
    stroke: () => {},
    fillRect: (x: number, y: number, w: number, h: number) => {
      rects.push({ x, y, w, h, fillStyle: String(ctx.fillStyle) });
    },
    strokeRect: () => {},
    fillText: (text: string, x: number, y: number) => {
      texts.push({ text, x, y });
    },
    measureText: (t: string) => ({ width: t.length * 10 }),
  };

  return {
    ctx: ctx as unknown as CanvasRenderingContext2D,
    texts,
    rects,
  };
}

describe("metric-bars decimal precision, units, and scaling", () => {
  it("auto-aligns decimal places across items so 0.5 renders as 0.50 (not 1)", () => {
    const { ctx, texts } = makeRecordingCtx();
    const card = MotionCardItemSchema.parse({
      id: "bars-dec",
      template: "metric-bars",
      title: "Model Cost",
      items: [
        { label: "Claude", value: 0.5, highlight: true },
        { label: "Baseline", value: 0.25 },
      ],
      from: { sec: 0 },
      to: { sec: 4 },
    });

    renderMotionGraphicsLayer(ctx, 1920, 1080, [{ card, progress: 1, opacity: 1 }], DEFAULT_THEME_TOKENS);

    const rendered = texts.map((t) => t.text);
    expect(rendered).toContain("0.50");
    expect(rendered).toContain("0.25");
    expect(rendered).not.toContain("1");
  });

  it("supports per-item and card-level decimals and unit suffixes", () => {
    const { ctx, texts } = makeRecordingCtx();
    const card = MotionCardItemSchema.parse({
      id: "bars-unit",
      template: "metric-bars",
      title: "Latency & Share",
      unit: "s",
      decimals: 2,
      items: [
        { label: "Stage A", value: 1.5 },
        { label: "Stage B", value: 42.345, decimals: 1, unit: "%" },
      ],
      from: { sec: 0 },
      to: { sec: 4 },
    });

    renderMotionGraphicsLayer(ctx, 1920, 1080, [{ card, progress: 1, opacity: 1 }], DEFAULT_THEME_TOKENS);

    const rendered = texts.map((t) => t.text);
    expect(rendered).toContain("1.50s");
    expect(rendered).toContain("42.3%");
  });

  it("scales sub-1.0 values proportionally without clamping maxVal to 1", () => {
    const { ctx, rects } = makeRecordingCtx();
    const card = MotionCardItemSchema.parse({
      id: "bars-sub1",
      template: "metric-bars",
      title: "Small Metrics",
      items: [
        { label: "Half", value: 0.05 },
        { label: "Full", value: 0.1 },
      ],
      from: { sec: 0 },
      to: { sec: 4 },
    });

    renderMotionGraphicsLayer(ctx, 1920, 1080, [{ card, progress: 1, opacity: 1 }], DEFAULT_THEME_TOKENS);

    // Filter bar fill rects (trackH = 18px at 1920x1080 scale=1)
    const barFills = rects.filter((r) => Math.round(r.h) === 18 && r.fillStyle === DEFAULT_THEME_TOKENS.accent);
    expect(barFills).toHaveLength(2);
    const ratio = barFills[0]!.w / barFills[1]!.w;
    expect(ratio).toBeCloseTo(0.5, 2);
  });

  it("respects explicit maxValue when comparing across separate metric-bars cards", () => {
    const { ctx, rects } = makeRecordingCtx();
    const card = MotionCardItemSchema.parse({
      id: "bars-max",
      template: "metric-bars",
      title: "Bounded",
      maxValue: 1.0,
      items: [{ label: "Score", value: 0.25 }],
      from: { sec: 0 },
      to: { sec: 4 },
    });

    renderMotionGraphicsLayer(ctx, 1920, 1080, [{ card, progress: 1, opacity: 1 }], DEFAULT_THEME_TOKENS);

    const tracks = rects.filter((r) => Math.round(r.h) === 18 && r.fillStyle === DEFAULT_THEME_TOKENS.track);
    const fills = rects.filter((r) => Math.round(r.h) === 18 && r.fillStyle === DEFAULT_THEME_TOKENS.accent);
    expect(tracks).toHaveLength(1);
    expect(fills).toHaveLength(1);
    expect(fills[0]!.w / tracks[0]!.w).toBeCloseTo(0.25, 2);
  });
});
