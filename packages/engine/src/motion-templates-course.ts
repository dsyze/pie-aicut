import type { MotionCardItem } from "@mappie/schema";
import {
  clamp01,
  drawCardSurface,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  motionClock,
  resolveCardBox,
  roundedRect,
  setFont,
  withAlpha,
  type MotionFrame,
} from "./motion-kit.js";
import type { EditorialActive, EditorialBounds } from "./motion-templates-editorial.js";

/**
 * Pie AICut · Course Focus Kit — tutorial annotation motion components.
 *
 *  - `keystroke-badge`  Keycap combo (Ctrl + Shift + P) that pops in and physically "presses".
 *  - `cursor-click`     Animated mouse cursor gliding through normalized waypoints with click ripples.
 *  - `pen-annotate`     Teacher's marker: hand-drawn circle / box / underline / arrow / check / cross.
 *
 * Coordinates are normalized frame coordinates (0..1), identical to `regionBox` and `layout_dump`
 * normBoxes, so agents can point at any rendered element precisely. Fully deterministic.
 */

export const COURSE_TEMPLATES = new Set<string>(["keystroke-badge", "cursor-click", "pen-annotate"]);

export function renderCourseCard(f: MotionFrame, active: EditorialActive): EditorialBounds | null {
  switch (active.card.template) {
    case "keystroke-badge":
      return renderKeystrokeBadge(f, active);
    case "cursor-click":
      return renderCursorClick(f, active);
    case "pen-annotate":
      return renderPenAnnotate(f, active);
    default:
      return null;
  }
}

function box(card: MotionCardItem, x: number, y: number, w: number, h: number): EditorialBounds {
  return { id: card.id, template: card.template, title: card.title, anchor: card.anchor, x, y, width: w, height: h };
}

/** Deterministic 0..1 noise from a string + index (stable jitter for hand-drawn strokes). */
function hashNoise(seed: string, i: number): number {
  let h = 2166136261;
  for (let k = 0; k < seed.length; k++) h = Math.imul(h ^ seed.charCodeAt(k), 16777619);
  h = Math.imul(h ^ (i * 374761393), 668265263);
  h ^= h >>> 13;
  return ((h >>> 0) % 10000) / 10000;
}

const KEY_GLYPHS: Record<string, string> = {
  cmd: "⌘",
  command: "⌘",
  option: "⌥",
  opt: "⌥",
  shift: "⇧",
  enter: "↵",
  return: "↵",
  tab: "⇥",
  esc: "Esc",
  escape: "Esc",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  backspace: "⌫",
  delete: "⌦",
  space: "Space",
};

/** Human key label: keeps user text but maps common names to glyph + name (e.g. "⇧ Shift"). */
export function formatKeyLabel(raw: string): string {
  const t = raw.trim();
  const g = KEY_GLYPHS[t.toLowerCase()];
  if (!g) return t.length === 1 ? t.toUpperCase() : t;
  if (g === t || g.length > 1 || g === "⌘") return g;
  return `${g} ${t.charAt(0).toUpperCase()}${t.slice(1).toLowerCase()}`;
}

/* ------------------------------------------------------------------------------------------------
 * keystroke-badge
 * ---------------------------------------------------------------------------------------------- */
function renderKeystrokeBadge(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = card.accentColor || theme.accent;
  const keys = (card.items.length > 0 ? card.items.map((it) => it.label) : ["Ctrl", "K"]).map(formatKeyLabel).slice(0, 5);
  const n = keys.length;

  const keyH = 66 * s;
  const keyPad = 22 * s;
  const plusW = 34 * s;
  const depth = 7 * s;
  setFont(ctx, 700, 28 * s, theme.fontSans);
  const keyWs = keys.map((k) => Math.max(keyH, ctx.measureText(k).width + keyPad * 2));
  const keysW = keyWs.reduce((a, b) => a + b, 0) + plusW * (n - 1);

  const titlePx = 28 * s;
  setFont(ctx, 600, titlePx, theme.fontSans);
  const titleW = card.title ? ctx.measureText(card.title).width : 0;
  const kickerPx = 15 * s;
  const stacked = portrait || keysW + titleW > width * 0.72;
  const pad = 22 * s;
  const gap = 26 * s;
  const contentW = stacked ? Math.max(keysW, titleW) : keysW + (card.title ? gap + titleW : 0);
  const w = Math.min(width * 0.92, contentW + pad * 2);
  const kickerH = card.kicker ? kickerPx + 12 * s : 0;
  const h = pad * 2 + kickerH + keyH + depth + (stacked && card.title ? titlePx * 1.5 + 8 * s : 0);
  const anchor = card.anchor === "center" ? "lower-third" : card.anchor;
  const [x, y0] = resolveCardBox(f, anchor, w, h);

  const enter = easeOutCubic(clock.at(0, 0.35));
  const y = y0 + (1 - enter) * 22 * s;
  ctx.save();
  ctx.globalAlpha *= enter;
  drawCardSurface(f, x, y, w, h, { radius: Math.min(theme.radius + 6, 22) });
  ctx.restore();

  let cy = y + pad;
  if (card.kicker) {
    setFont(ctx, 700, kickerPx, theme.fontSans);
    ctx.fillStyle = theme.textFaint;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(card.kicker.toUpperCase(), x + pad, cy, w - pad * 2);
    cy += kickerH;
  }

  const popStart = 0.15;
  const popStep = 0.12;
  const pressAt = popStart + n * popStep + 0.15;
  const pressDur = 0.22;
  const pressT = clock.at(pressAt, pressDur);
  const press = Math.sin(clamp01(pressT) * Math.PI); // 0→1→0 key travel
  const pressedOnce = clock.elapsed >= pressAt;

  let kx = x + pad + (stacked ? (w - pad * 2 - keysW) / 2 : 0);
  keys.forEach((label, i) => {
    const kw = keyWs[i]!;
    const pop = easeOutBack(clock.at(popStart + i * popStep, 0.32));
    if (pop > 0.001) {
      ctx.save();
      const kcx = kx + kw / 2;
      const kcy = cy + keyH / 2;
      ctx.translate(kcx, kcy);
      ctx.scale(Math.max(0.01, pop), Math.max(0.01, pop));
      ctx.translate(-kcx, -kcy);
      const travel = press * (depth - 1.5 * s);
      // Key skirt (depth)
      roundedRect(ctx, kx, cy + depth, kw, keyH, 12 * s);
      ctx.fillStyle = withAlpha(theme.mode === "light" ? "#000000" : "#000000", theme.mode === "light" ? 0.18 : 0.45);
      ctx.fill();
      // Key cap
      roundedRect(ctx, kx, cy + travel, kw, keyH, 12 * s);
      ctx.fillStyle = pressedOnce ? theme.surfaceRaised : theme.surfaceRaised;
      ctx.fill();
      if (pressedOnce) {
        ctx.fillStyle = withAlpha(accent, 0.16 + press * 0.22);
        ctx.fill();
      }
      ctx.lineWidth = (pressedOnce ? 2.5 : 1.5) * s;
      ctx.strokeStyle = pressedOnce ? accent : theme.hairline;
      ctx.stroke();
      // Top sheen
      const sheen = ctx.createLinearGradient(0, cy + travel, 0, cy + travel + keyH);
      sheen.addColorStop(0, withAlpha("#ffffff", theme.mode === "light" ? 0.5 : 0.08));
      sheen.addColorStop(1, withAlpha("#ffffff", 0));
      roundedRect(ctx, kx + 2 * s, cy + travel + 2 * s, kw - 4 * s, keyH * 0.5, 10 * s);
      ctx.fillStyle = sheen;
      ctx.fill();
      // Label
      setFont(ctx, 700, 28 * s, theme.fontSans);
      ctx.fillStyle = pressedOnce ? accent : theme.text;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, kcx, cy + travel + keyH / 2 + 1 * s);
      // Press glow ring
      if (press > 0.01) {
        roundedRect(ctx, kx - 5 * s, cy + travel - 5 * s, kw + 10 * s, keyH + 10 * s, 16 * s);
        ctx.strokeStyle = withAlpha(accent, 0.45 * press);
        ctx.lineWidth = 4 * s;
        ctx.stroke();
      }
      ctx.restore();
    }
    kx += kw;
    if (i < n - 1) {
      const pa = clock.at(popStart + i * popStep + 0.08, 0.25);
      ctx.save();
      ctx.globalAlpha *= pa;
      setFont(ctx, 600, 26 * s, theme.fontSans);
      ctx.fillStyle = theme.textFaint;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("+", kx + plusW / 2, cy + keyH / 2);
      ctx.restore();
      kx += plusW;
    }
  });

  if (card.title) {
    const tA = easeOutCubic(clock.at(pressAt + 0.05, 0.4));
    ctx.save();
    ctx.globalAlpha *= tA;
    setFont(ctx, 600, titlePx, theme.fontSans);
    ctx.fillStyle = theme.text;
    ctx.textBaseline = "middle";
    if (stacked) {
      ctx.textAlign = "center";
      ctx.fillText(card.title, x + w / 2, cy + keyH + depth + 8 * s + titlePx * 0.75, w - pad * 2);
    } else {
      ctx.textAlign = "left";
      ctx.fillText(card.title, x + pad + keysW + gap + (1 - tA) * -10 * s, cy + keyH / 2 + depth / 2, w - pad * 2 - keysW - gap);
    }
    ctx.restore();
  }
  return box(card, x, y, w, h);
}

/* ------------------------------------------------------------------------------------------------
 * cursor-click
 * ---------------------------------------------------------------------------------------------- */
interface CursorStop {
  x: number;
  y: number;
  click: boolean;
  label?: string;
}

/** Timing of each stop: arrival time (seconds since card start). */
export function computeCursorSchedule(n: number, totalSec: number): { arrive: number[]; leave: number[] } {
  const lead = 0.25;
  const tail = Math.min(0.8, totalSec * 0.15);
  const usable = Math.max(0.4, totalSec - lead - tail);
  const segs = Math.max(1, n - 1);
  const per = usable / segs;
  const arrive: number[] = [];
  const leave: number[] = [];
  for (let i = 0; i < n; i++) {
    arrive.push(i === 0 ? lead : lead + per * (i - 1) + per * 0.62);
    leave.push(i === n - 1 ? totalSec + 10 : lead + per * i);
  }
  return { arrive, leave };
}

function drawCursorArrow(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, pressScale: number): void {
  const k = (size / 24) * pressScale;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 19);
  ctx.lineTo(4.6, 14.8);
  ctx.lineTo(8, 22.2);
  ctx.lineTo(11.2, 20.8);
  ctx.lineTo(7.9, 13.6);
  ctx.lineTo(14, 13.6);
  ctx.closePath();
  ctx.shadowColor = "rgba(0,0,0,0.45)";
  ctx.shadowBlur = 6;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "#ffffff";
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = "#111111";
  ctx.stroke();
  ctx.restore();
}

function renderCursorClick(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = card.accentColor || theme.accent;
  const stops: CursorStop[] = (card.points && card.points.length > 0
    ? card.points
    : card.target
      ? [{ x: card.target[0], y: card.target[1], click: true }]
      : [{ x: 0.5, y: 0.5, click: true }]
  ).map((p) => ({ x: p.x * width, y: p.y * height, click: p.click ?? true, label: "label" in p ? p.label : undefined }));
  const n = stops.length;
  const { arrive, leave } = computeCursorSchedule(n, clock.total);
  const t = clock.elapsed;

  // Current position along a gently curved path
  let cx = stops[0]!.x;
  let cy = stops[0]!.y;
  let seg = 0;
  for (let i = 1; i < n; i++) {
    if (t >= leave[i - 1]!) seg = i;
  }
  if (seg >= 1 && t < arrive[seg]!) {
    const a = stops[seg - 1]!;
    const b = stops[seg]!;
    const u = easeInOutCubic((t - leave[seg - 1]!) / Math.max(0.01, arrive[seg]! - leave[seg - 1]!));
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const ctrlX = (a.x + b.x) / 2 - dy * 0.12;
    const ctrlY = (a.y + b.y) / 2 + dx * 0.12;
    cx = (1 - u) * (1 - u) * a.x + 2 * (1 - u) * u * ctrlX + u * u * b.x;
    cy = (1 - u) * (1 - u) * a.y + 2 * (1 - u) * u * ctrlY + u * u * b.y;
  } else {
    cx = stops[seg]!.x;
    cy = stops[seg]!.y;
  }

  // Faint traveled trail
  ctx.save();
  ctx.setLineDash([3 * s, 7 * s]);
  ctx.lineCap = "round";
  ctx.strokeStyle = withAlpha(accent, 0.35);
  ctx.lineWidth = 2.5 * s;
  ctx.beginPath();
  ctx.moveTo(stops[0]!.x, stops[0]!.y);
  for (let i = 1; i <= seg; i++) {
    const a = stops[i - 1]!;
    const b = stops[i]!;
    const done = t >= arrive[i]!;
    const tx = done ? b.x : cx;
    const ty = done ? b.y : cy;
    ctx.quadraticCurveTo((a.x + tx) / 2 - (ty - a.y) * 0.12, (a.y + ty) / 2 + (tx - a.x) * 0.12, tx, ty);
  }
  ctx.stroke();
  ctx.restore();

  // Click ripples + press scale
  let pressScale = 1;
  stops.forEach((st, i) => {
    if (!st.click) return;
    const tc = arrive[i]! + 0.05;
    const dt = t - tc;
    if (dt < 0 || dt > 0.9) return;
    if (dt < 0.16) pressScale = Math.min(pressScale, 1 - 0.18 * Math.sin((dt / 0.16) * Math.PI));
    for (const [delay, maxR, a] of [
      [0, 42, 0.55],
      [0.12, 64, 0.35],
    ] as const) {
      const u = clamp01((dt - delay) / 0.6);
      if (u <= 0 || u >= 1) continue;
      ctx.beginPath();
      ctx.arc(st.x, st.y, easeOutCubic(u) * maxR * s, 0, Math.PI * 2);
      ctx.strokeStyle = withAlpha(accent, a * (1 - u));
      ctx.lineWidth = 4 * s * (1 - u * 0.6);
      ctx.stroke();
    }
    const dotU = clamp01(dt / 0.35);
    ctx.beginPath();
    ctx.arc(st.x, st.y, 9 * s * (1 - dotU * 0.4), 0, Math.PI * 2);
    ctx.fillStyle = withAlpha(accent, 0.55 * (1 - dotU));
    ctx.fill();
  });

  // Tooltip at the current (or last reached) stop
  let reached = -1;
  for (let i = 0; i < n; i++) if (t >= arrive[i]!) reached = i;
  if (reached >= 0 && reached === seg && stops[reached]!.label) {
    const st = stops[reached]!;
    const la = easeOutCubic((t - arrive[reached]!) / 0.3);
    const px = 18 * s;
    setFont(ctx, 600, 22 * s, theme.fontSans);
    const tw = ctx.measureText(st.label!).width + px * 2;
    const th = 44 * s;
    let tx = st.x + 26 * s;
    let ty = st.y + 30 * s;
    if (tx + tw > width - 12 * s) tx = st.x - tw - 14 * s;
    if (ty + th > height - 12 * s) ty = st.y - th - 18 * s;
    ctx.save();
    ctx.globalAlpha *= la;
    ctx.translate(0, (1 - la) * 8 * s);
    roundedRect(ctx, tx, ty, tw, th, th / 2);
    ctx.shadowColor = "rgba(0,0,0,0.35)";
    ctx.shadowBlur = 14 * s;
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.fillStyle = theme.onAccent;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(st.label!, tx + px, ty + th / 2 + 1 * s);
    ctx.restore();
  }

  const appear = easeOutCubic(clock.at(0, 0.25));
  ctx.save();
  ctx.globalAlpha *= appear;
  drawCursorArrow(ctx, cx, cy, 34 * s, pressScale);
  ctx.restore();

  const xs = stops.map((p) => p.x);
  const ys = stops.map((p) => p.y);
  const bx = Math.min(...xs) - 20 * s;
  const by = Math.min(...ys) - 20 * s;
  return box(card, bx, by, Math.max(...xs) - bx + 40 * s, Math.max(...ys) - by + 50 * s);
}

/* ------------------------------------------------------------------------------------------------
 * pen-annotate
 * ---------------------------------------------------------------------------------------------- */
type Stroke = Array<[number, number]>;

/** Build hand-drawn stroke polylines (pixel space) for a pen shape. Exported for tests. */
export function buildPenStrokes(
  shape: NonNullable<MotionCardItem["penShape"]>,
  pts: Array<[number, number]>,
  sizePx: number,
  seed: string,
): Stroke[] {
  const j = (i: number, amp: number) => (hashNoise(seed, i) - 0.5) * 2 * amp;
  const [a, b] = [pts[0]!, pts[1] ?? pts[0]!];
  if (shape === "circle") {
    const cx = (a[0] + b[0]) / 2;
    const cy = (a[1] + b[1]) / 2;
    const rx = Math.max(sizePx, Math.abs(b[0] - a[0]) / 2) * 1.16;
    const ry = Math.max(sizePx * 0.6, Math.abs(b[1] - a[1]) / 2) * 1.22;
    const start = -Math.PI * 0.62 + j(1, 0.2);
    const turns = 1.12;
    const stroke: Stroke = [];
    const steps = 72;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const ang = start + u * turns * Math.PI * 2;
      const wob = 1 + 0.04 * Math.sin(u * 9 + hashNoise(seed, 3) * 6) + u * 0.05;
      stroke.push([cx + Math.cos(ang) * rx * wob, cy + Math.sin(ang) * ry * wob]);
    }
    return [stroke];
  }
  if (shape === "box") {
    const x0 = Math.min(a[0], b[0]) - sizePx * 0.18;
    const y0 = Math.min(a[1], b[1]) - sizePx * 0.18;
    const x1 = Math.max(a[0], b[0]) + sizePx * 0.18;
    const y1 = Math.max(a[1], b[1]) + sizePx * 0.18;
    const o = sizePx * 0.12;
    return [
      [[x0 - o, y0 + j(1, 3)], [x1 + o, y0 + j(2, 3)]],
      [[x1 + j(3, 3), y0 - o], [x1 + j(4, 3), y1 + o]],
      [[x1 + o, y1 + j(5, 3)], [x0 - o, y1 + j(6, 3)]],
      [[x0 + j(7, 3), y1 + o], [x0 + j(8, 3), y0 - o]],
    ].map((seg) => densify(seg as Stroke, 12, seed, 0.8));
  }
  if (shape === "underline") {
    const stroke: Stroke = [];
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      stroke.push([
        a[0] + (b[0] - a[0]) * u,
        a[1] + (b[1] - a[1]) * u + Math.sin(u * Math.PI * 2.2 + hashNoise(seed, 2) * 3) * sizePx * 0.06,
      ]);
    }
    return [stroke];
  }
  if (shape === "arrow") {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    const bend = 0.18 * (hashNoise(seed, 5) > 0.5 ? 1 : -1);
    const ctrl: [number, number] = [(a[0] + b[0]) / 2 - dy * bend, (a[1] + b[1]) / 2 + dx * bend];
    const body: Stroke = [];
    for (let i = 0; i <= 40; i++) {
      const u = i / 40;
      body.push([
        (1 - u) * (1 - u) * a[0] + 2 * (1 - u) * u * ctrl[0] + u * u * b[0],
        (1 - u) * (1 - u) * a[1] + 2 * (1 - u) * u * ctrl[1] + u * u * b[1],
      ]);
    }
    const tanX = b[0] - ctrl[0];
    const tanY = b[1] - ctrl[1];
    const ang = Math.atan2(tanY, tanX);
    const head = Math.min(len * 0.3, sizePx * 0.55);
    const wing = (sgn: number): Stroke => [
      [b[0] - Math.cos(ang + sgn * 0.5) * head, b[1] - Math.sin(ang + sgn * 0.5) * head],
      [b[0], b[1]],
    ];
    return [body, wing(1), wing(-1)];
  }
  if (shape === "check") {
    const c = a;
    const r = sizePx * 0.5;
    return [
      densify([[c[0] - r, c[1]], [c[0] - r * 0.25, c[1] + r * 0.7]], 8, seed, 0.6),
      densify([[c[0] - r * 0.25, c[1] + r * 0.7], [c[0] + r * 1.05, c[1] - r * 0.9]], 14, seed, 0.6),
    ];
  }
  // cross
  const c = a;
  const r = sizePx * 0.45;
  return [
    densify([[c[0] - r, c[1] - r], [c[0] + r, c[1] + r]], 12, seed, 0.6),
    densify([[c[0] + r, c[1] - r], [c[0] - r, c[1] + r]], 12, seed, 0.6),
  ];
}

function densify(seg: Stroke, steps: number, seed: string, amp: number): Stroke {
  const [p, q] = [seg[0]!, seg[seg.length - 1]!];
  const out: Stroke = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const wob = Math.sin(u * Math.PI) * (hashNoise(seed, i + 11) - 0.5) * amp * 2;
    out.push([p[0] + (q[0] - p[0]) * u + wob, p[1] + (q[1] - p[1]) * u + wob]);
  }
  return out;
}

function strokeLength(st: Stroke): number {
  let L = 0;
  for (let i = 1; i < st.length; i++) L += Math.hypot(st[i]![0] - st[i - 1]![0], st[i]![1] - st[i - 1]![1]);
  return L;
}

function drawPartial(ctx: CanvasRenderingContext2D, st: Stroke, budget: number): number {
  if (st.length < 2 || budget <= 0) return budget;
  ctx.beginPath();
  ctx.moveTo(st[0]![0], st[0]![1]);
  for (let i = 1; i < st.length; i++) {
    const [x0, y0] = st[i - 1]!;
    const [x1, y1] = st[i]!;
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d >= budget) {
      const u = budget / Math.max(1e-6, d);
      ctx.lineTo(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u);
      ctx.stroke();
      return 0;
    }
    ctx.lineTo(x1, y1);
    budget -= d;
  }
  ctx.stroke();
  return budget;
}

const HAND_FONT = `"Kalam", "Segoe Print", "Comic Sans MS", "KaiTi", "STKaiti", "Kaiti SC", cursive`;

function renderPenAnnotate(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const color = card.accentColor || theme.negative || theme.accent;
  const shape = card.penShape ?? "circle";
  const minDim = Math.min(width, height);

  let pts: Array<[number, number]>;
  if (card.points && card.points.length > 0) {
    pts = card.points.slice(0, 2).map((p) => [p.x * width, p.y * height] as [number, number]);
  } else {
    const [tx, ty] = card.target ?? [0.5, 0.5];
    const rr = (card.targetRadius ?? 0.08) * minDim;
    pts =
      shape === "underline" || shape === "arrow"
        ? [
            [tx * width - rr, ty * height],
            [tx * width + rr, ty * height],
          ]
        : [
            [tx * width - rr, ty * height - rr * 0.6],
            [tx * width + rr, ty * height + rr * 0.6],
          ];
  }
  if (shape === "check" || shape === "cross") {
    const cx = pts.length > 1 ? (pts[0]![0] + pts[1]![0]) / 2 : pts[0]![0];
    const cy = pts.length > 1 ? (pts[0]![1] + pts[1]![1]) / 2 : pts[0]![1];
    pts = [[cx, cy]];
  }
  const sizePx = (card.targetRadius ?? 0.05) * minDim * (shape === "check" || shape === "cross" ? 1.6 : 1);
  const strokes = buildPenStrokes(shape, pts, Math.max(24 * s, sizePx), card.id);
  const total = strokes.reduce((acc, st) => acc + strokeLength(st), 0);
  const drawDur = Math.min(0.9, Math.max(0.35, clock.total * 0.25));
  const reveal = easeInOutCubic(clock.at(0.05, drawDur));

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  // Soft marker bleed underneath, then crisp core stroke
  for (const [lw, alpha] of [
    [11, 0.22],
    [6, 0.95],
  ] as const) {
    ctx.strokeStyle = withAlpha(color, alpha);
    ctx.lineWidth = lw * s;
    let budget = total * reveal;
    for (const st of strokes) {
      if (budget <= 0) break;
      budget = drawPartial(ctx, st, budget);
    }
  }
  ctx.restore();

  const all = strokes.flat();
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const bx = Math.min(...xs);
  const by = Math.min(...ys);
  const bw = Math.max(...xs) - bx;
  const bh = Math.max(...ys) - by;

  if (card.title) {
    const la = easeOutCubic(clock.at(0.05 + drawDur * 0.8, 0.35));
    ctx.save();
    ctx.globalAlpha *= la;
    setFont(ctx, 700, 34 * s, HAND_FONT);
    ctx.fillStyle = color;
    ctx.textBaseline = "alphabetic";
    let lx: number;
    let ly: number;
    if (shape === "arrow") {
      // Label at the arrow tail
      lx = pts[0]![0];
      ly = pts[0]![1] + (pts[0]![1] < (pts[1]?.[1] ?? 0) ? -16 * s : 42 * s);
      ctx.textAlign = "center";
    } else {
      ctx.textAlign = "left";
      lx = bx + bw + 14 * s;
      ly = by + 30 * s;
      const tw = ctx.measureText(card.title).width;
      if (lx + tw > width - 16 * s) {
        ctx.textAlign = "right";
        lx = bx - 14 * s;
      }
      if (shape === "underline") {
        ctx.textAlign = "left";
        lx = bx;
        ly = by + bh + 44 * s;
      }
    }
    ctx.translate(0, (1 - la) * 6 * s);
    ctx.fillText(card.title, Math.max(16 * s, Math.min(width - 16 * s, lx)), Math.max(40 * s, Math.min(height - 16 * s, ly)));
    ctx.restore();
  }
  return box(card, bx - 8 * s, by - 8 * s, bw + 16 * s, bh + 16 * s);
}
