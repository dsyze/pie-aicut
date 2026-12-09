import { DEFAULT_THEME_TOKENS, parseAssetUri, type SceneTransition, type ThemeTokens } from "@mappie/schema";

/**
 * Pie AICut · Motion transitions (fast-cut kit).
 *
 * Unlike veil transitions (which paint a colour panel over the cut), these re-project the REAL
 * composited frame of each side of the cut: the outgoing shot accelerates away (zoom / whip / spin)
 * with multi-sample motion blur, the incoming shot decelerates in from the mirrored pose. Because the
 * peak blur / flash sits exactly on the cut, the two halves read as one continuous camera move —
 * without rendering two scenes per frame (so video decoding and export stay single-pass & exact).
 *
 *  - `transition-zoom-through`  punch through the frame (zoom + radial blur + light leak)
 *  - `transition-whip-blur`     real whip pan: frame travels with directional blur (wrap-filled)
 *  - `transition-spin-blur`     rotational whip with zoom
 *  - `transition-flash-cut`     hard cut hidden in a bright flash with a micro push
 */

export const MOTION_TRANSITION_IDS: ReadonlySet<string> = new Set([
  "transition-zoom-through",
  "transition-whip-blur",
  "transition-spin-blur",
  "transition-flash-cut",
]);

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => clamp(v, 0, 1);

function idOf(asset: string): string {
  const parsed = parseAssetUri(asset);
  return (parsed?.id ?? asset).toLowerCase();
}

export function isMotionTransition(asset: string): boolean {
  return MOTION_TRANSITION_IDS.has(idOf(asset));
}

function num(params: Record<string, unknown> | undefined, key: string): number | undefined {
  const v = params?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function str(params: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = params?.[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export interface MotionTransitionPose {
  /** Translation as a fraction of width / height. */
  dx: number;
  dy: number;
  scale: number;
  rotDeg: number;
  /** Motion-blur spread: translation (fraction of width/height), zoom (scale delta) and rotation (deg). */
  blurX: number;
  blurY: number;
  blurZoom: number;
  blurRot: number;
  /** Light / flash overlay alpha (0..1). */
  flash: number;
  /** Fill translation gaps with wrapped copies of the frame (whip). */
  wrap: boolean;
}

const IDENTITY: MotionTransitionPose = {
  dx: 0,
  dy: 0,
  scale: 1,
  rotDeg: 0,
  blurX: 0,
  blurY: 0,
  blurZoom: 0,
  blurRot: 0,
  flash: 0,
  wrap: false,
};

/**
 * Pose of one side of the cut. `phase="out"`: p goes 0→1 towards the cut; `phase="in"`: p goes 0→1
 * away from the cut. Both halves are mirror images so the cut frame is the peak of the motion.
 */
export function computeMotionTransitionPose(
  asset: string,
  phase: "out" | "in",
  progress: number,
  params: Record<string, unknown> = {},
): MotionTransitionPose {
  const id = idOf(asset);
  const p = clamp01(progress);
  // k = closeness to the cut (0 far → 1 at the cut)
  const k = phase === "out" ? p : 1 - p;
  const flashPeak = clamp01(num(params, "flash") ?? (id === "transition-flash-cut" ? 0.95 : id === "transition-zoom-through" ? 0.55 : 0.18));

  if (id === "transition-zoom-through") {
    const e = k ** 3;
    const amount = clamp(num(params, "amount") ?? 3.2, 0.5, 8);
    // Outgoing shot grows towards the viewer; incoming shot arrives from the far side (shrinking from big).
    return { ...IDENTITY, scale: 1 + amount * e, blurZoom: 0.32 * e * (1 + amount * e), flash: flashPeak * e ** 1.5 };
  }
  if (id === "transition-whip-blur") {
    const dir = str(params, "direction") ?? "left";
    const e = k ** 2.2;
    const travel = 0.9 * e;
    const sign = phase === "out" ? -1 : 1;
    const horizontal = dir === "left" || dir === "right";
    const dirSign = dir === "right" || dir === "down" ? -1 : 1;
    const t = travel * sign * dirSign;
    const spread = 0.42 * e;
    return {
      ...IDENTITY,
      dx: horizontal ? t : 0,
      dy: horizontal ? 0 : t,
      blurX: horizontal ? spread : 0,
      blurY: horizontal ? 0 : spread,
      flash: flashPeak * e ** 2,
      wrap: true,
    };
  }
  if (id === "transition-spin-blur") {
    const e = k ** 2.4;
    const dirSign = str(params, "direction") === "ccw" ? -1 : 1;
    const deg = clamp(num(params, "degrees") ?? 32, 5, 180);
    const rot = deg * e * dirSign * (phase === "out" ? 1 : -1);
    return { ...IDENTITY, rotDeg: rot, scale: 1 + 0.55 * e, blurRot: deg * 0.28 * e, blurZoom: 0.06 * e, flash: flashPeak * e ** 2 };
  }
  if (id === "transition-flash-cut") {
    const flash = phase === "out" ? flashPeak * p ** 2.5 : flashPeak * (1 - p) ** 1.4;
    return { ...IDENTITY, scale: 1 + 0.05 * k, flash };
  }
  return IDENTITY;
}

/**
 * Re-project `scratch` (full composite) onto `ctx` with the transition pose, then add the flash.
 * Safe to call with the same canvas being read (scratch must be a copy).
 */
export function renderMotionTransition(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  transition: Pick<SceneTransition, "asset" | "params">,
  phase: "out" | "in",
  progress: number,
  scratch: AnyCanvas,
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): void {
  const params = transition.params ?? {};
  const pose = computeMotionTransitionPose(transition.asset, phase, progress, params);
  const hasMotion =
    Math.abs(pose.dx) > 1e-4 ||
    Math.abs(pose.dy) > 1e-4 ||
    Math.abs(pose.scale - 1) > 1e-4 ||
    Math.abs(pose.rotDeg) > 1e-3 ||
    pose.blurX > 1e-4 ||
    pose.blurY > 1e-4 ||
    pose.blurZoom > 1e-4 ||
    pose.blurRot > 1e-3;

  if (hasMotion) {
    const blurry = pose.blurX + pose.blurY + pose.blurZoom > 0.004 || pose.blurRot > 0.2;
    const samples = blurry ? 9 : 1;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = theme.canvas;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = blurry ? "low" : "high";
    for (let i = 0; i < samples; i++) {
      const u = samples === 1 ? 0 : i / (samples - 1) - 0.5; // -0.5..0.5
      const dx = (pose.dx + pose.blurX * u) * width;
      const dy = (pose.dy + pose.blurY * u) * height;
      const sc = Math.max(0.05, pose.scale + pose.blurZoom * u);
      const rot = ((pose.rotDeg + pose.blurRot * u) * Math.PI) / 180;
      // Running average: sample i contributes 1/(i+1).
      ctx.globalAlpha = 1 / (i + 1);
      ctx.save();
      ctx.translate(width / 2 + dx, height / 2 + dy);
      ctx.rotate(rot);
      ctx.scale(sc, sc);
      ctx.translate(-width / 2, -height / 2);
      ctx.drawImage(scratch as CanvasImageSource, 0, 0, width, height);
      if (pose.wrap) {
        // Fill the trailing gap with wrapped tiles (invisible under the heavy blur).
        if (Math.abs(dx) > 0.5) {
          const sgn = dx > 0 ? -1 : 1;
          ctx.drawImage(scratch as CanvasImageSource, sgn * width, 0, width, height);
        }
        if (Math.abs(dy) > 0.5) {
          const sgn = dy > 0 ? -1 : 1;
          ctx.drawImage(scratch as CanvasImageSource, 0, sgn * height, width, height);
        }
      }
      ctx.restore();
    }
    ctx.restore();
  }

  if (pose.flash > 0.003) {
    const color = str(params, "flashColor") ?? "#ffffff";
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = clamp01(pose.flash);
    if (idOf(transition.asset) === "transition-zoom-through") {
      // Radial light leak brightest in the centre of the punch.
      const g = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) / 2);
      g.addColorStop(0, color);
      g.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = clamp01(pose.flash) * 0.6;
    }
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

/** Convenience for asset previews: snapshot `ctx.canvas`, then apply the transition in place. */
export function applyMotionTransitionInPlace(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  transition: Pick<SceneTransition, "asset" | "params">,
  phase: "out" | "in",
  progress: number,
  theme: ThemeTokens = DEFAULT_THEME_TOKENS,
): void {
  let scratch: AnyCanvas | null = null;
  if (typeof OffscreenCanvas !== "undefined") scratch = new OffscreenCanvas(width, height);
  else if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = width;
    c.height = height;
    scratch = c;
  }
  if (!scratch) return;
  const sctx = scratch.getContext("2d") as CanvasRenderingContext2D | null;
  if (!sctx) return;
  sctx.drawImage(ctx.canvas, 0, 0, width, height);
  renderMotionTransition(ctx, width, height, transition, phase, progress, scratch, theme);
}
