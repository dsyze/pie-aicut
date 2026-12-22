import {
  buildSmoothPolyline,
  computeLabelBoxForDirection,
  detectLayoutCollisions,
  lonLatToLaeaKm,
  slicePolylineByProgress,
  type CollisionPair,
  type LabelAnchorInput,
  type LayoutBox,
  type SampledPolyline,
} from "@mappie/geo";
import {
  DEFAULT_THEME_TOKENS,
  type CaptionCue,
  type CustomRiver,
  type EffectItem,
  type MappieProject,
  type Place,
  type Route,
  type Scene,
  type SceneBackground,
  type ThemeTokens,
} from "@mappie/schema";
import { captionTextClip, drawKaraokeCaption, drawWordPopCaption, resolveCaptionStyle } from "./caption-styles.js";
import {
  computeLetterboxBarHeight,
  filterEffectsAtProjectTime,
  renderBackgroundEffects,
  renderLetterboxEffects,
} from "./effects-pipeline.js";
import type { WaterGeoPack } from "./elevation.js";
import { renderSingleIconSticker, type ActiveIconSticker } from "./icon-renderer.js";
import type { ActiveImageClip, RenderedImageBounds } from "./image-layer.js";
import type { ActiveScene3DClip, RenderedScene3DBounds } from "./scene3d-layer.js";
import { drawTextClip, type ActiveTextClip } from "./text-layer.js";
import { safeAreaZones } from "./safe-area.js";
import {
  drawMotionBackdropScrim,
  renderSingleMotionCard,
  type ActiveMotionCard,
} from "./motion-graphics-layer.js";
import { createMotionFrame } from "./motion-kit.js";
import {
  renderMapKitAreas,
  renderMapKitEquipment,
  renderMapKitMarks,
  renderMapKitOverlays,
  renderMapKitTacticalEffects,
  renderMapKitTitle,
  renderMapKitTone,
  strokeHatchLines,
  type ActiveMapTactics,
  type TacticalDrawContext,
  type TacticalDrawResult,
  type TacticalMarkBox,
  type TacticalWarning,
} from "./map-kit/index.js";
import type { CustomMotionRegistry } from "./custom-motion-registry.js";
import type { ActiveVideoClip, RenderedVideoBounds } from "./video-layer.js";

export interface ActiveRouteState {
  route: Route;
  progress: number;
  /** Fade-out of a route lingering after its scene (default 1). */
  opacity?: number;
}

export interface SouthChinaSeaInsetData {
  w: number;
  h: number;
  china: string;
  tw: string;
  other: string;
  dash: string;
  islands: Array<{ name: string; label: [number, number]; dots: Array<[number, number]> }>;
}

export interface ActivePipState {
  mediaId: string;
  image: HTMLImageElement;
  caption: string;
  position: "top-right" | "bottom-right" | "top-left";
  progress: number;
  opacity: number;
}

export interface EditorOverlayHints {
  selectedPlaceId?: string | null;
  selectedRouteId?: string | null;
  selectedTextId?: string | null;
  draftRoutePoints?: Array<[number, number]>;
  draftRouteCursor?: [number, number] | null;
  draftRouteFaction?: string;
  draftRouteKind?: Route["kind"];
  hoveredRegionName?: string | null;
  showCameraPath?: boolean;
  showSafeZone?: boolean;
  activeAspect?: "16:9" | "9:16";
  /** Use the default portrait template in Studio without writing to the source project. */
  embedLandscape?: boolean;
}

export interface OverlayRenderState {
  project: MappieProject;
  scene: Scene;
  prevScene?: Scene | null;
  sceneDurSec?: number;
  localSec: number;
  timeSec?: number;
  widthKm: number;
  activeRoutes: ActiveRouteState[];
  activePips?: ActivePipState[];
  activeVideoClips?: ActiveVideoClip[];
  activeScene3DClips?: ActiveScene3DClip[];
  activeImageClips?: ActiveImageClip[];
  activeTextClips?: ActiveTextClip[];
  onDrawVideoClip?: (clip: ActiveVideoClip) => RenderedVideoBounds | null;
  onDrawScene3DClip?: (clip: ActiveScene3DClip) => RenderedScene3DBounds | null;
  onDrawImageClip?: (clip: ActiveImageClip) => RenderedImageBounds | null;
  onDrawVideoClips?: (clips: readonly ActiveVideoClip[]) => RenderedVideoBounds[] | void;
  activeMotionCards?: ActiveMotionCard[];
  activeIconStickers?: ActiveIconSticker[];
  insetData?: SouthChinaSeaInsetData | null;
  waterGeo?: WaterGeoPack | null;
  /** Timed `mapKit` marks / areas / equipment, including those lingering from earlier scenes. */
  tactics?: ActiveMapTactics | null;
  /** Factions owning territory inside the current view; null when the project has no territories. */
  territoryFactionsInView?: ReadonlySet<string> | null;
  insetColors?: { chinaHex: string; twHex: string };
  activeCaption: string | null;
  /** Active caption cue + voice-relative time (drives karaoke / word-pop caption styles). */
  activeCaptionCue?: CaptionCue | null;
  voiceRelSec?: number;
  showCollisions: boolean;
  showSafeZone: boolean;
  activeCameraKeyframes?: Array<{ center: [number, number] }>;
  editorHints?: EditorOverlayHints;
  /** Resolved project theme (motion cards, captions). Defaults to the classic look. */
  theme?: ThemeTokens;
  /** Optional custom motion card registry (Track A declarative/SVG + Track B sandbox). */
  customMotionRegistry?: CustomMotionRegistry;
  /**
   * Skip letterbox + caption drawing; the caller renders them later via `renderOverlayChrome`
   * (used when frame-level focus effects must not magnify subtitles).
   */
  deferChrome?: boolean;
  /** In dual preview, preserve the shared pixels before baking in landscape subtitles. */
  beforeCaption?: () => void;
}

export interface RouteHandleScreenPos {
  routeId: string;
  waypointIndex: number;
  sx: number;
  sy: number;
}

/**
 * Letterbox bars + documentary caption ("chrome"). Normally called from `renderOverlay2D`;
 * exposed so the engine can draw it AFTER frame-level focus effects.
 * Returns the caption layout box (for `layout_dump`) or null.
 */
export function renderOverlayChrome(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: Pick<
    OverlayRenderState,
    "project" | "scene" | "activeCaption" | "activeCaptionCue" | "voiceRelSec" | "theme" | "timeSec" | "localSec" | "beforeCaption"
  >,
  mergedEffectsIn?: readonly EffectItem[],
): LayoutElementBox | null {
  const mergedEffects = mergedEffectsIn ?? filterEffectsAtProjectTime(
    [...(state.project.effects ?? []), ...(state.scene.effects ?? [])], state.timeSec ?? state.localSec,
  );
  const scale = Math.max(width, height * 0.85) / 1920;
  if (mergedEffects.length > 0) {
    renderLetterboxEffects(ctx, width, height, mergedEffects, state.timeSec ?? state.localSec);
  }
  if (!state.activeCaption) return null;

  const style = resolveCaptionStyle(state.scene.captionStyle, state.project.captionStyle);
  if (style === "none") return null;
  state.beforeCaption?.();
  const clip = captionTextClip(style, state.activeCaptionCue ?? { text: state.activeCaption, start: 0, end: 1 });
  if (clip) {
    const bounds = drawTextClip(ctx, width, height, {
      clip, elapsedSec: 0.5, durationSec: 1, clipStartSec: 0, sceneDurationSec: 1, captions: [], leadSec: 0,
    }, state.theme);
    if (!bounds) return null;
    return {
      id: clip.id, kind: "caption", label: bounds.lines.join("\n"), anchor: "center",
      x: Math.round(bounds.x), y: Math.round(bounds.y),
      width: Math.round(bounds.width), height: Math.round(bounds.height),
      normBox: [
        Number((bounds.x / width).toFixed(4)), Number((bounds.y / height).toFixed(4)),
        Number((bounds.width / width).toFixed(4)), Number((bounds.height / height).toFixed(4)),
      ],
      opacity: bounds.opacity, zIndex: 100, warning: bounds.warning,
    };
  }
  if ((style === "karaoke" || style === "word-pop") && state.activeCaptionCue && state.theme) {
    ctx.save();
    const res =
      style === "karaoke"
        ? drawKaraokeCaption(ctx, width, height, state.activeCaptionCue, state.voiceRelSec ?? 0, state.theme, SANS_FONT)
        : drawWordPopCaption(ctx, width, height, state.activeCaptionCue, state.voiceRelSec ?? 0, state.theme, SANS_FONT);
    ctx.restore();
    if (!res) return null;
    return {
      id: "active-caption",
      kind: "caption",
      label: res.label,
      anchor: "bottom-center",
      x: Math.round(res.x),
      y: Math.round(res.y),
      width: Math.round(res.width),
      height: Math.round(res.height),
      normBox: [
        Number((res.x / width).toFixed(4)),
        Number((res.y / height).toFixed(4)),
        Number((res.width / width).toFixed(4)),
        Number((res.height / height).toFixed(4)),
      ],
      opacity: 1,
    };
  }

  ctx.save();
  // Portrait frames always keep captions above the short-video UI danger zone (bottom ~19%).
  const portraitCap = height > width;
  const capScale = Math.max(0.7, Math.min(1.6, state.theme?.captionScale ?? 1));
  const capFont = Math.round((portraitCap ? 38 : 48) * scale * capScale);
  ctx.font = `700 ${capFont}px ${state.theme?.fontSans ?? SANS_FONT}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const capY = height - Math.round(portraitCap ? height * 0.19 : 50 * scale);
  const measuredWidth = ctx.measureText(state.activeCaption).width + 24 * scale;
  // Documentary captions are drawn without a maxWidth. Never hide overflow during portrait QC.
  const capW = portraitCap && state.project.meta.safeArea ? measuredWidth : Math.min(width * 0.92, measuredWidth);
  const capH = capFont * 1.25;
  ctx.lineJoin = "round";
  ctx.lineWidth = 8.5 * scale * capScale;
  ctx.strokeStyle = state.theme?.captionStroke ?? "rgba(8, 10, 15, 0.94)";
  ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
  ctx.shadowBlur = 10 * scale;
  ctx.shadowOffsetY = 3 * scale;
  ctx.strokeText(state.activeCaption, width / 2, capY);
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;
  ctx.fillStyle = state.theme?.captionFill ?? "#faf6ee";
  ctx.fillText(state.activeCaption, width / 2, capY);
  ctx.restore();

  const bx = width * 0.5 - capW * 0.5;
  const by = capY - capH;
  return {
    id: "active-caption",
    kind: "caption",
    label: state.activeCaption,
    anchor: "bottom-center",
    x: Math.round(bx),
    y: Math.round(by),
    width: Math.round(capW),
    height: Math.round(capH),
    normBox: [
      Number((bx / width).toFixed(4)),
      Number((by / height).toFixed(4)),
      Number((capW / width).toFixed(4)),
      Number((capH / height).toFixed(4)),
    ],
    opacity: 1,
    zIndex: 100,
  };
}

export interface LayoutElementBox {
  id: string;
  kind: "motion-card" | "icon-sticker" | "video-clip" | "scene3d-clip" | "image-clip" | "text-clip" | "pip-image" | "caption" | "place-label" | "map-mark";
  label: string;
  template?: string;
  anchor?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  normBox: [number, number, number, number];
  opacity: number;
  zIndex?: number;
  drawOrder?: number;
  warning?: { code: string; message: string };
  diagnostics?: Array<{ code: string; message: string }>;
}

export interface OverlayRenderResult {
  collisions: CollisionPair[];
  labelAnchors: LabelAnchorInput[];
  labelBoxes: LayoutBox[];
  labelGapPx: number;
  placeScreenPos: Record<string, [number, number]>;
  routeHandleScreenPos: RouteHandleScreenPos[];
  activeRouteScreenPolys: Array<{ routeId: string; points: Array<[number, number]> }>;
  elements: LayoutElementBox[];
  /** Unresolved map-kit anchors, routes or `until` scenes in this frame. */
  mapWarnings: TacticalWarning[];
}

const SERIF_FONT = `"Noto Serif SC", "Source Han Serif SC", "Songti SC", "SimSun", serif`;
const SANS_FONT = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;

const routeCache = new WeakMap<Route, SampledPolyline>();
const insetPathCache = new WeakMap<
  SouthChinaSeaInsetData,
  { china: Path2D; tw: Path2D; other: Path2D; dash: Path2D }
>();

interface ProjectedRiver {
  sr: number;
  pts: Array<[number, number]>;
}
const waterRiverLaeaCache = new WeakMap<
  WaterGeoPack,
  { projKey: string; rivers: ProjectedRiver[] }
>();
const customRiverLaeaCache = new WeakMap<
  CustomRiver,
  { projKey: string; pts: Array<[number, number]> }
>();

function getProjectedWaterRivers(
  waterGeo: WaterGeoPack,
  lon0: number,
  lat0: number,
): ProjectedRiver[] {
  const projKey = `${lon0},${lat0}`;
  const cached = waterRiverLaeaCache.get(waterGeo);
  if (cached && cached.projKey === projKey) return cached.rivers;
  const rivers: ProjectedRiver[] = [];
  for (const rv of waterGeo.rivers) {
    if (!rv.coords || rv.coords.length < 2) continue;
    const pts = rv.coords.map(([lon, lat]) => lonLatToLaeaKm(lon!, lat!, lon0, lat0));
    rivers.push({ sr: rv.sr, pts });
  }
  waterRiverLaeaCache.set(waterGeo, { projKey, rivers });
  return rivers;
}

interface ProjectedLake {
  rings: Array<Array<[number, number]>>;
  bbox: [number, number, number, number];
}
const waterLakeLaeaCache = new WeakMap<WaterGeoPack, { projKey: string; lakes: ProjectedLake[] }>();

function getProjectedLakes(waterGeo: WaterGeoPack, lon0: number, lat0: number): ProjectedLake[] {
  const projKey = `${lon0},${lat0}`;
  const cached = waterLakeLaeaCache.get(waterGeo);
  if (cached && cached.projKey === projKey) return cached.lakes;
  const lakes: ProjectedLake[] = [];
  for (const poly of waterGeo.lakes) {
    const rings = poly
      .filter((ring) => ring.length >= 3)
      .map((ring) => ring.map(([lon, lat]) => lonLatToLaeaKm(lon!, lat!, lon0, lat0)));
    const outer = rings[0];
    if (!outer) continue;
    const bbox: ProjectedLake["bbox"] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of outer) {
      bbox[0] = Math.min(bbox[0], x);
      bbox[1] = Math.min(bbox[1], y);
      bbox[2] = Math.max(bbox[2], x);
      bbox[3] = Math.max(bbox[3], y);
    }
    lakes.push({ rings, bbox });
  }
  waterLakeLaeaCache.set(waterGeo, { projKey, lakes });
  return lakes;
}

/**
 * Repaint open lakes above territory fills. By default only runs when territories are on screen
 * (the basemap already shows untinted lakes otherwise).
 */
function renderVectorLakes(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: OverlayRenderState,
  laeaToScreen: (xKm: number, yKm: number, elevKm?: number) => [number, number, boolean],
  scale: number,
  isParchment: boolean,
): void {
  const { map } = state.project;
  const waterGeo = state.waterGeo;
  if (map.enabled === false || !waterGeo?.lakes?.length) return;
  if (!(map.lakes?.enabled ?? Boolean(state.territoryFactionsInView))) return;

  const { lon0, lat0 } = map.projection;
  ctx.save();
  ctx.globalAlpha = map.lakes?.opacity ?? 1;
  ctx.fillStyle = map.lakes?.color ?? (isParchment ? "#a9bccb" : "#1d3447");
  ctx.strokeStyle = isParchment ? "rgba(74, 117, 150, 0.45)" : "rgba(127, 178, 214, 0.35)";
  ctx.lineWidth = 0.8 * scale;
  ctx.lineJoin = "round";
  for (const lake of getProjectedLakes(waterGeo, lon0, lat0)) {
    const [ax, ay] = laeaToScreen(lake.bbox[0], lake.bbox[3]);
    const [bx, by] = laeaToScreen(lake.bbox[2], lake.bbox[1]);
    if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > width || Math.max(ay, by) < 0 || Math.min(ay, by) > height) {
      continue;
    }
    if (Math.abs(bx - ax) < 1.5 * scale && Math.abs(by - ay) < 1.5 * scale) continue;
    ctx.beginPath();
    for (const ring of lake.rings) {
      ring.forEach(([x, y], i) => {
        const [sx, sy] = laeaToScreen(x, y);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
    }
    ctx.fill("evenodd");
    ctx.stroke();
  }
  ctx.restore();
}

function getProjectedCustomRiver(
  river: CustomRiver,
  lon0: number,
  lat0: number,
): Array<[number, number]> {
  const projKey = `${lon0},${lat0}:${river.smooth !== false ? "s" : "r"}`;
  const cached = customRiverLaeaCache.get(river);
  if (cached && cached.projKey === projKey) return cached.pts;
  const raw = river.waypoints.map(([lon, lat]) => lonLatToLaeaKm(lon, lat, lon0, lat0));
  const pts = river.smooth !== false ? buildSmoothPolyline(raw, 10).points : raw;
  customRiverLaeaCache.set(river, { projKey, pts });
  return pts;
}

function collectVisibleScreenSegments(
  laeaPts: ReadonlyArray<[number, number]>,
  laeaToScreen: (xKm: number, yKm: number, elevKm?: number) => [number, number, boolean],
  elevKm: number,
  width: number,
  height: number,
  margin: number,
): Array<Array<[number, number]>> {
  const segments: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let lastX = 0;
  let lastY = 0;

  const flush = () => {
    if (
      current.length >= 2 &&
      maxX >= -margin &&
      minX <= width + margin &&
      maxY >= -margin &&
      minY <= height + margin
    ) {
      segments.push(current);
    }
    current = [];
    minX = Infinity;
    minY = Infinity;
    maxX = -Infinity;
    maxY = -Infinity;
  };

  for (let i = 0; i < laeaPts.length; i++) {
    const [xKm, yKm] = laeaPts[i]!;
    const [sx, sy, vis] = laeaToScreen(xKm, yKm, elevKm);
    if (!vis || !Number.isFinite(sx) || !Number.isFinite(sy)) {
      flush();
      continue;
    }
    if (current.length === 0) {
      current.push([sx, sy]);
      lastX = sx;
      lastY = sy;
      minX = sx;
      maxX = sx;
      minY = sy;
      maxY = sy;
    } else {
      const isLast = i === laeaPts.length - 1;
      if (Math.hypot(sx - lastX, sy - lastY) >= 0.75 || isLast) {
        current.push([sx, sy]);
        lastX = sx;
        lastY = sy;
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }
    }
  }
  flush();
  return segments;
}

function renderVectorRivers(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: OverlayRenderState,
  laeaToScreen: (xKm: number, yKm: number, elevKm?: number) => [number, number, boolean],
  scale: number,
  isParchment: boolean,
  is25D: boolean,
): void {
  const { project } = state;
  if (project.map.enabled === false || !project.map.rivers.enabled) return;

  const packRivers = state.waterGeo?.rivers?.length ? state.waterGeo : null;
  const customRivers = project.map.rivers.custom ?? [];
  if (!packRivers && customRivers.length === 0) return;

  const { lon0, lat0 } = project.map.projection;
  const widthScale = project.map.rivers.widthScale ?? 1;
  const baseOpacity = project.map.rivers.opacity ?? (isParchment ? 0.72 : 0.78);
  const defaultColor = project.map.rivers.color ?? (isParchment ? "#4a7596" : "#4489b5");
  const bankColor = isParchment ? "rgba(244, 237, 222, 0.42)" : "rgba(8, 17, 28, 0.48)";
  const zoomBoost = Math.max(0.75, Math.min(1.85, Math.sqrt(1800 / Math.max(120, state.widthKm))));
  const elevKm = is25D ? 0.25 : 0.0;
  const margin = 120 * scale;

  const drawItems: Array<{ segments: Array<Array<[number, number]>>; lineW: number; color: string }> = [];
  const labelItems: Array<{ text: string; sx: number; sy: number }> = [];

  if (packRivers) {
    const minRank = project.map.rivers.minScaleRank;
    for (const rv of getProjectedWaterRivers(packRivers, lon0, lat0)) {
      if (rv.sr > minRank) continue;
      const segments = collectVisibleScreenSegments(rv.pts, laeaToScreen, elevKm, width, height, margin);
      if (segments.length === 0) continue;
      const rankW =
        rv.sr <= 1 ? 2.6 : rv.sr === 2 ? 2.1 : rv.sr === 3 ? 1.7 : rv.sr === 4 ? 1.35 : rv.sr === 5 ? 1.1 : 0.9;
      drawItems.push({
        segments,
        lineW: rankW * scale * zoomBoost * widthScale,
        color: defaultColor,
      });
    }
  }

  for (const river of customRivers) {
    if (!river.waypoints || river.waypoints.length < 2) continue;
    const pts = getProjectedCustomRiver(river, lon0, lat0);
    const segments = collectVisibleScreenSegments(pts, laeaToScreen, elevKm, width, height, margin);
    if (segments.length === 0) continue;
    drawItems.push({
      segments,
      lineW: (river.widthPx ?? 3.2) * scale * widthScale,
      color: river.color ?? defaultColor,
    });
    if (river.label?.text) {
      let bestSeg = segments[0]!;
      for (const seg of segments) {
        if (seg.length > bestSeg.length) bestSeg = seg;
      }
      const anchorPt =
        river.label.at === "start"
          ? bestSeg[0]!
          : river.label.at === "end"
            ? bestSeg[bestSeg.length - 1]!
            : bestSeg[Math.floor(bestSeg.length / 2)]!;
      labelItems.push({
        text: river.label.text,
        sx: anchorPt[0] + (river.label.dx ?? 0) * scale,
        sy: anchorPt[1] + (river.label.dy ?? 0) * scale,
      });
    }
  }

  if (drawItems.length === 0) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.setLineDash([]);
  ctx.globalAlpha = baseOpacity;

  // Pass 1: subtle bank casing so rivers remain legible on dark relief and parchment
  ctx.strokeStyle = bankColor;
  for (const item of drawItems) {
    ctx.lineWidth = item.lineW + 1.5 * scale;
    for (const seg of item.segments) {
      ctx.beginPath();
      ctx.moveTo(seg[0]![0], seg[0]![1]);
      for (let i = 1; i < seg.length; i++) {
        ctx.lineTo(seg[i]![0], seg[i]![1]);
      }
      ctx.stroke();
    }
  }

  // Pass 2: river water core
  for (const item of drawItems) {
    ctx.strokeStyle = item.color;
    ctx.lineWidth = item.lineW;
    for (const seg of item.segments) {
      ctx.beginPath();
      ctx.moveTo(seg[0]![0], seg[0]![1]);
      for (let i = 1; i < seg.length; i++) {
        ctx.lineTo(seg[i]![0], seg[i]![1]);
      }
      ctx.stroke();
    }
  }

  // Pass 3: custom river labels (italic serif hydrography convention)
  if (labelItems.length > 0) {
    ctx.globalAlpha = Math.min(1, baseOpacity + 0.15);
    ctx.font = `italic 600 ${Math.round(17 * scale)}px ${SERIF_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineWidth = 3.5 * scale;
    ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.85)" : "rgba(8, 14, 22, 0.88)";
    ctx.fillStyle = isParchment ? "#2b5270" : "#8ec8ea";
    for (const lbl of labelItems) {
      ctx.strokeText(lbl.text, lbl.sx, lbl.sy);
      ctx.fillText(lbl.text, lbl.sx, lbl.sy);
    }
  }

  ctx.restore();
}

function getInsetPaths(data: SouthChinaSeaInsetData) {
  let cached = insetPathCache.get(data);
  if (!cached) {
    cached = {
      china: new Path2D(data.china),
      tw: new Path2D(data.tw),
      other: new Path2D(data.other),
      dash: new Path2D(data.dash),
    };
    insetPathCache.set(data, cached);
  }
  return cached;
}

function getSampledRoute(route: Route, lon0: number, lat0: number): SampledPolyline {
  const cached = routeCache.get(route);
  if (cached) return cached;
  const laeaPts = route.waypoints.map(([lon, lat]) => lonLatToLaeaKm(lon, lat, lon0, lat0));
  const poly = buildSmoothPolyline(laeaPts, 16);
  routeCache.set(route, poly);
  return poly;
}

function drawStyledRoute(
  ctx: CanvasRenderingContext2D,
  screenPts: Array<[number, number]>,
  route: { kind: Route["kind"]; faction: string; widthPx: number; arrowScale?: number },
  project: MappieProject,
  scale: number,
  drawArrow: boolean,
  isSelected: boolean,
) {
  if (screenPts.length < 2) return;
  const factionColor = project.factions[route.faction]?.fill ?? "#d96b38";
  const strokeColor = project.factions[route.faction]?.stroke ?? "#f7d58b";
  const lineW = Math.max(2, route.widthPx * scale);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  if (route.kind === "dashed" || route.kind === "retreat") {
    ctx.setLineDash([12 * scale, 8 * scale]);
  } else if (route.kind === "blockade") {
    ctx.setLineDash([16 * scale, 10 * scale]);
  }

  ctx.beginPath();
  ctx.moveTo(screenPts[0]![0], screenPts[0]![1]);
  for (let i = 1; i < screenPts.length; i++) {
    ctx.lineTo(screenPts[i]![0], screenPts[i]![1]);
  }

  if (isSelected) {
    ctx.strokeStyle = "rgba(232, 200, 122, 0.72)";
    ctx.lineWidth = lineW + 8 * scale;
    ctx.stroke();
  }

  // Outer dark halo
  ctx.strokeStyle = "rgba(12, 16, 22, 0.78)";
  ctx.lineWidth = lineW + 3.5 * scale;
  ctx.stroke();

  // Inner bright route fill
  ctx.strokeStyle = route.kind === "railway" ? "#e5c372" : strokeColor;
  ctx.lineWidth = lineW;
  ctx.stroke();
  ctx.setLineDash([]);

  // Arrowhead at the tip. Railways, front lines and blockade lines are positions, not movements.
  const arrowScale = route.arrowScale ?? 1;
  const isLine = route.kind === "railway" || route.kind === "frontline" || route.kind === "blockade";
  const hasArrow = !isLine && arrowScale > 0;
  if (drawArrow && hasArrow) {
    const tip = screenPts[screenPts.length - 1]!;
    const prev = screenPts[Math.max(0, screenPts.length - 3)]!;
    const dx = tip[0] - prev[0];
    const dy = tip[1] - prev[1];
    const len = Math.hypot(dx, dy);
    if (len > 1) {
      const ang = Math.atan2(dy, dx);
      const headLen = (14 + lineW * 1.4) * scale * arrowScale;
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

function resolveBgColor(c: string, theme: ThemeTokens | undefined): string {
  switch (c) {
    case "theme-canvas":
      return theme?.canvas ?? "#131314";
    case "theme-accent":
      return theme?.accent ?? "#a8c7fa";
    case "theme-accent2":
      return theme?.accent2 ?? "#c58af9";
    case "theme-text":
      return theme?.text ?? "#f5f5f7";
    case "theme-surface":
      return theme?.surface ?? "#1e1f20";
    default:
      return c;
  }
}

/** Full-frame per-scene background (solid / linear / radial gradient), drawn beneath every overlay layer. */
export function paintSceneBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  bg: SceneBackground,
  theme: ThemeTokens | undefined,
): void {
  ctx.save();
  if (typeof bg === "string") {
    ctx.fillStyle = resolveBgColor(bg, theme);
  } else {
    const colors = bg.colors.map((c) => resolveBgColor(c, theme));
    if (colors.length === 1) {
      ctx.fillStyle = colors[0]!;
    } else {
      let g: CanvasGradient;
      if (bg.kind === "radial") {
        g = ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) / 2);
      } else {
        const a = ((bg.angleDeg ?? 90) * Math.PI) / 180;
        const r = (Math.abs(Math.cos(a)) * width + Math.abs(Math.sin(a)) * height) / 2;
        const cx = width / 2;
        const cy = height / 2;
        g = ctx.createLinearGradient(cx - Math.cos(a) * r, cy - Math.sin(a) * r, cx + Math.cos(a) * r, cy + Math.sin(a) * r);
      }
      colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c));
      ctx.fillStyle = g;
    }
  }
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

export function renderOverlay2D(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: OverlayRenderState,
  laeaToScreen: (xKm: number, yKm: number, elevKm?: number) => [number, number, boolean],
  sampleElevKm: (lon: number, lat: number) => number,
): OverlayRenderResult {
  ctx.clearRect(0, 0, width, height);

  const { project, scene, editorHints } = state;
  if (project.map.enabled === false) {
    ctx.fillStyle = state.theme?.canvas ?? DEFAULT_THEME_TOKENS.canvas;
    ctx.fillRect(0, 0, width, height);
  }
  if (scene.background) paintSceneBackground(ctx, width, height, scene.background, state.theme);
  const mergedEffects = filterEffectsAtProjectTime(
    [...(project.effects ?? []), ...(scene.effects ?? [])], state.timeSec ?? state.localSec,
  );
  const letterboxBarH = mergedEffects.length > 0 ? computeLetterboxBarHeight(width, height, mergedEffects) : 0;
  if (mergedEffects.length > 0) {
    renderBackgroundEffects(ctx, width, height, mergedEffects, state.timeSec ?? state.localSec);
  }

  const transform = scene.transform;
  const hasTransform = Boolean(
    transform &&
      (transform.x !== 0 ||
        transform.y !== 0 ||
        transform.scale !== 1 ||
        transform.rotationDeg !== 0 ||
        transform.opacity !== 1),
  );
  if (hasTransform && transform) {
    ctx.save();
    ctx.globalAlpha = transform.opacity;
    ctx.translate(width * 0.5 + transform.x, height * 0.5 + transform.y);
    if (transform.rotationDeg !== 0) {
      ctx.rotate((transform.rotationDeg * Math.PI) / 180);
    }
    if (transform.scale !== 1) {
      ctx.scale(transform.scale, transform.scale);
    }
    ctx.translate(-width * 0.5, -height * 0.5);
  }
  const { lon0, lat0 } = project.map.projection;
  const isParchment = project.map.stylePreset === "parchment-antique";
  const is25D = project.meta.renderMode === "2.5d";
  // Keep readable scale even on 9:16 portrait (where width=1080)
  const scale = Math.max(width, height * 0.85) / 1920;

  const activeRouteScreenPolys: Array<{ routeId: string; points: Array<[number, number]> }> = [];
  const drawnRouteIds = new Set<string>();

  // -0.6. Lakes above territory fills
  if (!is25D) renderVectorLakes(ctx, width, height, state, laeaToScreen, scale, isParchment);

  // -0.5. Vector river network (Natural Earth + custom campaign tributaries, renders over baked 8K & DEM basemaps)
  renderVectorRivers(ctx, width, height, state, laeaToScreen, scale, isParchment, is25D);

  // 0. Historical Map Kit basemap-only atmosphere tint (night / haze)
  if (scene.mapKit?.tone) {
    renderMapKitTone(ctx, {
      scene,
      prevScene: state.prevScene,
      localSec: state.localSec,
      width,
      height,
    });
  }

  // 0b. Map Kit overlay areas (below routes)
  const tactics = project.map.enabled === false ? null : state.tactics;
  const markBoxes: TacticalMarkBox[] = [];
  const mapWarnings: TacticalWarning[] = [...(tactics?.warnings ?? [])];
  const labelDirs = new Map<string, "right" | "left" | "top" | "bottom">();
  const collectTactical = (res: TacticalDrawResult) => {
    markBoxes.push(...res.boxes);
    mapWarnings.push(...res.warnings);
  };
  const tacticalCtx: TacticalDrawContext = {
    project,
    width,
    height,
    scale,
    widthKm: state.widthKm,
    toScreen: (xKm, yKm) => laeaToScreen(xKm, yKm, is25D ? 0.6 : 0.0),
    sampleRoute: (route) => getSampledRoute(route, lon0, lat0),
    labelDirOf: (placeId) => labelDirs.get(placeId) ?? null,
  };
  if (tactics?.areas.length) collectTactical(renderMapKitAreas(ctx, tactics.areas, tacticalCtx));

  // 1. Draw animated marching routes
  for (const { route, progress, opacity = 1 } of state.activeRoutes) {
    if (progress <= 0.01 || opacity <= 0.004) continue;
    drawnRouteIds.add(route.id);
    const poly = getSampledRoute(route, lon0, lat0);
    const sliced = slicePolylineByProgress(poly, progress);
    if (sliced.points.length < 2) continue;

    const screenPts: Array<[number, number]> = [];
    for (const [xKm, yKm] of sliced.points) {
      const [sx, sy] = laeaToScreen(xKm, yKm, is25D ? 0.6 : 0.0);
      screenPts.push([sx, sy]);
    }
    activeRouteScreenPolys.push({ routeId: route.id, points: screenPts });
    ctx.save();
    ctx.globalAlpha *= opacity;
    drawStyledRoute(
      ctx,
      screenPts,
      route,
      project,
      scale,
      true,
      editorHints?.selectedRouteId === route.id,
    );
    ctx.restore();
  }

  // 1b. Historical Map Kit tactical geo effects (expanding golden ripples & dashed range circles)
  if (scene.mapKit && (scene.mapKit.ripples?.length || scene.mapKit.ranges?.length)) {
    renderMapKitTacticalEffects(ctx, {
      project,
      scene,
      prevScene: state.prevScene,
      localSec: state.localSec,
      sceneDurSec: state.sceneDurSec ?? Math.max(1, scene.leadSec + scene.voice.durationSec + scene.tailSec),
      width,
      height,
      projectToScreen: (lon, lat) => {
        const [xKm, yKm] = lonLatToLaeaKm(lon, lat, lon0, lat0);
        const [sx, sy] = laeaToScreen(xKm, yKm, is25D ? 0.6 : 0.0);
        return [sx, sy];
      },
    });
  }

  // Ensure selected route & its editable waypoint handles are visible even outside active event window
  const routeHandleScreenPos: RouteHandleScreenPos[] = [];
  if (editorHints?.selectedRouteId) {
    const selRoute = project.routes.find((r) => r.id === editorHints.selectedRouteId);
    if (selRoute) {
      if (!drawnRouteIds.has(selRoute.id)) {
        const poly = getSampledRoute(selRoute, lon0, lat0);
        const screenPts: Array<[number, number]> = [];
        for (const [xKm, yKm] of poly.points) {
          const [sx, sy] = laeaToScreen(xKm, yKm, is25D ? 0.6 : 0.0);
          screenPts.push([sx, sy]);
        }
        activeRouteScreenPolys.push({ routeId: selRoute.id, points: screenPts });
        ctx.save();
        ctx.globalAlpha = 0.55;
        drawStyledRoute(ctx, screenPts, selRoute, project, scale, true, true);
        ctx.restore();
      }

      ctx.save();
      selRoute.waypoints.forEach(([lon, lat], idx) => {
        const [xKm, yKm] = lonLatToLaeaKm(lon, lat, lon0, lat0);
        const [sx, sy, vis] = laeaToScreen(xKm, yKm, is25D ? 0.8 : 0.0);
        if (!vis) return;
        routeHandleScreenPos.push({ routeId: selRoute.id, waypointIndex: idx, sx, sy });
        ctx.beginPath();
        ctx.arc(sx, sy, 7 * scale, 0, Math.PI * 2);
        ctx.fillStyle = "#e8c87a";
        ctx.fill();
        ctx.lineWidth = 2 * scale;
        ctx.strokeStyle = "#0b1218";
        ctx.stroke();

        ctx.font = `700 ${Math.round(10 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = "#0b1218";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(idx + 1), sx, sy + 0.5);
      });
      ctx.restore();
    }
  }

  // 1b. Draft route preview while drawing with Route tool (R)
  if (editorHints?.draftRoutePoints && editorHints.draftRoutePoints.length > 0) {
    const draft = editorHints.draftRoutePoints;
    if (draft.length >= 2) {
      const laeaPts = draft.map(([lon, lat]) => lonLatToLaeaKm(lon, lat, lon0, lat0));
      const smooth = buildSmoothPolyline(laeaPts, 14);
      const sPts = smooth.points.map(([x, y]) => {
        const [sx, sy] = laeaToScreen(x, y, 0);
        return [sx, sy] as [number, number];
      });
      drawStyledRoute(
        ctx,
        sPts,
        {
          kind: editorHints.draftRouteKind ?? "attack",
          faction: editorHints.draftRouteFaction ?? "gm",
          widthPx: 5.0,
        },
        project,
        scale,
        true,
        false,
      );
    }

    ctx.save();
    if (editorHints.draftRouteCursor) {
      const last = draft[draft.length - 1]!;
      const [x1, y1] = lonLatToLaeaKm(last[0], last[1], lon0, lat0);
      const [x2, y2] = lonLatToLaeaKm(editorHints.draftRouteCursor[0], editorHints.draftRouteCursor[1], lon0, lat0);
      const [sx1, sy1] = laeaToScreen(x1, y1, 0);
      const [sx2, sy2] = laeaToScreen(x2, y2, 0);
      ctx.setLineDash([6, 6]);
      ctx.strokeStyle = "#e8c87a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx1, sy1);
      ctx.lineTo(sx2, sy2);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    draft.forEach(([lon, lat]) => {
      const [xKm, yKm] = lonLatToLaeaKm(lon, lat, lon0, lat0);
      const [sx, sy] = laeaToScreen(xKm, yKm, 0);
      ctx.beginPath();
      ctx.arc(sx, sy, 6 * scale, 0, Math.PI * 2);
      ctx.fillStyle = "#3f9a8c";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#f4efe6";
      ctx.stroke();
    });
    ctx.restore();
  }

  // 1c. Subtle camera keyframe trajectory path when enabled (map projects only)
  if (
    project.map.enabled !== false &&
    editorHints?.showCameraPath &&
    state.activeCameraKeyframes &&
    state.activeCameraKeyframes.length >= 2
  ) {
    ctx.save();
    ctx.strokeStyle = "rgba(232, 200, 122, 0.45)";
    ctx.setLineDash([5 * scale, 5 * scale]);
    ctx.lineWidth = 1.6 * scale;
    ctx.beginPath();
    const kfScreenPts: Array<[number, number]> = [];
    for (let i = 0; i < state.activeCameraKeyframes.length; i++) {
      const [lon, lat] = state.activeCameraKeyframes[i]!.center;
      const [xKm, yKm] = lonLatToLaeaKm(lon, lat, lon0, lat0);
      const [sx, sy] = laeaToScreen(xKm, yKm, 0);
      kfScreenPts.push([sx, sy]);
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [sx, sy] of kfScreenPts) {
      ctx.translate(sx, sy);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = "#e8c87a";
      ctx.fillRect(-4 * scale, -4 * scale, 8 * scale, 8 * scale);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    ctx.restore();
  }

  // 2. Visible places & screen-space AABB tracking with 4-direction label offsets
  const boxes: LayoutBox[] = [];
  const labelAnchors: LabelAnchorInput[] = [];
  const placeScreenPos: Record<string, [number, number]> = {};
  const visibleSet = new Set(scene.visiblePlaces);
  const placesToDraw: Place[] = project.places.filter(
    (p) => visibleSet.size === 0 || visibleSet.has(p.id),
  );

  // Filter minor places when zoomed way out unless explicitly selected
  const filteredPlaces = placesToDraw.filter((p) => {
    if (editorHints?.selectedPlaceId === p.id) return true;
    if (p.tier === "capital" || p.tier === "major") return true;
    if (p.tier === "city" && state.widthKm < 3800) return true;
    if (p.tier === "battle" && state.widthKm < 1600) return true;
    if (p.tier === "region" && state.widthKm > 1800) return true;
    return false;
  });

  // Sort by cartographic importance so capitals/major cities claim prime screen space first
  // and nearby secondary labels automatically shift to an open direction or yield when zoomed out.
  const tierPriority = (p: Place): number => {
    if (editorHints?.selectedPlaceId === p.id) return 0;
    if (p.tier === "capital") return 1;
    if (p.tier === "major") return 2;
    if (p.tier === "city") return 3;
    if (p.tier === "battle") return 4;
    return 5;
  };
  const sortedPlaces = [...filteredPlaces].sort((a, b) => tierPriority(a) - tierPriority(b));

  const labelPad = 6 * scale;
  const labelGap = 8 * scale;
  const dotBoxes: LayoutBox[] = [];
  const boxesOverlap = (a: LayoutBox, b: LayoutBox, pad: number): boolean =>
    a.x - pad < b.x + b.width &&
    a.x + a.width + pad > b.x &&
    a.y - pad < b.y + b.height &&
    a.y + a.height + pad > b.y;
  const boxInFrame = (b: LayoutBox): boolean =>
    b.x >= 12 * scale &&
    b.y >= 12 * scale &&
    b.x + b.width <= width - 12 * scale &&
    b.y + b.height <= height - 96 * scale;

  // Label text is drawn after the map-kit symbols, so a battle flash covers its city dot, not its name.
  const placeLabels: Array<{ place: Place; x: number; y: number; font: string; color: string }> = [];

  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const place of sortedPlaces) {
    const [xKm, yKm] = lonLatToLaeaKm(place.lon, place.lat, lon0, lat0);
    const elevKm = is25D ? sampleElevKm(place.lon, place.lat) + 0.8 : 0.0;
    const [sx, sy, visible] = laeaToScreen(xKm, yKm, elevKm);
    if (!visible || sx < -60 || sx > width + 60 || sy < -60 || sy > height + 60) continue;

    placeScreenPos[place.id] = [sx, sy];
    const isSelected = editorHints?.selectedPlaceId === place.id;
    const isCapital = place.tier === "capital";
    const isMajor = place.tier === "major";
    const radius = (isCapital ? 7.2 : isMajor ? 5.5 : 4.2) * scale;
    const fontSize = Math.round((isCapital ? 34 : isMajor ? 27 : 22) * scale * (project.map.labelScale ?? 1));

    ctx.font = `${isCapital ? 700 : 600} ${fontSize}px ${SERIF_FONT}`;
    const metrics = ctx.measureText(place.name);
    const labelW = metrics.width;
    const labelH = fontSize * 1.18;
    const preferredDir = scene.mapKit?.labelOffsets?.[place.id] ?? place.labelOffset ?? "right";
    const candidateDirs: Array<"right" | "left" | "top" | "bottom"> = [
      preferredDir,
      ...((["right", "left", "top", "bottom"] as const).filter((d) => d !== preferredDir)),
    ];

    const anchorBase: LabelAnchorInput = {
      id: `place:${place.id}`,
      label: place.name,
      sx,
      sy,
      radius,
      width: labelW,
      height: labelH,
      currentDir: preferredDir,
    };

    const dotBox: LayoutBox = {
      id: `dot:${place.id}`,
      label: place.name,
      kind: "marker",
      x: sx - radius - 2 * scale,
      y: sy - radius - 2 * scale,
      width: (radius + 2 * scale) * 2,
      height: (radius + 2 * scale) * 2,
    };

    let chosenDir: "right" | "left" | "top" | "bottom" = preferredDir;
    let chosenBox: LayoutBox | null = null;
    for (const dir of candidateDirs) {
      const cand = computeLabelBoxForDirection(anchorBase, dir, labelGap);
      if (!boxInFrame(cand)) continue;
      if (
        !boxes.some((existing) => boxesOverlap(cand, existing, labelPad)) &&
        !dotBoxes.some((dot) => boxesOverlap(cand, dot, 3 * scale))
      ) {
        chosenDir = dir;
        chosenBox = cand;
        break;
      }
    }

    // Also skip secondary label if its own marker dot sits right on top of an already-drawn label
    if (!chosenBox || (!isSelected && !isCapital && boxes.some((existing) => boxesOverlap(dotBox, existing, 2 * scale)))) {
      if (isSelected || isCapital) {
        chosenBox = computeLabelBoxForDirection(anchorBase, preferredDir, labelGap);
      } else {
        continue;
      }
    }

    if (isSelected) {
      ctx.beginPath();
      ctx.arc(sx, sy, radius + 7 * scale, 0, Math.PI * 2);
      ctx.strokeStyle = "#e8c87a";
      ctx.lineWidth = 2.5 * scale;
      ctx.stroke();
    }

    // Marker: dot, battlefield diamond or hollow ring, always on a dark outline
    const symbol = place.symbol ?? "dot";
    const tracePin = (r: number): void => {
      ctx.beginPath();
      if (symbol === "diamond") {
        const d = r * 1.3;
        ctx.moveTo(sx, sy - d);
        ctx.lineTo(sx + d, sy);
        ctx.lineTo(sx, sy + d);
        ctx.lineTo(sx - d, sy);
        ctx.closePath();
      } else {
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
      }
    };
    const pinColor = isSelected
      ? "#7de2d1"
      : (place.symbolColor ?? (symbol === "diamond" ? "#e05a3c" : isCapital ? "#f4d17a" : "#f4efe6"));
    tracePin(radius + 1.8 * scale);
    ctx.fillStyle = "rgba(10, 14, 20, 0.88)";
    ctx.fill();
    if (symbol === "ring") {
      tracePin(radius - 0.6 * scale);
      ctx.strokeStyle = pinColor;
      ctx.lineWidth = 2.6 * scale;
      ctx.stroke();
    } else {
      tracePin(radius);
      ctx.fillStyle = pinColor;
      ctx.fill();
    }

    placeLabels.push({
      place,
      x: chosenBox.x,
      y: chosenBox.y + chosenBox.height / 2,
      font: ctx.font,
      color: isSelected ? "#7de2d1" : isParchment ? "#1e1c1a" : isCapital ? "#fbe6a2" : "#f4efe6",
    });
    labelDirs.set(place.id, chosenDir);
    labelAnchors.push({ ...anchorBase, currentDir: chosenDir });
    boxes.push(chosenBox);
    dotBoxes.push(dotBox);
  }
  ctx.restore();

  // 2b. Map Kit symbols and equipment: above city dots, below city names
  if (tactics?.marks.length) {
    const symbols = tactics.marks.filter((m) => m.spec.kind !== "unit");
    collectTactical(renderMapKitMarks(ctx, symbols, tacticalCtx));
  }
  if (tactics?.equipment.length) collectTactical(renderMapKitEquipment(ctx, tactics.equipment, tacticalCtx));

  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  ctx.lineWidth = 5.4 * scale;
  ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.92)" : "rgba(10, 14, 20, 0.9)";
  for (const { place, x, y, font, color } of placeLabels) {
    ctx.font = font;
    ctx.strokeText(place.name, x, y);
    ctx.fillStyle = color;
    ctx.fillText(place.name, x, y);
  }
  ctx.restore();

  // 2c. Unit boxes carry text and sit opposite the resolved place label, so they come last
  if (tactics?.marks.length) {
    const units = tactics.marks.filter((m) => m.spec.kind === "unit");
    collectTactical(renderMapKitMarks(ctx, units, tacticalCtx));
  }

  // 3. Top-left Year & Faction Legend HUD (suppress cleanly if a top-left MotionCard covers it)
  const hasTopLeftCard = Boolean(
    state.activeMotionCards?.some((c) => c.card.anchor === "top-left" && c.opacity > 0.2),
  );
  // Map Kit scenes list only the factions actually on screen; other scenes keep the full legend.
  const onScreen = scene.mapKit ? new Set<string>(state.territoryFactionsInView ?? []) : null;
  if (onScreen) {
    for (const r of state.activeRoutes) if (r.progress > 0.01) onScreen.add(r.route.faction);
    for (const list of [tactics?.marks, tactics?.areas, tactics?.equipment]) {
      for (const item of list ?? []) if (item.spec.faction) onScreen.add(item.spec.faction);
    }
  }
  const legendFactions = Object.entries(project.factions).filter(
    ([id, f]) => f.legend && (!onScreen || onScreen.has(id)),
  );
  if (!hasTopLeftCard && (scene.yearLabel || legendFactions.length > 0)) {
    // Map Kit scenes line the legend up with the rolling year counter (same left margin and serif face).
    const kitScale = Math.min(width / 1920, height / 1080);
    const padX = scene.mapKit ? Math.round(84 * kitScale) : Math.round(42 * scale);
    const basePadY = Math.round((state.showSafeZone && height > width ? 115 : 36) * scale);
    const padY = letterboxBarH > 0 ? Math.max(basePadY, Math.round(letterboxBarH + 20 * scale)) : basePadY;
    ctx.save();
    let curY = padY;
    if (scene.mapKit) {
      // Reserve vertical space for the Map Kit rolling year counter (rendered below)
      curY += Math.round((scene.mapKit.brandLabel ? 205 : 168) * scale);
    } else if (scene.yearLabel) {
      const yearFont = Math.round(58 * scale);
      ctx.font = `700 ${yearFont}px ${SERIF_FONT}`;
      ctx.textBaseline = "top";
      ctx.lineJoin = "round";
      ctx.lineWidth = 5.5 * scale;
      ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.85)" : "rgba(8, 12, 18, 0.85)";
      ctx.strokeText(scene.yearLabel, padX, curY);
      ctx.fillStyle = isParchment ? "#2b241b" : "#e8c87a";
      ctx.fillText(scene.yearLabel, padX, curY);
      curY += yearFont + 12 * scale;
    }

    if (!scene.mapKit && scene.dateLabel) {
      const dateFont = Math.round(22 * scale);
      ctx.font = `600 ${dateFont}px ${SANS_FONT}`;
      ctx.textBaseline = "top";
      ctx.lineWidth = 4 * scale;
      ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.85)" : "rgba(8, 12, 18, 0.85)";
      ctx.strokeText(scene.dateLabel, padX, curY);
      ctx.fillStyle = isParchment ? "#4a4033" : "#d8d3c8";
      ctx.fillText(scene.dateLabel, padX, curY);
      curY += dateFont + 14 * scale;
    }

    const legFont = Math.round((scene.mapKit ? 26 : 23) * scale);
    ctx.font = scene.mapKit ? `700 ${legFont}px ${SERIF_FONT}` : `600 ${legFont}px ${SANS_FONT}`;
    ctx.textBaseline = "middle";
    for (const [, f] of legendFactions) {
      const boxS = 19 * scale;
      ctx.fillStyle = f.fill;
      ctx.strokeStyle = "rgba(12, 16, 22, 0.88)";
      ctx.lineWidth = 1.8 * scale;
      ctx.fillRect(padX, curY, boxS, boxS);
      if (f.hatched) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(padX, curY, boxS, boxS);
        ctx.clip();
        ctx.strokeStyle = f.hatchColor ?? "#3a0e06";
        strokeHatchLines(ctx, [padX, curY, padX + boxS, curY + boxS], scale);
        ctx.restore();
      }
      ctx.strokeRect(padX, curY, boxS, boxS);

      ctx.lineWidth = 4.2 * scale;
      ctx.strokeStyle = isParchment ? "rgba(246, 240, 226, 0.88)" : "rgba(8, 12, 18, 0.9)";
      ctx.strokeText(f.name, padX + boxS + 12 * scale, curY + boxS / 2);
      ctx.fillStyle = isParchment ? "#2b241b" : "#f2ede3";
      ctx.fillText(f.name, padX + boxS + 12 * scale, curY + boxS / 2);
      curY += 34 * scale;
    }
    ctx.restore();
  }

  // 3a-kit. Historical Map Kit screen-space overlays (rolling year, documentary notes + 「补注」, counter, off-screen pointers)
  if (scene.mapKit) {
    renderMapKitOverlays(ctx, {
      project,
      scene,
      prevScene: state.prevScene,
      localSec: state.localSec,
      sceneDurSec: state.sceneDurSec ?? Math.max(1, scene.leadSec + scene.voice.durationSec + scene.tailSec),
      width,
      height,
      projectToScreen: (lon, lat) => {
        const [xKm, yKm] = lonLatToLaeaKm(lon, lat, lon0, lat0);
        const [sx, sy] = laeaToScreen(xKm, yKm, is25D ? 0.6 : 0.0);
        return [sx, sy];
      },
    });
    if (tactics?.title) markBoxes.push(renderMapKitTitle(ctx, tactics.title, width, height));
  }

  // 3b. Linked South China Sea Inset Box (for wide 16:9 views when project.map.inset.enabled)
  if (project.map.inset.enabled && state.insetData && width > height && typeof Path2D !== "undefined") {
    const inset = state.insetData;
    const paths = getInsetPaths(inset);
    const boxW = Math.round(210 * scale);
    const boxH = Math.round(boxW * (inset.h / inset.w));
    const sxInset = boxW / inset.w;
    const padX = Math.round(36 * scale);
    const padY = Math.round(34 * scale);
    const insetPadBottom = letterboxBarH > 0 ? Math.max(padY, Math.round(letterboxBarH + 20 * scale)) : padY;
    const ix = project.map.inset.position === "bottom-right" ? width - padX - boxW : padX;
    const iy = height - insetPadBottom - boxH;

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.55)";
    ctx.shadowBlur = 14 * scale;
    ctx.fillStyle = "#142334";
    ctx.fillRect(ix, iy, boxW, boxH);
    ctx.shadowBlur = 0;

    ctx.beginPath();
    ctx.rect(ix, iy, boxW, boxH);
    ctx.clip();

    ctx.save();
    ctx.translate(ix, iy);
    ctx.scale(sxInset, sxInset);

    ctx.fillStyle = "#5f6b74";
    ctx.fill(paths.other);

    ctx.fillStyle = state.insetColors?.chinaHex ?? "#b9ae99";
    ctx.fill(paths.china);

    ctx.fillStyle = state.insetColors?.twHex ?? "#d9508a";
    ctx.fill(paths.tw);

    ctx.strokeStyle = "#dfd2b4";
    ctx.lineWidth = 2.0;
    ctx.lineCap = "round";
    ctx.stroke(paths.dash);

    ctx.fillStyle = state.insetColors?.chinaHex ?? "#e6d9b8";
    ctx.font = `600 10.5px ${SERIF_FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (const isl of inset.islands) {
      for (const [dx, dy] of isl.dots) {
        ctx.beginPath();
        ctx.arc(dx, dy, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = "rgba(12, 20, 30, 0.9)";
      ctx.strokeText(isl.name, isl.label[0] + 4, isl.label[1]);
      ctx.fillStyle = "#ebe6dc";
      ctx.fillText(isl.name, isl.label[0] + 4, isl.label[1]);
      ctx.fillStyle = state.insetColors?.chinaHex ?? "#e6d9b8";
    }
    ctx.restore();

    // Inset title badge & thin gold frame
    ctx.font = `700 ${Math.round(13 * scale)}px ${SERIF_FONT}`;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.lineWidth = 3 * scale;
    ctx.strokeStyle = "rgba(8, 12, 18, 0.85)";
    ctx.strokeText("南海诸岛", ix + 8 * scale, iy + 7 * scale);
    ctx.fillStyle = "#e8c87a";
    ctx.fillText("南海诸岛", ix + 8 * scale, iy + 7 * scale);

    ctx.strokeStyle = "#c9b07a";
    ctx.lineWidth = 2 * scale;
    ctx.strokeRect(ix, iy, boxW, boxH);
    ctx.restore();
  }

  // 3c. Historical Photo PiP Cards (smooth fade + subtle Ken Burns zoom + gold documentary border)
  if (state.activePips && state.activePips.length > 0) {
    for (const pip of state.activePips) {
      if (pip.opacity <= 0.01 || !pip.image.complete || pip.image.naturalWidth === 0) continue;
      const cardW = Math.round(520 * scale);
      const cardH = Math.round(292 * scale);
      const marginX = Math.round(44 * scale);
      let cx = width - marginX - cardW;
      const pipPadBottom = Math.max(
        Math.round(145 * scale),
        letterboxBarH > 0 ? Math.round(letterboxBarH + 20 * scale) : 0,
      );
      const pipPadTop =
        letterboxBarH > 0 ? Math.max(Math.round(38 * scale), Math.round(letterboxBarH + 20 * scale)) : Math.round(38 * scale);
      let cy = height - pipPadBottom - cardH;
      if (pip.position === "top-right") {
        cy = pipPadTop;
      } else if (pip.position === "top-left") {
        cx = marginX;
        cy = pipPadTop;
      }

      ctx.save();
      ctx.globalAlpha = pip.opacity;
      ctx.shadowColor = "rgba(0, 0, 0, 0.7)";
      ctx.shadowBlur = 24 * scale;
      ctx.shadowOffsetY = 8 * scale;
      ctx.fillStyle = "#0b0f14";
      ctx.fillRect(cx, cy, cardW, cardH);
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      ctx.save();
      ctx.beginPath();
      ctx.rect(cx, cy, cardW, cardH);
      ctx.clip();

      // Cover fit + subtle Ken Burns zoom (1.0 -> 1.07)
      const zoom = 1.0 + 0.07 * pip.progress;
      const imgAspect = pip.image.naturalWidth / Math.max(1, pip.image.naturalHeight);
      const boxAspect = cardW / cardH;
      let drawW = cardW * zoom;
      let drawH = cardH * zoom;
      if (imgAspect > boxAspect) {
        drawW = drawH * imgAspect;
      } else {
        drawH = drawW / imgAspect;
      }
      const drawX = cx + (cardW - drawW) / 2;
      const drawY = cy + (cardH - drawH) / 2;
      ctx.drawImage(pip.image, drawX, drawY, drawW, drawH);

      if (pip.caption) {
        const barH = Math.round(32 * scale);
        ctx.fillStyle = "rgba(10, 14, 20, 0.78)";
        ctx.fillRect(cx, cy + cardH - barH, cardW, barH);
        ctx.font = `600 ${Math.round(14 * scale)}px ${SANS_FONT}`;
        ctx.fillStyle = "#f4efe6";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(pip.caption, cx + 12 * scale, cy + cardH - barH / 2);
      }
      ctx.restore();

      ctx.strokeStyle = "#e8c87a";
      ctx.lineWidth = 3 * scale;
      ctx.strokeRect(cx, cy, cardW, cardH);
      ctx.restore();
    }
  }

  // 3d. Unified zIndex-ordered overlay stack (videoClips=0, scene3dClips=5, imageClips=10, motionCards=15, textClips=20, iconStickers=30)
  const layoutElements: LayoutElementBox[] = [];
  const toNormBox = (x: number, y: number, w: number, h: number): [number, number, number, number] => [
    Number((x / Math.max(1, width)).toFixed(4)),
    Number((y / Math.max(1, height)).toFixed(4)),
    Number((w / Math.max(1, width)).toFixed(4)),
    Number((h / Math.max(1, height)).toFixed(4)),
  ];

  for (const lb of boxes) {
    layoutElements.push({
      id: lb.id,
      kind: "place-label",
      label: lb.id,
      x: Math.round(lb.x),
      y: Math.round(lb.y),
      width: Math.round(lb.width),
      height: Math.round(lb.height),
      normBox: toNormBox(lb.x, lb.y, lb.width, lb.height),
      opacity: 1,
    });
  }

  for (const mb of markBoxes) {
    layoutElements.push({
      id: mb.id,
      kind: "map-mark",
      label: mb.label,
      x: Math.round(mb.x),
      y: Math.round(mb.y),
      width: Math.round(mb.width),
      height: Math.round(mb.height),
      normBox: toNormBox(mb.x, mb.y, mb.width, mb.height),
      opacity: Number(mb.opacity.toFixed(3)),
    });
  }

  let nextDrawOrder = 0;
  const activeVideos = state.activeVideoClips ?? [];
  const activeScene3Ds = state.activeScene3DClips ?? [];
  const activeImages = state.activeImageClips ?? [];
  const activeCards = state.activeMotionCards ?? [];
  const activeTexts = state.activeTextClips ?? [];
  const activeStickers = state.activeIconStickers ?? [];

  if (
    activeVideos.length > 0 ||
    activeScene3Ds.length > 0 ||
    activeImages.length > 0 ||
    activeCards.length > 0 ||
    activeTexts.length > 0 ||
    activeStickers.length > 0
  ) {
    const useLegacyVideoBatch =
      activeVideos.length > 0 && !state.onDrawVideoClip && Boolean(state.onDrawVideoClips);
    if (useLegacyVideoBatch && state.onDrawVideoClips) {
      const vidBounds = state.onDrawVideoClips(activeVideos);
      if (Array.isArray(vidBounds)) {
        for (const vb of vidBounds) {
          layoutElements.push({
            id: vb.id,
            kind: "video-clip",
            label: vb.caption || vb.file,
            anchor: vb.layout,
            x: Math.round(vb.x),
            y: Math.round(vb.y),
            width: Math.round(vb.width),
            height: Math.round(vb.height),
            normBox: toNormBox(vb.x, vb.y, vb.width, vb.height),
            opacity: Number(vb.opacity.toFixed(3)),
            zIndex: 0,
            drawOrder: nextDrawOrder++,
          });
        }
      }
    }

    type OverlayDrawEntry =
      | { kind: "video"; kindRank: 0; z: number; order: number; item: ActiveVideoClip }
      | { kind: "scene3d"; kindRank: 1; z: number; order: number; item: ActiveScene3DClip }
      | { kind: "image"; kindRank: 2; z: number; order: number; item: ActiveImageClip }
      | { kind: "motion-card"; kindRank: 3; z: number; order: number; item: ActiveMotionCard }
      | { kind: "text"; kindRank: 4; z: number; order: number; item: ActiveTextClip }
      | { kind: "icon-sticker"; kindRank: 5; z: number; order: number; item: ActiveIconSticker };

    const stack: OverlayDrawEntry[] = [];
    let order = 0;
    if (!useLegacyVideoBatch && state.onDrawVideoClip) {
      for (const vc of activeVideos) {
        stack.push({ kind: "video", kindRank: 0, z: vc.clip.zIndex ?? 0, order: order++, item: vc });
      }
    }
    if (state.onDrawScene3DClip) {
      for (const s3 of activeScene3Ds) {
        stack.push({ kind: "scene3d", kindRank: 1, z: s3.clip.zIndex ?? 5, order: order++, item: s3 });
      }
    }
    if (state.onDrawImageClip) {
      for (const ic of activeImages) {
        stack.push({ kind: "image", kindRank: 2, z: ic.clip.zIndex ?? 10, order: order++, item: ic });
      }
    }
    for (const mc of activeCards) {
      stack.push({ kind: "motion-card", kindRank: 3, z: mc.card.zIndex ?? 15, order: order++, item: mc });
    }
    for (const tc of activeTexts) {
      stack.push({ kind: "text", kindRank: 4, z: tc.clip.zIndex ?? 20, order: order++, item: tc });
    }
    for (const st of activeStickers) {
      stack.push({ kind: "icon-sticker", kindRank: 5, z: st.sticker.zIndex ?? 30, order: order++, item: st });
    }
    stack.sort((a, b) => a.z - b.z || a.kindRank - b.kindRank || a.order - b.order);

    const cardTheme = state.theme ?? DEFAULT_THEME_TOKENS;
    const baseCardFrame =
      activeCards.length > 0 ? createMotionFrame(ctx, width, height, cardTheme, 1, letterboxBarH) : undefined;
    let scrimDrawn = false;

    for (const entry of stack) {
      if (entry.kind === "video" && state.onDrawVideoClip) {
        const vb = state.onDrawVideoClip(entry.item);
        if (vb) {
          layoutElements.push({
            id: vb.id,
            kind: "video-clip",
            label: vb.caption || vb.file,
            anchor: vb.layout,
            x: Math.round(vb.x),
            y: Math.round(vb.y),
            width: Math.round(vb.width),
            height: Math.round(vb.height),
            normBox: toNormBox(vb.x, vb.y, vb.width, vb.height),
            opacity: Number(vb.opacity.toFixed(3)),
            zIndex: entry.z,
            drawOrder: nextDrawOrder++,
          });
        }
      } else if (entry.kind === "scene3d" && state.onDrawScene3DClip) {
        const sb = state.onDrawScene3DClip(entry.item);
        if (sb) {
          layoutElements.push({
            id: sb.id,
            kind: "scene3d-clip",
            label: sb.label,
            anchor: sb.layout,
            x: Math.round(sb.x),
            y: Math.round(sb.y),
            width: Math.round(sb.width),
            height: Math.round(sb.height),
            normBox: toNormBox(sb.x, sb.y, sb.width, sb.height),
            opacity: Number(sb.opacity.toFixed(3)),
            zIndex: entry.z,
            drawOrder: nextDrawOrder++,
            ...(sb.warning ? { warning: sb.warning } : {}),
          });
        }
      } else if (entry.kind === "image" && state.onDrawImageClip) {
        const ib = state.onDrawImageClip(entry.item);
        if (ib) {
          layoutElements.push({
            id: ib.id,
            kind: "image-clip",
            label: ib.caption || ib.file,
            anchor: ib.layout,
            x: Math.round(ib.x),
            y: Math.round(ib.y),
            width: Math.round(ib.width),
            height: Math.round(ib.height),
            normBox: toNormBox(ib.x, ib.y, ib.width, ib.height),
            opacity: Number(ib.opacity.toFixed(3)),
            zIndex: entry.z,
            drawOrder: nextDrawOrder++,
          });
        }
      } else if (entry.kind === "motion-card") {
        if (!scrimDrawn) {
          drawMotionBackdropScrim(ctx, width, height, activeCards, cardTheme);
          scrimDrawn = true;
        }
        const cb = renderSingleMotionCard(
          ctx,
          width,
          height,
          entry.item,
          cardTheme,
          baseCardFrame,
          state.customMotionRegistry,
        );
        if (cb) {
          layoutElements.push({
            id: cb.id,
            kind: "motion-card",
            label: cb.title,
            template: cb.template,
            anchor: cb.anchor,
            x: Math.round(cb.x),
            y: Math.round(cb.y),
            width: Math.round(cb.width),
            height: Math.round(cb.height),
            normBox: toNormBox(cb.x, cb.y, cb.width, cb.height),
            opacity: Number(cb.opacity.toFixed(3)),
            zIndex: entry.z,
            drawOrder: nextDrawOrder++,
            ...(cb.warning ? { warning: cb.warning } : {}),
            ...(cb.diagnostics?.length ? { diagnostics: cb.diagnostics } : {}),
          });
        }
      } else if (entry.kind === "text") {
        const tb = drawTextClip(ctx, width, height, entry.item, cardTheme);
        if (tb) {
          layoutElements.push({
            id: tb.id,
            kind: "text-clip",
            label: tb.text,
            x: Math.round(tb.x),
            y: Math.round(tb.y),
            width: Math.round(tb.width),
            height: Math.round(tb.height),
            normBox: toNormBox(tb.x, tb.y, tb.width, tb.height),
            opacity: Number(tb.opacity.toFixed(3)),
            zIndex: entry.z,
            drawOrder: nextDrawOrder++,
            ...(tb.warning ? { warning: tb.warning } : {}),
          });
        }
      } else if (entry.kind === "icon-sticker") {
        const sb = renderSingleIconSticker(ctx, width, height, entry.item, cardTheme);
        if (sb) {
          layoutElements.push({
            id: sb.id,
            kind: "icon-sticker",
            label: sb.label,
            template: sb.icon,
            x: Math.round(sb.x),
            y: Math.round(sb.y),
            width: Math.round(sb.width),
            height: Math.round(sb.height),
            normBox: toNormBox(sb.x, sb.y, sb.width, sb.height),
            opacity: Number(sb.opacity.toFixed(3)),
            zIndex: entry.z,
            drawOrder: nextDrawOrder++,
          });
        }
      }
    }
  }

  const selectedText = layoutElements.find(
    (el) => el.kind === "text-clip" && el.id === state.editorHints?.selectedTextId,
  );
  if (selectedText) {
    ctx.save();
    ctx.strokeStyle = "#a8c7fa";
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(selectedText.x - 4, selectedText.y - 4, selectedText.width + 8, selectedText.height + 8);
    ctx.restore();
  }

  // 3b + 4. Letterbox + caption "chrome". Deferred when a frame-level focus effect (magnifier /
  // focus-zoom) runs, so the lens magnifies content but never the subtitles or letterbox bars.
  if (!state.deferChrome) {
    const capEl = renderOverlayChrome(ctx, width, height, state, mergedEffects);
    if (capEl) {
      layoutElements.push({ ...capEl, zIndex: capEl.zIndex ?? 100, drawOrder: nextDrawOrder++ });
    }
  }

  // 5. Optional 9:16 TikTok/Douyin mobile safe zone guides
  if (state.showSafeZone && state.editorHints?.showSafeZone !== false && height > width) {
    drawSafeZoneGuides(ctx, width, height, project.meta.safeArea);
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

  if (hasTransform) {
    ctx.restore();
  }

  return {
    collisions,
    labelAnchors,
    labelBoxes: boxes,
    labelGapPx: 6 * scale,
    placeScreenPos,
    routeHandleScreenPos,
    activeRouteScreenPolys,
    elements: layoutElements,
    mapWarnings,
  };
}

export function drawSafeZoneGuides(
  ctx: CanvasRenderingContext2D, width: number, height: number, profile: MappieProject["meta"]["safeArea"],
): void {
  const scale = Math.max(width, height * 0.85) / 1920;
  ctx.save();
  const zones = safeAreaZones(profile ?? "douyin", width, height);
  const [top, right, bottom] = zones;
  const left = Math.round(width / 60);
  // Outer safe content rectangle
  ctx.strokeStyle = "rgba(232, 200, 122, 0.65)";
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 2;
  ctx.strokeRect(left, top.height, right.x - left, bottom.y - top.height);

  // Translucent danger zones: top status, right interaction buttons, bottom caption box
  ctx.setLineDash([]);
  ctx.fillStyle = "rgba(217, 107, 56, 0.14)";
  for (const zone of zones) ctx.fillRect(zone.x, zone.y, zone.width, zone.height);

  ctx.font = `600 ${Math.max(10, Math.round(12 * scale))}px ${SANS_FONT}`;
  ctx.fillStyle = "rgba(232, 200, 122, 0.88)";
  ctx.textAlign = "left";
  ctx.fillText(`9:16 ${top.label}`, left, top.height - height * 0.03);
  ctx.fillText(bottom.label, left, bottom.y + height * 0.04);
  ctx.textAlign = "right";
  ctx.fillText(right.label, width - 10, right.y + height * 0.04);
  ctx.restore();
}
