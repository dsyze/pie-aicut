import type { VideoCursorTrack, VideoSourceRotation, VideoZoomTrack } from "@mappie/schema";

export type CursorShapeKind = "arrow" | "pointer" | "ibeam" | "crosshair";

export interface CursorMoveSample {
  tSec: number;
  x: number;
  y: number;
  inBounds: boolean;
}

export interface CursorClickEvent {
  tSec: number;
  x: number;
  y: number;
  button: string;
}

export interface CursorShapeEvent {
  tSec: number;
  shape: CursorShapeKind;
}

export interface ParsedCursorTrack {
  moves: CursorMoveSample[];
  clicks: CursorClickEvent[];
  shapes: CursorShapeEvent[];
}

export interface ActiveClickRipple {
  x: number;
  y: number;
  /** Progress 0..1 across ripple lifetime. */
  progress: number;
  button: string;
}

export interface EvaluatedCursorState {
  visible: boolean;
  /** Normalized cursor position in full source video space (0..1). */
  x: number;
  y: number;
  opacity: number;
  shape: CursorShapeKind;
  pressed: boolean;
  ripples: ActiveClickRipple[];
}

export interface SourceCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  zoom: number;
}

export interface DestContentRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number) => clamp(v, 0, 1);
const easeInOutCubic = (t: number) => {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - (-2 * c + 2) ** 3 / 2;
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function normalizeCursorShape(raw: unknown): CursorShapeKind {
  const s = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (s.includes("hand") || s.includes("point")) return "pointer";
  if (s.includes("ibeam") || s.includes("text") || s.includes("beam")) return "ibeam";
  if (s.includes("cross")) return "crosshair";
  return "arrow";
}

/**
 * Parse `pie-recorder`'s `events.jsonl` into compact sorted arrays for O(log N) per-frame lookup.
 */
export function parseCursorTrackJsonl(text: string): ParsedCursorTrack {
  const moves: CursorMoveSample[] = [];
  const clicks: CursorClickEvent[] = [];
  const shapes: CursorShapeEvent[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const ev = JSON.parse(line) as {
        tSec?: unknown;
        type?: unknown;
        x?: unknown;
        y?: unknown;
        inBounds?: unknown;
        button?: unknown;
        shape?: unknown;
      };
      const tSec = typeof ev.tSec === "number" && Number.isFinite(ev.tSec) ? ev.tSec : NaN;
      if (!Number.isFinite(tSec)) continue;
      const kind = typeof ev.type === "string" ? ev.type : "";
      const hasXY =
        typeof ev.x === "number" &&
        Number.isFinite(ev.x) &&
        typeof ev.y === "number" &&
        Number.isFinite(ev.y);
      const inBounds = ev.inBounds !== false;

      if (kind === "mouse_move" && hasXY) {
        moves.push({ tSec, x: clamp01(ev.x as number), y: clamp01(ev.y as number), inBounds });
      } else if (kind === "mouse_down" && hasXY) {
        const x = clamp01(ev.x as number);
        const y = clamp01(ev.y as number);
        moves.push({ tSec, x, y, inBounds });
        if (inBounds) {
          clicks.push({
            tSec,
            x,
            y,
            button: typeof ev.button === "string" ? ev.button : "left",
          });
        }
      } else if (kind === "mouse_up" && hasXY) {
        moves.push({ tSec, x: clamp01(ev.x as number), y: clamp01(ev.y as number), inBounds });
      } else if (kind === "cursor_shape") {
        shapes.push({ tSec, shape: normalizeCursorShape(ev.shape) });
      }
    } catch {
      // Ignore malformed trailing lines from interrupted captures
    }
  }

  moves.sort((a, b) => a.tSec - b.tSec);
  clicks.sort((a, b) => a.tSec - b.tSec);
  shapes.sort((a, b) => a.tSec - b.tSec);
  return { moves, clicks, shapes };
}

function upperBound<T extends { tSec: number }>(arr: readonly T[], t: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]!.tSec <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function sampleRawMove(moves: readonly CursorMoveSample[], t: number): { x: number; y: number; inBounds: boolean } {
  const idx = upperBound(moves, t);
  if (idx <= 0) {
    const first = moves[0]!;
    return { x: first.x, y: first.y, inBounds: first.inBounds };
  }
  if (idx >= moves.length) {
    const last = moves[moves.length - 1]!;
    return { x: last.x, y: last.y, inBounds: last.inBounds };
  }
  const prev = moves[idx - 1]!;
  const next = moves[idx]!;
  const span = next.tSec - prev.tSec;
  if (span <= 1e-6 || span > 0.5) {
    return { x: prev.x, y: prev.y, inBounds: prev.inBounds };
  }
  const f = clamp01((t - prev.tSec) / span);
  return {
    x: lerp(prev.x, next.x, f),
    y: lerp(prev.y, next.y, f),
    inBounds: prev.inBounds || next.inBounds,
  };
}

/**
 * Evaluate cursor position (with optional temporal jitter smoothing), shape, press state,
 * and active click ripples at `timeSec` in recording time.
 */
export function evaluateCursorAtTime(
  track: ParsedCursorTrack,
  timeSec: number,
  opts?: Partial<Pick<VideoCursorTrack, "smoothMs" | "hideIdleSec" | "clickRipple" | "timeOffsetSec">>,
): EvaluatedCursorState | null {
  if (track.moves.length === 0) return null;
  const t = timeSec + (opts?.timeOffsetSec ?? 0);
  const smoothSec = Math.max(0, Math.min(0.25, (opts?.smoothMs ?? 45) / 1000));
  const hideIdleSec = Math.max(0, opts?.hideIdleSec ?? 0);
  const wantRipple = opts?.clickRipple !== false;

  const base = sampleRawMove(track.moves, t);
  let x = base.x;
  let y = base.y;

  // Deterministic triangular-weighted moving average over [t - smoothSec, t + smoothSec * 0.35]
  if (smoothSec > 0.002) {
    const taps = 5;
    let sumW = 0;
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < taps; i++) {
      const u = i / (taps - 1); // 0..1
      const dt = lerp(-smoothSec, smoothSec * 0.35, u);
      const w = 1 - Math.abs(dt) / (smoothSec + 1e-4);
      if (w <= 0) continue;
      const s = sampleRawMove(track.moves, t + dt);
      sumW += w;
      sumX += s.x * w;
      sumY += s.y * w;
    }
    if (sumW > 0) {
      x = clamp01(sumX / sumW);
      y = clamp01(sumY / sumW);
    }
  }

  // Idle auto-hide check
  let opacity = base.inBounds ? 1 : 0;
  if (opacity > 0 && hideIdleSec > 0.05) {
    const idx = Math.max(0, upperBound(track.moves, t) - 1);
    let lastActiveSec = track.moves[idx]!.tSec;
    // Walk back slightly if consecutive identical samples were recorded
    const curSample = track.moves[idx]!;
    for (let k = idx - 1; k >= Math.max(0, idx - 240); k--) {
      const m = track.moves[k]!;
      if (Math.hypot(m.x - curSample.x, m.y - curSample.y) > 0.002) {
        lastActiveSec = track.moves[k + 1]!.tSec;
        break;
      }
      lastActiveSec = m.tSec;
    }
    const idle = t - lastActiveSec;
    if (idle > hideIdleSec) {
      opacity = clamp01(1 - (idle - hideIdleSec) / 0.35);
    }
  }

  // Cursor shape lookup
  let shape: CursorShapeKind = "arrow";
  if (track.shapes.length > 0) {
    const sIdx = upperBound(track.shapes, t) - 1;
    if (sIdx >= 0) shape = track.shapes[sIdx]!.shape;
  }

  // Click ripples (last 0.45s) & short press bounce (last 0.12s)
  const rippleDur = 0.45;
  const ripples: ActiveClickRipple[] = [];
  let pressed = false;
  if (track.clicks.length > 0) {
    const endIdx = upperBound(track.clicks, t);
    for (let i = endIdx - 1; i >= 0; i--) {
      const c = track.clicks[i]!;
      const age = t - c.tSec;
      if (age > rippleDur) break;
      if (age >= 0) {
        if (age <= 0.12) pressed = true;
        if (wantRipple) {
          ripples.push({
            x: c.x,
            y: c.y,
            progress: clamp01(age / rippleDur),
            button: c.button,
          });
        }
      }
    }
  }

  if (opacity <= 0.01 && ripples.length === 0) return null;
  return {
    visible: opacity > 0.01,
    x,
    y,
    opacity,
    shape,
    pressed,
    ripples,
  };
}

/**
 * Compute clip-local source pixel crop rectangle for `videoClip.zoomTracks`.
 * Returns `null` when no zoom track is active (identity full frame).
 */
export function computeClipZoomViewport(
  zoomTracks: readonly VideoZoomTrack[] | undefined,
  mediaTimeSec: number,
  elapsedSec: number,
  srcW: number,
  srcH: number,
): SourceCropRect | null {
  if (!zoomTracks || zoomTracks.length === 0 || srcW <= 0 || srcH <= 0) return null;

  let best: SourceCropRect | null = null;
  for (const seg of zoomTracks) {
    const t = seg.timebase === "clip" ? elapsedSec : mediaTimeSec;
    const dur = seg.endSec - seg.startSec;
    if (dur <= 0.02 || t < seg.startSec || t > seg.endSec) continue;

    const target = clamp(seg.zoom ?? 1.8, 1, 5);
    if (target <= 1.005) continue;
    const easeSec = clamp(seg.easeSec ?? 0.35, 0.05, Math.max(0.05, dur / 2));
    const elapsed = t - seg.startSec;
    const remain = seg.endSec - t;
    const k = Math.min(easeInOutCubic(elapsed / easeSec), easeInOutCubic(remain / easeSec));
    if (k <= 0.001) continue;

    const x0 = clamp01(seg.x ?? 0.5);
    const y0 = clamp01(seg.y ?? 0.5);
    const x1 = clamp01(seg.toX ?? x0);
    const y1 = clamp01(seg.toY ?? y0);
    const holdSpan = Math.max(0.001, dur - easeSec * 2);
    const pan = easeInOutCubic((elapsed - easeSec) / holdSpan);
    const fx = lerp(x0, x1, pan);
    const fy = lerp(y0, y1, pan);

    const zoom = 1 + (target - 1) * k;
    const sw = srcW / zoom;
    const sh = srcH / zoom;
    const cx = lerp(0.5, fx, k) * srcW;
    const cy = lerp(0.5, fy, k) * srcH;
    const sx = clamp(cx - sw / 2, 0, Math.max(0, srcW - sw));
    const sy = clamp(cy - sh / 2, 0, Math.max(0, srcH - sh));

    if (!best || zoom > best.zoom) {
      best = { sx, sy, sw, sh, zoom };
    }
  }
  return best;
}

/**
 * Project a recorded point through source rotation, corrected dimensions/crop, and destination fit.
 */
export function projectCursorIntoContentRect(
  normX: number,
  normY: number,
  srcW: number,
  srcH: number,
  srcCrop: SourceCropRect | null,
  dest: DestContentRect,
  sourceRotate: VideoSourceRotation = 0,
): { px: number; py: number } {
  switch (sourceRotate) {
    case 90: [normX, normY] = [1 - normY, normX]; break;
    case 180: [normX, normY] = [1 - normX, 1 - normY]; break;
    case 270: [normX, normY] = [normY, 1 - normX]; break;
  }
  const sx = srcCrop ? srcCrop.sx : 0;
  const sy = srcCrop ? srcCrop.sy : 0;
  const sw = srcCrop ? srcCrop.sw : srcW;
  const sh = srcCrop ? srcCrop.sh : srcH;
  const srcPx = normX * srcW;
  const srcPy = normY * srcH;
  const u = (srcPx - sx) / Math.max(1, sw);
  const v = (srcPy - sy) / Math.max(1, sh);
  return {
    px: dest.dx + u * dest.dw,
    py: dest.dy + v * dest.dh,
  };
}

/**
 * Draw crisp vector cursor + expanding click ripples in the video clip's local canvas space.
 */
export function drawVectorCursor(
  ctx: CanvasRenderingContext2D,
  state: EvaluatedCursorState,
  srcW: number,
  srcH: number,
  srcCrop: SourceCropRect | null,
  dest: DestContentRect,
  opts: {
    sourceRotate?: VideoSourceRotation;
    style: "macos" | "windows" | "dot";
    scale: number;
    canvasScale: number;
    rippleColor: string;
  },
): void {
  const unit = Math.max(0.45, opts.canvasScale) * clamp(opts.scale, 0.4, 3);

  // 1. Click ripples (drawn under cursor tip)
  for (const r of state.ripples) {
    const pt = projectCursorIntoContentRect(r.x, r.y, srcW, srcH, srcCrop, dest, opts.sourceRotate);
    const easeOut = 1 - (1 - r.progress) ** 3;
    const radius = (6 + easeOut * 34) * unit;
    const alpha = (1 - r.progress) * 0.78;
    ctx.save();
    ctx.globalAlpha *= alpha;
    ctx.strokeStyle = opts.rippleColor;
    ctx.lineWidth = Math.max(1.5, (3.0 - r.progress * 1.6) * unit);
    ctx.beginPath();
    ctx.arc(pt.px, pt.py, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = opts.rippleColor;
    ctx.globalAlpha *= 0.25;
    ctx.beginPath();
    ctx.arc(pt.px, pt.py, radius * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (!state.visible) return;
  const tip = projectCursorIntoContentRect(state.x, state.y, srcW, srcH, srcCrop, dest, opts.sourceRotate);
  const pressScale = state.pressed ? 0.88 : 1.0;
  const s = unit * pressScale;

  ctx.save();
  ctx.globalAlpha *= state.opacity;
  ctx.translate(tip.px, tip.py);
  ctx.shadowColor = "rgba(0, 0, 0, 0.42)";
  ctx.shadowBlur = 8 * s;
  ctx.shadowOffsetX = 1.5 * s;
  ctx.shadowOffsetY = 3 * s;

  if (opts.style === "dot") {
    const r = 11 * s;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fill();
    ctx.lineWidth = 2.4 * s;
    ctx.strokeStyle = opts.rippleColor;
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (state.shape === "ibeam") {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 4.2 * s;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-5 * s, -12 * s);
    ctx.lineTo(5 * s, -12 * s);
    ctx.moveTo(0, -12 * s);
    ctx.lineTo(0, 12 * s);
    ctx.moveTo(-5 * s, 12 * s);
    ctx.lineTo(5 * s, 12 * s);
    ctx.stroke();

    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "#111318";
    ctx.lineWidth = 2.0 * s;
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (state.shape === "crosshair") {
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 4 * s;
    ctx.beginPath();
    ctx.moveTo(-12 * s, 0);
    ctx.lineTo(12 * s, 0);
    ctx.moveTo(0, -12 * s);
    ctx.lineTo(0, 12 * s);
    ctx.stroke();

    ctx.shadowColor = "transparent";
    ctx.strokeStyle = "#111318";
    ctx.lineWidth = 1.8 * s;
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Crisp macOS (dark fill, white border) or Windows (white fill, dark border) pointer arrow
  const isMac = opts.style === "macos";
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 26 * s);
  ctx.lineTo(6.6 * s, 20.4 * s);
  ctx.lineTo(11.4 * s, 30.2 * s);
  ctx.lineTo(15.2 * s, 28.2 * s);
  ctx.lineTo(10.4 * s, 18.4 * s);
  ctx.lineTo(18.6 * s, 18.4 * s);
  ctx.closePath();

  ctx.fillStyle = isMac ? "#111318" : "#ffffff";
  ctx.strokeStyle = isMac ? "#ffffff" : "#111318";
  ctx.lineWidth = 2.2 * s;
  ctx.lineJoin = "round";
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}
