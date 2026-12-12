import { parseAssetUri, type EffectAnchor, type EffectItem } from "@mappie/schema";

/**
 * Pie AICut · Fast-cut beat effects (frame-level, deterministic).
 *
 *  - `effect-flash`       colour flash that decays from the window start (white / accent hit on a beat)
 *  - `effect-shake`       camera shake of the full composite (decaying or sustained)
 *  - `effect-zoom-punch`  instant push-in on a beat that springs back (optional hold level)
 *  - `effect-strobe`      invert / flash / black strobe at `rateHz` inside the window
 *
 * Shake / zoom-punch / strobe sample the fully composited frame (same path as focus effects), so they
 * work on footage, maps, cards and recordings alike. Captions / letterbox stay steady on top.
 * Use scene `effects[]` with `from` / `to` (sec, keyword or `{ beat: n }`) to place every hit.
 */

export const FRAME_BEAT_EFFECT_IDS: ReadonlySet<string> = new Set(["effect-shake", "effect-zoom-punch", "effect-strobe"]);
export const FLASH_EFFECT_ID = "effect-flash";

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => clamp(v, 0, 1);
const easeOutCubic = (t: number) => 1 - (1 - clamp01(t)) ** 3;

function num(params: Record<string, unknown> | undefined, key: string): number | undefined {
  const v = params?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}
function str(params: Record<string, unknown> | undefined, key: string): string | undefined {
  const v = params?.[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

export function effectIdOf(asset: string): string {
  const parsed = parseAssetUri(asset);
  return (parsed?.id ?? asset).toLowerCase();
}

/* ------------------------------------------------------------------------------------------------
 * Pure envelopes (unit-tested)
 * ---------------------------------------------------------------------------------------------- */

/** Shake offset in 1080p reference px + rotation in degrees. */
export function computeShakeOffset(
  params: Record<string, unknown>,
  elapsedSec: number,
  durationSec: number,
): { x: number; y: number; rotDeg: number } {
  const amp = clamp(num(params, "amplitude") ?? 18, 0, 120);
  const freq = clamp(num(params, "frequency") ?? 16, 1, 40);
  const rotAmp = clamp(num(params, "rotationDeg") ?? 0.8, 0, 10);
  const sustain = str(params, "mode") === "sustain";
  const env = sustain
    ? Math.min(1, elapsedSec / 0.04, Math.max(0, durationSec - elapsedSec) / 0.08)
    : (1 - clamp01(elapsedSec / Math.max(0.05, durationSec))) ** 2;
  const w = 2 * Math.PI * freq * elapsedSec;
  const x = (Math.sin(w + 1.3) * 0.62 + Math.sin(w * 2.31 + 0.4) * 0.38) * amp * env;
  const y = (Math.sin(w * 1.17 + 2.1) * 0.6 + Math.sin(w * 2.73 + 5.2) * 0.4) * amp * env;
  const rotDeg = Math.sin(w * 0.83 + 0.9) * rotAmp * env;
  return { x, y, rotDeg };
}

/** Zoom multiplier of a punch-in: fast attack, eased release, optional held level. */
export function computeZoomPunchScale(
  params: Record<string, unknown>,
  elapsedSec: number,
  remainSec: number,
): number {
  const amount = clamp(num(params, "amount") ?? 1.15, 1, 3);
  const attack = clamp(num(params, "attackSec") ?? 0.05, 0.005, 1);
  const release = clamp(num(params, "releaseSec") ?? 0.35, 0.02, 4);
  const hold = clamp01(num(params, "hold") ?? 0);
  let env: number;
  if (elapsedSec < attack) env = easeOutCubic(elapsedSec / attack);
  else env = hold + (1 - hold) * (1 - easeOutCubic((elapsedSec - attack) / release));
  if (hold > 0) env *= clamp01(remainSec / 0.12);
  return 1 + (amount - 1) * clamp01(env);
}

/** Flash alpha (0..1) decaying from the window start. */
export function computeFlashAlpha(params: Record<string, unknown>, elapsedSec: number, remainSec: number): number {
  const peak = clamp01(num(params, "intensity") ?? 0.85);
  const decay = clamp(num(params, "decaySec") ?? 0.22, 0.02, 3);
  // No attack ramp: the frame that lands exactly on the beat must carry the full flash.
  const a = (1 - clamp01(Math.max(0, elapsedSec) / decay)) ** 2;
  return peak * a * clamp01(remainSec / 0.02);
}

/** Whether a strobe is "on" at this moment. */
export function isStrobeOn(params: Record<string, unknown>, elapsedSec: number): boolean {
  const rate = clamp(num(params, "rateHz") ?? 12, 1, 30);
  const duty = clamp(num(params, "duty") ?? 0.5, 0.1, 0.9);
  const phase = (elapsedSec * rate) % 1;
  return phase < duty;
}

/* ------------------------------------------------------------------------------------------------
 * Active collection (flash)
 * ---------------------------------------------------------------------------------------------- */
export interface ActiveFlash {
  item: EffectItem;
  elapsedSec: number;
  remainSec: number;
}

export function collectActiveFlashes(
  effects: readonly EffectItem[],
  localSec: number,
  sceneDurationSec: number,
  resolveAnchor: (anchor: EffectAnchor) => number,
): ActiveFlash[] {
  const out: ActiveFlash[] = [];
  for (const item of effects) {
    if (item.enabled === false || effectIdOf(item.asset) !== FLASH_EFFECT_ID) continue;
    const from = item.from ? resolveAnchor(item.from) : 0;
    const to = item.to ? resolveAnchor(item.to)
      : item.from && "abs" in item.from ? from + 0.4 : Math.min(sceneDurationSec, from + 0.4);
    if (to <= from + 0.005 || localSec < from || localSec > to) continue;
    out.push({ item, elapsedSec: localSec - from, remainSec: to - localSec });
  }
  return out;
}

export function renderFlashes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  flashes: readonly ActiveFlash[],
  accent = "#ffffff",
): void {
  for (const fl of flashes) {
    const p = fl.item.params ?? {};
    const a = computeFlashAlpha(p, fl.elapsedSec, fl.remainSec);
    if (a <= 0.003) continue;
    const color = str(p, "color");
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = a;
    ctx.fillStyle = color === "theme-accent" ? accent : color ?? "#ffffff";
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }
}

/** Apply a strobe on the already composited overlay (invert needs the full frame in `ctx`). */
export function renderStrobe(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  params: Record<string, unknown>,
  elapsedSec: number,
): void {
  if (!isStrobeOn(params, elapsedSec)) return;
  const mode = str(params, "mode") ?? "invert";
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = clamp01(num(params, "intensity") ?? 1);
  if (mode === "invert") {
    ctx.globalCompositeOperation = "difference";
    ctx.fillStyle = "#ffffff";
  } else {
    ctx.globalCompositeOperation = "source-over";
    ctx.fillStyle = mode === "black" ? "#000000" : str(params, "color") ?? "#ffffff";
  }
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}
