import type { AnchorContext, CaptionCue, TextClip, ThemeTokens } from "@mappie/schema";
import { DEFAULT_THEME_TOKENS } from "@mappie/schema";
import { evaluateMediaMotion, type RectBox } from "./media-motion.js";
import { roundedRect, wrapText } from "./motion-kit.js";

export interface ActiveTextClip {
  clip: TextClip;
  elapsedSec: number;
  durationSec: number;
  clipStartSec: number;
  sceneDurationSec: number;
  captions: readonly CaptionCue[];
  leadSec: number;
  anchorCtx?: AnchorContext;
}

export interface RenderedTextBounds extends RectBox {
  id: string;
  text: string;
  lines: string[];
  opacity: number;
  warning?: { code: string; message: string };
}

const CJK_FALLBACK = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;
/** Latin, digits and CJK, so a family differs from the generic fallback in at least one width. */
const FONT_PROBE = "mmmWWlliI0123&@国";

const THEME_FONTS: Record<string, "fontSans" | "fontSerif" | "fontMono" | "fontDisplay"> = {
  "theme-sans": "fontSans",
  "theme-serif": "fontSerif",
  "theme-mono": "fontMono",
  "theme-display": "fontDisplay",
};

const availableFonts = new Set<string>();

/** Whether `family` is installed or loaded. Only hits are cached: a font can arrive later. */
export function isFontAvailable(ctx: CanvasRenderingContext2D, family: string): boolean {
  if (THEME_FONTS[family] || availableFonts.has(family)) return true;
  ctx.save();
  ctx.letterSpacing = "0px";
  const width = (font: string) => {
    ctx.font = `72px ${font}`;
    return ctx.measureText(FONT_PROBE).width;
  };
  const quoted = quoteFamily(family);
  const found = ["monospace", "serif", "sans-serif"].some(
    (generic) => Math.abs(width(`${quoted}, ${generic}`) - width(generic)) > 0.01,
  );
  ctx.restore();
  if (found) availableFonts.add(family);
  return found;
}

function quoteFamily(family: string): string {
  return `"${family.replace(/["\\]/g, "")}"`;
}

function resolveFontStack(family: string, theme: ThemeTokens): string {
  const themeKey = THEME_FONTS[family];
  return themeKey ? theme[themeKey] : `${quoteFamily(family)}, ${CJK_FALLBACK}`;
}

function resolveColor(color: string, theme: ThemeTokens): string {
  if (color === "theme-text") return theme.text;
  if (color === "theme-accent") return theme.accent;
  return color;
}

/**
 * Draw free-form text at an exact position, with its own font, letter spacing, stroke and shadow.
 * Sizes are px on a frame whose short edge is 1080, so 16:9 and 9:16 read the same.
 */
export function drawTextClip(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  active: ActiveTextClip,
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): RenderedTextBounds | null {
  const { clip } = active;
  if (!clip.text.trim()) return null;

  const unit = Math.min(width, height) / 1080;
  const fontPx = clip.fontSize * unit;
  const spacing = clip.letterSpacing * fontPx;
  // Missing in older WebKit, where glyphs are placed one by one instead.
  const nativeSpacing: boolean = typeof ctx.letterSpacing === "string";

  ctx.save();
  const family = resolveFontStack(clip.fontFamily, theme);
  const font = (weight: number, size: number) => `${clip.italic ? "italic " : ""}${weight} ${size}px ${family}`;
  ctx.font = font(clip.fontWeight, fontPx);
  if (nativeSpacing) ctx.letterSpacing = `${spacing}px`;
  // Sub-pixel glyph placement: without it slow scaling and drifting visibly jitters.
  if ("textRendering" in ctx) ctx.textRendering = "geometricPrecision";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";

  // Spacing is also added after the last glyph; drop it so centred text is truly centred.
  const widthOf = (line: string) => {
    const glyphs = [...line].length;
    if (glyphs === 0) return 0;
    return ctx.measureText(line).width + (nativeSpacing ? -spacing : spacing * (glyphs - 1));
  };
  // Wrap the whole sentence so line breaks never follow a color change alone.
  // wrapText returns UTF-16 offsets, matching the offsets used by String.slice.
  let offset = 0;
  const spans = (clip.spans ?? [clip]).map((span) => {
    const start = offset;
    offset += span.text.length;
    const size = (span.fontSize ?? clip.fontSize) * unit;
    return {
      start, end: offset, size,
      font: font(span.fontWeight ?? clip.fontWeight, size),
      fill: resolveColor(span.color ?? clip.color, theme),
      stroke: resolveColor(span.strokeColor ?? clip.strokeColor, theme),
      strokePx: (span.strokeWidth ?? clip.strokeWidth) * unit,
    };
  });
  const layoutLine = (text: string, start: number) => {
    const end = start + text.length;
    let advance = 0;
    let maxSize = 0;
    const runs = [];
    for (const span of spans) {
      if (span.start >= end) break;
      if (span.end <= start || span.start === span.end) continue;
      const part = text.slice(Math.max(0, span.start - start), span.end - start);
      ctx.font = span.font;
      runs.push({ span, text: part, x: advance });
      advance += widthOf(part) + spacing;
      maxSize = Math.max(maxSize, span.size);
    }
    return { text, runs, width: runs.length ? advance - spacing : 0, height: (maxSize || fontPx) * clip.lineHeight };
  };
  const wrapLimit = clip.maxWidth ? clip.maxWidth * width + (!clip.spans && nativeSpacing ? spacing : 0) : Infinity;
  const lines = wrapText(ctx, clip.text, wrapLimit, Infinity,
    clip.spans ? (text, start) => layoutLine(text, start).width : undefined,
  ).map((l) => layoutLine(l.text, l.start));
  const blockW = Math.max(1, ...lines.map((l) => l.width));
  const blockH = lines.reduce((sum, l) => sum + l.height, 0);
  const box = clip.box;
  const border = box?.borderColor ? (box.borderWidth ?? 1) * unit : 0;
  const paintedW = blockW + (box ? 2 * (box.paddingX ?? 16) * unit + border : 0);
  const paintedH = blockH + (box ? 2 * (box.paddingY ?? 8) * unit + border : 0);

  const alignFrac = clip.align === "left" ? 0 : clip.align === "right" ? 1 : 0.5;
  const valignFrac = clip.valign === "top" ? 0 : clip.valign === "bottom" ? 1 : 0.5;
  const pose = evaluateMediaMotion({
    elapsedSec: active.elapsedSec,
    durationSec: active.durationSec,
    baseRect: {
      x: clip.x * width - blockW * alignFrac,
      y: clip.y * height - blockH * valignFrac,
      width: blockW,
      height: blockH,
    },
    canvasW: width,
    canvasH: height,
    isFullscreen: false,
    baseOpacity: clip.opacity,
    fadeSec: clip.fadeSec,
    enter: clip.enter,
    exit: clip.exit,
    motion: clip.motion,
    keyframes: clip.keyframes,
    baseBlurPx: clip.blurPx,
    clipStartSec: active.clipStartSec,
    sceneDurationSec: active.sceneDurationSec,
    captions: active.captions,
    leadSec: active.leadSec,
    anchorCtx: active.anchorCtx,
  });
  if (pose.opacity <= 0.01) {
    ctx.restore();
    return null;
  }

  // Ken Burns and pan move a picture inside its frame; text has no frame, so the whole block moves.
  const scale = (pose.width / blockW) * pose.innerScale;
  const rotRad = pose.rotRad + (clip.rotationDeg * Math.PI) / 180;
  const cx = pose.cx + pose.innerPanX * width;
  const cy = pose.cy + pose.innerPanY * height;

  ctx.globalAlpha *= pose.opacity;
  ctx.translate(cx, cy);
  ctx.rotate(rotRad);
  ctx.scale(scale, scale);

  if (pose.wipe && pose.wipe.frac < 0.999) {
    // Room for stroke, shadow and glyphs that overhang their line box.
    const pad = Math.max(...spans.map((s) => s.strokePx + s.size * 0.4))
      + (clip.shadowBlur + Math.max(Math.abs(clip.shadowX), Math.abs(clip.shadowY))) * unit;
    const w = paintedW + pad * 2;
    const h = paintedH + pad * 2;
    const f = pose.wipe.frac;
    ctx.beginPath();
    if (pose.wipe.side === "left") ctx.rect(-w / 2, -h / 2, w * f, h);
    else if (pose.wipe.side === "right") ctx.rect(-w / 2 + w * (1 - f), -h / 2, w * f, h);
    else ctx.rect(-w / 2, -h / 2 + h * (1 - f), w, h * f);
    ctx.clip();
  }
  if (pose.blurPx > 0.05 && "filter" in ctx) ctx.filter = `blur(${(pose.blurPx * unit).toFixed(2)}px)`;

  if (box) {
    const w = paintedW - border;
    const h = paintedH - border;
    roundedRect(ctx, -w / 2, -h / 2, w, h, (box.radius ?? 0) * unit);
    ctx.fillStyle = resolveColor(box.color, theme);
    ctx.fill();
    if (box.borderColor && border > 0) {
      ctx.lineWidth = border;
      ctx.strokeStyle = resolveColor(box.borderColor, theme);
      ctx.stroke();
    }
  }
  const castShadow = clip.shadowBlur > 0 || clip.shadowX !== 0 || clip.shadowY !== 0;
  if (castShadow) {
    // Canvas shadows ignore the transform, so apply its scale by hand.
    ctx.shadowColor = clip.shadowColor;
    ctx.shadowBlur = clip.shadowBlur * unit * scale;
    ctx.shadowOffsetX = clip.shadowX * unit * scale;
    ctx.shadowOffsetY = clip.shadowY * unit * scale;
  }
  // Stroke every run first so thick outlines never cover neighboring letters.
  const paint = (stroke: boolean) => {
    let top = -blockH / 2;
    for (const line of lines) {
      const left = -blockW / 2 + (blockW - line.width) * alignFrac;
      const y = top + line.height / 2;
      top += line.height;
      for (const { span, text, x } of line.runs) {
        if (stroke && !span.strokePx) continue;
        ctx.font = span.font;
        if (castShadow) ctx.shadowColor = !stroke && span.strokePx ? "transparent" : clip.shadowColor;
        if (stroke) {
          ctx.strokeStyle = span.stroke;
          ctx.lineWidth = span.strokePx * 2;
        } else {
          ctx.fillStyle = span.fill;
        }
        const method = stroke ? "strokeText" : "fillText";
        let pen = left + x;
        if (nativeSpacing || !spacing) ctx[method](text, pen, y);
        else for (const glyph of text) {
          ctx[method](glyph, pen, y);
          pen += ctx.measureText(glyph).width + spacing;
        }
      }
    }
  };
  if (spans.some((span) => span.strokePx > 0)) paint(true);
  paint(false);
  ctx.restore();

  const cos = Math.abs(Math.cos(rotRad));
  const sin = Math.abs(Math.sin(rotRad));
  const w = paintedW * scale;
  const h = paintedH * scale;
  const boundsW = w * cos + h * sin;
  const boundsH = w * sin + h * cos;
  return {
    id: clip.id,
    text: clip.text,
    lines: lines.map((line) => line.text),
    x: cx - boundsW / 2,
    y: cy - boundsH / 2,
    width: boundsW,
    height: boundsH,
    opacity: pose.opacity,
    ...(isFontAvailable(ctx, clip.fontFamily)
      ? {}
      : { warning: { code: "font-missing", message: `字体「${clip.fontFamily}」未安装，已用默认字体代替` } }),
  };
}
