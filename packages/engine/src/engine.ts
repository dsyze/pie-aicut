import {
  computeProjectTimeline,
  findSceneAtTime,
  resolveTimeAnchor,
  type MappieProject,
  type ProjectTimeline,
  type StylePreset,
} from "@mappie/schema";
import {
  interpolateCameraKeyframes,
  lonLatToLaeaKm,
  type CollisionPair,
} from "@mappie/geo";
import {
  Color,
  Mesh,
  OrthographicCamera,
  PerspectiveCamera,
  PlaneGeometry,
  Scene as ThreeScene,
  Vector3,
  WebGPURenderer,
} from "three/webgpu";
import { buildLaeaElevationGrid, type ElevationGrid, type WaterGeoPack } from "./elevation.js";
import { renderOverlay2D, type ActiveRouteState } from "./overlay-canvas.js";
import { createTerrainShader, type TerrainUniformHandle } from "./terrain-shader.js";
import { TerritoryLayerManager, type GeoJsonFeatureCollection } from "./territory-layer.js";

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

export class MapPieEngine {
  private renderer: WebGPURenderer | null = null;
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

  private width = 1280;
  private height = 720;
  private dpr = 1;
  private backend: "webgpu" | "webgl2" = "webgpu";

  private currentTimeSec = 0;
  private manualOverride: ManualCameraOverride | null = null;
  private showCollisions = true;
  private showSafeZone = false;
  private overlayVisible = true;
  private lastCollisions: CollisionPair[] = [];
  private lastRenderMs = 0;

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
    const cctx = this.compositeCanvas.getContext("2d");
    if (!cctx) throw new Error("Composite 2D context unavailable");
    this.compositeCtx = cctx;

    this.threeScene.background = new Color("#0b121c");
    this.threeScene.add(this.territoryLayer.group);
  }

  async init(container: HTMLElement, width = 1280, height = 720): Promise<void> {
    this.width = width;
    this.height = height;
    this.dpr = 1;

    const renderer = new WebGPURenderer({ antialias: true, alpha: false });
    await renderer.init();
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

  resize(width: number, height: number): void {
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
    },
  ): Promise<ElevationGrid> {
    this.project = project;
    this.timeline = computeProjectTimeline(project);
    this.manualOverride = null;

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

    // Rebuild terrain mesh & TSL material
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

  setManualCamera(override: ManualCameraOverride | null): void {
    this.manualOverride = override;
    this.renderCurrent();
  }

  panByPixels(dx: number, dy: number): void {
    const pose = this.getActivePose();
    const kmPerPx = pose.widthKm / Math.max(1, this.width);
    const [cxKm, cyKm] = lonLatToLaeaKm(
      pose.center[0],
      pose.center[1],
      this.project?.map.projection.lon0 ?? 104,
      this.project?.map.projection.lat0 ?? 35,
    );
    const nextX = cxKm - dx * kmPerPx;
    const nextY = cyKm + dy * kmPerPx;
    const lon0 = this.project?.map.projection.lon0 ?? 104;
    const lat0 = this.project?.map.projection.lat0 ?? 35;
    // Approximate inverse step via direct geo module
    const [lon, lat] = this.laeaKmToLonLatLocal(nextX, nextY, lon0, lat0);
    this.manualOverride = { center: [lon, lat], widthKm: pose.widthKm, pitchDeg: pose.pitchDeg };
    this.renderCurrent();
  }

  zoomByFactor(factor: number): void {
    const pose = this.getActivePose();
    const widthKm = Math.max(80, Math.min(9000, pose.widthKm * factor));
    this.manualOverride = { center: pose.center, widthKm, pitchDeg: pose.pitchDeg };
    this.renderCurrent();
  }

  private laeaKmToLonLatLocal(xKm: number, yKm: number, lon0Deg: number, lat0Deg: number): [number, number] {
    const R = 6371.0;
    const rho = Math.hypot(xKm, yKm);
    if (rho < 1e-12) return [lon0Deg, lat0Deg];
    const phi0 = (lat0Deg * Math.PI) / 180;
    const lam0 = (lon0Deg * Math.PI) / 180;
    const c = 2 * Math.asin(Math.min(1, rho / (2 * R)));
    const phi = Math.asin(Math.max(-1, Math.min(1, Math.cos(c) * Math.sin(phi0) + (yKm * Math.sin(c) * Math.cos(phi0)) / rho)));
    const lam = lam0 + Math.atan2(xKm * Math.sin(c), rho * Math.cos(phi0) * Math.cos(c) - yKm * Math.sin(phi0) * Math.sin(c));
    return [(lam * 180) / Math.PI, (phi * 180) / Math.PI];
  }

  private getActivePose() {
    if (this.manualOverride) return this.manualOverride;
    if (!this.project || !this.timeline) {
      return { center: [104, 35] as [number, number], widthKm: 3600, pitchDeg: 0 };
    }
    const timed = findSceneAtTime(this.timeline, this.currentTimeSec);
    const localSec = Math.max(0, this.currentTimeSec - timed.startSec);
    const kfs = timed.scene.camera.map((k) => ({
      atSec: resolveTimeAnchor(k.at, timed.durationSec, timed.scene.voice.captions, timed.scene.leadSec).sec,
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

    const timed = findSceneAtTime(this.timeline, this.currentTimeSec);
    const localSec = Math.max(0, this.currentTimeSec - timed.startSec);
    const { lon0, lat0 } = this.project.map.projection;
    const [camX, camY] = lonLatToLaeaKm(pose.center[0], pose.center[1], lon0, lat0);
    const aspect = this.width / Math.max(1, this.height);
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

    // Update animated territory faction colors across scenes up to currentTimeSec
    const regionColors: Record<string, { hex: string; opacity: number }> = {};
    for (const entry of this.territoryLayer.getRegions()) {
      const faction = this.project.factions[entry.initialOwner];
      if (faction) {
        const op = entry.initialOwner === "nb" || entry.initialOwner === "ru" || entry.initialOwner === "other" ? 0.10 : entry.initialOwner === "qg" ? 0.24 : 0.38;
        regionColors[entry.regionId] = { hex: faction.fill, opacity: op };
      }
    }
    for (let sIdx = 0; sIdx <= timed.index; sIdx++) {
      const ts = this.timeline.scenes[sIdx]!;
      for (const tc of ts.scene.territoryChanges) {
        const startLocal = resolveTimeAnchor(tc.at, ts.durationSec, ts.scene.voice.captions, ts.scene.leadSec).sec;
        const absStart = ts.startSec + startLocal;
        if (this.currentTimeSec >= absStart) {
          const faction = this.project.factions[tc.toFaction];
          if (faction) {
            regionColors[tc.regionId] = { hex: faction.fill, opacity: tc.toFaction === "pq" ? 0.20 : 0.42 };
          }
        }
      }
    }
    this.territoryLayer.updateColors(regionColors);

    // Render 3D terrain + territories
    this.renderer.render(this.threeScene, activeCam);

    // Evaluate active routes & caption for 2D overlay
    const activeRoutes: ActiveRouteState[] = [];
    for (const ev of timed.scene.routeEvents) {
      const route = this.project.routes.find((r) => r.id === ev.routeId);
      if (!route) continue;
      const tFrom = resolveTimeAnchor(ev.from, timed.durationSec, timed.scene.voice.captions, timed.scene.leadSec).sec;
      const tTo = resolveTimeAnchor(ev.to, timed.durationSec, timed.scene.voice.captions, timed.scene.leadSec).sec;
      if (localSec < tFrom) continue;
      const span = Math.max(0.05, tTo - tFrom);
      const progress = Math.max(0, Math.min(1, (localSec - tFrom) / span));
      activeRoutes.push({ route, progress });
    }

    const voiceRelSec = localSec - timed.scene.leadSec;
    let activeCaption: string | null = null;
    if (voiceRelSec >= 0 && voiceRelSec <= timed.scene.voice.durationSec) {
      const cue = timed.scene.voice.captions.find((c) => voiceRelSec >= c.start && voiceRelSec <= c.end);
      activeCaption = cue?.text ?? null;
    }

    const projVec = new Vector3();
    const laeaToScreen = (xKm: number, yKm: number, elevKm = 0): [number, number, boolean] => {
      projVec.set(xKm, elevKm, -yKm).project(activeCam);
      const sx = (projVec.x * 0.5 + 0.5) * this.width;
      const sy = (-projVec.y * 0.5 + 0.5) * this.height;
      return [sx, sy, projVec.z >= -1 && projVec.z <= 1];
    };

    this.lastCollisions = renderOverlay2D(
      this.overlayCtx,
      this.width,
      this.height,
      {
        project: this.project,
        scene: timed.scene,
        localSec,
        widthKm: pose.widthKm,
        activeRoutes,
        activeCaption,
        showCollisions: this.showCollisions,
        showSafeZone: this.showSafeZone,
      },
      laeaToScreen,
      (lon, lat) => this.sampleElevKm(lon, lat),
    );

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

  /**
   * Synchronously render current view + composite WebGPU & Overlay2D into raw RGBA bytes.
   */
  captureCompositeRGBA(): Uint8ClampedArray {
    if (!this.renderer) {
      return new Uint8ClampedArray(this.width * this.height * 4);
    }
    this.renderCurrent();
    this.compositeCtx.clearRect(0, 0, this.width, this.height);
    this.compositeCtx.drawImage(this.renderer.domElement, 0, 0, this.width, this.height);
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
    this.terrainShader?.dispose();
    if (this.terrainMesh) {
      this.terrainMesh.geometry.dispose();
    }
    this.territoryLayer.clear();
    this.renderer?.dispose();
    this.renderer = null;
  }
}
