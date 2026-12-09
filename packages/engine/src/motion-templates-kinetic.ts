import type { KineticBackdrop, KineticTypeMode, MotionCardItem, MotionCardItemSpec, ThemeTokens } from "@mappie/schema";
import {
  clamp01,
  countDecimals,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  fitFontPx,
  formatNumber,
  setFont,
  setTracking,
  withAlpha,
  wrapText,
  type MotionFrame,
} from "./motion-kit.js";
import type { EditorialActive, EditorialBounds } from "./motion-templates-editorial.js";

/**
 * Pie AICut · Fast-cut / keynote kinetic typography (`template: "kinetic-type"`).
 *
 * One parameterised component instead of many look-alike templates:
 *  - `word-slam`   one word per beat, full frame, hard cut between words (items[].label, items[].at)
 *  - `stagger`     headline glyphs rise in one after another (title; items[].label = accent phrases)
 *  - `swap`        static `title` prefix + rotating words sliding in place (items[].label, items[].at)
 *  - `hero-number` giant counting number (items[].value + unit, items[].label as caption)
 *  - `mask`        giant knock-out letters: footage shows through the type, then zooms through
 *
 * Word timing uses the unscaled clock (`realElapsedSec` + resolved `itemStartsSec`) so words land
 * exactly on beats / spoken words; micro-animations use the tempo-scaled clock. Deterministic.
 */

export interface KineticActive extends EditorialActive {
  realElapsedSec?: number;
  tempo?: number;
  itemStartsSec?: ReadonlyArray<number | null>;
}

const CJK_RE = /[⺀-鿿豈-﫿＀-￯　-〿]/;

export function kineticModeOf(card: Pick<MotionCardItem, "kineticMode">): KineticTypeMode {
  return card.kineticMode ?? "word-slam";
}

/** Words / beats of a sequence: explicit items first, else `title` split on `|`, `/`, newlines or spaces. */
export function kineticSegments(card: Pick<MotionCardItem, "items" | "title">): MotionCardItemSpec[] {
  const items = card.items.filter((it) => it.label.trim().length > 0 || typeof it.value === "number");
  if (items.length > 0) return items;
  const raw = card.title.trim();
  if (!raw) return [];
  const parts = /[|/\n]/.test(raw) ? raw.split(/[|/\n]+/) : raw.split(/\s+/);
  return parts.map((p) => p.trim()).filter(Boolean).map((label) => ({ label }));
}

/**
 * Start time of every segment within a card window: explicit starts are kept (clamped, monotonic),
 * missing ones are spread evenly between their known neighbours.
 */
export function resolveSegmentStarts(
  count: number,
  spanSec: number,
  explicit?: ReadonlyArray<number | null>,
): number[] {
  const n = Math.max(0, count);
  if (n === 0) return [];
  const known: Array<number | null> = Array.from({ length: n }, (_, i) => {
    const v = explicit?.[i];
    return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(spanSec, v)) : null;
  });
  if (known[0] === null) known[0] = 0;
  const out = new Array<number>(n).fill(0);
  let i = 0;
  while (i < n) {
    if (known[i] !== null) {
      out[i] = known[i]!;
      i++;
      continue;
    }
    const prevIdx = i - 1;
    let nextIdx = i;
    while (nextIdx < n && known[nextIdx] === null) nextIdx++;
    const a = out[prevIdx]!;
    const b = nextIdx < n ? known[nextIdx]! : spanSec;
    const steps = nextIdx - prevIdx;
    for (let k = i; k < nextIdx; k++) out[k] = a + ((b - a) * (k - prevIdx)) / steps;
    i = nextIdx;
  }
  for (let k = 1; k < n; k++) out[k] = Math.max(out[k]!, out[k - 1]!);
  return out;
}

/** Index of the active segment at `t` (seconds since card start). */
export function activeSegmentIndex(starts: readonly number[], t: number): number {
  let idx = 0;
  for (let i = 0; i < starts.length; i++) if (t + 1e-6 >= starts[i]!) idx = i;
  return idx;
}

interface Palette {
  bg: string | null;
  fg: string;
  hi: string;
  shadow: boolean;
}

export function kineticPalette(theme: ThemeTokens, accent: string, mode: KineticBackdrop, idx: number): Palette {
  const m = mode === "alternate" ? (idx % 2 === 0 ? "canvas" : "invert") : mode;
  switch (m) {
    case "canvas":
      return { bg: theme.canvas, fg: theme.text, hi: accent, shadow: false };
    case "accent":
      return { bg: accent, fg: theme.onAccent, hi: theme.onAccent, shadow: false };
    case "invert":
      return { bg: theme.text, fg: theme.canvas, hi: accent, shadow: false };
    default:
      return { bg: null, fg: theme.text, hi: accent, shadow: true };
  }
}

function heavyWeight(theme: ThemeTokens): number {
  return Math.max(800, theme.displayWeight);
}

function isLatin(text: string): boolean {
  return !CJK_RE.test(text);
}

function paintBackdrop(f: MotionFrame, pal: Palette): void {
  if (!pal.bg) return;
  f.ctx.fillStyle = pal.bg;
  f.ctx.fillRect(0, 0, f.width, f.height);
}

function setShadow(f: MotionFrame, on: boolean, strength = 1): void {
  const { ctx, s, theme } = f;
  if (!on) {
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    return;
  }
  ctx.shadowColor = theme.mode === "light" ? "rgba(255,255,255,0.75)" : `rgba(0,0,0,${(0.78 * strength).toFixed(3)})`;
  ctx.shadowBlur = 26 * s;
  ctx.shadowOffsetY = 4 * s;
}

function drawKicker(f: MotionFrame, text: string | undefined, cx: number, y: number, color: string, alpha: number): number {
  if (!text) return 0;
  const { ctx, s } = f;
  const px = (f.portrait ? 26 : 24) * s;
  ctx.save();
  ctx.globalAlpha *= clamp01(alpha);
  setFont(ctx, 700, px, f.theme.fontMono);
  setTracking(ctx, 4 * s);
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(text.toUpperCase(), cx, y, f.width * 0.86);
  setTracking(ctx, 0);
  ctx.restore();
  return px * 1.6;
}

function drawSubline(f: MotionFrame, text: string | undefined, cx: number, y: number, color: string, alpha: number): void {
  if (!text) return;
  const { ctx, s } = f;
  ctx.save();
  ctx.globalAlpha *= clamp01(alpha);
  setFont(ctx, 500, (f.portrait ? 34 : 32) * s, f.theme.fontSans);
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const lines = wrapText(ctx, text, f.width * 0.8, 2);
  lines.forEach((ln, i) => ctx.fillText(ln.text, cx, y + i * 44 * f.s, f.width * 0.86));
  ctx.restore();
}

function accentOf(f: MotionFrame, card: MotionCardItem): string {
  return card.accentColor || f.theme.accent;
}

function box(card: MotionCardItem, x: number, y: number, w: number, h: number, title?: string): EditorialBounds {
  return { id: card.id, template: card.template, title: title ?? card.title, anchor: card.anchor, x, y, width: w, height: h };
}

function realClock(active: KineticActive): { t: number; tempo: number; span: number } {
  const span = active.durationSec && active.durationSec > 0 ? active.durationSec : 6;
  const tempo = active.tempo && active.tempo > 0 ? active.tempo : 1;
  const t =
    typeof active.realElapsedSec === "number"
      ? active.realElapsedSec
      : typeof active.elapsedSec === "number"
        ? active.elapsedSec / tempo
        : clamp01(active.progress) * span;
  return { t, tempo, span };
}

/** Fit `lines` into a box: largest px such that the widest line fits `maxW` and the block fits `maxH`. */
function fitLines(f: MotionFrame, lines: string[], weight: number, startPx: number, maxW: number, maxH: number): number {
  const { ctx, s } = f;
  let px = startPx;
  const widest = lines.reduce((a, b) => (ctx.measureText(b).width > ctx.measureText(a).width ? b : a), lines[0] ?? "");
  px = fitFontPx(ctx, widest, weight, f.theme.fontDisplay, startPx, 28 * s, maxW);
  // Recheck every line with the chosen size (measure differs per line).
  setFont(ctx, weight, px, f.theme.fontDisplay);
  for (const ln of lines) {
    while (px > 28 * s && ctx.measureText(ln).width > maxW) {
      px *= 0.94;
      setFont(ctx, weight, px, f.theme.fontDisplay);
    }
  }
  const lineH = px * 1.04;
  if (lines.length * lineH > maxH) {
    px = Math.max(28 * s, maxH / (lines.length * 1.04));
    setFont(ctx, weight, px, f.theme.fontDisplay);
  }
  return px;
}

/* ================================================================================================
 * Dispatcher
 * ============================================================================================== */
export function renderKineticTypeCard(f: MotionFrame, active: KineticActive): EditorialBounds | null {
  const mode = kineticModeOf(active.card);
  const { ctx } = f;
  ctx.save();
  try {
    switch (mode) {
      case "stagger":
        return renderStagger(f, active);
      case "swap":
        return renderSwap(f, active);
      case "hero-number":
        return renderHeroNumber(f, active);
      case "mask":
        return renderMask(f, active);
      case "word-slam":
      default:
        return renderWordSlam(f, active);
    }
  } finally {
    ctx.restore();
  }
}

/* ------------------------------------------------------------------------------------------------
 * word-slam
 * ---------------------------------------------------------------------------------------------- */
function renderWordSlam(f: MotionFrame, active: KineticActive): EditorialBounds | null {
  const { ctx, width, height, s, theme, portrait } = f;
  const { card } = active;
  const segs = kineticSegments(card);
  if (segs.length === 0) return null;
  const { t, tempo, span } = realClock(active);
  const starts = resolveSegmentStarts(segs.length, span, active.itemStartsSec);
  const idx = activeSegmentIndex(starts, t);
  const seg = segs[idx]!;
  const local = Math.max(0, t - starts[idx]!) * tempo;
  const accent = accentOf(f, card);
  const pal = kineticPalette(theme, accent, card.backdrop ?? "none", idx);

  paintBackdrop(f, pal);

  const text = seg.label.trim() || (typeof seg.value === "number" ? String(seg.value) : "");
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const weight = heavyWeight(theme);
  const maxW = width * (portrait ? 0.88 : 0.84);
  const maxH = height * (portrait ? 0.42 : 0.6);
  setFont(ctx, weight, 100, theme.fontDisplay);
  const px = fitLines(f, lines, weight, portrait ? width * 0.3 : height * 0.36, maxW, maxH);
  const lineH = px * 1.04;
  const blockH = lines.length * lineH;
  const cx = width / 2;
  const cy = portrait ? height * 0.44 : height * 0.47;
  const top = cy - blockH / 2;

  // Slam: overshoot scale settles in ~0.16s; first frames flash in at full alpha.
  const e = easeOutExpo(local / 0.16);
  const scale = 1 + 0.18 * (1 - e);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.translate(-cx, -cy);
  setFont(ctx, weight, px, theme.fontDisplay);
  if (isLatin(text)) setTracking(ctx, -0.02 * px);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = seg.highlight ? pal.hi : pal.fg;
  setShadow(f, pal.shadow);
  lines.forEach((ln, i) => ctx.fillText(ln, cx, top + lineH * (i + 0.5), maxW));
  setTracking(ctx, 0);
  setShadow(f, false);
  if (seg.highlight && pal.bg && pal.hi === pal.fg) {
    // accent backdrop: highlight with a bar instead of a colour change
    const w = Math.min(maxW, ctx.measureText(lines[lines.length - 1]!).width) * easeOutCubic(local / 0.22);
    ctx.fillRect(cx - w / 2, top + blockH + 8 * s, w, 10 * s);
  }
  ctx.restore();

  drawKicker(f, card.kicker, cx, top - 18 * s, pal.hi === pal.fg ? pal.fg : accentOf(f, card), 1);
  const sub = seg.detail ?? (segs.length === 1 ? card.subtitle : undefined);
  drawSubline(f, sub, cx, top + blockH + 30 * s, withAlpha(pal.fg, 0.82), easeOutCubic(local / 0.2));

  const widest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 0);
  return box(card, cx - widest / 2, top, widest, blockH, text);
}

/* ------------------------------------------------------------------------------------------------
 * stagger
 * ---------------------------------------------------------------------------------------------- */
const GLYPH_RE = new RegExp(`[\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F]|[^\\s\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F]+\\s*|\\s+`, "g");

export function splitGlyphTokens(text: string): Array<{ text: string; start: number }> {
  const out: Array<{ text: string; start: number }> = [];
  GLYPH_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = GLYPH_RE.exec(text))) out.push({ text: m[0], start: m.index });
  return out;
}

function highlightRanges(title: string, items: readonly MotionCardItemSpec[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const it of items) {
    const needle = it.label.trim();
    if (!needle) continue;
    const at = title.indexOf(needle);
    if (at >= 0) ranges.push([at, at + needle.length]);
  }
  return ranges;
}

function renderStagger(f: MotionFrame, active: KineticActive): EditorialBounds | null {
  const { ctx, width, height, s, theme, portrait } = f;
  const { card } = active;
  const title = card.title.trim();
  if (!title) return null;
  const { t, tempo } = realClock(active);
  const el = t * tempo;
  const accent = accentOf(f, card);
  const pal = kineticPalette(theme, accent, card.backdrop ?? "none", 0);
  paintBackdrop(f, pal);

  const weight = heavyWeight(theme);
  const maxW = width * (portrait ? 0.86 : 0.8);
  let px = (portrait ? 108 : 120) * s;
  setFont(ctx, weight, px, theme.fontDisplay);
  let lines = wrapText(ctx, title, maxW, 3);
  // Explicit "\n" breaks are the author's intent: shrink (down to a readable size) before re-wrapping inside them.
  const paragraphs = title.split("\n").length;
  while (
    px > 40 * s &&
    (lines.length > 3 ||
      lines.some((l) => l.width > maxW) ||
      lines.length * px * 1.12 > height * 0.6 ||
      (paragraphs > 1 && lines.length > paragraphs && px > 64 * s))
  ) {
    px *= 0.92;
    setFont(ctx, weight, px, theme.fontDisplay);
    lines = wrapText(ctx, title, maxW, 3);
  }
  const lineH = px * 1.12;
  const blockH = lines.length * lineH;
  const cx = width / 2;
  const top = (portrait ? height * 0.44 : height * 0.46) - blockH / 2;
  const ranges = highlightRanges(title, card.items);
  const latin = isLatin(title);
  const stagger = latin ? 0.075 : 0.05;

  let k = 0;
  let widest = 0;
  for (let li = 0; li < lines.length; li++) {
    const ln = lines[li]!;
    widest = Math.max(widest, ln.width);
    const x0 = cx - ln.width / 2;
    const baseY = top + li * lineH;
    const tokens = splitGlyphTokens(ln.text);
    for (const tok of tokens) {
      if (!tok.text.trim()) {
        continue;
      }
      const prefixW = ctx.measureText(ln.text.slice(0, tok.start)).width;
      const p = clamp01((el - k * stagger) / 0.34);
      k++;
      if (p <= 0) continue;
      const e = easeOutExpo(p);
      const abs = ln.start + tok.start;
      const hi = ranges.some(([a, b]) => abs >= a && abs < b);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x0 - 20 * s, baseY - 10 * s, ln.width + 40 * s, lineH + 20 * s);
      ctx.clip();
      ctx.globalAlpha *= clamp01(p * 2.2);
      ctx.fillStyle = hi ? pal.hi : pal.fg;
      setShadow(f, pal.shadow, 0.9);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(tok.text, x0 + prefixW, baseY + (1 - e) * lineH * 0.7);
      ctx.restore();
    }
  }

  drawKicker(f, card.kicker, cx, top - 20 * s, pal.hi, clamp01(el / 0.2));
  const subT = clamp01((el - k * stagger - 0.05) / 0.3);
  drawSubline(f, card.subtitle ?? card.body, cx, top + blockH + 24 * s, withAlpha(pal.fg, 0.8), easeOutCubic(subT));
  return box(card, cx - widest / 2, top, widest, blockH);
}

/* ------------------------------------------------------------------------------------------------
 * swap
 * ---------------------------------------------------------------------------------------------- */
function renderSwap(f: MotionFrame, active: KineticActive): EditorialBounds | null {
  const { ctx, width, height, s, theme, portrait } = f;
  const { card } = active;
  const words = kineticSegments({ items: card.items, title: "" });
  if (words.length === 0) return null;
  const prefix = card.title.trim();
  const { t, tempo, span } = realClock(active);
  const starts = resolveSegmentStarts(words.length, span, active.itemStartsSec);
  const idx = activeSegmentIndex(starts, t);
  const accent = accentOf(f, card);
  const pal = kineticPalette(theme, accent, card.backdrop ?? "none", 0);
  paintBackdrop(f, pal);

  const weight = heavyWeight(theme);
  const maxW = width * (portrait ? 0.88 : 0.84);
  let px = (portrait ? 110 : 128) * s;
  setFont(ctx, weight, px, theme.fontDisplay);
  const gap = () => px * 0.28;
  const widestWord = () => words.reduce((m, w) => Math.max(m, ctx.measureText(w.label).width), 0);
  const prefixW = () => (prefix ? ctx.measureText(prefix).width : 0);
  let stacked = portrait || !prefix;
  const fits = () =>
    stacked ? Math.max(prefixW(), widestWord()) <= maxW : prefixW() + gap() + widestWord() <= maxW;
  if (!stacked && !fits()) stacked = true;
  while (px > 36 * s && !fits()) {
    px *= 0.93;
    setFont(ctx, weight, px, theme.fontDisplay);
  }
  const lineH = px * 1.14;
  const cx = width / 2;
  const cy = portrait ? height * 0.44 : height * 0.47;
  const slotW = widestWord();
  let slotX: number;
  let slotY: number;
  let textAlign: CanvasTextAlign;
  if (stacked) {
    const blockH = (prefix ? 2 : 1) * lineH;
    const top = cy - blockH / 2;
    if (prefix) {
      ctx.fillStyle = pal.fg;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      setShadow(f, pal.shadow);
      ctx.fillText(prefix, cx, top, maxW);
      setShadow(f, false);
    }
    slotX = cx;
    slotY = top + (prefix ? lineH : 0);
    textAlign = "center";
  } else {
    const total = prefixW() + gap() + slotW;
    const x0 = cx - total / 2;
    const top = cy - lineH / 2;
    ctx.fillStyle = pal.fg;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    setShadow(f, pal.shadow);
    ctx.fillText(prefix, x0, top);
    setShadow(f, false);
    slotX = x0 + prefixW() + gap();
    slotY = top;
    textAlign = "left";
  }

  const d = 0.24;
  const sinceSwap = (t - starts[idx]!) * tempo;
  const e = idx === 0 ? easeOutExpo(sinceSwap / d) : easeInOutCubic(sinceSwap / d);
  const clipX = textAlign === "center" ? slotX - Math.max(slotW, maxW) / 2 : slotX - 10 * s;
  const clipW = textAlign === "center" ? Math.max(slotW, maxW) : slotW + 40 * s;
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipX, slotY - 6 * s, clipW, lineH + 12 * s);
  ctx.clip();
  ctx.textAlign = textAlign;
  ctx.textBaseline = "top";
  setShadow(f, pal.shadow);
  if (idx > 0 && e < 1) {
    const prev = words[idx - 1]!;
    ctx.globalAlpha = (1 - e) * (ctx.globalAlpha || 1);
    ctx.fillStyle = prev.highlight === false ? pal.fg : pal.hi;
    ctx.fillText(prev.label, slotX, slotY - e * lineH);
    ctx.globalAlpha = 1;
  }
  const cur = words[idx]!;
  ctx.fillStyle = cur.highlight === false ? pal.fg : pal.hi;
  ctx.fillText(cur.label, slotX, slotY + (1 - e) * lineH);
  ctx.restore();

  // Accent underline tracks the current word width.
  const curW = ctx.measureText(cur.label).width;
  const prevW = idx > 0 ? ctx.measureText(words[idx - 1]!.label).width : 0;
  const barW = idx > 0 ? prevW + (curW - prevW) * e : curW * e;
  const barX = textAlign === "center" ? slotX - barW / 2 : slotX;
  ctx.fillStyle = pal.hi;
  ctx.fillRect(barX, slotY + lineH * 0.98, barW, Math.max(4, 8 * s));

  drawKicker(f, card.kicker, cx, (stacked ? slotY - (prefix ? lineH : 0) : slotY) - 16 * s, pal.hi, 1);
  drawSubline(f, cur.detail ?? card.subtitle, cx, slotY + lineH + 36 * s, withAlpha(pal.fg, 0.8), 1);
  return box(card, cx - maxW / 2, slotY - (stacked && prefix ? lineH : 0), maxW, lineH * (stacked && prefix ? 2 : 1), `${prefix}${cur.label}`);
}

/* ------------------------------------------------------------------------------------------------
 * hero-number
 * ---------------------------------------------------------------------------------------------- */
export function parseHeroValue(seg: MotionCardItemSpec | undefined, fallbackTitle: string): { value: number; prefix: string; suffix: string } | null {
  if (seg && typeof seg.value === "number" && Number.isFinite(seg.value)) return { value: seg.value, prefix: "", suffix: "" };
  const src = (seg?.label ?? fallbackTitle).trim();
  const m = src.match(/^(.*?)(-?\d[\d,]*(?:\.\d+)?)(.*)$/);
  if (!m) return null;
  const value = Number(m[2]!.replace(/,/g, ""));
  if (!Number.isFinite(value)) return null;
  return { value, prefix: m[1]!, suffix: m[3]! };
}

function renderHeroNumber(f: MotionFrame, active: KineticActive): EditorialBounds | null {
  const { ctx, width, height, s, theme, portrait } = f;
  const { card } = active;
  const segs = card.items.length > 0 ? card.items : [{ label: card.title }];
  const { t, tempo, span } = realClock(active);
  const starts = resolveSegmentStarts(segs.length, span, active.itemStartsSec);
  const idx = activeSegmentIndex(starts, t);
  const seg = segs[idx]!;
  const parsed = parseHeroValue(seg, card.title);
  const accent = accentOf(f, card);
  const pal = kineticPalette(theme, accent, card.backdrop ?? "none", idx);
  paintBackdrop(f, pal);
  const cx = width / 2;
  const cy = portrait ? height * 0.42 : height * 0.45;
  const local = Math.max(0, t - starts[idx]!) * tempo;

  let numText = seg.label;
  if (parsed) {
    const prevParsed = idx > 0 ? parseHeroValue(segs[idx - 1], card.title) : null;
    const from = prevParsed ? prevParsed.value : 0;
    const k = easeOutExpo(local / 0.9);
    const decimals = seg.decimals ?? card.decimals ?? countDecimals(parsed.value);
    numText = `${parsed.prefix}${formatNumber(from + (parsed.value - from) * k, decimals)}${parsed.suffix}`;
  }
  const unit = seg.unit ?? card.unit ?? "";
  const weight = heavyWeight(theme);
  const maxW = width * (portrait ? 0.86 : 0.78);
  // Fit with the final value so the size does not breathe while counting.
  const finalDec = seg.decimals ?? card.decimals ?? (parsed ? countDecimals(parsed.value) : 0);
  const finalText = parsed ? `${parsed.prefix}${formatNumber(parsed.value, finalDec)}${parsed.suffix}` : numText;
  setFont(ctx, weight, 100, theme.fontDisplay);
  const unitRatio = 0.38;
  let px = portrait ? width * 0.36 : height * 0.42;
  const measure = () => {
    setFont(ctx, weight, px, theme.fontDisplay);
    const nw = ctx.measureText(finalText).width;
    setFont(ctx, weight, px * unitRatio, theme.fontDisplay);
    const uw = unit ? ctx.measureText(unit).width + px * 0.06 : 0;
    return nw + uw;
  };
  while (px > 40 * s && measure() > maxW) px *= 0.94;
  setFont(ctx, weight, px, theme.fontDisplay);
  const numW = ctx.measureText(finalText).width;
  setFont(ctx, weight, px * unitRatio, theme.fontDisplay);
  const unitW = unit ? ctx.measureText(unit).width + px * 0.06 : 0;
  const totalW = numW + unitW;
  const x0 = cx - totalW / 2;
  const pop = 1 + 0.08 * (1 - easeOutBack(local / 0.3));

  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(pop, pop);
  ctx.translate(-cx, -cy);
  setShadow(f, pal.shadow);
  setFont(ctx, weight, px, theme.fontDisplay);
  if (isLatin(numText)) setTracking(ctx, -0.03 * px);
  ctx.fillStyle = pal.fg;
  ctx.textAlign = "right";
  ctx.textBaseline = "alphabetic";
  const baseline = cy + px * 0.36;
  ctx.fillText(numText, x0 + numW, baseline);
  setTracking(ctx, 0);
  if (unit) {
    setFont(ctx, weight, px * unitRatio, theme.fontDisplay);
    ctx.textAlign = "left";
    ctx.fillStyle = pal.hi === pal.fg ? pal.fg : pal.hi;
    ctx.fillText(unit, x0 + numW + px * 0.06, baseline);
  }
  setShadow(f, false);
  ctx.restore();

  const top = baseline - px * 0.78;
  drawKicker(f, card.kicker, cx, top - 10 * s, pal.hi, 1);
  const caption = parsed && seg.value !== undefined ? seg.label : seg.detail ?? card.subtitle;
  drawSubline(f, caption, cx, baseline + 28 * s, withAlpha(pal.fg, 0.82), easeOutCubic((local - 0.1) / 0.3));
  return box(card, x0, top, totalW, px, `${numText}${unit}`);
}

/* ------------------------------------------------------------------------------------------------
 * mask (knock-out type + zoom-through reveal)
 * ---------------------------------------------------------------------------------------------- */
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;
let maskScratch: AnyCanvas | null = null;

function getMaskScratch(w: number, h: number): AnyCanvas | null {
  if (maskScratch && maskScratch.width === w && maskScratch.height === h) return maskScratch;
  if (typeof OffscreenCanvas !== "undefined") maskScratch = new OffscreenCanvas(w, h);
  else if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    maskScratch = c;
  } else return null;
  return maskScratch;
}

/** Mask zoom factor & backdrop alpha at a moment (pure, unit-tested). */
export function maskRevealState(realT: number, spanSec: number, tempo: number): { scale: number; bgAlpha: number } {
  const enter = easeOutExpo((realT * tempo) / 0.38);
  const exitDur = Math.min(0.6, spanSec * 0.35) / Math.max(0.25, tempo);
  const q = clamp01((realT - (spanSec - exitDur)) / Math.max(0.0001, exitDur));
  const drift = 1 + 0.05 * clamp01(realT / Math.max(0.0001, spanSec));
  const zoom = q > 0 ? 1 + 34 * q ** 3 : 1;
  return { scale: (1.22 - 0.22 * enter) * drift * zoom, bgAlpha: 1 - easeInOutCubic(q) };
}

function renderMask(f: MotionFrame, active: KineticActive): EditorialBounds | null {
  const { ctx, width, height, s, theme, portrait } = f;
  const { card } = active;
  const text = card.title.trim() || kineticSegments(card)[0]?.label || "";
  if (!text) return null;
  const { t, tempo, span } = realClock(active);
  const accent = accentOf(f, card);
  const mode = card.backdrop && card.backdrop !== "none" && card.backdrop !== "alternate" ? card.backdrop : "canvas";
  const pal = kineticPalette(theme, accent, mode, 0);
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const weight = Math.max(900, theme.displayWeight);
  setFont(ctx, weight, 100, theme.fontDisplay);
  const px = fitLines(f, lines, weight, portrait ? width * 0.34 : height * 0.5, width * 0.92, height * 0.78);
  const lineH = px * 1.0;
  const blockH = lines.length * lineH;
  const cx = width / 2;
  const cy = height * 0.5;
  const top = cy - blockH / 2;
  const st = maskRevealState(t, span, tempo);

  const scratch = getMaskScratch(width, height);
  const sctx = scratch ? (scratch.getContext("2d") as CanvasRenderingContext2D | null) : null;
  if (!sctx) {
    // Headless fallback: plain giant type.
    setFont(ctx, weight, px, theme.fontDisplay);
    ctx.fillStyle = pal.fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    lines.forEach((ln, i) => ctx.fillText(ln, cx, top + lineH * (i + 0.5), width * 0.92));
    return box(card, cx - width * 0.46, top, width * 0.92, blockH);
  }
  sctx.save();
  sctx.setTransform(1, 0, 0, 1, 0, 0);
  sctx.globalCompositeOperation = "source-over";
  sctx.globalAlpha = 1;
  sctx.clearRect(0, 0, width, height);
  sctx.fillStyle = pal.bg ?? theme.canvas;
  sctx.fillRect(0, 0, width, height);
  sctx.translate(cx, cy);
  sctx.scale(st.scale, st.scale);
  sctx.translate(-cx, -cy);
  // setFont applies the theme font scale, matching the measurement above.
  setFont(sctx, weight, px, theme.fontDisplay);
  sctx.textAlign = "center";
  sctx.textBaseline = "middle";
  // Accent outline first, then knock the glyphs out: only the outer half of the stroke survives,
  // so overlapping font contours (e.g. the crossbar of "A") never leave lines inside the letters.
  sctx.strokeStyle = withAlpha(accent, 0.9);
  sctx.lineWidth = (2 * Math.max(1.5, 3 * s)) / st.scale;
  sctx.lineJoin = "round";
  lines.forEach((ln, i) => sctx.strokeText(ln, cx, top + lineH * (i + 0.5)));
  sctx.globalCompositeOperation = "destination-out";
  sctx.fillStyle = "#000";
  lines.forEach((ln, i) => sctx.fillText(ln, cx, top + lineH * (i + 0.5)));
  sctx.restore();

  ctx.save();
  ctx.globalAlpha *= st.bgAlpha;
  ctx.drawImage(scratch as CanvasImageSource, 0, 0, width, height);
  ctx.restore();

  if (st.bgAlpha > 0.5) {
    drawKicker(f, card.kicker, cx, top - 16 * s, pal.hi === pal.fg ? pal.fg : accent, st.bgAlpha);
    drawSubline(f, card.subtitle, cx, top + blockH + 20 * s, withAlpha(pal.fg, 0.85), st.bgAlpha * easeOutCubic((t * tempo - 0.2) / 0.3));
  }
  return box(card, cx - (width * 0.92) / 2, top, width * 0.92, blockH);
}
