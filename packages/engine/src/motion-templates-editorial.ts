import type { MotionCardItem, MotionCardItemSpec } from "@mappie/schema";
import { drawVectorIcon } from "./icon-renderer.js";
import {
  cardTextIsCjk,
  clamp01,
  countDecimals,
  detectSentiment,
  drawCardSurface,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  fitFontPx,
  formatNumber,
  motionClock,
  niceTicks,
  resolveCardBox,
  roundedRect,
  safePads,
  scaledWidthCap,
  setFont,
  setTracking,
  traceMonotonePath,
  withAlpha,
  wrapText,
  type ActiveMotionClock,
  type MotionFrame,
  type WrappedLine,
} from "./motion-kit.js";

/**
 * Pie AICut official "Editorial Pack" — wave 1 motion components.
 *
 * Design principles:
 *  - Every color / font / radius comes from ThemeTokens, so each component works in all themes.
 *  - Entry choreography is time-based (seconds) and staggered; exits are handled by the engine fade.
 *  - Each component has a dedicated portrait (9:16) layout instead of shrinking the landscape one.
 *  - Text is always wrapped/fitted, never clipped mid-glyph.
 */

export interface EditorialActive extends ActiveMotionClock {
  card: MotionCardItem;
  opacity: number;
}

export interface EditorialBounds {
  id: string;
  template: string;
  title: string;
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function renderEditorialCard(f: MotionFrame, active: EditorialActive): EditorialBounds | null {
  switch (active.card.template) {
    case "chapter-card":
      return renderChapterCard(f, active);
    case "lower-third":
      return renderLowerThird(f, active);
    case "quote-highlight":
      return renderQuoteHighlight(f, active);
    case "kpi-counter":
      return renderKpiCounter(f, active);
    case "compare-split":
      return renderCompareSplit(f, active);
    case "timeline-axis":
      return renderTimelineAxis(f, active);
    case "line-chart":
      return renderLineChart(f, active);
    default:
      return null;
  }
}

function box(card: MotionCardItem, x: number, y: number, w: number, h: number): EditorialBounds {
  return { id: card.id, template: card.template, title: card.title, anchor: card.anchor, x, y, width: w, height: h };
}

function accentOf(f: MotionFrame, card: MotionCardItem): string {
  return card.accentColor || f.theme.accent;
}

function drawFootnote(f: MotionFrame, text: string | undefined, x: number, y: number, maxW: number): void {
  if (!text) return;
  const { ctx, theme, s } = f;
  setFont(ctx, 500, 15 * s, theme.fontSans);
  ctx.fillStyle = theme.textFaint;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, y, maxW);
}

/* ------------------------------------------------------------------------------------------------
 * chapter-card — full-frame chapter slate (center) or compact chapter stamp (other anchors)
 * ---------------------------------------------------------------------------------------------- */
function renderChapterCard(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);

  if (card.anchor !== "center") {
    // Compact chapter stamp: kicker + title on a slim card with an accent spine.
    const titlePx = 30 * s;
    setFont(ctx, theme.displayWeight, titlePx, theme.fontDisplay);
    const titleW = ctx.measureText(card.title).width;
    setFont(ctx, 600, 15 * s, theme.fontMono);
    const kickW = card.kicker ? ctx.measureText(card.kicker).width + 30 * s : 0;
    const w = Math.min(scaledWidthCap(f, 0.6), Math.max(titleW, kickW) + 64 * s);
    const h = (card.kicker ? 96 : 72) * s;
    const [x, y0] = resolveCardBox(f, card.anchor, w, h);
    const e = easeOutCubic(clock.at(0, 0.55));
    const y = y0 + (1 - e) * 14 * s;
    drawCardSurface(f, x, y, w, h);
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, 5 * s, h * e);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    let ty = y + 20 * s;
    if (card.kicker) {
      setFont(ctx, 600, 15 * s, theme.fontMono);
      setTracking(ctx, 3 * s);
      ctx.fillStyle = accent;
      ctx.fillText(card.kicker.toUpperCase(), x + 26 * s, ty);
      setTracking(ctx, 0);
      ty += 28 * s;
    }
    setFont(ctx, theme.displayWeight, titlePx, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.fillText(card.title, x + 26 * s, ty, w - 44 * s);
    return box(card, x, y, w, h);
  }

  // Full-frame slate (defaults to 0.96 when backdropDim is omitted/0; explicit backdropDim > 0 or params.backdropOpacity controls opacity)
  const explicitOpacity =
    typeof card.params?.backdropOpacity === "number" && Number.isFinite(card.params.backdropOpacity)
      ? Math.max(0, Math.min(1, card.params.backdropOpacity))
      : undefined;
  const slateAlpha =
    explicitOpacity !== undefined
      ? explicitOpacity
      : card.backdropDim > 0
        ? card.backdropDim
        : 0.96;

  if (slateAlpha > 0.005) {
    const slateIn = easeOutCubic(clock.at(0, 0.45));
    ctx.save();
    ctx.globalAlpha *= slateIn;
    ctx.fillStyle = withAlpha(theme.canvas, slateAlpha);
    ctx.fillRect(0, 0, width, height);
    if (theme.canvasGlow) {
      const glowAlpha = 0.14 * Math.min(1, slateAlpha / 0.96);
      const g = ctx.createRadialGradient(width * 0.8, height * 0.45, 0, width * 0.8, height * 0.45, Math.max(width, height) * 0.6);
      g.addColorStop(0, `rgba(${theme.canvasGlow}, ${glowAlpha.toFixed(4)})`);
      g.addColorStop(1, `rgba(${theme.canvasGlow}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
    }
    ctx.restore();
  }

  const x0 = portrait ? width * 0.09 : width * 0.12;
  const maxW = width - x0 * 2;
  const yc = portrait ? height * 0.44 : height * 0.5;

  // Oversized ghost numeral (parallax drift)
  const digits = card.kicker?.match(/\d+/)?.[0];
  if (digits) {
    const drift = (1 - easeOutCubic(clock.at(0, 1.8))) * 60 * s;
    setFont(ctx, theme.displayWeight, (portrait ? 520 : 600) * s, theme.fontDisplay);
    ctx.fillStyle = withAlpha(theme.text, theme.mode === "light" ? 0.06 : 0.05);
    ctx.textAlign = portrait ? "center" : "right";
    ctx.textBaseline = "middle";
    ctx.fillText(digits.padStart(2, "0"), portrait ? width * 0.5 + drift : width * 0.94 + drift, portrait ? height * 0.24 : yc);
  }

  ctx.save();
  if (slateAlpha < 0.6) {
    ctx.shadowColor = theme.mode === "light" ? "rgba(255, 255, 255, 0.72)" : "rgba(0, 0, 0, 0.78)";
    ctx.shadowBlur = 18 * s;
    ctx.shadowOffsetY = 3 * s;
  }
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  // Kicker
  let y = Math.max(safePads(f).padTop, yc - 110 * s);
  if (card.kicker) {
    const kA = easeOutCubic(clock.at(0.12, 0.5));
    ctx.save();
    ctx.globalAlpha *= kA;
    setFont(ctx, 600, 24 * s, theme.fontMono);
    setTracking(ctx, 6 * s);
    ctx.fillStyle = accent;
    ctx.fillText(card.kicker.toUpperCase(), x0 + (1 - kA) * -12 * s, y);
    setTracking(ctx, 0);
    ctx.restore();
  }
  // Rule
  y += 44 * s;
  ctx.fillStyle = accent;
  ctx.fillRect(x0, y, 140 * s * easeInOutCubic(clock.at(0.2, 0.7)), 4 * s);
  y += 34 * s;

  // Title: masked line-by-line rise
  const titlePx = portrait ? 84 * s : 92 * s;
  setFont(ctx, theme.displayWeight, titlePx, theme.fontDisplay);
  const lines = wrapText(ctx, card.title, maxW, 3);
  const lineH = titlePx * 1.18 * Math.max(1, f.fontScale);
  lines.forEach((ln, i) => {
    const e = easeOutCubic(clock.at(0.28 + i * 0.1, 0.75));
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0 - 4 * s, y + i * lineH - 6 * s, maxW + 8 * s, lineH + 12 * s);
    ctx.clip();
    ctx.fillStyle = theme.text;
    ctx.fillText(ln.text, x0, y + i * lineH + (1 - e) * lineH);
    ctx.restore();
  });
  y += lines.length * lineH + 26 * s;

  // Subtitle
  if (card.subtitle) {
    const sA = easeOutCubic(clock.at(0.7, 0.6));
    ctx.save();
    ctx.globalAlpha *= sA;
    setFont(ctx, 500, 30 * s, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    wrapText(ctx, card.subtitle, Math.min(maxW, 1100 * s), 3).forEach((ln, i) => {
      ctx.fillText(ln.text, x0, y + i * 30 * s * 1.5 * Math.max(1, f.fontScale) + (1 - sA) * 10 * s);
    });
    ctx.restore();
  }
  ctx.restore();
  return box(card, 0, 0, width, height);
}

/* ------------------------------------------------------------------------------------------------
 * lower-third — speaker / place identity bar
 * ---------------------------------------------------------------------------------------------- */
function renderLowerThird(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, s, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);

  const namePx = 40 * s;
  const rolePx = 22 * s;
  const padX = 28 * s;
  const barW = 6 * s;
  const hasLtIcon = Boolean(card.icon);
  const ltIconSize = 44 * s;
  const ltIconGap = hasLtIcon ? ltIconSize + 18 * s : 0;

  setFont(ctx, theme.displayWeight, namePx, theme.fontDisplay);
  const nameW = ctx.measureText(card.title).width;
  setFont(ctx, 500, rolePx, theme.fontSans);
  const roleW = card.subtitle ? ctx.measureText(card.subtitle).width : 0;
  const w = Math.min(f.portrait ? width * 0.86 : scaledWidthCap(f, 0.6), Math.max(nameW, roleW) + padX * 2 + barW + ltIconGap);
  const h = (24 + 40 * 1.15 + (card.subtitle ? 10 + 22 * 1.35 : 0) + 22) * s;
  const anchor = card.anchor === "center" || card.anchor === "lower-third" ? "bottom-left" : card.anchor;
  const [x, y0lt] = resolveCardBox(f, anchor, w, h);
  const y = anchor.startsWith("bottom") ? y0lt - 22 * s : y0lt;

  const barE = easeOutCubic(clock.at(0, 0.35));
  const wipeE = easeInOutCubic(clock.at(0.12, 0.55));
  const textE = easeOutCubic(clock.at(0.3, 0.5));

  // Panel wipe
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y - 2 * s, Math.max(0, w * wipeE), h + 4 * s);
  ctx.clip();
  drawCardSurface(f, x, y, w, h, { radius: Math.min(theme.radius, 6), shadow: true });
  ctx.save();
  ctx.globalAlpha *= textE;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const baseLeft = x + barW + padX + (1 - textE) * -18 * s;
  if (hasLtIcon) {
    const iy = y + (h - ltIconSize) * 0.5;
    roundedRect(ctx, baseLeft, iy, ltIconSize, ltIconSize, Math.min(theme.radius, 10) * s);
    ctx.fillStyle = withAlpha(accent, 0.16);
    ctx.fill();
    drawVectorIcon(ctx, card.icon, baseLeft + 9 * s, iy + 9 * s, ltIconSize - 18 * s, {
      color: accent,
      strokeWidth: 2,
    });
  }
  const tx = baseLeft + ltIconGap;
  setFont(ctx, theme.displayWeight, namePx, theme.fontDisplay);
  ctx.fillStyle = theme.text;
  ctx.fillText(card.title, tx, y + 24 * s, w - barW - padX * 2 - ltIconGap);
  if (card.subtitle) {
    setFont(ctx, 500, rolePx, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    ctx.fillText(card.subtitle, tx, y + (24 + 40 * 1.15 + 10) * s, w - barW - padX * 2);
  }
  ctx.restore();
  ctx.restore();

  // Accent spine grows first
  ctx.fillStyle = accent;
  ctx.fillRect(x, y + h * (1 - barE), barW, h * barE);

  // Kicker tag pops above the panel
  if (card.kicker) {
    const kE = easeOutBack(clock.at(0.42, 0.45));
    if (kE > 0.001) {
      setFont(ctx, 700, 16 * s, theme.fontSans);
      setTracking(ctx, 1.5 * s);
      const kw = ctx.measureText(card.kicker).width + 24 * s;
      const kh = 30 * s;
      const ky = y - kh - 8 * s;
      ctx.save();
      ctx.globalAlpha *= clamp01(kE);
      ctx.translate(x, ky + kh);
      ctx.scale(1, Math.max(0.01, kE));
      roundedRect(ctx, 0, -kh, kw, kh, Math.min(theme.radius, 4) * s);
      ctx.fillStyle = accent;
      ctx.fill();
      ctx.fillStyle = theme.onAccent;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(card.kicker, 12 * s, -kh / 2);
      ctx.restore();
      setTracking(ctx, 0);
    }
  }
  return box(card, x, card.kicker ? y - 38 * s : y, w, card.kicker ? h + 38 * s : h);
}

/* ------------------------------------------------------------------------------------------------
 * quote-highlight — pull quote with highlighter sweeps over key phrases
 * ---------------------------------------------------------------------------------------------- */
function renderQuoteHighlight(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);
  const body = card.body || card.title;

  const pad = 56 * s;
  const cardW = portrait ? width * 0.86 : Math.min(scaledWidthCap(f, 0.64), 1180 * s);
  const quotePx = (portrait ? 42 : 38) * s;
  const lineH = quotePx * 1.62 * Math.max(1, f.fontScale);
  const family = theme.quoteFont === "serif" ? theme.fontSerif : theme.fontSans;
  setFont(ctx, 600, quotePx, family);
  const lines = wrapText(ctx, body, cardW - pad * 2, 8);
  const headerH = card.title && card.body ? 46 * s : 0;
  const attrH = card.kicker ? 58 * s : 0;
  const footH = card.footnote ? 34 * s : 0;
  const cardH = pad + 34 * s + headerH + lines.length * lineH + attrH + footH + pad * 0.8;
  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const enter = easeOutCubic(clock.at(0, 0.5));
  const y = y0 + (1 - enter) * 16 * s;

  drawCardSurface(f, x, y, cardW, cardH);

  // Oversized opening quote mark
  setFont(ctx, 900, 170 * s, theme.fontSerif);
  ctx.fillStyle = withAlpha(accent, 0.9);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText("\u201C", x + pad - 14 * s, y - 34 * s);

  let ty = y + pad + 34 * s;
  if (headerH > 0) {
    setFont(ctx, 700, 18 * s, theme.fontSans);
    setTracking(ctx, 2 * s);
    ctx.fillStyle = theme.textFaint;
    ctx.fillText(card.title.toUpperCase(), x + pad, ty - 12 * s, cardW - pad * 2);
    setTracking(ctx, 0);
    ty += headerH;
  }

  // Compute highlight ranges in body order
  const phrases = card.items.map((it) => it.label).filter((p) => p.length > 0);
  const ranges: Array<{ a: number; b: number }> = [];
  for (const p of phrases) {
    let idx = body.indexOf(p);
    while (idx >= 0) {
      ranges.push({ a: idx, b: idx + p.length });
      idx = body.indexOf(p, idx + p.length);
    }
  }
  ranges.sort((r1, r2) => r1.a - r2.a);
  const textDone = 0.15 + lines.length * 0.12 + 0.4;

  setFont(ctx, 600, quotePx, family);
  const segX = (ln: WrappedLine, absIdx: number) =>
    ctx.measureText(ln.text.slice(0, Math.max(0, Math.min(ln.text.length, absIdx - ln.start)))).width;

  // Highlighter markers (drawn beneath text)
  ranges.forEach((r, order) => {
    const e = easeInOutCubic(clock.at(textDone + order * 0.4, 0.55));
    if (e <= 0) return;
    const segs = lines
      .map((ln, li) => ({ ln, li, a: Math.max(r.a, ln.start), b: Math.min(r.b, ln.end) }))
      .filter((sg) => sg.b > sg.a);
    const totalW = segs.reduce((acc, sg) => acc + (segX(sg.ln, sg.b) - segX(sg.ln, sg.a)), 0);
    let budget = totalW * e;
    for (const sg of segs) {
      const x1 = segX(sg.ln, sg.a);
      const x2 = segX(sg.ln, sg.b);
      const segW = Math.min(budget, x2 - x1);
      if (segW <= 0) break;
      budget -= segW;
      const lx = x + pad + x1 - 4 * s;
      const ly = ty + sg.li * lineH + quotePx * 0.48;
      roundedRect(ctx, lx, ly, segW + 8 * s, quotePx * 0.62, 3 * s);
      ctx.fillStyle = theme.highlight;
      ctx.fill();
    }
  });

  // Quote text, line-staggered reveal
  ctx.fillStyle = theme.text;
  lines.forEach((ln, i) => {
    const e = easeOutCubic(clock.at(0.15 + i * 0.12, 0.5));
    ctx.save();
    ctx.globalAlpha *= e;
    ctx.fillText(ln.text, x + pad, ty + i * lineH + (1 - e) * 10 * s);
    ctx.restore();
  });
  ty += lines.length * lineH;

  if (card.kicker) {
    const e = easeOutCubic(clock.at(textDone - 0.2, 0.5));
    ctx.save();
    ctx.globalAlpha *= e;
    setFont(ctx, 600, 22 * s, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    ctx.textAlign = "right";
    ctx.fillText(`\u2014\u2014 ${card.kicker}`, x + cardW - pad, ty + 18 * s, cardW - pad * 2);
    ctx.restore();
    ty += attrH;
  }
  drawFootnote(f, card.footnote, x + pad, y + cardH - pad * 0.55, cardW - pad * 2);
  return box(card, x, y, cardW, cardH);
}

/* ------------------------------------------------------------------------------------------------
 * kpi-counter — big rolling numbers with delta chips
 * ---------------------------------------------------------------------------------------------- */
function renderKpiCounter(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);
  const items: MotionCardItemSpec[] = card.items.length > 0 ? card.items.slice(0, 4) : [{ label: card.subtitle ?? "", value: 0 }];
  const n = items.length;

  const pad = 40 * s;
  const headerH = card.title ? 64 * s : 0;
  const footH = card.footnote ? 40 * s : 0;
  const numPxBase = (n === 1 ? 168 : n === 2 ? 120 : n === 3 ? 100 : 84) * s;

  const vertical = portrait && n > 1;
  const cardW = portrait ? width * 0.86 : Math.min(scaledWidthCap(f, 0.86), (n === 1 ? 760 : 440 * n) * s);
  const tileW = vertical ? cardW - pad * 2 : (cardW - pad * 2) / n;
  const tileH = (numPxBase / s + 22 + 30 + 62) * s;
  const cardH = pad + headerH + (vertical ? tileH * n : tileH) + footH + pad * 0.6;
  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const enter = easeOutCubic(clock.at(0, 0.5));
  const y = y0 + (1 - enter) * 16 * s;

  drawCardSurface(f, x, y, cardW, cardH);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  if (card.title) {
    ctx.fillStyle = accent;
    ctx.fillRect(x + pad, y + pad + 4 * s, 4 * s, 24 * s);
    setFont(ctx, 700, 24 * s, theme.fontSans);
    ctx.fillStyle = theme.text;
    ctx.fillText(card.title, x + pad + 16 * s, y + pad + 2 * s, cardW - pad * 2 - 16 * s);
  }

  items.forEach((it, i) => {
    const tx = vertical ? x + pad : x + pad + i * tileW;
    const tyTop = y + pad + headerH + (vertical ? i * tileH : 0);
    const reveal = easeOutCubic(clock.at(0.1 + i * 0.14, 0.45));
    const count = easeOutExpo(clock.at(0.2 + i * 0.14, 1.6));
    const hero = n === 1;
    const innerX = tx + (vertical || i === 0 ? 0 : 28 * s);
    const innerW = tileW - (vertical || i === 0 ? 0 : 28 * s) - 12 * s;

    // Divider
    if (i > 0) {
      ctx.fillStyle = theme.hairline;
      if (vertical) ctx.fillRect(tx, tyTop, innerW * reveal, Math.max(1, s));
      else ctx.fillRect(tx, tyTop + 6 * s, Math.max(1, s), (tileH - 24 * s) * reveal);
    }

    ctx.save();
    ctx.globalAlpha *= reveal;
    const lift = (1 - reveal) * 12 * s;
    let cy = tyTop + (vertical ? 22 * s : 6 * s) + lift;

    // Label (with optional leading icon)
    setFont(ctx, 600, 22 * s, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    const kpiIconSz = 22 * s;
    if (it.icon) {
      if (hero) {
        const lw = Math.min(innerW - kpiIconSz - 8 * s, ctx.measureText(it.label).width);
        const startX = innerX + (innerW - (kpiIconSz + 8 * s + lw)) * 0.5;
        drawVectorIcon(ctx, it.icon, startX, cy, kpiIconSz, { color: it.highlight ? accent : theme.textMuted, strokeWidth: 2 });
        ctx.textAlign = "left";
        ctx.fillText(it.label, startX + kpiIconSz + 8 * s, cy, innerW - kpiIconSz - 8 * s);
      } else {
        drawVectorIcon(ctx, it.icon, innerX, cy, kpiIconSz, { color: it.highlight ? accent : theme.textMuted, strokeWidth: 2 });
        ctx.textAlign = "left";
        ctx.fillText(it.label, innerX + kpiIconSz + 8 * s, cy, innerW - kpiIconSz - 8 * s);
      }
    } else {
      ctx.textAlign = hero ? "center" : "left";
      ctx.fillText(it.label, hero ? innerX + innerW / 2 : innerX, cy, innerW);
      ctx.textAlign = "left";
    }
    cy += 40 * s;

    // Number (layout from final value to keep it steady while counting)
    const value = it.value ?? 0;
    const dec = it.decimals ?? card.decimals ?? countDecimals(value);
    const finalStr = formatNumber(value, dec);
    const unit = it.unit ?? card.unit ?? "";
    setFont(ctx, 600, numPxBase * 0.34, theme.fontSans);
    const unitW = unit ? ctx.measureText(unit).width + 8 * s : 0;
    const numPx = fitFontPx(ctx, finalStr, theme.displayWeight, theme.fontDisplay, numPxBase, 36 * s, innerW - unitW);
    const shownStr = formatNumber(value * count, dec);
    const numW = ctx.measureText(finalStr).width;
    // Hero (single KPI) is centered; digits count up right-aligned so the unit never drifts.
    const numX = hero ? innerX + (innerW - numW - unitW) / 2 : innerX;
    ctx.fillStyle = it.highlight ? accent : theme.text;
    ctx.textBaseline = "alphabetic";
    const baseY = cy + numPx * 0.92;
    ctx.textAlign = "right";
    ctx.fillText(shownStr, numX + numW, baseY);
    ctx.textAlign = "left";
    if (unit) {
      setFont(ctx, 600, numPx * 0.34, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText(unit, numX + numW + 8 * s, baseY);
    }
    if (it.highlight) {
      ctx.fillStyle = accent;
      ctx.fillRect(numX, baseY + 12 * s, numW * count, 4 * s);
    }
    cy = baseY + 26 * s;

    // Delta chip
    if (it.detail) {
      const sent = detectSentiment(it.detail);
      const col = sent === "positive" ? theme.positive : sent === "negative" ? theme.negative : theme.textMuted;
      const glyph = sent === "positive" && !/^[↑▲]/.test(it.detail) ? "▲ " : sent === "negative" && !/^[↓▼]/.test(it.detail) ? "▼ " : "";
      const label = `${glyph}${it.detail}`;
      setFont(ctx, 700, 18 * s, theme.fontSans);
      const cw = Math.min(innerW, ctx.measureText(label).width + 20 * s);
      const chipX = hero ? innerX + (innerW - cw) / 2 : innerX;
      roundedRect(ctx, chipX, cy, cw, 32 * s, Math.min(theme.radius, 16) * s);
      ctx.fillStyle = withAlpha(col, theme.mode === "light" ? 0.12 : 0.16);
      ctx.fill();
      ctx.fillStyle = col;
      ctx.textBaseline = "middle";
      ctx.fillText(label, chipX + 10 * s, cy + 16 * s, innerW - 20 * s);
    }
    ctx.textBaseline = "top";
    ctx.restore();
  });

  drawFootnote(f, card.footnote, x + pad, y + cardH - pad * 0.6, cardW - pad * 2);
  return box(card, x, y, cardW, cardH);
}

/* ------------------------------------------------------------------------------------------------
 * compare-split — A vs B two-column comparison
 * ---------------------------------------------------------------------------------------------- */
function renderCompareSplit(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const colorR = accentOf(f, card);
  const colorL = theme.accent2;
  const headL = card.columns?.[0] ?? "A";
  const headR = card.columns?.[1] ?? "B";

  const anySide = card.items.some((it) => it.side);
  const half = Math.ceil(card.items.length / 2);
  const left = anySide ? card.items.filter((it) => it.side !== "right") : card.items.slice(0, half);
  const right = anySide ? card.items.filter((it) => it.side === "right") : card.items.slice(half);

  const pad = 44 * s;
  const gutter = 96 * s;
  const cardW = portrait ? width * 0.86 : Math.min(scaledWidthCap(f, 0.8), 1400 * s);
  const titleH = card.title ? (card.subtitle ? 96 : 66) * s : 0;
  const headH = 64 * s;
  const rowH = (card.items.some((it) => it.detail) ? 84 : 60) * s;
  const footH = card.footnote ? 36 * s : 0;
  const colW = portrait ? cardW - pad * 2 : (cardW - pad * 2 - gutter) / 2;
  const leftH = headH + left.length * rowH;
  const rightH = headH + right.length * rowH;
  const bodyH = portrait ? leftH + 70 * s + rightH : Math.max(leftH, rightH);
  const cardH = pad + titleH + bodyH + footH + pad * 0.7;
  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const enter = easeOutCubic(clock.at(0, 0.5));
  const y = y0 + (1 - enter) * 16 * s;

  drawCardSurface(f, x, y, cardW, cardH);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  if (card.title) {
    setFont(ctx, theme.displayWeight, 34 * s, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.fillText(card.title, x + pad, y + pad, cardW - pad * 2);
    if (card.subtitle) {
      setFont(ctx, 500, 19 * s, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText(card.subtitle, x + pad, y + pad + 48 * s, cardW - pad * 2);
    }
  }

  const bodyY = y + pad + titleH;
  const colLX = x + pad;
  const colRX = portrait ? x + pad : x + pad + colW + gutter;
  const colLY = bodyY;
  const colRY = portrait ? bodyY + leftH + 70 * s : bodyY;

  const drawColumn = (cx: number, cy: number, head: string, rows: MotionCardItemSpec[], color: string, dir: 1 | -1, side: 0 | 1) => {
    const hE = easeOutCubic(clock.at(0.1 + side * 0.12, 0.5));
    ctx.save();
    ctx.globalAlpha *= hE;
    setFont(ctx, 800, 30 * s, theme.fontSans);
    ctx.fillStyle = color;
    ctx.fillText(head, cx, cy, colW);
    ctx.restore();
    ctx.fillStyle = color;
    ctx.fillRect(cx, cy + 44 * s, colW * easeInOutCubic(clock.at(0.18 + side * 0.12, 0.6)), 3 * s);

    rows.forEach((it, r) => {
      const e = easeOutCubic(clock.at(0.45 + r * 0.22 + side * 0.11, 0.5));
      if (e <= 0) return;
      const ry = cy + headH + r * rowH;
      ctx.save();
      ctx.globalAlpha *= e;
      ctx.translate((1 - e) * 18 * s * dir, 0);
      if (it.highlight) {
        roundedRect(ctx, cx - 12 * s, ry + 4 * s, colW + 24 * s, rowH - 8 * s, Math.min(theme.radius, 8) * s);
        ctx.fillStyle = withAlpha(color, theme.mode === "light" ? 0.08 : 0.12);
        ctx.fill();
      }
      // Marker (custom icon if specified, else default dot/dash)
      const cmpIconSz = 20 * s;
      const drewCmpIcon = it.icon
        ? drawVectorIcon(ctx, it.icon, cx - 2 * s, ry + 18 * s, cmpIconSz, { color, strokeWidth: 2 })
        : false;
      if (!drewCmpIcon) {
        ctx.fillStyle = color;
        if (it.highlight) {
          ctx.beginPath();
          ctx.arc(cx + 7 * s, ry + 30 * s, 7 * s, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(cx + 2 * s, ry + 27 * s, 10 * s, 3 * s);
        }
      }
      const valueStr = it.value !== undefined ? `${formatNumber(it.value, it.decimals ?? card.decimals ?? countDecimals(it.value))}${it.unit ?? card.unit ?? ""}` : "";
      setFont(ctx, 700, 24 * s, theme.fontMono);
      const vW = valueStr ? ctx.measureText(valueStr).width + 16 * s : 0;
      if (valueStr) {
        ctx.fillStyle = color;
        ctx.textAlign = "right";
        ctx.fillText(valueStr, cx + colW, ry + 16 * s);
        ctx.textAlign = "left";
      }
      setFont(ctx, 600, 24 * s, theme.fontSans);
      ctx.fillStyle = theme.text;
      ctx.fillText(it.label, cx + 28 * s, ry + 16 * s, colW - 28 * s - vW);
      if (it.detail) {
        setFont(ctx, 500, 18 * s, theme.fontSans);
        ctx.fillStyle = theme.textMuted;
        ctx.fillText(it.detail, cx + 28 * s, ry + 50 * s, colW - 28 * s);
      }
      ctx.restore();
    });
  };

  drawColumn(colLX, colLY, headL, left, colorL, -1, 0);
  drawColumn(colRX, colRY, headR, right, colorR, 1, 1);

  // VS badge + divider
  const vsE = easeOutBack(clock.at(0.25, 0.5));
  const vsX = portrait ? x + cardW / 2 : x + pad + colW + gutter / 2;
  const vsY = portrait ? colLY + leftH + 35 * s : colLY + 22 * s;
  ctx.strokeStyle = theme.hairline;
  ctx.lineWidth = Math.max(1, s);
  ctx.beginPath();
  const lineE = easeInOutCubic(clock.at(0.3, 0.8));
  if (portrait) {
    ctx.moveTo(vsX - 40 * s, vsY);
    ctx.lineTo(vsX - 40 * s - (colW / 2 - 40 * s) * lineE, vsY);
    ctx.moveTo(vsX + 40 * s, vsY);
    ctx.lineTo(vsX + 40 * s + (colW / 2 - 40 * s) * lineE, vsY);
  } else {
    ctx.moveTo(vsX, vsY + 34 * s);
    ctx.lineTo(vsX, vsY + 34 * s + (bodyH - 56 * s) * lineE);
  }
  ctx.stroke();
  if (vsE > 0.001) {
    ctx.save();
    ctx.translate(vsX, vsY);
    ctx.scale(Math.max(0.01, vsE), Math.max(0.01, vsE));
    ctx.beginPath();
    ctx.arc(0, 0, 28 * s, 0, Math.PI * 2);
    ctx.fillStyle = theme.surfaceRaised;
    ctx.fill();
    ctx.strokeStyle = theme.hairline;
    ctx.stroke();
    setFont(ctx, 800, 18 * s, theme.fontMono);
    ctx.fillStyle = theme.textMuted;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("VS", 0, 1 * s);
    ctx.restore();
  }

  drawFootnote(f, card.footnote, x + pad, y + cardH - pad * 0.55, cardW - pad * 2);
  return box(card, x, y, cardW, cardH);
}

/* ------------------------------------------------------------------------------------------------
 * timeline-axis — sequentially revealed events on a horizontal (16:9) or vertical (9:16) axis
 * ---------------------------------------------------------------------------------------------- */
function renderTimelineAxis(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);
  const items = card.items.slice(0, portrait ? 6 : 8);
  const n = Math.max(1, items.length);

  const pad = 44 * s;
  const titleH = card.title ? 70 * s : 0;
  const revealStart = 0.35;
  const revealDur = Math.max(1.2, clock.total * 0.62 - revealStart);
  const cursor = easeInOutCubic(clock.at(revealStart, revealDur)) * n;

  if (portrait) {
    const cardW = width * 0.86;
    const rowH = 168 * s;
    const cardH = pad + titleH + n * rowH + pad * 0.4;
    const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
    const y = y0 + (1 - easeOutCubic(clock.at(0, 0.5))) * 16 * s;
    drawCardSurface(f, x, y, cardW, cardH);
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    if (card.title) {
      setFont(ctx, theme.displayWeight, 36 * s, theme.fontDisplay);
      ctx.fillStyle = theme.text;
      ctx.fillText(card.title, x + pad, y + pad, cardW - pad * 2);
    }
    const axX = x + pad + 14 * s;
    const top = y + pad + titleH + 18 * s;
    const nodeY = (i: number) => top + i * rowH;
    ctx.fillStyle = theme.track;
    ctx.fillRect(axX - 1.5 * s, top, 3 * s, nodeY(n - 1) - top);
    const progY = top + Math.min(n - 1, Math.max(0, cursor - 0.5)) * rowH;
    ctx.fillStyle = accent;
    ctx.fillRect(axX - 1.5 * s, top, 3 * s, Math.max(0, progY - top));
    items.forEach((it, i) => {
      const pop = clamp01((cursor - i) * 2.5);
      drawTimelineNode(f, axX, nodeY(i), pop, it, accent, cursor, i, n);
      ctx.save();
      ctx.globalAlpha *= easeOutCubic(pop);
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      setFont(ctx, theme.displayWeight, 36 * s, theme.fontDisplay);
      ctx.fillStyle = it.highlight ? accent : theme.text;
      ctx.fillText(it.label, axX + 40 * s + (1 - pop) * 14 * s, nodeY(i), cardW - pad * 2 - 54 * s);
      if (it.detail) {
        setFont(ctx, 500, 24 * s, theme.fontSans);
        ctx.fillStyle = theme.textMuted;
        ctx.textBaseline = "top";
        wrapText(ctx, it.detail, cardW - pad * 2 - 54 * s, 3).forEach((ln, li) => {
          ctx.fillText(ln.text, axX + 40 * s, nodeY(i) + 30 * s + li * 34 * s * Math.max(1, f.fontScale));
        });
      }
      ctx.restore();
    });
    return box(card, x, y, cardW, cardH);
  }

  const cardW = Math.min(scaledWidthCap(f, 0.86), 1520 * s);
  const colW = (cardW - pad * 2) / n;
  const detailPx = 19 * s;
  const detailLH = detailPx * 1.45 * Math.max(1, f.fontScale);
  setFont(ctx, 500, detailPx, theme.fontSans);
  const wrapped = items.map((it) => (it.detail ? wrapText(ctx, it.detail, colW - 24 * s, 3) : []));
  const maxLines = Math.max(1, ...wrapped.map((w) => w.length));
  const axisOffset = titleH + 74 * s;
  const cardH = pad + axisOffset + 36 * s + maxLines * detailLH + pad * 0.7;
  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const y = y0 + (1 - easeOutCubic(clock.at(0, 0.5))) * 16 * s;
  drawCardSurface(f, x, y, cardW, cardH);

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  if (card.title) {
    setFont(ctx, theme.displayWeight, 32 * s, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.fillText(card.title, x + pad, y + pad, cardW - pad * 2);
    if (card.subtitle) {
      setFont(ctx, 500, 18 * s, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.textAlign = "right";
      ctx.fillText(card.subtitle, x + cardW - pad, y + pad + 10 * s, cardW * 0.4);
      ctx.textAlign = "left";
    }
  }
  const axisY = y + pad + axisOffset;
  const nodeX = (i: number) => x + pad + colW * (i + 0.5);
  ctx.fillStyle = theme.track;
  ctx.fillRect(x + pad, axisY - 1.5 * s, cardW - pad * 2, 3 * s);
  const progX = x + pad + Math.min(n, Math.max(0, cursor)) * colW;
  ctx.fillStyle = accent;
  ctx.fillRect(x + pad, axisY - 1.5 * s, Math.max(0, Math.min(progX, nodeX(n - 1)) - (x + pad)), 3 * s);

  items.forEach((it, i) => {
    const pop = clamp01((cursor - i) * 2.5);
    drawTimelineNode(f, nodeX(i), axisY, pop, it, accent, cursor, i, n);
    ctx.save();
    ctx.globalAlpha *= 0.25 + 0.75 * easeOutCubic(pop);
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    setFont(ctx, theme.displayWeight, 30 * s, theme.fontDisplay);
    ctx.fillStyle = pop > 0.5 ? (it.highlight ? accent : theme.text) : theme.textFaint;
    ctx.fillText(it.label, nodeX(i), axisY - 26 * s - (1 - easeOutCubic(pop)) * 8 * s, colW - 12 * s);
    ctx.restore();
    ctx.save();
    ctx.globalAlpha *= easeOutCubic(pop);
    setFont(ctx, 500, detailPx, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    wrapped[i]!.forEach((ln, li) => {
      ctx.fillText(ln.text, nodeX(i), axisY + 30 * s + li * detailLH + (1 - pop) * 8 * s);
    });
    ctx.restore();
  });
  return box(card, x, y, cardW, cardH);
}

function drawTimelineNode(
  f: MotionFrame,
  nx: number,
  ny: number,
  pop: number,
  it: MotionCardItemSpec,
  accent: string,
  cursor: number,
  i: number,
  n: number,
): void {
  const { ctx, s, theme } = f;
  const r = (it.highlight ? 12 : 9) * s;
  // Base hollow node
  ctx.beginPath();
  ctx.arc(nx, ny, r, 0, Math.PI * 2);
  ctx.fillStyle = theme.surfaceRaised;
  ctx.fill();
  ctx.strokeStyle = pop > 0 ? accent : theme.hairline;
  ctx.lineWidth = 2.5 * s;
  ctx.stroke();
  if (pop > 0) {
    const k = easeOutBack(pop);
    ctx.beginPath();
    ctx.arc(nx, ny, Math.max(0, r * 0.62 * k), 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
  }
  const isCurrent = Math.floor(cursor) === i && cursor < n;
  if (isCurrent || (it.highlight && pop >= 1)) {
    const phase = (cursor - i) % 1;
    ctx.beginPath();
    ctx.arc(nx, ny, r + (6 + phase * 10) * s, 0, Math.PI * 2);
    ctx.strokeStyle = withAlpha(accent, isCurrent ? 0.5 * (1 - phase) : 0.35);
    ctx.lineWidth = 2 * s;
    ctx.stroke();
  }
}

/* ------------------------------------------------------------------------------------------------
 * line-chart — trend line with draw-on reveal, area fill and annotated highlights
 * ---------------------------------------------------------------------------------------------- */
function renderLineChart(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);
  const items = card.items.filter((it) => typeof it.value === "number");
  const n = items.length;

  const pad = 40 * s;
  const cardW = portrait ? width * 0.86 : Math.min(scaledWidthCap(f, 0.62), 1080 * s);
  const cardH = portrait
    ? cardW * 0.95
    : Math.min(f.height * (f.cardScale > 1 ? Math.min(0.84, 0.62 * f.cardScale) : 0.62), 600 * s);
  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const y = y0 + (1 - easeOutCubic(clock.at(0, 0.5))) * 16 * s;
  drawCardSurface(f, x, y, cardW, cardH);

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  let headerH = 0;
  if (card.title) {
    setFont(ctx, 700, 26 * s, theme.fontSans);
    ctx.fillStyle = theme.text;
    ctx.fillText(card.title, x + pad, y + pad, cardW - pad * 2 - 160 * s);
    headerH = 44 * s;
    if (card.subtitle) {
      setFont(ctx, 500, 18 * s, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText(card.subtitle, x + pad, y + pad + 40 * s, cardW - pad * 2);
      headerH += 30 * s;
    }
  }
  if (card.unit) {
    setFont(ctx, 600, 15 * s, theme.fontMono);
    ctx.fillStyle = theme.textFaint;
    ctx.textAlign = "right";
    const unitLabel = cardTextIsCjk(card.title, card.subtitle, card.footnote) ? "单位" : "Unit";
    ctx.fillText(`${unitLabel} · ${card.unit}`, x + cardW - pad, y + pad + 8 * s);
    ctx.textAlign = "left";
  }
  if (n === 0) return box(card, x, y, cardW, cardH);

  const vals = items.map((it) => it.value as number);
  let lo = Math.min(...vals);
  const hi = Math.max(...vals);
  if (lo >= 0 && lo < hi * 0.35) lo = 0;
  const ticks = niceTicks(lo, hi, 4);
  setFont(ctx, 500, 15 * s, theme.fontMono);
  const yLabelW = Math.max(...ticks.ticks.map((t) => ctx.measureText(formatNumber(t, countDecimals(ticks.step))).width)) + 18 * s;
  const footH = card.footnote ? 34 * s : 0;
  const plotX = x + pad + yLabelW;
  const plotY = y + pad + headerH + 34 * s;
  const plotW = cardW - pad * 2 - yLabelW - 24 * s;
  const plotH = cardH - (plotY - y) - pad - 40 * s - footH;
  const vy = (v: number) => plotY + plotH - ((v - ticks.min) / (ticks.max - ticks.min)) * plotH;
  const vx = (i: number) => (n === 1 ? plotX + plotW / 2 : plotX + (i / (n - 1)) * plotW);

  // Grid & y labels
  const gridE = easeOutCubic(clock.at(0.1, 0.6));
  ctx.save();
  ctx.globalAlpha *= gridE;
  ticks.ticks.forEach((t) => {
    const gy = vy(t);
    ctx.fillStyle = t === 0 ? withAlpha(theme.text, 0.3) : theme.track;
    ctx.fillRect(plotX, gy - 0.5 * s, plotW, Math.max(1, s));
    ctx.fillStyle = theme.textFaint;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText(formatNumber(t, countDecimals(ticks.step)), plotX - 14 * s, gy);
  });
  // x labels
  const every = n > 10 ? Math.ceil(n / 8) : 1;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  items.forEach((it, i) => {
    if (i % every !== 0 && i !== n - 1) return;
    ctx.fillStyle = it.highlight ? theme.text : theme.textFaint;
    ctx.fillText(it.label, vx(i), plotY + plotH + 14 * s, Math.max(40 * s, (plotW / n) * every - 6 * s));
  });
  ctx.restore();

  // Line draw-on
  const r = easeInOutCubic(clock.at(0.4, Math.max(1.0, clock.total * 0.5)));
  const xs = items.map((_, i) => vx(i));
  const ys = vals.map((v) => vy(v));
  const revealX = plotX + (plotW + 30 * s) * r + 0.5;
  ctx.save();
  ctx.beginPath();
  ctx.rect(plotX - 10 * s, plotY - 40 * s, Math.max(0, revealX - plotX + 10 * s), plotH + 60 * s);
  ctx.clip();
  // Area
  const area = ctx.createLinearGradient(0, plotY, 0, plotY + plotH);
  area.addColorStop(0, withAlpha(accent, theme.mode === "light" ? 0.16 : 0.24));
  area.addColorStop(1, withAlpha(accent, 0));
  ctx.beginPath();
  traceMonotonePath(ctx, xs, ys);
  const baseV = ticks.min > 0 ? ticks.min : ticks.max < 0 ? ticks.max : 0;
  ctx.lineTo(xs[n - 1]!, vy(baseV));
  ctx.lineTo(xs[0]!, vy(baseV));
  ctx.closePath();
  ctx.fillStyle = area;
  ctx.fill();
  // Stroke
  ctx.beginPath();
  traceMonotonePath(ctx, xs, ys);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 4 * s;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();

  // Points + annotations
  items.forEach((it, i) => {
    const appear = r >= 0.999 ? 1 : clamp01((revealX - xs[i]!) / (24 * s));
    if (appear <= 0) return;
    const k = easeOutBack(appear);
    const pr = (it.highlight ? 8 : 5) * s * k;
    ctx.beginPath();
    ctx.arc(xs[i]!, ys[i]!, Math.max(0, pr), 0, Math.PI * 2);
    ctx.fillStyle = it.highlight ? accent : theme.surface;
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3 * s;
    ctx.stroke();
    if (it.highlight) {
      ctx.beginPath();
      ctx.arc(xs[i]!, ys[i]!, pr + 7 * s, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(accent, 0.3);
      ctx.lineWidth = 2 * s;
      ctx.stroke();
    }
    const isLast = i === n - 1;
    if (it.highlight || (isLast && r >= 0.999)) {
      drawChartCallout(f, xs[i]!, ys[i]!, it, it.unit ?? card.unit, accent, easeOutCubic(appear), plotX, plotX + plotW, plotY, card.decimals);
    }
  });

  drawFootnote(f, card.footnote, x + pad, y + cardH - pad * 0.7, cardW - pad * 2);
  return box(card, x, y, cardW, cardH);
}

function drawChartCallout(
  f: MotionFrame,
  px: number,
  py: number,
  it: MotionCardItemSpec,
  unit: string | undefined,
  accent: string,
  e: number,
  minX: number,
  maxX: number,
  minY: number,
  cardDecimals?: number,
): void {
  const { ctx, s, theme } = f;
  const value = it.value ?? 0;
  const valStr = `${formatNumber(value, it.decimals ?? cardDecimals ?? countDecimals(value))}${unit ?? ""}`;
  setFont(ctx, 700, 20 * s, theme.fontMono);
  const vw = ctx.measureText(valStr).width;
  setFont(ctx, 500, 15 * s, theme.fontSans);
  const dw = it.detail ? ctx.measureText(it.detail).width : 0;
  const w = Math.max(vw, dw) + 24 * s;
  const h = (it.detail ? 60 : 38) * s;
  let bx = px - w / 2;
  bx = Math.max(minX - 20 * s, Math.min(maxX + 20 * s - w, bx));
  let by = py - h - 22 * s;
  if (by < minY - 30 * s) by = py + 22 * s;
  ctx.save();
  ctx.globalAlpha *= e;
  ctx.strokeStyle = withAlpha(accent, 0.6);
  ctx.lineWidth = 1.5 * s;
  ctx.beginPath();
  ctx.moveTo(px, py + (by < py ? -10 * s : 10 * s));
  ctx.lineTo(px, by < py ? by + h : by);
  ctx.stroke();
  roundedRect(ctx, bx, by + (1 - e) * 6 * s, w, h, Math.min(theme.radius, 8) * s);
  ctx.fillStyle = theme.surfaceRaised;
  ctx.fill();
  ctx.strokeStyle = withAlpha(accent, 0.5);
  ctx.stroke();
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  setFont(ctx, 700, 20 * s, theme.fontMono);
  ctx.fillStyle = accent;
  ctx.fillText(valStr, bx + 12 * s, by + 9 * s + (1 - e) * 6 * s);
  if (it.detail) {
    setFont(ctx, 500, 15 * s, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    ctx.fillText(it.detail, bx + 12 * s, by + 36 * s + (1 - e) * 6 * s);
  }
  ctx.restore();
}

