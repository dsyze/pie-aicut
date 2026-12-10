import { DEFAULT_THEME_TOKENS, isCustomMotionTemplateUri, type MotionCardItem, type ThemeTokens } from "@mappie/schema";
import {
  countDecimals,
  createMotionFrame,
  drawCardSurface,
  easeOutCubic,
  formatNumber,
  resolveCardBox,
  roundedRect,
  scaledWidthCap,
  setFont,
  withAlpha,
  withFontScale,
  type MotionFrame,
} from "./motion-kit.js";
import type { CustomMotionRegistry } from "./custom-motion-registry.js";
import { drawVectorIcon } from "./icon-renderer.js";
import { renderEditorialCard } from "./motion-templates-editorial.js";
import { COURSE_TEMPLATES, renderCourseCard } from "./motion-templates-course.js";
import { renderWave2Card, WAVE2_TEMPLATES } from "./motion-templates-wave2.js";
import { renderKineticTypeCard } from "./motion-templates-kinetic.js";
import { cardTransitionPivot, type CardTransitionPose } from "./card-transitions.js";

export interface ActiveMotionCard {
  card: MotionCardItem;
  progress: number;
  opacity: number;
  /** Seconds since the card became visible (lets entry animations run at a fixed speed). */
  elapsedSec?: number;
  /** Total visible window in seconds. */
  durationSec?: number;
  /** Unscaled seconds since the card became visible (`elapsedSec` is multiplied by `tempo`). */
  realElapsedSec?: number;
  /** Animation speed multiplier already applied to `elapsedSec`. */
  tempo?: number;
  /** Optional entrance/exit transform (fast-cut kit); omitted = identity. */
  transition?: CardTransitionPose;
  /** `kinetic-type`: per-item start seconds relative to the card start (null = auto). */
  itemStartsSec?: ReadonlyArray<number | null>;
}

export interface RenderedCardBounds {
  id: string;
  template: string;
  title: string;
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
  warning?: { code: string; message: string };
  diagnostics?: Array<{ code: string; message: string }>;
}

const EDITORIAL_TEMPLATES = new Set<string>([
  "chapter-card",
  "lower-third",
  "quote-highlight",
  "kpi-counter",
  "compare-split",
  "timeline-axis",
  "line-chart",
]);

export function drawMotionBackdropScrim(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cards: readonly ActiveMotionCard[],
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): void {
  // Draw at most one shared backdrop dim scrim if any card specifies backdropDim > 0.
  // Skip callout-spotlight and centered chapter-card because each renders its own backdrop layer.
  let maxDim = 0;
  for (const item of cards) {
    if (item.card.template === "callout-spotlight") continue;
    if (item.card.template === "chapter-card" && item.card.anchor === "center") continue;
    maxDim = Math.max(maxDim, (item.card.backdropDim ?? 0) * item.opacity);
  }
  if (maxDim > 0.01) {
    ctx.save();
    ctx.fillStyle = `rgba(${theme.scrim}, ${maxDim.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

export function renderSingleMotionCard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  active: ActiveMotionCard,
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
  baseFrame?: MotionFrame,
  customMotionRegistry?: CustomMotionRegistry,
): RenderedCardBounds | null {
  if (active.opacity <= 0.01) return null;
  const f = baseFrame ?? createMotionFrame(ctx, width, height, theme);
  const cardF =
    active.card.scale && active.card.scale !== 1
      ? createMotionFrame(ctx, width, height, theme, active.card.scale, f.letterboxBarH ?? 0)
      : f;
  ctx.save();
  ctx.globalAlpha = active.opacity;
  if (active.transition) applyCardTransition(ctx, width, height, active.card.anchor, active.transition);
  const bounds = withFontScale(cardF.fontScale, () =>
    isCustomMotionTemplateUri(active.card.template)
      ? customMotionRegistry
        ? customMotionRegistry.renderCardSync(cardF, active, theme)
        : null
      : active.card.template === "kinetic-type"
        ? renderKineticTypeCard(cardF, active)
        : EDITORIAL_TEMPLATES.has(active.card.template)
          ? renderEditorialCard(cardF, active)
          : WAVE2_TEMPLATES.has(active.card.template)
            ? renderWave2Card(cardF, active)
            : COURSE_TEMPLATES.has(active.card.template)
              ? renderCourseCard(cardF, active)
              : renderSciencePackCard(cardF, active),
  );
  ctx.restore();
  return bounds ? { ...bounds, opacity: active.opacity } : null;
}

export function renderMotionGraphicsLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cards: readonly ActiveMotionCard[],
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
  customMotionRegistry?: CustomMotionRegistry,
  letterboxBarH = 0,
): RenderedCardBounds[] {
  if (cards.length === 0) return [];
  const f = createMotionFrame(ctx, width, height, theme, 1, letterboxBarH);
  const renderedBounds: RenderedCardBounds[] = [];
  drawMotionBackdropScrim(ctx, width, height, cards, theme);
  for (const active of cards) {
    const bounds = renderSingleMotionCard(ctx, width, height, active, theme, f, customMotionRegistry);
    if (bounds) renderedBounds.push(bounds);
  }
  return renderedBounds;
}

/** Apply a card enter/exit pose (translate / scale / rotate around the anchor region, optional wipe clip). */
function applyCardTransition(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  anchor: MotionCardItem["anchor"],
  pose: CardTransitionPose,
): void {
  if (pose.wipe) {
    const f = Math.max(0, Math.min(1, pose.wipe.frac));
    ctx.beginPath();
    if (pose.wipe.side === "left") ctx.rect(0, 0, width * f, height);
    else if (pose.wipe.side === "right") ctx.rect(width * (1 - f), 0, width * f, height);
    else ctx.rect(0, height * (1 - f), width, height * f);
    ctx.clip();
  }
  const [px, py] = cardTransitionPivot(anchor, width, height);
  ctx.translate(px + pose.dx, py + pose.dy);
  if (pose.rotDeg) ctx.rotate((pose.rotDeg * Math.PI) / 180);
  if (pose.scale !== 1) ctx.scale(pose.scale, pose.scale);
  ctx.translate(-px, -py);
}

type CardBox = Omit<RenderedCardBounds, "opacity">;

function boundsOf(card: MotionCardItem, x: number, y: number, w: number, h: number, title?: string): CardBox {
  return { id: card.id, template: card.template, title: title ?? card.title, anchor: card.anchor, x, y, width: w, height: h };
}

/**
 * The original v1.0 "AI science" pack (title-hero, formula-callout, flow-steps, metric-bars, code-card),
 * now theme-aware. With the default theme the output matches the pre-theme renderer.
 */
function renderSciencePackCard(f: MotionFrame, active: ActiveMotionCard): CardBox | null {
  const { ctx, width, theme } = f;
  const { card, progress, opacity } = active;
  // Science pack keeps its original landscape scale for pixel-compatibility when cardScale === 1.
  const scale = f.portrait ? Math.min(width / 1920, f.height / 1080) * f.cardScale : f.s;
  const accent = card.accentColor || theme.accent;
  const enter = easeOutCubic(Math.min(1, progress * 3.5));
  const liftY = (1 - enter) * 18 * scale;
  const sf: MotionFrame = { ...f, s: scale };
  const R = theme.radius;

  if (card.template === "title-hero") {
    const cardW = Math.round(Math.min(scaledWidthCap(sf, 0.62), 820 * scale));
    const cardH = Math.round(176 * scale);
    const [cx, cy0] = resolveCardBox(sf, card.anchor, cardW, cardH);
    const cy = cy0 + liftY;

    drawCardSurface(sf, cx, cy, cardW, cardH, { stroke: withAlpha(accent, 0.6), shadow: theme.mode === "light" });
    ctx.fillStyle = accent;
    ctx.fillRect(cx + 28 * scale, cy + 28 * scale, 56 * scale, 4 * scale);

    const hasHeroIcon = Boolean(card.icon);
    const heroIconBox = 64 * scale;
    const heroTextX = cx + (hasHeroIcon ? 28 * scale + heroIconBox + 20 * scale : 28 * scale);
    if (hasHeroIcon) {
      roundedRect(ctx, cx + 28 * scale, cy + 52 * scale, heroIconBox, heroIconBox, Math.min(R, 12) * scale);
      ctx.fillStyle = withAlpha(accent, 0.16);
      ctx.fill();
      ctx.strokeStyle = withAlpha(accent, 0.45);
      ctx.lineWidth = 1.5 * scale;
      ctx.stroke();
      drawVectorIcon(ctx, card.icon, cx + 28 * scale + 14 * scale, cy + 52 * scale + 14 * scale, heroIconBox - 28 * scale, {
        color: accent,
        strokeWidth: 2,
      });
    }

    setFont(ctx, theme.displayWeight, 34 * scale, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(card.title, heroTextX, cy + 44 * scale, cardW - (heroTextX - cx) - 28 * scale);

    if (card.subtitle) {
      setFont(ctx, 500, 19 * scale, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText(card.subtitle, heroTextX, cy + 104 * scale, cardW - (heroTextX - cx) - 28 * scale);
    }
    return boundsOf(card, cx, cy, cardW, cardH);
  }

  if (card.template === "formula-callout") {
    const cardW = Math.round(Math.min(scaledWidthCap(sf, 0.66), 940 * scale));
    const cardH = Math.round((card.items.length > 0 ? 310 : 230) * scale);
    const [cx, cy0] = resolveCardBox(sf, card.anchor, cardW, cardH);
    const cy = cy0 + liftY;

    drawCardSurface(sf, cx, cy, cardW, cardH);

    ctx.fillStyle = accent;
    ctx.fillRect(cx + 24 * scale, cy + 22 * scale, 4 * scale, 22 * scale);

    setFont(ctx, 700, 20 * scale, theme.fontSans);
    ctx.fillStyle = accent;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(card.title, cx + 38 * scale, cy + 33 * scale);

    if (card.subtitle) {
      setFont(ctx, 500, 14 * scale, theme.fontMono);
      ctx.fillStyle = theme.textFaint;
      ctx.textAlign = "right";
      ctx.fillText(card.subtitle, cx + cardW - 26 * scale, cy + 33 * scale);
    }

    const eqY = cy + 68 * scale;
    const eqH = Math.round(92 * scale);
    roundedRect(ctx, cx + 24 * scale, eqY, cardW - 48 * scale, eqH, Math.min(R, 10) * scale);
    ctx.fillStyle = theme.surfaceRaised;
    ctx.fill();
    ctx.strokeStyle = withAlpha(accent, 0.4);
    ctx.lineWidth = 1.2 * scale;
    ctx.stroke();

    setFont(ctx, 700, 27 * scale, theme.fontMono);
    ctx.fillStyle = theme.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(card.body ?? "", cx + cardW / 2, eqY + eqH / 2, cardW - 76 * scale);

    if (card.items.length > 0) {
      const gap = 14 * scale;
      const itemW = (cardW - 48 * scale - gap * (card.items.length - 1)) / card.items.length;
      const itemY = eqY + eqH + 18 * scale;
      const itemH = Math.round(96 * scale);
      card.items.forEach((it, idx) => {
        const reveal = easeOutCubic(Math.max(0, Math.min(1, (progress - idx * 0.14) * 3)));
        ctx.save();
        ctx.globalAlpha = opacity * reveal;
        const ix = cx + 24 * scale + idx * (itemW + gap);
        roundedRect(ctx, ix, itemY, itemW, itemH, Math.min(R, 8) * scale);
        ctx.fillStyle = theme.surfaceChip;
        ctx.fill();
        ctx.strokeStyle = theme.hairline;
        ctx.lineWidth = 1;
        ctx.stroke();

        setFont(ctx, 700, 18 * scale, theme.fontMono);
        ctx.fillStyle = accent;
        ctx.textAlign = "center";
        ctx.fillText(it.label, ix + itemW / 2, itemY + 34 * scale, itemW - 16 * scale);

        if (it.detail) {
          setFont(ctx, 500, 15 * scale, theme.fontSans);
          ctx.fillStyle = theme.textMuted;
          ctx.fillText(it.detail, ix + itemW / 2, itemY + 68 * scale, itemW - 16 * scale);
        }
        ctx.restore();
      });
    }
    return boundsOf(card, cx, cy, cardW, cardH);
  }

  if (card.template === "flow-steps") {
    const steps = card.items;
    const cardW = Math.round(Math.min(scaledWidthCap(sf, 0.84), 1340 * scale));
    const cardH = Math.round(310 * scale);
    const [cx, cy0] = resolveCardBox(sf, card.anchor, cardW, cardH);
    const cy = cy0 + liftY;

    drawCardSurface(sf, cx, cy, cardW, cardH, { radius: R + 2, shadow: theme.mode === "light" });

    setFont(ctx, theme.displayWeight, 24 * scale, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(card.title, cx + 32 * scale, cy + 26 * scale);

    if (card.subtitle) {
      setFont(ctx, 500, 15 * scale, theme.fontSans);
      ctx.fillStyle = theme.accent2;
      ctx.fillText(card.subtitle, cx + 32 * scale, cy + 62 * scale);
    }

    if (steps.length > 0) {
      const gap = 34 * scale;
      const boxW = (cardW - 64 * scale - gap * (steps.length - 1)) / steps.length;
      const boxH = Math.round(158 * scale);
      const boxY = cy + 110 * scale;
      const activeIdx = Math.min(steps.length - 1, Math.floor(progress * steps.length));

      steps.forEach((step, idx) => {
        const sx = cx + 32 * scale + idx * (boxW + gap);
        const isReached = idx <= activeIdx;
        const isCurrent = idx === activeIdx;

        roundedRect(ctx, sx, boxY, boxW, boxH, Math.min(R, 12) * scale);
        ctx.fillStyle = isCurrent
          ? withAlpha(theme.accent2, 0.2)
          : isReached
            ? withAlpha(theme.text, 0.06)
            : withAlpha(theme.text, 0.02);
        ctx.fill();
        ctx.strokeStyle = isCurrent ? accent : isReached ? withAlpha(theme.accent2, 0.6) : theme.hairline;
        ctx.lineWidth = (isCurrent ? 2.5 : 1.5) * scale;
        ctx.stroke();

        if (step.icon) {
          const iconSz = 30 * scale;
          drawVectorIcon(ctx, step.icon, sx + boxW / 2 - iconSz / 2, boxY + 18 * scale, iconSz, {
            color: isCurrent ? accent : theme.accent2,
            strokeWidth: 2,
          });
        }

        setFont(ctx, 700, 19 * scale, theme.fontSans);
        ctx.fillStyle = isCurrent ? accent : theme.text;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(step.label, sx + boxW / 2, boxY + (step.icon ? 76 : 56) * scale, boxW - 22 * scale);

        if (step.detail) {
          setFont(ctx, 500, 15 * scale, theme.fontSans);
          ctx.fillStyle = theme.textMuted;
          ctx.fillText(step.detail, sx + boxW / 2, boxY + (step.icon ? 120 : 106) * scale, boxW - 22 * scale);
        }

        if (idx < steps.length - 1) {
          const ax0 = sx + boxW + 6 * scale;
          const ax1 = sx + boxW + gap - 6 * scale;
          const ay = boxY + boxH / 2;
          ctx.beginPath();
          ctx.moveTo(ax0, ay);
          ctx.lineTo(ax1, ay);
          ctx.strokeStyle = idx < activeIdx ? theme.accent2 : withAlpha(theme.text, 0.25);
          ctx.lineWidth = 2.5 * scale;
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(ax1 - 6 * scale, ay - 5 * scale);
          ctx.lineTo(ax1, ay);
          ctx.lineTo(ax1 - 6 * scale, ay + 5 * scale);
          ctx.stroke();
        }
      });
    }
    return boundsOf(card, cx, cy, cardW, cardH);
  }

  if (card.template === "metric-bars") {
    const items = card.items;
    const cardW = Math.round(Math.min(scaledWidthCap(sf, 0.44), 680 * scale));
    const rowH = Math.round(74 * scale);
    const cardH = Math.round(92 * scale + items.length * rowH);
    const [cx, cy0] = resolveCardBox(sf, card.anchor, cardW, cardH);
    const cy = cy0 + liftY;

    drawCardSurface(sf, cx, cy, cardW, cardH, { shadow: theme.mode === "light" });

    setFont(ctx, 700, 20 * scale, theme.fontSans);
    ctx.fillStyle = theme.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(card.title, cx + 26 * scale, cy + 24 * scale, cardW - 52 * scale);

    const hasHighlight = items.some((it) => it.highlight);
    const baseBar = card.accentColor ?? (hasHighlight ? withAlpha(theme.textFaint, 0.7) : theme.accent);
    const rawMax = Math.max(0, ...items.map((it) => Math.abs(it.value ?? 0)));
    const maxVal = card.maxValue ?? (rawMax > 0 ? rawMax : 1);
    const autoDecimals = Math.max(0, ...items.map((it) => countDecimals(it.value ?? 0)));
    const grow = easeOutCubic(Math.min(1, progress * 2.2));
    items.forEach((it, idx) => {
      const ry = cy + 72 * scale + idx * rowH;
      const barWMax = cardW - 52 * scale;
      const val = it.value ?? 0;
      const ratio = maxVal > 0 ? Math.max(0, Math.min(1, val / maxVal)) : 0;
      const fillW = val > 0 ? Math.max(8 * scale, barWMax * ratio * grow) : 0;
      const barColor = it.highlight ? theme.accent : baseBar;
      const itemDec = it.decimals ?? card.decimals ?? autoDecimals;
      const unitSuffix = it.unit ?? card.unit ?? "";
      const shownText = `${formatNumber(val * grow, itemDec)}${unitSuffix}`;

      let labelX = cx + 26 * scale;
      if (it.icon) {
        const iconSz = 18 * scale;
        if (drawVectorIcon(ctx, it.icon, labelX, ry - 1 * scale, iconSz, { color: barColor, strokeWidth: 2 })) {
          labelX += iconSz + 8 * scale;
        }
      }

      setFont(ctx, 600, 16 * scale, theme.fontSans);
      ctx.fillStyle = it.highlight ? theme.accent : theme.text;
      ctx.textAlign = "left";
      ctx.fillText(it.label, labelX, ry);

      setFont(ctx, 700, 16 * scale, theme.fontMono);
      ctx.fillStyle = barColor;
      ctx.textAlign = "right";
      ctx.fillText(shownText, cx + cardW - 26 * scale, ry);

      const trackY = ry + 28 * scale;
      const trackH = Math.round(18 * scale);
      roundedRect(ctx, cx + 26 * scale, trackY, barWMax, trackH, Math.min(R, 6) * scale);
      ctx.fillStyle = theme.track;
      ctx.fill();

      if (fillW > 0) {
        roundedRect(ctx, cx + 26 * scale, trackY, fillW, trackH, Math.min(R, 6) * scale);
        ctx.fillStyle = barColor;
        ctx.fill();
      }
    });
    return boundsOf(card, cx, cy, cardW, cardH);
  }

  if (card.template === "code-card") {
    const lines = (card.body ?? "").split("\n");
    const lineStep = 36 * scale * Math.max(1, f.fontScale);
    const cardW = Math.round(Math.min(scaledWidthCap(sf, 0.48), 760 * scale));
    const cardH = Math.round(110 * scale + Math.max(3, lines.length) * (lineStep + 2 * scale));
    const [cx, cy0] = resolveCardBox(sf, card.anchor, cardW, cardH);
    const cy = cy0 + liftY;

    drawCardSurface(sf, cx, cy, cardW, cardH, {
      stroke: withAlpha(accent, 0.53),
      radius: Math.min(R, 12),
      shadow: theme.mode === "light",
    });

    ctx.save();
    roundedRect(ctx, cx, cy, cardW, cardH, Math.min(R, 12) * scale);
    ctx.clip();
    ctx.fillStyle = theme.surfaceChip;
    ctx.fillRect(cx + 1, cy + 1, cardW - 2, 40 * scale);
    ctx.restore();
    const dotColors = ["#ef4444", "#f59e0b", "#10b981"];
    dotColors.forEach((col, i) => {
      ctx.beginPath();
      ctx.arc(cx + (22 + i * 18) * scale, cy + 21 * scale, 5 * scale, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
    });

    setFont(ctx, 600, 14 * scale, theme.fontMono);
    ctx.fillStyle = theme.textMuted;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(card.title || "snippet.ts", cx + 82 * scale, cy + 21 * scale);

    // Typewriter reveal across lines
    const fullText = card.body ?? "";
    const visibleChars = Math.max(1, Math.round(fullText.length * Math.min(1, progress * 1.45)));
    let remaining = visibleChars;
    setFont(ctx, 500, 19 * scale, theme.fontMono);
    ctx.textBaseline = "top";
    lines.forEach((ln, idx) => {
      if (remaining <= 0) return;
      const chunk = ln.slice(0, remaining);
      remaining -= ln.length + 1;
      const ly = cy + 62 * scale + idx * lineStep;

      ctx.fillStyle = withAlpha(theme.textFaint, 0.7);
      ctx.fillText(String(idx + 1).padStart(2, " "), cx + 20 * scale, ly);
      ctx.fillStyle = theme.text;
      ctx.fillText(chunk, cx + 62 * scale, ly, cardW - 84 * scale);
    });
    return boundsOf(card, cx, cy, cardW, cardH, card.title || "snippet.ts");
  }

  return null;
}
