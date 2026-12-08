import { laeaKmToLonLat, lonLatToLaeaKm } from "@mappie/geo";
import type {
  CameraKeyframe,
  MapSafeZonePreset,
  MapShotSpec,
  MappieProject,
  Scene,
} from "@mappie/schema";

type KmBox = [number, number, number, number]; // [minX, minY, maxX, maxY] in LAEA km (Y north-up)
type NormRect = [number, number, number, number]; // [x0, y0, x1, y1] in normalized screen space (0..1, Y top-down)

const SAFE_PRESETS: Record<MapSafeZonePreset, NormRect> = {
  // Leaves room for left year+legend bar (x < 470), top-right notes (y < 350), and bottom captions (y > 880)
  full: [470 / 1920, 350 / 1080, 1680 / 1920, 880 / 1080],
  // Also leaves room for bottom-right PIP photo card
  pip: [470 / 1920, 350 / 1080, 1000 / 1920, 880 / 1080],
  // Leaves room for right-side ProductionChart
  chart: [470 / 1920, 150 / 1080, 1000 / 1920, 880 / 1080],
  // Full-frame panoramic view
  wide: [60 / 1920, 30 / 1080, 1860 / 1920, 1050 / 1080],
};

function resolveSafeRect(
  safe: MapShotSpec["safe"],
  hasPip: boolean,
): NormRect {
  if (!safe) return hasPip ? SAFE_PRESETS.pip : SAFE_PRESETS.full;
  if (typeof safe === "string") return SAFE_PRESETS[safe];
  const [x0, y0, x1, y1] = safe;
  // Support both normalized (0..1) and 1920x1080 pixel coordinates
  if (x1 > 1.5 || y1 > 1.5) {
    return [x0 / 1920, y0 / 1080, x1 / 1920, y1 / 1080];
  }
  return [x0, y0, x1, y1];
}

function unionBox(a: KmBox, b: KmBox): KmBox {
  return [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.max(a[2], b[2]),
    Math.max(a[3], b[3]),
  ];
}

function getBasemapKmBounds(project: MappieProject): KmBox {
  const baked = project.map.bakedBasemap;
  if (baked) {
    const [minXM, minYM, maxXM, maxYM] = baked.boundsMeters;
    return [minXM / 1000, minYM / 1000, maxXM / 1000, maxYM / 1000];
  }
  const [w, s, e, n] = project.map.bounds;
  const proj = project.map.projection;
  const corners: Array<[number, number]> = [
    [w, s],
    [e, s],
    [w, n],
    [e, n],
  ];
  let box: KmBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of corners) {
    const [x, y] = lonLatToLaeaKm(lon, lat, proj.lon0, proj.lat0);
    box = unionBox(box, [x, y, x, y]);
  }
  return box;
}

function resolveFocusBox(
  key: string,
  project: MappieProject,
  regionCentroidsKm?: ReadonlyMap<string, [number, number]>,
): KmBox | null {
  const proj = project.map.projection;
  if (key.startsWith("r:")) {
    const rid = key.slice(2);
    const route = project.routes.find((r) => r.id === rid);
    if (!route || route.waypoints.length === 0) return null;
    let box: KmBox = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [lon, lat] of route.waypoints) {
      const [x, y] = lonLatToLaeaKm(lon, lat, proj.lon0, proj.lat0);
      box = unionBox(box, [x, y, x, y]);
    }
    return box;
  }
  if (key.startsWith("g:")) {
    const gid = key.slice(2);
    const pt = regionCentroidsKm?.get(gid);
    if (!pt) return null;
    return [pt[0], pt[1], pt[0], pt[1]];
  }
  const place = project.places.find((p) => p.id === key);
  if (!place) return null;
  const [x, y] = lonLatToLaeaKm(place.lon, place.lat, proj.lon0, proj.lat0);
  return [x, y, x, y];
}

function clampCamKm(
  cx: number,
  cy: number,
  widthKm: number,
  bounds: KmBox,
  aspect: number,
): { cx: number; cy: number; widthKm: number } {
  const maxW = Math.max(100, bounds[2] - bounds[0]);
  const maxH = Math.max(100, bounds[3] - bounds[1]);
  const clampedW = Math.min(Math.max(widthKm, 80), maxW, maxH * aspect);
  const hw = clampedW / 2;
  const hh = clampedW / (2 * aspect);
  const clampedX = Math.min(Math.max(cx, bounds[0] + hw), bounds[2] - hw);
  const clampedY = Math.min(Math.max(cy, bounds[1] + hh), bounds[3] - hh);
  return { cx: clampedX, cy: clampedY, widthKm: clampedW };
}

function fitFocusToCamera(
  shot: MapShotSpec,
  project: MappieProject,
  hasPip: boolean,
  aspect: number,
  bounds: KmBox,
  regionCentroidsKm?: ReadonlyMap<string, [number, number]>,
): { cx: number; cy: number; widthKm: number } {
  if (shot.focus === "wide") {
    const bw = bounds[2] - bounds[0];
    const bh = bounds[3] - bounds[1];
    const wKm = Math.min(bw * 0.96, bh * aspect * 0.96);
    return clampCamKm((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2, wKm, bounds, aspect);
  }

  let box: KmBox = [Infinity, Infinity, -Infinity, -Infinity];
  for (const k of shot.focus) {
    const b = resolveFocusBox(k, project, regionCentroidsKm);
    if (b) box = unionBox(box, b);
  }
  if (!Number.isFinite(box[0])) {
    return clampCamKm((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2, 2600, bounds, aspect);
  }

  const safe = resolveSafeRect(shot.safe, hasPip);
  const sw = Math.max(0.15, safe[2] - safe[0]);
  const sh = Math.max(0.15, safe[3] - safe[1]);
  const fill = shot.fill ?? (hasPip ? 0.75 : 0.6);
  const minKm = shot.minKm ?? 600;

  const boxW = Math.max(box[2] - box[0], 1);
  const boxH = Math.max(box[3] - box[1], 1);
  const reqWidthFromX = boxW / (sw * fill);
  const reqWidthFromY = (boxH / (sh * fill)) * aspect;
  const widthKm = Math.max(minKm, reqWidthFromX, reqWidthFromY);
  const heightKm = widthKm / aspect;

  // Offset camera center so focus midpoint lands at the center of the safe rectangle.
  // Screen X increases right (+LAEA X), Screen Y increases down (-LAEA Y).
  const safeCxNorm = (safe[0] + safe[2]) / 2 - 0.5;
  const safeCyNorm = (safe[1] + safe[3]) / 2 - 0.5;
  const focusCx = (box[0] + box[2]) / 2;
  const focusCy = (box[1] + box[3]) / 2;
  const camCx = focusCx - safeCxNorm * widthKm;
  const camCy = focusCy + safeCyNorm * heightKm;

  return clampCamKm(camCx, camCy, widthKm, bounds, aspect);
}

/**
 * Resolves `scene.mapKit.shots` into deterministic `CameraKeyframe[]` (LAEA center + widthKm)
 * implementing mappie-toolkit's semantic framing, UI safe-zone avoidance, multi-shot relay,
 * fast 1.5s ease-to-target, and subtle 3% breathing push-in drift.
 *
 * Returns `null` when the scene has no `mapKit.shots` (preserving legacy `scene.camera`).
 */
export function resolveSemanticMapCameraKeyframes(
  project: MappieProject,
  scene: Scene,
  sceneDurSec: number,
  prevEndCam?: { center: [number, number]; widthKm: number } | null,
  aspect = 16 / 9,
  regionCentroidsKm?: ReadonlyMap<string, [number, number]>,
): CameraKeyframe[] | null {
  const shots = scene.mapKit?.shots;
  if (!shots || shots.length === 0) return null;

  const proj = project.map.projection;
  const bounds = getBasemapKmBounds(project);
  const hasPip = (scene.pip?.length ?? 0) > 0;
  const dur = Math.max(0.2, sceneDurSec);

  const keyframes: CameraKeyframe[] = [];
  const toKf = (pct: number, cam: { cx: number; cy: number; widthKm: number }): CameraKeyframe => {
    const [lon, lat] = laeaKmToLonLat(cam.cx, cam.cy, proj.lon0, proj.lat0);
    return {
      at: { pct: Math.max(0, Math.min(1, pct)) },
      center: [Number(lon.toFixed(4)), Number(lat.toFixed(4))],
      widthKm: Number(cam.widthKm.toFixed(1)),
      pitchDeg: 0,
      bearingDeg: 0,
      ease: "easeInOutCubic",
    };
  };

  let lastCam: { cx: number; cy: number; widthKm: number };
  if (prevEndCam) {
    const [px, py] = lonLatToLaeaKm(prevEndCam.center[0], prevEndCam.center[1], proj.lon0, proj.lat0);
    lastCam = { cx: px, cy: py, widthKm: prevEndCam.widthKm };
  } else {
    lastCam = fitFocusToCamera(shots[0]!, project, hasPip, aspect, bounds, regionCentroidsKm);
  }
  keyframes.push(toKf(0, lastCam));

  let lastPct = 0;
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]!;
    const target = fitFocusToCamera(shot, project, hasPip, aspect, bounds, regionCentroidsKm);
    const beginPct = Math.max(lastPct, Math.min(0.95, shot.at ?? 0));
    const moveSec = Math.min(shot.durSec ?? 1.5, dur * 0.65);
    const arrivePct = Math.min(0.97, beginPct + moveSec / dur);

    if (beginPct > lastPct + 0.005) {
      keyframes.push(toKf(beginPct, lastCam));
    }
    keyframes.push(toKf(arrivePct, target));
    lastCam = target;
    lastPct = arrivePct;
  }

  // Signature 3% gentle breathing push-in over the rest of the scene
  const driftZoom = shots[shots.length - 1]?.driftZoom ?? 1.03;
  const drifted = clampCamKm(lastCam.cx, lastCam.cy, lastCam.widthKm / Math.max(0.85, driftZoom), bounds, aspect);
  keyframes.push(toKf(1, drifted));

  return keyframes;
}
