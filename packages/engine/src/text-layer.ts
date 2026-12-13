import type { AnchorContext, CaptionCue, TextClip, ThemeTokens } from "@mappie/schema";
import { DEFAULT_THEME_TOKENS } from "@mappie/schema";
import { evaluateMediaMotion, type RectBox } from "./media-motion.js";
import { wrapText } from "./motion-kit.js";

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
  const linePx = clip.lineHeight * fontPx;
  // Missing in older WebKit, where glyphs are placed one by one instead.
  const nativeSpacing: boolean = typeof ctx.letterSpacing === "string";

  ctx.save();
  ctx.font = `${clip.italic ? "italic " : ""}${clip.fontWeight} ${fontPx}px ${resolveFontStack(clip.fontFamily, theme)}`;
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
  const wrapLimit = clip.maxWidth ? clip.maxWidth * width + (nativeSpacing ? spacing : 0) : Infinity;
  const lines = wrapText(ctx, clip.text, wrapLimit).map((l) => ({ text: l.text, width: widthOf(l.text) }));
  const blockW = Math.max(1, ...lines.map((l) => l.width));
  const blockH = lines.length * linePx;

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

  const strokePx = clip.strokeWidth * unit;
  if (pose.wipe && pose.wipe.frac < 0.999) {
    // Room for stroke, shadow and glyphs that overhang their line box.
    const pad = strokePx + fontPx * 0.4 + (clip.shadowBlur + Math.max(Math.abs(clip.shadowX), Math.abs(clip.shadowY))) * unit;
    const w = blockW + pad * 2;
    const h = blockH + pad * 2;
    const f = pose.wipe.frac;
    ctx.beginPath();
    if (pose.wipe.side === "left") ctx.rect(-w / 2, -h / 2, w * f, h);
    else if (pose.wipe.side === "right") ctx.rect(-w / 2 + w * (1 - f), -h / 2, w * f, h);
    else ctx.rect(-w / 2, -h / 2 + h * (1 - f), w, h * f);
    ctx.clip();
  }
  if (pose.blurPx > 0.05 && "filter" in ctx) ctx.filter = `blur(${(pose.blurPx * unit).toFixed(2)}px)`;

  const eachLine = (draw: (text: string, x: number, y: number) => void) => {
    lines.forEach((line, i) => {
      let x = -blockW / 2 + (blockW - line.width) * alignFrac;
      const y = -blockH / 2 + linePx * (i + 0.5);
      if (nativeSpacing || spacing === 0) {
        draw(line.text, x, y);
        return;
      }
      for (const glyph of line.text) {
        draw(glyph, x, y);
        x += ctx.measureText(glyph).width + spacing;
      }
    });
  };
  const castShadow = clip.shadowBlur > 0 || clip.shadowX !== 0 || clip.shadowY !== 0;
  if (castShadow) {
    // Canvas shadows ignore the transform, so apply its scale by hand.
    ctx.shadowColor = clip.shadowColor;
    ctx.shadowBlur = clip.shadowBlur * unit * scale;
    ctx.shadowOffsetX = clip.shadowX * unit * scale;
    ctx.shadowOffsetY = clip.shadowY * unit * scale;
  }
  if (strokePx > 0) {
    ctx.strokeStyle = resolveColor(clip.strokeColor, theme);
    // Half of a stroke is hidden under the fill.
    ctx.lineWidth = strokePx * 2;
    eachLine((text, x, y) => ctx.strokeText(text, x, y));
    ctx.shadowColor = "transparent";
  }
  ctx.fillStyle = resolveColor(clip.color, theme);
  eachLine((text, x, y) => ctx.fillText(text, x, y));
  ctx.restore();

  const cos = Math.abs(Math.cos(rotRad));
  const sin = Math.abs(Math.sin(rotRad));
  const w = blockW * scale;
  const h = blockH * scale;
  const boundsW = w * cos + h * sin;
  const boundsH = w * sin + h * cos;
  return {
    id: clip.id,
    text: clip.text,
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
