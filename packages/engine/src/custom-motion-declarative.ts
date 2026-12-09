import {
  DEFAULT_THEME_TOKENS,
  DeclarativeMotionSpecSchema,
  type DeclarativeMotionNode,
  type DeclarativeMotionSpec,
  type MotionCardItem,
  type ThemeTokens,
} from "@mappie/schema";
import {
  clamp01,
  drawCardSurface,
  resolveCardBox,
  roundedRect,
  scaledWidthCap,
  setFont,
  withAlpha,
  type MotionFrame,
} from "./motion-kit.js";
import { drawVectorIcon } from "./icon-renderer.js";
import {
  evaluateMotionExpr,
  interpolateTemplateString,
  resolveBoolExpr,
  resolveNumberExpr,
  resolveStringOrColorExpr,
} from "./custom-motion-expr.js";

/**
 * Track A1: Declarative Canvas primitives renderer (`motion-spec.json`, `trustLevel: "data"`).
 * Renders purely from validated JSON + safe expression AST without arbitrary JS execution.
 */

export interface DeclarativeCardBounds {
  id: string;
  template: string;
  title: string;
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function parseDeclarativeMotionSpec(raw: unknown): DeclarativeMotionSpec {
  const data = typeof raw === "string" ? (JSON.parse(raw) as unknown) : raw;
  return DeclarativeMotionSpecSchema.parse(data);
}

function buildInitialScope(
  spec: DeclarativeMotionSpec,
  card: MotionCardItem,
  state: { progress: number; elapsedSec: number; durationSec: number; scale: number; portrait: boolean },
  theme: ThemeTokens,
  logicalW: number,
  logicalH: number,
): Record<string, unknown> {
  const effectiveTheme: ThemeTokens = card.accentColor
    ? { ...theme, accent: card.accentColor }
    : theme;
  const items = card.items ?? [];
  return {
    progress: clamp01(state.progress),
    elapsedSec: Math.max(0, state.elapsedSec),
    durationSec: Math.max(0.01, state.durationSec),
    scale: state.scale,
    s: state.scale,
    portrait: state.portrait,
    width: logicalW,
    height: logicalH,
    padding: spec.padding,
    card,
    params: card.params ?? {},
    theme: effectiveTheme,
    items,
    count: items.length,
  };
}

export function measureDeclarativeMotionCard(
  f: MotionFrame,
  spec: DeclarativeMotionSpec,
  card: MotionCardItem,
  state: { progress: number; elapsedSec: number; durationSec: number },
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): { x: number; y: number; width: number; height: number; logicalW: number; logicalH: number; drawScale: number } {
  const scale = f.portrait ? Math.min(f.width / 1920, f.height / 1080) * f.cardScale : f.s;
  const dimScope = buildInitialScope(
    spec,
    card,
    { ...state, scale, portrait: f.portrait },
    theme,
    680,
    340,
  );
  const logicalW = Math.max(60, resolveNumberExpr(spec.width, dimScope, 680));
  const logicalH = Math.max(40, resolveNumberExpr(spec.height, { ...dimScope, width: logicalW }, 340));

  const maxW = scaledWidthCap(f, 0.92);
  const cardW = Math.max(40, Math.round(Math.min(maxW, logicalW * scale)));
  const drawScale = cardW / logicalW;
  const cardH = Math.max(32, Math.round(logicalH * drawScale));
  const [x, y] = resolveCardBox(f, card.anchor, cardW, cardH);
  return { x, y, width: cardW, height: cardH, logicalW, logicalH, drawScale };
}

function drawNodes(
  ctx: CanvasRenderingContext2D,
  nodes: readonly DeclarativeMotionNode[],
  scope: Record<string, unknown>,
  theme: ThemeTokens,
  logicalW: number,
  logicalH: number,
  depth = 0,
): void {
  if (depth > 16) return;
  for (const node of nodes) {
    if (node.when !== undefined && !resolveBoolExpr(node.when, scope, true)) {
      continue;
    }

    const nodeAlpha = node.opacity !== undefined ? clamp01(resolveNumberExpr(node.opacity, scope, 1)) : 1;
    if (nodeAlpha <= 0.005) continue;

    switch (node.type) {
      case "box": {
        const x = resolveNumberExpr(node.x, scope, 0);
        const y = resolveNumberExpr(node.y, scope, 0);
        const w = resolveNumberExpr(node.width, scope, logicalW - x);
        const h = resolveNumberExpr(node.height, scope, logicalH - y);
        const r = resolveNumberExpr(node.radius, scope, theme.radius);
        const fill = resolveStringOrColorExpr(node.fill, scope, theme.surface);
        const fillOpacity = clamp01(resolveNumberExpr(node.fillOpacity, scope, 1));
        const stroke = node.stroke ? resolveStringOrColorExpr(node.stroke, scope, theme.hairline) : theme.hairline;
        const strokeWidth = resolveNumberExpr(node.strokeWidth, scope, theme.borderWidth);
        const strokeOpacity = clamp01(resolveNumberExpr(node.strokeOpacity, scope, 1));

        ctx.save();
        ctx.globalAlpha *= nodeAlpha;
        if (node.shadow && theme.shadowBlur > 0) {
          ctx.shadowColor = theme.shadow;
          ctx.shadowBlur = theme.shadowBlur;
          ctx.shadowOffsetY = theme.mode === "light" ? 8 : 0;
        }
        roundedRect(ctx, x, y, Math.max(0, w), Math.max(0, h), Math.max(0, r));
        if (fillOpacity > 0.001) {
          ctx.fillStyle = fillOpacity < 0.999 ? withAlpha(fill, fillOpacity) : fill;
          ctx.fill();
        }
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        if (strokeWidth > 0 && strokeOpacity > 0.001) {
          ctx.strokeStyle = strokeOpacity < 0.999 ? withAlpha(stroke, strokeOpacity) : stroke;
          ctx.lineWidth = strokeWidth;
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case "rect": {
        const x = resolveNumberExpr(node.x, scope, 0);
        const y = resolveNumberExpr(node.y, scope, 0);
        const w = Math.max(0, resolveNumberExpr(node.width, scope, 0));
        const h = Math.max(0, resolveNumberExpr(node.height, scope, 0));
        const r = Math.max(0, resolveNumberExpr(node.radius, scope, 0));
        const fill = node.fill ? resolveStringOrColorExpr(node.fill, scope, theme.accent) : "";
        const fillOpacity = clamp01(resolveNumberExpr(node.fillOpacity, scope, 1));
        const stroke = node.stroke ? resolveStringOrColorExpr(node.stroke, scope, "") : "";
        const strokeWidth = resolveNumberExpr(node.strokeWidth, scope, 0);

        ctx.save();
        ctx.globalAlpha *= nodeAlpha;
        roundedRect(ctx, x, y, w, h, r);
        if (fill && fillOpacity > 0.001) {
          ctx.fillStyle = fillOpacity < 0.999 ? withAlpha(fill, fillOpacity) : fill;
          ctx.fill();
        }
        if (stroke && strokeWidth > 0) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = strokeWidth;
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case "circle": {
        const cx = resolveNumberExpr(node.cx, scope, 0);
        const cy = resolveNumberExpr(node.cy, scope, 0);
        const r = Math.max(0, resolveNumberExpr(node.r, scope, 0));
        const fill = node.fill ? resolveStringOrColorExpr(node.fill, scope, "") : "";
        const fillOpacity = clamp01(resolveNumberExpr(node.fillOpacity, scope, 1));
        const stroke = node.stroke ? resolveStringOrColorExpr(node.stroke, scope, "") : "";
        const strokeWidth = resolveNumberExpr(node.strokeWidth, scope, 0);

        ctx.save();
        ctx.globalAlpha *= nodeAlpha;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        if (fill && fillOpacity > 0.001) {
          ctx.fillStyle = fillOpacity < 0.999 ? withAlpha(fill, fillOpacity) : fill;
          ctx.fill();
        }
        if (stroke && strokeWidth > 0) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = strokeWidth;
          ctx.stroke();
        }
        ctx.restore();
        break;
      }

      case "line": {
        const x1 = resolveNumberExpr(node.x1, scope, 0);
        const y1 = resolveNumberExpr(node.y1, scope, 0);
        const x2 = resolveNumberExpr(node.x2, scope, 0);
        const y2 = resolveNumberExpr(node.y2, scope, 0);
        const stroke = resolveStringOrColorExpr(node.stroke, scope, theme.hairline);
        const strokeWidth = Math.max(0.5, resolveNumberExpr(node.strokeWidth, scope, 2));

        ctx.save();
        ctx.globalAlpha *= nodeAlpha;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = strokeWidth;
        if (node.lineCap) ctx.lineCap = node.lineCap;
        if (node.dash && node.dash.length > 0 && typeof ctx.setLineDash === "function") {
          ctx.setLineDash(node.dash);
        }
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
        break;
      }

      case "path": {
        const x = resolveNumberExpr(node.x, scope, 0);
        const y = resolveNumberExpr(node.y, scope, 0);
        const pathScale = resolveNumberExpr(node.scale, scope, 1);
        const dStr = interpolateTemplateString(node.d, scope);
        const fill = node.fill ? resolveStringOrColorExpr(node.fill, scope, "") : "";
        const stroke = node.stroke ? resolveStringOrColorExpr(node.stroke, scope, "") : "";
        const strokeWidth = resolveNumberExpr(node.strokeWidth, scope, 2);

        if (typeof Path2D === "function" && dStr.trim()) {
          ctx.save();
          ctx.globalAlpha *= nodeAlpha;
          ctx.translate(x, y);
          if (pathScale !== 1) ctx.scale(pathScale, pathScale);
          const path = new Path2D(dStr);
          if (fill) {
            ctx.fillStyle = fill;
            ctx.fill(path);
          }
          if (stroke && strokeWidth > 0) {
            ctx.strokeStyle = stroke;
            ctx.lineWidth = strokeWidth;
            ctx.stroke(path);
          }
          ctx.restore();
        }
        break;
      }

      case "text": {
        const x = resolveNumberExpr(node.x, scope, 0);
        const y = resolveNumberExpr(node.y, scope, 0);
        const text = interpolateTemplateString(node.content, scope);
        const fontSize = Math.max(8, resolveNumberExpr(node.fontSize, scope, 16));
        const fontWeight = resolveNumberExpr(node.fontWeight, scope, 500);
        const family =
          node.fontFamily === "mono"
            ? theme.fontMono
            : node.fontFamily === "serif"
              ? theme.fontSerif
              : theme.fontSans;
        const color = resolveStringOrColorExpr(node.color, scope, theme.text);
        const fillOpacity = clamp01(resolveNumberExpr(node.fillOpacity, scope, 1));
        const maxWidth =
          node.maxWidth !== undefined ? Math.max(10, resolveNumberExpr(node.maxWidth, scope, logicalW)) : undefined;

        ctx.save();
        ctx.globalAlpha *= nodeAlpha;
        setFont(ctx, Math.round(fontWeight), fontSize, family);
        ctx.fillStyle = fillOpacity < 0.999 ? withAlpha(color, fillOpacity) : color;
        ctx.textAlign = node.align ?? "left";
        ctx.textBaseline = node.baseline ?? "top";
        if (maxWidth !== undefined) {
          ctx.fillText(text, x, y, maxWidth);
        } else {
          ctx.fillText(text, x, y);
        }
        ctx.restore();
        break;
      }

      case "icon": {
        const iconSpec = interpolateTemplateString(node.icon, scope);
        const x = resolveNumberExpr(node.x, scope, 0);
        const y = resolveNumberExpr(node.y, scope, 0);
        const size = Math.max(6, resolveNumberExpr(node.size, scope, 24));
        const color = resolveStringOrColorExpr(node.color, scope, theme.accent);
        const strokeWidth = resolveNumberExpr(node.strokeWidth, scope, 2);
        const drawProgress = clamp01(resolveNumberExpr(node.drawProgress, scope, 1));

        ctx.save();
        ctx.globalAlpha *= nodeAlpha;
        drawVectorIcon(ctx, iconSpec, x, y, size, { color, strokeWidth, drawProgress });
        ctx.restore();
        break;
      }

      case "group": {
        const gx = resolveNumberExpr(node.x, scope, 0);
        const gy = resolveNumberExpr(node.y, scope, 0);
        const gScale = resolveNumberExpr(node.scale, scope, 1);
        ctx.save();
        ctx.globalAlpha *= nodeAlpha;
        ctx.translate(gx, gy);
        if (gScale !== 1) ctx.scale(gScale, gScale);
        drawNodes(ctx, node.children, scope, theme, logicalW, logicalH, depth + 1);
        ctx.restore();
        break;
      }

      case "repeat": {
        const sourceExpr = (node.from ?? "items").trim();
        let listVal: unknown;
        try {
          listVal = evaluateMotionExpr(sourceExpr, scope);
        } catch {
          listVal = scope.items;
        }
        const arr = Array.isArray(listVal) ? listVal : [];
        const asName = node.as?.trim() || "item";
        const idxName = node.indexAs?.trim() || "index";
        const startX = resolveNumberExpr(node.startX, scope, 0);
        const startY = resolveNumberExpr(node.startY, scope, 0);
        const stepX = resolveNumberExpr(node.stepX, scope, 0);
        const stepY = resolveNumberExpr(node.stepY, scope, 0);

        for (let idx = 0; idx < arr.length && idx < 128; idx++) {
          const item = arr[idx];
          const ox = startX + stepX * idx;
          const oy = startY + stepY * idx;
          const itemScope: Record<string, unknown> = {
            ...scope,
            [asName]: item,
            [idxName]: idx,
            item,
            index: idx,
            count: arr.length,
            offsetX: ox,
            offsetY: oy,
          };
          ctx.save();
          ctx.globalAlpha *= nodeAlpha;
          ctx.translate(ox, oy);
          drawNodes(ctx, node.children, itemScope, theme, logicalW, logicalH, depth + 1);
          ctx.restore();
        }
        break;
      }
    }
  }
}

export function renderDeclarativeMotionCard(
  f: MotionFrame,
  spec: DeclarativeMotionSpec,
  card: MotionCardItem,
  state: { progress: number; elapsedSec: number; durationSec: number },
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): DeclarativeCardBounds {
  const { ctx } = f;
  const effectiveTheme: ThemeTokens = card.accentColor ? { ...theme, accent: card.accentColor } : theme;
  const box = measureDeclarativeMotionCard(f, spec, card, state, effectiveTheme);

  const unitFrame: MotionFrame = {
    ...f,
    s: 1,
    baseS: 1,
    width: box.logicalW,
    height: box.logicalH,
    theme: effectiveTheme,
  };

  ctx.save();
  ctx.translate(box.x, box.y);
  ctx.scale(box.drawScale, box.drawScale);

  if (spec.background === "card") {
    drawCardSurface(unitFrame, 0, 0, box.logicalW, box.logicalH, {
      stroke: spec.stroke ? withAlpha(spec.stroke, 0.55) : withAlpha(effectiveTheme.accent, 0.45),
      shadow: effectiveTheme.mode === "light",
    });
  } else if (spec.background === "glass") {
    drawCardSurface(unitFrame, 0, 0, box.logicalW, box.logicalH, {
      fill: withAlpha(effectiveTheme.surface, 0.72),
      stroke: spec.stroke ? withAlpha(spec.stroke, 0.4) : effectiveTheme.hairline,
      shadow: false,
    });
  }

  if (spec.clip) {
    roundedRect(ctx, 0, 0, box.logicalW, box.logicalH, effectiveTheme.radius);
    ctx.clip();
  }

  const scope = buildInitialScope(
    spec,
    card,
    { ...state, scale: box.drawScale, portrait: f.portrait },
    effectiveTheme,
    box.logicalW,
    box.logicalH,
  );
  drawNodes(ctx, spec.nodes, scope, effectiveTheme, box.logicalW, box.logicalH, 0);
  ctx.restore();

  return {
    id: card.id,
    template: card.template,
    title: card.title,
    anchor: card.anchor,
    x: box.x,
    y: box.y,
    width: box.width,
    height: box.height,
  };
}
