import { buildSmoothPolyline, lonLatToLaeaKm } from "@mappie/geo";
import type { MapAreaSpec } from "@mappie/schema";
import {
  clamp01,
  DARK,
  GOLD,
  missingAnchor,
  resolveMapAnchorKm,
  TACTICAL_SERIF_FONT,
  tacticalColor,
  type TacticalDrawContext,
  type TacticalDrawResult,
} from "./tactical-geo.js";
import { AREA_TAIL_SEC, type TimedMapItem } from "./tactical-state.js";

const areaRingCache = new WeakMap<object, { key: string; pts: Array<[number, number]> }>();

function areaRingKm(spec: MapAreaSpec, d: TacticalDrawContext): Array<[number, number]> | null {
  const { lon0, lat0 } = d.project.map.projection;
  if (spec.circle) {
    // Anchors may follow edited places / routes, so circles are resolved every time (96 points).
    const c = resolveMapAnchorKm(spec.circle.at, d.project, d.sampleRoute);
    if (!c) return null;
    const km = spec.circle.km;
    return Array.from({ length: 96 }, (_, i): [number, number] => {
      const a = (i * 2 * Math.PI) / 96;
      return [c.km[0] + km * Math.sin(a), c.km[1] + km * Math.cos(a)];
    });
  }
  const ring = spec.ring;
  if (!ring) return null;
  const key = `${lon0},${lat0},${spec.smooth ? 1 : 0}`;
  const cached = areaRingCache.get(ring);
  if (cached?.key === key) return cached.pts;

  let pts = ring.map(([lon, lat]) => lonLatToLaeaKm(lon, lat, lon0, lat0));
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  if (pts.length > 3 && Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-6) pts = pts.slice(0, -1);
  if (spec.smooth && pts.length >= 3) {
    const sub = 12;
    const wrapped = [pts[pts.length - 1]!, ...pts, pts[0]!, pts[1]!];
    // Drop the first and last helper segments so the curve closes without a kink.
    pts = buildSmoothPolyline(wrapped, sub).points.slice(sub, -(sub + 1));
  }
  areaRingCache.set(ring, { key, pts });
  return pts;
}

/** 45° screen-space hatch lines covering `[x0,y0,x1,y1]` (same spacing as hatched territories). */
export function strokeHatchLines(
  ctx: CanvasRenderingContext2D,
  box: [number, number, number, number],
  scale: number,
): void {
  const step = 7 * Math.SQRT2 * scale;
  const [x0, y0, x1, y1] = box;
  // Lines satisfy x + y = k * step, so neighbouring areas and hatched territories line up.
  const from = Math.floor((x0 + y0) / step);
  const to = Math.ceil((x1 + y1) / step);
  ctx.beginPath();
  for (let k = from; k <= to; k++) {
    const sum = k * step;
    ctx.moveTo(sum - y1, y1);
    ctx.lineTo(sum - y0, y0);
  }
  ctx.stroke();
}

/** Overlay areas: drawn above rivers and territories, below routes and marks. */
export function renderMapKitAreas(
  ctx: CanvasRenderingContext2D,
  areas: readonly TimedMapItem<MapAreaSpec>[],
  d: TacticalDrawContext,
): TacticalDrawResult {
  const res: TacticalDrawResult = { boxes: [], warnings: [] };
  const s = d.scale;

  for (const item of areas) {
    const { spec } = item;
    let alpha =
      clamp01((item.localSec - item.fromSec) / 0.8) * clamp01(1 - (item.localSec - item.endSec) / AREA_TAIL_SEC);
    if (item.toSec !== null) alpha *= clamp01(1 - (item.localSec - item.toSec) / 0.8);
    if (alpha <= 0.004) continue;

    const ring = areaRingKm(spec, d);
    if (!ring) {
      if (item.inCurrentScene && spec.circle) res.warnings.push(missingAnchor(item.id, spec.circle.at));
      continue;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let inFrustum = true;
    const pts: Array<[number, number]> = [];
    for (const [xKm, yKm] of ring) {
      const [x, y, vis] = d.toScreen(xKm, yKm);
      if (!vis) inFrustum = false;
      pts.push([x, y]);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
    if (!inFrustum || maxX < 0 || minX > d.width || maxY < 0 || minY > d.height) continue;

    const color = tacticalColor(d.project, spec, GOLD);
    const trace = () => {
      ctx.beginPath();
      pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
    };

    ctx.save();
    ctx.lineJoin = "round";
    if (spec.fillOpacity > 0) {
      trace();
      ctx.globalAlpha = alpha * spec.fillOpacity;
      ctx.fillStyle = color;
      ctx.fill();
    }
    if (spec.hatched) {
      ctx.save();
      trace();
      ctx.clip();
      ctx.globalAlpha = alpha * 0.6;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2 * s;
      strokeHatchLines(
        ctx,
        [Math.max(0, minX), Math.max(0, minY), Math.min(d.width, maxX), Math.min(d.height, maxY)],
        s,
      );
      ctx.restore();
    }
    if (spec.outline) {
      trace();
      ctx.globalAlpha = alpha * 0.6;
      ctx.strokeStyle = DARK;
      ctx.lineWidth = 6 * s;
      ctx.stroke();
      ctx.globalAlpha = alpha * 0.95;
      ctx.strokeStyle = color;
      ctx.lineWidth = 3 * s;
      if (spec.dashed) ctx.setLineDash([14 * s, 10 * s]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    if (spec.label) {
      let lx = (minX + maxX) / 2;
      let ly = (minY + maxY) / 2;
      if (spec.labelAt) {
        const a = resolveMapAnchorKm(spec.labelAt, d.project, d.sampleRoute);
        if (a) [lx, ly] = d.toScreen(a.km[0], a.km[1]);
        else if (item.inCurrentScene) res.warnings.push(missingAnchor(item.id, spec.labelAt));
      }
      ctx.globalAlpha = alpha;
      ctx.font = `700 ${Math.round(26 * s)}px ${TACTICAL_SERIF_FONT}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.strokeStyle = DARK;
      ctx.lineWidth = 5 * s;
      ctx.strokeText(spec.label, lx, ly);
      ctx.fillStyle = color;
      ctx.fillText(spec.label, lx, ly);
      const w = ctx.measureText(spec.label).width;
      res.boxes.push({
        id: item.id,
        label: spec.label,
        kind: "marker",
        x: lx - w / 2,
        y: ly - 15 * s,
        width: w,
        height: 30 * s,
        opacity: alpha,
      });
    }
    ctx.restore();
  }
  return res;
}
