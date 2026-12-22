import {
  anchorContextFor,
  computeProjectTimeline,
  findSceneAtTime,
  getClipMediaTimeSec,
  resolveSceneAnchorSec,
  resolveThemeTokens,
  type LabelOffset,
  type MappieProject,
  type ProjectTimeline,
  type StylePreset,
  type ThemeTokens,
  type AnchorContext,
  type CaptionCue,
  type EffectAnchor,
  type TimeAnchor,
  type TimedScene,
} from "@mappie/schema";
import {
  interpolateCameraKeyframes,
  laeaKmToLonLat,
  lonLatToLaeaKm,
  solveAutoAvoidLabelDirections,
  type CollisionPair,
  type LabelAnchorInput,
  type LayoutBox,
} from "@mappie/geo";
import {
  Color,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Raycaster,
  Scene as ThreeScene,
  Vector2,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { buildLaeaElevationGrid, type ElevationGrid, type WaterGeoPack } from "./elevation.js";
import {
  computeLetterboxBarHeight,
  filterEffectsAtProjectTime,
  renderPostEffects,
  renderSceneTransitionOverlay,
} from "./effects-pipeline.js";
import { collectActiveFocusEffects, renderFocusEffects } from "./focus-effects.js";
import { collectActiveFlashes, renderFlashes } from "./beat-effects.js";
import { isMotionTransition, renderMotionTransition } from "./motion-transitions.js";
import type { ActiveIconSticker } from "./icon-renderer.js";
import { renderMotionGraphicsLayer, type ActiveMotionCard } from "./motion-graphics-layer.js";
import { cardEndsWithHardCut, evaluateCardTransitionPose, isIdentityPose } from "./card-transitions.js";
import { evaluateMapTactics, resolveSemanticMapCameraKeyframes, routeEase, type TacticalWarning } from "./map-kit/index.js";
import { fitBasemapBitmap, pickTextureLimits } from "./basemap-texture.js";
import {
  drawSafeZoneGuides,
  renderOverlay2D,
  renderOverlayChrome,
  type ActivePipState,
  type ActiveRouteState,
  type EditorOverlayHints,
  type LayoutElementBox,
  type RouteHandleScreenPos,
  type SouthChinaSeaInsetData,
} from "./overlay-canvas.js";
import {
  createBakedBasemapShader,
  createTerrainShader,
  type TerrainUniformHandle,
} from "./terrain-shader.js";

function resolveBakedBasemapUrl(rawUrl: string, isTauri?: boolean): string {
  const m = rawUrl.trim().match(/^asset:\/\/(official|local|community)\/(.+)$/i);
  if (!m) return rawUrl;
  const relPath = `${m[1]!.toLowerCase()}/${m[2]!.replace(/^\/+/, "")}`;
  const isLocalHttpServer =
    typeof window !== "undefined" &&
    window.location?.protocol === "http:" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  if (isLocalHttpServer) {
    return `/asset-store/${relPath}`;
  }
  if (isTauri) {
    const isWin = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
    return isWin
      ? `http://mappie-tile.localhost/asset/${relPath}`
      : `mappie-tile://localhost/asset/${relPath}`;
  }
  return `/asset-store/${relPath}`;
}
import {
  TerritoryLayerManager,
  type GeoJsonFeatureCollection,
  type TerritoryColorTarget,
  type TerritoryHitResult,
  territoryFillOpacity,
  territoryHatchColor,
} from "./territory-layer.js";
import { ImageLayerManager, type ActiveImageClip } from "./image-layer.js";
import {
  Scene3DLayerManager,
  type ActiveScene3DClip,
  type Scene3DClipInspection,
} from "./scene3d-layer.js";
import { isFontAvailable, type ActiveTextClip } from "./text-layer.js";
import { normalizeMediaMotion, resolveMediaFades, resolveMediaTransitions } from "./media-motion.js";
import {
  VideoFrameMismatchError,
  VideoLayerManager,
  type ActiveVideoClip,
  type VideoUrlResolver,
} from "./video-layer.js";
import { drawPortraitFrame } from "./portrait-layout.js";
import { resolveCaptionStyle } from "./caption-styles.js";
import { inspectSafeArea, type SafeAreaDiagnostic } from "./safe-area.js";
import {
  CustomMotionRegistry,
  type CustomMotionBundleLoader,
  type PendingCodeMotionApproval,
} from "./custom-motion-registry.js";

export interface EngineStatus {
  backend: "webgpu" | "webgl2";
  elevationSource: ElevationGrid["sourceStatus"];
  tileCount: number;
  widthKm: number;
  center: [number, number];
  pitchDeg: number;
  collisionCount: number;
  renderMs: number;
}

export interface ManualCameraOverride {
  center: [number, number];
  widthKm: number;
  pitchDeg: number;
}

export interface FrameElementOverlap {
  aId: string;
  aKind: string;
  bId: string;
  bKind: string;
  topId: string;
  topKind: string;
  occludedId: string;
  occludedKind: string;
  overlapPx: number;
  iou: number;
}

/**
 * Pure spatial layout & occlusion analyzer for `layout_dump` and headless tests.
 * Fullscreen media is only treated as a non-colliding background when `zIndex <= 0`
 * (so foreground fullscreen overlays with `zIndex > 0` are checked for occluding cards).
 */
export function analyzeLayoutElements(
  elements: readonly LayoutElementBox[],
  tw: number,
  th: number,
  labelCollisionCount = 0,
): {
  elementOverlaps: FrameElementOverlap[];
  warnings: string[];
  occupancyRatio: number;
} {
  const warnings: string[] = [];
  const elementOverlaps: FrameElementOverlap[] = [];

  for (const el of elements) {
    if (el.warning) {
      warnings.push(`${el.warning.code} [${el.id}]: ${el.warning.message}`);
    }
    if (el.diagnostics?.length) {
      for (const d of el.diagnostics) {
        warnings.push(`${d.code} [${el.id}]: ${d.message}`);
      }
    }
  }

  const isFullscreenMediaBg = (e: LayoutElementBox) => {
    if (e.kind !== "video-clip" && e.kind !== "image-clip" && e.kind !== "scene3d-clip") return false;
    if (e.anchor !== "fullscreen" || e.width < tw * 0.95 || e.height < th * 0.95) return false;
    const defaultZ = e.kind === "video-clip" ? 0 : e.kind === "scene3d-clip" ? 5 : 10;
    const maxBgZ = e.kind === "scene3d-clip" ? 5 : 0;
    return (e.zIndex ?? defaultZ) <= maxBgZ;
  };

  // Map annotations only clash with each other and with place names, never with screen-space cards.
  const mapText = elements.filter((e) => (e.kind === "place-label" || e.kind === "map-mark") && e.opacity > 0.3);
  mapText.forEach((m, i) => {
    if (m.kind !== "map-mark") return;
    mapText.forEach((o, j) => {
      if (o.kind === "map-mark" && j <= i) return;
      const iw = Math.min(m.x + m.width, o.x + o.width) - Math.max(m.x, o.x);
      const ih = Math.min(m.y + m.height, o.y + o.height) - Math.max(m.y, o.y);
      if (iw > 3 && ih > 3) {
        warnings.push(`地图标记 ${m.id}「${m.label}」与 ${o.id}「${o.label}」重叠，可调整 side / dx / dy`);
      }
    });
  });

  const major = elements.filter(
    (e) => e.kind !== "place-label" && e.kind !== "map-mark" && !isFullscreenMediaBg(e),
  );
  for (let i = 0; i < major.length; i++) {
    const a = major[i]!;
    if (a.x < 0 || a.y < 0 || a.x + a.width > tw || a.y + a.height > th) {
      warnings.push(`元素 ${a.id} (${a.kind}) 超出画布边界 [${a.x},${a.y},${a.width}x${a.height}]`);
    }
    for (let j = i + 1; j < major.length; j++) {
      const b = major[j]!;
      const ix0 = Math.max(a.x, b.x);
      const iy0 = Math.max(a.y, b.y);
      const ix1 = Math.min(a.x + a.width, b.x + b.width);
      const iy1 = Math.min(a.y + a.height, b.y + b.height);
      const iw = Math.max(0, ix1 - ix0);
      const ih = Math.max(0, iy1 - iy0);
      const inter = iw * ih;
      if (inter > 16) {
        const areaA = Math.max(1, a.width * a.height);
        const areaB = Math.max(1, b.width * b.height);
        const iou = inter / (areaA + areaB - inter);
        const orderA = a.drawOrder ?? i;
        const orderB = b.drawOrder ?? j;
        const top = orderB >= orderA ? b : a;
        const occluded = orderB >= orderA ? a : b;
        elementOverlaps.push({
          aId: a.id,
          aKind: a.kind,
          bId: b.id,
          bKind: b.kind,
          topId: top.id,
          topKind: top.kind,
          occludedId: occluded.id,
          occludedKind: occluded.kind,
          overlapPx: Math.round(inter),
          iou: Number(iou.toFixed(4)),
        });
        warnings.push(
          `元素 ${top.id} (${top.kind}) 遮挡 ${occluded.id} (${occluded.kind}) (IoU=${iou.toFixed(2)})`,
        );
      }
    }
  }

  if (labelCollisionCount > 0) {
    warnings.push(`地图地名存在 ${labelCollisionCount} 处标注碰撞，可调用 auto_avoid_labels 自动避让`);
  }

  const canvasArea = Math.max(1, tw * th);
  const totalElemArea = major.reduce((acc, el) => acc + Math.max(0, el.width * el.height), 0);
  const occupancyRatio = Number(Math.min(1, totalElemArea / canvasArea).toFixed(4));
  return { elementOverlaps, warnings, occupancyRatio };
}

export interface FrameLayoutDump {
  timeSec: number;
  aspect: "16:9" | "9:16";
  canvas: { width: number; height: number };
  mapEnabled: boolean;
  scene: {
    id: string;
    title: string;
    startSec: number;
    endSec: number;
    localSec: number;
    durationSec: number;
  };
  activeEffects: string[];
  activeTransition: { asset: string; phase: "in" | "out"; progress: number } | null;
  elements: LayoutElementBox[];
  labelCollisionCount: number;
  elementOverlaps: FrameElementOverlap[];
  warnings: string[];
  safeAreaDiagnostics?: SafeAreaDiagnostic[];
  occupancyRatio: number;
}

export interface ExportStreamPerf {
  renderMsAvg: number;
  /** Video preparation time per uniquely rendered frame, included in renderMsAvg. */
  videoSeekMsAvg: number;
  readbackMsAvg: number;
  uploadMsAvg: number;
  effectiveFps: number;
  uniqueFrames: number;
  repeatedFrames: number;
  /** Frames left wrong after retrying. Always 0 for a finished export, which fails instead. */
  frameMismatch?: number;
  /** Frames that were wrong at first and came back correct after retrying. */
  frameRecovered?: number;
}

export interface CapturedPreviewClipFrames {
  width: number;
  height: number;
  fps: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  timestamps: number[];
  framesRgba: Uint8Array[];
}

export type EntityHitResult =
  | { kind: "route-waypoint"; routeId: string; waypointIndex: number }
  | { kind: "place"; placeId: string }
  | { kind: "route"; routeId: string };

function distPointToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Motion templates drawn in screen space (unaffected by frame-level focus zoom / magnifier). */
const SCREEN_SPACE_TEMPLATES: ReadonlySet<string> = new Set(["keystroke-badge"]);

export class MapPieEngine {
  private renderer: WebGPURenderer | null = null;
  private disposed = false;
  private threeScene = new ThreeScene();
  private orthoCam = new OrthographicCamera(-1000, 1000, 562.5, -562.5, -500, 5000);
  private perspCam = new PerspectiveCamera(36, 16 / 9, 10, 40000);
  private terrainMesh: Mesh | null = null;
  private terrainShader: TerrainUniformHandle | null = null;
  private territoryLayer = new TerritoryLayerManager();
  private overlayCanvas: HTMLCanvasElement;
  private overlayCtx: CanvasRenderingContext2D;
  private compositeCanvas: HTMLCanvasElement;
  private compositeCtx: CanvasRenderingContext2D;

  private project: MappieProject | null = null;
  private timeline: ProjectTimeline | null = null;
  private elevGrid: ElevationGrid | null = null;
  private themeCache: { project: MappieProject; tokens: ThemeTokens } | null = null;

  /** Resolved theme tokens for a project (memoized per immutable project object). */
  private themeOf(project: MappieProject | null): ThemeTokens {
    if (!project) return resolveThemeTokens(null);
    if (this.themeCache?.project === project) return this.themeCache.tokens;
    const tokens = resolveThemeTokens(project.theme, project.themeOverrides);
    this.themeCache = { project, tokens };
    return tokens;
  }

  getThemeTokens(): ThemeTokens {
    return this.themeOf(this.project);
  }

  private portraitPreview: HTMLCanvasElement | null = null;
  private landscapeLayer: CanvasRenderingContext2D | null = null;

  /** The companion is a second output of this render, with no decoder, audio or playhead of its own. */
  setPortraitPreview(canvas: HTMLCanvasElement | null): void {
    this.portraitPreview = canvas;
  }

  private landscapeContext(width: number, height: number): CanvasRenderingContext2D {
    const ctx = this.landscapeLayer ??= document.createElement("canvas").getContext("2d");
    if (!ctx) throw new Error("Landscape canvas unavailable");
    if (ctx.canvas.width !== width) ctx.canvas.width = width;
    if (ctx.canvas.height !== height) ctx.canvas.height = height;
    return ctx;
  }

  private focusScratch: HTMLCanvasElement | null = null;

  /** Copy the full composite (base renderer + overlay) into the focus scratch canvas. */
  private compositeToScratch(layer: HTMLCanvasElement): HTMLCanvasElement | null {
    const { width, height } = layer;
    const scratch = this.ensureFocusScratch(width, height);
    if (!scratch) return null;
    const sctx = scratch.getContext("2d");
    if (!sctx) return null;
    sctx.clearRect(0, 0, width, height);
    if (this.renderer && this.project?.map.enabled !== false) {
      sctx.drawImage(this.renderer.domElement, 0, 0, width, height);
    }
    if (this.overlayVisible) sctx.drawImage(layer, 0, 0, width, height);
    return scratch;
  }

  /** Draw one side of a scene-boundary transition (veil overlay or real-motion re-projection). */
  private drawSceneTransition(
    transition: NonNullable<MappieProject["scenes"][number]["transitionOut"]>,
    phase: "in" | "out",
    progress: number,
    theme: ThemeTokens,
    ctx: CanvasRenderingContext2D,
  ): void {
    const { width, height } = ctx.canvas;
    if (isMotionTransition(transition.asset)) {
      const scratch = this.compositeToScratch(ctx.canvas);
      if (scratch) {
        renderMotionTransition(ctx, width, height, transition, phase, progress, scratch, theme);
      }
      return;
    }
    renderSceneTransitionOverlay(ctx, width, height, transition, phase, progress, this.currentTimeSec, theme);
  }

  private ensureFocusScratch(width: number, height: number): HTMLCanvasElement | null {
    if (typeof document === "undefined") return null;
    if (!this.focusScratch) this.focusScratch = document.createElement("canvas");
    if (this.focusScratch.width !== width) this.focusScratch.width = width;
    if (this.focusScratch.height !== height) this.focusScratch.height = height;
    return this.focusScratch;
  }

  private width = 1280;
  private height = 720;
  private dpr = 1;
  private exportSizeLock = false;
  private pendingExternalSize: [number, number] | null = null;
  private backend: "webgpu" | "webgl2" = "webgpu";

  private currentTimeSec = 0;
  private activeAspect: "16:9" | "9:16" = "16:9";
  private semanticCameraCache = new Map<string, MappieProject["scenes"][number]["camera"]>();
  private manualOverride: ManualCameraOverride | null = null;
  private showCollisions = true;
  private showSafeZone = false;
  private overlayVisible = true;
  private editorHints: EditorOverlayHints = {};
  private insetData: SouthChinaSeaInsetData | null = null;
  private waterGeo: WaterGeoPack | null = null;
  private mediaImages = new Map<string, HTMLImageElement>();
  private mediaImageUrls = new Map<string, string>();
  private videoLayer = new VideoLayerManager();
  private videoUrlResolver: VideoUrlResolver = "";
  private imageLayer = new ImageLayerManager();
  private scene3dLayer = new Scene3DLayerManager({
    onAsyncReady: () => {
      if (this.project && this.timeline) {
        this.renderCurrent();
      }
    },
  });
  private customMotionRegistry = new CustomMotionRegistry({
    onAsyncReady: () => {
      if (this.project && this.timeline) {
        this.renderCurrent();
      }
    },
  });

  private lastCollisions: CollisionPair[] = [];
  private lastLayoutElements: LayoutElementBox[] = [];
  private lastMapWarnings: TacticalWarning[] = [];
  private lastActiveTransition: { asset: string; phase: "in" | "out"; progress: number } | null = null;
  private lastLabelAnchors: LabelAnchorInput[] = [];
  private lastLabelBoxes: LayoutBox[] = [];
  private lastLabelGapPx = 6;
  private lastPlaceScreenPos: Record<string, [number, number]> = {};
  private lastRouteHandles: RouteHandleScreenPos[] = [];
  private lastRouteScreenPolys: Array<{ routeId: string; points: Array<[number, number]> }> = [];
  private lastActiveCam: OrthographicCamera | PerspectiveCamera = this.orthoCam;
  private lastRenderMs = 0;

  private raycaster = new Raycaster();
  private groundPlane = new Plane(new Vector3(0, 1, 0), 0);

  constructor() {
    this.overlayCanvas = document.createElement("canvas");
    this.overlayCanvas.style.position = "absolute";
    this.overlayCanvas.style.inset = "0";
    this.overlayCanvas.style.width = "100%";
    this.overlayCanvas.style.height = "100%";
    this.overlayCanvas.style.pointerEvents = "none";
    const octx = this.overlayCanvas.getContext("2d");
    if (!octx) throw new Error("2D context unavailable");
    this.overlayCtx = octx;

    this.compositeCanvas = document.createElement("canvas");
    const cctx = this.compositeCanvas.getContext("2d", { willReadFrequently: true });
    if (!cctx) throw new Error("Composite 2D context unavailable");
    this.compositeCtx = cctx;

    this.threeScene.background = new Color("#0b121c");
    this.threeScene.add(this.territoryLayer.group);
    this.videoLayer.setOnFrameReady(() => {
      if (this.project && this.timeline) {
        this.renderCurrent();
      }
    });
  }

  async init(container: HTMLElement, width = 1280, height = 720): Promise<void> {
    this.width = width;
    this.height = height;
    this.dpr = 1;

    const renderer = new WebGPURenderer({
      antialias: true,
      alpha: false,
      requiredLimits: await pickTextureLimits(),
    } as ConstructorParameters<typeof WebGPURenderer>[0]);
    await renderer.init();
    if (this.disposed) {
      // Disposed while the GPU device was still initializing (e.g. React StrictMode remount):
      // release the device and never touch the container, which now belongs to a newer engine.
      renderer.dispose();
      return;
    }
    this.renderer = renderer;
    this.backend = (renderer.backend as { isWebGPUBackend?: boolean })?.isWebGPUBackend ? "webgpu" : "webgl2";

    const dom = renderer.domElement;
    dom.style.position = "absolute";
    dom.style.inset = "0";
    dom.style.width = "100%";
    dom.style.height = "100%";
    dom.style.display = "block";

    container.replaceChildren(dom, this.overlayCanvas);
    this.resize(width, height);
  }

  private applyResizeInternal(width: number, height: number): void {
    this.width = Math.max(64, Math.round(width));
    this.height = Math.max(64, Math.round(height));
    if (this.renderer) {
      this.renderer.setPixelRatio(this.dpr);
      this.renderer.setSize(this.width, this.height, false);
    }
    this.overlayCanvas.width = this.width;
    this.overlayCanvas.height = this.height;
    this.compositeCanvas.width = this.width;
    this.compositeCanvas.height = this.height;
    this.perspCam.aspect = this.width / this.height;
    this.perspCam.updateProjectionMatrix();
  }

  resize(width: number, height: number): void {
    if (this.exportSizeLock) {
      this.pendingExternalSize = [width, height];
      return;
    }
    this.applyResizeInternal(width, height);
  }

  async loadProject(
    project: MappieProject,
    territoriesGeoJson?: GeoJsonFeatureCollection | null,
    opts?: {
      isTauri?: boolean;
      gridWidth?: number;
      gridHeight?: number;
      zoom?: number;
      waterGeo?: WaterGeoPack | null;
      drawRivers?: boolean;
      onProgress?: (loaded: number, total: number) => void;
      /** Resolve project-relative / absolute disk paths (e.g. a custom basemap) to a fetchable URL. */
      resolveFileUrl?: (file: string) => string;
    },
  ): Promise<ElevationGrid> {
    this.project = project;
    this.timeline = computeProjectTimeline(project);
    this.semanticCameraCache.clear();
    this.manualOverride = null;
    if (opts && "waterGeo" in opts) {
      this.waterGeo = opts.waterGeo ?? null;
    }
    void this.preloadCustomMotionCards(project);

    if (project.map.enabled === false) {
      if (this.terrainMesh) {
        this.threeScene.remove(this.terrainMesh);
        this.terrainMesh.geometry.dispose();
        this.terrainMesh = null;
      }
      this.terrainShader?.dispose();
      this.terrainShader = null;
      this.elevGrid = null;
      this.threeScene.background = new Color(this.themeOf(project).canvas);
      this.territoryLayer.loadGeoJson(
        null,
        project.map.projection.lon0,
        project.map.projection.lat0,
        project.factions,
        {},
      );
      this.renderAt(0);
      return {
        boundsKm: { minX: -1000, maxX: 1000, minY: -562.5, maxY: 562.5 },
        lon0: project.map.projection.lon0,
        lat0: project.map.projection.lat0,
        width: 1,
        height: 1,
        rgba: new Uint8Array(4),
        meters: new Float32Array(1),
        sourceStatus: "offline-fallback",
        tileCount: 0,
        zoom: 0,
      };
    }

    this.threeScene.background = new Color("#0b121c");

    const baked = project.map.bakedBasemap;
    const bakedProjectionMatches =
      baked &&
      (baked.lon0 === undefined || Math.abs(baked.lon0 - project.map.projection.lon0) < 0.01) &&
      (baked.lat0 === undefined || Math.abs(baked.lat0 - project.map.projection.lat0) < 0.01);

    if (baked && bakedProjectionMatches) {
      try {
        const resolvedUrl =
          opts?.resolveFileUrl && !/^asset:\/\//i.test(baked.url.trim())
            ? opts.resolveFileUrl(baked.url)
            : resolveBakedBasemapUrl(baked.url, opts?.isTauri);
        const resp = await fetch(resolvedUrl);
        if (!resp.ok) throw new Error(`HTTP ${resp.status} loading baked basemap ${resolvedUrl}`);
        const blob = await resp.blob();
        const bitmap = await fitBasemapBitmap(await createImageBitmap(blob), this.renderer);

        const [minXM, minYM, maxXM, maxYM] = baked.boundsMeters;
        const boundsKm = {
          minX: minXM / 1000,
          minY: minYM / 1000,
          maxX: maxXM / 1000,
          maxY: maxYM / 1000,
        };
        const grid: ElevationGrid = {
          boundsKm,
          lon0: project.map.projection.lon0,
          lat0: project.map.projection.lat0,
          width: bitmap.width,
          height: bitmap.height,
          rgba: new Uint8Array(4),
          meters: new Float32Array(1),
          sourceStatus: "baked-cycles",
          tileCount: 1,
          zoom: 0,
        };
        this.elevGrid = grid;

        if (this.terrainMesh) {
          this.threeScene.remove(this.terrainMesh);
          this.terrainMesh.geometry.dispose();
        }
        this.terrainShader?.dispose();

        const spanX = boundsKm.maxX - boundsKm.minX;
        const spanY = boundsKm.maxY - boundsKm.minY;
        const cx = (boundsKm.minX + boundsKm.maxX) * 0.5;
        const cy = (boundsKm.minY + boundsKm.maxY) * 0.5;

        const geo = new PlaneGeometry(spanX, spanY, 4, 4);
        geo.rotateX(-Math.PI / 2);

        this.terrainShader = createBakedBasemapShader(bitmap, project.map.stylePreset);
        const mesh = new Mesh(geo, this.terrainShader.material);
        mesh.position.set(cx, 0, -cy);
        mesh.renderOrder = 1;
        this.terrainMesh = mesh;
        this.threeScene.add(mesh);

        this.territoryLayer.loadGeoJson(
          territoriesGeoJson,
          project.map.projection.lon0,
          project.map.projection.lat0,
          project.factions,
          {},
        );

        this.renderAt(0);
        return grid;
      } catch (err) {
        console.warn("[MapPieEngine] Failed to load baked Cycles basemap, falling back to Terrarium DEM:", err);
      }
    }

    const grid = await buildLaeaElevationGrid({
      boundsLonLat: project.map.bounds,
      lon0: project.map.projection.lon0,
      lat0: project.map.projection.lat0,
      gridWidth: opts?.gridWidth ?? 4096,
      gridHeight: opts?.gridHeight ?? 2560,
      zoom: opts?.zoom ?? 7,
      isTauri: opts?.isTauri,
      waterGeo: opts?.waterGeo,
      drawRivers: opts?.drawRivers ?? project.map.rivers.enabled,
      onProgress: opts?.onProgress,
    });
    this.elevGrid = grid;

    if (this.terrainMesh) {
      this.threeScene.remove(this.terrainMesh);
      this.terrainMesh.geometry.dispose();
    }
    this.terrainShader?.dispose();

    const spanX = grid.boundsKm.maxX - grid.boundsKm.minX;
    const spanY = grid.boundsKm.maxY - grid.boundsKm.minY;
    const cx = (grid.boundsKm.minX + grid.boundsKm.maxX) * 0.5;
    const cy = (grid.boundsKm.minY + grid.boundsKm.maxY) * 0.5;

    const is25D = project.meta.renderMode === "2.5d";
    const geo = new PlaneGeometry(spanX, spanY, 512, 320);
    geo.rotateX(-Math.PI / 2);

    this.terrainShader = createTerrainShader(
      grid,
      project.map.lighting,
      project.map.stylePreset,
      project.map.elevation.exaggeration,
      project.map.elevation.reliefHeightKm,
      is25D ? 1.0 : 0.0,
    );

    const mesh = new Mesh(geo, this.terrainShader.material);
    mesh.position.set(cx, 0, -cy);
    mesh.renderOrder = 1;
    this.terrainMesh = mesh;
    this.threeScene.add(mesh);

    this.territoryLayer.loadGeoJson(
      territoriesGeoJson,
      project.map.projection.lon0,
      project.map.projection.lat0,
      project.factions,
      {},
    );

    this.renderAt(0);
    return grid;
  }

  /**
   * Synchronize structural/timeline/entity edits without reloading DEM tiles or territory meshes.
   */
  syncProject(project: MappieProject): EngineStatus {
    this.project = project;
    this.timeline = computeProjectTimeline(project);
    this.semanticCameraCache.clear();
    const mapEnabled = project.map.enabled !== false;
    this.threeScene.background = new Color(mapEnabled ? "#0b121c" : this.themeOf(project).canvas);
    if (this.terrainMesh) {
      this.terrainMesh.visible = mapEnabled;
    }
    if (mapEnabled && this.terrainShader) {
      this.terrainShader.setLighting(project.map.lighting);
      this.terrainShader.setStyle(project.map.stylePreset);
      this.terrainShader.setElevationParams(
        project.map.elevation.exaggeration,
        project.map.elevation.reliefHeightKm,
        project.meta.renderMode === "2.5d" ? 1.0 : 0.0,
      );
    }
    return this.renderCurrent();
  }

  setProjectParams(patch: {
    renderMode?: "2d" | "2.5d";
    stylePreset?: StylePreset;
    sunAzimuthDeg?: number;
    sunAltitudeDeg?: number;
    exaggeration?: number;
    reliefHeightKm?: number;
    shadowSoftness?: number;
    ambientOcclusion?: number;
    showCollisions?: boolean;
    showSafeZone?: boolean;
  }): void {
    if (!this.project) return;
    if (patch.renderMode) this.project.meta.renderMode = patch.renderMode;
    if (patch.stylePreset) this.project.map.stylePreset = patch.stylePreset;
    if (patch.sunAzimuthDeg !== undefined) this.project.map.lighting.sunAzimuthDeg = patch.sunAzimuthDeg;
    if (patch.sunAltitudeDeg !== undefined) this.project.map.lighting.sunAltitudeDeg = patch.sunAltitudeDeg;
    if (patch.exaggeration !== undefined) this.project.map.elevation.exaggeration = patch.exaggeration;
    if (patch.reliefHeightKm !== undefined) this.project.map.elevation.reliefHeightKm = patch.reliefHeightKm;
    if (patch.shadowSoftness !== undefined) this.project.map.lighting.shadowSoftness = patch.shadowSoftness;
    if (patch.ambientOcclusion !== undefined) this.project.map.lighting.ambientOcclusion = patch.ambientOcclusion;
    if (patch.showCollisions !== undefined) this.showCollisions = patch.showCollisions;
    if (patch.showSafeZone !== undefined) this.showSafeZone = patch.showSafeZone;

    if (this.terrainShader) {
      this.terrainShader.setLighting(this.project.map.lighting);
      this.terrainShader.setStyle(this.project.map.stylePreset);
      this.terrainShader.setElevationParams(
        this.project.map.elevation.exaggeration,
        this.project.map.elevation.reliefHeightKm,
        this.project.meta.renderMode === "2.5d" ? 1.0 : 0.0,
      );
    }
    this.renderCurrent();
  }

  setActiveAspect(aspect: "16:9" | "9:16"): void {
    this.activeAspect = aspect;
    this.showSafeZone = aspect === "9:16";
    this.renderCurrent();
  }

  setEditorHints(hints: EditorOverlayHints): void {
    this.editorHints = hints;
    this.renderCurrent();
  }

  setInsetData(data: SouthChinaSeaInsetData | null): void {
    this.insetData = data;
    this.renderCurrent();
  }

  setWaterGeo(data: WaterGeoPack | null): void {
    this.waterGeo = data;
    this.renderCurrent();
  }

  setVideoProbeFps(fn: ((file: string, url: string) => Promise<number | undefined>) | null): void {
    this.videoLayer.setProbeFps(fn);
  }

  async preloadProjectMedia(project: MappieProject, urlResolver: VideoUrlResolver = ""): Promise<void> {
    this.videoUrlResolver = urlResolver;
    await Promise.all([
      this.videoLayer.preload(project, urlResolver),
      this.imageLayer.preload(project, urlResolver),
      this.scene3dLayer.preload(project, urlResolver, this.themeOf(project)),
    ]);
    if (typeof Image === "undefined" || project.media.length === 0) {
      this.renderCurrent();
      return;
    }
    const resolveImageUrl = (file: string) => {
      if (typeof urlResolver === "function") return urlResolver(file);
      const prefix = urlResolver.replace(/\/+$/, "");
      return file.startsWith("http") || file.startsWith("/") || file.startsWith("blob:") || file.startsWith("data:") || !prefix
        ? file
        : `${prefix}/${file}`;
    };
    const activeMediaIds = new Set(project.media.map((m) => m.id));
    for (const id of this.mediaImages.keys()) {
      if (!activeMediaIds.has(id)) {
        this.mediaImages.delete(id);
        this.mediaImageUrls.delete(id);
      }
    }
    await Promise.all(
      project.media.map(
        (m) =>
          new Promise<void>((resolve) => {
            const url = resolveImageUrl(m.file);
            const prevImg = this.mediaImages.get(m.id);
            const prevUrl = this.mediaImageUrls.get(m.id);
            if (prevImg && prevUrl === url && prevImg.complete && prevImg.naturalWidth > 0) {
              resolve();
              return;
            }
            const img = new Image();
            img.crossOrigin = "anonymous";
            img.onload = () => {
              this.mediaImages.set(m.id, img);
              this.mediaImageUrls.set(m.id, url);
              resolve();
            };
            img.onerror = () => {
              this.mediaImages.delete(m.id);
              this.mediaImageUrls.delete(m.id);
              resolve();
            };
            img.src = url;
          }),
      ),
    );
    this.renderCurrent();
  }

  setManualCamera(override: ManualCameraOverride | null): void {
    this.manualOverride = override;
    this.renderCurrent();
  }

  getCurrentCameraPose(): ManualCameraOverride {
    return this.getActivePose();
  }

  panByPixels(dx: number, dy: number): void {
    const pose = this.getActivePose();
    const kmPerPx = pose.widthKm / Math.max(1, this.width);
    const lon0 = this.project?.map.projection.lon0 ?? 104;
    const lat0 = this.project?.map.projection.lat0 ?? 35;
    const [cxKm, cyKm] = lonLatToLaeaKm(pose.center[0], pose.center[1], lon0, lat0);
    const nextX = cxKm - dx * kmPerPx;
    const nextY = cyKm + dy * kmPerPx;
    const [lon, lat] = laeaKmToLonLat(nextX, nextY, lon0, lat0);
    this.manualOverride = { center: [lon, lat], widthKm: pose.widthKm, pitchDeg: pose.pitchDeg };
    this.renderCurrent();
  }

  zoomByFactor(factor: number): void {
    const pose = this.getActivePose();
    const widthKm = Math.max(80, Math.min(9000, pose.widthKm * factor));
    this.manualOverride = { center: pose.center, widthKm, pitchDeg: pose.pitchDeg };
    this.renderCurrent();
  }

  screenToLonLat(sx: number, sy: number): [number, number] | null {
    if (!this.project) return null;
    const ndcX = (sx / Math.max(1, this.width)) * 2 - 1;
    const ndcY = -(sy / Math.max(1, this.height)) * 2 + 1;
    this.raycaster.setFromCamera(new Vector2(ndcX, ndcY), this.lastActiveCam);
    const hit = new Vector3();
    const ok = this.raycaster.ray.intersectPlane(this.groundPlane, hit);
    if (!ok) return null;
    const { lon0, lat0 } = this.project.map.projection;
    return laeaKmToLonLat(hit.x, -hit.z, lon0, lat0);
  }

  hitTestTerritoryAtScreen(sx: number, sy: number): TerritoryHitResult | null {
    if (!this.project) return null;
    const lonLat = this.screenToLonLat(sx, sy);
    if (!lonLat) return null;
    const { lon0, lat0 } = this.project.map.projection;
    const [xKm, yKm] = lonLatToLaeaKm(lonLat[0], lonLat[1], lon0, lat0);
    return this.territoryLayer.hitTestLaea(xKm, yKm);
  }

  hasFont(family: string): boolean {
    return isFontAvailable(this.overlayCtx, family);
  }

  /** Clip start / end in scene seconds, with beat and keyword anchors resolved. */
  resolveClipRange(timed: TimedScene, clip: { from: TimeAnchor; to: TimeAnchor }): { from: number; to: number } {
    return { from: this.anchorSec(timed, clip.from), to: this.anchorSec(timed, clip.to) };
  }

  /** Topmost text clip under a screen point in the current frame. */
  hitTestTextClip(sx: number, sy: number): string | null {
    const pad = 6;
    const hits = this.lastLayoutElements.filter(
      (el) =>
        el.kind === "text-clip" &&
        sx >= el.x - pad && sx <= el.x + el.width + pad &&
        sy >= el.y - pad && sy <= el.y + el.height + pad,
    );
    return hits.sort((a, b) => (b.drawOrder ?? 0) - (a.drawOrder ?? 0))[0]?.id ?? null;
  }

  hitTestEntityAtScreen(sx: number, sy: number): EntityHitResult | null {
    for (const h of this.lastRouteHandles) {
      if (Math.hypot(sx - h.sx, sy - h.sy) <= 14) {
        return { kind: "route-waypoint", routeId: h.routeId, waypointIndex: h.waypointIndex };
      }
    }

    for (const [placeId, [px, py]] of Object.entries(this.lastPlaceScreenPos)) {
      if (Math.hypot(sx - px, sy - py) <= 14) {
        return { kind: "place", placeId };
      }
    }

    for (const box of this.lastLabelBoxes) {
      if (sx >= box.x - 4 && sx <= box.x + box.width + 4 && sy >= box.y - 3 && sy <= box.y + box.height + 3) {
        if (box.id.startsWith("place:")) {
          return { kind: "place", placeId: box.id.slice("place:".length) };
        }
      }
    }

    for (const poly of this.lastRouteScreenPolys) {
      for (let i = 0; i < poly.points.length - 1; i++) {
        const a = poly.points[i]!;
        const b = poly.points[i + 1]!;
        if (distPointToSegment(sx, sy, a[0], a[1], b[0], b[1]) <= 10) {
          return { kind: "route", routeId: poly.routeId };
        }
      }
    }

    return null;
  }

  computeAutoAvoidOffsets(): Record<string, LabelOffset> {
    const solved = solveAutoAvoidLabelDirections(this.lastLabelAnchors, [], this.lastLabelGapPx, 2);
    const result: Record<string, LabelOffset> = {};
    for (const [anchorId, dir] of Object.entries(solved)) {
      const placeId = anchorId.startsWith("place:") ? anchorId.slice("place:".length) : anchorId;
      result[placeId] = dir;
    }
    return result;
  }

  getTerritoryRegions(): ReadonlyArray<{ regionId: string; name: string; initialOwner: string }> {
    return this.territoryLayer.getRegions();
  }

  getRegionName(regionId: string): string {
    return this.territoryLayer.getRegionName(regionId);
  }

  /** Scene-local seconds of `anchor` with beat-grid + word-timestamp context. */
  private anchorSec(timed: TimedScene, anchor: TimeAnchor): number {
    return this.project ? resolveSceneAnchorSec(this.project, timed, anchor) : 0;
  }

  private anchorCtx(timed: TimedScene): AnchorContext {
    return this.project ? anchorContextFor(this.project, timed) : {};
  }

  private getActiveCameraTrack(scene: MappieProject["scenes"][number]) {
    const sourceAspect = this.project?.portraitLayout ? "16:9" : this.activeAspect;
    if (sourceAspect === "9:16" && scene.camera916 && scene.camera916.length > 0) {
      return scene.camera916;
    }
    if (scene.mapKit?.shots && scene.mapKit.shots.length > 0 && this.project && this.timeline) {
      const cacheKey = `${this.project.meta.id}:${scene.id}:${sourceAspect}`;
      const cached = this.semanticCameraCache.get(cacheKey);
      if (cached) return cached;
      const idx = this.timeline.scenes.findIndex((s) => s.scene.id === scene.id);
      const timed = idx >= 0 ? this.timeline.scenes[idx] : undefined;
      const prevTimed = idx > 0 ? this.timeline.scenes[idx - 1] : undefined;
      let prevEndCam: { center: [number, number]; widthKm: number } | null = null;
      if (prevTimed) {
        const prevTrack = this.getActiveCameraTrack(prevTimed.scene);
        const lastKf = prevTrack[prevTrack.length - 1];
        if (lastKf) prevEndCam = { center: lastKf.center, widthKm: lastKf.widthKm };
      }
      const resolved = resolveSemanticMapCameraKeyframes(
        this.project,
        scene,
        timed?.durationSec ?? Math.max(1, scene.leadSec + scene.voice.durationSec + scene.tailSec),
        prevEndCam,
        sourceAspect === "9:16" ? 9 / 16 : 16 / 9,
      );
      if (resolved && resolved.length > 0) {
        this.semanticCameraCache.set(cacheKey, resolved);
        return resolved;
      }
    }
    return scene.camera;
  }

  private getActivePose(): ManualCameraOverride {
    if (this.manualOverride) return this.manualOverride;
    if (!this.project || !this.timeline) {
      return { center: [104, 35], widthKm: 3600, pitchDeg: 0 };
    }
    const timed = findSceneAtTime(this.timeline, this.currentTimeSec);
    const localSec = Math.max(0, this.currentTimeSec - timed.startSec);
    const track = this.getActiveCameraTrack(timed.scene);
    const kfs = track.map((k) => ({
      atSec: this.anchorSec(timed, k.at),
      center: k.center,
      widthKm: k.widthKm,
      pitchDeg: k.pitchDeg,
      bearingDeg: k.bearingDeg,
      ease: k.ease,
    }));
    const p = interpolateCameraKeyframes(kfs, localSec);
    return {
      center: p.center,
      widthKm: p.widthKm,
      pitchDeg: this.project.meta.renderMode === "2.5d" ? Math.max(36, p.pitchDeg) : p.pitchDeg,
    };
  }

  private sampleElevKm(lon: number, lat: number): number {
    if (!this.elevGrid || !this.project) return 0;
    const [xKm, yKm] = lonLatToLaeaKm(lon, lat, this.project.map.projection.lon0, this.project.map.projection.lat0);
    const u = (xKm - this.elevGrid.boundsKm.minX) / Math.max(1, this.elevGrid.boundsKm.maxX - this.elevGrid.boundsKm.minX);
    const v = (yKm - this.elevGrid.boundsKm.minY) / Math.max(1, this.elevGrid.boundsKm.maxY - this.elevGrid.boundsKm.minY);
    if (u < 0 || u > 1 || v < 0 || v > 1) return 0;
    const col = Math.min(this.elevGrid.width - 1, Math.max(0, Math.round(u * (this.elevGrid.width - 1))));
    const row = Math.min(this.elevGrid.height - 1, Math.max(0, Math.round(v * (this.elevGrid.height - 1))));
    const h = this.elevGrid.meters[row * this.elevGrid.width + col] ?? 0;
    const norm = Math.max(0, Math.min(1.35, h / 6500));
    return norm * this.project.map.elevation.reliefHeightKm;
  }

  renderAt(timeSec: number): EngineStatus {
    this.currentTimeSec = Math.max(0, timeSec);
    return this.renderCurrent();
  }

  renderCurrent(): EngineStatus {
    const t0 = performance.now();
    const pose = this.getActivePose();

    if (!this.renderer || !this.project || !this.timeline) {
      return {
        backend: this.backend,
        elevationSource: this.elevGrid?.sourceStatus ?? "offline-fallback",
        tileCount: this.elevGrid?.tileCount ?? 0,
        widthKm: pose.widthKm,
        center: pose.center,
        pitchDeg: pose.pitchDeg,
        collisionCount: 0,
        renderMs: 0,
      };
    }

    const portraitOnly = this.activeAspect === "9:16" && !!(this.project.portraitLayout || this.editorHints.embedLandscape);
    const companion = !this.exportSizeLock && this.activeAspect === "16:9" && this.width >= this.height
      ? this.portraitPreview : null;
    // Render a landscape source at the strip resolution. Keep the actual destination canvas
    // and viewport dimensions unchanged for captures, resize observers and FFmpeg readback.
    const sourceW = portraitOnly ? Math.max(640, this.width) : this.width;
    const sourceH = portraitOnly ? Math.round(sourceW * 9 / 16) : this.height;
    const ctx = portraitOnly ? this.landscapeContext(sourceW, sourceH) : this.overlayCtx;
    let cleanLayer: CanvasRenderingContext2D | undefined;
    const beforeCaption = companion ? () => {
      const clean = this.landscapeContext(sourceW, sourceH);
      clean.clearRect(0, 0, sourceW, sourceH);
      clean.drawImage(ctx.canvas, 0, 0);
      cleanLayer = clean;
    } : undefined;
    const timed = findSceneAtTime(this.timeline, this.currentTimeSec);
    const localSec = Math.max(0, this.currentTimeSec - timed.startSec);
    const { lon0, lat0 } = this.project.map.projection;
    const [camX, camY] = lonLatToLaeaKm(pose.center[0], pose.center[1], lon0, lat0);
    const aspect = sourceW / Math.max(1, sourceH);
    const halfW = pose.widthKm * 0.5;
    const halfH = halfW / aspect;

    const isTilted = pose.pitchDeg > 1 || this.project.meta.renderMode === "2.5d";
    this.territoryLayer.group.visible = !isTilted;
    let activeCam: OrthographicCamera | PerspectiveCamera;

    if (!isTilted) {
      this.orthoCam.left = -halfW;
      this.orthoCam.right = halfW;
      this.orthoCam.top = halfH;
      this.orthoCam.bottom = -halfH;
      this.orthoCam.position.set(camX, 1500, -camY);
      this.orthoCam.lookAt(camX, 0, -camY);
      this.orthoCam.updateProjectionMatrix();
      this.orthoCam.updateMatrixWorld();
      activeCam = this.orthoCam;
    } else {
      const pitchRad = (Math.max(24, pose.pitchDeg || 40) * Math.PI) / 180;
      const fovRad = (this.perspCam.fov * Math.PI) / 180;
      const dist = halfH / Math.tan(fovRad * 0.5);
      const yEye = Math.sin(pitchRad) * dist;
      const zBack = Math.cos(pitchRad) * dist;
      this.perspCam.aspect = aspect;
      this.perspCam.position.set(camX, yEye, -camY + zBack);
      this.perspCam.lookAt(camX, 0, -camY);
      this.perspCam.updateProjectionMatrix();
      this.perspCam.updateMatrixWorld();
      activeCam = this.perspCam;
    }
    this.lastActiveCam = activeCam;

    // Update animated territory faction colors (with smooth radial ripple / fade transitions)
    const regionColors: Record<string, TerritoryColorTarget> = {};
    for (const entry of this.territoryLayer.getRegions()) {
      const faction = this.project.factions[entry.initialOwner];
      if (faction) {
        regionColors[entry.regionId] = {
          owner: entry.initialOwner,
          hex: faction.fill,
          opacity: territoryFillOpacity(entry.initialOwner, faction, false),
          hatchHex: territoryHatchColor(faction),
          progress: 1.0,
        };
      }
    }
    for (let sIdx = 0; sIdx <= timed.index; sIdx++) {
      const ts = this.timeline.scenes[sIdx]!;
      for (const tc of ts.scene.territoryChanges) {
        const startLocal = this.anchorSec(ts, tc.at);
        const absStart = ts.startSec + startLocal;
        if (this.currentTimeSec >= absStart) {
          const faction = this.project.factions[tc.toFaction];
          if (faction) {
            const prev = regionColors[tc.regionId];
            const nextOpacity = territoryFillOpacity(tc.toFaction, faction, true);
            const hatchHex = territoryHatchColor(faction);
            const dur = Math.max(0.01, tc.durationSec ?? 0.7);
            const progress = Math.max(0, Math.min(1, (this.currentTimeSec - absStart) / dur));
            regionColors[tc.regionId] = {
              owner: tc.toFaction,
              hex: faction.fill,
              opacity: nextOpacity,
              hatchHex,
              prevHatchHex: prev ? (prev.hatchHex ?? null) : hatchHex,
              prevHex: prev?.hex ?? faction.fill,
              prevOpacity: prev?.opacity ?? nextOpacity,
              progress,
              mode: tc.mode,
            };
          }
        }
      }
    }
    this.territoryLayer.updateColors(regionColors);
    this.territoryLayer.updateBorders(this.project.map.borders, regionColors);
    this.territoryLayer.setBlend(this.project.map.territoryBlend);
    this.territoryLayer.setHatchScale((Math.max(sourceW, sourceH * 0.85) / 1920) * this.dpr);

    // Render 3D terrain + territories only when map layer is enabled
    if (this.project.map.enabled !== false) {
      this.renderer.render(this.threeScene, activeCam);
    }

    // Evaluate active routes & caption for 2D overlay
    const activeRoutes: ActiveRouteState[] = [];
    // Routes of earlier scenes that persist (`until`) or are still fading out
    for (let sIdx = 0; sIdx < timed.index && !timed.scene.background; sIdx++) {
      const ts = this.timeline.scenes[sIdx]!;
      for (const ev of ts.scene.routeEvents) {
        if (!ev.until && !ev.fadeOutSec) continue;
        const route = this.project.routes.find((r) => r.id === ev.routeId);
        if (!route || timed.scene.routeEvents.some((e) => e.routeId === ev.routeId)) continue;
        const last = this.timeline.scenes[Math.max(sIdx, this.timeline.scenes.findIndex((t) => t.scene.id === ev.until))]!;
        const over = this.currentTimeSec - (last.startSec + last.durationSec);
        const opacity = over <= 0 ? 1 : ev.fadeOutSec ? 1 - over / ev.fadeOutSec : 0;
        if (opacity > 0) activeRoutes.push({ route, progress: 1, opacity });
      }
    }
    for (const ev of timed.scene.routeEvents) {
      const route = this.project.routes.find((r) => r.id === ev.routeId);
      if (!route) continue;
      const tFrom = this.anchorSec(timed, ev.from);
      const tTo = this.anchorSec(timed, ev.to);
      if (localSec < tFrom) continue;
      const span = Math.max(0.05, tTo - tFrom);
      const progress = routeEase(ev.ease, (localSec - tFrom) / span);
      activeRoutes.push({ route, progress });
    }

    const voiceRelSec = localSec - timed.scene.leadSec;
    let activeCaption: string | null = null;
    let activeCaptionCue: CaptionCue | null = null;
    if (voiceRelSec >= 0 && voiceRelSec <= timed.scene.voice.durationSec) {
      const cue = timed.scene.voice.captions.find((c) => voiceRelSec >= c.start && voiceRelSec <= c.end);
      activeCaption = cue?.text ?? null;
      activeCaptionCue = cue ?? null;
    }

    const projVec = new Vector3();
    const laeaToScreen = (xKm: number, yKm: number, elevKm = 0): [number, number, boolean] => {
      projVec.set(xKm, elevKm, -yKm).project(activeCam);
      const sx = (projVec.x * 0.5 + 0.5) * sourceW;
      const sy = (-projVec.y * 0.5 + 0.5) * sourceH;
      return [sx, sy, projVec.z >= -1 && projVec.z <= 1];
    };

    // Evaluate active PiP historical photos
    const activePips: ActivePipState[] = [];
    for (const pipEv of timed.scene.pip) {
      const mediaItem = this.project.media.find((m) => m.id === pipEv.mediaId);
      const image = this.mediaImages.get(pipEv.mediaId);
      if (!mediaItem || !image) continue;
      const tFrom = this.anchorSec(timed, pipEv.from);
      const tTo = this.anchorSec(timed, pipEv.to);
      if (localSec < tFrom || localSec > tTo) continue;
      const span = Math.max(0.1, tTo - tFrom);
      const progress = Math.max(0, Math.min(1, (localSec - tFrom) / span));
      const fadeSec = Math.min(0.35, span * 0.2);
      const fadeIn = Math.min(1, (localSec - tFrom) / fadeSec);
      const fadeOut = Math.min(1, (tTo - localSec) / fadeSec);
      activePips.push({
        mediaId: pipEv.mediaId,
        image,
        caption: mediaItem.caption,
        position: pipEv.position,
        progress,
        opacity: Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut))),
      });
    }

    // Evaluate active MotionGraphicsLayer cards & VideoLayer clips
    const activeMotionCards: ActiveMotionCard[] = [];
    for (const mc of timed.scene.motionCards ?? []) {
      const tFrom = this.anchorSec(timed, mc.from);
      const tTo = this.anchorSec(timed, mc.to);
      const touchesEnd = tTo >= timed.durationSec - 0.01;
      // Hard-cut exits are end-exclusive so back-to-back cut cards never share a frame.
      const endExclusive = cardEndsWithHardCut(mc) && !touchesEnd;
      if (localSec < tFrom || (endExclusive ? localSec >= tTo : localSec > tTo)) continue;
      const span = Math.max(0.1, tTo - tFrom);
      const elapsed = Math.max(0, localSec - tFrom);
      const tempo = mc.tempo ?? 1;
      const progress = Math.max(0, Math.min(1, (localSec - tFrom) / span));
      const pose = evaluateCardTransitionPose(
        mc,
        elapsed,
        Math.max(0, tTo - localSec),
        span,
        tFrom <= 0.01,
        touchesEnd,
        sourceW,
        sourceH,
      );
      const itemStartsSec =
        mc.template === "kinetic-type" && mc.items.some((it) => it.at)
          ? mc.items.map((it) => (it.at ? this.anchorSec(timed, it.at) - tFrom : null))
          : undefined;
      activeMotionCards.push({
        card: mc,
        progress: Math.min(1, progress * tempo),
        opacity: pose.opacity,
        elapsedSec: elapsed * tempo,
        durationSec: span,
        realElapsedSec: elapsed,
        tempo,
        ...(isIdentityPose(pose) ? {} : { transition: pose }),
        ...(itemStartsSec ? { itemStartsSec } : {}),
      });
    }

    const activeIconStickers: ActiveIconSticker[] = [];
    for (const st of timed.scene.iconStickers ?? []) {
      const tFrom = this.anchorSec(timed, st.from);
      const tTo = this.anchorSec(timed, st.to);
      if (localSec < tFrom || localSec > tTo) continue;
      const span = Math.max(0.1, tTo - tFrom);
      const progress = Math.max(0, Math.min(1, (localSec - tFrom) / span));
      const fadeSec = Math.min(0.25, span * 0.2);
      const fadeIn = tFrom <= 0.01 ? 1 : Math.min(1, (localSec - tFrom) / fadeSec);
      const fadeOut = tTo >= timed.durationSec - 0.01 ? 1 : Math.min(1, (tTo - localSec) / fadeSec);
      activeIconStickers.push({
        sticker: st,
        progress,
        opacity: Math.max(0, Math.min(1, Math.min(fadeIn, fadeOut))),
        elapsedSec: Math.max(0, localSec - tFrom),
        durationSec: span,
      });
    }

    const activeVideoClips = this.computeActiveVideoClips(timed, localSec);
    const activeScene3DClips: ActiveScene3DClip[] = this.computeActiveClips(timed, localSec, timed.scene.scene3dClips);
    const activeImageClips: ActiveImageClip[] = this.computeActiveClips(timed, localSec, timed.scene.imageClips);
    const activeTextClips: ActiveTextClip[] = this.computeActiveClips(timed, localSec, timed.scene.textClips);
    const activeTheme = this.themeOf(this.project);

    const mergedEffects = filterEffectsAtProjectTime(
      [...(this.project.effects ?? []), ...(timed.scene.effects ?? [])],
      this.currentTimeSec,
    );
    const effectAnchorSec = (anchor: EffectAnchor) =>
      "abs" in anchor ? anchor.abs - timed.startSec : this.anchorSec(timed, anchor);
    // Frame-level focus effects (magnifier / focus-zoom) sample the full composite, so content is
    // drawn first, lenses applied, and only then letterbox + captions ("chrome") on top.
    const activeFocus = collectActiveFocusEffects(mergedEffects, localSec, timed.durationSec, effectAnchorSec);
    const deferChrome = activeFocus.length > 0;
    // Screen-space annotations (keystroke badges) must stay put while the frame zooms/magnifies.
    const screenSpaceCards = deferChrome
      ? activeMotionCards.filter((c) => SCREEN_SPACE_TEMPLATES.has(c.card.template))
      : [];
    const contentCards = deferChrome
      ? activeMotionCards.filter((c) => !SCREEN_SPACE_TEMPLATES.has(c.card.template))
      : activeMotionCards;

    const linkedId = this.project.map.inset.linkedRegionId ?? "zl";
    const insetColors = {
      chinaHex: regionColors[linkedId]?.hex ?? this.project.factions["qg"]?.fill ?? "#b9ae99",
      twHex: regionColors["tw"]?.hex ?? this.project.factions["jpl"]?.fill ?? "#d9508a",
    };

    const sceneIdx = this.timeline.scenes.findIndex((s) => s.scene.id === timed.scene.id);
    const prevScene = sceneIdx > 0 ? this.timeline.scenes[sceneIdx - 1]?.scene ?? null : null;

    const tactics = evaluateMapTactics(this.timeline, this.currentTimeSec, timed.index, (ts, anchor) =>
      this.anchorSec(ts, anchor),
    );
    if (timed.scene.background) {
      // An opaque scene background hides the map: nothing lingers on top of it from earlier scenes.
      tactics.marks = tactics.marks.filter((m) => m.inCurrentScene);
      tactics.areas = tactics.areas.filter((m) => m.inCurrentScene);
      tactics.equipment = tactics.equipment.filter((m) => m.inCurrentScene);
    }
    const territoryFactionsInView =
      this.territoryLayer.hasRegions && !isTilted
        ? this.territoryLayer.factionsInView([camX - halfW, camY - halfH, camX + halfW, camY + halfH], regionColors)
        : null;

    const ovRes = renderOverlay2D(
      ctx,
      sourceW,
      sourceH,
      {
        tactics,
        territoryFactionsInView,
        project: this.project,
        scene: timed.scene,
        prevScene,
        sceneDurSec: timed.durationSec,
        localSec,
        timeSec: this.currentTimeSec,
        widthKm: pose.widthKm,
        activeRoutes,
        activePips,
        activeVideoClips,
        activeScene3DClips,
        activeImageClips,
        activeTextClips,
        onDrawVideoClip: (clip) =>
          this.videoLayer.drawSingleClip(ctx, sourceW, sourceH, clip, activeTheme),
        onDrawScene3DClip: (clip) =>
          this.scene3dLayer.drawSingleClip(ctx, sourceW, sourceH, clip, activeTheme),
        onDrawImageClip: (clip) =>
          this.imageLayer.drawSingleClip(ctx, sourceW, sourceH, clip, activeTheme),
        onDrawVideoClips: (clips) =>
          this.videoLayer.drawClips(ctx, sourceW, sourceH, clips, activeTheme),
        activeMotionCards: contentCards,
        activeIconStickers,
        insetData: this.insetData,
        waterGeo: this.waterGeo,
        insetColors,
        activeCaption: portraitOnly ? null : activeCaption,
        beforeCaption,
        activeCaptionCue,
        voiceRelSec,
        showCollisions: this.showCollisions,
        showSafeZone: this.showSafeZone,
        activeCameraKeyframes: this.getActiveCameraTrack(timed.scene),
        editorHints: this.editorHints,
        theme: activeTheme,
        customMotionRegistry: this.customMotionRegistry,
        deferChrome,
      },
      laeaToScreen,
      (lon, lat) => this.sampleElevKm(lon, lat),
    );

    if (deferChrome) {
      const scratch = this.compositeToScratch(ctx.canvas);
      if (scratch) {
        renderFocusEffects(ctx, sourceW, sourceH, activeFocus, scratch, activeTheme);
      }
    }

    if (mergedEffects.length > 0) {
      renderPostEffects(ctx, sourceW, sourceH, mergedEffects, this.currentTimeSec);
      if (cleanLayer) renderPostEffects(cleanLayer, sourceW, sourceH, mergedEffects, this.currentTimeSec);
    }

    if (deferChrome) {
      let nextOrder = ovRes.elements.reduce((m, el) => Math.max(m, (el.drawOrder ?? -1) + 1), 0);
      if (screenSpaceCards.length > 0) {
        const w = sourceW;
        const h = sourceH;
        const letterboxBarH = mergedEffects.length > 0 ? computeLetterboxBarHeight(w, h, mergedEffects) : 0;
        for (const cb of renderMotionGraphicsLayer(
          ctx,
          w,
          h,
          screenSpaceCards,
          activeTheme,
          this.customMotionRegistry,
          letterboxBarH,
        )) {
          ovRes.elements.push({
            id: cb.id,
            kind: "motion-card",
            label: cb.title,
            template: cb.template,
            anchor: cb.anchor,
            x: Math.round(cb.x),
            y: Math.round(cb.y),
            width: Math.round(cb.width),
            height: Math.round(cb.height),
            normBox: [
              Number((cb.x / w).toFixed(4)),
              Number((cb.y / h).toFixed(4)),
              Number((cb.width / w).toFixed(4)),
              Number((cb.height / h).toFixed(4)),
            ],
            opacity: Number(cb.opacity.toFixed(3)),
            zIndex: 90,
            drawOrder: nextOrder++,
            ...(cb.warning ? { warning: cb.warning } : {}),
          });
        }
      }
      const capEl = renderOverlayChrome(
        ctx,
        sourceW,
        sourceH,
        {
          project: this.project,
          scene: timed.scene,
          activeCaption: portraitOnly ? null : activeCaption,
          beforeCaption,
          activeCaptionCue,
          voiceRelSec,
          theme: activeTheme,
          timeSec: this.currentTimeSec,
          localSec,
        },
        mergedEffects,
      );
      if (capEl) ovRes.elements.push({ ...capEl, zIndex: capEl.zIndex ?? 100, drawOrder: nextOrder++ });
    }

    // Scene boundary transitions (outgoing at end of current scene, incoming at start after previous scene)
    let activeTrans: { asset: string; phase: "in" | "out"; progress: number } | null = null;
    const prevTimed = timed.index > 0 ? this.timeline.scenes[timed.index - 1] : undefined;
    const prevTransition = prevTimed?.scene.transitionOut;
    if (prevTransition && prevTransition.durationSec > 0.01) {
      const halfIn = Math.min(prevTransition.durationSec * 0.5, timed.durationSec * 0.45);
      if (halfIn > 0.01 && localSec <= halfIn) {
        const progress = localSec / halfIn;
        activeTrans = { asset: prevTransition.asset, phase: "in", progress: Number(progress.toFixed(3)) };
        this.drawSceneTransition(prevTransition, "in", progress, activeTheme, ctx);
        if (cleanLayer) this.drawSceneTransition(prevTransition, "in", progress, activeTheme, cleanLayer);
      }
    }

    const outTransition = timed.scene.transitionOut;
    if (outTransition && outTransition.durationSec > 0.01 && timed.index < this.timeline.scenes.length - 1) {
      const halfOut = Math.min(outTransition.durationSec * 0.5, timed.durationSec * 0.45);
      const remain = timed.durationSec - localSec;
      if (halfOut > 0.01 && remain <= halfOut) {
        const progress = 1 - remain / halfOut;
        activeTrans = { asset: outTransition.asset, phase: "out", progress: Number(progress.toFixed(3)) };
        this.drawSceneTransition(outTransition, "out", progress, activeTheme, ctx);
        if (cleanLayer) this.drawSceneTransition(outTransition, "out", progress, activeTheme, cleanLayer);
      }
    }
    // Beat flashes sit on top of everything (captions and transitions included).
    const activeFlashes = collectActiveFlashes(mergedEffects, localSec, timed.durationSec, effectAnchorSec);
    if (activeFlashes.length > 0) {
      renderFlashes(ctx, sourceW, sourceH, activeFlashes, activeTheme.accent);
      if (cleanLayer) renderFlashes(cleanLayer, sourceW, sourceH, activeFlashes, activeTheme.accent);
    }

    const portrait = portraitOnly ? this.overlayCtx : companion?.getContext("2d");
    if (portrait) {
      const layout = drawPortraitFrame(portrait, {
        project: this.project, scene: timed.scene, cue: activeCaptionCue, theme: activeTheme,
        base: this.project.map.enabled ? this.renderer.domElement : null,
        overlay: (cleanLayer ?? ctx).canvas,
        elements: portraitOnly ? ovRes.elements : undefined,
      });
      if (portraitOnly) ovRes.elements = layout;
      const guides = portraitOnly ? this.showSafeZone && this.editorHints.showSafeZone !== false
        : this.editorHints.showSafeZone === true;
      if (guides) drawSafeZoneGuides(portrait, portrait.canvas.width, portrait.canvas.height, this.project.meta.safeArea);
    }
    this.lastActiveTransition = activeTrans;
    this.lastCollisions = ovRes.collisions;
    this.lastLayoutElements = ovRes.elements;
    this.lastMapWarnings = ovRes.mapWarnings;
    this.lastLabelAnchors = ovRes.labelAnchors;
    this.lastLabelBoxes = ovRes.labelBoxes;
    this.lastLabelGapPx = ovRes.labelGapPx;
    this.lastPlaceScreenPos = ovRes.placeScreenPos;
    this.lastRouteHandles = ovRes.routeHandleScreenPos;
    this.lastRouteScreenPolys = ovRes.activeRouteScreenPolys;

    this.lastRenderMs = performance.now() - t0;
    return this.getStatus();
  }

  getStatus(): EngineStatus {
    const pose = this.getActivePose();
    return {
      backend: this.backend,
      elevationSource: this.elevGrid?.sourceStatus ?? "offline-fallback",
      tileCount: this.elevGrid?.tileCount ?? 0,
      widthKm: pose.widthKm,
      center: pose.center,
      pitchDeg: pose.pitchDeg,
      collisionCount: this.lastCollisions.length,
      renderMs: Number(this.lastRenderMs.toFixed(2)),
    };
  }

  setOverlayVisible(visible: boolean): void {
    this.overlayVisible = visible;
    this.overlayCanvas.style.display = visible ? "block" : "none";
  }

  private computeActiveVideoClips(timed: TimedScene, localSec: number): ActiveVideoClip[] {
    const activeVideoClips: ActiveVideoClip[] = [];
    for (const vc of timed.scene.videoClips ?? []) {
      const tFrom = this.anchorSec(timed, vc.from);
      const tTo = this.anchorSec(timed, vc.to);
      const atSceneEnd = tTo >= timed.durationSec - 0.001;
      if (localSec < tFrom || (atSceneEnd ? localSec > tTo : localSec >= tTo)) continue;
      const span = Math.max(0.1, tTo - tFrom);
      const elapsed = localSec - tFrom;
      const progress = Math.max(0, Math.min(1, elapsed / span));
      const anchorCtx = this.anchorCtx(timed);
      const { fadeInSec, fadeOutSec } = resolveMediaFades({
        durationSec: span,
        clipStartSec: tFrom,
        anchorCtx,
        isFullscreen: vc.layout === "fullscreen" && !vc.rect,
        rect: vc.rect,
        fadeSec: vc.fadeSec,
      });
      const fadeIn = fadeInSec > 0.001 ? elapsed / fadeInSec : 1;
      const fadeOut = fadeOutSec > 0.001 ? (tTo - localSec) / fadeOutSec : 1;
      const opacity = Math.max(0, Math.min(1, fadeIn, fadeOut));
      activeVideoClips.push({
        clip: vc,
        sceneId: timed.scene.id,
        mediaTimeSec: getClipMediaTimeSec(vc, elapsed, tTo - tFrom, {
          clipGlobalStartSec: timed.startSec + tFrom,
          beats: this.project?.audio?.beatGrid?.beats,
        }),
        progress,
        opacity,
        elapsedSec: elapsed,
        durationSec: span,
        clipStartSec: tFrom,
        sceneDurationSec: timed.durationSec,
        captions: timed.scene.voice.captions,
        leadSec: timed.scene.leadSec,
        anchorCtx,
      });
    }
    return activeVideoClips;
  }

  private computeActiveClips<T extends { from: TimeAnchor; to: TimeAnchor }>(
    timed: TimedScene,
    localSec: number,
    clips: readonly T[] = [],
  ) {
    const active = [];
    for (const clip of clips) {
      const tFrom = this.anchorSec(timed, clip.from);
      const tTo = this.anchorSec(timed, clip.to);
      const atSceneEnd = tTo >= timed.durationSec - 0.001;
      if (localSec < tFrom || (atSceneEnd ? localSec > tTo : localSec >= tTo)) continue;
      const span = Math.max(0.1, tTo - tFrom);
      active.push({
        clip,
        elapsedSec: Math.max(0, localSec - tFrom),
        durationSec: span,
        clipStartSec: tFrom,
        sceneDurationSec: timed.durationSec,
        captions: timed.scene.voice.captions,
        leadSec: timed.scene.leadSec,
        anchorCtx: this.anchorCtx(timed),
      });
    }
    return active;
  }

  syncVideoPlayback(playing: boolean, speedMultiplier = 1, masterVolume = 1): void {
    if (!playing || !this.project || !this.timeline) {
      this.videoLayer.syncPlayback([], false, speedMultiplier, masterVolume);
      return;
    }
    const timed = findSceneAtTime(this.timeline, this.currentTimeSec);
    const localSec = Math.max(0, this.currentTimeSec - timed.startSec);
    const active = this.computeActiveVideoClips(timed, localSec);
    this.videoLayer.syncPlayback(active, true, speedMultiplier, masterVolume);
  }

  /** Source files whose video element failed to open (their clips draw a placeholder). */
  getFailedVideoFiles(): string[] {
    return this.project ? this.videoLayer.getFailedFiles(this.project) : [];
  }

  async prepareVideosForTime(timeSec: number, opts: { recover?: boolean } = {}): Promise<void> {
    if (!this.project || !this.timeline) return;
    const clamped = Math.max(0, Math.min(this.timeline.totalDurationSec, timeSec));
    const timed = findSceneAtTime(this.timeline, clamped);
    const localSec = Math.max(0, clamped - timed.startSec);
    const active = this.computeActiveVideoClips(timed, localSec);
    await this.videoLayer.seekActiveVideos(active, undefined, opts);
  }

  /**
   * Capture a clean multi-aspect cover PNG without editor hints, safe-zone overlays, or collision red boxes.
   */
  /**
   * Render a clean frame at `timeSec` for an external AI Agent, optionally overlaying a review
   * `regionBox` ([x, y, w, h] normalized) so multimodal models see exact director pinpoints.
   */
  captureFrameForAgent(
    timeSec: number,
    opts?: {
      aspect?: "16:9" | "9:16";
      width?: number;
      highlightBox?: [number, number, number, number];
      highlightLabel?: string;
      showCollisions?: boolean;
    },
  ): { base64: string; width: number; height: number; collisionCount: number } {
    const prevTime = this.currentTimeSec;
    const prevAspect = this.activeAspect;
    const prevW = this.width;
    const prevH = this.height;
    const prevDpr = this.dpr;
    const prevManual = this.manualOverride;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;
    const prevCols = this.showCollisions;

    const aspect = opts?.aspect ?? prevAspect;
    const reqW = Math.max(320, Math.min(1920, Math.round(opts?.width ?? 1280)));
    const tw = aspect === "9:16" ? Math.round((reqW * 9) / 16) : reqW;
    const th = aspect === "9:16" ? reqW : Math.round((reqW * 9) / 16);

    try {
      this.manualOverride = null;
      this.editorHints = {};
      this.showSafeZone = false;
      this.activeAspect = aspect;
      this.showCollisions = opts?.showCollisions ?? true;
      this.resize(tw, th);
      this.renderAt(timeSec);
      const collisionCount = this.lastCollisions.length;

      this.compositeCtx.clearRect(0, 0, tw, th);
      if (this.renderer && this.project?.map.enabled !== false) {
        this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, tw, th);
      }
      if (this.overlayVisible) {
        this.compositeCtx.drawImage(this.overlayCanvas, 0, 0, tw, th);
      }

      if (opts?.highlightBox) {
        const [nx, ny, nw, nh] = opts.highlightBox;
        const bx = nx * tw;
        const by = ny * th;
        const bw = nw * tw;
        const bh = nh * th;
        const ctx = this.compositeCtx;
        ctx.save();
        ctx.fillStyle = "rgba(255, 77, 79, 0.14)";
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = "#ff4d4f";
        ctx.lineWidth = Math.max(2.5, tw / 360);
        ctx.setLineDash([10, 6]);
        ctx.strokeRect(bx, by, bw, bh);

        const label = opts.highlightLabel ?? "Review Region";
        const fontPx = Math.max(13, Math.round(tw / 64));
        ctx.setLineDash([]);
        ctx.font = `700 ${fontPx}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
        const textW = ctx.measureText(label).width;
        const tagW = textW + 14;
        const tagH = fontPx + 10;
        const tagY = Math.max(4, by - tagH - 4);
        ctx.fillStyle = "#ff4d4f";
        ctx.fillRect(bx, tagY, tagW, tagH);
        ctx.fillStyle = "#ffffff";
        ctx.textBaseline = "middle";
        ctx.fillText(label, bx + 7, tagY + tagH * 0.5);
        ctx.restore();
      }

      const dataUrl = this.compositeCanvas.toDataURL("image/png");
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
      return { base64, width: tw, height: th, collisionCount };
    } finally {
      this.exportSizeLock = false;
      this.dpr = prevDpr;
      this.manualOverride = prevManual;
      this.editorHints = prevHints;
      this.showSafeZone = prevSafe;
      this.showCollisions = prevCols;
      this.activeAspect = prevAspect;
      const restore = this.pendingExternalSize ?? [prevW, prevH];
      this.pendingExternalSize = null;
      this.applyResizeInternal(restore[0], restore[1]);
      this.renderAt(prevTime);
    }
  }

  setCustomMotionLoader(loader: CustomMotionBundleLoader | null): void {
    this.customMotionRegistry.setLoader(loader);
  }

  setOnScene3DMetadataChange(cb?: () => void): void {
    this.scene3dLayer.setOnMetadataChange(cb);
  }

  getScene3DInspection(clip: import("@mappie/schema").Scene3DClip): Scene3DClipInspection {
    return this.scene3dLayer.getClipInspection(clip);
  }

  reloadScene3DClip(clipId: string): void {
    this.scene3dLayer.invalidateClip(clipId);
    if (this.project) {
      void this.scene3dLayer.preload(this.project, this.videoUrlResolver, this.themeOf(this.project));
    }
  }

  async prepareScene3DForTime(timeSec: number): Promise<void> {
    if (!this.project || !this.timeline) return;
    const clamped = Math.max(0, Math.min(this.timeline.totalDurationSec, timeSec));
    const timed = findSceneAtTime(this.timeline, clamped);
    const localSec = Math.max(0, clamped - timed.startSec);
    const active = this.computeActiveClips(timed, localSec, timed.scene.scene3dClips);
    if (active.length === 0) return;
    await this.scene3dLayer.prepareForClips(
      active.map((a) => a.clip),
      this.videoUrlResolver,
      this.themeOf(this.project),
    );
  }

  invalidateCustomMotionAsset(uri: string): void {
    this.customMotionRegistry.invalidateUri(uri);
  }

  async preloadCustomMotionCards(project: MappieProject | null = this.project): Promise<void> {
    if (!project) return;
    await this.customMotionRegistry.preloadForProject(project);
  }

  getPendingCodeMotionApprovals(): PendingCodeMotionApproval[] {
    return this.customMotionRegistry.getPendingCodeApprovals(this.project);
  }

  async prepareCustomMotionCardsForTime(
    timeSec: number,
    width = this.width,
    height = this.height,
  ): Promise<void> {
    if (!this.project || !this.timeline) return;
    const timed = findSceneAtTime(this.timeline, timeSec);
    const localSec = Math.max(0, timeSec - timed.startSec);
    const activeMotionCards: ActiveMotionCard[] = [];
    for (const mc of timed.scene.motionCards ?? []) {
      const tFrom = this.anchorSec(timed, mc.from);
      const tTo = this.anchorSec(timed, mc.to);
      const touchesEnd = tTo >= timed.durationSec - 0.01;
      const endExclusive = cardEndsWithHardCut(mc) && !touchesEnd;
      if (localSec < tFrom || (endExclusive ? localSec >= tTo : localSec > tTo)) continue;
      const span = Math.max(0.1, tTo - tFrom);
      const elapsed = Math.max(0, localSec - tFrom);
      const tempo = mc.tempo ?? 1;
      const progress = Math.max(0, Math.min(1, (localSec - tFrom) / span));
      activeMotionCards.push({
        card: mc,
        progress: Math.min(1, progress * tempo),
        opacity: 1,
        elapsedSec: elapsed * tempo,
        durationSec: span,
        realElapsedSec: elapsed,
        tempo,
      });
    }
    if (activeMotionCards.length === 0) return;
    const embedded = this.project.portraitLayout && height > width;
    const sourceW = embedded ? Math.max(640, width) : width;
    const sourceH = embedded ? Math.round(sourceW * 9 / 16) : height;
    await this.customMotionRegistry.prepareCardsForFrame(
      embedded ? this.landscapeContext(sourceW, sourceH) : this.overlayCtx,
      sourceW,
      sourceH,
      activeMotionCards,
      this.themeOf(this.project),
    );
  }

  async captureFrameForAgentAsync(
    timeSec: number,
    opts?: {
      aspect?: "16:9" | "9:16";
      width?: number;
      highlightBox?: [number, number, number, number];
      highlightLabel?: string;
      showCollisions?: boolean;
    },
  ): Promise<{ base64: string; width: number; height: number; collisionCount: number }> {
    const aspect = opts?.aspect ?? this.activeAspect;
    const reqW = Math.max(320, Math.min(1920, Math.round(opts?.width ?? 1280)));
    const tw = aspect === "9:16" ? Math.round((reqW * 9) / 16) : reqW;
    const th = aspect === "9:16" ? reqW : Math.round((reqW * 9) / 16);
    await this.prepareVideosForTime(timeSec);
    await this.prepareScene3DForTime(timeSec);
    await this.prepareCustomMotionCardsForTime(timeSec, tw, th);
    return this.captureFrameForAgent(timeSec, opts);
  }

  /**
   * Render a 2-column storyboard contact sheet across [startSec, endSec] so multimodal Agents can inspect pacing.
   */
  captureStoryboardStrip(
    startSec: number,
    endSec: number,
    count = 4,
    aspect?: "16:9" | "9:16",
  ): { base64: string; width: number; height: number; timestamps: number[] } {
    const n = Math.max(2, Math.min(12, Math.round(count)));
    const s0 = Math.max(0, startSec);
    const s1 = Math.max(s0 + 0.1, endSec);
    const timestamps = Array.from({ length: n }, (_, i) =>
      Number((s0 + ((s1 - s0) * i) / Math.max(1, n - 1)).toFixed(2)),
    );

    const useAspect = aspect ?? this.activeAspect;
    const cellW = useAspect === "9:16" ? 360 : 640;
    const cellH = useAspect === "9:16" ? 640 : 360;
    const cols = 2;
    const rows = Math.ceil(n / cols);
    const gap = 8;
    const stripW = cols * cellW + (cols + 1) * gap;
    const stripH = rows * cellH + (rows + 1) * gap;

    const stripCanvas = document.createElement("canvas");
    stripCanvas.width = stripW;
    stripCanvas.height = stripH;
    const stripCtx = stripCanvas.getContext("2d");
    if (!stripCtx) {
      throw new Error("2D context unavailable for storyboard strip");
    }
    stripCtx.fillStyle = "#0b1017";
    stripCtx.fillRect(0, 0, stripW, stripH);

    const prevTime = this.currentTimeSec;
    const prevAspect = this.activeAspect;
    const prevW = this.width;
    const prevH = this.height;
    const prevDpr = this.dpr;
    const prevManual = this.manualOverride;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;
    const prevCols = this.showCollisions;

    try {
      this.manualOverride = null;
      this.editorHints = {};
      this.showSafeZone = false;
      this.activeAspect = useAspect;
      this.showCollisions = true;
      this.resize(cellW, cellH);

      for (let i = 0; i < timestamps.length; i++) {
        const t = timestamps[i]!;
        this.renderAt(t);
        this.compositeCtx.clearRect(0, 0, cellW, cellH);
        if (this.renderer && this.project?.map.enabled !== false) {
          this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, cellW, cellH);
        }
        if (this.overlayVisible) {
          this.compositeCtx.drawImage(this.overlayCanvas, 0, 0, cellW, cellH);
        }

        const col = i % cols;
        const row = Math.floor(i / cols);
        const dx = gap + col * (cellW + gap);
        const dy = gap + row * (cellH + gap);
        stripCtx.drawImage(this.compositeCanvas, dx, dy, cellW, cellH);

        const mins = Math.floor(t / 60);
        const rem = (t - mins * 60).toFixed(1).padStart(4, "0");
        const tcLabel = `#${i + 1} · ${String(mins).padStart(2, "0")}:${rem}`;
        stripCtx.fillStyle = "rgba(11, 16, 23, 0.85)";
        stripCtx.fillRect(dx + 10, dy + 10, 122, 26);
        stripCtx.fillStyle = "#e8c87a";
        stripCtx.font = "bold 13px monospace";
        stripCtx.textBaseline = "middle";
        stripCtx.fillText(tcLabel, dx + 18, dy + 23);
      }

      const dataUrl = stripCanvas.toDataURL("image/png");
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
      return { base64, width: stripW, height: stripH, timestamps };
    } finally {
      this.exportSizeLock = false;
      this.dpr = prevDpr;
      this.manualOverride = prevManual;
      this.editorHints = prevHints;
      this.showSafeZone = prevSafe;
      this.showCollisions = prevCols;
      this.activeAspect = prevAspect;
      const restore = this.pendingExternalSize ?? [prevW, prevH];
      this.pendingExternalSize = null;
      this.applyResizeInternal(restore[0], restore[1]);
      this.renderAt(prevTime);
    }
  }

  async captureStoryboardStripAsync(
    startSec: number,
    endSec: number,
    count = 4,
    aspect?: "16:9" | "9:16",
  ): Promise<{ base64: string; width: number; height: number; timestamps: number[] }> {
    const n = Math.max(2, Math.min(12, Math.round(count)));
    const s0 = Math.max(0, startSec);
    const s1 = Math.max(s0 + 0.1, endSec);
    const timestamps = Array.from({ length: n }, (_, i) =>
      Number((s0 + ((s1 - s0) * i) / Math.max(1, n - 1)).toFixed(2)),
    );

    const useAspect = aspect ?? this.activeAspect;
    const cellW = useAspect === "9:16" ? 360 : 640;
    const cellH = useAspect === "9:16" ? 640 : 360;
    const cols = 2;
    const rows = Math.ceil(n / cols);
    const gap = 8;
    const stripW = cols * cellW + (cols + 1) * gap;
    const stripH = rows * cellH + (rows + 1) * gap;

    const stripCanvas = document.createElement("canvas");
    stripCanvas.width = stripW;
    stripCanvas.height = stripH;
    const stripCtx = stripCanvas.getContext("2d");
    if (!stripCtx) {
      throw new Error("2D context unavailable for storyboard strip");
    }
    stripCtx.fillStyle = "#0b1017";
    stripCtx.fillRect(0, 0, stripW, stripH);

    const prevTime = this.currentTimeSec;
    const prevAspect = this.activeAspect;
    const prevW = this.width;
    const prevH = this.height;
    const prevDpr = this.dpr;
    const prevManual = this.manualOverride;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;
    const prevCols = this.showCollisions;

    try {
      this.manualOverride = null;
      this.editorHints = {};
      this.showSafeZone = false;
      this.activeAspect = useAspect;
      this.showCollisions = true;
      this.resize(cellW, cellH);

      for (let i = 0; i < timestamps.length; i++) {
        const t = timestamps[i]!;
        await this.prepareVideosForTime(t);
        await this.prepareScene3DForTime(t);
        await this.prepareCustomMotionCardsForTime(t, cellW, cellH);
        this.renderAt(t);
        this.compositeCtx.clearRect(0, 0, cellW, cellH);
        if (this.renderer && this.project?.map.enabled !== false) {
          this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, cellW, cellH);
        }
        if (this.overlayVisible) {
          this.compositeCtx.drawImage(this.overlayCanvas, 0, 0, cellW, cellH);
        }

        const col = i % cols;
        const row = Math.floor(i / cols);
        const dx = gap + col * (cellW + gap);
        const dy = gap + row * (cellH + gap);
        stripCtx.drawImage(this.compositeCanvas, dx, dy, cellW, cellH);

        const mins = Math.floor(t / 60);
        const rem = (t - mins * 60).toFixed(1).padStart(4, "0");
        const tcLabel = `#${i + 1} · ${String(mins).padStart(2, "0")}:${rem}`;
        stripCtx.fillStyle = "rgba(11, 16, 23, 0.85)";
        stripCtx.fillRect(dx + 10, dy + 10, 122, 26);
        stripCtx.fillStyle = "#e8c87a";
        stripCtx.font = "bold 13px monospace";
        stripCtx.textBaseline = "middle";
        stripCtx.fillText(tcLabel, dx + 18, dy + 23);
      }

      const dataUrl = stripCanvas.toDataURL("image/png");
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
      return { base64, width: stripW, height: stripH, timestamps };
    } finally {
      this.exportSizeLock = false;
      this.dpr = prevDpr;
      this.manualOverride = prevManual;
      this.editorHints = prevHints;
      this.showSafeZone = prevSafe;
      this.showCollisions = prevCols;
      this.activeAspect = prevAspect;
      const restore = this.pendingExternalSize ?? [prevW, prevH];
      this.pendingExternalSize = null;
      this.applyResizeInternal(restore[0], restore[1]);
      this.renderAt(prevTime);
    }
  }

  async inspectLayoutAtAsync(
    timeSec: number,
    opts?: { aspect?: "16:9" | "9:16"; width?: number },
  ): Promise<FrameLayoutDump> {
    const aspect = opts?.aspect ?? this.activeAspect;
    const reqW = Math.max(320, Math.min(1920, Math.round(opts?.width ?? 1920)));
    const tw = aspect === "9:16" ? Math.round((reqW * 9) / 16) : reqW;
    const th = aspect === "9:16" ? reqW : Math.round((reqW * 9) / 16);
    await this.prepareScene3DForTime(timeSec);
    await this.prepareCustomMotionCardsForTime(timeSec, tw, th);
    return this.inspectLayoutAt(timeSec, opts);
  }

  /**
   * L0 vision-free structured spatial layout inspection for pure-text LLMs and automated QC.
   */
  inspectLayoutAt(
    timeSec: number,
    opts?: { aspect?: "16:9" | "9:16"; width?: number },
  ): FrameLayoutDump {
    if (!this.project || !this.timeline) {
      throw new Error("No project loaded");
    }
    const prevTime = this.currentTimeSec;
    const prevAspect = this.activeAspect;
    const prevW = this.width;
    const prevH = this.height;
    const prevDpr = this.dpr;
    const prevManual = this.manualOverride;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;

    const aspect = opts?.aspect ?? prevAspect;
    const reqW = Math.max(320, Math.min(1920, Math.round(opts?.width ?? 1920)));
    const tw = aspect === "9:16" ? Math.round((reqW * 9) / 16) : reqW;
    const th = aspect === "9:16" ? reqW : Math.round((reqW * 9) / 16);

    try {
      this.manualOverride = null;
      this.editorHints = {};
      this.showSafeZone = false;
      this.activeAspect = aspect;
      this.resize(tw, th);
      this.renderAt(timeSec);

      const timed = findSceneAtTime(this.timeline, this.currentTimeSec);
      const localSec = Math.max(0, this.currentTimeSec - timed.startSec);
      const elements = this.lastLayoutElements.slice();
      const { elementOverlaps, warnings, occupancyRatio } = analyzeLayoutElements(
        elements,
        tw,
        th,
        this.lastCollisions.length,
      );
      for (const w of this.lastMapWarnings) warnings.push(`${w.code} [${w.id}]: ${w.message}`);
      const { safeArea, maxCaptionCharsPerLine } = this.project.meta;
      const safeAreaDiagnostics = safeArea && th > tw
        ? inspectSafeArea(elements, tw, th, safeArea, maxCaptionCharsPerLine,
            resolveCaptionStyle(timed.scene.captionStyle, this.project.captionStyle))
        : undefined;
      for (const d of safeAreaDiagnostics ?? []) warnings.push(`${d.code} [${d.elementId}]: ${d.message}`);
      const activeEffects = [...(this.project.effects ?? []), ...(timed.scene.effects ?? [])]
        .filter((e) => e.enabled !== false)
        .map((e) => e.asset);

      return {
        timeSec: Number(this.currentTimeSec.toFixed(3)),
        aspect,
        canvas: { width: tw, height: th },
        mapEnabled: this.project.map.enabled !== false,
        scene: {
          id: timed.scene.id,
          title: timed.scene.title,
          startSec: Number(timed.startSec.toFixed(3)),
          endSec: Number(timed.endSec.toFixed(3)),
          localSec: Number(localSec.toFixed(3)),
          durationSec: Number(timed.durationSec.toFixed(3)),
        },
        activeEffects,
        activeTransition: this.lastActiveTransition,
        elements,
        labelCollisionCount: this.lastCollisions.length,
        elementOverlaps,
        ...(safeAreaDiagnostics && { safeAreaDiagnostics }),
        warnings,
        occupancyRatio,
      };
    } finally {
      this.manualOverride = prevManual;
      this.editorHints = prevHints;
      this.showSafeZone = prevSafe;
      this.activeAspect = prevAspect;
      this.resize(prevW, prevH);
      this.renderAt(prevTime);
    }
  }

  /**
   * L3 native 4D video modality frame sampler: captures a short deterministic sequence of RGBA frames
   * across [startSec, endSec] so Rust/Vite FFmpeg can mux a fast review MP4 with synced audio.
   */
  capturePreviewFrames(
    startSec: number,
    endSec: number,
    opts?: { fps?: number; width?: number; aspect?: "16:9" | "9:16" },
  ): CapturedPreviewClipFrames {
    const fps = Math.max(5, Math.min(30, Math.round(opts?.fps ?? 15)));
    const aspect = opts?.aspect ?? this.activeAspect;
    const rawW = Math.max(320, Math.min(1280, Math.round(opts?.width ?? 960)));
    // H.264 yuv420p requires even width & height
    const makeEven = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
    const tw = makeEven(aspect === "9:16" ? Math.round((rawW * 9) / 16) : rawW);
    const th = makeEven(aspect === "9:16" ? rawW : Math.round((rawW * 9) / 16));

    const totalProjDur = this.timeline?.totalDurationSec ?? 10;
    const s0 = Math.max(0, Math.min(totalProjDur, startSec));
    const s1 = Math.max(s0 + 0.25, Math.min(totalProjDur, Math.min(s0 + 15, endSec)));
    const durationSec = Number((s1 - s0).toFixed(3));
    const frameCount = Math.max(2, Math.min(180, Math.round(durationSec * fps)));

    const prevTime = this.currentTimeSec;
    const prevAspect = this.activeAspect;
    const prevW = this.width;
    const prevH = this.height;
    const prevDpr = this.dpr;
    const prevManual = this.manualOverride;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;
    const prevCols = this.showCollisions;

    const framesRgba: Uint8Array[] = [];
    const timestamps: number[] = [];

    try {
      this.manualOverride = null;
      this.editorHints = {};
      this.showSafeZone = false;
      this.showCollisions = false;
      this.activeAspect = aspect;
      this.resize(tw, th);

      for (let i = 0; i < frameCount; i++) {
        const t = s0 + i / fps;
        timestamps.push(Number(t.toFixed(3)));
        this.renderAt(t);
        this.compositeCtx.clearRect(0, 0, tw, th);
        if (this.renderer && this.project?.map.enabled !== false) {
          this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, tw, th);
        }
        if (this.overlayVisible) {
          this.compositeCtx.drawImage(this.overlayCanvas, 0, 0, tw, th);
        }
        const img = this.compositeCtx.getImageData(0, 0, tw, th);
        framesRgba.push(new Uint8Array(img.data.buffer.slice(0)));
      }

      return {
        width: tw,
        height: th,
        fps,
        startSec: Number(s0.toFixed(3)),
        endSec: Number(s1.toFixed(3)),
        durationSec,
        timestamps,
        framesRgba,
      };
    } finally {
      this.exportSizeLock = false;
      this.dpr = prevDpr;
      this.manualOverride = prevManual;
      this.editorHints = prevHints;
      this.showSafeZone = prevSafe;
      this.showCollisions = prevCols;
      this.activeAspect = prevAspect;
      const restore = this.pendingExternalSize ?? [prevW, prevH];
      this.pendingExternalSize = null;
      this.applyResizeInternal(restore[0], restore[1]);
      this.renderAt(prevTime);
    }
  }

  async capturePreviewFramesAsync(
    startSec: number,
    endSec: number,
    opts?: { fps?: number; width?: number; aspect?: "16:9" | "9:16" },
  ): Promise<CapturedPreviewClipFrames> {
    const fps = Math.max(5, Math.min(30, Math.round(opts?.fps ?? 15)));
    const aspect = opts?.aspect ?? this.activeAspect;
    const rawW = Math.max(320, Math.min(1280, Math.round(opts?.width ?? 960)));
    const makeEven = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
    const tw = makeEven(aspect === "9:16" ? Math.round((rawW * 9) / 16) : rawW);
    const th = makeEven(aspect === "9:16" ? rawW : Math.round((rawW * 9) / 16));

    const totalProjDur = this.timeline?.totalDurationSec ?? 10;
    const s0 = Math.max(0, Math.min(totalProjDur, startSec));
    const s1 = Math.max(s0 + 0.25, Math.min(totalProjDur, Math.min(s0 + 15, endSec)));
    const durationSec = Number((s1 - s0).toFixed(3));
    const frameCount = Math.max(2, Math.min(180, Math.round(durationSec * fps)));

    const prevTime = this.currentTimeSec;
    const prevAspect = this.activeAspect;
    const prevW = this.width;
    const prevH = this.height;
    const prevDpr = this.dpr;
    const prevManual = this.manualOverride;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;
    const prevCols = this.showCollisions;

    const framesRgba: Uint8Array[] = [];
    const timestamps: number[] = [];

    try {
      this.manualOverride = null;
      this.editorHints = {};
      this.showSafeZone = false;
      this.showCollisions = false;
      this.activeAspect = aspect;
      this.resize(tw, th);

      for (let i = 0; i < frameCount; i++) {
        const t = s0 + i / fps;
        timestamps.push(Number(t.toFixed(3)));
        await this.prepareVideosForTime(t);
        await this.prepareScene3DForTime(t);
        await this.prepareCustomMotionCardsForTime(t, tw, th);
        this.renderAt(t);
        this.compositeCtx.clearRect(0, 0, tw, th);
        if (this.renderer && this.project?.map.enabled !== false) {
          this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, tw, th);
        }
        if (this.overlayVisible) {
          this.compositeCtx.drawImage(this.overlayCanvas, 0, 0, tw, th);
        }
        const img = this.compositeCtx.getImageData(0, 0, tw, th);
        framesRgba.push(new Uint8Array(img.data.buffer.slice(0)));
      }

      return {
        width: tw,
        height: th,
        fps,
        startSec: Number(s0.toFixed(3)),
        endSec: Number(s1.toFixed(3)),
        durationSec,
        timestamps,
        framesRgba,
      };
    } finally {
      this.exportSizeLock = false;
      this.dpr = prevDpr;
      this.manualOverride = prevManual;
      this.editorHints = prevHints;
      this.showSafeZone = prevSafe;
      this.showCollisions = prevCols;
      this.activeAspect = prevAspect;
      const restore = this.pendingExternalSize ?? [prevW, prevH];
      this.pendingExternalSize = null;
      this.applyResizeInternal(restore[0], restore[1]);
      this.renderAt(prevTime);
    }
  }

  /**
   * Returns a deterministic key when the frame at `timeSec` is 100% static (no active video,
   * transition, post-effect, dynamic caption, moving image, or animating motion card).
   * Consecutive identical keys let export repeat the previous RGBA buffer with zero re-render.
   */
  private computeStaticFrameKey(timeSec: number, tw: number, th: number): string | null {
    if (!this.project || !this.timeline || this.project.map.enabled !== false || !this.overlayVisible) {
      return null;
    }
    const timed = findSceneAtTime(this.timeline, timeSec);
    const localSec = Math.max(0, timeSec - timed.startSec);

    if ((timed.scene.videoClips?.length ?? 0) > 0) {
      if (this.computeActiveVideoClips(timed, localSec).length > 0) return null;
    }

    if ((timed.scene.scene3dClips?.length ?? 0) > 0) {
      if (this.computeActiveClips(timed, localSec, timed.scene.scene3dClips).length > 0) return null;
    }

    for (const pipEv of timed.scene.pip) {
      const tFrom = this.anchorSec(timed, pipEv.from);
      const tTo = this.anchorSec(timed, pipEv.to);
      if (localSec >= tFrom && localSec <= tTo) return null;
    }

    const mergedEffects = [...(this.project.effects ?? []), ...(timed.scene.effects ?? [])];
    if (mergedEffects.some((e) => e.enabled !== false)) return null;

    const prevTimed = timed.index > 0 ? this.timeline.scenes[timed.index - 1] : undefined;
    const prevTransition = prevTimed?.scene.transitionOut;
    if (prevTransition && prevTransition.durationSec > 0.01) {
      const halfIn = Math.min(prevTransition.durationSec * 0.5, timed.durationSec * 0.45);
      if (halfIn > 0.01 && localSec <= halfIn + 0.02) return null;
    }
    const outTransition = timed.scene.transitionOut;
    if (outTransition && outTransition.durationSec > 0.01 && timed.index < this.timeline.scenes.length - 1) {
      const halfOut = Math.min(outTransition.durationSec * 0.5, timed.durationSec * 0.45);
      if (halfOut > 0.01 && timed.durationSec - localSec <= halfOut + 0.02) return null;
    }

    const voiceRelSec = localSec - timed.scene.leadSec;
    let activeCaption = "";
    if (voiceRelSec >= 0 && voiceRelSec <= timed.scene.voice.durationSec) {
      const cue = timed.scene.voice.captions.find((c) => voiceRelSec >= c.start && voiceRelSec <= c.end);
      // Adjacent identical lines may have distinct cue-local colours or spans.
      activeCaption = cue?.text ? `${cue.start}:${cue.text}` : "";
    }
    if (activeCaption) {
      const capStyle = resolveCaptionStyle(timed.scene.captionStyle, this.project.captionStyle);
      if (capStyle === "karaoke" || capStyle === "word-pop") return null;
    }

    const activeImages: ActiveImageClip[] = this.computeActiveClips(timed, localSec, timed.scene.imageClips);
    if (activeImages.some(({ clip }) => clip.fit === "scroll-y")) return null;
    const activeTexts: ActiveTextClip[] = this.computeActiveClips(timed, localSec, timed.scene.textClips);
    for (const { clip: ic, durationSec, clipStartSec, anchorCtx, elapsedSec: elapsed } of [...activeImages, ...activeTexts]) {
      if ((ic.keyframes?.length ?? 0) > 0) return null;
      if (normalizeMediaMotion(ic.motion).kind !== "none") return null;
      const remain = this.anchorSec(timed, ic.to) - clipStartSec - elapsed;
      const { enterSpec, exitSpec } = resolveMediaTransitions({
        durationSec, clipStartSec, anchorCtx,
        isFullscreen: "layout" in ic && ic.layout === "fullscreen" && !ic.rect,
        rect: "rect" in ic ? ic.rect : undefined,
        fadeSec: ic.fadeSec, enter: ic.enter, exit: ic.exit,
      });
      if (enterSpec.kind !== "none" && elapsed <= enterSpec.durationSec + 0.02) return null;
      if (exitSpec.kind !== "none" && remain <= exitSpec.durationSec + 0.02) return null;
    }
    const activeImageIds = [...activeImages, ...activeTexts].map(({ clip }) => clip.id);

    const activeCardIds: string[] = [];
    for (const mc of timed.scene.motionCards ?? []) {
      const tFrom = this.anchorSec(timed, mc.from);
      const tTo = this.anchorSec(timed, mc.to);
      const touchesEnd = tTo >= timed.durationSec - 0.01;
      const endExclusive = cardEndsWithHardCut(mc) && !touchesEnd;
      if (localSec < tFrom || (endExclusive ? localSec >= tTo : localSec > tTo)) continue;
      if (/^asset:\/\//i.test(mc.template)) return null;
      if (
        mc.template === "kinetic-type" ||
        mc.template === "cursor-click" ||
        mc.template === "pen-annotate" ||
        mc.template === "flow-steps"
      ) {
        return null;
      }
      const span = Math.max(0.1, tTo - tFrom);
      const elapsed = Math.max(0, localSec - tFrom);
      const remain = Math.max(0, tTo - localSec);
      const pose = evaluateCardTransitionPose(
        mc,
        elapsed,
        remain,
        span,
        tFrom <= 0.01,
        touchesEnd,
        tw,
        th,
      );
      if (!isIdentityPose(pose)) return null;
      const tempo = mc.tempo ?? 1;
      const scaledElapsed = elapsed * tempo;
      const scaledProgress = Math.min(1, (elapsed / span) * tempo);
      let settled = false;
      if (mc.template === "title-hero") settled = scaledProgress >= 0.32;
      else if (mc.template === "metric-bars") settled = scaledProgress >= 0.5;
      else if (mc.template === "code-card") settled = scaledProgress >= 0.72;
      else if (mc.template === "formula-callout") settled = scaledProgress >= 0.85;
      else if (mc.template === "line-chart") settled = scaledElapsed >= 0.4 + Math.max(1.0, span * 0.5) + 0.35;
      else settled = scaledElapsed >= 2.4;
      if (!settled) return null;
      activeCardIds.push(mc.id);
    }

    const activeStickerIds: string[] = [];
    for (const st of timed.scene.iconStickers ?? []) {
      const tFrom = this.anchorSec(timed, st.from);
      const tTo = this.anchorSec(timed, st.to);
      if (localSec < tFrom || localSec > tTo) continue;
      const anim = st.animation ?? "pop";
      if (anim === "float" || anim === "pulse") return null;
      const span = Math.max(0.1, tTo - tFrom);
      const elapsed = localSec - tFrom;
      const fadeSec = Math.min(0.25, span * 0.2);
      if (elapsed <= 0.8) return null;
      if (tTo < timed.durationSec - 0.01 && tTo - localSec <= fadeSec + 0.02) return null;
      activeStickerIds.push(st.id);
    }

    return `${tw}x${th}|${this.activeAspect}|${timed.scene.id}|c:${activeCaption}|i:${activeImageIds.join(",")}|m:${activeCardIds.join(",")}|s:${activeStickerIds.join(",")}`;
  }

  /**
   * Stream-render frames one at a time in constant memory with pipelined upload & static-frame coalescing.
   */
  async streamRenderFramesAsync(
    startSec: number,
    endSec: number,
    opts: {
      fps: number;
      width: number;
      height: number;
      aspect?: "16:9" | "9:16";
      shouldCancel?: () => boolean;
      /** Re-fetch wrong video frames and reject instead of finishing with one (final exports). */
      exactVideoFrames?: boolean;
      onFrame: (
        rgba: Uint8Array,
        frameIndex: number,
        totalFrames: number,
        timeSec: number,
      ) => Promise<void>;
      onRepeatFrames?: (
        count: number,
        lastFrameIndex: number,
        totalFrames: number,
        timeSec: number,
      ) => Promise<void>;
    },
  ): Promise<{
    width: number;
    height: number;
    fps: number;
    startSec: number;
    endSec: number;
    durationSec: number;
    framesRendered: number;
    cancelled: boolean;
    perf: ExportStreamPerf;
  }> {
    const fps = Math.max(5, Math.min(60, Math.round(opts.fps || 30)));
    const aspect = opts.aspect ?? this.activeAspect;
    const makeEven = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
    const tw = makeEven(Math.max(320, Math.min(3840, Math.round(opts.width))));
    const th = makeEven(Math.max(180, Math.min(3840, Math.round(opts.height))));

    const totalProjDur = this.timeline?.totalDurationSec ?? 10;
    const s0 = Math.max(0, Math.min(totalProjDur, startSec));
    const s1 = Math.max(s0 + 1 / fps, Math.min(totalProjDur, endSec));
    const durationSec = Number((s1 - s0).toFixed(3));
    const totalFrames = Math.max(1, Math.round(durationSec * fps));

    const prevTime = this.currentTimeSec;
    const prevAspect = this.activeAspect;
    const prevW = this.width;
    const prevH = this.height;
    const prevDpr = this.dpr;
    const prevManual = this.manualOverride;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;
    const prevCols = this.showCollisions;

    const hasAnyVideoClips = Boolean(
      this.project?.scenes.some((sc) => (sc.videoClips?.length ?? 0) > 0),
    );
    const proxyProject = this.project?.scenes.some((sc) => sc.videoClips?.some((clip) => clip.proxyFile))
      ? this.project
      : undefined;
    const videoUrlResolver = this.videoUrlResolver;

    let framesRendered = 0;
    let cancelled = false;
    let uniqueFrames = 0;
    let repeatedFrames = 0;
    let renderMsTotal = 0;
    let videoSeekMsTotal = 0;
    let readbackMsTotal = 0;
    let uploadWaitMsTotal = 0;
    const streamStartedAt = performance.now();

    let prevStaticKey: string | null = null;
    let lastRgba: Uint8Array | null = null;
    let pendingRepeat = 0;
    let pendingRepeatEndIdx = -1;
    let pendingRepeatTimeSec = s0;
    let pendingUpload: Promise<void> | null = null;

    const awaitPendingUpload = async () => {
      if (!pendingUpload) return;
      const u0 = performance.now();
      try {
        await pendingUpload;
      } finally {
        pendingUpload = null;
        uploadWaitMsTotal += performance.now() - u0;
      }
    };

    const flushRepeat = async () => {
      if (pendingRepeat <= 0) return;
      const count = pendingRepeat;
      const endIdx = pendingRepeatEndIdx;
      const endT = pendingRepeatTimeSec;
      pendingRepeat = 0;
      await awaitPendingUpload();
      if (opts.onRepeatFrames) {
        pendingUpload = opts.onRepeatFrames(count, endIdx, totalFrames, endT);
      } else if (lastRgba) {
        for (let r = 0; r < count; r++) {
          await opts.onFrame(lastRgba, endIdx - count + 1 + r, totalFrames, endT);
        }
      }
    };

    try {
      this.exportSizeLock = true;
      this.pendingExternalSize = null;
      this.dpr = 1;
      this.manualOverride = null;
      this.editorHints = {};
      this.showSafeZone = false;
      this.showCollisions = false;
      this.activeAspect = aspect;
      this.applyResizeInternal(tw, th);
      if (proxyProject) {
        await this.videoLayer.preload({
          ...proxyProject,
          scenes: proxyProject.scenes.map((scene) => ({
            ...scene,
            videoClips: scene.videoClips?.map((clip) => ({ ...clip, proxyFile: undefined })),
          })),
        }, videoUrlResolver);
      }
      this.videoLayer.resetExportTelemetry();
      const mapEnabled = this.project?.map.enabled !== false;

      for (let i = 0; i < totalFrames; i++) {
        if (opts.shouldCancel?.()) {
          cancelled = true;
          break;
        }
        const t = Math.min(s1, s0 + i / fps);
        const staticKey = this.computeStaticFrameKey(t, tw, th);

        if (staticKey !== null && staticKey === prevStaticKey && lastRgba !== null) {
          pendingRepeat += 1;
          pendingRepeatEndIdx = i;
          pendingRepeatTimeSec = t;
          repeatedFrames += 1;
          framesRendered = i + 1;
          if (pendingRepeat >= 60) {
            await flushRepeat();
          }
          if ((i & 15) === 15) {
            await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
          continue;
        }

        if (pendingRepeat > 0) {
          await flushRepeat();
        }

        const r0 = performance.now();
        if (hasAnyVideoClips) {
          try {
            await this.prepareVideosForTime(t, { recover: opts.exactVideoFrames });
          } catch (err) {
            if (!(err instanceof VideoFrameMismatchError)) throw err;
            throw new Error(`成片第 ${i} 帧（${t.toFixed(2)} 秒）出错：${err.message}。成片未生成，可把素材转成全帧内编码（-g 1）后重试。`);
          }
          videoSeekMsTotal += performance.now() - r0;
        }
        await this.prepareScene3DForTime(t);
        await this.prepareCustomMotionCardsForTime(t, tw, th);
        this.renderAt(t);
        renderMsTotal += performance.now() - r0;

        const rb0 = performance.now();
        this.compositeCtx.clearRect(0, 0, tw, th);
        if (this.renderer && mapEnabled) {
          this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, tw, th);
        }
        if (this.overlayVisible) {
          this.compositeCtx.drawImage(this.overlayCanvas, 0, 0, tw, th);
        }
        const img = this.compositeCtx.getImageData(0, 0, tw, th);
        readbackMsTotal += performance.now() - rb0;

        const rgba = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
        lastRgba = staticKey !== null ? rgba : null;
        prevStaticKey = staticKey;
        uniqueFrames += 1;

        await awaitPendingUpload();
        pendingUpload = opts.onFrame(rgba, i, totalFrames, t);
        framesRendered = i + 1;

        // Periodically yield to the event loop so UI updates and `export_status` bridge queries stay instant
        if ((i & 7) === 7) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      }

      if (!cancelled && pendingRepeat > 0) {
        await flushRepeat();
      }
      await awaitPendingUpload();

      const wallSec = Math.max(0.001, (performance.now() - streamStartedAt) / 1000);
      const denom = Math.max(1, uniqueFrames);
      return {
        width: tw,
        height: th,
        fps,
        startSec: Number(s0.toFixed(3)),
        endSec: Number(s1.toFixed(3)),
        durationSec,
        framesRendered,
        cancelled,
        perf: {
          renderMsAvg: Number((renderMsTotal / denom).toFixed(2)),
          videoSeekMsAvg: Number((videoSeekMsTotal / denom).toFixed(2)),
          readbackMsAvg: Number((readbackMsTotal / denom).toFixed(2)),
          uploadMsAvg: Number((uploadWaitMsTotal / Math.max(1, framesRendered)).toFixed(2)),
          effectiveFps: Number((framesRendered / wallSec).toFixed(1)),
          uniqueFrames,
          repeatedFrames,
          ...this.videoLayer.getExportTelemetry(),
        },
      };
    } finally {
      await awaitPendingUpload().catch(() => {});
      if (proxyProject && this.project === proxyProject) {
        await this.videoLayer.preload(proxyProject, videoUrlResolver).catch(() => {});
      }
      this.exportSizeLock = false;
      this.dpr = prevDpr;
      this.manualOverride = prevManual;
      this.editorHints = prevHints;
      this.showSafeZone = prevSafe;
      this.showCollisions = prevCols;
      this.activeAspect = prevAspect;
      const restore = this.pendingExternalSize ?? [prevW, prevH];
      this.pendingExternalSize = null;
      this.applyResizeInternal(restore[0], restore[1]);
      this.renderAt(prevTime);
    }
  }

  captureCoverPNG(targetW: number, targetH: number): string {
    const prevW = this.width;
    const prevH = this.height;
    const prevHints = this.editorHints;
    const prevSafe = this.showSafeZone;
    const prevCols = this.showCollisions;

    this.editorHints = {};
    this.showSafeZone = false;
    this.showCollisions = false;
    this.resize(targetW, targetH);
    const dataUrl = this.capturePNGDataUrl();

    this.editorHints = prevHints;
    this.showSafeZone = prevSafe;
    this.showCollisions = prevCols;
    this.resize(prevW, prevH);
    this.renderCurrent();
    return dataUrl;
  }

  captureCompositeRGBA(): Uint8ClampedArray {
    if (!this.renderer) {
      return new Uint8ClampedArray(this.width * this.height * 4);
    }
    this.renderCurrent();
    this.compositeCtx.clearRect(0, 0, this.width, this.height);
    if (this.project?.map.enabled !== false) {
      this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, this.width, this.height);
    }
    if (this.overlayVisible) {
      this.compositeCtx.drawImage(this.overlayCanvas, 0, 0, this.width, this.height);
    }
    return this.compositeCtx.getImageData(0, 0, this.width, this.height).data;
  }

  capturePNGDataUrl(): string {
    this.captureCompositeRGBA();
    return this.compositeCanvas.toDataURL("image/png");
  }

  dispose(): void {
    this.disposed = true;
    this.portraitPreview = null;
    this.landscapeLayer = null;
    this.videoLayer.dispose();
    this.imageLayer.dispose();
    this.scene3dLayer.dispose();
    this.customMotionRegistry.dispose();
    this.terrainShader?.dispose();
    if (this.terrainMesh) {
      this.terrainMesh.geometry.dispose();
    }
    this.territoryLayer.clear();
    this.renderer?.dispose();
    this.renderer = null;
  }
}
