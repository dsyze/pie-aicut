import { describe, expect, it } from "vitest";
import {
  countDecimals,
  detectSentiment,
  formatNumber,
  monotoneTangents,
  motionClock,
  niceTicks,
  withAlpha,
  wrapText,
} from "./motion-kit.js";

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
    expect(formatNumber(21800, 0)).toBe("21,800");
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
});
