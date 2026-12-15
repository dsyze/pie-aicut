import type { MotionAnchor, ThemeTokens } from "@mappie/schema";

/**
 * Shared drawing kit for Pie AICut motion components.
 * Everything here is deterministic (pure function of time/progress) so preview == export.
 */

export interface ActiveMotionClock {
  progress: number;
  /** Seconds since the card became active (engine provided). */
  elapsedSec?: number;
  /** Total active window in seconds (engine provided). */
  durationSec?: number;
}

export interface MotionFrame {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Unscaled layout factor relative to 1920×1080 (landscape) or 1080-wide (portrait). */
  baseS: number;
  /** Effective card layout scale (`baseS * cardScale`). */
  s: number;
  /** Applied card geometry multiplier (`theme.cardScale * card.scale`). */
  cardScale: number;
  /** Applied card text size multiplier (`theme.fontScale`). */
  fontScale: number;
  portrait: boolean;
  theme: ThemeTokens;
  /** Top/bottom cinema letterbox bar height in px (0 when disabled or portrait). */
  letterboxBarH?: number;
}

let currentFontScale = 1;

/** Temporarily apply `fontScale` to all `setFont` calls within `fn`. */
export function withFontScale<T>(scale: number, fn: () => T): T {
  const prev = currentFontScale;
  currentFontScale = Number.isFinite(scale) ? Math.max(0.75, Math.min(1.5, scale)) : 1;
  try {
    return fn();
  } finally {
    currentFontScale = prev;
  }
}

function clampScale(val: number | undefined, lo: number, hi: number): number {
  if (typeof val !== "number" || !Number.isFinite(val)) return 1;
  return Math.max(lo, Math.min(hi, val));
}

export function createMotionFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  theme: ThemeTokens,
  cardScaleOverride = 1,
  letterboxBarH = 0,
): MotionFrame {
  const portrait = height > width;
  // Portrait (9:16) gets a 1.2× type boost: phone viewers read at arm's length on a narrow frame.
  const baseS = portrait ? (width / 1080) * 1.2 : Math.min(width / 1920, height / 1080);
  const themeCardScale = clampScale(theme.cardScale, 0.7, 1.5);
  const itemScale = clampScale(cardScaleOverride, 0.6, 1.6);
  const cardScale = clampScale(themeCardScale * itemScale, 0.6, 1.75);
  const fontScale = clampScale(theme.fontScale, 0.75, 1.5);
  const s = baseS * cardScale;
  return {
    ctx,
    width,
    height,
    baseS,
    s,
    cardScale,
    fontScale,
    portrait,
    theme,
    letterboxBarH: Number.isFinite(letterboxBarH) ? Math.max(0, letterboxBarH) : 0,
  };
}

/** Expand width fraction cap smoothly when `cardScale > 1`, clamped at `maxFrac` (default 92%). */
export function scaledWidthCap(f: MotionFrame, baseFrac: number, maxFrac = 0.92): number {
  return f.width * (f.cardScale > 1 ? Math.min(maxFrac, baseFrac * f.cardScale) : baseFrac);
}

export const clamp01 = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t);
export const easeOutCubic = (t: number): number => 1 - (1 - clamp01(t)) ** 3;
export const easeInOutCubic = (t: number): number => {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - (-2 * c + 2) ** 3 / 2;
};
export const easeOutExpo = (t: number): number => {
  const c = clamp01(t);
  return c >= 1 ? 1 : 1 - 2 ** (-10 * c);
};
export const easeOutBack = (t: number): number => {
  const c = clamp01(t);
  const k = 1.70158;
  return 1 + (k + 1) * (c - 1) ** 3 + k * (c - 1) ** 2;
};

/**
 * Returns a local animation phase helper in seconds. When the engine does not provide absolute
 * timing (e.g. asset library thumbnails), progress is mapped onto a nominal 6-second window.
 */
export function motionClock(active: ActiveMotionClock): {
  elapsed: number;
  total: number;
  at: (startSec: number, durSec: number) => number;
} {
  const total = active.durationSec && active.durationSec > 0 ? active.durationSec : 6;
  const elapsed = typeof active.elapsedSec === "number" ? active.elapsedSec : clamp01(active.progress) * total;
  return {
    elapsed,
    total,
    at: (startSec, durSec) => clamp01((elapsed - startSec) / Math.max(0.0001, durSec)),
  };
}

export function roundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (radius <= 0.01) {
    ctx.rect(x, y, w, h);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/** Apply alpha to `#rrggbb`, `rgb()` or `rgba()` colors. */
export function withAlpha(color: string, alpha: number): string {
  const a = Math.max(0, Math.min(1, alpha));
  const c = color.trim();
  const hex = c.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1]!, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a.toFixed(3)})`;
  }
  const rgb = c.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgb) {
    const base = rgb[4] !== undefined ? Number(rgb[4]) : 1;
    return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${(base * a).toFixed(3)})`;
  }
  return c;
}

export function setFont(ctx: CanvasRenderingContext2D, weight: number | string, px: number, family: string): void {
  const effPx = Math.max(1, Math.round(px * currentFontScale));
  ctx.font = `${weight} ${effPx}px ${family}`;
}

export function setTracking(ctx: CanvasRenderingContext2D, px: number): void {
  const c = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ("letterSpacing" in c) c.letterSpacing = `${px.toFixed(1)}px`;
}

export interface WrappedLine {
  text: string;
  /** Index into the original string where this line starts. */
  start: number;
  end: number;
  width: number;
}

/**
 * True when a card's own copy is CJK: built-in chrome labels (e.g. "单位" / "Unit") follow the
 * language the card is written in, so a card never mixes languages.
 */
export function cardTextIsCjk(...texts: Array<string | undefined>): boolean {
  return texts.some((t) => typeof t === "string" && /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(t));
}

const CJK_CLASS = "\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F\\u2018-\\u201F\\u2014\\u2026";
const TOKEN_RE = new RegExp(`[${CJK_CLASS}]|[^\\s${CJK_CLASS}]+\\s*|\\s+`, "g");
const NO_LINE_START = /^[，。、；：！？）》」』”’,.;:!?)\]…—]/;

/**
 * Greedy line wrapper aware of CJK (break anywhere) and Latin (break on spaces), with basic
 * kinsoku (closing punctuation never starts a line). Respects explicit `\n`.
 */
export function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = Infinity,
  measure: (line: string, start: number) => number = (line) => ctx.measureText(line).width,
): WrappedLine[] {
  const out: WrappedLine[] = [];
  let paraStart = 0;
  const paragraphs = text.split("\n");
  for (const para of paragraphs) {
    let lineText = "";
    let lineStart = paraStart;
    TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TOKEN_RE.exec(para))) {
      const tok = m[0];
      const candidate = lineText + tok;
      const w = maxWidth === Infinity ? 0 : measure(candidate.trimEnd(), lineStart);
      if (w > maxWidth && lineText.trim().length > 0 && !NO_LINE_START.test(tok)) {
        const trimmed = lineText.trimEnd();
        out.push({ text: trimmed, start: lineStart, end: lineStart + trimmed.length, width: measure(trimmed, lineStart) });
        lineStart = paraStart + m.index;
        lineText = tok.trimStart() === tok ? tok : tok.trimStart();
        if (lineText !== tok) lineStart += tok.length - lineText.length;
      } else {
        lineText = candidate;
      }
    }
    const trimmed = lineText.trimEnd();
    if (trimmed.length > 0 || para.length === 0) {
      out.push({ text: trimmed, start: lineStart, end: lineStart + trimmed.length, width: measure(trimmed, lineStart) });
    }
    paraStart += para.length + 1;
  }

  if (out.length > maxLines) {
    const kept = out.slice(0, maxLines);
    const last = kept[kept.length - 1]!;
    let t = last.text;
    while (t.length > 1 && measure(`${t}…`, last.start) > maxWidth) t = t.slice(0, -1);
    kept[kept.length - 1] = { ...last, text: `${t}…`, end: last.start + t.length, width: measure(`${t}…`, last.start) };
    return kept;
  }
  return out;
}

/** Shrink font size until `text` fits `maxWidth` (single line). Returns chosen px. */
export function fitFontPx(
  ctx: CanvasRenderingContext2D,
  text: string,
  weight: number | string,
  family: string,
  startPx: number,
  minPx: number,
  maxWidth: number,
): number {
  let px = startPx;
  setFont(ctx, weight, px, family);
  while (px > minPx && ctx.measureText(text).width > maxWidth) {
    px = Math.max(minPx, px * 0.93);
    setFont(ctx, weight, px, family);
  }
  return px;
}

export interface SafePads {
  padX: number;
  padTop: number;
  padBottom: number;
}

export function safePads(f: MotionFrame): SafePads {
  const { width, height, baseS, portrait, theme } = f;
  if (portrait) {
    return { padX: Math.round(width * 0.07), padTop: Math.round(height * 0.12), padBottom: Math.round(height * 0.22) };
  }
  const capFactor = Math.max(1, theme.captionScale ?? 1);
  const lb = Math.max(0, f.letterboxBarH ?? 0);
  const lbPad = lb > 0 ? Math.round(lb + 24 * baseS) : 0;
  return {
    padX: Math.round(52 * baseS),
    padTop: Math.max(Math.round(54 * baseS), lbPad),
    padBottom: Math.max(Math.round((80 + 46 * capFactor) * baseS), lbPad),
  };
}

export function resolveCardBox(
  f: MotionFrame,
  anchor: MotionAnchor | undefined,
  cardW: number,
  cardH: number,
): [number, number] {
  const { width, height } = f;
  const { padX, padTop, padBottom } = safePads(f);
  let x: number;
  let y: number;
  if (anchor === "top-left") {
    x = padX;
    y = padTop;
  } else if (anchor === "top-right") {
    x = width - padX - cardW;
    y = padTop;
  } else if (anchor === "bottom-right") {
    x = width - padX - cardW;
    y = height - padBottom - cardH;
  } else if (anchor === "bottom-left") {
    x = padX;
    y = height - padBottom - cardH;
  } else if (anchor === "lower-third") {
    x = (width - cardW) / 2;
    y = height - padBottom - cardH;
  } else {
    x = (width - cardW) / 2;
    y = Math.max(padTop, (height - padBottom - cardH) * (f.portrait ? 0.5 : 0.48) + (f.portrait ? padTop * 0.35 : 0));
  }
  if (f.cardScale > 1) {
    if (cardW <= width - padX * 2) x = Math.max(padX, Math.min(width - padX - cardW, x));
    if (cardH <= height - padTop - padBottom) y = Math.max(padTop, Math.min(height - padBottom - cardH, y));
  }
  return [x, y];
}

/** Standard themed card surface (fill + optional shadow + outline). */
export function drawCardSurface(
  f: MotionFrame,
  x: number,
  y: number,
  w: number,
  h: number,
  opts: { stroke?: string; shadow?: boolean; radius?: number; fill?: string } = {},
): void {
  const { ctx, theme, s } = f;
  const r = (opts.radius ?? theme.radius) * s;
  ctx.save();
  if (opts.shadow !== false && theme.shadowBlur > 0) {
    ctx.shadowColor = theme.shadow;
    ctx.shadowBlur = theme.shadowBlur * s;
    ctx.shadowOffsetY = theme.mode === "light" ? 8 * s : 0;
  }
  roundedRect(ctx, x, y, w, h, r);
  ctx.fillStyle = opts.fill ?? theme.surface;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  if (theme.borderWidth > 0) {
    ctx.strokeStyle = opts.stroke ?? theme.hairline;
    ctx.lineWidth = theme.borderWidth * s;
    ctx.stroke();
  }
  ctx.restore();
}

export function countDecimals(v: number): number {
  if (!Number.isFinite(v) || Number.isInteger(v)) return 0;
  const str = String(v);
  const expIdx = str.search(/[eE]/);
  if (expIdx >= 0) {
    const mantissa = str.slice(0, expIdx);
    const exp = parseInt(str.slice(expIdx + 1), 10);
    const dotIdx = mantissa.indexOf(".");
    const fracLen = dotIdx < 0 ? 0 : mantissa.length - dotIdx - 1;
    return Math.min(6, Math.max(0, fracLen - exp));
  }
  const idx = str.indexOf(".");
  return idx < 0 ? 0 : Math.min(6, str.length - idx - 1);
}

export function formatNumber(v: number, decimals: number): string {
  return v.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

export type Sentiment = "positive" | "negative" | "neutral";

export function detectSentiment(text: string | undefined): Sentiment {
  if (!text) return "neutral";
  const t = text.trim();
  if (/^[+↑▲]/.test(t)) return "positive";
  if (/^[-−↓▼]/.test(t)) return "negative";
  return "neutral";
}

/** "Nice" axis ticks (1/2/2.5/5 × 10^n). */
export function niceTicks(lo: number, hi: number, count = 4): { min: number; max: number; step: number; ticks: number[] } {
  if (!(hi > lo)) {
    const pad = Math.abs(hi) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  const rough = (hi - lo) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / mag;
  const stepMul = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const step = stepMul * mag;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step * 0.001; v += step) ticks.push(Number(v.toFixed(10)));
  return { min, max, step, ticks };
}

/** Monotone cubic (Fritsch–Carlson) tangents so trend lines never overshoot data. */
export function monotoneTangents(xs: number[], ys: number[]): number[] {
  const n = xs.length;
  const m: number[] = new Array(n).fill(0);
  if (n < 2) return m;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((ys[i + 1]! - ys[i]!) / Math.max(1e-6, xs[i + 1]! - xs[i]!));
  m[0] = d[0]!;
  m[n - 1] = d[n - 2]!;
  for (let i = 1; i < n - 1; i++) {
    m[i] = d[i - 1]! * d[i]! <= 0 ? 0 : (d[i - 1]! + d[i]!) / 2;
  }
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i]! / d[i]!;
    const b = m[i + 1]! / d[i]!;
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * d[i]!;
      m[i + 1] = t * b * d[i]!;
    }
  }
  return m;
}

export function traceMonotonePath(ctx: CanvasRenderingContext2D, xs: number[], ys: number[], moveFirst = true): void {
  const n = xs.length;
  if (n === 0) return;
  if (moveFirst) ctx.moveTo(xs[0]!, ys[0]!);
  else ctx.lineTo(xs[0]!, ys[0]!);
  if (n === 1) return;
  const m = monotoneTangents(xs, ys);
  for (let i = 0; i < n - 1; i++) {
    const h = xs[i + 1]! - xs[i]!;
    ctx.bezierCurveTo(
      xs[i]! + h / 3,
      ys[i]! + (m[i]! * h) / 3,
      xs[i + 1]! - h / 3,
      ys[i + 1]! - (m[i + 1]! * h) / 3,
      xs[i + 1]!,
      ys[i + 1]!,
    );
  }
}
