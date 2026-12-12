import { lonLatToLaeaKm, type LayoutBox, type SampledPolyline } from "@mappie/geo";
import type { LabelOffset, MapAnchor, MappieProject, Route } from "@mappie/schema";
import type { TacticalWarning } from "./tactical-state.js";

export const GOLD = "#f0cf7a";
export const DARK = "#120c08";
export const TACTICAL_SERIF_FONT = `"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif`;

export interface TacticalDrawContext {
  project: MappieProject;
  width: number;
  height: number;
  /** Overlay scale shared with place labels (1 at 1080p). */
  scale: number;
  /** Horizontal kilometres covered by the canvas (converts pixel gaps to route distance). */
  widthKm: number;
  toScreen: (xKm: number, yKm: number) => [number, number, boolean];
  sampleRoute: (route: Route) => SampledPolyline;
  /** Place label direction when the place is labelled in this scene, otherwise null. */
  labelDirOf: (placeId: string) => LabelOffset | null;
}

export interface TacticalMarkBox extends LayoutBox {
  opacity: number;
}

export interface TacticalDrawResult {
  boxes: TacticalMarkBox[];
  warnings: TacticalWarning[];
}

export const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
/** Route growth pacing; `smooth` is cubic-bezier(0.33, 0, 0.2, 1). */
export function routeEase(ease: "linear" | "smooth" | undefined, t: number): number {
  const x = clamp01(t);
  if (ease !== "smooth" || x === 0 || x === 1) return x;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const u = (lo + hi) / 2;
    const bx = 3 * (1 - u) * (1 - u) * u * 0.33 + 3 * (1 - u) * u * u * 0.2 + u * u * u;
    if (bx < x) lo = u;
    else hi = u;
  }
  const u = (lo + hi) / 2;
  return 3 * (1 - u) * u * u + u * u * u;
}
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - clamp01(t), 3);
export const easeInOutCubic = (t: number): number => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};

const pathCache = new Map<string, Path2D>();

/** Cached `Path2D`; null where the platform has none (unit tests under Node). */
export function pathOf(d: string): Path2D | null {
  if (typeof Path2D === "undefined") return null;
  let p = pathCache.get(d);
  if (!p) {
    p = new Path2D(d);
    pathCache.set(d, p);
  }
  return p;
}

export function tacticalColor(
  project: MappieProject,
  spec: { color?: string; faction?: string },
  fallback: string,
): string {
  return spec.color ?? (spec.faction ? project.factions[spec.faction]?.fill : undefined) ?? fallback;
}

/** Point on a sampled route at an arc-length distance (km). */
export function pointOnRoute(poly: SampledPolyline, dist: number): [number, number] {
  const pts = poly.points;
  if (pts.length < 2 || dist <= 0) return pts[0] ?? [0, 0];
  if (dist >= poly.totalLength) return pts[pts.length - 1]!;
  let lo = 0;
  let hi = poly.cumDist.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (poly.cumDist[mid]! <= dist) lo = mid;
    else hi = mid;
  }
  const d0 = poly.cumDist[lo]!;
  const t = (dist - d0) / Math.max(1e-9, poly.cumDist[hi]! - d0);
  const a = pts[lo]!;
  const b = pts[hi]!;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Resolve a place ID, `r:<route>` / `r:<route>@0.4` or `[lon, lat]` to LAEA km. */
export function resolveMapAnchorKm(
  anchor: MapAnchor,
  project: MappieProject,
  sampleRoute: (route: Route) => SampledPolyline,
): { km: [number, number]; placeId?: string } | null {
  const { lon0, lat0 } = project.map.projection;
  if (typeof anchor !== "string") return { km: lonLatToLaeaKm(anchor[0], anchor[1], lon0, lat0) };
  if (anchor.startsWith("r:")) {
    const [routeId, frac] = anchor.slice(2).split("@");
    const route = project.routes.find((r) => r.id === routeId);
    if (!route) return null;
    const poly = sampleRoute(route);
    const f = frac === undefined ? 1 : Number(frac);
    return { km: pointOnRoute(poly, (Number.isFinite(f) ? clamp01(f) : 1) * poly.totalLength) };
  }
  const place = project.places.find((p) => p.id === anchor);
  return place ? { km: lonLatToLaeaKm(place.lon, place.lat, lon0, lat0), placeId: place.id } : null;
}

/** Normalise `at` (one anchor or a list) to a list. A two-number tuple is a single coordinate. */
export function anchorList(at: MapAnchor | MapAnchor[]): MapAnchor[] {
  if (typeof at === "string") return [at];
  if (typeof at[0] === "number") return [at as [number, number]];
  return at as MapAnchor[];
}

export function missingAnchor(id: string, anchor: MapAnchor): TacticalWarning {
  return {
    id,
    code: "MAP_KIT_ANCHOR_NOT_FOUND",
    message: `找不到地图锚点 ${JSON.stringify(anchor)}（应为地名 ID、"r:路线ID" 或 [经度, 纬度]）`,
  };
}
