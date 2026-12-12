import { DEFAULT_THEME_TOKENS, parseAssetUri, type EffectAnchor, type EffectItem, type ThemeTokens } from "@mappie/schema";
import { computeShakeOffset, computeZoomPunchScale, FRAME_BEAT_EFFECT_IDS, renderStrobe } from "./beat-effects.js";

/**
 * Pie AICut · Course Focus Kit — frame-level focus effects.
 *
 * Unlike ordinary post effects (which paint over the overlay), these SAMPLE the fully composited
 * frame (WebGPU map/canvas + 2D overlay) and re-project it, so they work identically on maps,
 * motion cards, code cards, screen recordings and real footage:
 *
 *  - `effect-focus-zoom`  Screen-Studio style smooth push-in onto a region, optional pan, auto ease-out.
 *  - `effect-magnifier`   Circular / rounded lens magnifying a point; optional "detail bubble" mode
 *                         (`lensX/lensY`) that shows the zoomed detail elsewhere with connector lines.
 *
 * All coordinates are normalized `[0..1]` frame coordinates so AI agents can target them straight
 * from `layout_dump` normBoxes or a rendered frame. Deterministic: pure function of time.
 */

export const FOCUS_EFFECT_IDS: ReadonlySet<string> = new Set([
  "effect-focus-zoom",
  "effect-magnifier",
  // Fast-cut beat effects that re-project the composite (see beat-effects.ts)
  ...FRAME_BEAT_EFFECT_IDS,
]);

export interface ActiveFocusEffect {
  item: EffectItem;
  id: string;
  /** Seconds since the effect window opened. */
  elapsedSec: number;
  /** Seconds until the effect window closes. */
  remainSec: number;
  /** Window length in seconds. */
  durationSec: number;
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

function effectId(asset: string): string {
  const parsed = parseAssetUri(asset);
  return (parsed?.id ?? asset).toLowerCase();
}

export function isFocusEffect(item: EffectItem): boolean {
  return item.enabled !== false && FOCUS_EFFECT_IDS.has(effectId(item.asset));
}

/**
 * Collect focus effects active at `localSec` inside a scene of `sceneDurationSec`.
 * Project-level effects (no window) and scene-level effects without `from/to` span the whole scene.
 */
export function collectActiveFocusEffects(
  effects: readonly EffectItem[],
  localSec: number,
  sceneDurationSec: number,
  resolveAnchor: (anchor: EffectAnchor) => number,
): ActiveFocusEffect[] {
  const out: ActiveFocusEffect[] = [];
  for (const item of effects) {
    if (!isFocusEffect(item)) continue;
    const from = item.from ? resolveAnchor(item.from) : 0;
    const to = item.to ? resolveAnchor(item.to) : sceneDurationSec;
    if (to <= from + 0.01) continue;
    if (localSec < from || localSec > to) continue;
    out.push({
      item,
      id: effectId(item.asset),
      elapsedSec: localSec - from,
      remainSec: to - localSec,
      durationSec: to - from,
    });
  }
  return out;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => clamp(v, 0, 1);
const easeInOutCubic = (t: number) => {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - (-2 * c + 2) ** 3 / 2;
};
const easeOutBack = (t: number) => {
  const c = clamp01(t);
  const k = 1.70158;
  return 1 + (k + 1) * (c - 1) ** 3 + k * (c - 1) ** 2;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function num(params: Record<string, unknown> | undefined, key: string): number | undefined {
  const v = params?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function str(params: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = params?.[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/* ------------------------------------------------------------------------------------------------
 * Pure geometry (unit-tested)
 * ---------------------------------------------------------------------------------------------- */

export interface ZoomViewport {
  /** Current zoom factor (1 = identity). */
  zoom: number;
  /** Source rectangle in pixels that fills the whole output frame. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/**
 * Focus-zoom viewport at a moment in its window: eases in over `easeSec`, optionally pans from
 * (x,y) to (toX,toY) while held, then eases back out. The source rect is clamped inside the frame
 * so the zoom never reveals empty borders.
 */
export function computeFocusZoomViewport(
  width: number,
  height: number,
  params: Record<string, unknown>,
  elapsedSec: number,
  remainSec: number,
  durationSec: number,
): ZoomViewport {
  const target = clamp(num(params, "zoom") ?? 1.8, 1, 4);
  const easeSec = clamp(num(params, "easeSec") ?? 0.6, 0.05, Math.max(0.05, durationSec / 2));
  const x0 = clamp01(num(params, "x") ?? 0.5);
  const y0 = clamp01(num(params, "y") ?? 0.5);
  const x1 = clamp01(num(params, "toX") ?? x0);
  const y1 = clamp01(num(params, "toY") ?? y0);

  const k = Math.min(easeInOutCubic(elapsedSec / easeSec), easeInOutCubic(remainSec / easeSec));
  const holdSpan = Math.max(0.001, durationSec - easeSec * 2);
  const pan = easeInOutCubic((elapsedSec - easeSec) / holdSpan);
  const fx = lerp(x0, x1, pan);
  const fy = lerp(y0, y1, pan);

  const zoom = 1 + (target - 1) * k;
  const sw = width / zoom;
  const sh = height / zoom;
  const cx = lerp(0.5, fx, k) * width;
  const cy = lerp(0.5, fy, k) * height;
  const sx = clamp(cx - sw / 2, 0, width - sw);
  const sy = clamp(cy - sh / 2, 0, height - sh);
  return { zoom, sx, sy, sw, sh };
}

export interface MagnifierGeometry {
  /** Lens center in pixels. */
  cx: number;
  cy: number;
  /** Lens radius in pixels (already includes the pop-in scale). */
  r: number;
  /** Sampled point in pixels (differs from lens center in detail-bubble mode). */
  px: number;
  py: number;
  zoom: number;
  /** Source square in pixels drawn into the lens. */
  sx: number;
  sy: number;
  ss: number;
  /** 0..1 visibility. */
  alpha: number;
  detailBubble: boolean;
}

export function computeMagnifierGeometry(
  width: number,
  height: number,
  params: Record<string, unknown>,
  elapsedSec: number,
  remainSec: number,
  durationSec: number,
): MagnifierGeometry {
  const minDim = Math.min(width, height);
  const zoom = clamp(num(params, "zoom") ?? 2, 1.1, 6);
  const radiusN = clamp(num(params, "radius") ?? 0.16, 0.04, 0.45);
  const x0 = clamp01(num(params, "x") ?? 0.5);
  const y0 = clamp01(num(params, "y") ?? 0.5);
  const x1 = clamp01(num(params, "toX") ?? x0);
  const y1 = clamp01(num(params, "toY") ?? y0);
  const lensX = num(params, "lensX");
  const lensY = num(params, "lensY");
  const detailBubble = lensX !== undefined && lensY !== undefined;

  const popIn = 0.35;
  const appear = easeOutBack(elapsedSec / popIn);
  const alpha = Math.min(clamp01(elapsedSec / 0.18), clamp01(remainSec / 0.25));
  const moveSpan = Math.max(0.3, durationSec - popIn - 0.45);
  const move = easeInOutCubic((elapsedSec - popIn) / moveSpan);

  const px = lerp(x0, x1, move) * width;
  const py = lerp(y0, y1, move) * height;
  const r = radiusN * minDim * (0.6 + 0.4 * appear);
  const cx = detailBubble ? clamp01(lensX!) * width : px;
  const cy = detailBubble ? clamp01(lensY!) * height : py;

  const ss = Math.min((2 * r) / zoom, width, height);
  const sx = clamp(px - ss / 2, 0, width - ss);
  const sy = clamp(py - ss / 2, 0, height - ss);
  return { cx, cy, r, px, py, zoom, sx, sy, ss, alpha, detailBubble };
}

/* ------------------------------------------------------------------------------------------------
 * Rendering
 * ---------------------------------------------------------------------------------------------- */

function lensPath(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, rounded: boolean): void {
  ctx.beginPath();
  if (!rounded) {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    return;
  }
  const rr = r * 0.28;
  const x = cx - r;
  const y = cy - r * 0.72;
  const w = r * 2;
  const h = r * 1.44;
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function copyCanvasInto(dst: AnyCanvas, src: CanvasImageSource, width: number, height: number): void {
  const dctx = dst.getContext("2d") as CanvasRenderingContext2D | null;
  if (!dctx) return;
  dctx.clearRect(0, 0, width, height);
  dctx.drawImage(src, 0, 0, width, height);
}

/**
 * Apply active focus effects onto `ctx` (the overlay). `scratch` must already contain the full
 * composite frame (base canvas + overlay) at `width×height`; it may be refreshed internally.
 * Order: focus-zoom (re-projects whole frame) → magnifiers (sample the zoomed frame).
 */
export function renderFocusEffects(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  items: readonly ActiveFocusEffect[],
  scratch: AnyCanvas,
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): void {
  if (items.length === 0) return;
  const s = Math.min(width / 1920, height / 1080) || 1;

  const zoomItem = items.find((it) => it.id === "effect-focus-zoom");
  const vp = zoomItem
    ? computeFocusZoomViewport(
        width,
        height,
        zoomItem.item.params ?? {},
        zoomItem.elapsedSec,
        zoomItem.remainSec,
        zoomItem.durationSec,
      )
    : { zoom: 1, sx: 0, sy: 0, sw: width, sh: height };

  // Beat punches multiply the focus zoom; shakes displace the whole re-projected frame.
  let punch = 1;
  let punchFx = 0.5;
  let punchFy = 0.5;
  let shakeX = 0;
  let shakeY = 0;
  let shakeRot = 0;
  for (const it of items) {
    const p = it.item.params ?? {};
    if (it.id === "effect-zoom-punch") {
      const z = computeZoomPunchScale(p, it.elapsedSec, it.remainSec);
      punch *= z;
      punchFx = clamp01(num(p, "x") ?? 0.5);
      punchFy = clamp01(num(p, "y") ?? 0.5);
    } else if (it.id === "effect-shake") {
      const o = computeShakeOffset(p, it.elapsedSec, it.durationSec);
      shakeX += o.x * s;
      shakeY += o.y * s;
      shakeRot += o.rotDeg;
    }
  }
  const hasShake = Math.abs(shakeX) > 0.05 || Math.abs(shakeY) > 0.05 || Math.abs(shakeRot) > 0.005;
  if (vp.zoom > 1.0005 || punch > 1.0005 || hasShake) {
    // Overscan hides the borders a shake would otherwise reveal.
    const overscan = hasShake ? 1 + (2 * Math.max(Math.abs(shakeX), Math.abs(shakeY))) / Math.min(width, height) + Math.abs(shakeRot) * 0.012 : 1;
    const total = vp.zoom * punch * overscan;
    const baseCx = vp.sx + vp.sw / 2;
    const baseCy = vp.sy + vp.sh / 2;
    const cxSrc = punch > 1.0005 ? baseCx + (punchFx * width - baseCx) * (1 - 1 / punch) : baseCx;
    const cySrc = punch > 1.0005 ? baseCy + (punchFy * height - baseCy) * (1 - 1 / punch) : baseCy;
    const sw = width / total;
    const sh = height / total;
    const sx = clamp(cxSrc - sw / 2, 0, width - sw);
    const sy = clamp(cySrc - sh / 2, 0, height - sh);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = theme.canvas;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    if (hasShake) {
      ctx.translate(width / 2 + shakeX, height / 2 + shakeY);
      ctx.rotate((shakeRot * Math.PI) / 180);
      ctx.translate(-width / 2, -height / 2);
    }
    ctx.drawImage(scratch as CanvasImageSource, sx, sy, sw, sh, 0, 0, width, height);
    ctx.restore();
    // Subsequent lenses sample the transformed frame.
    copyCanvasInto(scratch, ctx.canvas, width, height);
  }

  for (const it of items) {
    if (it.id !== "effect-magnifier") continue;
    const p = it.item.params ?? {};
    const g = computeMagnifierGeometry(width, height, p, it.elapsedSec, it.remainSec, it.durationSec);
    if (g.alpha <= 0.01 || g.r < 2) continue;
    const rounded = str(p, "shape") === "rounded";
    const ring = str(p, "borderColor") ?? "#ffffff";
    const label = str(p, "label");

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = g.alpha;

    // Detail bubble: source marker + connector lines toward the lens.
    if (g.detailBubble) {
      const sr = g.ss / 2;
      ctx.save();
      ctx.setLineDash([6 * s, 5 * s]);
      ctx.strokeStyle = ring;
      ctx.lineWidth = 2.5 * s;
      ctx.shadowColor = "rgba(0,0,0,0.45)";
      ctx.shadowBlur = 6 * s;
      lensPath(ctx, g.sx + sr, g.sy + sr, sr, rounded);
      ctx.stroke();
      ctx.setLineDash([]);
      const ang = Math.atan2(g.cy - (g.sy + sr), g.cx - (g.sx + sr));
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);
      ctx.globalAlpha = g.alpha * 0.75;
      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      for (const side of [1, -1]) {
        ctx.moveTo(g.sx + sr + nx * sr * side, g.sy + sr + ny * sr * side);
        ctx.lineTo(g.cx + nx * g.r * side, g.cy + ny * g.r * side);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Drop shadow body
    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.5)";
    ctx.shadowBlur = 34 * s;
    ctx.shadowOffsetY = 12 * s;
    lensPath(ctx, g.cx, g.cy, g.r, rounded);
    ctx.fillStyle = theme.canvas;
    ctx.fill();
    ctx.restore();

    // Magnified content
    ctx.save();
    lensPath(ctx, g.cx, g.cy, g.r, rounded);
    ctx.clip();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    const destH = rounded ? g.r * 1.44 : g.r * 2;
    const srcH = rounded ? g.ss * 0.72 : g.ss;
    const srcY = rounded ? clamp(g.py - srcH / 2, 0, height - srcH) : g.sy;
    ctx.drawImage(scratch as CanvasImageSource, g.sx, srcY, g.ss, srcH, g.cx - g.r, g.cy - destH / 2, g.r * 2, destH);
    // Glass highlight
    const hl = ctx.createLinearGradient(g.cx - g.r, g.cy - g.r, g.cx + g.r * 0.2, g.cy + g.r * 0.4);
    hl.addColorStop(0, "rgba(255,255,255,0.16)");
    hl.addColorStop(0.45, "rgba(255,255,255,0.03)");
    hl.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = hl;
    ctx.fillRect(g.cx - g.r, g.cy - g.r, g.r * 2, g.r * 2);
    // Inner vignette for depth
    const vg = ctx.createRadialGradient(g.cx, g.cy, g.r * 0.7, g.cx, g.cy, g.r);
    vg.addColorStop(0, "rgba(0,0,0,0)");
    vg.addColorStop(1, "rgba(0,0,0,0.22)");
    ctx.fillStyle = vg;
    ctx.fillRect(g.cx - g.r, g.cy - g.r, g.r * 2, g.r * 2);
    ctx.restore();

    // Rim: bright ring + dark hairline for contrast on any background
    lensPath(ctx, g.cx, g.cy, g.r, rounded);
    ctx.lineWidth = 5 * s;
    ctx.strokeStyle = ring;
    ctx.stroke();
    lensPath(ctx, g.cx, g.cy, g.r + 3 * s, rounded);
    ctx.lineWidth = 1.5 * s;
    ctx.strokeStyle = "rgba(0,0,0,0.45)";
    ctx.stroke();

    // Zoom factor chip + optional label
    const chip = `${g.zoom.toFixed(g.zoom % 1 === 0 ? 0 : 1)}×`;
    const fontPx = Math.round(20 * s);
    ctx.font = `700 ${fontPx}px ${theme.fontMono}`;
    const chipW = ctx.measureText(chip).width + 18 * s;
    const chipH = fontPx + 12 * s;
    const ang = -Math.PI / 4;
    const chipX = g.cx + Math.cos(ang) * g.r - chipW / 2;
    const chipY = g.cy + Math.sin(ang) * (rounded ? g.r * 0.72 : g.r) - chipH / 2;
    ctx.beginPath();
    ctx.roundRect(chipX, chipY, chipW, chipH, chipH / 2);
    ctx.fillStyle = ring;
    ctx.fill();
    ctx.fillStyle = "#111111";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(chip, chipX + chipW / 2, chipY + chipH / 2 + 1 * s);

    if (label) {
      const lp = Math.round(22 * s);
      ctx.font = `600 ${lp}px ${theme.fontSans}`;
      const lw = Math.min(width * 0.5, ctx.measureText(label).width + 28 * s);
      const lh = lp + 16 * s;
      const lx = clamp(g.cx - lw / 2, 8 * s, width - lw - 8 * s);
      const ly = g.cy + (rounded ? g.r * 0.72 : g.r) + 14 * s;
      ctx.beginPath();
      ctx.roundRect(lx, Math.min(ly, height - lh - 8 * s), lw, lh, Math.min(theme.radius, 12) * s);
      ctx.fillStyle = theme.surface;
      ctx.fill();
      ctx.strokeStyle = theme.hairline;
      ctx.lineWidth = Math.max(1, s);
      ctx.stroke();
      ctx.fillStyle = theme.text;
      ctx.fillText(label, lx + lw / 2, Math.min(ly, height - lh - 8 * s) + lh / 2, lw - 20 * s);
    }
    ctx.restore();
  }

  for (const it of items) {
    if (it.id === "effect-strobe") renderStrobe(ctx, width, height, it.item.params ?? {}, it.elapsedSec);
  }
}

/** Convenience for 2D-only contexts (asset previews): snapshot `ctx.canvas` then apply effects. */
export function applyFocusEffectsInPlace(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  items: readonly ActiveFocusEffect[],
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): void {
  if (items.length === 0) return;
  let scratch: AnyCanvas | null = null;
  if (typeof OffscreenCanvas !== "undefined") scratch = new OffscreenCanvas(width, height);
  else if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    scratch = c;
  }
  if (!scratch) return;
  copyCanvasInto(scratch, ctx.canvas, width, height);
  renderFocusEffects(ctx, width, height, items, scratch, theme);
}
