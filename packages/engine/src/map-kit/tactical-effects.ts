import { laeaKmToLonLat, lonLatToLaeaKm } from "@mappie/geo";
import type { MappieProject, Scene } from "@mappie/schema";

const GOLD = "#f0cf7a";
const SERIF_FONT = `"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif`;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export interface TacticalGeoContext {
  project: MappieProject;
  scene: Scene;
  prevScene?: Scene | null;
  localSec: number;
  sceneDurSec: number;
  width: number;
  height: number;
  projectToScreen: (lon: number, lat: number) => [number, number] | null;
}

/**
 * Renders basemap-only atmosphere tint (`night` / `haze`) with smooth 1-second
 * transition from the previous scene, matching `XinhaiRevolution.tsx` `Tone`.
 * Should be invoked BEFORE vector routes/labels so foreground stays crisp & bright.
 */
export function renderMapKitTone(
  ctx: CanvasRenderingContext2D,
  input: Pick<TacticalGeoContext, "scene" | "prevScene" | "localSec" | "width" | "height">,
): void {
  const curNight = input.scene.mapKit?.tone?.night ?? 0;
  const prevNight = input.prevScene?.mapKit?.tone?.night ?? curNight;
  const curHaze = input.scene.mapKit?.tone?.haze ?? 0;
  const prevHaze = input.prevScene?.mapKit?.tone?.haze ?? curHaze;

  const t = clamp01(input.localSec / 1.0);
  const night = prevNight + (curNight - prevNight) * t;
  const haze = prevHaze + (curHaze - prevHaze) * t;
  if (night <= 0.005 && haze <= 0.005) return;

  ctx.save();
  if (night > 0.005) {
    ctx.fillStyle = `rgba(6, 16, 31, ${(0.52 * night).toFixed(3)})`;
    ctx.fillRect(0, 0, input.width, input.height);
    ctx.fillStyle = `rgba(10, 26, 51, ${(0.22 * night).toFixed(3)})`;
    ctx.fillRect(0, 0, input.width, input.height);
  }
  if (haze > 0.005) {
    const grad = ctx.createRadialGradient(
      input.width * 0.5,
      input.height * 0.55,
      0,
      input.width * 0.5,
      input.height * 0.55,
      Math.max(input.width, input.height) * 0.65,
    );
    grad.addColorStop(0, `rgba(196, 150, 96, ${(0.32 * haze).toFixed(3)})`);
    grad.addColorStop(1, `rgba(160, 112, 62, ${(0.55 * haze).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, input.width, input.height);
  }
  ctx.restore();
}

/**
 * Renders map-anchored tactical effects (`Ripple` & `RangeCircle`) that stay
 * screen-constant in stroke/radius regardless of camera zoom.
 */
export function renderMapKitTacticalEffects(
  ctx: CanvasRenderingContext2D,
  input: TacticalGeoContext,
): void {
  const kit = input.scene.mapKit;
  if (!kit) return;

  const s = Math.min(input.width / 1920, input.height / 1080);
  const dur = Math.max(0.1, input.sceneDurSec);
  const progress = clamp01(input.localSec / dur);

  if (kit.ranges && kit.ranges.length > 0) {
    renderRangeCircles(ctx, input.project, kit.ranges, progress, s, input.projectToScreen);
  }
  if (kit.ripples && kit.ripples.length > 0) {
    renderRipples(ctx, input.project, kit.ripples, input.localSec, dur, s, input.projectToScreen);
  }
}

function renderRipples(
  ctx: CanvasRenderingContext2D,
  project: MappieProject,
  ripples: NonNullable<NonNullable<Scene["mapKit"]>["ripples"]>,
  localSec: number,
  durSec: number,
  s: number,
  projectToScreen: (lon: number, lat: number) => [number, number] | null,
): void {
  const cycleSec = 3.0; // 90 frames @ 30fps
  const ringStepSec = 0.833; // 25 frames @ 30fps

  for (const rp of ripples) {
    const place = project.places.find((p) => p.id === rp.at);
    if (!place) continue;
    const elapsed = localSec - 0.5 - rp.delay * durSec;
    if (elapsed < 0) continue;
    const screen = projectToScreen(place.lon, place.lat);
    if (!screen) continue;
    const [sx, sy] = screen;

    ctx.save();
    for (let i = 0; i < 3; i++) {
      const ringT = elapsed - i * ringStepSec;
      if (ringT < 0) continue;
      const p = (ringT % cycleSec) / cycleSec;
      const radius = (14 + 90 * p) * s;
      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.strokeStyle = rp.color || GOLD;
      ctx.globalAlpha = Math.max(0, 1 - p);
      ctx.lineWidth = Math.max(1, 4 * (1 - p) * s);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function renderRangeCircles(
  ctx: CanvasRenderingContext2D,
  project: MappieProject,
  ranges: NonNullable<NonNullable<Scene["mapKit"]>["ranges"]>,
  progress: number,
  s: number,
  projectToScreen: (lon: number, lat: number) => [number, number] | null,
): void {
  const proj = project.map.projection;

  for (const r of ranges) {
    const drawP = clamp01((progress - r.from) / Math.max(0.02, r.to - r.from));
    if (drawP <= 0) continue;
    const offPoint = r.off ?? 0.98;
    const fade = progress > offPoint ? clamp01(1 - (progress - offPoint) / 0.08) : 1;
    if (fade <= 0.01) continue;

    let anchorLonLat: [number, number] | null = null;
    if (r.at.startsWith("r:")) {
      const route = project.routes.find((rt) => rt.id === r.at.slice(2));
      anchorLonLat = route?.waypoints[route.waypoints.length - 1] ?? null;
    } else {
      const pl = project.places.find((p) => p.id === r.at);
      anchorLonLat = pl ? [pl.lon, pl.lat] : null;
    }
    if (!anchorLonLat) continue;

    const [cxKm, cyKm] = lonLatToLaeaKm(anchorLonLat[0], anchorLonLat[1], proj.lon0, proj.lat0);
    const centerScr = projectToScreen(anchorLonLat[0], anchorLonLat[1]);
    if (!centerScr) continue;

    const segs = 72;
    const shown = Math.max(2, Math.floor(segs * drawP));
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= shown; i++) {
      const a = (-i * 2 * Math.PI) / segs;
      const [lon, lat] = laeaKmToLonLat(cxKm + r.km * Math.sin(a), cyKm + r.km * Math.cos(a), proj.lon0, proj.lat0);
      const sp = projectToScreen(lon, lat);
      if (sp) pts.push(sp);
    }
    if (pts.length < 2) continue;

    const col = r.color ?? GOLD;
    ctx.save();
    ctx.globalAlpha = fade;

    // Subtle interior fill when completed
    if (drawP >= 0.95) {
      ctx.beginPath();
      pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.globalAlpha = fade * 0.08;
      ctx.fill();
      ctx.globalAlpha = fade;
    }

    // Dark halo + dashed gold ring
    ctx.beginPath();
    pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    ctx.setLineDash([12 * s, 8 * s]);
    ctx.strokeStyle = "rgba(18, 12, 8, 0.65)";
    ctx.lineWidth = Math.max(2, 5.5 * s);
    ctx.stroke();

    ctx.strokeStyle = col;
    ctx.lineWidth = Math.max(1.5, 2.5 * s);
    ctx.stroke();
    ctx.setLineDash([]);

    // North radius line + km label
    if (r.label && pts[0]) {
      const [nx, ny] = pts[0];
      ctx.beginPath();
      ctx.moveTo(centerScr[0], centerScr[1]);
      ctx.lineTo(nx, ny);
      ctx.strokeStyle = col;
      ctx.globalAlpha = fade * 0.78;
      ctx.lineWidth = Math.max(1, 1.8 * s);
      ctx.stroke();

      const lx = (centerScr[0] + nx) * 0.5 + 12 * s;
      const ly = (centerScr[1] + ny) * 0.5;
      ctx.font = `700 ${Math.round(26 * s)}px ${SERIF_FONT}`;
      ctx.fillStyle = col;
      ctx.strokeStyle = "#120c08";
      ctx.lineWidth = 4 * s;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.strokeText(r.label, lx, ly);
      ctx.fillText(r.label, lx, ly);
    }
    ctx.restore();
  }
}
