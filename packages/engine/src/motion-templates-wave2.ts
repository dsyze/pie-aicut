import type { MotionAnchor, MotionCardItem, ThemeTokens } from "@mappie/schema";
import { drawVectorIcon } from "./icon-renderer.js";
import {
  cardTextIsCjk,
  clamp01,
  countDecimals,
  detectSentiment,
  drawCardSurface,
  easeInOutCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  fitFontPx,
  formatNumber,
  motionClock,
  resolveCardBox,
  roundedRect,
  safePads,
  scaledWidthCap,
  setFont,
  setTracking,
  withAlpha,
  wrapText,
  type MotionFrame,
} from "./motion-kit.js";
import type { EditorialActive, EditorialBounds } from "./motion-templates-editorial.js";

/**
 * Pie AICut official "Editorial Pack — Wave 2" motion components.
 *
 * Five orthogonal, theme-decoupled templates covering real-shot MP4 callouts,
 * structured takeaways, proportional breakdowns, multi-column spec tables, and
 * frameless kinetic typography:
 *  - callout-spotlight
 *  - bullet-list
 *  - donut-chart
 *  - data-table
 *  - kinetic-callout
 */

export const WAVE2_TEMPLATES = new Set<string>([
  "callout-spotlight",
  "bullet-list",
  "donut-chart",
  "data-table",
  "kinetic-callout",
]);

export function renderWave2Card(f: MotionFrame, active: EditorialActive): EditorialBounds | null {
  switch (active.card.template) {
    case "callout-spotlight":
      return renderCalloutSpotlight(f, active);
    case "bullet-list":
      return renderBulletList(f, active);
    case "donut-chart":
      return renderDonutChart(f, active);
    case "data-table":
      return renderDataTable(f, active);
    case "kinetic-callout":
      return renderKineticCallout(f, active);
    default:
      return null;
  }
}

function box(card: MotionCardItem, x: number, y: number, w: number, h: number): EditorialBounds {
  return { id: card.id, template: card.template, title: card.title, anchor: card.anchor, x, y, width: w, height: h };
}

function accentOf(f: MotionFrame, card: MotionCardItem): string {
  return card.accentColor || f.theme.accent;
}

function drawFootnote(f: MotionFrame, text: string | undefined, x: number, y: number, maxW: number): void {
  if (!text) return;
  const { ctx, theme, s } = f;
  setFont(ctx, 500, 15 * s, theme.fontSans);
  ctx.fillStyle = theme.textFaint;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillText(text, x, y, maxW);
}

/* ================================================================================================
 * Pure layout / math helpers (exported for unit tests)
 * ============================================================================================== */

export interface SpotlightPlacementInput {
  width: number;
  height: number;
  padX: number;
  padTop: number;
  padBottom: number;
  tx: number;
  ty: number;
  radius: number;
  cardW: number;
  cardH: number;
  portrait: boolean;
  anchor: MotionAnchor;
  scale: number;
}

export interface SpotlightPlacement {
  cx: number;
  cy: number;
  /** Which card edge faces the target ("left" | "right" | "top" | "bottom"). */
  attachEdge: "left" | "right" | "top" | "bottom";
  /** Leader line polyline: ring edge -> elbow knee -> card attachment point. */
  p0: [number, number];
  p1: [number, number];
  p2: [number, number];
}

export function computeSpotlightPlacement(inp: SpotlightPlacementInput): SpotlightPlacement {
  const { width, height, padX, padTop, padBottom, tx, ty, radius, cardW, cardH, portrait, anchor, scale } = inp;
  const minX = padX;
  const maxX = Math.max(minX, width - padX - cardW);
  const minY = padTop;
  const maxY = Math.max(minY, height - padBottom - cardH);
  const clampX = (v: number) => Math.max(minX, Math.min(maxX, v));
  const clampY = (v: number) => Math.max(minY, Math.min(maxY, v));
  const gap = 58 * scale;

  let cx = minX;
  let cy = minY;

  if (anchor !== "center") {
    if (anchor === "top-left") {
      cx = minX;
      cy = minY;
    } else if (anchor === "top-right") {
      cx = maxX;
      cy = minY;
    } else if (anchor === "bottom-right") {
      cx = maxX;
      cy = maxY;
    } else if (anchor === "bottom-left") {
      cx = minX;
      cy = maxY;
    } else {
      // lower-third
      cx = clampX((width - cardW) / 2);
      cy = maxY;
    }
  } else if (portrait) {
    const spaceBelow = height - padBottom - (ty + radius + gap);
    const spaceAbove = ty - radius - gap - padTop;
    if (spaceBelow >= cardH || spaceBelow >= spaceAbove) {
      cy = clampY(ty + radius + gap);
    } else {
      cy = clampY(ty - radius - gap - cardH);
    }
    cx = clampX((width - cardW) / 2);
  } else {
    const spaceRight = width - padX - (tx + radius + gap);
    const spaceLeft = tx - radius - gap - padX;
    if (Math.max(spaceRight, spaceLeft) >= cardW) {
      cx = spaceRight >= spaceLeft ? clampX(tx + radius + gap) : clampX(tx - radius - gap - cardW);
      cy = clampY(ty - cardH * 0.44);
    } else {
      const spaceBelow = height - padBottom - (ty + radius + gap);
      const spaceAbove = ty - radius - gap - padTop;
      cy = spaceBelow >= spaceAbove ? clampY(ty + radius + gap) : clampY(ty - radius - gap - cardH);
      cx = clampX(tx - cardW / 2);
    }
  }

  // Pick card attachment edge facing the spotlight center
  const cardMidX = cx + cardW / 2;
  const cardMidY = cy + cardH / 2;
  const dx = cardMidX - tx;
  const dy = cardMidY - ty;

  let attachEdge: "left" | "right" | "top" | "bottom";
  let p2: [number, number];
  if (Math.abs(dx) * cardH >= Math.abs(dy) * cardW) {
    if (dx >= 0) {
      attachEdge = "left";
      p2 = [cx, Math.max(cy + 28 * scale, Math.min(cy + cardH - 28 * scale, ty))];
    } else {
      attachEdge = "right";
      p2 = [cx + cardW, Math.max(cy + 28 * scale, Math.min(cy + cardH - 28 * scale, ty))];
    }
  } else if (dy >= 0) {
    attachEdge = "top";
    p2 = [Math.max(cx + 36 * scale, Math.min(cx + cardW - 36 * scale, tx)), cy];
  } else {
    attachEdge = "bottom";
    p2 = [Math.max(cx + 36 * scale, Math.min(cx + cardW - 36 * scale, tx)), cy + cardH];
  }

  // Compute start point on outer reticle ring and a crisp 2-segment bent elbow
  const ringR = radius + 6 * scale;
  const vx = p2[0] - tx;
  const vy = p2[1] - ty;
  const dist = Math.hypot(vx, vy) || 1;
  const ux = vx / dist;
  const uy = vy / dist;
  const p0: [number, number] = [tx + ux * ringR, ty + uy * ringR];

  let p1: [number, number];
  if (dist <= ringR + 18 * scale) {
    p1 = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2];
  } else if (attachEdge === "left" || attachEdge === "right") {
    const dirX = attachEdge === "left" ? 1 : -1;
    const elbowX = p0[0] + dirX * Math.min(Math.abs(p2[0] - p0[0]) * 0.45, 34 * scale);
    p1 = [elbowX, p2[1]];
  } else {
    const dirY = attachEdge === "top" ? 1 : -1;
    const elbowY = p0[1] + dirY * Math.min(Math.abs(p2[1] - p0[1]) * 0.45, 34 * scale);
    p1 = [p2[0], elbowY];
  }

  return { cx, cy, attachEdge, p0, p1, p2 };
}

export interface ComputedDonutSlice {
  index: number;
  label: string;
  detail?: string;
  value: number;
  share: number;
  pct: number;
  startAngle: number;
  endAngle: number;
  highlight: boolean;
  decimals?: number;
}

export interface DonutComputation {
  slices: ComputedDonutSlice[];
  total: number;
  featuredIndex: number;
}

export function computeDonutSlices(items: readonly MotionCardItem["items"][number][]): DonutComputation {
  const raw = items.slice(0, 7);
  if (raw.length === 0) {
    return { slices: [], total: 0, featuredIndex: -1 };
  }
  const positive = raw.map((it) => Math.max(0, Number.isFinite(it.value) ? Number(it.value) : 0));
  const rawSum = positive.reduce((a, b) => a + b, 0);
  const values = rawSum > 0 ? positive : raw.map(() => 1);
  const total = values.reduce((a, b) => a + b, 0);

  let angle = -Math.PI / 2;
  let featuredIndex = -1;
  const slices: ComputedDonutSlice[] = raw.map((it, idx) => {
    const val = values[idx]!;
    const share = total > 0 ? val / total : 1 / raw.length;
    const span = share * Math.PI * 2;
    const startAngle = angle;
    const endAngle = angle + span;
    angle = endAngle;
    const hl = Boolean(it.highlight);
    if (hl && featuredIndex < 0) featuredIndex = idx;
    return {
      index: idx,
      label: it.label,
      detail: it.detail,
      value: val,
      share,
      pct: share * 100,
      startAngle,
      endAngle,
      highlight: hl,
      decimals: it.decimals,
    };
  });

  return { slices, total, featuredIndex };
}

export interface ResolvedTableRow {
  label: string;
  cells: string[];
  highlight: boolean;
  icon?: string;
}

export interface ResolvedTableModel {
  headers: string[];
  rows: ResolvedTableRow[];
  numericCols: boolean[];
}

const NUMERIC_CELL_RE =
  /^[+\-−~$¥€£≈<>≤≥]?\s*\d[\d.,]*(\s*[%a-zA-Z/×x·秒分时天月年万亿倍帧]+)?$/;

export function resolveTableModel(card: MotionCardItem): ResolvedTableModel {
  const rawItems = card.items.slice(0, 7);
  const parsedRows: ResolvedTableRow[] = rawItems.map((it) => {
    let extra: string[];
    if (it.cells && it.cells.length > 0) {
      extra = it.cells.map((c) => c.trim());
    } else if (it.detail && it.detail.includes("|")) {
      extra = it.detail.split("|").map((c) => c.trim());
    } else if (it.value !== undefined) {
      const dec = it.decimals ?? card.decimals ?? countDecimals(it.value);
      const u = it.unit ?? card.unit;
      const valStr = `${formatNumber(it.value, dec)}${u ? ` ${u}` : ""}`;
      extra = it.detail ? [valStr, it.detail] : [valStr];
    } else if (it.detail) {
      extra = [it.detail];
    } else {
      extra = ["—"];
    }
    return {
      label: it.label,
      cells: extra,
      highlight: Boolean(it.highlight),
      icon: it.icon,
    };
  });

  const maxRowCols = parsedRows.reduce((m, r) => Math.max(m, 1 + r.cells.length), 2);
  const colCount = Math.max(2, Math.min(6, card.columns ? card.columns.length : maxRowCols));

  const headers: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const zh = cardTextIsCjk(card.title, card.subtitle, card.items?.[0]?.label);
    headers.push(card.columns?.[c] ?? (c === 0 ? (zh ? "项目" : "Item") : zh ? `指标 ${c}` : `Metric ${c}`));
  }

  const rows: ResolvedTableRow[] = parsedRows.map((r) => {
    const padded = r.cells.slice(0, colCount - 1);
    while (padded.length < colCount - 1) padded.push("—");
    return { ...r, cells: padded };
  });

  const numericCols: boolean[] = [false];
  for (let c = 1; c < colCount; c++) {
    let totalNonEmpty = 0;
    let numericHits = 0;
    for (const r of rows) {
      const v = (r.cells[c - 1] ?? "").trim();
      if (!v || v === "—" || v === "-") continue;
      totalNonEmpty++;
      if (NUMERIC_CELL_RE.test(v) || detectSentiment(v) !== "neutral") numericHits++;
    }
    numericCols.push(totalNonEmpty > 0 && numericHits >= Math.ceil(totalNonEmpty * 0.5));
  }

  return { headers, rows, numericCols };
}

function donutPalette(theme: ThemeTokens, accent: string, featuredIndex: number): string[] {
  const base = [
    accent,
    theme.accent2,
    theme.positive,
    theme.mode === "light" ? "#D97706" : "#F59E0B",
    theme.mode === "light" ? "#7C3AED" : "#A78BFA",
    theme.negative,
    theme.mode === "light" ? "#0284C7" : "#38BDF8",
  ];
  // If a specific non-zero slice is highlighted, assign primary accent to it and swap cleanly
  if (featuredIndex > 0 && featuredIndex < base.length) {
    const tmp = base[0]!;
    base[0] = base[featuredIndex]!;
    base[featuredIndex] = tmp;
  }
  return base;
}

/* ================================================================================================
 * 1. callout-spotlight — Spotlight cutout scrim + reticle + 2-segment leader + callout card
 * ============================================================================================== */
function renderCalloutSpotlight(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);

  const [nx, ny] = card.target ?? [0.5, 0.45];
  const tx = clamp01(nx) * width;
  const ty = clamp01(ny) * height;
  const baseR = Math.max(0.02, Math.min(0.45, card.targetRadius ?? 0.09)) * Math.min(width, height);
  const ringEnter = easeOutBack(clock.at(0, 0.45));
  const curR = Math.max(8 * s, baseR * (0.72 + 0.28 * ringEnter));

  // 1. Cutout dim scrim (always darkens outside the spotlight circle so light themes still spotlight cleanly)
  const scrimRgb = theme.mode === "light" ? "18, 20, 26" : theme.scrim;
  const dimTarget = card.backdropDim > 0 ? card.backdropDim : theme.mode === "light" ? 0.28 : 0.48;
  const dimIn = easeOutCubic(clock.at(0, 0.35));
  if (dimTarget * dimIn > 0.005) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.arc(tx, ty, curR, 0, Math.PI * 2, true);
    ctx.fillStyle = `rgba(${scrimRgb}, ${(dimTarget * dimIn).toFixed(3)})`;
    ctx.fill("evenodd");

    // Soft feathered halo around spotlight perimeter
    const halo = ctx.createRadialGradient(tx, ty, curR * 0.88, tx, ty, curR * 1.38);
    halo.addColorStop(0, withAlpha(accent, 0.14 * dimIn));
    halo.addColorStop(0.45, withAlpha(accent, 0.04 * dimIn));
    halo.addColorStop(1, withAlpha(accent, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(tx, ty, curR * 1.38, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 2. Reticle rings + rotating orbit + cardinal ticks
  ctx.save();
  ctx.globalAlpha *= easeOutCubic(clock.at(0.03, 0.32));

  // Solid inner reticle ring with subtle glow
  ctx.save();
  ctx.shadowColor = withAlpha(accent, 0.55);
  ctx.shadowBlur = 14 * s;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.6 * s;
  ctx.beginPath();
  ctx.arc(tx, ty, curR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Slowly rotating dashed outer orbit
  const orbitR = curR + 9 * s;
  ctx.save();
  ctx.translate(tx, ty);
  ctx.rotate(clock.elapsed * 0.32);
  ctx.strokeStyle = withAlpha(accent, 0.52);
  ctx.lineWidth = 1.4 * s;
  ctx.setLineDash([10 * s, 8 * s]);
  ctx.beginPath();
  ctx.arc(0, 0, orbitR, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();

  // 4 cardinal crosshair ticks
  ctx.strokeStyle = withAlpha(accent, 0.85);
  ctx.lineWidth = 2 * s;
  for (let a = 0; a < 4; a++) {
    const rad = (a * Math.PI) / 2;
    const x1 = tx + Math.cos(rad) * (curR - 4 * s);
    const y1 = ty + Math.sin(rad) * (curR - 4 * s);
    const x2 = tx + Math.cos(rad) * (curR + 14 * s);
    const y2 = ty + Math.sin(rad) * (curR + 14 * s);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Subtle center marker dot (non-occluding)
  const pulse = 0.5 + 0.5 * Math.sin(clock.elapsed * 4.2);
  ctx.fillStyle = withAlpha(accent, 0.22 + 0.14 * pulse);
  ctx.beginPath();
  ctx.arc(tx, ty, (5 + 3 * pulse) * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(tx, ty, 2.5 * s, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 3. Measure callout card contents
  const pads = safePads(f);
  const pad = 26 * s;
  const cardW = Math.round(portrait ? Math.min(width - pads.padX * 2, 740 * s) : Math.min(scaledWidthCap(f, 0.37), 520 * s));
  const innerW = cardW - pad * 2;
  const bodyText = card.subtitle || card.body;
  const specItems = card.items.slice(0, 3);

  const kickerH = card.kicker || card.icon ? 30 * s : 0;
  setFont(ctx, theme.displayWeight, 28 * s, theme.fontDisplay);
  const titleLines = wrapText(ctx, card.title, innerW, 2);
  const titleLH = 35 * s * Math.max(1, f.fontScale);
  const titleH = titleLines.length * titleLH;

  let bodyLines: ReturnType<typeof wrapText> = [];
  const bodyLH = 25 * s * Math.max(1, f.fontScale);
  if (bodyText) {
    setFont(ctx, 400, 18 * s, theme.fontSans);
    bodyLines = wrapText(ctx, bodyText, innerW, 3);
  }
  const bodyH = bodyLines.length > 0 ? 10 * s + bodyLines.length * bodyLH : 0;
  const itemsH = specItems.length > 0 ? 20 * s + specItems.length * 34 * s : 0;
  const footH = card.footnote ? 28 * s : 0;
  const cardH = Math.round(pad + kickerH + titleH + bodyH + itemsH + footH + pad * 0.85);

  const place = computeSpotlightPlacement({
    width,
    height,
    padX: pads.padX,
    padTop: pads.padTop,
    padBottom: pads.padBottom,
    tx,
    ty,
    radius: curR,
    cardW,
    cardH,
    portrait,
    anchor: card.anchor,
    scale: s,
  });

  // 4. Animated 2-segment bent leader line
  const lineT = easeOutCubic(clock.at(0.14, 0.38));
  if (lineT > 0.005) {
    const seg1 = Math.hypot(place.p1[0] - place.p0[0], place.p1[1] - place.p0[1]);
    const seg2 = Math.hypot(place.p2[0] - place.p1[0], place.p2[1] - place.p1[1]);
    const totalLen = Math.max(1, seg1 + seg2);
    const drawLen = totalLen * lineT;

    ctx.save();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2.4 * s;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(place.p0[0], place.p0[1]);
    if (drawLen <= seg1) {
      const k = seg1 > 0 ? drawLen / seg1 : 1;
      ctx.lineTo(place.p0[0] + (place.p1[0] - place.p0[0]) * k, place.p0[1] + (place.p1[1] - place.p0[1]) * k);
    } else {
      ctx.lineTo(place.p1[0], place.p1[1]);
      const k = seg2 > 0 ? (drawLen - seg1) / seg2 : 1;
      ctx.lineTo(place.p1[0] + (place.p2[0] - place.p1[0]) * k, place.p1[1] + (place.p2[1] - place.p1[1]) * k);
    }
    ctx.stroke();

    // Terminal dots
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(place.p0[0], place.p0[1], 4 * s, 0, Math.PI * 2);
    ctx.fill();
    if (lineT > 0.92) {
      ctx.beginPath();
      ctx.arc(place.p2[0], place.p2[1], 4 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 5. Callout card body
  const cardIn = easeOutCubic(clock.at(0.24, 0.42));
  const slideOffset = (1 - cardIn) * 14 * s;
  const ox = place.attachEdge === "left" ? slideOffset : place.attachEdge === "right" ? -slideOffset : 0;
  const oy = place.attachEdge === "top" ? slideOffset : place.attachEdge === "bottom" ? -slideOffset : 0;
  const cx = place.cx + ox;
  const cy = place.cy + oy;

  ctx.save();
  ctx.globalAlpha *= cardIn;
  drawCardSurface(f, cx, cy, cardW, cardH, { stroke: withAlpha(accent, 0.55) });

  // Accent spine along the edge facing the leader
  ctx.fillStyle = accent;
  if (place.attachEdge === "left") {
    roundedRect(ctx, cx, cy, 4.5 * s, cardH, 2 * s);
    ctx.fill();
  } else if (place.attachEdge === "right") {
    roundedRect(ctx, cx + cardW - 4.5 * s, cy, 4.5 * s, cardH, 2 * s);
    ctx.fill();
  } else if (place.attachEdge === "top") {
    roundedRect(ctx, cx, cy, cardW, 4.5 * s, 2 * s);
    ctx.fill();
  } else {
    roundedRect(ctx, cx, cy + cardH - 4.5 * s, cardW, 4.5 * s, 2 * s);
    ctx.fill();
  }

  let curY = cy + pad;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  if (card.kicker || card.icon) {
    let kx = cx + pad;
    if (card.icon) {
      drawVectorIcon(ctx, card.icon, kx, curY + 1 * s, 18 * s, { color: accent, strokeWidth: 2.2 });
      kx += 25 * s;
    }
    if (card.kicker) {
      setFont(ctx, 700, 13.5 * s, theme.fontMono);
      setTracking(ctx, 2.2 * s);
      ctx.fillStyle = accent;
      ctx.fillText(card.kicker.toUpperCase(), kx, curY + 2 * s, cardW - (kx - cx) - pad);
      setTracking(ctx, 0);
    }
    curY += kickerH;
  }

  setFont(ctx, theme.displayWeight, 28 * s, theme.fontDisplay);
  ctx.fillStyle = theme.text;
  for (const ln of titleLines) {
    ctx.fillText(ln.text, cx + pad, curY, innerW);
    curY += titleLH;
  }

  if (bodyLines.length > 0) {
    curY += 10 * s;
    setFont(ctx, 400, 18 * s, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    for (const ln of bodyLines) {
      ctx.fillText(ln.text, cx + pad, curY, innerW);
      curY += bodyLH;
    }
  }

  if (specItems.length > 0) {
    curY += 18 * s;
    ctx.fillStyle = theme.hairline;
    ctx.fillRect(cx + pad, curY - 9 * s, innerW, 1 * s);
    for (const it of specItems) {
      const u = it.unit ?? card.unit;
      const rightText =
        it.detail ??
        (it.value !== undefined
          ? `${formatNumber(it.value, it.decimals ?? card.decimals ?? countDecimals(it.value))}${u ? ` ${u}` : ""}`
          : "");
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      setFont(ctx, it.highlight ? 700 : 500, 16 * s, theme.fontSans);
      ctx.fillStyle = it.highlight ? accent : theme.textMuted;
      ctx.fillText(it.label, cx + pad, curY + 15 * s, rightText ? innerW * 0.56 : innerW);
      if (rightText) {
        ctx.textAlign = "right";
        setFont(ctx, 700, 16 * s, theme.fontMono);
        ctx.fillStyle = it.highlight ? accent : theme.text;
        ctx.fillText(rightText, cx + cardW - pad, curY + 15 * s, innerW * 0.42);
      }
      curY += 34 * s;
    }
  }

  if (card.footnote) {
    drawFootnote(f, card.footnote, cx + pad, cy + cardH - pad * 0.45, innerW);
  }
  ctx.restore();

  return box(card, place.cx, place.cy, cardW, cardH);
}

/* ================================================================================================
 * 2. bullet-list — Structured key takeaways / numbered / check / bullet list
 * ============================================================================================== */
function renderBulletList(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);
  const listStyle = card.listStyle ?? "numbered";
  const items = card.items.slice(0, 6);

  const pads = safePads(f);
  const pad = (portrait ? 34 : 44) * s;
  const cardW = Math.round(portrait ? width * 0.88 : Math.min(scaledWidthCap(f, 0.72), 1180 * s));
  const innerW = cardW - pad * 2;
  const markerSize = 38 * s;
  const markerGap = 18 * s;
  const textColW = innerW - markerSize - markerGap - 20 * s;

  // Measure header
  const kickerH = card.kicker ? 28 * s : 0;
  setFont(ctx, theme.displayWeight, (portrait ? 34 : 38) * s, theme.fontDisplay);
  const titleLines = wrapText(ctx, card.title, innerW - (card.icon ? 56 * s : 0), 2);
  const titleLH = (portrait ? 42 : 46) * s * Math.max(1, f.fontScale);
  const subH = card.subtitle ? 32 * s : 0;
  const headerH = kickerH + titleLines.length * titleLH + subH + 22 * s;

  // Measure every item's wrapped height
  const labelPx = (portrait ? 23 : 25) * s;
  const labelLH = (portrait ? 30 : 32) * s * Math.max(1, f.fontScale);
  const detailPx = (portrait ? 17 : 18) * s;
  const detailLH = (portrait ? 24 : 25) * s * Math.max(1, f.fontScale);
  const rowPadY = (items.length >= 5 ? 12 : 16) * s;
  const rowGap = (items.length >= 5 ? 8 : 11) * s;

  const measured = items.map((it) => {
    const hasVal = it.value !== undefined;
    const availW = hasVal ? textColW - 110 * s : textColW;
    setFont(ctx, it.highlight ? 700 : 600, labelPx, theme.fontSans);
    const lblLines = wrapText(ctx, it.label, availW, 2);
    let detLines: ReturnType<typeof wrapText> = [];
    if (it.detail) {
      setFont(ctx, 400, detailPx, theme.fontSans);
      detLines = wrapText(ctx, it.detail, availW, 2);
    }
    const contentH = lblLines.length * labelLH + (detLines.length > 0 ? 4 * s + detLines.length * detailLH : 0);
    const rowH = Math.max(markerSize + rowPadY * 1.4, contentH + rowPadY * 2);
    return { it, lblLines, detLines, rowH };
  });

  const rowsTotalH =
    measured.reduce((acc, r) => acc + r.rowH, 0) + Math.max(0, measured.length - 1) * rowGap;
  const footH = card.footnote ? 34 * s : 0;
  const maxAvailH = height - pads.padTop - pads.padBottom;
  const cardH = Math.round(Math.min(maxAvailH, pad + headerH + rowsTotalH + footH + pad * 0.7));

  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const enter = easeOutCubic(clock.at(0, 0.45));
  const y = y0 + (1 - enter) * 16 * s;

  drawCardSurface(f, x, y, cardW, cardH);

  // Top accent progress stripe
  const stripeW = cardW * easeInOutCubic(clock.at(0.05, 0.55));
  ctx.save();
  roundedRect(ctx, x, y, cardW, cardH, theme.radius * s);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, stripeW, 4 * s);
  ctx.restore();

  // Header
  let curY = y + pad;
  let headX = x + pad;
  if (card.icon) {
    const boxSz = 48 * s;
    const headBlockH = kickerH + titleLines.length * titleLH;
    const iconY = curY + Math.max(0, (headBlockH - boxSz) / 2);
    roundedRect(ctx, headX, iconY, boxSz, boxSz, Math.min(theme.radius, 12) * s);
    ctx.fillStyle = withAlpha(accent, 0.14);
    ctx.fill();
    drawVectorIcon(ctx, card.icon, headX + 11 * s, iconY + 11 * s, boxSz - 22 * s, {
      color: accent,
      strokeWidth: 2.1,
    });
    headX += boxSz + 16 * s;
  }

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  if (card.kicker) {
    setFont(ctx, 700, 14 * s, theme.fontMono);
    setTracking(ctx, 2.4 * s);
    ctx.fillStyle = accent;
    ctx.fillText(card.kicker.toUpperCase(), headX, curY, cardW - (headX - x) - pad);
    setTracking(ctx, 0);
    curY += kickerH;
  }

  setFont(ctx, theme.displayWeight, (portrait ? 34 : 38) * s, theme.fontDisplay);
  ctx.fillStyle = theme.text;
  for (const ln of titleLines) {
    ctx.fillText(ln.text, headX, curY, cardW - (headX - x) - pad);
    curY += titleLH;
  }

  if (card.subtitle) {
    curY += 4 * s;
    setFont(ctx, 400, 19 * s, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    ctx.fillText(card.subtitle, x + pad, curY, innerW);
    curY += subH;
  }

  // Divider below header
  curY += 10 * s;
  ctx.fillStyle = theme.hairline;
  ctx.fillRect(x + pad, curY, innerW * easeInOutCubic(clock.at(0.12, 0.45)), 1 * s);
  curY += 14 * s;

  // Staggered rows
  const step = Math.min(0.18, Math.max(0.08, (clock.total * 0.42) / Math.max(1, measured.length)));
  const maxRowBottom = y + cardH - footH - pad * 0.5;

  measured.forEach((row, idx) => {
    if (curY + row.rowH > maxRowBottom + 6 * s) return;
    const rowStart = 0.2 + idx * step;
    const t = easeOutCubic(clock.at(rowStart, 0.42));
    const slideX = (1 - t) * 18 * s;

    ctx.save();
    ctx.globalAlpha *= t;

    const rx = x + pad + slideX;
    const ry = curY;

    if (row.it.highlight) {
      roundedRect(ctx, rx, ry, innerW, row.rowH, Math.min(theme.radius, 12) * s);
      ctx.fillStyle = theme.surfaceRaised;
      ctx.fill();
      ctx.strokeStyle = withAlpha(accent, 0.36);
      ctx.lineWidth = 1.2 * s;
      ctx.stroke();
      ctx.fillStyle = accent;
      roundedRect(ctx, rx, ry + 8 * s, 4 * s, row.rowH - 16 * s, 2 * s);
      ctx.fill();
    } else if (idx > 0) {
      ctx.fillStyle = withAlpha(theme.hairline, 0.7);
      ctx.fillRect(rx + markerSize + markerGap, ry - rowGap / 2, innerW - markerSize - markerGap, 1 * s);
    }

    // Left marker
    const mx = rx + (row.it.highlight ? 14 * s : 2 * s);
    const my = ry + (row.rowH - markerSize) / 2;
    const mcx = mx + markerSize / 2;
    const mcy = my + markerSize / 2;

    if (row.it.icon) {
      roundedRect(ctx, mx, my, markerSize, markerSize, Math.min(theme.radius, 10) * s);
      ctx.fillStyle = row.it.highlight ? accent : withAlpha(accent, 0.14);
      ctx.fill();
      drawVectorIcon(ctx, row.it.icon, mx + 8 * s, my + 8 * s, markerSize - 16 * s, {
        color: row.it.highlight ? theme.onAccent : accent,
        strokeWidth: 2.2,
      });
    } else if (listStyle === "check") {
      const checkR = markerSize * 0.44;
      ctx.beginPath();
      ctx.arc(mcx, mcy, checkR, 0, Math.PI * 2);
      ctx.fillStyle = row.it.highlight ? accent : withAlpha(accent, 0.16);
      ctx.fill();
      ctx.strokeStyle = row.it.highlight ? accent : withAlpha(accent, 0.48);
      ctx.lineWidth = 1.5 * s;
      ctx.stroke();

      // Animated stroke checkmark
      const ckT = easeOutCubic(clock.at(rowStart + 0.08, 0.3));
      const pA = [mcx - checkR * 0.44, mcy + checkR * 0.04] as const;
      const pB = [mcx - checkR * 0.1, mcy + checkR * 0.38] as const;
      const pC = [mcx + checkR * 0.48, mcy - checkR * 0.34] as const;
      ctx.strokeStyle = row.it.highlight ? theme.onAccent : accent;
      ctx.lineWidth = 2.6 * s;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(pA[0], pA[1]);
      if (ckT <= 0.45) {
        const k = ckT / 0.45;
        ctx.lineTo(pA[0] + (pB[0] - pA[0]) * k, pA[1] + (pB[1] - pA[1]) * k);
      } else {
        ctx.lineTo(pB[0], pB[1]);
        const k = (ckT - 0.45) / 0.55;
        ctx.lineTo(pB[0] + (pC[0] - pB[0]) * k, pB[1] + (pC[1] - pB[1]) * k);
      }
      ctx.stroke();
    } else if (listStyle === "bullet") {
      ctx.beginPath();
      ctx.arc(mcx, mcy, 11 * s, 0, Math.PI * 2);
      ctx.fillStyle = withAlpha(accent, row.it.highlight ? 0.28 : 0.14);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(mcx, mcy, 5 * s, 0, Math.PI * 2);
      ctx.fillStyle = row.it.highlight ? accent : withAlpha(accent, 0.85);
      ctx.fill();
    } else {
      // numbered
      roundedRect(ctx, mx, my, markerSize, markerSize, Math.min(theme.radius, 10) * s);
      ctx.fillStyle = row.it.highlight ? accent : theme.surfaceChip;
      ctx.fill();
      if (!row.it.highlight) {
        ctx.strokeStyle = withAlpha(accent, 0.35);
        ctx.lineWidth = 1.2 * s;
        ctx.stroke();
      }
      setFont(ctx, 700, 16 * s, theme.fontMono);
      ctx.fillStyle = row.it.highlight ? theme.onAccent : accent;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(idx + 1).padStart(2, "0"), mcx, mcy + 1 * s);
    }

    // Text column
    const tx = mx + markerSize + markerGap;
    const textBlockH =
      row.lblLines.length * labelLH + (row.detLines.length > 0 ? 4 * s + row.detLines.length * detailLH : 0);
    let ty = ry + (row.rowH - textBlockH) / 2;

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    setFont(ctx, row.it.highlight ? 700 : 600, labelPx, theme.fontSans);
    ctx.fillStyle = row.it.highlight ? theme.text : theme.text;
    for (const ln of row.lblLines) {
      ctx.fillText(ln.text, tx, ty, textColW);
      ty += labelLH;
    }

    if (row.detLines.length > 0) {
      ty += 4 * s;
      setFont(ctx, 400, detailPx, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      for (const ln of row.detLines) {
        ctx.fillText(ln.text, tx, ty, textColW);
        ty += detailLH;
      }
    }

    // Optional right-aligned value badge
    if (row.it.value !== undefined) {
      const dec = row.it.decimals ?? card.decimals ?? countDecimals(row.it.value);
      const itemUnit = row.it.unit ?? card.unit;
      const valText = `${formatNumber(row.it.value, dec)}${itemUnit ? ` ${itemUnit}` : ""}`;
      setFont(ctx, 700, 18 * s, theme.fontMono);
      ctx.fillStyle = row.it.highlight ? accent : theme.textMuted;
      ctx.textAlign = "right";
      ctx.textBaseline = "middle";
      ctx.fillText(valText, rx + innerW - 14 * s, ry + row.rowH / 2, 120 * s);
    }

    ctx.restore();
    curY += row.rowH + rowGap;
  });

  drawFootnote(f, card.footnote, x + pad, y + cardH - pad * 0.55, innerW);
  return box(card, x, y, cardW, cardH);
}

/* ================================================================================================
 * 3. donut-chart — Proportional ring chart + animated center readout + staggered legend
 * ============================================================================================== */
function renderDonutChart(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);

  const comp = computeDonutSlices(card.items);
  const palette = donutPalette(theme, accent, comp.featuredIndex);

  const pads = safePads(f);
  const pad = (portrait ? 34 : 44) * s;
  const cardW = Math.round(portrait ? width * 0.88 : Math.min(scaledWidthCap(f, 0.78), 1280 * s));
  const innerW = cardW - pad * 2;

  const kickerH = card.kicker ? 26 * s : 0;
  const titleH = card.title ? (card.subtitle ? 84 : 52) * s : 0;
  const headerH = kickerH + titleH + 14 * s;
  const footH = card.footnote ? 32 * s : 0;

  const outerR = (portrait ? 142 : 162) * s;
  const innerR = outerR * 0.62;
  const legRowH = (comp.slices.some((sl) => sl.detail) ? 62 : 48) * s * Math.max(1, f.fontScale);
  const legendTotalH = Math.max(1, comp.slices.length) * legRowH;

  const bodyH = portrait
    ? outerR * 2 + 34 * s + legendTotalH
    : Math.max(outerR * 2 + 24 * s, legendTotalH + 12 * s);
  const maxAvailH = height - pads.padTop - pads.padBottom;
  const cardH = Math.round(Math.min(maxAvailH, pad + headerH + bodyH + footH + pad * 0.75));

  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const enter = easeOutCubic(clock.at(0, 0.45));
  const y = y0 + (1 - enter) * 16 * s;

  drawCardSurface(f, x, y, cardW, cardH);

  // Header
  let curY = y + pad;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  if (card.kicker) {
    setFont(ctx, 700, 14 * s, theme.fontMono);
    setTracking(ctx, 2.4 * s);
    ctx.fillStyle = accent;
    ctx.fillText(card.kicker.toUpperCase(), x + pad, curY, innerW);
    setTracking(ctx, 0);
    curY += kickerH;
  }
  if (card.title) {
    setFont(ctx, theme.displayWeight, (portrait ? 34 : 36) * s, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.fillText(card.title, x + pad, curY, innerW);
    if (card.subtitle) {
      setFont(ctx, 400, 19 * s, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText(card.subtitle, x + pad, curY + 46 * s, innerW);
    }
    curY += titleH;
  }
  curY += 14 * s;

  const contentH = cardH - (curY - y) - footH - pad * 0.7;
  const cx = portrait ? x + cardW / 2 : x + pad + outerR + 28 * s;
  const cy = portrait ? curY + outerR + 8 * s : curY + contentH / 2;

  // Base empty track ring
  ctx.save();
  ctx.globalAlpha *= easeOutCubic(clock.at(0.05, 0.3));
  ctx.beginPath();
  ctx.arc(cx, cy, (outerR + innerR) / 2, 0, Math.PI * 2);
  ctx.strokeStyle = theme.track;
  ctx.lineWidth = outerR - innerR;
  ctx.stroke();
  ctx.restore();

  // Animated clockwise slices
  const sweepAngle = -Math.PI / 2 + easeOutCubic(clock.at(0.12, 0.92)) * Math.PI * 2;
  const gapRad = comp.slices.length > 1 ? 0.024 : 0;
  const popProgress = easeOutBack(clock.at(0.55, 0.45));

  comp.slices.forEach((sl, idx) => {
    const drawEnd = Math.min(sl.endAngle, sweepAngle);
    const a0 = sl.startAngle + gapRad * 0.5;
    const a1 = drawEnd - gapRad * 0.5;
    if (a1 <= a0 + 0.002) return;

    const color = palette[idx % palette.length]!;
    const midA = (sl.startAngle + sl.endAngle) / 2;
    const popDist = sl.highlight ? 9 * s * popProgress : 0;
    const ox = Math.cos(midA) * popDist;
    const oy = Math.sin(midA) * popDist;

    ctx.save();
    if (sl.highlight) {
      ctx.shadowColor = withAlpha(color, 0.4);
      ctx.shadowBlur = 16 * s;
    }
    ctx.beginPath();
    ctx.arc(cx + ox, cy + oy, outerR, a0, a1, false);
    ctx.arc(cx + ox, cy + oy, innerR, a1, a0, true);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  });

  // Center readout (featured slice or total)
  const countE = easeOutCubic(clock.at(0.22, 0.85));
  const holeMaxW = innerR * 1.62;
  ctx.save();
  ctx.globalAlpha *= easeOutCubic(clock.at(0.18, 0.4));
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  if (comp.featuredIndex >= 0) {
    const feat = comp.slices[comp.featuredIndex]!;
    const valNow = feat.pct * countE;
    const pctStr = `${valNow >= 99.95 || Math.abs(feat.pct - Math.round(feat.pct)) < 0.05 ? Math.round(valNow) : valNow.toFixed(1)}%`;
    const numPx = fitFontPx(ctx, pctStr, theme.displayWeight, theme.fontDisplay, 46 * s, 24 * s, holeMaxW);
    setFont(ctx, theme.displayWeight, numPx, theme.fontDisplay);
    ctx.fillStyle = palette[comp.featuredIndex % palette.length]!;
    ctx.fillText(pctStr, cx, cy - 12 * s);

    setFont(ctx, 600, 16 * s, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    const lblLines = wrapText(ctx, feat.label, holeMaxW, 2);
    lblLines.forEach((ln, li) => {
      ctx.fillText(ln.text, cx, cy + 24 * s + li * 20 * s, holeMaxW);
    });
  } else {
    const dec = card.decimals ?? countDecimals(comp.total);
    const numStr = `${formatNumber(comp.total * countE, dec)}${card.unit && card.unit.length <= 3 ? card.unit : ""}`;
    const numPx = fitFontPx(ctx, numStr, theme.displayWeight, theme.fontDisplay, 44 * s, 22 * s, holeMaxW);
    setFont(ctx, theme.displayWeight, numPx, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.fillText(numStr, cx, cy - 10 * s);

    setFont(ctx, 600, 14 * s, theme.fontMono);
    setTracking(ctx, 2 * s);
    ctx.fillStyle = theme.textFaint;
    ctx.fillText((card.unit && card.unit.length > 3 ? card.unit : "TOTAL").toUpperCase(), cx, cy + 24 * s, holeMaxW);
    setTracking(ctx, 0);
  }
  ctx.restore();

  // Legend
  const legX = portrait ? x + pad : cx + outerR + 54 * s;
  const legW = portrait ? innerW : x + cardW - pad - legX;
  const legStartY = portrait ? cy + outerR + 28 * s : curY + Math.max(0, (contentH - legendTotalH) / 2);
  const legMaxBottom = y + cardH - footH - pad * 0.45;

  comp.slices.forEach((sl, idx) => {
    const ry = legStartY + idx * legRowH;
    if (ry + legRowH > legMaxBottom + 8 * s) return;
    const t = easeOutCubic(clock.at(0.22 + idx * 0.08, 0.4));
    const color = palette[idx % palette.length]!;

    ctx.save();
    ctx.globalAlpha *= t;
    const ox = (1 - t) * 14 * s;

    if (sl.highlight) {
      roundedRect(ctx, legX - 10 * s + ox, ry + 3 * s, legW + 20 * s, legRowH - 6 * s, Math.min(theme.radius, 10) * s);
      ctx.fillStyle = theme.surfaceRaised;
      ctx.fill();
      ctx.strokeStyle = withAlpha(color, 0.35);
      ctx.lineWidth = 1 * s;
      ctx.stroke();
    }

    // Swatch bar
    roundedRect(ctx, legX + ox, ry + (legRowH - 22 * s) / 2, 7 * s, 22 * s, 3.5 * s);
    ctx.fillStyle = color;
    ctx.fill();

    // Label & optional detail
    const pctText = `${Math.abs(sl.pct - Math.round(sl.pct)) < 0.05 ? Math.round(sl.pct) : sl.pct.toFixed(1)}%`;
    const rawValText =
      card.unit && card.unit !== "%"
        ? `${formatNumber(sl.value, sl.decimals ?? card.decimals ?? countDecimals(sl.value))} ${card.unit}`
        : undefined;

    const rightReserve = (rawValText ? 168 : 88) * s;
    const lblMaxW = Math.max(80 * s, legW - 24 * s - rightReserve);

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    setFont(ctx, sl.highlight ? 700 : 600, 20 * s, theme.fontSans);
    ctx.fillStyle = theme.text;
    ctx.fillText(sl.label, legX + 20 * s + ox, ry + (sl.detail ? legRowH * 0.36 : legRowH * 0.5), lblMaxW);

    if (sl.detail) {
      setFont(ctx, 400, 15 * s, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText(sl.detail, legX + 20 * s + ox, ry + legRowH * 0.72, lblMaxW);
    }

    // Right-aligned pct + optional raw value
    ctx.textAlign = "right";
    setFont(ctx, 700, 21 * s, theme.fontMono);
    ctx.fillStyle = sl.highlight ? color : theme.text;
    ctx.fillText(pctText, legX + legW + ox, ry + (rawValText ? legRowH * 0.36 : legRowH * 0.5), rightReserve);

    if (rawValText) {
      setFont(ctx, 500, 14.5 * s, theme.fontMono);
      ctx.fillStyle = theme.textFaint;
      ctx.fillText(rawValText, legX + legW + ox, ry + legRowH * 0.72, rightReserve);
    }
    ctx.restore();
  });

  drawFootnote(f, card.footnote, x + pad, y + cardH - pad * 0.55, innerW);
  return box(card, x, y, cardW, cardH);
}

/* ================================================================================================
 * 4. data-table — Multi-column specs / benchmark / pricing table (2–6 cols × 1–7 rows)
 * ============================================================================================== */
function renderDataTable(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);

  const model = resolveTableModel(card);
  const colCount = model.headers.length;

  const pads = safePads(f);
  const pad = (portrait ? 28 : 42) * s;
  const cardW = Math.round(portrait ? width * 0.9 : Math.min(scaledWidthCap(f, 0.84), 1480 * s));
  const innerW = cardW - pad * 2;

  const kickerH = card.kicker ? 26 * s : 0;
  const titleH = card.title ? (card.subtitle ? 84 : 52) * s : 0;
  const headerBlockH = kickerH + titleH + 14 * s;
  const thH = (portrait ? 48 : 54) * s;
  const rowH = (model.rows.length >= 6 ? (portrait ? 54 : 56) : portrait ? 62 : 66) * s;
  const footH = card.footnote ? 34 * s : 0;
  const maxAvailH = height - pads.padTop - pads.padBottom;
  const cardH = Math.round(Math.min(maxAvailH, pad + headerBlockH + thH + model.rows.length * rowH + footH + pad * 0.75));

  const [x, y0] = resolveCardBox(f, card.anchor, cardW, cardH);
  const enter = easeOutCubic(clock.at(0, 0.45));
  const y = y0 + (1 - enter) * 16 * s;

  drawCardSurface(f, x, y, cardW, cardH);

  // Header block
  let curY = y + pad;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  if (card.kicker) {
    setFont(ctx, 700, 14 * s, theme.fontMono);
    setTracking(ctx, 2.4 * s);
    ctx.fillStyle = accent;
    ctx.fillText(card.kicker.toUpperCase(), x + pad, curY, innerW);
    setTracking(ctx, 0);
    curY += kickerH;
  }
  if (card.title) {
    setFont(ctx, theme.displayWeight, (portrait ? 32 : 36) * s, theme.fontDisplay);
    ctx.fillStyle = theme.text;
    ctx.fillText(card.title, x + pad, curY, innerW);
    if (card.subtitle) {
      setFont(ctx, 400, 18 * s, theme.fontSans);
      ctx.fillStyle = theme.textMuted;
      ctx.fillText(card.subtitle, x + pad, curY + 44 * s, innerW);
    }
    curY += titleH;
  }
  curY += 14 * s;

  // Compute smart column widths (col 0 gets extra room for labels)
  const firstShare = colCount === 2 ? 0.48 : colCount === 3 ? 0.38 : colCount === 4 ? 0.31 : colCount === 5 ? 0.27 : 0.24;
  const restShare = (1 - firstShare) / Math.max(1, colCount - 1);
  const colX: number[] = [];
  const colW: number[] = [];
  let accX = x + pad;
  for (let c = 0; c < colCount; c++) {
    const w = innerW * (c === 0 ? firstShare : restShare);
    colX.push(accX);
    colW.push(w);
    accX += w;
  }

  const cellPadX = (portrait ? 10 : 16) * s;

  // Table header strip
  const thEnter = easeOutCubic(clock.at(0.1, 0.35));
  ctx.save();
  ctx.globalAlpha *= thEnter;
  roundedRect(ctx, x + pad, curY, innerW, thH, Math.min(theme.radius, 8) * s);
  ctx.fillStyle = theme.surfaceChip;
  ctx.fill();

  for (let c = 0; c < colCount; c++) {
    const hText = model.headers[c]!;
    const isNum = model.numericCols[c]!;
    const availW = colW[c]! - cellPadX * 2;
    const hPx = fitFontPx(ctx, hText, 700, theme.fontSans, (portrait ? 15 : 17) * s, 11.5 * s, availW);
    setFont(ctx, 700, hPx, theme.fontSans);
    ctx.fillStyle = theme.textMuted;
    ctx.textAlign = isNum ? "right" : "left";
    ctx.textBaseline = "middle";
    const tx = isNum ? colX[c]! + colW[c]! - cellPadX : colX[c]! + cellPadX;
    ctx.fillText(hText, tx, curY + thH / 2, availW);
  }
  ctx.restore();

  // Animated header bottom rule
  const ruleW = innerW * easeInOutCubic(clock.at(0.14, 0.5));
  ctx.fillStyle = accent;
  ctx.fillRect(x + pad, curY + thH - 2 * s, ruleW, 2 * s);

  curY += thH;

  // Rows
  const maxRowBottom = y + cardH - footH - pad * 0.45;
  const step = Math.min(0.14, Math.max(0.06, (clock.total * 0.38) / Math.max(1, model.rows.length)));

  model.rows.forEach((row, rIdx) => {
    if (curY + rowH > maxRowBottom + 6 * s) return;
    const t = easeOutCubic(clock.at(0.22 + rIdx * step, 0.38));
    const slideY = (1 - t) * 10 * s;

    ctx.save();
    ctx.globalAlpha *= t;
    const ry = curY + slideY;

    if (row.highlight) {
      roundedRect(ctx, x + pad, ry + 3 * s, innerW, rowH - 6 * s, Math.min(theme.radius, 8) * s);
      ctx.fillStyle = withAlpha(accent, theme.mode === "light" ? 0.11 : 0.16);
      ctx.fill();
      ctx.strokeStyle = withAlpha(accent, 0.42);
      ctx.lineWidth = 1.2 * s;
      ctx.stroke();
      ctx.fillStyle = accent;
      roundedRect(ctx, x + pad, ry + 8 * s, 4 * s, rowH - 16 * s, 2 * s);
      ctx.fill();
    } else if (rIdx % 2 === 1) {
      roundedRect(ctx, x + pad, ry + 2 * s, innerW, rowH - 4 * s, 4 * s);
      ctx.fillStyle = withAlpha(theme.surfaceChip, 0.45);
      ctx.fill();
    }

    // Bottom subtle divider
    if (!row.highlight && rIdx < model.rows.length - 1) {
      ctx.fillStyle = withAlpha(theme.hairline, 0.65);
      ctx.fillRect(x + pad, ry + rowH - 1 * s, innerW, 1 * s);
    }

    // Col 0: row label (+ optional icon)
    const c0Left = colX[0]! + cellPadX + (row.highlight ? 6 * s : 0);
    let labelX = c0Left;
    if (row.icon) {
      drawVectorIcon(ctx, row.icon, labelX, ry + (rowH - 18 * s) / 2, 18 * s, {
        color: row.highlight ? accent : theme.textMuted,
        strokeWidth: 2,
      });
      labelX += 24 * s;
    }
    const labelAvailW = colX[0]! + colW[0]! - cellPadX - labelX;
    const lblPx = fitFontPx(ctx, row.label, row.highlight ? 700 : 600, theme.fontSans, (portrait ? 17 : 19) * s, 12 * s, labelAvailW);
    setFont(ctx, row.highlight ? 700 : 600, lblPx, theme.fontSans);
    ctx.fillStyle = row.highlight ? accent : theme.text;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(row.label, labelX, ry + rowH / 2, labelAvailW);

    // Data columns 1..N-1
    for (let c = 1; c < colCount; c++) {
      const text = row.cells[c - 1] ?? "—";
      const isNum = model.numericCols[c]!;
      const availW = colW[c]! - cellPadX * 2;
      const fontFam = isNum ? theme.fontMono : theme.fontSans;
      const weight = row.highlight ? 700 : isNum ? 600 : 500;
      const cPx = fitFontPx(ctx, text, weight, fontFam, (portrait ? 16 : 19) * s, 11.5 * s, availW);
      setFont(ctx, weight, cPx, fontFam);

      const sent = detectSentiment(text);
      if (sent === "positive") ctx.fillStyle = theme.positive;
      else if (sent === "negative") ctx.fillStyle = theme.negative;
      else if (row.highlight) ctx.fillStyle = theme.text;
      else ctx.fillStyle = isNum ? theme.text : theme.textMuted;

      ctx.textAlign = isNum ? "right" : "left";
      ctx.textBaseline = "middle";
      const tx = isNum ? colX[c]! + colW[c]! - cellPadX : colX[c]! + cellPadX;
      ctx.fillText(text, tx, ry + rowH / 2, availW);
    }

    ctx.restore();
    curY += rowH;
  });

  drawFootnote(f, card.footnote, x + pad, y + cardH - pad * 0.52, innerW);
  return box(card, x, y, cardW, cardH);
}

/* ================================================================================================
 * 5. kinetic-callout — Frameless kinetic typography overlay for real-shot footage & reels
 * ============================================================================================== */
function renderKineticCallout(f: MotionFrame, active: EditorialActive): EditorialBounds {
  const { ctx, width, height, s, portrait, theme } = f;
  const { card } = active;
  const clock = motionClock(active);
  const accent = accentOf(f, card);
  const pads = safePads(f);

  const align: CanvasTextAlign =
    card.anchor === "top-left" || card.anchor === "bottom-left"
      ? "left"
      : card.anchor === "top-right" || card.anchor === "bottom-right"
        ? "right"
        : "center";

  const maxBlockW = Math.round(portrait ? width - pads.padX * 2 : Math.min(width - pads.padX * 2, 1280 * s));

  // Measure headline
  const startTitlePx = (portrait ? 66 : 78) * s;
  setFont(ctx, theme.displayWeight, startTitlePx, theme.fontDisplay);
  let titlePx = startTitlePx;
  let titleLines = wrapText(ctx, card.title, maxBlockW, 3);
  if (titleLines.length > 2) {
    titlePx = (portrait ? 54 : 64) * s;
    setFont(ctx, theme.displayWeight, titlePx, theme.fontDisplay);
    titleLines = wrapText(ctx, card.title, maxBlockW, 3);
  }
  const titleLH = titlePx * 1.16 * Math.max(1, f.fontScale);
  const widestTitleW = titleLines.reduce((m, ln) => Math.max(m, ln.width), 0);

  // Measure kicker pill
  let kickerPillW = 0;
  const kickerPillH = 36 * s;
  const kickerGap = 18 * s;
  if (card.kicker) {
    setFont(ctx, 700, 15.5 * s, theme.fontMono);
    setTracking(ctx, 2.2 * s);
    kickerPillW = Math.min(
      maxBlockW,
      ctx.measureText(card.kicker.toUpperCase()).width + (card.icon ? 56 * s : 32 * s),
    );
    setTracking(ctx, 0);
  }

  // Measure subtitle / body pill
  const subText = card.subtitle || card.body;
  let subLines: ReturnType<typeof wrapText> = [];
  const subLH = 28 * s * Math.max(1, f.fontScale);
  let subPillW = 0;
  let subPillH = 0;
  if (subText) {
    setFont(ctx, 500, (portrait ? 21 : 23) * s, theme.fontSans);
    subLines = wrapText(ctx, subText, Math.min(maxBlockW - 36 * s, 860 * s), 2);
    const maxSubW = subLines.reduce((m, ln) => Math.max(m, ln.width), 0);
    subPillW = Math.min(maxBlockW, maxSubW + 40 * s);
    subPillH = subLines.length * subLH + 20 * s;
  }

  const underlineGap = 14 * s;
  const underlineH = 7 * s;
  const subGap = subLines.length > 0 ? 22 * s : 0;

  const blockW = Math.max(160 * s, Math.min(maxBlockW, Math.max(widestTitleW, kickerPillW, subPillW)));
  const blockH =
    (card.kicker ? kickerPillH + kickerGap : 0) +
    titleLines.length * titleLH +
    underlineGap +
    underlineH +
    (subLines.length > 0 ? subGap + subPillH : 0);

  const [rawBx, rawBy] = resolveCardBox(f, card.anchor, blockW, blockH);
  const bx = Math.max(pads.padX, Math.min(width - pads.padX - blockW, rawBx));
  const by = Math.max(pads.padTop, Math.min(height - pads.padBottom - blockH, rawBy));
  const anchorX = align === "left" ? bx : align === "right" ? bx + blockW : bx + blockW / 2;

  let curY = by;

  // 1. Kicker pill (pop-in)
  if (card.kicker) {
    const kPop = easeOutBack(clock.at(0, 0.36));
    const pillX = align === "left" ? bx : align === "right" ? bx + blockW - kickerPillW : anchorX - kickerPillW / 2;
    const pillCy = curY + kickerPillH / 2;

    ctx.save();
    ctx.globalAlpha *= clamp01(clock.at(0, 0.2) * 1.4);
    ctx.translate(pillX + kickerPillW / 2, pillCy);
    const sc = 0.82 + 0.18 * kPop;
    ctx.scale(sc, sc);
    ctx.translate(-(pillX + kickerPillW / 2), -pillCy);

    ctx.shadowColor = "rgba(0,0,0,0.38)";
    ctx.shadowBlur = 16 * s;
    ctx.shadowOffsetY = 4 * s;
    roundedRect(ctx, pillX, curY, kickerPillW, kickerPillH, Math.min(theme.radius, 999) * s);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.shadowColor = "transparent";

    let kx = pillX + 16 * s;
    if (card.icon) {
      drawVectorIcon(ctx, card.icon, kx, curY + (kickerPillH - 16 * s) / 2, 16 * s, {
        color: theme.onAccent,
        strokeWidth: 2.3,
      });
      kx += 22 * s;
    }
    setFont(ctx, 700, 15.5 * s, theme.fontMono);
    setTracking(ctx, 2.2 * s);
    ctx.fillStyle = theme.onAccent;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(card.kicker.toUpperCase(), kx, curY + kickerPillH / 2 + 0.5 * s, kickerPillW - (kx - pillX) - 12 * s);
    setTracking(ctx, 0);
    ctx.restore();

    curY += kickerPillH + kickerGap;
  }

  // 2. Oversized kinetic headline with masked baseline rise
  const shadowColor = theme.mode === "light" ? "rgba(255, 255, 255, 0.78)" : "rgba(0, 0, 0, 0.82)";
  setFont(ctx, theme.displayWeight, titlePx, theme.fontDisplay);
  ctx.textAlign = align;
  ctx.textBaseline = "top";

  titleLines.forEach((ln, idx) => {
    const t = easeOutExpo(clock.at(0.08 + idx * 0.1, 0.52));
    const lineY = curY + idx * titleLH;
    const rise = (1 - t) * titleLH * 1.05;

    ctx.save();
    // Generous clip band so drop shadows & descenders are never clipped once settled
    ctx.beginPath();
    ctx.rect(bx - 36 * s, lineY - 12 * s, blockW + 72 * s, titleLH + 28 * s);
    ctx.clip();

    ctx.globalAlpha *= clamp01(clock.at(0.08 + idx * 0.1, 0.24));
    ctx.shadowColor = shadowColor;
    ctx.shadowBlur = 22 * s;
    ctx.shadowOffsetY = 4 * s;
    ctx.fillStyle = theme.text;
    ctx.fillText(ln.text, anchorX, lineY + rise, maxBlockW);
    ctx.restore();
  });

  curY += titleLines.length * titleLH + underlineGap;

  // 3. Animated accent brush underline
  const lastLineW = titleLines[titleLines.length - 1]?.width ?? widestTitleW;
  const barFullW = Math.max(88 * s, Math.min(blockW, lastLineW * 0.82));
  const barCurW = barFullW * easeInOutCubic(clock.at(0.26, 0.48));
  const barX = align === "left" ? bx : align === "right" ? bx + blockW - barCurW : anchorX - barCurW / 2;

  if (barCurW > 2) {
    ctx.save();
    const grad = ctx.createLinearGradient(barX, curY, barX + barCurW, curY);
    grad.addColorStop(0, accent);
    grad.addColorStop(1, theme.accent2);
    ctx.shadowColor = withAlpha(accent, 0.45);
    ctx.shadowBlur = 12 * s;
    roundedRect(ctx, barX, curY, barCurW, underlineH, underlineH / 2);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();
  }

  curY += underlineH;

  // 4. Optional translucent backing pill for subtitle / body
  if (subLines.length > 0) {
    curY += subGap;
    const subT = easeOutCubic(clock.at(0.36, 0.42));
    const subRise = (1 - subT) * 14 * s;
    const pillX = align === "left" ? bx : align === "right" ? bx + blockW - subPillW : anchorX - subPillW / 2;

    ctx.save();
    ctx.globalAlpha *= subT;
    roundedRect(ctx, pillX, curY + subRise, subPillW, subPillH, Math.min(theme.radius, 12) * s);
    ctx.fillStyle = withAlpha(theme.surface, 0.84);
    ctx.fill();
    ctx.strokeStyle = withAlpha(accent, 0.35);
    ctx.lineWidth = 1.2 * s;
    ctx.stroke();

    setFont(ctx, 500, (portrait ? 21 : 23) * s, theme.fontSans);
    ctx.fillStyle = theme.text;
    ctx.textAlign = align;
    ctx.textBaseline = "top";
    const subTextX = align === "left" ? pillX + 20 * s : align === "right" ? pillX + subPillW - 20 * s : pillX + subPillW / 2;
    subLines.forEach((ln, li) => {
      ctx.fillText(ln.text, subTextX, curY + subRise + 11 * s + li * subLH, subPillW - 40 * s);
    });
    ctx.restore();
  }

  return box(card, bx, by, blockW, blockH);
}
