import { lonLatToLaeaKm } from "@mappie/geo";
import type { MappieProject, Scene } from "@mappie/schema";

const GOLD = "#e8c87a";
const ASIDE_COLOR = "#a9bccd";
const ASIDE_TEXT = "#dde6ee";
const SERIF_FONT = `"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif`;
const SANS_FONT = `"Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif`;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function easeOutExpo(t: number): number {
  const x = clamp01(t);
  return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x);
}

export interface MapKitOverlayContext {
  project: MappieProject;
  scene: Scene;
  prevScene?: Scene | null;
  localSec: number;
  sceneDurSec: number;
  width: number;
  height: number;
  projectToScreen?: (lon: number, lat: number) => [number, number] | null;
}

/**
 * Renders mappie-toolkit's signature historical map screen-space UI overlays:
 * 1. Top-left Brand Eyebrow + Exponential Rolling Year Counter (`1911 年`)
 * 2. Top-right Documentary Notes & Cold-Blue Dashed 「补注」 Aside Cards
 * 3. Animated Numeric Counter Box (`mapKit.counter`)
 * 4. Off-Screen Directional Edge Pointers (`mapKit.pointers`)
 */
export function renderMapKitOverlays(
  ctx: CanvasRenderingContext2D,
  input: MapKitOverlayContext,
): void {
  const { project, scene, prevScene, localSec, sceneDurSec, width, height, projectToScreen } = input;
  const kit = scene.mapKit;
  if (!kit && !scene.yearLabel) return;

  const s = Math.min(width / 1920, height / 1080);
  const dur = Math.max(0.1, sceneDurSec);
  const progress = clamp01(localSec / dur);

  // 1. Top-left Rolling Year Counter (when mapKit is active on the scene)
  if (kit && scene.yearLabel) {
    renderRollingYearCounter(ctx, scene, prevScene, localSec, kit.brandLabel, s);
  }

  // 2. Top-right Documentary Notes + Cold-Blue Dashed 「补注」 Asides
  if (kit?.notes && kit.notes.length > 0) {
    renderDocumentaryNotes(ctx, kit.notes, localSec, dur, width, s);
  }

  // 3. Animated Numeric Counter Box (bottom-left above caption/inset or mid-left)
  if (kit?.counter) {
    renderCounterBox(ctx, kit.counter, progress, height, s);
  }

  // 4. Off-Screen Edge Pointers
  if (kit?.pointers && kit.pointers.length > 0 && projectToScreen) {
    renderOffscreenPointers(ctx, project, kit.pointers, progress, width, height, s, projectToScreen);
  }
}

function parseLeadingYear(label?: string): number | null {
  if (!label) return null;
  const m = label.match(/\d{3,4}/);
  return m ? Number(m[0]) : null;
}

function renderRollingYearCounter(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  prevScene: Scene | null | undefined,
  localSec: number,
  brandLabel: string | undefined,
  s: number,
): void {
  const targetYear = parseLeadingYear(scene.yearLabel);
  const prevYear = parseLeadingYear(prevScene?.yearLabel);
  let displayYear = scene.yearLabel;
  let suffix = "";
  if (targetYear !== null) {
    const t = easeOutExpo(clamp01((localSec - 0.15) / 1.0));
    const current = prevYear !== null ? Math.round(prevYear + (targetYear - prevYear) * t) : targetYear;
    displayYear = String(current);
    suffix = scene.yearLabel.includes("年") ? "年" : "年";
  }

  ctx.save();
  const x = Math.round(84 * s);
  const y = Math.round(78 * s);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.shadowColor = "rgba(0, 0, 0, 0.85)";
  ctx.shadowBlur = 18 * s;
  ctx.shadowOffsetY = 2 * s;

  if (brandLabel) {
    ctx.font = `700 ${Math.round(28 * s)}px ${SERIF_FONT}`;
    ctx.fillStyle = "#efe6cf";
    ctx.fillText(brandLabel, x, y);
  }

  const yearY = brandLabel ? y + Math.round(34 * s) : y;
  ctx.font = `900 ${Math.round(92 * s)}px ${SERIF_FONT}`;
  ctx.fillStyle = GOLD;
  ctx.fillText(displayYear, x, yearY);

  if (suffix) {
    const yearW = ctx.measureText(displayYear).width;
    ctx.font = `700 ${Math.round(38 * s)}px ${SERIF_FONT}`;
    ctx.fillStyle = "#f3ead2";
    ctx.fillText(suffix, x + yearW + Math.round(10 * s), yearY + Math.round(44 * s));
  }

  if (scene.dateLabel) {
    ctx.font = `600 ${Math.round(24 * s)}px ${SANS_FONT}`;
    ctx.fillStyle = "rgba(239, 230, 207, 0.84)";
    ctx.fillText(scene.dateLabel, x + Math.round(4 * s), yearY + Math.round(98 * s));
  }
  ctx.restore();
}

function renderDocumentaryNotes(
  ctx: CanvasRenderingContext2D,
  notes: NonNullable<NonNullable<Scene["mapKit"]>["notes"]>,
  localSec: number,
  durSec: number,
  width: number,
  s: number,
): void {
  const rightX = width - Math.round(84 * s);
  let curY = Math.round(82 * s);
  const leadSec = 0.25;
  const maxCardW = Math.round(Math.min(width * 0.54, 1020 * s));

  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]!;
    const startSec =
      note.at !== undefined
        ? note.at * durSec
        : leadSec + ((durSec - leadSec) * i * 0.78) / Math.max(1, notes.length);
    const fadeIn = clamp01((localSec - startSec) / 0.45);
    const fadeOut = clamp01((durSec - localSec) / 0.4);
    const alpha = Math.min(fadeIn, fadeOut);
    if (alpha <= 0.01) continue;

    const slideX = (1 - easeOutExpo(fadeIn)) * 28 * s;
    const isAside = Boolean(note.aside);
    const fontSize = Math.round((isAside ? 32 : 38) * s);
    const padX = Math.round(22 * s);
    const padY = Math.round(11 * s);
    const badgeW = isAside ? Math.round(66 * s) : 0;
    const badgeGap = isAside ? Math.round(12 * s) : 0;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `800 ${fontSize}px ${SERIF_FONT}`;
    const textW = Math.min(maxCardW - padX * 2 - badgeW - badgeGap, ctx.measureText(note.text).width);
    const cardW = textW + padX * 2 + badgeW + badgeGap;
    const cardH = fontSize + padY * 2;
    const x = rightX - cardW + slideX;

    // Gradient backdrop matching mappie-toolkit Notes
    const grad = ctx.createLinearGradient(x, curY, x + cardW, curY);
    grad.addColorStop(0, "rgba(10, 8, 6, 0.48)");
    grad.addColorStop(1, "rgba(10, 8, 6, 0.84)");
    ctx.fillStyle = grad;
    ctx.fillRect(x, curY, cardW, cardH);

    // Right accent border (solid gold for main notes, dashed steel-blue for 「补注」)
    ctx.strokeStyle = isAside ? ASIDE_COLOR : GOLD;
    ctx.lineWidth = Math.max(2, 5 * s);
    if (isAside) {
      ctx.setLineDash([8 * s, 5 * s]);
    }
    ctx.beginPath();
    ctx.moveTo(x + cardW, curY);
    ctx.lineTo(x + cardW, curY + cardH);
    ctx.stroke();
    ctx.setLineDash([]);

    // Optional 「补注」 badge
    if (isAside) {
      const bx = x + padX;
      const by = curY + Math.round((cardH - 26 * s) / 2);
      const bh = Math.round(26 * s);
      ctx.strokeStyle = ASIDE_COLOR;
      ctx.lineWidth = Math.max(1, 1.5 * s);
      ctx.strokeRect(bx, by, badgeW, bh);
      ctx.font = `700 ${Math.round(18 * s)}px ${SANS_FONT}`;
      ctx.fillStyle = ASIDE_COLOR;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("补注", bx + badgeW / 2, by + bh / 2);
    }

    // Note text
    ctx.font = `800 ${fontSize}px ${SERIF_FONT}`;
    ctx.fillStyle = isAside ? ASIDE_TEXT : "#f6e7bd";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowBlur = 8 * s;
    ctx.fillText(note.text, x + padX + badgeW + badgeGap, curY + cardH / 2, textW + 4);
    ctx.restore();

    curY += cardH + Math.round(12 * s);
  }
}

function renderCounterBox(
  ctx: CanvasRenderingContext2D,
  counter: NonNullable<NonNullable<Scene["mapKit"]>["counter"]>,
  progress: number,
  height: number,
  s: number,
): void {
  const fadeIn = clamp01((progress - counter.from) / 0.08);
  const fadeOut = clamp01((counter.to + 0.06 - progress) / 0.06);
  const alpha = Math.min(fadeIn, fadeOut);
  if (alpha <= 0.01) return;

  const t = easeOutExpo(clamp01((progress - counter.from) / Math.max(0.05, counter.to - counter.from)));
  const val = Math.round(counter.fromValue + (counter.toValue - counter.fromValue) * t);
  const valStr = `${val.toLocaleString()}${counter.unit ?? ""}`;

  ctx.save();
  ctx.globalAlpha = alpha;
  const x = Math.round(84 * s);
  const y = height - Math.round(310 * s);
  const w = Math.round(290 * s);
  const h = Math.round(108 * s);
  ctx.fillStyle = "rgba(10, 12, 16, 0.82)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = GOLD;
  ctx.fillRect(x, y, Math.max(2, 4 * s), h);

  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.font = `600 ${Math.round(20 * s)}px ${SANS_FONT}`;
  ctx.fillStyle = "#c4c7c5";
  ctx.fillText(counter.label, x + Math.round(18 * s), y + Math.round(14 * s));

  ctx.font = `900 ${Math.round(44 * s)}px ${SERIF_FONT}`;
  ctx.fillStyle = GOLD;
  ctx.fillText(valStr, x + Math.round(18 * s), y + Math.round(44 * s));
  ctx.restore();
}

function renderOffscreenPointers(
  ctx: CanvasRenderingContext2D,
  project: MappieProject,
  pointers: NonNullable<NonNullable<Scene["mapKit"]>["pointers"]>,
  progress: number,
  width: number,
  height: number,
  s: number,
  projectToScreen: (lon: number, lat: number) => [number, number] | null,
): void {
  const margin = Math.round(58 * s);
  const cx = width / 2;
  const cy = height / 2;
  const proj = project.map.projection;

  for (const ptr of pointers) {
    if (progress < ptr.from || progress > ptr.to) continue;
    const place = project.places.find((p) => p.id === ptr.at);
    if (!place) continue;
    const screen = projectToScreen(place.lon, place.lat);
    if (!screen) continue;
    const [sx, sy] = screen;
    // Only show pointer when target is outside the visible viewport
    if (sx >= margin && sx <= width - margin && sy >= margin && sy <= height - margin) continue;

    const dx = sx - cx;
    const dy = sy - cy;
    const angle = Math.atan2(dy, dx);
    const maxDx = width / 2 - margin;
    const maxDy = height / 2 - margin;
    const scaleX = Math.abs(dx) > 1e-3 ? maxDx / Math.abs(dx) : Infinity;
    const scaleY = Math.abs(dy) > 1e-3 ? maxDy / Math.abs(dy) : Infinity;
    const k = Math.min(scaleX, scaleY);
    const ex = cx + dx * k;
    const ey = cy + dy * k;

    const fade = Math.min(clamp01((progress - ptr.from) / 0.06), clamp01((ptr.to - progress) / 0.06));
    ctx.save();
    ctx.globalAlpha = fade;
    ctx.translate(ex, ey);
    ctx.rotate(angle);
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.moveTo(14 * s, 0);
    ctx.lineTo(-8 * s, -8 * s);
    ctx.lineTo(-4 * s, 0);
    ctx.lineTo(-8 * s, 8 * s);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = fade;
    ctx.font = `700 ${Math.round(22 * s)}px ${SERIF_FONT}`;
    ctx.fillStyle = "#f3ead2";
    ctx.shadowColor = "rgba(0,0,0,0.9)";
    ctx.shadowBlur = 8 * s;
    const lx = ex - Math.cos(angle) * 26 * s;
    const ly = ey - Math.sin(angle) * 26 * s;
    ctx.textAlign = Math.cos(angle) > 0.25 ? "right" : Math.cos(angle) < -0.25 ? "left" : "center";
    ctx.textBaseline = "middle";
    // Reference lonLatToLaeaKm only to keep tree-shaking clean if needed
    void lonLatToLaeaKm;
    void proj;
    ctx.fillText(ptr.label, lx, ly);
    ctx.restore();
  }
}
