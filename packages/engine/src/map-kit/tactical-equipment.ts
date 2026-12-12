import { MIL_ICONS, type MilIconId } from "@mappie/schema";
import {
  clamp01,
  DARK,
  easeInOutCubic,
  missingAnchor,
  pathOf,
  pointOnRoute,
  resolveMapAnchorKm,
  TACTICAL_SERIF_FONT,
  tacticalColor,
  type TacticalDrawContext,
  type TacticalDrawResult,
  routeEase,
} from "./tactical-geo.js";
import type { TimedMapEquipment } from "./tactical-state.js";

const DEG = Math.PI / 180;

export interface EquipmentPose {
  x: number;
  y: number;
  /** Heading in radians, 0 = right, clockwise positive. */
  h: number;
}

/** Offset of unit `i` from the lead, in the lead's frame (+x = forward). */
function formationSlot(f: "line" | "vee" | "column", i: number, n: number, gap: number): [number, number] {
  if (f === "vee") {
    const k = Math.ceil(i / 2);
    return [-k * gap * 0.8, (i % 2 ? -1 : 1) * k * gap * 0.8];
  }
  if (f === "column") return [-i * gap, 0];
  return [0, (i - (n - 1) / 2) * gap];
}

/** Screen-space pose of every unit of one equipment group; null when its anchor / route is missing. */
export function computeEquipmentPoses(item: TimedMapEquipment, d: TacticalDrawContext): EquipmentPose[] | null {
  const { spec } = item;
  const s = d.scale;
  const size = spec.size * s;
  const n = spec.count;
  const gap = size * (spec.formation === "column" ? 1.15 : 1.05);

  if (spec.at !== undefined) {
    const a = resolveMapAnchorKm(spec.at, d.project, d.sampleRoute);
    if (!a) return null;
    const [x, y] = d.toScreen(a.km[0], a.km[1]);
    return Array.from({ length: n }, (_, i) => {
      // A parked column is laid out as a centred row.
      const [ox, oy] =
        spec.formation === "column" ? [(i - (n - 1) / 2) * gap, 0] : formationSlot(spec.formation ?? "line", i, n, gap);
      return { x: x + ox, y: y + oy, h: 0 };
    });
  }

  const route = d.project.routes.find((r) => r.id === spec.on);
  if (!route) return null;
  const poly = d.sampleRoute(route);
  const L = poly.totalLength;
  const kmPerPx = d.widthKm / Math.max(1, d.width);
  const [u0, u1] = spec.along ?? [0, 1];
  // Nothing moves after its fate.
  const tSec = item.fateSec !== null ? Math.min(item.localSec, item.fateSec) : item.localSec;
  const raw = clamp01((tSec - item.fromSec) / Math.max(0.05, item.travelToSec - item.fromSec));
  const p = item.ridesRouteEvent ? routeEase(item.routeEase, raw) : easeInOutCubic(raw);
  const used = (u1 - u0) * L;
  const dir = used < 0 ? -1 : 1;
  const lead = u0 * L + p * used;
  const column = spec.formation === "column" && n > 1;
  // Followers keep a screen-constant gap; squeeze it when the route is too short for the column.
  const gapKm = column ? Math.min(gap * kmPerPx, (Math.abs(used) * 0.5) / (n - 1)) : 0;
  const sidePx = spec.routeSide ? (spec.routeSide === "left" ? 1 : -1) * (size * 0.9 + 20 * s) : 0;
  // Heading from an ~18 px chord each way: a point tangent makes the bow twitch at small kinks.
  const chord = 18 * s * kmPerPx * dir;

  const pose = (dist: number): EquipmentPose => {
    const clampDist = (v: number) => Math.max(0, Math.min(L, v));
    const [x, y] = d.toScreen(...pointOnRoute(poly, dist));
    const [ax, ay] = d.toScreen(...pointOnRoute(poly, clampDist(dist - chord)));
    const [bx, by] = d.toScreen(...pointOnRoute(poly, clampDist(dist + chord)));
    const len = Math.hypot(bx - ax, by - ay);
    const tx = len > 1e-6 ? (bx - ax) / len : 1;
    const ty = len > 1e-6 ? (by - ay) / len : 0;
    return { x: x + ty * sidePx, y: y - tx * sidePx, h: Math.atan2(ty, tx) };
  };

  const head = pose(lead);
  const c = Math.cos(head.h);
  const sn = Math.sin(head.h);
  return Array.from({ length: n }, (_, i) => {
    if (column) {
      const back = lead - dir * i * gapKm;
      return pose(dir > 0 ? Math.max(u0 * L, back) : Math.min(u0 * L, back));
    }
    const [ox, oy] = formationSlot(spec.formation ?? "vee", i, n, gap);
    return { x: head.x + ox * c - oy * sn, y: head.y + ox * sn + oy * c, h: head.h };
  });
}

function circle(ctx: CanvasRenderingContext2D, r: number): void {
  ctx.beginPath();
  ctx.arc(0, 0, Math.max(0, r), 0, Math.PI * 2);
}

interface GlyphStyle {
  size: number;
  color: string;
  heading: number;
  flip: boolean;
  /** 0..1 darkening for burnt-out vehicles. */
  dark: number;
  timeSec: number;
  alpha: number;
}

function drawGlyph(ctx: CanvasRenderingContext2D, iconId: MilIconId, g: GlyphStyle): void {
  const ic = MIL_ICONS[iconId];
  const k = 64 / g.size;
  ctx.save();
  ctx.scale(1 / k, 1 / k);
  ctx.rotate(g.heading);
  if (g.flip) ctx.scale(-1, 1);
  ctx.lineJoin = "round";

  if (ic.rotor) {
    ctx.save();
    ctx.rotate(((g.timeSec * 270) % 360) * DEG);
    circle(ctx, ic.rotor);
    ctx.globalAlpha = g.alpha * 0.13;
    ctx.fillStyle = g.color;
    ctx.fill();
    ctx.globalAlpha = g.alpha * 0.55;
    ctx.strokeStyle = g.color;
    ctx.lineWidth = 1.2 * k;
    ctx.setLineDash([ic.rotor * 1.2, ic.rotor * 0.37]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  ctx.translate(-32, -32);
  ctx.globalAlpha = g.alpha;
  const body = pathOf(ic.d);
  if (!body) {
    ctx.fillStyle = g.color;
    ctx.fillRect(8, 22, 48, 20);
    ctx.restore();
    return;
  }
  // Stroke first, fill on top, so thin gun barrels keep their faction color.
  ctx.strokeStyle = DARK;
  ctx.lineWidth = 2 * k;
  ctx.stroke(body);
  ctx.fillStyle = g.color;
  ctx.fill(body);
  const detail = ic.detail ? pathOf(ic.detail) : null;
  if (detail) {
    ctx.fill(detail);
    ctx.globalAlpha = g.alpha * 0.8;
    ctx.lineWidth = 0.6 * k;
    ctx.stroke(detail);
    ctx.globalAlpha = g.alpha;
    ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
    ctx.fill(detail);
  }
  if (g.dark > 0) {
    ctx.globalAlpha = g.alpha * 0.6 * g.dark;
    ctx.fillStyle = "#1a120c";
    ctx.fill(body);
    if (detail) ctx.fill(detail);
  }
  ctx.restore();
}

export function renderMapKitEquipment(
  ctx: CanvasRenderingContext2D,
  equipment: readonly TimedMapEquipment[],
  d: TacticalDrawContext,
): TacticalDrawResult {
  const res: TacticalDrawResult = { boxes: [], warnings: [] };
  const s = d.scale;

  for (const item of equipment) {
    const { spec } = item;
    const poses = computeEquipmentPoses(item, d);
    if (!poses) {
      if (item.inCurrentScene) {
        res.warnings.push(
          spec.at !== undefined
            ? missingAnchor(item.id, spec.at)
            : { id: item.id, code: "MAP_KIT_ROUTE_NOT_FOUND", message: `找不到路线 "${spec.on}"` },
        );
      }
      continue;
    }
    const show = clamp01((item.localSec - item.fromSec) / 0.4) * clamp01((item.goneSec - item.localSec) / 0.4);
    if (show <= 0.004) continue;

    const top = MIL_ICONS[spec.icon].view === "top";
    const color = tacticalColor(d.project, spec, "#b8b0a0");
    const size = spec.size * s;
    const q = item.fateSec !== null ? Math.max(0, item.localSec - item.fateSec) : 0;
    const fate = q > 0 ? spec.fate?.kind : undefined;
    const row = spec.at !== undefined && spec.formation === "column" && spec.count > 1;

    poses.forEach((u, i) => {
      const x = u.x + (spec.dx ?? 0) * s;
      const y = u.y + (spec.dy ?? 0) * s;
      if (x < -size * 2 || x > d.width + size * 2 || y < -size * 2 || y > d.height + size * 2) return;
      const flip = !top && Math.cos(u.h) < -0.05;
      let alpha = show;
      let dark = 0;

      ctx.save();
      ctx.translate(x, y);

      ctx.save();
      if (fate === "sink") {
        const k = Math.min(q / 1.2, 1);
        alpha *= 1 - k;
        ctx.translate(0, 6 * s * k);
        ctx.rotate((flip ? -10 : 10) * DEG * k);
      } else if (fate === "down") {
        const k = Math.min(q / 1.2, 1);
        alpha *= 1 - k;
        ctx.translate(8 * s * k, 46 * s * k * k);
        ctx.rotate(600 * DEG * k);
        ctx.scale(1 - 0.5 * k, 1 - 0.5 * k);
      } else if (fate === "burn") {
        dark = Math.min(q / 2, 1);
      }
      if (alpha > 0.004) {
        // Rotors of one formation run slightly out of phase.
        const timeSec = item.localSec + i * 0.17;
        drawGlyph(ctx, spec.icon, { size, color, heading: top ? u.h : 0, flip, dark, timeSec, alpha });
      }
      ctx.restore();

      if (fate === "sink" && q < 1.2) {
        const k = q / 1.2;
        circle(ctx, size * (0.3 + 0.6 * k));
        ctx.globalAlpha = show * 0.8 * (1 - k);
        ctx.strokeStyle = "#bfe0f0";
        ctx.lineWidth = 2 * s;
        ctx.stroke();
      } else if (fate === "down" && q < 0.47) {
        const b = q / 0.47;
        const fl = Math.sin(b * Math.PI);
        circle(ctx, size * (0.25 + 0.5 * b));
        ctx.globalAlpha = show * 0.55 * fl;
        ctx.fillStyle = "#ffb35c";
        ctx.fill();
        circle(ctx, size * 0.18);
        ctx.globalAlpha = show * fl;
        ctx.fillStyle = "#fff2c8";
        ctx.fill();
      } else if (fate === "burn") {
        const f = q * 30;
        const flick = 0.75 + 0.25 * Math.sin((f + i * 7) * 0.9) * Math.sin((f + i * 3) * 0.37);
        circle(ctx, size * 0.45 * flick * (1 - 0.4 * dark));
        ctx.globalAlpha = show * (0.75 - 0.4 * dark);
        ctx.fillStyle = "#ff8a3c";
        ctx.fill();
      }

      const name = spec.names?.[i];
      if (name && alpha > 0.004) {
        // Ships parked in a row alternate below / above so neighbouring names do not touch.
        const pos = spec.labelPos ?? (row ? (i % 2 ? "above" : "below") : "right");
        const font = 20 * s;
        const lateral = pos === "right" || pos === "left";
        const lx = pos === "right" ? size * 0.5 + 6 * s : pos === "left" ? -size * 0.5 - 6 * s : 0;
        const ly = lateral ? 0 : (pos === "below" ? 1 : -1) * (size * 0.3 + font * 0.65);
        ctx.globalAlpha = alpha;
        ctx.font = `700 ${Math.round(font)}px ${TACTICAL_SERIF_FONT}`;
        ctx.textAlign = pos === "right" ? "left" : pos === "left" ? "right" : "center";
        ctx.textBaseline = "middle";
        ctx.lineJoin = "round";
        ctx.strokeStyle = DARK;
        ctx.lineWidth = 4 * s;
        ctx.strokeText(name, lx, ly);
        ctx.fillStyle = "#f3ead2";
        ctx.fillText(name, lx, ly);
      }
      ctx.restore();
    });
  }
  return res;
}
