import { DEFAULT_THEME_TOKENS, MotionCardItemSchema } from "@mappie/schema";
import { describe, expect, it } from "vitest";
import { computeLetterboxBarHeight } from "./effects-pipeline.js";
import {
  countDecimals,
  createMotionFrame,
  detectSentiment,
  formatNumber,
  monotoneTangents,
  motionClock,
  niceTicks,
  resolveCardBox,
  safePads,
  scaledWidthCap,
  setFont,
  withAlpha,
  withFontScale,
  wrapText,
} from "./motion-kit.js";
import {
  computeDonutSlices,
  computeSpotlightPlacement,
  resolveTableModel,
} from "./motion-templates-wave2.js";

/** Minimal 2D context stub: every glyph is 10px wide (CJK 20px). */
function fakeCtx(): CanvasRenderingContext2D {
  return {
    measureText: (t: string) => ({
      width: [...t].reduce((w, ch) => w + (/[\u2E80-\u9FFF\uFF00-\uFFEF\u3000-\u303F]/.test(ch) ? 20 : 10), 0),
    }),
  } as unknown as CanvasRenderingContext2D;
}

describe("motion-kit", () => {
  it("wraps Latin text on word boundaries and keeps source indices", () => {
    const ctx = fakeCtx();
    const text = "based solely on attention mechanisms";
    const lines = wrapText(ctx, text, 160);
    expect(lines.length).toBeGreaterThan(1);
    for (const ln of lines) {
      expect(ln.width).toBeLessThanOrEqual(160);
      expect(text.slice(ln.start, ln.end)).toBe(ln.text);
      expect(ln.text.startsWith(" ")).toBe(false);
    }
  });

  it("wraps CJK anywhere but never starts a line with closing punctuation", () => {
    const ctx = fakeCtx();
    const text = "世界潮流，浩浩荡荡，顺之则昌，逆之则亡。";
    const lines = wrapText(ctx, text, 100);
    for (const ln of lines) {
      expect(/^[，。]/.test(ln.text)).toBe(false);
      expect(text.slice(ln.start, ln.end)).toBe(ln.text);
    }
    expect(lines.map((l) => l.text).join("")).toBe(text);
  });

  it("ellipsizes when exceeding maxLines", () => {
    const lines = wrapText(fakeCtx(), "一二三四五六七八九十一二三四五六七八九十", 100, 2);
    expect(lines).toHaveLength(2);
    expect(lines[1]!.text.endsWith("…")).toBe(true);
  });

  it("computes nice axis ticks", () => {
    const t = niceTicks(0, 32.5, 4);
    expect(t.min).toBe(0);
    expect(t.max).toBeGreaterThanOrEqual(32.5);
    expect([5, 10]).toContain(t.step);
    expect(t.ticks[0]).toBe(0);
  });

  it("monotone tangents flatten at local extrema (no overshoot)", () => {
    const m = monotoneTangents([0, 1, 2, 3], [0, 10, 10, 0]);
    expect(m[1]).toBe(0);
    expect(m[2]).toBe(0);
  });

  it("formats numbers & detects sentiment", () => {
    expect(countDecimals(32.5)).toBe(1);
    expect(countDecimals(21800)).toBe(0);
    expect(countDecimals(1e-5)).toBe(5);
    expect(countDecimals(0.123456)).toBe(6);
    expect(formatNumber(21800, 0)).toBe("21,800");
    expect(formatNumber(0.5, 2)).toBe("0.50");
    expect(detectSentiment("+18.4%")).toBe("positive");
    expect(detectSentiment("−3.1 pct")).toBe("negative");
    expect(detectSentiment("更短")).toBe("neutral");
  });

  it("applies alpha to hex and rgba colors", () => {
    expect(withAlpha("#ff0000", 0.5)).toBe("rgba(255, 0, 0, 0.500)");
    expect(withAlpha("rgba(10, 20, 30, 0.5)", 0.5)).toBe("rgba(10, 20, 30, 0.250)");
  });

  it("motion clock prefers absolute engine time and falls back to progress", () => {
    expect(motionClock({ progress: 0.5, elapsedSec: 1, durationSec: 10 }).at(0, 2)).toBe(0.5);
    expect(motionClock({ progress: 0.5 }).elapsed).toBe(3);
  });

  it("scales card geometry via theme.cardScale * card.scale while keeping safePads anchored to baseS", () => {
    const ctx = fakeCtx();
    const baseFrame = createMotionFrame(ctx, 1920, 1080, DEFAULT_THEME_TOKENS);
    expect(baseFrame.baseS).toBe(1);
    expect(baseFrame.s).toBe(1);
    expect(scaledWidthCap(baseFrame, 0.48)).toBeCloseTo(1920 * 0.48, 5);

    const enlargedTheme = { ...DEFAULT_THEME_TOKENS, cardScale: 1.25, fontScale: 1.2, captionScale: 1.4 };
    const scaledFrame = createMotionFrame(ctx, 1920, 1080, enlargedTheme, 1.1);
    expect(scaledFrame.baseS).toBe(1);
    expect(scaledFrame.cardScale).toBeCloseTo(1.375, 5);
    expect(scaledFrame.s).toBeCloseTo(1.375, 5);
    expect(scaledWidthCap(scaledFrame, 0.48)).toBeCloseTo(1920 * 0.48 * 1.375, 5);
    expect(scaledWidthCap(scaledFrame, 0.84)).toBeCloseTo(1920 * 0.92, 5);

    const pads = safePads(scaledFrame);
    expect(pads.padX).toBe(52);
    expect(pads.padBottom).toBeGreaterThan(126);
  });

  it("applies scoped fontScale in setFont and restores cleanly on throw", () => {
    const ctx = { font: "" } as unknown as CanvasRenderingContext2D;
    setFont(ctx, 600, 20, "sans-serif");
    expect(ctx.font).toBe("600 20px sans-serif");

    withFontScale(1.25, () => {
      setFont(ctx, 600, 20, "sans-serif");
      expect(ctx.font).toBe("600 25px sans-serif");
    });

    expect(() =>
      withFontScale(1.4, () => {
        throw new Error("boom");
      }),
    ).toThrow("boom");

    setFont(ctx, 600, 20, "sans-serif");
    expect(ctx.font).toBe("600 20px sans-serif");
  });
});

describe("wave 2 motion helpers", () => {
  it("computes normalized donut slices summing to 100% and tracks featured highlight", () => {
    const comp = computeDonutSlices([
      { label: "AI 推理", value: 48, highlight: true },
      { label: "训练集群", value: 32, highlight: false },
      { label: "数据治理", value: 20, highlight: false },
    ]);
    expect(comp.slices).toHaveLength(3);
    expect(comp.total).toBe(100);
    expect(comp.featuredIndex).toBe(0);
    const totalPct = comp.slices.reduce((a, b) => a + b.pct, 0);
    expect(totalPct).toBeCloseTo(100, 5);
    expect(comp.slices[2]!.endAngle - comp.slices[0]!.startAngle).toBeCloseTo(Math.PI * 2, 5);
  });

  it("handles zero-value donut items gracefully with equal fallback shares", () => {
    const comp = computeDonutSlices([
      { label: "A", value: 0, highlight: false },
      { label: "B", value: 0, highlight: false },
    ]);
    expect(comp.slices[0]!.pct).toBeCloseTo(50, 5);
    expect(comp.slices[1]!.pct).toBeCloseTo(50, 5);
  });

  it("resolves multi-column table cells from both cells[] and pipe-delimited detail fallback", () => {
    const card = MotionCardItemSchema.parse({
      id: "tbl-1",
      template: "data-table",
      title: "模型规格对比",
      columns: ["模型", "延迟", "成本", "备注"],
      items: [
        { label: "Pro", cells: ["120ms", "$0.02", "默认"], highlight: false },
        { label: "Flash", detail: "45ms | $0.004 | +3.2×", highlight: true },
      ],
      from: { pct: 0 },
      to: { pct: 1 },
    });
    const model = resolveTableModel(card);
    expect(model.headers).toEqual(["模型", "延迟", "成本", "备注"]);
    expect(model.rows[0]!.cells).toEqual(["120ms", "$0.02", "默认"]);
    expect(model.rows[1]!.cells).toEqual(["45ms", "$0.004", "+3.2×"]);
    expect(model.numericCols).toEqual([false, true, true, true]);
  });

  it("places callout-spotlight card inside safe bounds and away from target edge", () => {
    const rightPlace = computeSpotlightPlacement({
      width: 1920,
      height: 1080,
      padX: 52,
      padTop: 54,
      padBottom: 126,
      tx: 400,
      ty: 480,
      radius: 90,
      cardW: 440,
      cardH: 220,
      portrait: false,
      anchor: "center",
      scale: 1,
    });
    expect(rightPlace.attachEdge).toBe("left");
    expect(rightPlace.cx).toBeGreaterThan(400 + 90);
    expect(rightPlace.cx + 440).toBeLessThanOrEqual(1920 - 52);
    expect(rightPlace.cy).toBeGreaterThanOrEqual(54);
    expect(rightPlace.cy + 220).toBeLessThanOrEqual(1080 - 126);

    const portraitPlace = computeSpotlightPlacement({
      width: 1080,
      height: 1920,
      padX: 76,
      padTop: 230,
      padBottom: 422,
      tx: 540,
      ty: 560,
      radius: 100,
      cardW: 800,
      cardH: 260,
      portrait: true,
      anchor: "center",
      scale: 1.2,
    });
    expect(portraitPlace.attachEdge).toBe("top");
    expect(portraitPlace.cy).toBeGreaterThanOrEqual(560 + 100);
    expect(portraitPlace.cy + 260).toBeLessThanOrEqual(1920 - 422);
  });

  it("computes letterbox bar height and insets safePads & corner cards below 2.35:1 bars", () => {
    const letterboxFx = [
      { asset: "asset://official/effect-letterbox", enabled: true, params: { ratio: "2.35:1" } },
    ];
    const barH = computeLetterboxBarHeight(1920, 1080, letterboxFx);
    expect(barH).toBeCloseTo((1080 - 1920 / 2.35) / 2, 2);
    expect(computeLetterboxBarHeight(1080, 1920, letterboxFx)).toBe(0);
    expect(
      computeLetterboxBarHeight(1920, 1080, [
        { asset: "asset://official/effect-letterbox", enabled: false, params: { ratio: "2.35:1" } },
      ]),
    ).toBe(0);

    const ctx = fakeCtx();
    const defaultFrame = createMotionFrame(ctx, 1920, 1080, DEFAULT_THEME_TOKENS);
    expect(safePads(defaultFrame).padTop).toBe(54);
    expect(safePads(defaultFrame).padBottom).toBe(126);

    const lbFrame = createMotionFrame(ctx, 1920, 1080, DEFAULT_THEME_TOKENS, 1, barH);
    const lbPads = safePads(lbFrame);
    expect(lbPads.padTop).toBeGreaterThanOrEqual(Math.round(barH + 24));
    expect(lbPads.padBottom).toBeGreaterThanOrEqual(Math.round(barH + 24));

    const [, topLeftY] = resolveCardBox(lbFrame, "top-left", 420, 180);
    expect(topLeftY).toBeGreaterThan(barH);
  });
});
