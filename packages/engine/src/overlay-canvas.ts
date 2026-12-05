import {
  buildSmoothPolyline,
  detectLayoutCollisions,
  lonLatToLaeaKm,
  slicePolylineByProgress,
  type CollisionPair,
  type LayoutBox,
  type SampledPolyline,
} from "@mappie/geo";
import type { MappieProject, Place, Route, Scene } from "@mappie/schema";

export interface ActiveRouteState {
  route: Route;
  progress: number;
}

export interface OverlayRenderState {
  project: MappieProject;
  scene: Scene;
  localSec: number;
  widthKm: number;
  activeRoutes: ActiveRouteState[];
  activeCaption: string | null;
  showCollisions: boolean;
  showSafeZone: boolean;
}

export type ProjectToScreenFn = (lon: number, lat: number, elevKm?: number) => [number, number, boolean];

const SERIF_FONT = `"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif`;
const SANS_FONT = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;

const routeCache = new WeakMap<Route, SampledPolyline>();

function getSampledRoute(route: Route, lon0: number, lat0: number): SampledPolyline {
  const cached = routeCache.get(route);
  if (cached) return cached;
  const laeaPts = route.waypoints.map(([lon, lat]) => lonLatToLaeaKm(lon, lat, lon0, lat0));
  const poly = buildSmoothPolyline(laeaPts, 16);
  routeCache.set(route, poly);
  return poly;
}

export function renderOverlay2D(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: OverlayRenderState,
  laeaToScreen: (xKm: number, yKm: number, elevKm?: number) => [number, number, boolean],
  sampleElevKm: (lon: number, lat: number) => number,
): CollisionPair[] {
  ctx.clearRect(0, 0, width, height);

  const { project, scene } = state;
  const { lon0, lat0 } = project.map.projection;
  const isParchment = project.map.stylePreset === "parchment-antique";
  const is25D = project.meta.renderMode === "2.5d";
  const scale = width / 1920;

  // 1. Draw animated marching routes
  for (const { route, progress } of state.activeRoutes) {
    if (progress <= 0.01) continue;
    const poly = getSampledRoute(route, lon0, lat0);
    const sliced = slicePolylineByProgress(poly, progress);
    if (sliced.points.length < 2) continue;

    const screenPts: Array<[number, number]> = [];
    for (const [xKm, yKm] of sliced.points) {
      const [sx, sy] = laeaToScreen(xKm, yKm, is25D ? 0.6 : 0.0);
      screenPts.push([sx, sy]);
    }

    const factionColor = project.factions[route.faction]?.fill ?? "#d96b38";
    const strokeColor = project.factions[route.faction]?.stroke ?? "#f7d58b";
    const lineW = Math.max(2, route.widthPx * scale);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (route.kind === "dashed" || route.kind === "retreat") {
      ctx.setLineDash([12 * scale, 8 * scale]);
    }

    // Outer dark halo
    ctx.beginPath();
    ctx.moveTo(screenPts[0]![0], screenPts[0]![1]);
    for (let i = 1; i < screenPts.length; i++) {
      ctx.lineTo(screenPts[i]![0], screenPts[i]![1]);
    }
    ctx.strokeStyle = "rgba(12, 16, 22, 0.78)";
    ctx.lineWidth = lineW + 3.5 * scale;
    ctx.stroke();

    // Inner bright route fill
    ctx.strokeStyle = route.kind === "railway" ? "#e5c372" : strokeColor;
    ctx.lineWidth = lineW;
    ctx.stroke();
    ctx.setLineDash([]);

    // Arrowhead at tip for attack/retreat routes
    if (route.kind !== "railway" && screenPts.length >= 2) {
      const tip = screenPts[screenPts.length - 1]!;
      const prev = screenPts[Math.max(0, screenPts.length - 3)]!;
      const dx = tip[0] - prev[0];
      const dy = tip[1] - prev[1];
      const len = Math.hypot(dx, dy);
      if (len > 1) {
        const ang = Math.atan2(dy, dx);
        const headLen = (14 + lineW * 1.4) * scale;
        ctx.translate(tip[0], tip[1]);
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(headLen * 0.45, 0);
        ctx.lineTo(-headLen * 0.65, -headLen * 0.48);
        ctx.lineTo(-headLen * 0.42, 0);
        ctx.lineTo(-headLen * 0.65, headLen * 0.48);
        ctx.closePath();
        ctx.fillStyle = factionColor;
        ctx.strokeStyle = "rgba(12, 16, 22, 0.9)";
        ctx.lineWidth = 2.0 * scale;
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // 2. Visible places & screen-space AABB tracking
  const boxes: LayoutBox[] = [];
  const visibleSet = new Set(scene.visiblePlaces);
  const placesToDraw: Place[] = project.places.filter(
    (p) => visibleSet.size === 0 || visibleSet.has(p.id),
  );

  // Filter minor places when zoomed way out to keep map uncluttered
  const filteredPlaces = placesToDraw.filter((p) => {
    if (p.tier === "capital" || p.tier === "major") return true;
    if (p.tier === "city" && state.widthKm < 3800) return true;
    if (p.tier === "battle" && state.widthKm < 1600) return true;
    if (p.tier === "region" && state.widthKm > 1800) return true;
    return false;
  });

  ctx.save();
  ctx.textBaseline = "middle";
  for (const place of filteredPlaces) {
    const [xKm, yKm] = lonLatToLaeaKm(place.lon, place.lat, lon0, lat0);
    const elevKm = is25D ? sampleElevKm(place.lon, place.lat) + 0.8 : 0.0;
    const [sx, sy, visible] = laeaToScreen(xKm, yKm, elevKm);
    if (!visible || sx < -60 || sx > width + 60 || sy < -60 || sy > height + 60) continue;

    const isCapital = place.tier === "capital";
    const isMajor = place.tier === "major";
    const radius = (isCapital ? 5.5 : isMajor ? 4.2 : 3.2) * scale;
    const fontSize = Math.round((isCapital ? 23 : isMajor ? 19 : 16) * scale);

    // Marker dot
    ctx.beginPath();
    ctx.arc(sx, sy, radius + 1.5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(10, 14, 20, 0.85)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(sx, sy, radius, 0, Math.PI * 2);
    ctx.fillStyle = isCapital ? "#f4d17a" : "#f4efe6";
    ctx.fill();

    // Label
    ctx.font = `${isCapital ? 700 : 600} ${fontSize}px ${SERIF_FONT}`;
    const labelX = sx + radius + 6 * scale;
    const labelY = sy;
    const metrics = ctx.measureText(place.name);
    const labelW = metrics.width;
    const labelH = fontSize * 1.15;

    ctx.lineJoin = "round";
    ctx.lineWidth = 4.2 * scale;
    ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.9)" : "rgba(10, 14, 20, 0.88)";
    ctx.strokeText(place.name, labelX, labelY);
    ctx.fillStyle = isParchment ? "#1e1c1a" : isCapital ? "#fbe6a2" : "#f4efe6";
    ctx.fillText(place.name, labelX, labelY);

    boxes.push({
      id: `place:${place.id}`,
      label: place.name,
      kind: "label",
      x: labelX,
      y: labelY - labelH / 2,
      width: labelW,
      height: labelH,
    });
  }
  ctx.restore();

  // 3. Top-left Year & Faction Legend HUD (signature MapPie look)
  const legendFactions = Object.entries(project.factions).filter(([, f]) => f.legend);
  if (scene.yearLabel || legendFactions.length > 0) {
    const padX = Math.round(42 * scale);
    const padY = Math.round(36 * scale);
    ctx.save();
    let curY = padY;
    if (scene.yearLabel) {
      const yearFont = Math.round(52 * scale);
      ctx.font = `700 ${yearFont}px ${SERIF_FONT}`;
      ctx.textBaseline = "top";
      ctx.lineJoin = "round";
      ctx.lineWidth = 5 * scale;
      ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.85)" : "rgba(8, 12, 18, 0.85)";
      ctx.strokeText(scene.yearLabel, padX, curY);
      ctx.fillStyle = isParchment ? "#2b241b" : "#e8c87a";
      ctx.fillText(scene.yearLabel, padX, curY);
      curY += yearFont + 10 * scale;
    }

    if (scene.dateLabel) {
      const dateFont = Math.round(18 * scale);
      ctx.font = `600 ${dateFont}px ${SANS_FONT}`;
      ctx.textBaseline = "top";
      ctx.lineWidth = 3.5 * scale;
      ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.85)" : "rgba(8, 12, 18, 0.85)";
      ctx.strokeText(scene.dateLabel, padX, curY);
      ctx.fillStyle = isParchment ? "#4a4033" : "#d8d3c8";
      ctx.fillText(scene.dateLabel, padX, curY);
      curY += dateFont + 12 * scale;
    }

    const legFont = Math.round(16 * scale);
    ctx.font = `600 ${legFont}px ${SANS_FONT}`;
    ctx.textBaseline = "middle";
    for (const [, f] of legendFactions) {
      const boxS = 14 * scale;
      ctx.fillStyle = f.fill;
      ctx.strokeStyle = "rgba(12, 16, 22, 0.85)";
      ctx.lineWidth = 1.5 * scale;
      ctx.fillRect(padX, curY, boxS, boxS);
      ctx.strokeRect(padX, curY, boxS, boxS);

      ctx.lineWidth = 3.5 * scale;
      ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.85)" : "rgba(8, 12, 18, 0.85)";
      ctx.strokeText(f.name, padX + boxS + 10 * scale, curY + boxS / 2);
      ctx.fillStyle = isParchment ? "#2b241b" : "#ebe6dc";
      ctx.fillText(f.name, padX + boxS + 10 * scale, curY + boxS / 2);
      curY += 24 * scale;
    }
    ctx.restore();
  }

  // 4. Bottom documentary subtitle caption
  if (state.activeCaption) {
    ctx.save();
    const capFont = Math.round(32 * scale);
    ctx.font = `700 ${capFont}px ${SANS_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    const capY = height - Math.round((state.showSafeZone ? 160 : 54) * scale);
    ctx.lineJoin = "round";
    ctx.lineWidth = 6 * scale;
    ctx.strokeStyle = "rgba(8, 10, 15, 0.92)";
    ctx.strokeText(state.activeCaption, width / 2, capY);
    ctx.fillStyle = "#faf6ee";
    ctx.fillText(state.activeCaption, width / 2, capY);
    ctx.restore();
  }

  // 5. Optional 9:16 mobile safe zone guides
  if (state.showSafeZone && height > width) {
    ctx.save();
    ctx.strokeStyle = "rgba(217, 107, 56, 0.55)";
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 2;
    ctx.strokeRect(24, height * 0.11, width - 130, height * 0.72);
    ctx.restore();
  }

  // 6. Real-time AABB collision check & red highlight boxes
  const collisions = detectLayoutCollisions(boxes, 2);
  if (state.showCollisions && collisions.length > 0) {
    ctx.save();
    ctx.strokeStyle = "#ff4d4f";
    ctx.fillStyle = "rgba(255, 77, 79, 0.16)";
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    const drawn = new Set<string>();
    for (const pair of collisions) {
      for (const box of [pair.a, pair.b]) {
        if (drawn.has(box.id)) continue;
        drawn.add(box.id);
        ctx.fillRect(box.x - 3, box.y - 2, box.width + 6, box.height + 4);
        ctx.strokeRect(box.x - 3, box.y - 2, box.width + 6, box.height + 4);
      }
    }
    ctx.restore();
  }

  return collisions;
}
