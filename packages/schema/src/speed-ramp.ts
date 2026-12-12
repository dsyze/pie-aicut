import { z } from "zod";
import { TimeAnchorSchema, type TimeAnchor } from "./time-anchor.js";
import { resolveTimeAnchor } from "./timing.js";

export const SpeedRampEaseSchema = z.enum(["linear", "hold", "easeIn", "easeOut", "easeInOut"]);
export type SpeedRampEase = z.infer<typeof SpeedRampEaseSchema>;

export const SpeedRampKeySchema = z.object({
  at: TimeAnchorSchema.refine((anchor) => !("keyword" in anchor), "Expected a clip-local sec, pct or beat anchor"),
  rate: z.number().min(0.05).max(16),
  ease: SpeedRampEaseSchema.default("linear"),
  // A split within an eased segment retains the corresponding subset of the original easing.
  easeRange: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])
    .refine(([start, end]) => start < end, "Expected a nonempty easing range").optional(),
});
export type SpeedRampKey = z.infer<typeof SpeedRampKeySchema>;

export const SpeedRampSchema = z.object({
  keys: z.array(SpeedRampKeySchema).min(1),
  preserveDuration: z.boolean().optional(),
});
export type SpeedRamp = z.infer<typeof SpeedRampSchema>;

export interface SpeedRampContext {
  clipGlobalStartSec?: number;
  beats?: readonly number[];
}

export interface ResolvedSpeedRampKey {
  tSec: number;
  rate: number;
  ease: SpeedRampEase;
  easeRange?: [number, number];
}

export function resolveClipLocalAnchorSec(
  at: TimeAnchor,
  clipDurationSec: number,
  ctx?: SpeedRampContext,
): number {
  return resolveTimeAnchor(at, Math.max(0, clipDurationSec), [], 0, {
    beats: ctx?.beats,
    sceneStartSec: ctx?.clipGlobalStartSec,
  }).sec;
}

export function resolveSpeedRampKeys(
  keys: readonly SpeedRampKey[],
  clipDurationSec: number,
  ctx?: SpeedRampContext,
): ResolvedSpeedRampKey[] {
  const resolved = keys.map((k) => ({
    tSec: resolveClipLocalAnchorSec(k.at, clipDurationSec, ctx),
    rate: Math.max(0.05, Math.min(16, Number.isFinite(k.rate) ? k.rate : 1)),
    ease: k.ease ?? "linear",
    easeRange: k.easeRange,
  }));
  resolved.sort((a, b) => a.tSec - b.tSec);
  return resolved.filter((key, i) => key.tSec !== resolved[i + 1]?.tSec);
}

function easing(ease: SpeedRampEase, u: number): number {
  switch (ease) {
    case "hold": return 0;
    case "linear": return u;
    case "easeIn": return u * u;
    case "easeOut": return 2 * u - u * u;
    case "easeInOut": return 3 * u * u - 2 * u * u * u;
  }
}

function easingIntegral(ease: SpeedRampEase, u: number): number {
  switch (ease) {
    case "hold": return 0;
    case "linear": return u * u / 2;
    case "easeIn": return u * u * u / 3;
    case "easeOut": return u * u - u * u * u / 3;
    case "easeInOut": return u * u * u - u * u * u * u / 2;
  }
}

function integrateSegment(from: ResolvedSpeedRampKey, to: ResolvedSpeedRampKey, elapsedSec: number): number {
  const length = to.tSec - from.tSec;
  if (elapsedSec <= 0 || length <= 0) return 0;
  const x = Math.min(elapsedSec, length);
  if (from.ease === "hold" || from.rate === to.rate) return from.rate * x;

  const [start, end] = from.easeRange ?? [0, 1];
  const u = start + (end - start) * x / length;
  const first = easing(from.ease, start);
  const easingSpan = easing(from.ease, end) - first;
  if (easingSpan <= Number.EPSILON) return x * (from.rate + (to.rate - from.rate) * x / length / 2);
  const area = (easingIntegral(from.ease, u) - easingIntegral(from.ease, start)) * length / (end - start);
  return from.rate * x + (to.rate - from.rate) * (area - first * x) / easingSpan;
}

function evaluateSegmentRate(from: ResolvedSpeedRampKey, to: ResolvedSpeedRampKey, t: number): number {
  if (t >= to.tSec) return to.rate;
  if (from.ease === "hold" || from.rate === to.rate) return from.rate;
  const fraction = (t - from.tSec) / (to.tSec - from.tSec);
  const [start, end] = from.easeRange ?? [0, 1];
  const first = easing(from.ease, start);
  const span = easing(from.ease, end) - first;
  const mix = span <= Number.EPSILON ? fraction : (easing(from.ease, start + (end - start) * fraction) - first) / span;
  return from.rate + (to.rate - from.rate) * mix;
}

export interface SpeedRampClipLike {
  playbackRate?: number;
  trimInSec?: number;
  speedRamp?: SpeedRamp;
}

/**
 * Analytically integrate `rate(t)` from `0` to `elapsedSec` so preview and
 * export always compute the exact same source media offset without drift.
 */
export function integrateSpeedRamp(
  clip: SpeedRampClipLike,
  elapsedSec: number,
  clipDurationSec: number,
  ctx?: SpeedRampContext,
): number {
  const t = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
  const keys = clip.speedRamp?.keys;
  if (!keys || keys.length === 0) {
    return t * (clip.playbackRate ?? 1);
  }
  const resolved = resolveSpeedRampKeys(keys, clipDurationSec, ctx);
  const first = resolved[0]!;
  if (t <= first.tSec) {
    return first.rate * t;
  }

  let acc = first.rate * first.tSec;
  for (let i = 0; i < resolved.length - 1; i++) {
    const k0 = resolved[i]!;
    const k1 = resolved[i + 1]!;
    if (t <= k0.tSec) break;
    const segLen = k1.tSec - k0.tSec;
    acc += integrateSegment(k0, k1, Math.min(t - k0.tSec, segLen));
    if (t <= k1.tSec) {
      return acc;
    }
  }

  const last = resolved[resolved.length - 1]!;
  if (t > last.tSec) {
    acc += last.rate * (t - last.tSec);
  }
  return acc;
}

export function evaluateSpeedRampRate(
  clip: SpeedRampClipLike,
  elapsedSec: number,
  clipDurationSec: number,
  ctx?: SpeedRampContext,
): number {
  const t = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
  const keys = clip.speedRamp?.keys;
  if (!keys || keys.length === 0) {
    return clip.playbackRate ?? 1;
  }
  const resolved = resolveSpeedRampKeys(keys, clipDurationSec, ctx);
  const first = resolved[0]!;
  if (t <= first.tSec) return first.rate;

  for (let i = 0; i < resolved.length - 1; i++) {
    const k0 = resolved[i]!;
    const k1 = resolved[i + 1]!;
    if (t <= k1.tSec) {
      return evaluateSegmentRate(k0, k1, t);
    }
  }
  return resolved[resolved.length - 1]!.rate;
}

export function getClipMediaTimeSec(
  clip: SpeedRampClipLike,
  elapsedSec: number,
  clipDurationSec: number,
  ctx?: SpeedRampContext,
): number {
  return (clip.trimInSec ?? 0) + integrateSpeedRamp(clip, elapsedSec, clipDurationSec, ctx);
}

/**
 * Given a target source media duration `targetSourceSpanSec`, solve for the
 * timeline clip duration `T` such that `integrateSpeedRamp(clip, T, T, ctx) ≈ targetSourceSpanSec`.
 */
export function solveTimelineDurationForSourceSpan(
  clip: SpeedRampClipLike,
  targetSourceSpanSec: number,
  ctx?: SpeedRampContext,
): number {
  const target = Math.max(0, targetSourceSpanSec);
  let lo = target / 16;
  let hi = target / 0.05;
  for (let i = 0; i < 40; i++) {
    const mid = 0.5 * (lo + hi);
    const integral = integrateSpeedRamp(clip, mid, mid, ctx);
    if (integral < target) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return 0.5 * (lo + hi);
}

export function sourceOffsetToClipSec(
  clip: SpeedRampClipLike,
  sourceOffsetSec: number,
  clipDurationSec: number,
  ctx?: SpeedRampContext,
): number {
  if (!clip.speedRamp) return sourceOffsetSec / (clip.playbackRate ?? 1);
  if (sourceOffsetSec <= 0) return 0;
  let lo = 0;
  let hi = clipDurationSec;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (integrateSpeedRamp(clip, mid, clipDurationSec, ctx) < sourceOffsetSec) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

export function splitSpeedRamp(
  ramp: SpeedRamp,
  atSec: number,
  durationSec: number,
  ctx?: SpeedRampContext,
): [SpeedRamp, SpeedRamp] {
  const keys = resolveSpeedRampKeys(ramp.keys, durationSec, ctx);
  const next = keys.findIndex((key) => key.tSec >= atSec);
  const left = keys.filter((key) => key.tSec < atSec);
  const right = keys.filter((key) => key.tSec >= atSec);
  if (next === -1 || next === 0 || keys[next]!.tSec === atSec) {
    const edge = next === -1 ? keys[keys.length - 1]! : keys[next]!;
    if (next === 0) left.push({ ...edge, tSec: atSec });
    else if (next !== -1) left.push(edge);
    if (next === -1 || edge.tSec !== atSec) right.unshift({ ...edge, tSec: atSec, ease: "hold" });
  } else {
    const a = keys[next - 1]!;
    const b = keys[next]!;
    const [lo, hi] = a.easeRange ?? [0, 1];
    const mid = lo + (hi - lo) * (atSec - a.tSec) / (b.tSec - a.tSec);
    const rate = evaluateSegmentRate(a, b, atSec);
    left[left.length - 1] = { ...a, easeRange: [lo, mid] };
    left.push({ tSec: atSec, rate, ease: "linear" });
    right.unshift({ tSec: atSec, rate, ease: a.ease, easeRange: [mid, hi] });
  }
  const toKeys = (part: ResolvedSpeedRampKey[], offset: number) =>
    part.map(({ tSec, rate, ease, easeRange }) => ({ at: { sec: tSec - offset }, rate, ease, easeRange }));
  return [{ ...ramp, keys: toKeys(left, 0) }, { ...ramp, keys: toKeys(right, atSec) }];
}

export interface BuildBeatSpeedRampOptions {
  clipGlobalStartSec: number;
  clipDurationSec: number;
  beatTimesSec: readonly number[];
  base?: number;
  peak?: number;
  hitHoldFrames?: number;
  decaySec?: number;
  preCutAccel?: boolean;
  everyNthBeat?: number;
  fps?: number;
}

export interface SpeedAudioSegment {
  startSec: number;
  durationSec: number;
  sourceOffsetSec: number;
  playbackRate: number;
}

/** Approximate a changing rate within short audio segments while keeping their endpoints in sync. */
export function buildSpeedAudioSegments(
  clip: SpeedRampClipLike,
  from: number,
  to: number,
  durationSec: number,
  ctx?: SpeedRampContext,
): SpeedAudioSegment[] | undefined {
  if (!clip.speedRamp || to <= from) return undefined;
  const keys = resolveSpeedRampKeys(clip.speedRamp.keys, durationSec, ctx);
  const boundaries = [from, ...keys.map((key) => key.tSec).filter((t) => t > from && t < to), to];
  const sourceStart = integrateSpeedRamp(clip, from, durationSec, ctx);
  let source = sourceStart;
  let key = -1;
  const segments: SpeedAudioSegment[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const a = boundaries[i - 1]!;
    const b = boundaries[i]!;
    while (keys[key + 1] && keys[key + 1]!.tSec <= a) key++;
    const changesRate = key >= 0 && key < keys.length - 1 &&
      keys[key]!.ease !== "hold" && keys[key]!.rate !== keys[key + 1]!.rate;
    const count = changesRate ? Math.ceil((b - a) / 0.05) : 1;
    for (let j = 0; j < count; j++) {
      const start = a + (b - a) * j / count;
      const end = j + 1 === count ? b : a + (b - a) * (j + 1) / count;
      const nextSource = integrateSpeedRamp(clip, end, durationSec, ctx);
      segments.push({
        startSec: start - from,
        durationSec: end - start,
        sourceOffsetSec: source - sourceStart,
        playbackRate: Math.max(0.05, Math.min(16, (nextSource - source) / (end - start))),
      });
      source = nextSource;
    }
  }
  return segments;
}

/**
 * Generate a beat-synced speed ramp curve (inspired by 006-space-elevator-mv/edit/plan.py):
 * surges to `peak` on each selected beat, holds for `hitHoldFrames`, decays with `easeOut`
 * back to `base`, and optionally accelerates into the outgoing cut.
 */
export function buildBeatSpeedRampKeys(opts: BuildBeatSpeedRampOptions): SpeedRampKey[] {
  const dur = opts.clipDurationSec;
  const fps = opts.fps ?? 60;
  const base = Math.max(0.05, Math.min(16, opts.base ?? 1));
  const peak = Math.max(0.05, Math.min(16, opts.peak ?? 4));
  const holdSec = Math.max(0, (opts.hitHoldFrames ?? 5) / fps);
  const decaySec = opts.decaySec ?? 0.15;
  const everyN = Math.max(1, Math.round(opts.everyNthBeat ?? 1));
  const preCutAccel = opts.preCutAccel !== false;

  const localHits: number[] = [];
  let beatCounter = 0;
  for (const gb of opts.beatTimesSec) {
    const local = gb - opts.clipGlobalStartSec;
    if (local >= 0 && local < dur) {
      if (beatCounter % everyN === 0) {
        localHits.push(local);
      }
      beatCounter += 1;
    }
  }

  const points = new Map<number, { rate: number; ease: SpeedRampEase }>();
  const put = (t: number, rate: number, ease: SpeedRampEase) => {
    points.set(Math.max(0, Math.min(dur, t)), { rate, ease });
  };

  put(0, base, "hold");

  for (let i = 0; i < localHits.length; i++) {
    const h = localHits[i]!;
    const nextHit = localHits[i + 1];
    const nextLimit = nextHit === undefined ? dur : nextHit - Math.min(0.25 / fps, (nextHit - h) / 2);
    put(h, peak, holdSec > 0 ? "hold" : "easeOut");
    const holdEnd = Math.min(nextLimit, h + holdSec);
    if (holdEnd > h + 1e-4) {
      put(holdEnd, peak, "easeOut");
    }
    const decayEnd = Math.min(nextLimit, holdEnd + decaySec);
    if (decayEnd > holdEnd + 1e-4) {
      put(decayEnd, base, "hold");
    }
  }

  if (preCutAccel && dur > Math.max(0.2, holdSec + 0.12)) {
    const accelStart = Math.max(0, dur - holdSec - Math.min(0.18, decaySec));
    const accelPeak = Math.max(0, dur - holdSec);
    const lastHit = localHits.length > 0 ? localHits[localHits.length - 1]! : -1;
    if (accelStart > lastHit + holdSec + 0.04) {
      put(accelStart, base, "easeIn");
      put(accelPeak, peak, "hold");
      put(dur, peak, "linear");
    }
  }

  return Array.from(points.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([sec, v]) => ({
      at: { sec },
      rate: v.rate,
      ease: v.ease,
    }));
}
