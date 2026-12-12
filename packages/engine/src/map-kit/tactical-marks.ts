import {
  NATO_FRAME,
  NATO_UNIT_SIZES,
  NATO_UNIT_TYPES,
  type MapMarkSpec,
  type MappieProject,
  type NatoParts,
} from "@mappie/schema";
import {
  anchorList,
  clamp01,
  DARK,
  easeOutCubic,
  GOLD,
  missingAnchor,
  pathOf,
  resolveMapAnchorKm,
  TACTICAL_SERIF_FONT,
  tacticalColor,
  type TacticalDrawContext,
  type TacticalDrawResult,
} from "./tactical-geo.js";
import { MARK_TAIL_SEC, type TimedMapItem } from "./tactical-state.js";

/** Delay between the points of one multi-anchor mark. */
const MARK_STAGGER_SEC = 0.2;
const UNIT_W = 46;
const UNIT_H = 30;
/** Unit boxes sit this far beside their anchor so the place dot stays visible. */
const UNIT_OFFSET = 40;

function strokeParts(ctx: CanvasRenderingContext2D, parts: NatoParts, color: string, lineWidth: number): void {
  const lines = parts.lines ? pathOf(parts.lines) : null;
  if (lines) {
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.stroke(lines);
  }
  const fill = parts.fill ? pathOf(parts.fill) : null;
  if (fill) {
    ctx.fillStyle = color;
    ctx.fill(fill);
  }
}

function circle(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(0, r), 0, Math.PI * 2);
}

/** Draw a non-unit symbol in a local frame where 1 unit = 1 px at 1080p. `t` is seconds since appearing. */
function drawSymbol(
  ctx: CanvasRenderingContext2D,
  spec: MapMarkSpec,
  project: MappieProject,
  t: number,
  alpha: number,
): void {
  const fillStroke = (fill: string, stroke: string, lw: number) => {
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lw;
    ctx.stroke();
  };
  const strokeWith = (color: string, lw: number, opacity: number) => {
    ctx.globalAlpha = alpha * opacity;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.stroke();
  };

  switch (spec.kind) {
    case "flash": {
      const pulse = 0.7 + 0.3 * Math.sin(t * 9);
      circle(ctx, 22 * pulse);
      ctx.globalAlpha = alpha * 0.3;
      ctx.fillStyle = spec.color ?? "#ff8a3c";
      ctx.fill();
      ctx.globalAlpha = alpha;
      circle(ctx, 8);
      fillStroke(spec.color ?? "#ffb35c", DARK, 2);
      return;
    }
    case "doubtful":
      circle(ctx, 20);
      ctx.setLineDash([6, 6]);
      strokeWith(spec.color ?? "#ffb35c", 3, 1 - 0.75 * clamp01((t - 1) / 4));
      ctx.setLineDash([]);
      return;
    case "siege":
      circle(ctx, 60 * (1 + 0.6 * (1 - easeOutCubic(t / 4))));
      strokeWith(DARK, 11, 0.5);
      strokeWith(tacticalColor(project, spec, "#e0503a"), 7, 0.95);
      return;
    case "cross": {
      const k = 16 * (0.5 + 0.5 * easeOutCubic(t / 0.33));
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(-k, -k);
      ctx.lineTo(k, k);
      ctx.moveTo(k, -k);
      ctx.lineTo(-k, k);
      strokeWith(DARK, 11, 1);
      strokeWith(spec.color ?? "#e0503a", 6, 1);
      return;
    }
    case "fort":
      ctx.beginPath();
      ctx.moveTo(0, -12.7);
      ctx.lineTo(12.7, 0);
      ctx.lineTo(0, 12.7);
      ctx.lineTo(-12.7, 0);
      ctx.closePath();
      fillStroke(tacticalColor(project, spec, GOLD), DARK, 2.5);
      return;
    case "occupied": {
      const c = tacticalColor(project, spec, "#b8b0a0");
      circle(ctx, 22 * (1 + 0.6 * (1 - easeOutCubic(t / 0.47))));
      ctx.globalAlpha = alpha * 0.28;
      ctx.fillStyle = c;
      ctx.fill();
      strokeWith(DARK, 6, 0.5);
      strokeWith(c, 3.5, 1);
      return;
    }
    case "ring":
      circle(ctx, 17 * (1 + 0.8 * (1 - easeOutCubic(t / 0.47))));
      strokeWith(DARK, 7, 0.6);
      strokeWith(tacticalColor(project, spec, GOLD), 4, 1);
      return;
    case "dot":
      circle(ctx, 7 * (0.4 + 0.6 * easeOutCubic(t / 0.33)));
      fillStroke(tacticalColor(project, spec, "#d8d2c4"), DARK, 2);
      return;
    case "mine":
      for (const [x, y] of [
        [-14, 4],
        [0, -8],
        [14, 4],
      ] as const) {
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        fillStroke("#2a2a2a", "#d8ccaa", 1.5);
        ctx.beginPath();
        ctx.moveTo(x, y - 8);
        ctx.lineTo(x, y + 8);
        ctx.moveTo(x - 8, y);
        ctx.lineTo(x + 8, y);
        ctx.stroke();
      }
      return;
    case "break": {
      const p = clamp01(t / 1.33);
      circle(ctx, 10 + 26 * p);
      strokeWith("#ffb35c", 3, 1 - p);
      ctx.globalAlpha = alpha;
      circle(ctx, 6);
      fillStroke(p < 0.6 ? "#ffb35c" : GOLD, DARK, 2);
      return;
    }
    case "whiteflag": {
      const w = Math.sin(t * 7.5) * 2;
      ctx.beginPath();
      ctx.moveTo(0, 14);
      ctx.lineTo(0, -22);
      strokeWith(DARK, 4, 1);
      strokeWith("#d8ccaa", 2, 1);
      ctx.beginPath();
      ctx.moveTo(1, -22);
      ctx.quadraticCurveTo(10, -24 + w, 20, -20);
      ctx.lineTo(20, -6);
      ctx.quadraticCurveTo(10, -10 + w, 1, -8);
      ctx.closePath();
      fillStroke("#f4f1e8", DARK, 1.5);
      return;
    }
    case "unit":
      return;
  }
}

/** Side of the anchor for a unit box: explicit, else opposite the place label, else centred. */
function unitSideOf(spec: MapMarkSpec, placeId: string | undefined, d: TacticalDrawContext): -1 | 0 | 1 {
  if (spec.side) return spec.side === "left" ? -1 : spec.side === "right" ? 1 : 0;
  const dir = placeId ? d.labelDirOf(placeId) : null;
  return dir === null ? 0 : dir === "left" ? 1 : -1;
}

/** Draw the box in the current local frame; returns the designation text width. */
function drawUnitBox(ctx: CanvasRenderingContext2D, spec: MapMarkSpec, color: string, textDir: -1 | 1): number {
  ctx.fillStyle = color;
  ctx.fillRect(-UNIT_W / 2, -UNIT_H / 2, UNIT_W, UNIT_H);
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 3;
  ctx.strokeRect(-UNIT_W / 2, -UNIT_H / 2, UNIT_W, UNIT_H);

  ctx.save();
  ctx.scale(UNIT_W / NATO_FRAME.w, 1);
  ctx.translate(-NATO_FRAME.w / 2, -NATO_FRAME.h / 2);
  strokeParts(ctx, NATO_UNIT_TYPES[spec.unitType ?? "infantry"], DARK, 2.5);
  if (spec.unitSize) {
    // Echelon marks sit on the dark map above the box: light strokes over a dark casing.
    const parts = NATO_UNIT_SIZES[spec.unitSize];
    strokeParts(ctx, { lines: parts.lines }, DARK, 5);
    strokeParts(ctx, parts, "#f3ead2", 2.2);
  }
  ctx.restore();

  if (!spec.text) return 0;
  ctx.font = `900 30px ${TACTICAL_SERIF_FONT}`;
  ctx.textAlign = textDir < 0 ? "right" : "left";
  ctx.textBaseline = "middle";
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 5;
  ctx.strokeText(spec.text, textDir * 32, 1);
  ctx.fillStyle = "#f7f0de";
  ctx.fillText(spec.text, textDir * 32, 1);
  return ctx.measureText(spec.text).width + 9;
}

export function renderMapKitMarks(
  ctx: CanvasRenderingContext2D,
  marks: readonly TimedMapItem<MapMarkSpec>[],
  d: TacticalDrawContext,
): TacticalDrawResult {
  const res: TacticalDrawResult = { boxes: [], warnings: [] };
  // Unit boxes carry text, so they are drawn last and stay readable above flashes and rings.
  const ordered = [...marks].sort((a, b) => Number(a.spec.kind === "unit") - Number(b.spec.kind === "unit"));

  for (const item of ordered) {
    const { spec } = item;
    const anchors = anchorList(spec.at);
    anchors.forEach((anchor, i) => {
      const t = item.localSec - item.fromSec - i * MARK_STAGGER_SEC;
      if (t < 0) return;
      let alpha = clamp01(t / 0.4) * clamp01(1 - (item.localSec - item.endSec) / MARK_TAIL_SEC);
      if (item.toSec !== null) {
        alpha *= clamp01(1 - (item.localSec - item.toSec - i * MARK_STAGGER_SEC) / 0.5);
      }

      const pos = resolveMapAnchorKm(anchor, d.project, d.sampleRoute);
      if (!pos) {
        if (item.inCurrentScene) res.warnings.push(missingAnchor(item.id, anchor));
        return;
      }
      if (alpha <= 0.004) return;
      const [sx, sy, vis] = d.toScreen(pos.km[0], pos.km[1]);
      const pad = 420 * d.scale;
      if (!vis || sx < -pad || sx > d.width + pad || sy < -pad || sy > d.height + pad) return;

      const k = d.scale * (spec.scale ?? 1);
      const x = sx + (spec.dx ?? 0) * d.scale;
      const y = sy + (spec.dy ?? 0) * d.scale;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineJoin = "round";
      ctx.translate(x, y);
      ctx.scale(k, k);

      if (spec.kind !== "unit") {
        drawSymbol(ctx, spec, d.project, t, alpha);
        ctx.restore();
        return;
      }

      const side = unitSideOf(spec, pos.placeId, d);
      const textDir = side < 0 ? -1 : 1;
      const pop = 0.6 + 0.4 * easeOutCubic(t / 0.33);
      ctx.translate(side * UNIT_OFFSET, 0);
      ctx.scale(pop, pop);
      const textW = drawUnitBox(ctx, spec, tacticalColor(d.project, spec, "#b8b0a0"), textDir);
      ctx.restore();

      const cx = x + side * UNIT_OFFSET * k;
      const left = cx - (UNIT_W / 2 + (textDir < 0 ? textW : 0)) * k;
      const right = cx + (UNIT_W / 2 + (textDir > 0 ? textW : 0)) * k;
      res.boxes.push({
        id: anchors.length > 1 ? `${item.id}#${i + 1}` : item.id,
        label: spec.text ?? spec.kind,
        kind: "marker",
        x: left,
        y: y - (UNIT_H / 2 + 2) * k,
        width: right - left,
        height: (UNIT_H + 4) * k,
        opacity: alpha,
      });
    });
  }
  return res;
}
