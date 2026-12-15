import {
  DEFAULT_THEME_TOKENS,
  resolveTimeAnchor,
  type AnchorContext,
  type CaptionCue,
  type ImageClipLayout,
  type MediaContinuousKind,
  type MediaEase,
  type MediaKeyframe,
  type MediaMask,
  type MediaMotionSpec,
  type MediaTransitionKind,
  type MediaTransitionSpec,
  type ThemeTokens,
  type VideoSourceRotation,
} from "@mappie/schema";
import {
  clamp01,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  roundedRect,
} from "./motion-kit.js";

/**
 * Unified deterministic media motion & framing kernel shared by VideoLayer and ImageLayer.
 *
 * Everything here is a pure function of clip-local time (`elapsedSec`, `durationSec`), so
 * live WebGPU preview, Agent frame capture, and offline FFmpeg export produce identical frames.
 */

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormalizedTransition {
  kind: MediaTransitionKind;
  durationSec: number;
  ease: MediaEase;
  distance: number;
}

export interface NormalizedMotion {
  kind: MediaContinuousKind;
  intensity: number;
  speed: number;
}

export interface MediaMotionInput {
  elapsedSec: number;
  durationSec: number;
  baseRect: RectBox;
  canvasW: number;
  canvasH: number;
  isFullscreen: boolean;
  /** Authored normalized rect, before rounding to preview or export pixels. */
  rect?: readonly [number, number, number, number];
  baseOpacity: number;
  fadeSec?: number;
  enter?: MediaTransitionSpec;
  exit?: MediaTransitionSpec;
  motion?: MediaMotionSpec;
  keyframes?: readonly MediaKeyframe[];
  baseBlurPx?: number;
  /** Scene timing context used when keyframe `at` uses a caption `keyword` anchor. */
  clipStartSec?: number;
  sceneDurationSec?: number;
  captions?: readonly CaptionCue[];
  leadSec?: number;
  /** Beat-grid context for `{ beat: n }` keyframe anchors. */
  anchorCtx?: AnchorContext;
}

export interface EvaluatedMediaPose {
  /** Transformed frame center in canvas pixels. */
  cx: number;
  cy: number;
  /** Transformed frame dimensions in canvas pixels. */
  width: number;
  height: number;
  /** Rotation in radians around (cx, cy). */
  rotRad: number;
  /** Final opacity (0..1). */
  opacity: number;
  /** Axis-aligned screen bounding box for layout_dump & collision inspection. */
  bounds: RectBox;
  /** Inner-frame camera scale (>= 1) for Ken Burns / Pan inside clipped media box. */
  innerScale: number;
  /** Inner-frame normalized pan offset (-0.5..0.5) inside clipped media box. */
  innerPanX: number;
  innerPanY: number;
  /** Optional directional wipe clip reveal (0..1 fraction kept visible). */
  wipe?: { side: "left" | "right" | "up"; frac: number };
  /** Effective local Gaussian blur radius in 1080p reference px. */
  blurPx: number;
  /** Normalized clip progress 0..1. */
  progress: number;
}

export interface MediaFrameStyleOptions {
  fit: "cover" | "contain" | "fill" | "scroll-y";
  isFullscreen: boolean;
  /** True for video clips so `contain` draws a dark letterbox matte; false for transparent PNG cutouts. */
  opaqueContainMatte?: boolean;
  mask?: MediaMask;
  radius?: number;
  shadow?: boolean;
  borderColor?: string;
  borderWidth?: number;
  brightness?: number;
  contrast?: number;
  saturate?: number;
  caption?: string;
  /** Default border color used when a non-fullscreen video clip has no explicit borderColor. */
  defaultBorderColor?: string;
  defaultBorderWidth?: number;
  theme?: ThemeTokens;
  /** Clockwise correction inside the frame, independent of animated frame rotation. */
  sourceRotate?: VideoSourceRotation;
  /** Optional crop in corrected source pixels (e.g. `videoClip.zoomTracks`). */
  srcCrop?: { sx: number; sy: number; sw: number; sh: number } | null;
  /** Optional hook invoked inside the clipped frame right after drawing the source (e.g. vector cursor overlay). */
  afterDrawSource?: (
    ctx: CanvasRenderingContext2D,
    dest: { dx: number; dy: number; dw: number; dh: number },
    canvasScale: number,
  ) => void;
}

const SANS_FONT = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;

export function applyMediaEase(ease: MediaEase | undefined, t: number): number {
  const c = clamp01(t);
  switch (ease) {
    case "linear":
      return c;
    case "easeInOutCubic":
      return easeInOutCubic(c);
    case "easeOutBack":
      return easeOutBack(c);
    case "easeOutExpo":
      return easeOutExpo(c);
    case "easeOutCubic":
    default:
      return easeOutCubic(c);
  }
}

export function normalizeMediaTransition(
  spec: MediaTransitionSpec | undefined,
  spanSec: number,
  defaultKind: MediaTransitionKind,
  defaultDurSec: number,
): NormalizedTransition {
  const maxDur = Math.max(0.05, spanSec * 0.45);
  // "cut" is a readable alias of "none": hard cut on the exact frame.
  if (spec === "cut") spec = "none";
  else if (spec && typeof spec === "object" && spec.kind === "cut") spec = { ...spec, kind: "none" };
  if (defaultKind === "cut") defaultKind = "none";
  if (!spec) {
    return {
      kind: defaultKind,
      durationSec: defaultKind === "none" ? 0 : Math.min(defaultDurSec, maxDur),
      ease: defaultKind === "pop" ? "easeOutBack" : "easeOutCubic",
      distance: 0.14,
    };
  }
  if (typeof spec === "string") {
    return {
      kind: spec,
      durationSec: spec === "none" ? 0 : Math.min(spec === "pop" ? 0.42 : 0.48, maxDur),
      ease: spec === "pop" ? "easeOutBack" : "easeOutCubic",
      distance: 0.14,
    };
  }
  return {
    kind: spec.kind,
    durationSec:
      spec.kind === "none" ? 0 : Math.min(spec.durationSec ?? (spec.kind === "pop" ? 0.42 : 0.48), maxDur),
    ease: spec.ease ?? (spec.kind === "pop" ? "easeOutBack" : "easeOutCubic"),
    distance: spec.distance ?? 0.14,
  };
}

type FadeInput = Pick<MediaMotionInput, "durationSec" | "fadeSec" | "isFullscreen" | "rect" | "clipStartSec" | "anchorCtx">;

/** Plain video uses linear fades. Animated media and text use the same defaults with easing. */
export function resolveMediaFades(input: FadeInput) {
  const { rect, fadeSec, isFullscreen, durationSec, clipStartSec, anchorCtx } = input;
  const fade = fadeSec ?? (isFullscreen ? 0 : Math.min(0.25, durationSec * 0.2));
  const startsProject = clipStartSec === 0 && (anchorCtx?.sceneStartSec ?? 0) === 0;
  const fullRect = rect && rect[0] <= 1e-4 && rect[1] <= 1e-4 && rect[2] >= 1 - 1e-4 && rect[3] >= 1 - 1e-4;
  // Only change the implicit entrance. Keep authored fades, exits and frame styling intact.
  return { fadeInSec: fadeSec === undefined && (startsProject || fullRect) ? 0 : fade, fadeOutSec: fade };
}

export function resolveMediaTransitions(input: FadeInput & Pick<MediaMotionInput, "enter" | "exit">) {
  const { fadeInSec, fadeOutSec } = resolveMediaFades(input);
  return {
    enterSpec: normalizeMediaTransition(input.enter, input.durationSec, fadeInSec > 0.001 ? "fade" : "none", fadeInSec),
    exitSpec: normalizeMediaTransition(input.exit, input.durationSec, fadeOutSec > 0.001 ? "fade" : "none", fadeOutSec),
  };
}

export function normalizeMediaMotion(spec: MediaMotionSpec | undefined): NormalizedMotion {
  if (!spec) return { kind: "none", intensity: 1, speed: 1 };
  if (typeof spec === "string") return { kind: spec, intensity: 1, speed: 1 };
  return {
    kind: spec.kind,
    intensity: spec.intensity ?? 1,
    speed: spec.speed ?? 1,
  };
}

/**
 * Resolve normalized `rect` or semantic `layout` into base canvas pixels.
 * Adapts cleanly to both 16:9 landscape and 9:16 portrait safe areas.
 */
export function resolveMediaRect(
  layout: ImageClipLayout,
  rect: readonly [number, number, number, number] | undefined,
  width: number,
  height: number,
): RectBox {
  if (rect) {
    return {
      x: Math.round(rect[0] * width),
      y: Math.round(rect[1] * height),
      width: Math.max(2, Math.round(rect[2] * width)),
      height: Math.max(2, Math.round(rect[3] * height)),
    };
  }

  const portrait = height > width;
  const scale = Math.min(width / 1920, height / 1080);
  const padX = Math.round(portrait ? width * 0.07 : 48 * scale);
  const padTop = Math.round(portrait ? height * 0.12 : 54 * scale);
  const padBottom = Math.round(portrait ? height * 0.22 : 126 * scale);

  if (layout === "fullscreen") {
    return { x: 0, y: 0, width, height };
  }
  if (layout === "center") {
    const rw = Math.round(portrait ? width - padX * 2 : Math.min(width * 0.62, 1140 * scale));
    const rh = Math.round(portrait ? Math.min(height * 0.48, 860 * (width / 1080)) : Math.min(height * 0.62, 660 * scale));
    const rx = Math.round((width - rw) / 2);
    const ry = Math.round(padTop + Math.max(0, (height - padTop - padBottom - rh) * 0.48));
    return { x: rx, y: ry, width: rw, height: rh };
  }
  if (layout === "pip-right" || layout === "pip-left") {
    const rw = Math.round(portrait ? width * 0.42 : 460 * scale);
    const rh = Math.round(portrait ? rw * 0.68 : 280 * scale);
    const rx = layout === "pip-right" ? width - padX - rw : padX;
    const ry = height - padBottom - rh;
    return { x: rx, y: ry, width: rw, height: rh };
  }
  if (layout === "top-right" || layout === "top-left") {
    const rw = Math.round(portrait ? width * 0.42 : 460 * scale);
    const rh = Math.round(portrait ? rw * 0.68 : 280 * scale);
    const rx = layout === "top-right" ? width - padX - rw : padX;
    return { x: rx, y: padTop, width: rw, height: rh };
  }
  if (layout === "split-right" || layout === "split-left") {
    if (portrait) {
      const rw = width - padX * 2;
      const rh = Math.round((height - padTop - padBottom) * 0.46);
      const ry = layout === "split-right" ? height - padBottom - rh : padTop;
      return { x: padX, y: ry, width: rw, height: rh };
    }
    const rw = Math.round(width * 0.44);
    const rh = Math.round(height - padTop - padBottom);
    const rx = layout === "split-right" ? width - padX - rw : padX;
    return { x: rx, y: padTop, width: rw, height: rh };
  }
  return { x: 0, y: 0, width, height };
}

interface ResolvedKfPoint {
  t: number;
  ease: MediaEase;
  x?: number;
  y?: number;
  scale?: number;
  rotationDeg?: number;
  opacity?: number;
  blurPx?: number;
}

function sampleChannel(
  points: readonly ResolvedKfPoint[],
  key: "x" | "y" | "scale" | "rotationDeg" | "opacity" | "blurPx",
  elapsedSec: number,
  fallback: number,
): number {
  const track: Array<{ t: number; v: number; ease: MediaEase }> = [];
  for (const pt of points) {
    const v = pt[key];
    if (v !== undefined) track.push({ t: pt.t, v, ease: pt.ease });
  }
  if (track.length === 0) return fallback;

  // Single keyframe after t=0: smoothly ramp from default over a crisp 0.35s window arriving at track[0].t
  if (track.length === 1) {
    const only = track[0]!;
    if (only.t <= 0.001 || elapsedSec >= only.t) return only.v;
    const rampStart = Math.max(0, only.t - 0.35);
    if (elapsedSec <= rampStart) return fallback;
    const u = (elapsedSec - rampStart) / Math.max(0.001, only.t - rampStart);
    const e = applyMediaEase(only.ease, u);
    return fallback + (only.v - fallback) * e;
  }

  if (elapsedSec <= track[0]!.t) return track[0]!.v;
  const last = track[track.length - 1]!;
  if (elapsedSec >= last.t) return last.v;

  for (let i = 0; i < track.length - 1; i++) {
    const a = track[i]!;
    const b = track[i + 1]!;
    if (elapsedSec >= a.t && elapsedSec <= b.t) {
      const span = Math.max(0.0001, b.t - a.t);
      const e = applyMediaEase(b.ease, (elapsedSec - a.t) / span);
      return a.v + (b.v - a.v) * e;
    }
  }
  return last.v;
}

export function evaluateTransitionDelta(
  tr: NormalizedTransition,
  rawT: number,
  phase: "enter" | "exit",
  canvasW: number,
  canvasH: number,
): {
  dx: number;
  dy: number;
  scale: number;
  rotDeg: number;
  opacity: number;
  wipe?: { side: "left" | "right" | "up"; frac: number };
} {
  if (tr.kind === "none" || tr.durationSec <= 0.001) {
    return { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: 1 };
  }
  const c = clamp01(rawT);
  if (c >= 1) return { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: 1 };

  // On exit, easeOutCubic prevents awkward spring overshoot right before disappearing
  const ease = phase === "exit" && tr.ease === "easeOutBack" ? "easeOutCubic" : tr.ease;
  const e = applyMediaEase(ease, c);
  const rem = 1 - e;
  const fadeAlpha = clamp01(c * 1.35);
  const dir = phase === "enter" ? 1 : -1;
  const distX = canvasW * tr.distance;
  const distY = canvasH * tr.distance;

  switch (tr.kind) {
    case "fade":
      return { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: easeOutCubic(c) };
    case "pop":
      return {
        dx: 0,
        dy: rem * 12 * dir,
        scale: phase === "enter" ? 0.72 + 0.28 * e : 0.84 + 0.16 * e,
        rotDeg: 0,
        opacity: fadeAlpha,
      };
    case "slide-up":
      return { dx: 0, dy: rem * distY * dir, scale: 1, rotDeg: 0, opacity: fadeAlpha };
    case "slide-down":
      return { dx: 0, dy: -rem * distY * dir, scale: 1, rotDeg: 0, opacity: fadeAlpha };
    case "slide-left":
      return { dx: rem * distX * dir, dy: 0, scale: 1, rotDeg: 0, opacity: fadeAlpha };
    case "slide-right":
      return { dx: -rem * distX * dir, dy: 0, scale: 1, rotDeg: 0, opacity: fadeAlpha };
    case "zoom-in":
      return {
        dx: 0,
        dy: 0,
        scale: phase === "enter" ? 0.84 + 0.16 * e : 1 + 0.12 * rem,
        rotDeg: 0,
        opacity: fadeAlpha,
      };
    case "zoom-out":
      return {
        dx: 0,
        dy: 0,
        scale: phase === "enter" ? 1 + 0.16 * rem : 0.88 + 0.12 * e,
        rotDeg: 0,
        opacity: fadeAlpha,
      };
    case "tilt-in":
      return {
        dx: 0,
        dy: rem * 28 * dir,
        scale: 0.92 + 0.08 * e,
        rotDeg: rem * -7 * dir,
        opacity: fadeAlpha,
      };
    case "wipe-left":
      return { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: 1, wipe: { side: "left", frac: e } };
    case "wipe-right":
      return { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: 1, wipe: { side: "right", frac: e } };
    case "wipe-up":
      return { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: 1, wipe: { side: "up", frac: e } };
    default:
      return { dx: 0, dy: 0, scale: 1, rotDeg: 0, opacity: easeOutCubic(c) };
  }
}

export function evaluateMediaMotion(inp: MediaMotionInput): EvaluatedMediaPose {
  const span = Math.max(0.05, inp.durationSec);
  const elapsed = Math.max(0, Math.min(span, inp.elapsedSec));
  const remain = Math.max(0, span - elapsed);
  const progress = clamp01(elapsed / span);

  // 1. Keyframe track (clip-local sec/pct, or scene caption keyword mapped into clip-local time)
  const resolvedKfs: ResolvedKfPoint[] = (inp.keyframes ?? [])
    .map((kf) => {
      let t = 0;
      if ("sec" in kf.at) {
        t = kf.at.sec;
      } else if ("pct" in kf.at) {
        t = kf.at.pct * span;
      } else {
        const sceneSec = resolveTimeAnchor(
          kf.at,
          inp.sceneDurationSec ?? span,
          inp.captions ?? [],
          inp.leadSec ?? 0,
          inp.anchorCtx,
        ).sec;
        t = sceneSec - (inp.clipStartSec ?? 0);
      }
      return {
        t: Math.max(0, Math.min(span, t)),
        ease: kf.ease ?? "easeInOutCubic",
        x: kf.x,
        y: kf.y,
        scale: kf.scale,
        rotationDeg: kf.rotationDeg,
        opacity: kf.opacity,
        blurPx: kf.blurPx,
      };
    })
    .sort((a, b) => a.t - b.t);

  const kfX = sampleChannel(resolvedKfs, "x", elapsed, 0);
  const kfY = sampleChannel(resolvedKfs, "y", elapsed, 0);
  const kfScale = sampleChannel(resolvedKfs, "scale", elapsed, 1);
  const kfRotDeg = sampleChannel(resolvedKfs, "rotationDeg", elapsed, 0);
  const kfOpacity = sampleChannel(resolvedKfs, "opacity", elapsed, 1);
  const kfBlurPx = sampleChannel(resolvedKfs, "blurPx", elapsed, inp.baseBlurPx ?? 0);

  // 2. Enter & exit transitions (compatible with legacy fadeSec when enter/exit are omitted)
  const { enterSpec, exitSpec } = resolveMediaTransitions(inp);

  const enterT = enterSpec.durationSec > 0.001 ? clamp01(elapsed / enterSpec.durationSec) : 1;
  const exitT = exitSpec.durationSec > 0.001 ? clamp01(remain / exitSpec.durationSec) : 1;

  const enterDelta = evaluateTransitionDelta(enterSpec, enterT, "enter", inp.canvasW, inp.canvasH);
  const exitDelta = evaluateTransitionDelta(exitSpec, exitT, "exit", inp.canvasW, inp.canvasH);

  // 3. Continuous deterministic motion
  const mot = normalizeMediaMotion(inp.motion);
  let innerScale = 1;
  let innerPanX = 0;
  let innerPanY = 0;
  let contDx = 0;
  let contDy = 0;
  let contScale = 1;
  let contRotDeg = 0;

  const amp = mot.intensity;
  const spd = mot.speed;
  const t = elapsed * spd;

  switch (mot.kind) {
    case "ken-burns-in":
      innerScale = 1 + 0.14 * amp * progress;
      break;
    case "ken-burns-out":
      innerScale = 1 + 0.14 * amp * (1 - progress);
      break;
    case "pan-left":
      innerScale = 1 + 0.14 * amp;
      innerPanX = (0.5 - progress) * 0.12 * amp;
      break;
    case "pan-right":
      innerScale = 1 + 0.14 * amp;
      innerPanX = (progress - 0.5) * 0.12 * amp;
      break;
    case "pan-up":
      innerScale = 1 + 0.14 * amp;
      innerPanY = (0.5 - progress) * 0.12 * amp;
      break;
    case "pan-down":
      innerScale = 1 + 0.14 * amp;
      innerPanY = (progress - 0.5) * 0.12 * amp;
      break;
    case "float":
      contDy = Math.sin(t * 2.1) * inp.canvasH * 0.014 * amp;
      contRotDeg = Math.sin(t * 1.45 + 0.7) * 1.6 * amp;
      break;
    case "handheld": {
      const hx =
        (Math.sin(t * 1.7) * 0.5 + Math.sin(t * 3.1 + 1.3) * 0.32 + Math.sin(t * 5.3 + 2.7) * 0.18) *
        inp.canvasW *
        0.008 *
        amp;
      const hy =
        (Math.cos(t * 1.4 + 0.5) * 0.55 + Math.sin(t * 2.9 + 2.1) * 0.3 + Math.cos(t * 4.7 + 0.9) * 0.15) *
        inp.canvasH *
        0.008 *
        amp;
      contDx = hx;
      contDy = hy;
      contRotDeg = Math.sin(t * 1.2 + 0.4) * 0.55 * amp;
      if (inp.isFullscreen) {
        // Subtle overscan keeps fullscreen handheld footage completely edge-to-edge
        contScale = 1 + 0.032 * amp;
      }
      break;
    }
    case "pulse":
      contScale = 1 + (0.5 + 0.5 * Math.sin(t * 3.6)) * 0.045 * amp;
      break;
    case "none":
    default:
      break;
  }

  // Combine box transforms
  const totalScale = Math.max(0.01, kfScale * enterDelta.scale * exitDelta.scale * contScale);
  const totalRotDeg = kfRotDeg + enterDelta.rotDeg + exitDelta.rotDeg + contRotDeg;
  const rotRad = (totalRotDeg * Math.PI) / 180;

  const baseCx = inp.baseRect.x + inp.baseRect.width / 2;
  const baseCy = inp.baseRect.y + inp.baseRect.height / 2;
  const cx = baseCx + kfX * inp.canvasW + enterDelta.dx + exitDelta.dx + contDx;
  const cy = baseCy + kfY * inp.canvasH + enterDelta.dy + exitDelta.dy + contDy;
  const w = inp.baseRect.width * totalScale;
  const h = inp.baseRect.height * totalScale;

  // Axis-aligned bounding box accounting for rotation
  const cos = Math.abs(Math.cos(rotRad));
  const sin = Math.abs(Math.sin(rotRad));
  const bboxW = w * cos + h * sin;
  const bboxH = w * sin + h * cos;

  const opacity = clamp01(inp.baseOpacity * kfOpacity * enterDelta.opacity * exitDelta.opacity);

  // Pick active wipe (whichever is currently partially revealed)
  let wipe: EvaluatedMediaPose["wipe"];
  if (enterDelta.wipe && enterDelta.wipe.frac < 0.999) {
    wipe = enterDelta.wipe;
  } else if (exitDelta.wipe && exitDelta.wipe.frac < 0.999) {
    wipe = exitDelta.wipe;
  }

  return {
    cx,
    cy,
    width: w,
    height: h,
    rotRad,
    opacity,
    bounds: {
      x: cx - bboxW / 2,
      y: cy - bboxH / 2,
      width: bboxW,
      height: bboxH,
    },
    innerScale,
    innerPanX,
    innerPanY,
    wipe,
    blurPx: Math.max(0, kfBlurPx),
    progress,
  };
}

function resolveBorderColor(
  spec: string | undefined,
  theme: ThemeTokens,
  fallback?: string,
): string | null {
  if (spec === "none") return null;
  if (!spec) return fallback ?? null;
  if (spec === "theme-accent") return theme.accent;
  if (spec === "theme-hairline") return theme.hairline;
  return spec;
}

function buildFilterString(
  blurPx: number,
  scale: number,
  brightness: number,
  contrast: number,
  saturate: number,
): string {
  const parts: string[] = [];
  if (blurPx > 0.05) parts.push(`blur(${(blurPx * scale).toFixed(2)}px)`);
  if (Math.abs(brightness - 1) > 0.01) parts.push(`brightness(${brightness.toFixed(3)})`);
  if (Math.abs(contrast - 1) > 0.01) parts.push(`contrast(${contrast.toFixed(3)})`);
  if (Math.abs(saturate - 1) > 0.01) parts.push(`saturate(${saturate.toFixed(3)})`);
  return parts.length > 0 ? parts.join(" ") : "none";
}

function traceMaskPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  mask: MediaMask,
  radiusPx: number,
): void {
  if (mask === "circle") {
    const r = Math.min(w, h) / 2;
    ctx.beginPath();
    ctx.arc(x + w / 2, y + h / 2, Math.max(1, r), 0, Math.PI * 2);
    ctx.closePath();
    return;
  }
  if (mask === "rounded" || radiusPx > 0.5) {
    roundedRect(ctx, x, y, w, h, radiusPx);
    return;
  }
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.closePath();
}

export function orientedSourceSize(width: number, height: number, rotation: VideoSourceRotation = 0) {
  return rotation === 90 || rotation === 270 ? { width: height, height: width } : { width, height };
}

/** Inverse-map the upright zoom window to the decoded pixels consumed by drawImage. */
function decodedCrop(
  crop: NonNullable<MediaFrameStyleOptions["srcCrop"]>,
  width: number,
  height: number,
  rotation: VideoSourceRotation,
) {
  const { sx, sy, sw, sh } = crop;
  switch (rotation) {
    case 90: return { sx: sy, sy: height - sx - sw, sw: sh, sh: sw };
    case 180: return { sx: width - sx - sw, sy: height - sy - sh, sw, sh };
    case 270: return { sx: width - sy - sh, sy: sx, sw: sh, sh: sw };
    case 0: return crop;
  }
}

/**
 * Draw any CanvasImageSource (HTMLVideoElement or HTMLImageElement) using an EvaluatedMediaPose,
 * with unified support for mask, radius, drop shadow, border, wipe clip, local filters, Ken Burns
 * inner pan/zoom, and `scroll-y` long-screenshot scrolling.
 */
export function drawFramedMediaSource(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource | null,
  srcW: number,
  srcH: number,
  pose: EvaluatedMediaPose,
  canvasW: number,
  canvasH: number,
  opts: MediaFrameStyleOptions,
  drawPlaceholder?: (localX: number, localY: number, localW: number, localH: number, scale: number) => void,
): void {
  if (pose.opacity <= 0.01 || pose.width <= 1 || pose.height <= 1) return;

  const theme = opts.theme ?? DEFAULT_THEME_TOKENS;
  const scale = Math.min(canvasW / 1920, canvasH / 1080);
  const w = pose.width;
  const h = pose.height;
  const x = -w / 2;
  const y = -h / 2;

  const radiusPx = (opts.radius ?? (opts.mask === "rounded" ? Math.max(10, theme.radius) : 0)) * scale;
  const mask: MediaMask = opts.mask ?? (radiusPx > 0.5 ? "rounded" : "rect");
  const borderColor = resolveBorderColor(opts.borderColor, theme, opts.defaultBorderColor);
  const borderW = (opts.borderWidth ?? opts.defaultBorderWidth ?? (borderColor ? 2.5 : 0)) * scale;

  const isFreeCutout =
    !opts.opaqueContainMatte &&
    opts.fit === "contain" &&
    mask === "rect" &&
    radiusPx <= 0.5 &&
    !borderColor &&
    !opts.caption;

  const filterStr = buildFilterString(
    pose.blurPx,
    scale,
    opts.brightness ?? 1,
    opts.contrast ?? 1,
    opts.saturate ?? 1,
  );

  ctx.save();
  ctx.globalAlpha *= pose.opacity;
  ctx.translate(pose.cx, pose.cy);
  if (Math.abs(pose.rotRad) > 0.0001) {
    ctx.rotate(pose.rotRad);
  }

  // Optional wipe clip in local box space
  if (pose.wipe && pose.wipe.frac < 0.999) {
    const f = clamp01(pose.wipe.frac);
    ctx.beginPath();
    if (pose.wipe.side === "left") {
      ctx.rect(x, y, w * f, h);
    } else if (pose.wipe.side === "right") {
      ctx.rect(x + w * (1 - f), y, w * f, h);
    } else {
      ctx.rect(x, y + h * (1 - f), w, h * f);
    }
    ctx.clip();
  }

  // Frame shadow (for boxed / masked frames; free PNG cutouts cast alpha silhouette shadow directly below)
  if (opts.shadow && !isFreeCutout && !opts.isFullscreen) {
    ctx.save();
    ctx.shadowColor = theme.mode === "light" ? "rgba(0, 0, 0, 0.24)" : "rgba(0, 0, 0, 0.62)";
    ctx.shadowBlur = 28 * scale;
    ctx.shadowOffsetY = 10 * scale;
    traceMaskPath(ctx, x, y, w, h, mask, radiusPx);
    ctx.fillStyle = theme.surface;
    ctx.fill();
    ctx.restore();
  }

  // Clip to mask unless drawing a free transparent PNG cutout
  ctx.save();
  if (!isFreeCutout) {
    traceMaskPath(ctx, x, y, w, h, mask, radiusPx);
    ctx.clip();
  } else if (opts.shadow) {
    // Silhouette drop shadow for transparent PNG cutouts
    ctx.shadowColor = theme.mode === "light" ? "rgba(0, 0, 0, 0.28)" : "rgba(0, 0, 0, 0.65)";
    ctx.shadowBlur = 24 * scale;
    ctx.shadowOffsetY = 10 * scale;
  }

  if (filterStr !== "none" && "filter" in ctx) {
    ctx.filter = filterStr;
  }

  let drawnDest: { dx: number; dy: number; dw: number; dh: number } | null = null;
  if (source && srcW > 0 && srcH > 0) {
    const crop = opts.srcCrop && opts.srcCrop.sw > 0 && opts.srcCrop.sh > 0 ? opts.srcCrop : null;
    const rotation = opts.sourceRotate ?? 0;
    const oriented = orientedSourceSize(srcW, srcH, rotation);
    const effSrcW = crop ? crop.sw : oriented.width;
    const effSrcH = crop ? crop.sh : oriented.height;
    const drawImg = (dx: number, dy: number, dw: number, dh: number) => {
      drawnDest = { dx, dy, dw, dh };
      if (rotation) {
        // Rotate only the decoded source, keeping the frame, cursor and caption upright.
        ctx.save();
        ctx.translate(dx + dw / 2, dy + dh / 2);
        ctx.rotate((rotation * Math.PI) / 180);
        if (rotation !== 180) [dw, dh] = [dh, dw];
        dx = -dw / 2;
        dy = -dh / 2;
      }
      if (crop) {
        const { sx, sy, sw, sh } = decodedCrop(crop, srcW, srcH, rotation);
        ctx.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
      } else {
        ctx.drawImage(source, dx, dy, dw, dh);
      }
      if (rotation) ctx.restore();
    };

    const fit = opts.fit;
    if (fit === "fill") {
      const z = pose.innerScale;
      const dw = w * z;
      const dh = h * z;
      const dx = -dw / 2 + pose.innerPanX * w;
      const dy = -dh / 2 + pose.innerPanY * h;
      drawImg(dx, dy, dw, dh);
    } else if (fit === "scroll-y") {
      const dstW = w * pose.innerScale;
      const scaledH = (effSrcH / Math.max(1, effSrcW)) * dstW;
      const dx = -dstW / 2 + pose.innerPanX * w;
      if (scaledH <= h) {
        const dy = -scaledH / 2;
        drawImg(dx, dy, dstW, scaledH);
      } else {
        const travel = scaledH - h;
        const scrollT = easeInOutCubic(pose.progress);
        const dy = y - travel * scrollT;
        drawImg(dx, dy, dstW, scaledH);
      }
    } else if (fit === "contain") {
      if (opts.opaqueContainMatte) {
        ctx.fillStyle = "#080c12";
        ctx.fillRect(x, y, w, h);
      }
      const srcAspect = effSrcW / Math.max(1, effSrcH);
      const dstAspect = w / Math.max(1, h);
      let dw = w;
      let dh = h;
      if (srcAspect > dstAspect) {
        dh = w / srcAspect;
      } else {
        dw = h * srcAspect;
      }
      dw *= pose.innerScale;
      dh *= pose.innerScale;
      const dx = -dw / 2 + pose.innerPanX * w;
      const dy = -dh / 2 + pose.innerPanY * h;
      drawImg(dx, dy, dw, dh);
    } else {
      // cover + inner Ken Burns / Pan
      const srcAspect = effSrcW / Math.max(1, effSrcH);
      const dstAspect = w / Math.max(1, h);
      let baseW = w;
      let baseH = h;
      if (srcAspect > dstAspect) {
        baseW = h * srcAspect;
      } else {
        baseH = w / srcAspect;
      }
      const dw = baseW * pose.innerScale;
      const dh = baseH * pose.innerScale;
      const maxShiftX = Math.max(0, (dw - w) / 2);
      const maxShiftY = Math.max(0, (dh - h) / 2);
      const shiftX = Math.max(-maxShiftX, Math.min(maxShiftX, pose.innerPanX * w));
      const shiftY = Math.max(-maxShiftY, Math.min(maxShiftY, pose.innerPanY * h));
      drawImg(-dw / 2 + shiftX, -dh / 2 + shiftY, dw, dh);
    }
  } else if (drawPlaceholder) {
    drawPlaceholder(x, y, w, h, scale);
  }

  if (filterStr !== "none" && "filter" in ctx) {
    ctx.filter = "none";
  }

  if (drawnDest && opts.afterDrawSource) {
    opts.afterDrawSource(ctx, drawnDest, scale);
  }

  // Optional caption strip inside clipped frame (for non-fullscreen framed clips)
  if (opts.caption && !opts.isFullscreen && mask !== "circle") {
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    const barH = Math.round(32 * scale);
    ctx.fillStyle = "rgba(8, 12, 18, 0.82)";
    ctx.fillRect(x, y + h - barH, w, barH);
    ctx.font = `600 ${Math.round(14 * scale)}px ${SANS_FONT}`;
    ctx.fillStyle = "#f4efe6";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(opts.caption, x + 14 * scale, y + h - barH / 2, w - 28 * scale);
  }

  ctx.restore(); // end mask clip

  // Optional frame outline
  if (borderColor && borderW > 0.05 && !opts.isFullscreen) {
    traceMaskPath(ctx, x, y, w, h, mask, radiusPx);
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = borderW;
    ctx.stroke();
  }

  ctx.restore();
}
