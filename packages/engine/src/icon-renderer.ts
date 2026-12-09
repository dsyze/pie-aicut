import {
  DEFAULT_THEME_TOKENS,
  getIconById,
  parseInlineSvgSpec,
  type IconSticker,
  type IconStyle,
  type ThemeTokens,
} from "@mappie/schema";
import { easeOutCubic, roundedRect, setFont, withAlpha } from "./motion-kit.js";

export interface ActiveIconSticker {
  sticker: IconSticker;
  progress: number;
  opacity: number;
  elapsedSec: number;
  durationSec: number;
}

export interface RenderedIconStickerBounds {
  id: string;
  icon: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  opacity: number;
}

interface ResolvedIconGeometry {
  paths: Path2D[];
  style: IconStyle;
  vbX: number;
  vbY: number;
  vbW: number;
  vbH: number;
}

const geometryCache = new Map<string, ResolvedIconGeometry | null>();

function resolveIconGeometry(iconSpec: string | undefined | null): ResolvedIconGeometry | null {
  if (!iconSpec) return null;
  const key = iconSpec.trim();
  if (!key) return null;
  if (geometryCache.has(key)) return geometryCache.get(key) ?? null;

  const builtIn = getIconById(key);
  if (builtIn) {
    const geom: ResolvedIconGeometry = {
      paths: builtIn.paths.map((d) => new Path2D(d)),
      style: builtIn.style,
      vbX: 0,
      vbY: 0,
      vbW: 24,
      vbH: 24,
    };
    geometryCache.set(key, geom);
    return geom;
  }

  const inline = parseInlineSvgSpec(key);
  if (inline) {
    const geom: ResolvedIconGeometry = {
      paths: inline.paths.map((d) => new Path2D(d)),
      style: inline.style,
      vbX: inline.viewBox[0],
      vbY: inline.viewBox[1],
      vbW: inline.viewBox[2],
      vbH: inline.viewBox[3],
    };
    if (geometryCache.size < 2048) geometryCache.set(key, geom);
    return geom;
  }

  if (geometryCache.size < 2048) geometryCache.set(key, null);
  return null;
}

export interface DrawVectorIconOptions {
  color: string;
  strokeWidth?: number;
  /** 0..1 stroke reveal progress for stroke icons (1 = fully drawn). */
  drawProgress?: number;
}

/**
 * Synchronously render a catalog icon (or inline SVG/path) centered in the box
 * `[x, y, size, size]` onto a Canvas2D context using cached Path2D geometry.
 * Returns true if the icon resolved and drew.
 */
export function drawVectorIcon(
  ctx: CanvasRenderingContext2D,
  iconSpec: string | undefined | null,
  x: number,
  y: number,
  size: number,
  opts: DrawVectorIconOptions,
): boolean {
  const geom = resolveIconGeometry(iconSpec);
  if (!geom || size <= 0) return false;

  const scale = size / Math.max(geom.vbW, geom.vbH);
  const drawProg = Math.max(0, Math.min(1, opts.drawProgress ?? 1));

  ctx.save();
  ctx.translate(x + (size - geom.vbW * scale) * 0.5, y + (size - geom.vbH * scale) * 0.5);
  ctx.scale(scale, scale);
  if (geom.vbX !== 0 || geom.vbY !== 0) {
    ctx.translate(-geom.vbX, -geom.vbY);
  }

  if (geom.style === "fill") {
    ctx.fillStyle = opts.color;
    for (const p of geom.paths) {
      ctx.fill(p);
    }
  } else {
    ctx.strokeStyle = opts.color;
    ctx.lineWidth = opts.strokeWidth ?? 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (drawProg < 0.999) {
      // Approximate total path length in 24x24 viewBox units for smooth stroke reveal
      const approxLen = 72;
      ctx.setLineDash([approxLen * drawProg, approxLen]);
    }
    for (const p of geom.paths) {
      ctx.stroke(p);
    }
  }

  ctx.restore();
  return true;
}

function resolveBgColor(raw: string | undefined, theme: ThemeTokens): string {
  if (!raw || raw === "theme-surface") return theme.surface;
  if (raw === "theme-accent") return theme.accent;
  if (raw === "theme-chip") return theme.surfaceChip;
  return raw;
}

function easeOutBack(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

/**
 * Render one standalone SVG icon sticker on the canvas.
 */
export function renderSingleIconSticker(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  active: ActiveIconSticker,
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): RenderedIconStickerBounds | null {
  const shortEdge = Math.min(width, height);
  const scaleUnit = shortEdge / 1080;
  const s = active.sticker;
  const baseOpacity = active.opacity * (s.opacity ?? 1);
  if (baseOpacity <= 0.01) return null;

  const iconPx = Math.max(16, s.size * shortEdge);
  const hasBg = s.bgShape !== "none";
  const pad = hasBg ? iconPx * 0.32 : 0;
  const boxW = s.bgShape === "pill" ? iconPx + pad * 3.2 : iconPx + pad * 2;
  const boxH = iconPx + pad * 2;

  const cx = s.x * width;
  let cy = s.y * height;
  let animScale = 1;
  let animAlpha = 1;
  let drawProgress = 1;

  const anim = s.animation ?? "pop";
  const t = active.elapsedSec;
  if (anim === "pop") {
    const p = Math.min(1, t / 0.38);
    animScale = 0.55 + 0.45 * easeOutBack(p);
    animAlpha = easeOutCubic(Math.min(1, t / 0.2));
  } else if (anim === "fade") {
    animAlpha = easeOutCubic(Math.min(1, t / 0.35));
  } else if (anim === "draw") {
    drawProgress = easeOutCubic(Math.min(1, t / 0.65));
    animAlpha = easeOutCubic(Math.min(1, t / 0.15));
  } else if (anim === "float") {
    animAlpha = easeOutCubic(Math.min(1, t / 0.3));
    cy += Math.sin(t * 2.6) * Math.max(4, iconPx * 0.08);
  } else if (anim === "pulse") {
    animAlpha = easeOutCubic(Math.min(1, t / 0.25));
    animScale = 1 + 0.06 * Math.sin(t * 4.2);
  }

  const fgColor =
    s.color ??
    (hasBg && s.bgColor === "theme-accent" ? theme.onAccent : theme.accent);

  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, baseOpacity * animAlpha));
  ctx.translate(cx, cy);
  if (s.rotationDeg) ctx.rotate((s.rotationDeg * Math.PI) / 180);
  if (animScale !== 1) ctx.scale(animScale, animScale);

  if (hasBg) {
    const bgFill = resolveBgColor(s.bgColor, theme);
    ctx.save();
    ctx.shadowColor = theme.shadow;
    ctx.shadowBlur = Math.max(8, theme.shadowBlur * 0.5 * scaleUnit);
    ctx.shadowOffsetY = 4 * scaleUnit;
    ctx.fillStyle = bgFill;
    if (s.bgShape === "circle") {
      ctx.beginPath();
      ctx.arc(0, 0, boxW * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = withAlpha(fgColor, 0.38);
      ctx.lineWidth = Math.max(1.2, 1.8 * scaleUnit);
      ctx.stroke();
    } else {
      const radius = s.bgShape === "pill" ? boxH * 0.5 : Math.max(8, boxH * 0.22);
      roundedRect(ctx, -boxW * 0.5, -boxH * 0.5, boxW, boxH, radius);
      ctx.fill();
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = withAlpha(fgColor, 0.38);
      ctx.lineWidth = Math.max(1.2, 1.8 * scaleUnit);
      ctx.stroke();
    }
    ctx.restore();
  }

  const drawn = drawVectorIcon(ctx, s.icon, -iconPx * 0.5, -iconPx * 0.5, iconPx, {
    color: fgColor,
    strokeWidth: s.strokeWidth ?? 2,
    drawProgress,
  });

  let totalH = boxH;
  let totalW = boxW;
  if (s.label && s.label.trim().length > 0) {
    const labelText = s.label.trim();
    const fontPx = Math.max(14, Math.round(iconPx * 0.26));
    setFont(ctx, 600, fontPx, theme.fontSans);
    const textW = ctx.measureText(labelText).width;
    const pillPadX = Math.max(10, fontPx * 0.6);
    const pillH = Math.round(fontPx * 1.55);
    const pillW = textW + pillPadX * 2;
    const pillY = boxH * 0.5 + Math.max(6, fontPx * 0.35);

    roundedRect(ctx, -pillW * 0.5, pillY, pillW, pillH, pillH * 0.5);
    ctx.fillStyle = withAlpha(theme.surface, 0.9);
    ctx.fill();
    ctx.strokeStyle = theme.hairline;
    ctx.lineWidth = Math.max(1, scaleUnit);
    ctx.stroke();

    ctx.fillStyle = theme.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(labelText, 0, pillY + pillH * 0.5);

    totalW = Math.max(totalW, pillW);
    totalH = boxH * 0.5 + (pillY + pillH);
  }

  ctx.restore();

  if (!drawn) return null;
  return {
    id: s.id,
    icon: s.icon,
    label: s.label?.trim() || s.icon,
    x: cx - totalW * 0.5,
    y: cy - boxH * 0.5,
    width: totalW,
    height: totalH,
    opacity: baseOpacity,
  };
}

/**
 * Render standalone SVG icon stickers placed anywhere on the canvas.
 */
export function renderIconStickersLayer(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  stickers: readonly ActiveIconSticker[],
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): RenderedIconStickerBounds[] {
  if (stickers.length === 0) return [];
  const boundsList: RenderedIconStickerBounds[] = [];
  for (const active of stickers) {
    const b = renderSingleIconSticker(ctx, width, height, active, theme);
    if (b) boundsList.push(b);
  }
  return boundsList;
}
