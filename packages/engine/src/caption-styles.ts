import type { CaptionCue, CaptionStyle, ThemeTokens } from "@mappie/schema";

/**
 * Pie AICut · Caption styles for fast-cut / short-video edits.
 *
 *  - `karaoke`   full line, accent colour sweeps word by word in sync with speech
 *  - `word-pop`  only the current 1–3 word chunk, big, each word popping in when spoken
 *
 * Uses cue `words` (word-level timestamps from ASR) when present; otherwise estimates word timing
 * proportionally to glyph count so the styles still work on TTS / hand-written captions.
 */

export interface CaptionWordSpan {
  /** Text slice of `cue.text` covered by this word (may include trailing whitespace). */
  text: string;
  /** Character range inside `cue.text`. */
  from: number;
  to: number;
  /** Voice-relative seconds. */
  start: number;
  end: number;
}

const CJK = "\\u2E80-\\u9FFF\\uF900-\\uFAFF\\uFF00-\\uFFEF\\u3000-\\u303F";
const TOKEN_RE = new RegExp(`[${CJK}][，。、；：！？”’）》]*|[^\\s${CJK}]+\\s*|\\s+`, "g");
const PUNCT_TAIL = /[，。、；：！？,.;:!?…]+$/;

function compactLen(t: string): number {
  return t.replace(/\s+/g, "").length;
}

/** Map a cue onto timed word spans covering `cue.text`. */
export function buildCaptionWordTimeline(cue: CaptionCue): CaptionWordSpan[] {
  const text = cue.text;
  if (!text) return [];
  const words = (cue.words ?? []).filter((w) => compactLen(w.text) > 0);
  const out: CaptionWordSpan[] = [];
  if (words.length > 0) {
    // Walk cue.text consuming each word's non-space glyph count.
    let pos = 0;
    for (let i = 0; i < words.length; i++) {
      const w = words[i]!;
      while (pos < text.length && /\s/.test(text[pos]!)) pos++;
      const startPos = pos;
      let need = compactLen(w.text);
      while (pos < text.length && need > 0) {
        if (!/\s/.test(text[pos]!)) need--;
        pos++;
      }
      // Absorb trailing punctuation, then whitespace, so the next word starts cleanly.
      while (pos < text.length && /[，。、；：！？,.;:!?…”’）》]/.test(text[pos]!)) pos++;
      while (pos < text.length && /\s/.test(text[pos]!)) pos++;
      if (i === words.length - 1) pos = text.length;
      out.push({ text: text.slice(startPos, pos), from: startPos, to: pos, start: w.start, end: Math.max(w.start, w.end) });
    }
    return out.filter((s) => s.to > s.from);
  }
  // Estimate: tokens weighted by glyph count across [cue.start, cue.end].
  const tokens: Array<{ text: string; from: number }> = [];
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(text))) {
    if (!m[0].trim()) {
      if (tokens.length > 0) tokens[tokens.length - 1]!.text += m[0];
      continue;
    }
    tokens.push({ text: m[0], from: m.index });
  }
  const weights = tokens.map((t) => Math.max(1, compactLen(t.text.replace(PUNCT_TAIL, ""))));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const dur = Math.max(0.05, cue.end - cue.start);
  let acc = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const s0 = cue.start + (acc / total) * dur;
    acc += weights[i]!;
    const s1 = cue.start + (acc / total) * dur;
    out.push({ text: t.text, from: t.from, to: t.from + t.text.length, start: s0, end: s1 });
  }
  return out;
}

/** Group word spans into short display chunks for `word-pop` (≤3 words, ≤6 CJK / 16 Latin glyphs). */
export function chunkCaptionWords(spans: readonly CaptionWordSpan[]): CaptionWordSpan[][] {
  const chunks: CaptionWordSpan[][] = [];
  let cur: CaptionWordSpan[] = [];
  let glyphs = 0;
  const isCjk = (t: string) => new RegExp(`[${CJK}]`).test(t);
  for (const sp of spans) {
    const len = compactLen(sp.text);
    const limit = isCjk(sp.text) ? 6 : 16;
    if (cur.length > 0 && (cur.length >= 3 || glyphs + len > limit)) {
      chunks.push(cur);
      cur = [];
      glyphs = 0;
    }
    cur.push(sp);
    glyphs += len;
    if (PUNCT_TAIL.test(sp.text.trim())) {
      chunks.push(cur);
      cur = [];
      glyphs = 0;
    }
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

export interface CaptionDrawResult {
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

function strokeFill(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  stroke: string,
  fill: string,
  lw: number,
  scale: number,
): void {
  ctx.lineJoin = "round";
  ctx.lineWidth = lw;
  ctx.strokeStyle = stroke;
  ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
  ctx.shadowBlur = 10 * scale;
  ctx.shadowOffsetY = 3 * scale;
  ctx.strokeText(text, x, y);
  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/** Karaoke: full line, accent sweep clipped to the spoken portion (smooth within the current word). */
export function drawKaraokeCaption(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cue: CaptionCue,
  voiceRelSec: number,
  theme: ThemeTokens,
  fallbackFont: string,
): CaptionDrawResult {
  const scale = Math.max(width, height * 0.85) / 1920;
  const portrait = height > width;
  const capScale = Math.max(0.7, Math.min(1.6, theme.captionScale ?? 1));
  let px = Math.round((portrait ? 40 : 50) * scale * capScale);
  const family = theme.fontSans ?? fallbackFont;
  ctx.font = `800 ${px}px ${family}`;
  const maxW = width * 0.9;
  while (px > 14 && ctx.measureText(cue.text).width > maxW) {
    px = Math.round(px * 0.93);
    ctx.font = `800 ${px}px ${family}`;
  }
  const textW = ctx.measureText(cue.text).width;
  const x0 = width / 2 - textW / 2;
  const y = height - Math.round(portrait ? height * 0.19 : 50 * scale);
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  const lw = 8.5 * scale * capScale;
  strokeFill(ctx, cue.text, x0, y, theme.captionStroke, theme.captionFill, lw, scale);

  const spans = buildCaptionWordTimeline(cue);
  let sweepX = x0;
  for (const sp of spans) {
    if (voiceRelSec < sp.start) break;
    const k = Math.max(0, Math.min(1, (voiceRelSec - sp.start) / Math.max(0.04, Math.min(sp.end - sp.start, 0.35))));
    const a = ctx.measureText(cue.text.slice(0, sp.from)).width;
    const b = ctx.measureText(cue.text.slice(0, sp.to)).width;
    sweepX = x0 + a + (b - a) * k;
  }
  if (sweepX > x0 + 0.5) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 - lw, y - px * 1.4, sweepX - x0 + lw, px * 1.8);
    ctx.clip();
    ctx.fillStyle = theme.accent;
    ctx.fillText(cue.text, x0, y);
    ctx.restore();
  }
  const h = px * 1.25;
  return { x: x0, y: y - h, width: textW, height: h, label: cue.text };
}

/** Word-pop: current chunk only, large, active word in accent with a pop on its onset. */
export function drawWordPopCaption(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cue: CaptionCue,
  voiceRelSec: number,
  theme: ThemeTokens,
  fallbackFont: string,
): CaptionDrawResult | null {
  const spans = buildCaptionWordTimeline(cue);
  if (spans.length === 0) return null;
  const chunks = chunkCaptionWords(spans);
  let chunk = chunks[0]!;
  for (const c of chunks) if (voiceRelSec + 1e-6 >= c[0]!.start) chunk = c;
  const scale = Math.max(width, height * 0.85) / 1920;
  const portrait = height > width;
  const capScale = Math.max(0.7, Math.min(1.6, theme.captionScale ?? 1));
  const family = theme.fontDisplay ?? fallbackFont;
  let px = Math.round((portrait ? 64 : 72) * scale * capScale);
  const display = chunk.map((sp, i) => (i === chunk.length - 1 ? sp.text.trimEnd().replace(PUNCT_TAIL, "") : sp.text));
  const full = display.join("");
  ctx.font = `900 ${px}px ${family}`;
  const maxW = width * 0.88;
  while (px > 18 && ctx.measureText(full).width > maxW) {
    px = Math.round(px * 0.93);
    ctx.font = `900 ${px}px ${family}`;
  }
  const totalW = ctx.measureText(full).width;
  const x0 = width / 2 - totalW / 2;
  const y = height - Math.round(portrait ? height * 0.22 : 70 * scale);
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  const lw = 10 * scale * capScale;
  let x = x0;
  for (let i = 0; i < chunk.length; i++) {
    const sp = chunk[i]!;
    const txt = display[i]!;
    const w = ctx.measureText(txt).width;
    if (voiceRelSec + 1e-6 >= sp.start) {
      const local = voiceRelSec - sp.start;
      const isActive = i === chunk.length - 1 || voiceRelSec < chunk[i + 1]!.start;
      const pop = 1 + 0.22 * Math.max(0, 1 - local / 0.12) ** 2;
      ctx.save();
      const cx = x + w / 2;
      ctx.translate(cx, y - px * 0.45);
      ctx.scale(pop, pop);
      ctx.translate(-cx, -(y - px * 0.45));
      strokeFill(ctx, txt, x, y, theme.captionStroke, isActive ? theme.accent : theme.captionFill, lw, scale);
      ctx.restore();
    }
    x += w;
  }
  const h = px * 1.3;
  return { x: x0, y: y - h, width: totalW, height: h, label: full };
}

export function resolveCaptionStyle(sceneStyle: CaptionStyle | undefined, projectStyle: CaptionStyle | undefined): CaptionStyle {
  return sceneStyle ?? projectStyle ?? "documentary";
}
