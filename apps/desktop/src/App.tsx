import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  MapPieEngine,
  type EngineStatus,
  type GeoJsonFeatureCollection,
  type SouthChinaSeaInsetData,
  type WaterGeoPack,
} from "@mappie/engine";
import {
  computeProjectTimeline,
  createAiScienceDemoProject,
  createChinaStarterProject,
  findSceneAtTime,
  MappieProjectSchema,
  type Faction,
  type MappieProject,
  type Place,
  type Route,
  type Scene,
  type StylePreset,
  type TerritoryChange,
  type TimeAnchor,
} from "@mappie/schema";
import {
  AlertTriangle,
  Camera,
  Download,
  FilePlus2,
  Flag,
  FolderOpen,
  Image as ImageIcon,
  ImagePlus,
  Monitor,
  Mountain,
  PanelRightOpen,
  Radio,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Upload,
} from "lucide-react";
import { AgentBridgeModal } from "./components/AgentBridgeModal";
import { AiCoCreateModal } from "./components/AiCoCreateModal";
import { AudioPolyphoneQcModal } from "./components/AudioPolyphoneQcModal";
import { CoverExportModal } from "./components/CoverExportModal";
import { FloatingToolbar } from "./components/FloatingToolbar";
import { LeftResourcePanel } from "./components/LeftResourcePanel";
import { MinimalReviewTimeline } from "./components/MinimalReviewTimeline";
import { MultiTrackTimeline } from "./components/MultiTrackTimeline";
import { ReviewFeedPanel } from "./components/ReviewFeedPanel";
import { RightInspector } from "./components/RightInspector";
import { WikimediaPickerModal } from "./components/WikimediaPickerModal";
import {
  executeAgentBridgeCommand,
  type AgentBridgeHost,
  type BridgeActivityEntry,
} from "./editor/agent-bridge";
import {
  addReviewNote,
  buildAiReviewPromptPacket,
  clampRegionBox,
  createEmptyReviewDoc,
  deleteReviewNote,
  parseReviewNotesJson,
  serializeReviewNotes,
  updateReviewNoteStatus,
  type RegionBox,
  type ReviewNote,
  type ReviewNoteStatus,
  type ReviewNotesDocument,
} from "./editor/review-notes";
import { attachPhotoAsScenePip } from "./editor/wikimedia-search";
import {
  canRedo,
  canUndo,
  commitHistory,
  createHistory,
  redoHistory,
  replacePresentHistory,
  undoHistory,
  type HistoryState,
} from "./editor/history";
import {
  addFaction,
  addPlaceToScene,
  addRouteWithEvent,
  addSceneAfter,
  applyPlaceLabelOffsets,
  clearPortraitCameraOverride,
  createBlankChinaProject,
  deleteCameraKeyframe,
  deletePlace,
  deleteRoute,
  deleteScene,
  deleteTerritoryChange,
  moveRouteWaypoint,
  paintTerritoryAtTime,
  togglePlaceInScene,
  updateFaction,
  updatePlace,
  updateRoute,
  updateRouteEvent,
  updateScene,
  updateTerritoryChange,
  upsertCameraKeyframe,
} from "./editor/project-ops";
import {
  QUALITY_CONFIG,
  type CoverRenderItem,
  type EditorTool,
  type QualityPreset,
  type SampleKey,
  type SelectionState,
} from "./editor/types";
import {
  finishExportSession,
  getBridgeInfo,
  getFileMtime,
  isTauriRuntime,
  listenBridgeRequests,
  loadXinhaiFromHost,
  probeFfmpeg,
  readTextFile,
  resolveWorkspaceReviewPaths,
  respondToBridgeRequest,
  startExportSession,
  writeTextFile,
  type BridgeInfo,
  type WorkspaceSyncPaths,
} from "./tauri-bridge";

const AUTOSAVE_KEY = "mappie-studio:autosave:v1";
const REVIEW_STORAGE_PREFIX = "mappie-studio:review-notes:v1:";
const ROUTE_KINDS: Array<Route["kind"]> = ["attack", "retreat", "dashed", "railway"];

type WorkspaceMode = "review" | "edit";

function loadReviewDocFromStorage(project: MappieProject): ReviewNotesDocument {
  try {
    const raw = localStorage.getItem(`${REVIEW_STORAGE_PREFIX}${project.meta.id}`);
    if (raw) {
      return parseReviewNotesJson(raw, project);
    }
  } catch {
    // Ignore corrupt local review notes cache
  }
  return createEmptyReviewDoc(project);
}

let waterPackPromise: Promise<WaterGeoPack | null> | null = null;
function loadAsiaWaterPack(): Promise<WaterGeoPack | null> {
  if (!waterPackPromise) {
    waterPackPromise = fetch("/geodata/asia-water.json")
      .then((r) => (r.ok ? (r.json() as Promise<WaterGeoPack>) : null))
      .catch(() => null);
  }
  return waterPackPromise;
}

let insetPackPromise: Promise<SouthChinaSeaInsetData | null> | null = null;
function loadSouthChinaSeaInset(): Promise<SouthChinaSeaInsetData | null> {
  if (!insetPackPromise) {
    insetPackPromise = fetch("/geodata/south-china-sea-inset.json")
      .then((r) => (r.ok ? (r.json() as Promise<SouthChinaSeaInsetData>) : null))
      .catch(() => null);
  }
  return insetPackPromise;
}

type DragInteraction =
  | { kind: "pan"; lastX: number; lastY: number; moved: boolean }
  | { kind: "place"; placeId: string; moved: boolean }
  | { kind: "waypoint"; routeId: string; waypointIndex: number; moved: boolean }
  | null;

export default function App() {
  const stageOuterRef = useRef<HTMLElement | null>(null);
  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MapPieEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragRef = useRef<DragInteraction>(null);

  const [history, setHistory] = useState<HistoryState<MappieProject>>(() =>
    createHistory(createChinaStarterProject()),
  );
  const project = history.present;
  const [sampleKey, setSampleKey] = useState<SampleKey>("starter");
  const [ready, setReady] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState("正在初始化 WebGPU 引擎与 Terrarium 卫星高程...");
  const [status, setStatus] = useState<EngineStatus | null>(null);

  const [playing, setPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [aspectMode, setAspectMode] = useState<"16:9" | "9:16">("16:9");
  const [showCollisions, setShowCollisions] = useState(true);
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>("z7");
  const [encoderLabel, setEncoderLabel] = useState("探测中...");
  const [exportProgress, setExportProgress] = useState<string | null>(null);
  const [autosaveStatus, setAutosaveStatus] = useState<string>("就绪");

  // Milestone 5: Minimal Director Review Studio (default workspace mode)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("review");
  const [reviewFeedOpen, setReviewFeedOpen] = useState(true);
  const [reviewDoc, setReviewDoc] = useState<ReviewNotesDocument>(() =>
    createEmptyReviewDoc(createChinaStarterProject()),
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftComment, setDraftComment] = useState("");
  const [draftRegionBox, setDraftRegionBox] = useState<RegionBox | null>(null);
  const [isDrawingRegionBox, setIsDrawingRegionBox] = useState(false);
  const [boxDragStart, setBoxDragStart] = useState<[number, number] | null>(null);
  const [boxDragCurrent, setBoxDragCurrent] = useState<[number, number] | null>(null);
  const [hotReloadEnabled, setHotReloadEnabled] = useState(() => isTauriRuntime());
  const [hotReloadStatus, setHotReloadStatus] = useState<string | null>(null);

  // Milestone 3 Interactive Editor States (shown in "edit" mode)
  const [tool, setTool] = useState<EditorTool>("select");
  const [selection, setSelection] = useState<SelectionState>({ kind: "none" });
  const [activeFactionId, setActiveFactionId] = useState<string>("gm");
  const [draftRoutePoints, setDraftRoutePoints] = useState<Array<[number, number]>>([]);
  const [draftRouteCursor, setDraftRouteCursor] = useState<[number, number] | null>(null);
  const [draftRouteKind, setDraftRouteKind] = useState<Route["kind"]>("attack");
  const [hoveredRegionName, setHoveredRegionName] = useState<string | null>(null);
  const [snapToCaptions, setSnapToCaptions] = useState(true);
  const [showCameraPath, setShowCameraPath] = useState(true);
  const [covers, setCovers] = useState<CoverRenderItem[] | null>(null);
  const [activeModal, setActiveModal] = useState<"none" | "ai" | "qc" | "wikimedia" | "bridge">("none");
  const [bridgeInfo, setBridgeInfo] = useState<BridgeInfo | null>(null);
  const [bridgeActivities, setBridgeActivities] = useState<BridgeActivityEntry[]>([]);
  const [agentToast, setAgentToast] = useState<string | null>(null);

  const qualityRef = useRef<QualityPreset>("z7");
  const geoJsonRef = useRef<GeoJsonFeatureCollection | null>(null);
  const historyRef = useRef(history);
  historyRef.current = history;
  const currentTimeRef = useRef(currentTime);
  currentTimeRef.current = currentTime;
  const playbackSpeedRef = useRef(playbackSpeed);
  playbackSpeedRef.current = playbackSpeed;
  const workspaceModeRef = useRef(workspaceMode);
  workspaceModeRef.current = workspaceMode;
  const reviewDocRef = useRef(reviewDoc);
  reviewDocRef.current = reviewDoc;
  const isDrawingBoxRef = useRef(isDrawingRegionBox);
  isDrawingBoxRef.current = isDrawingRegionBox;
  const syncPathsRef = useRef<WorkspaceSyncPaths | null>(null);
  const lastMtimeRef = useRef<{ proj: number; notes: number }>({ proj: 0, notes: 0 });
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const activeFactionRef = useRef(activeFactionId);
  activeFactionRef.current = activeFactionId;
  const draftRouteRef = useRef(draftRoutePoints);
  draftRouteRef.current = draftRoutePoints;
  const draftKindRef = useRef(draftRouteKind);
  draftKindRef.current = draftRouteKind;
  const aspectRef = useRef(aspectMode);
  aspectRef.current = aspectMode;

  const timeline = useMemo(() => computeProjectTimeline(project), [project]);
  const activeTimedScene = useMemo(
    () => findSceneAtTime(timeline, currentTime),
    [timeline, currentTime],
  );
  const activeTimedRef = useRef(activeTimedScene);
  activeTimedRef.current = activeTimedScene;

  const commitProject = useCallback((nextProject: MappieProject) => {
    const nextHist = commitHistory(historyRef.current, nextProject);
    historyRef.current = nextHist;
    setHistory(nextHist);
    const engine = engineRef.current;
    if (engine) {
      setStatus(engine.syncProject(nextProject));
    }
  }, []);

  const previewProjectDuringDrag = useCallback((nextProject: MappieProject) => {
    const nextHist = replacePresentHistory(historyRef.current, nextProject);
    historyRef.current = nextHist;
    setHistory(nextHist);
    const engine = engineRef.current;
    if (engine) {
      setStatus(engine.syncProject(nextProject));
    }
  }, []);

  const syncEngineHints = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setEditorHints({
      selectedPlaceId: selection.kind === "place" ? selection.placeId : null,
      selectedRouteId: selection.kind === "route" ? selection.routeId : null,
      draftRoutePoints,
      draftRouteCursor,
      draftRouteFaction: activeFactionId,
      draftRouteKind,
      hoveredRegionName,
      showCameraPath,
      activeAspect: aspectMode,
    });
    setStatus(engine.getStatus());
  }, [selection, draftRoutePoints, draftRouteCursor, activeFactionId, draftRouteKind, hoveredRegionName, showCameraPath, aspectMode]);

  useEffect(() => {
    if (!ready) return;
    syncEngineHints();
  }, [ready, syncEngineHints]);

  // Debounced autosave to localStorage
  useEffect(() => {
    if (!ready) return;
    const handle = window.setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
        setAutosaveStatus("已自动保存");
      } catch {
        // Ignore quota errors for large custom imports
      }
    }, 450);
    return () => window.clearTimeout(handle);
  }, [project, ready]);

  const applyProjectToEngine = useCallback(
    async (
      nextProject: MappieProject,
      geoJson: GeoJsonFeatureCollection | null,
      qOverride?: QualityPreset,
      mediaBaseUrl = "",
    ) => {
      const engine = engineRef.current;
      if (!engine) return;
      const q = qOverride ?? qualityRef.current;
      qualityRef.current = q;
      geoJsonRef.current = geoJson;
      const cfg = QUALITY_CONFIG[q];

      setReady(false);
      setLoadingMsg(`正在加载 Natural Earth 水系与 Terrarium ${cfg.label} 高程瓦片...`);
      const [waterGeo, insetData] = await Promise.all([loadAsiaWaterPack(), loadSouthChinaSeaInset()]);
      engine.setInsetData(insetData);
      const grid = await engine.loadProject(nextProject, geoJson, {
        isTauri: isTauriRuntime(),
        gridWidth: cfg.width,
        gridHeight: cfg.height,
        zoom: cfg.zoom,
        waterGeo,
        onProgress: (loaded, total) => {
          setLoadingMsg(`正在加载 Terrarium 高程瓦片 (${loaded}/${total})...`);
        },
      });
      await engine.preloadProjectMedia(nextProject, mediaBaseUrl);
      const freshHist = createHistory(nextProject);
      historyRef.current = freshHist;
      setHistory(freshHist);

      // Load/bind director review notes for this project
      let loadedDoc = loadReviewDocFromStorage(nextProject);
      if (isTauriRuntime()) {
        try {
          const paths = await resolveWorkspaceReviewPaths(nextProject.meta.id);
          syncPathsRef.current = paths;
          if (paths) {
            const [projMtime, notesMtime] = await Promise.all([
              getFileMtime(paths.projectPath),
              getFileMtime(paths.notesPath),
            ]);
            lastMtimeRef.current = { proj: projMtime, notes: notesMtime };
            if (notesMtime > 0) {
              const rawNotes = await readTextFile(paths.notesPath);
              loadedDoc = parseReviewNotesJson(rawNotes, nextProject);
            }
          }
        } catch {
          // Ignore workspace path sync errors during initial load
        }
      }
      reviewDocRef.current = loadedDoc;
      setReviewDoc(loadedDoc);
      setSelectedNoteId(null);
      setComposerOpen(false);
      setDraftComment("");
      setDraftRegionBox(null);
      setIsDrawingRegionBox(false);

      setSelection({ kind: "none" });
      draftRouteRef.current = [];
      setDraftRoutePoints([]);
      setDraftRouteCursor(null);
      const factionKeys = Object.keys(nextProject.factions);
      setActiveFactionId(nextProject.factions["gm"] ? "gm" : (factionKeys[0] ?? "gm"));
      setCurrentTime(0);
      setPlaying(false);
      setStatus(engine.getStatus());
      setLoadingMsg(
        grid.sourceStatus === "live-terrarium"
          ? `已加载 ${grid.tileCount} 块实时 Terrarium 高程瓦片`
          : "离线回退高程模式",
      );
      setReady(true);
    },
    [],
  );

  // M5 stable helpers for review notes & scrubbing (must have [] deps so WebGPU init never restarts)
  const persistReviewDoc = useCallback((nextDoc: ReviewNotesDocument, writeDisk = true) => {
    reviewDocRef.current = nextDoc;
    setReviewDoc(nextDoc);
    try {
      localStorage.setItem(`${REVIEW_STORAGE_PREFIX}${nextDoc.projectId}`, serializeReviewNotes(nextDoc));
    } catch {
      // Ignore quota errors
    }
    const paths = syncPathsRef.current;
    if (writeDisk && isTauriRuntime() && paths) {
      const content = serializeReviewNotes(nextDoc);
      void writeTextFile(paths.notesPath, content).then(() =>
        getFileMtime(paths.notesPath).then((mt) => {
          lastMtimeRef.current.notes = mt;
        }),
      );
    }
  }, []);

  const handleScrub = useCallback((tSec: number) => {
    setPlaying(false);
    const totalDur = computeProjectTimeline(historyRef.current.present).totalDurationSec;
    const clamped = Math.max(0, Math.min(totalDur, tSec));
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
    const engine = engineRef.current;
    if (engine) {
      engine.setManualCamera(null);
      setStatus(engine.renderAt(clamped));
    }
  }, []);

  // Action handlers wrapped cleanly for both UI buttons, keyboard shortcuts & debug hooks
  const handleUndo = useCallback(() => {
    if (!canUndo(historyRef.current)) return;
    const next = undoHistory(historyRef.current);
    historyRef.current = next;
    setHistory(next);
    const engine = engineRef.current;
    if (engine) setStatus(engine.syncProject(next.present));
  }, []);

  const handleRedo = useCallback(() => {
    if (!canRedo(historyRef.current)) return;
    const next = redoHistory(historyRef.current);
    historyRef.current = next;
    setHistory(next);
    const engine = engineRef.current;
    if (engine) setStatus(engine.syncProject(next.present));
  }, []);

  const handleAddKeyframe = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const pose = engine.getCurrentCameraPose();
    const cur = historyRef.current.present;
    const tl = computeProjectTimeline(cur);
    const ts = findSceneAtTime(tl, currentTimeRef.current);
    const localSec = Math.max(0, Math.min(ts.durationSec, currentTimeRef.current - ts.startSec));
    const next = upsertCameraKeyframe(
      cur,
      ts.scene.id,
      pose,
      { sec: Number(localSec.toFixed(2)) },
      aspectRef.current,
    );
    commitProject(next);
    engine.setManualCamera(null);
    setStatus(engine.renderAt(currentTimeRef.current));
  }, [commitProject]);

  const handleAutoAvoid = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const offsets = engine.computeAutoAvoidOffsets();
    const next = applyPlaceLabelOffsets(historyRef.current.present, offsets);
    commitProject(next);
  }, [commitProject]);

  const activeCaptionAnchorAtPlayhead = useCallback((): TimeAnchor => {
    const ts = activeTimedRef.current;
    const localSec = Math.max(0, Math.min(ts.durationSec, currentTimeRef.current - ts.startSec));
    const voiceRel = localSec - ts.scene.leadSec;
    if (snapToCaptions && voiceRel >= 0 && voiceRel <= ts.scene.voice.durationSec) {
      const cue = ts.scene.voice.captions.find((c) => voiceRel >= c.start && voiceRel <= c.end);
      if (cue && cue.text.trim().length >= 2) {
        return { keyword: cue.text.trim().slice(0, 6) };
      }
    }
    return { sec: Number(localSec.toFixed(2)) };
  }, [snapToCaptions]);

  const finishDraftRoute = useCallback(() => {
    const pts = draftRouteRef.current;
    if (pts.length < 2) {
      draftRouteRef.current = [];
      setDraftRoutePoints([]);
      setDraftRouteCursor(null);
      return;
    }
    const cur = historyRef.current.present;
    const tl = computeProjectTimeline(cur);
    const ts = findSceneAtTime(tl, currentTimeRef.current);
    const localSec = Math.max(0, Math.min(ts.durationSec, currentTimeRef.current - ts.startSec));
    const routeId = `r_${Date.now().toString(36).slice(-5)}`;
    const fromAnchor = activeCaptionAnchorAtPlayhead();
    const toAnchor: TimeAnchor = { sec: Number(Math.min(ts.durationSec, localSec + 3.0).toFixed(2)) };
    const next = addRouteWithEvent(
      cur,
      ts.scene.id,
      {
        id: routeId,
        kind: draftKindRef.current,
        faction: activeFactionRef.current,
        waypoints: pts.map(([lon, lat]) => [Number(lon.toFixed(4)), Number(lat.toFixed(4))] as [number, number]),
        widthPx: 5.0,
      },
      fromAnchor,
      toAnchor,
    );
    commitProject(next);
    draftRouteRef.current = [];
    setDraftRoutePoints([]);
    setDraftRouteCursor(null);
    setSelection({ kind: "route", routeId });
    toolRef.current = "select";
    setTool("select");
  }, [activeCaptionAnchorAtPlayhead, commitProject]);

  const cancelDraftRoute = useCallback(() => {
    draftRouteRef.current = [];
    setDraftRoutePoints([]);
    setDraftRouteCursor(null);
  }, []);

  const cycleDraftRouteKind = useCallback(() => {
    setDraftRouteKind((k) => ROUTE_KINDS[(ROUTE_KINDS.indexOf(k) + 1) % ROUTE_KINDS.length]!);
  }, []);

  const generateAllCovers = useCallback((): CoverRenderItem[] => {
    const engine = engineRef.current;
    if (!engine) return [];
    const specs: Array<{ id: CoverRenderItem["id"]; label: string; platform: string; width: number; height: number }> = [
      { id: "16:9", label: "横版主封面", platform: "B站 / YouTube", width: 1920, height: 1080 },
      { id: "4:3", label: "经典信息流", platform: "B站推荐 / 知乎", width: 1440, height: 1080 },
      { id: "3:4", label: "图文竖封", platform: "小红书 / 图文卡片", width: 1080, height: 1440 },
      { id: "9:16", label: "全屏竖版封面", platform: "抖音 / 视频号", width: 1080, height: 1920 },
    ];
    const generated = specs.map((s) => ({
      ...s,
      dataUrl: engine.captureCoverPNG(s.width, s.height),
    }));
    setCovers(generated);
    return generated;
  }, []);

  // Canvas-space single click & double click handler (used both by real mouse events & __mappieDebug)
  const handleCanvasClickPoint = useCallback(
    (sx: number, sy: number, isDoubleClick = false) => {
      const engine = engineRef.current;
      if (!engine) return;
      const curTool = toolRef.current;
      const curProj = historyRef.current.present;
      const ts = findSceneAtTime(computeProjectTimeline(curProj), currentTimeRef.current);
      const lonLat = engine.screenToLonLat(sx, sy);

      if (curTool === "place" && lonLat) {
        const placeId = `city_${Date.now().toString(36).slice(-5)}`;
        const placeNum = curProj.places.length + 1;
        const next = addPlaceToScene(curProj, ts.scene.id, {
          id: placeId,
          name: `新地名${placeNum}`,
          lon: Number(lonLat[0].toFixed(4)),
          lat: Number(lonLat[1].toFixed(4)),
          tier: "major",
        });
        commitProject(next);
        setSelection({ kind: "place", placeId });
        return;
      }

      if (curTool === "route" && lonLat) {
        if (isDoubleClick) {
          const pts = draftRouteRef.current;
          if (pts.length >= 1) {
            const last = pts[pts.length - 1]!;
            const nextPts = Math.hypot(last[0] - lonLat[0], last[1] - lonLat[1]) > 0.05 ? [...pts, lonLat] : pts;
            draftRouteRef.current = nextPts;
            setDraftRoutePoints(nextPts);
            finishDraftRoute();
          }
          return;
        }
        const nextPts = [...draftRouteRef.current, lonLat];
        draftRouteRef.current = nextPts;
        setDraftRoutePoints(nextPts);
        return;
      }

      if (curTool === "paint") {
        const hit = engine.hitTestTerritoryAtScreen(sx, sy);
        if (hit) {
          const next = paintTerritoryAtTime(
            curProj,
            ts.scene.id,
            hit.regionId,
            activeFactionRef.current,
            activeCaptionAnchorAtPlayhead(),
          );
          const nextScene = next.scenes.find((s) => s.id === ts.scene.id);
          const idx = nextScene?.territoryChanges.findIndex((c) => c.regionId === hit.regionId) ?? -1;
          commitProject(next);
          if (idx >= 0) {
            setSelection({ kind: "territory", sceneId: ts.scene.id, index: idx });
          }
        }
        return;
      }

      if (curTool === "select") {
        const hit = engine.hitTestEntityAtScreen(sx, sy);
        if (hit?.kind === "place") {
          setSelection({ kind: "place", placeId: hit.placeId });
        } else if (hit?.kind === "route" || hit?.kind === "route-waypoint") {
          setSelection({ kind: "route", routeId: hit.routeId });
        } else {
          setSelection({ kind: "none" });
        }
      }
    },
    [activeCaptionAnchorAtPlayhead, commitProject, finishDraftRoute],
  );

  // Initialize Three.js WebGPURenderer once on mount
  useEffect(() => {
    let disposed = false;
    const container = stageContainerRef.current;
    if (!container) return;

    const engine = new MapPieEngine();
    engineRef.current = engine;

    (async () => {
      const rect = container.getBoundingClientRect();
      await engine.init(container, Math.max(640, rect.width || 1280), Math.max(360, rect.height || 720));
      if (disposed) {
        engine.dispose();
        return;
      }
      const starter = createChinaStarterProject();
      await applyProjectToEngine(starter, null);

      const ff = await probeFfmpeg();
      if (!disposed) {
        setEncoderLabel(ff.available ? ff.preferredEncoder : isTauriRuntime() ? "未找到 FFmpeg" : "浏览器预览模式");
      }

      // Automation / headless benchmark & M3 verification debug bridge
      (window as unknown as { __mappieDebug?: unknown }).__mappieDebug = {
        waitForReady: () => Boolean(engineRef.current && engineRef.current.getStatus().tileCount >= 0),
        loadSample: async (key: SampleKey) => {
          if (key === "starter") {
            await applyProjectToEngine(createChinaStarterProject(), null);
          } else if (key === "ai-science") {
            await applyProjectToEngine(createAiScienceDemoProject(), null);
          } else if (key === "blank") {
            await applyProjectToEngine(createBlankChinaProject(), geoJsonRef.current);
          } else {
            const bundle = await loadXinhaiFromHost();
            const parsed = MappieProjectSchema.parse(JSON.parse(bundle.projectJson));
            const geo = bundle.territoriesGeojson ? (JSON.parse(bundle.territoriesGeojson) as GeoJsonFeatureCollection) : null;
            await applyProjectToEngine(parsed, geo, undefined, "/examples/xinhai-imported");
          }
          setSampleKey(key);
          return engine.getStatus();
        },
        resize: (w: number, h: number) => engine.resize(w, h),
        setOverlayVisible: (v: boolean) => engine.setOverlayVisible(v),
        setManualCamera: (override: Parameters<MapPieEngine["setManualCamera"]>[0]) => {
          engine.setManualCamera(override);
          return engine.getStatus();
        },
        setQuality: async (q: QualityPreset) => {
          setQualityPreset(q);
          await applyProjectToEngine(historyRef.current.present, geoJsonRef.current, q);
          return engine.getStatus();
        },
        setParams: (patch: Parameters<MapPieEngine["setProjectParams"]>[0]) => {
          engine.setProjectParams(patch);
          const cur = historyRef.current.present;
          const synced: MappieProject = {
            ...cur,
            meta: {
              ...cur.meta,
              renderMode: patch.renderMode ?? cur.meta.renderMode,
            },
            map: {
              ...cur.map,
              stylePreset: patch.stylePreset ?? cur.map.stylePreset,
              elevation: {
                ...cur.map.elevation,
                exaggeration: patch.exaggeration ?? cur.map.elevation.exaggeration,
                reliefHeightKm: patch.reliefHeightKm ?? cur.map.elevation.reliefHeightKm,
              },
              lighting: {
                sunAzimuthDeg: patch.sunAzimuthDeg ?? cur.map.lighting.sunAzimuthDeg,
                sunAltitudeDeg: patch.sunAltitudeDeg ?? cur.map.lighting.sunAltitudeDeg,
                shadowSoftness: patch.shadowSoftness ?? cur.map.lighting.shadowSoftness,
                ambientOcclusion: patch.ambientOcclusion ?? cur.map.lighting.ambientOcclusion,
              },
            },
          };
          setHistory((h) => replacePresentHistory(h, synced));
          return engine.getStatus();
        },
        renderAt: (tSec: number) => {
          currentTimeRef.current = tSec;
          setCurrentTime(tSec);
          return engine.renderAt(tSec);
        },
        renderCurrent: () => engine.renderCurrent(),
        capturePNG: () => engine.capturePNGDataUrl(),
        getStatus: () => engine.getStatus(),
        // Milestone 3 editor verification hooks
        setTool: (t: EditorTool) => {
          toolRef.current = t;
          setTool(t);
        },
        setAspectMode: (mode: "16:9" | "9:16") => {
          aspectRef.current = mode;
          setAspectMode(mode);
          engine.setActiveAspect(mode);
          return engine.getStatus();
        },
        clickCanvasNorm: (nx: number, ny: number, dbl = false) => {
          const el = stageContainerRef.current;
          const w = el?.clientWidth || 1280;
          const h = el?.clientHeight || 720;
          handleCanvasClickPoint(nx * w, ny * h, dbl);
          return engine.getStatus();
        },
        finishRoute: () => finishDraftRoute(),
        autoAvoid: () => {
          handleAutoAvoid();
          return engine.getStatus();
        },
        addKeyframe: () => {
          handleAddKeyframe();
          return engine.getStatus();
        },
        undo: () => handleUndo(),
        redo: () => handleRedo(),
        generateCovers: () => generateAllCovers(),
        closeCoverModal: () => setCovers(null),
        getProjectSummary: () => {
          const p = historyRef.current.present;
          const ts = findSceneAtTime(computeProjectTimeline(p), currentTimeRef.current);
          const s = ts.scene;
          return {
            places: p.places.length,
            routes: p.routes.length,
            scenes: p.scenes.length,
            activeSceneId: s.id,
            keyframes169: s.camera.length,
            keyframes916: s.camera916?.length ?? 0,
            territoryChanges: s.territoryChanges.length,
            routeEvents: s.routeEvents.length,
            collisionCount: engine.getStatus().collisionCount,
          };
        },
        // Milestone 5 Director Review verification hooks
        getWorkspaceMode: () => workspaceModeRef.current,
        setWorkspaceMode: (mode: WorkspaceMode) => {
          workspaceModeRef.current = mode;
          setWorkspaceMode(mode);
          return mode;
        },
        addReviewNote: (input: { timeSec: number; endSec?: number; comment: string; regionBox?: RegionBox }) => {
          const { doc, note } = addReviewNote(reviewDocRef.current, historyRef.current.present, {
            timeSec: input.timeSec,
            endSec: input.endSec,
            aspect: aspectRef.current,
            regionBox: input.regionBox,
            comment: input.comment,
          });
          persistReviewDoc(doc);
          setSelectedNoteId(note.id);
          handleScrub(note.timeSec);
          return note;
        },
        resolveReviewNote: (noteId: string, reply: string) => {
          const next = updateReviewNoteStatus(reviewDocRef.current, noteId, "resolved", reply);
          persistReviewDoc(next);
          return next.notes;
        },
        approveReviewNote: (noteId: string) => {
          const next = updateReviewNoteStatus(reviewDocRef.current, noteId, "approved");
          persistReviewDoc(next);
          return next.notes;
        },
        getReviewNotes: () => reviewDocRef.current.notes,
        getAiReviewPacket: () =>
          buildAiReviewPromptPacket(reviewDocRef.current, historyRef.current.present, ["open"]),
      };
    })().catch((err) => {
      console.error("Engine init error:", err);
      setLoadingMsg(`初始化失败: ${String(err)}`);
    });

    return () => {
      disposed = true;
      engine.dispose();
      engineRef.current = null;
    };
  }, [applyProjectToEngine, finishDraftRoute, generateAllCovers, handleAddKeyframe, handleAutoAvoid, handleCanvasClickPoint, handleRedo, handleScrub, handleUndo, persistReviewDoc]);

  // Resize viewport when container, aspectMode, or workspace layout changes
  useEffect(() => {
    const engine = engineRef.current;
    const outer = stageOuterRef.current;
    const frame = stageFrameRef.current;
    if (!engine || !outer || !frame) return;
    const updateSize = () => {
      const pw = Math.max(120, outer.clientWidth - 24);
      const ph = Math.max(120, outer.clientHeight - 24);
      const targetRatio = aspectMode === "16:9" ? 16 / 9 : 9 / 16;
      let w = pw;
      let h = w / targetRatio;
      if (h > ph) {
        h = ph;
        w = h * targetRatio;
      }
      frame.style.width = `${Math.floor(w)}px`;
      frame.style.height = `${Math.floor(h)}px`;
      engine.resize(Math.floor(w), Math.floor(h));
      engine.setActiveAspect(aspectMode);
      setStatus(engine.getStatus());
    };
    updateSize();
    const rafId = requestAnimationFrame(updateSize);
    const ro = new ResizeObserver(updateSize);
    ro.observe(outer);
    window.addEventListener("resize", updateSize);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", updateSize);
    };
  }, [aspectMode, ready, workspaceMode, reviewFeedOpen]);

  // Hot-reload file watcher (Tauri runtime): reloads project.mappie.json & review.notes.json on external Agent edits
  useEffect(() => {
    if (!ready || !hotReloadEnabled || !isTauriRuntime()) return;
    const timer = window.setInterval(async () => {
      const paths = syncPathsRef.current;
      if (!paths) return;
      try {
        const [projMt, notesMt] = await Promise.all([
          getFileMtime(paths.projectPath),
          getFileMtime(paths.notesPath),
        ]);
        if (projMt > 0 && projMt > lastMtimeRef.current.proj) {
          lastMtimeRef.current.proj = projMt;
          const rawProj = await readTextFile(paths.projectPath);
          const parsed = MappieProjectSchema.parse(JSON.parse(rawProj));
          commitProject(parsed);
          setHotReloadStatus("已检测到外部修改，画布已热重载");
        }
        if (notesMt > 0 && notesMt > lastMtimeRef.current.notes) {
          lastMtimeRef.current.notes = notesMt;
          const rawNotes = await readTextFile(paths.notesPath);
          const doc = parseReviewNotesJson(rawNotes, historyRef.current.present);
          persistReviewDoc(doc, false);
          setHotReloadStatus("已同步 AI 审片状态更新");
        }
      } catch {
        // Ignore transient half-written file reads
      }
    }, 1200);
    return () => window.clearInterval(timer);
  }, [commitProject, hotReloadEnabled, persistReviewDoc, ready]);

  // Milestone 6: Live Local Port Agent Bridge (Tauri native HTTP/MCP or Vite preview long-poll mirror)
  useEffect(() => {
    let disposed = false;
    let toastTimer: number | null = null;

    const showToast = (msg: string) => {
      setAgentToast(msg);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => setAgentToast(null), 4500);
    };

    const runCommand = (command: string, params: Record<string, unknown>) => {
      const host: AgentBridgeHost = {
        getProject: () => historyRef.current.present,
        commitProject: (next) => {
          commitProject(next);
          engineRef.current?.renderAt(currentTimeRef.current);
        },
        getAutoAvoidOffsets: () => engineRef.current?.computeAutoAvoidOffsets() ?? {},
        getCollisionCount: () => engineRef.current?.getStatus().collisionCount ?? 0,
        getReviewDoc: () => reviewDocRef.current,
        updateReviewStatus: (noteId, nextStatus, agentReply) => {
          const updatedDoc = updateReviewNoteStatus(reviewDocRef.current, noteId, nextStatus, agentReply);
          persistReviewDoc(updatedDoc);
          return updatedDoc.notes.find((n) => n.id === noteId) ?? null;
        },
        captureFrameForAgent: (tSec, opts) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          return engineRef.current.captureFrameForAgent(tSec, opts);
        },
        captureStoryboardStrip: (s0, s1, count, aspect) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          return engineRef.current.captureStoryboardStrip(s0, s1, count, aspect);
        },
        getCurrentTimeSec: () => currentTimeRef.current,
        renderAt: (tSec) => {
          const st = engineRef.current?.renderAt(tSec);
          if (st) setStatus(st);
          return st?.collisionCount ?? 0;
        },
        getAspectMode: () => aspectRef.current,
        getWorkspaceMode: () => workspaceModeRef.current,
      };

      const res = executeAgentBridgeCommand(command, params, host);
      const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
      setBridgeActivities((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          timestamp: ts,
          command,
          summary: res.ok ? res.summary : res.error,
          ok: res.ok,
        },
        ...prev.slice(0, 29),
      ]);
      if (res.ok && (command === "project_apply_patch" || command === "review_mark_resolved")) {
        showToast(`AI 直连更新：${res.summary}（Ctrl+Z 可撤回）`);
      }
      return res;
    };

    if (isTauriRuntime()) {
      let unlisten: (() => void) | null = null;
      void (async () => {
        unlisten = await listenBridgeRequests(async (req) => {
          const res = runCommand(req.command, req.params ?? {});
          await respondToBridgeRequest({
            requestId: req.requestId,
            ok: res.ok,
            data: res.ok ? res.data : null,
            error: res.ok ? undefined : res.error,
          });
        });
        const info = await getBridgeInfo();
        if (!disposed && info) {
          setBridgeInfo(info);
        }
      })();
      return () => {
        disposed = true;
        if (toastTimer !== null) window.clearTimeout(toastTimer);
        if (unlisten) unlisten();
      };
    }

    // Browser dev/preview fallback: long-poll Vite middleware so `node tools/verify-m6.mjs` or curl works seamlessly
    const origin = window.location.origin;
    const portNum = Number(window.location.port) || 5176;
    setBridgeInfo({
      running: true,
      port: portNum,
      url: origin,
      mcpUrl: `${origin}/mcp`,
      discoveryPath: "Browser Preview Mirror Bridge",
    });

    const ctrl = new AbortController();
    void (async () => {
      while (!disposed) {
        try {
          const resp = await fetch("/__bridge/poll", { signal: ctrl.signal });
          if (disposed) break;
          if (resp.status === 204 || !resp.ok) {
            if (!resp.ok) await new Promise((r) => setTimeout(r, 400));
            continue;
          }
          const job = (await resp.json()) as {
            requestId: string;
            command: string;
            params: Record<string, unknown>;
          };
          const res = runCommand(job.command, job.params ?? {});
          await fetch("/__bridge/reply", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              requestId: job.requestId,
              ok: res.ok,
              data: res.ok ? res.data : null,
              error: res.ok ? undefined : res.error,
            }),
            signal: ctrl.signal,
          });
        } catch {
          if (disposed || ctrl.signal.aborted) break;
          await new Promise((r) => setTimeout(r, 600));
        }
      }
    })();

    return () => {
      disposed = true;
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      ctrl.abort();
    };
  }, [commitProject, persistReviewDoc]);

  // Global keyboard shortcuts (guarded against inputs/textareas)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT";
      if (inInput) return;

      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
        return;
      }

      if (workspaceModeRef.current === "review") {
        const k = e.key.toLowerCase();
        if (k === "m") {
          e.preventDefault();
          setPlaying(false);
          setReviewFeedOpen(true);
          setComposerOpen(true);
        } else if (k === "b") {
          e.preventDefault();
          setPlaying(false);
          setReviewFeedOpen(true);
          setIsDrawingRegionBox((v) => !v);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const fps = historyRef.current.present.meta.fps || 30;
          const stepSec = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 1 / fps);
          handleScrub(currentTimeRef.current + stepSec);
        } else if (e.key === "Escape") {
          if (isDrawingBoxRef.current) setIsDrawingRegionBox(false);
          else setComposerOpen(false);
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleRedo();
        return;
      }

      const k = e.key.toLowerCase();
      if (k === "v") setTool("select");
      else if (k === "h") setTool("pan");
      else if (k === "p") setTool("place");
      else if (k === "r") setTool("route");
      else if (k === "f") setTool("paint");
      else if (k === "k") {
        e.preventDefault();
        handleAddKeyframe();
      } else if (e.key === "Enter" && toolRef.current === "route" && draftRouteRef.current.length >= 2) {
        e.preventDefault();
        finishDraftRoute();
      } else if (e.key === "Escape") {
        if (draftRouteRef.current.length > 0) cancelDraftRoute();
        else setSelection({ kind: "none" });
      } else if ((e.key === "Delete" || e.key === "Backspace") && selectionRef.current.kind !== "none") {
        const sel = selectionRef.current;
        const cur = historyRef.current.present;
        if (sel.kind === "place") {
          commitProject(deletePlace(cur, sel.placeId));
          setSelection({ kind: "none" });
        } else if (sel.kind === "route") {
          commitProject(deleteRoute(cur, sel.routeId));
          setSelection({ kind: "none" });
        } else if (sel.kind === "territory") {
          commitProject(deleteTerritoryChange(cur, sel.sceneId, sel.index));
          setSelection({ kind: "none" });
        } else if (sel.kind === "keyframe") {
          commitProject(deleteCameraKeyframe(cur, sel.sceneId, sel.index, sel.aspect));
          setSelection({ kind: "none" });
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [cancelDraftRoute, commitProject, finishDraftRoute, handleAddKeyframe, handleRedo, handleScrub, handleUndo]);

  // Playback loop (supports review speed multiplier)
  useEffect(() => {
    if (!playing || !ready) return;
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = ((now - lastTs) / 1000) * playbackSpeedRef.current;
      lastTs = now;
      setCurrentTime((prev) => {
        const next = prev + dt;
        const wrapped = next >= timeline.totalDurationSec ? 0 : next;
        const engine = engineRef.current;
        if (engine) {
          engine.setManualCamera(null);
          setStatus(engine.renderAt(wrapped));
        }
        return wrapped;
      });
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [playing, ready, timeline.totalDurationSec]);

  const handleSwitchSample = async (key: SampleKey) => {
    if (key === "starter") {
      setSampleKey("starter");
      await applyProjectToEngine(createChinaStarterProject(), geoJsonRef.current);
      return;
    }
    if (key === "ai-science") {
      setSampleKey("ai-science");
      await applyProjectToEngine(createAiScienceDemoProject(), geoJsonRef.current);
      return;
    }
    if (key === "blank") {
      setSampleKey("blank");
      await applyProjectToEngine(createBlankChinaProject(), geoJsonRef.current);
      return;
    }
    try {
      const bundle = await loadXinhaiFromHost();
      const parsed = MappieProjectSchema.parse(JSON.parse(bundle.projectJson));
      const geo = bundle.territoriesGeojson ? (JSON.parse(bundle.territoriesGeojson) as GeoJsonFeatureCollection) : null;
      setSampleKey("xinhai");
      await applyProjectToEngine(parsed, geo, undefined, "/examples/xinhai-imported");
    } catch (err) {
      alert(String(err));
    }
  };

  const handleSaveJson = () => {
    const json = JSON.stringify(project, null, 2) + "\n";
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.meta.id}.mappie.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJsonText = async (text: string) => {
    try {
      const raw = JSON.parse(text) as { notes?: unknown; scenes?: unknown };
      if (Array.isArray(raw.notes) && !Array.isArray(raw.scenes)) {
        const doc = parseReviewNotesJson(text, project);
        persistReviewDoc(doc);
        setReviewFeedOpen(true);
        if (doc.notes[0]) {
          setSelectedNoteId(doc.notes[0].id);
          handleScrub(doc.notes[0].timeSec);
        }
        return;
      }
      const parsed = MappieProjectSchema.parse(raw);
      setSampleKey("blank");
      await applyProjectToEngine(parsed, geoJsonRef.current);
    } catch (err) {
      alert(`JSON 工程格式校验失败: ${String(err)}`);
    }
  };

  const handleSnapshot = () => {
    const engine = engineRef.current;
    if (!engine) return;
    const url = engine.capturePNGDataUrl();
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.meta.id}-${project.meta.renderMode}.png`;
    a.click();
  };

  const handleExportMp4 = async () => {
    const engine = engineRef.current;
    if (!engine) return;
    if (!isTauriRuntime()) {
      alert("当前运行在纯浏览器预览模式，请使用 `pnpm tauri:dev` 或运行 `pnpm benchmark:export` 进行 1080p FFmpeg 硬件编码导出。");
      return;
    }
    try {
      setPlaying(false);
      const w = aspectMode === "16:9" ? 1920 : 1080;
      const h = aspectMode === "16:9" ? 1080 : 1920;
      const fps = project.meta.fps;
      const totalFrames = Math.min(300, timeline.totalFrames);
      const outPath = `E:/mappie-studio/out/${project.meta.id}-1080p.mp4`;
      const session = await startExportSession({ width: w, height: h, fps, totalFrames, outPath });
      engine.resize(w, h);
      engine.setManualCamera(null);

      for (let f = 0; f < totalFrames; f++) {
        engine.renderAt(f / fps);
        const rgba = engine.captureCompositeRGBA();
        await fetch(`http://127.0.0.1:${session.port}/frame`, {
          method: "POST",
          headers: { "X-Mappie-Token": session.token },
          body: rgba.buffer as ArrayBuffer,
        });
        if (f % 15 === 0) {
          setExportProgress(`导出中 (${session.encoder}): ${f}/${totalFrames}`);
        }
      }
      await fetch(`http://127.0.0.1:${session.port}/finish`, {
        method: "POST",
        headers: { "X-Mappie-Token": session.token },
      });
      const res = await finishExportSession();
      setExportProgress(`导出完成 (${res.framesWritten} 帧) -> ${res.outPath}`);
      setTimeout(() => setExportProgress(null), 6000);
    } catch (err) {
      setExportProgress(`导出失败: ${String(err)}`);
    }
  };

  const updateProjectLighting = (patch: {
    renderMode?: "2d" | "2.5d";
    stylePreset?: StylePreset;
    sunAzimuthDeg?: number;
    sunAltitudeDeg?: number;
    exaggeration?: number;
    reliefHeightKm?: number;
    shadowSoftness?: number;
    ambientOcclusion?: number;
  }) => {
    const next: MappieProject = {
      ...project,
      meta: { ...project.meta, renderMode: patch.renderMode ?? project.meta.renderMode },
      map: {
        ...project.map,
        stylePreset: patch.stylePreset ?? project.map.stylePreset,
        elevation: {
          ...project.map.elevation,
          exaggeration: patch.exaggeration ?? project.map.elevation.exaggeration,
          reliefHeightKm: patch.reliefHeightKm ?? project.map.elevation.reliefHeightKm,
        },
        lighting: {
          sunAzimuthDeg: patch.sunAzimuthDeg ?? project.map.lighting.sunAzimuthDeg,
          sunAltitudeDeg: patch.sunAltitudeDeg ?? project.map.lighting.sunAltitudeDeg,
          shadowSoftness: patch.shadowSoftness ?? project.map.lighting.shadowSoftness,
          ambientOcclusion: patch.ambientOcclusion ?? project.map.lighting.ambientOcclusion,
        },
      },
    };
    previewProjectDuringDrag(next);
  };

  const handleSelectReviewNote = (note: ReviewNote) => {
    setSelectedNoteId(note.id);
    if (note.aspect !== aspectMode) {
      setAspectMode(note.aspect);
      engineRef.current?.setActiveAspect(note.aspect);
    }
    handleScrub(note.timeSec);
  };

  const handleSubmitReviewNote = () => {
    if (!draftComment.trim()) return;
    const { doc, note } = addReviewNote(reviewDoc, project, {
      timeSec: currentTime,
      aspect: aspectMode,
      regionBox: draftRegionBox ?? undefined,
      comment: draftComment,
    });
    persistReviewDoc(doc);
    setSelectedNoteId(note.id);
    setDraftComment("");
    setDraftRegionBox(null);
    setIsDrawingRegionBox(false);
    setComposerOpen(false);
  };

  const handleExportNotesJson = () => {
    const json = serializeReviewNotes(reviewDoc);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.meta.id}.review.notes.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyAiReviewPacket = async (): Promise<boolean> => {
    const packet = buildAiReviewPromptPacket(reviewDoc, project, ["open"]);
    try {
      await navigator.clipboard.writeText(packet);
      return true;
    } catch {
      return false;
    }
  };

  const selectedNote = useMemo(
    () => reviewDoc.notes.find((n) => n.id === selectedNoteId) ?? null,
    [reviewDoc.notes, selectedNoteId],
  );

  const liveDragBox: RegionBox | null =
    isDrawingRegionBox && boxDragStart && boxDragCurrent
      ? clampRegionBox([
          Math.min(boxDragStart[0], boxDragCurrent[0]),
          Math.min(boxDragStart[1], boxDragCurrent[1]),
          Math.max(0.01, Math.abs(boxDragCurrent[0] - boxDragStart[0])),
          Math.max(0.01, Math.abs(boxDragCurrent[1] - boxDragStart[1])),
        ])
      : null;

  const visibleRegionOverlay = liveDragBox
    ? { box: liveDragBox, stroke: "#f87171", fill: "rgba(248, 113, 113, 0.16)", label: "松开完成画布圈选" }
    : composerOpen && draftRegionBox
      ? { box: draftRegionBox, stroke: "#fbbf24", fill: "rgba(251, 191, 36, 0.14)", label: "待保存问题区域" }
      : selectedNote?.regionBox && Math.abs(currentTime - selectedNote.timeSec) <= 2.5
        ? {
            box: selectedNote.regionBox,
            stroke: selectedNote.status === "resolved" ? "#34d399" : "#f87171",
            fill:
              selectedNote.status === "resolved"
                ? "rgba(52, 211, 153, 0.14)"
                : "rgba(248, 113, 113, 0.15)",
            label: `${selectedNote.id} · ${
              selectedNote.status === "resolved"
                ? "AI 已改待验"
                : selectedNote.status === "approved"
                  ? "已通过"
                  : "待 AI 改"
            }`,
          }
        : null;

  const cursorClass =
    workspaceMode === "review"
      ? isDrawingRegionBox
        ? "cursor-crosshair"
        : "cursor-grab active:cursor-grabbing"
      : tool === "pan"
        ? "cursor-grab active:cursor-grabbing"
        : tool === "place" || tool === "route" || tool === "paint"
          ? "cursor-crosshair"
          : "cursor-default";

  const openNoteCount = reviewDoc.notes.filter((n) => n.status === "open").length;
  const resolvedNoteCount = reviewDoc.notes.filter((n) => n.status === "resolved").length;

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f && f.name.endsWith(".json")) {
          f.text().then(handleImportJsonText);
        }
      }}
      className="flex h-screen w-screen flex-col bg-[#0e131a] text-[#e7e2d8]"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.mappie.json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) f.text().then(handleImportJsonText);
          e.target.value = "";
        }}
      />

      {/* Top Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-white/10 bg-[#131922] px-4">
        <div className="flex items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-[#3f9a8c]" />
            <span className="font-mono text-sm font-bold tracking-tight text-[#f4efe6]">MapPie Studio</span>
            <span className="rounded bg-[#3f9a8c]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#86d0c2]">
              v1.0
            </span>
          </div>

          {/* Minimal Director Review Mode vs Precision Edit Mode Switch */}
          <div className="ml-1 flex items-center rounded-md border border-white/15 bg-[#0b1017] p-0.5 text-xs">
            <button
              data-testid="mode-review"
              onClick={() => {
                workspaceModeRef.current = "review";
                setWorkspaceMode("review");
              }}
              className={`flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
                workspaceMode === "review"
                  ? "bg-[#e8c87a] font-semibold text-[#0b1218]"
                  : "text-[#9ca3af] hover:text-white"
              }`}
            >
              <Flag className="h-3 w-3" /> 审片模式
            </button>
            <button
              data-testid="mode-edit"
              onClick={() => {
                workspaceModeRef.current = "edit";
                setWorkspaceMode("edit");
                setIsDrawingRegionBox(false);
              }}
              className={`flex items-center gap-1 rounded px-2.5 py-1 font-medium transition ${
                workspaceMode === "edit"
                  ? "bg-[#3f9a8c] font-semibold text-[#0b1218]"
                  : "text-[#9ca3af] hover:text-white"
              }`}
            >
              <SlidersHorizontal className="h-3 w-3" /> 精修模式
            </button>
          </div>

          <div className="ml-1 flex items-center rounded-md border border-white/10 bg-[#0d1218] p-0.5 text-xs">
            <button
              onClick={() => handleSwitchSample("starter")}
              className={`flex items-center gap-1 rounded px-2 py-1 transition ${
                sampleKey === "starter" ? "bg-[#222d3b] text-[#f4efe6]" : "text-[#9ca3af] hover:text-white"
              }`}
            >
              <Mountain className="h-3.5 w-3.5" /> 演示
            </button>
            <button
              onClick={() => handleSwitchSample("xinhai")}
              className={`flex items-center gap-1 rounded px-2 py-1 transition ${
                sampleKey === "xinhai" ? "bg-[#222d3b] text-[#f4efe6]" : "text-[#9ca3af] hover:text-white"
              }`}
            >
              <FolderOpen className="h-3.5 w-3.5" /> 辛亥 39 场
            </button>
            <button
              data-testid="sample-ai-science"
              onClick={() => handleSwitchSample("ai-science")}
              className={`flex items-center gap-1 rounded px-2 py-1 transition ${
                sampleKey === "ai-science" ? "bg-[#222d3b] text-[#e8c87a]" : "text-[#9ca3af] hover:text-white"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" /> AI 科普
            </button>
            {workspaceMode === "edit" && (
              <button
                onClick={() => handleSwitchSample("blank")}
                className={`flex items-center gap-1 rounded px-2 py-1 transition ${
                  sampleKey === "blank" ? "bg-[#222d3b] text-[#f4efe6]" : "text-[#9ca3af] hover:text-white"
                }`}
              >
                <FilePlus2 className="h-3.5 w-3.5" /> 新建空白
              </button>
            )}
          </div>

          {workspaceMode === "edit" && (
            <>
              <button
                onClick={() => fileInputRef.current?.click()}
                title="导入 project.mappie.json"
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a222d] px-2 py-1 text-[11px] text-[#cbd5e1] hover:bg-[#232e3d]"
              >
                <Upload className="h-3 w-3" /> 导入
              </button>
              <button
                onClick={handleSaveJson}
                title="导出保存 project.mappie.json"
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a222d] px-2 py-1 text-[11px] text-[#cbd5e1] hover:bg-[#232e3d]"
              >
                <Save className="h-3 w-3" /> 保存
              </button>
              <span className="hidden font-mono text-[10px] text-[#64748b] xl:inline">{autosaveStatus}</span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2 text-xs">
          {workspaceMode === "edit" && (
            <div className="flex rounded-md border border-white/10 bg-[#0d1218] p-0.5">
              <button
                onClick={() => updateProjectLighting({ renderMode: "2d" })}
                className={`rounded px-2 py-1 font-mono font-semibold ${
                  project.meta.renderMode === "2d" ? "bg-[#3f9a8c] text-[#0b1218]" : "text-[#9ca3af]"
                }`}
              >
                2D
              </button>
              <button
                onClick={() => updateProjectLighting({ renderMode: "2.5d" })}
                className={`rounded px-2 py-1 font-mono font-semibold ${
                  project.meta.renderMode === "2.5d" ? "bg-[#e8c87a] text-[#0b1218]" : "text-[#9ca3af]"
                }`}
              >
                2.5D
              </button>
            </div>
          )}

          {/* 16:9 / 9:16 Switch */}
          <div className="flex rounded-md border border-white/10 bg-[#0d1218] p-0.5">
            <button
              onClick={() => setAspectMode("16:9")}
              className={`flex items-center gap-1 rounded px-2 py-1 ${
                aspectMode === "16:9" ? "bg-[#222d3b] text-white" : "text-[#9ca3af]"
              }`}
            >
              <Monitor className="h-3.5 w-3.5" /> 16:9
            </button>
            <button
              onClick={() => setAspectMode("9:16")}
              className={`flex items-center gap-1 rounded px-2 py-1 ${
                aspectMode === "9:16" ? "bg-[#222d3b] text-white" : "text-[#9ca3af]"
              }`}
            >
              <Smartphone className="h-3.5 w-3.5" /> 9:16
            </button>
          </div>

          {workspaceMode === "edit" && (
            <>
              <button
                onClick={() => {
                  const next = !showCollisions;
                  setShowCollisions(next);
                  engineRef.current?.setProjectParams({ showCollisions: next });
                  setStatus(engineRef.current?.getStatus() ?? null);
                }}
                className={`flex items-center gap-1 rounded-md border px-2 py-1 ${
                  showCollisions ? "border-[#e8c87a]/40 bg-[#e8c87a]/10 text-[#e8c87a]" : "border-white/10 text-[#9ca3af]"
                }`}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                防重叠 ({status?.collisionCount ?? 0})
              </button>

              <button
                onClick={() => {
                  engineRef.current?.setManualCamera(null);
                  setStatus(engineRef.current?.renderAt(currentTime) ?? null);
                }}
                title="重置镜头到当前时间轴"
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a222d] px-2 py-1 text-[#d1d5db] hover:bg-[#232e3d]"
              >
                <RotateCcw className="h-3.5 w-3.5" /> 归位
              </button>
            </>
          )}

          <button
            data-testid="btn-ai-modal"
            onClick={() => setActiveModal("ai")}
            title="AI 提示词模板 & JSON 自动修复向导"
            className="flex items-center gap-1 rounded-md border border-[#e8c87a]/35 bg-[#e8c87a]/10 px-2 py-1 text-[#e8c87a] hover:bg-[#e8c87a]/20"
          >
            <Sparkles className="h-3.5 w-3.5" /> AI 协创
          </button>

          <button
            data-testid="btn-qc-modal"
            onClick={() => setActiveModal("qc")}
            title="旁白多音字预检 · Rust STFT 哨音质检 · 合规署名"
            className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a222d] px-2 py-1 text-[#d1d5db] hover:bg-[#232e3d]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#86d0c2]" /> 质检
          </button>

          <button
            data-testid="btn-wikimedia-modal"
            onClick={() => setActiveModal("wikimedia")}
            title="Wikimedia Commons 公有领域老照片检索与画中画插入"
            className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a222d] px-2 py-1 text-[#d1d5db] hover:bg-[#232e3d]"
          >
            <ImagePlus className="h-3.5 w-3.5 text-[#e8c87a]" /> 老照片
          </button>

          {workspaceMode === "edit" && (
            <>
              <button
                onClick={generateAllCovers}
                className="flex items-center gap-1 rounded-md border border-[#e8c87a]/40 bg-[#e8c87a]/12 px-2.5 py-1 text-[#e8c87a] hover:bg-[#e8c87a]/22"
              >
                <ImageIcon className="h-3.5 w-3.5" /> 封面套装
              </button>

              <button
                onClick={handleSnapshot}
                className="flex items-center gap-1 rounded-md border border-white/10 bg-[#1a222d] px-2 py-1 text-[#d1d5db] hover:bg-[#232e3d]"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
            </>
          )}

          {workspaceMode === "review" && !reviewFeedOpen && (
            <button
              onClick={() => setReviewFeedOpen(true)}
              className="flex items-center gap-1 rounded-md border border-[#e8c87a]/35 bg-[#e8c87a]/10 px-2.5 py-1 text-[#e8c87a] hover:bg-[#e8c87a]/20"
            >
              <PanelRightOpen className="h-3.5 w-3.5" /> 备注 ({openNoteCount + resolvedNoteCount})
            </button>
          )}

          <button
            data-testid="btn-bridge-modal"
            onClick={() => setActiveModal("bridge")}
            title="本地 AI 端口直连 & 内置 MCP Server 控制台"
            className="flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300 hover:bg-emerald-500/20"
          >
            <Radio className="h-3 w-3 text-emerald-400" />
            <span>Bridge :{bridgeInfo?.port ?? 17420}</span>
          </button>

          <button
            onClick={handleExportMp4}
            className="flex items-center gap-1.5 rounded-md bg-[#3f9a8c] px-3 py-1 font-semibold text-[#0b1218] hover:bg-[#4eb3a3]"
          >
            <Download className="h-3.5 w-3.5" /> 导出 MP4
          </button>
        </div>
      </header>

      {/* Main Workspace */}
      <div className="flex min-h-0 flex-1">
        {workspaceMode === "edit" && (
          <LeftResourcePanel
            project={project}
            timeline={timeline}
            currentTime={currentTime}
            activeSceneId={activeTimedScene.scene.id}
            activeFactionId={activeFactionId}
            selection={selection}
            onSelectScene={(_, startSec) => handleScrub(startSec)}
            onAddScene={() => {
              const added = addSceneAfter(project, activeTimedScene.scene.id);
              commitProject(added.project);
              const nextTl = computeProjectTimeline(added.project);
              const addedTimed = nextTl.scenes.find((s) => s.scene.id === added.newSceneId);
              if (addedTimed) handleScrub(addedTimed.startSec + addedTimed.scene.leadSec);
            }}
            onDeleteScene={(sid) => commitProject(deleteScene(project, sid))}
            onSelectFaction={setActiveFactionId}
            onUpdateFaction={(id, patch) => commitProject(updateFaction(project, id, patch))}
            onAddFaction={(id, fac: Faction) => commitProject(addFaction(project, id, fac))}
            onSelectPlace={(placeId) => {
              const p = project.places.find((pl) => pl.id === placeId);
              setSelection({ kind: "place", placeId });
              if (p && engineRef.current) {
                engineRef.current.setManualCamera({
                  center: [p.lon, p.lat],
                  widthKm: 900,
                  pitchDeg: project.meta.renderMode === "2.5d" ? 40 : 0,
                });
                setStatus(engineRef.current.getStatus());
              }
            }}
            onTogglePlaceVisibility={(placeId) =>
              commitProject(togglePlaceInScene(project, activeTimedScene.scene.id, placeId))
            }
            onSelectRoute={(routeId) => setSelection({ kind: "route", routeId })}
          />
        )}

        {/* Center Stage: Interactive WebGPU Canvas (+ Floating Brushes in Edit Mode, Region Box Overlay in Review Mode) */}
        <main ref={stageOuterRef} className="relative flex min-w-0 flex-1 items-center justify-center bg-[#090d12]">
          {workspaceMode === "edit" && (
            <FloatingToolbar
              tool={tool}
              onSelectTool={(t) => {
                if (t !== "route" && draftRoutePoints.length > 0) cancelDraftRoute();
                setTool(t);
              }}
              onAddKeyframe={handleAddKeyframe}
              canUndo={canUndo(history)}
              canRedo={canRedo(history)}
              onUndo={handleUndo}
              onRedo={handleRedo}
              draftPointCount={draftRoutePoints.length}
              draftRouteKind={draftRouteKind}
              onCycleRouteKind={cycleDraftRouteKind}
              onFinishRoute={finishDraftRoute}
              onCancelRoute={cancelDraftRoute}
              activeFaction={
                project.factions[activeFactionId]
                  ? { id: activeFactionId, faction: project.factions[activeFactionId]! }
                  : undefined
              }
              hoveredRegionName={hoveredRegionName}
              showCameraPath={showCameraPath}
              onToggleCameraPath={() => setShowCameraPath((v) => !v)}
            />
          )}

          <div
            ref={stageFrameRef}
            className={`relative shrink-0 overflow-hidden rounded-lg border border-white/10 shadow-2xl ${cursorClass}`}
          >
            <div
              ref={stageContainerRef}
              onContextMenu={(e) => {
                e.preventDefault();
                if (workspaceMode === "edit" && tool === "route") cycleDraftRouteKind();
              }}
              onMouseDown={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;

                // Middle click or right click or pan tool -> pan
                if (e.button === 1 || e.button === 2 || tool === "pan" || workspaceMode === "review") {
                  dragRef.current = { kind: "pan", lastX: e.clientX, lastY: e.clientY, moved: false };
                  return;
                }
                if (e.button !== 0) return;

                if (tool === "select") {
                  const hit = engineRef.current?.hitTestEntityAtScreen(sx, sy) ?? null;
                  if (hit?.kind === "route-waypoint") {
                    setHistory((prev) => commitHistory(prev, prev.present));
                    dragRef.current = {
                      kind: "waypoint",
                      routeId: hit.routeId,
                      waypointIndex: hit.waypointIndex,
                      moved: false,
                    };
                    return;
                  }
                  if (hit?.kind === "place") {
                    setSelection({ kind: "place", placeId: hit.placeId });
                    setHistory((prev) => commitHistory(prev, prev.present));
                    dragRef.current = { kind: "place", placeId: hit.placeId, moved: false };
                    return;
                  }
                  if (hit?.kind === "route") {
                    setSelection({ kind: "route", routeId: hit.routeId });
                    return;
                  }
                  dragRef.current = { kind: "pan", lastX: e.clientX, lastY: e.clientY, moved: false };
                }
              }}
              onMouseMove={(e) => {
                const engine = engineRef.current;
                if (!engine) return;
                const rect = e.currentTarget.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;

                const drag = dragRef.current;
                if (drag) {
                  if (drag.kind === "pan") {
                    const dx = e.clientX - drag.lastX;
                    const dy = e.clientY - drag.lastY;
                    if (Math.hypot(dx, dy) > 2) drag.moved = true;
                    drag.lastX = e.clientX;
                    drag.lastY = e.clientY;
                    engine.panByPixels(dx, dy);
                    setStatus(engine.getStatus());
                    return;
                  }
                  const lonLat = engine.screenToLonLat(sx, sy);
                  if (!lonLat) return;
                  if (drag.kind === "place") {
                    drag.moved = true;
                    previewProjectDuringDrag(
                      updatePlace(historyRef.current.present, drag.placeId, {
                        lon: Number(lonLat[0].toFixed(4)),
                        lat: Number(lonLat[1].toFixed(4)),
                      }),
                    );
                    return;
                  }
                  if (drag.kind === "waypoint") {
                    drag.moved = true;
                    previewProjectDuringDrag(
                      moveRouteWaypoint(
                        historyRef.current.present,
                        drag.routeId,
                        drag.waypointIndex,
                        Number(lonLat[0].toFixed(4)),
                        Number(lonLat[1].toFixed(4)),
                      ),
                    );
                    return;
                  }
                }

                // Hover feedback for Route & Paint brushes
                if (workspaceMode === "edit" && tool === "route" && draftRoutePoints.length > 0) {
                  const lonLat = engine.screenToLonLat(sx, sy);
                  setDraftRouteCursor(lonLat);
                } else if (workspaceMode === "edit" && tool === "paint") {
                  const hit = engine.hitTestTerritoryAtScreen(sx, sy);
                  setHoveredRegionName(hit?.name ?? null);
                } else if (hoveredRegionName) {
                  setHoveredRegionName(null);
                }
              }}
              onMouseUp={(e) => {
                const drag = dragRef.current;
                dragRef.current = null;
                if (drag && drag.moved) return;

                if (
                  workspaceMode === "edit" &&
                  e.button === 0 &&
                  (tool === "place" || tool === "route" || tool === "paint" || tool === "select")
                ) {
                  const rect = e.currentTarget.getBoundingClientRect();
                  handleCanvasClickPoint(e.clientX - rect.left, e.clientY - rect.top, false);
                }
              }}
              onDoubleClick={(e) => {
                if (workspaceMode === "edit" && tool === "route") {
                  const rect = e.currentTarget.getBoundingClientRect();
                  handleCanvasClickPoint(e.clientX - rect.left, e.clientY - rect.top, true);
                }
              }}
              onMouseLeave={() => {
                dragRef.current = null;
                setDraftRouteCursor(null);
                setHoveredRegionName(null);
              }}
              onWheel={(e) => {
                e.preventDefault();
                engineRef.current?.zoomByFactor(e.deltaY > 0 ? 1.12 : 0.89);
                setStatus(engineRef.current?.getStatus() ?? null);
              }}
              className="h-full w-full"
            />

            {/* Director Review Region-Box Overlay (SVG sibling outside WebGPU canvas container) */}
            {(isDrawingRegionBox || visibleRegionOverlay) && (
              <svg
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                onMouseDown={(e) => {
                  if (!isDrawingRegionBox || e.button !== 0) return;
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                  setPlaying(false);
                  setBoxDragStart([nx, ny]);
                  setBoxDragCurrent([nx, ny]);
                }}
                onMouseMove={(e) => {
                  if (!isDrawingRegionBox || !boxDragStart) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
                  setBoxDragCurrent([nx, ny]);
                }}
                onMouseUp={() => {
                  if (!isDrawingRegionBox || !boxDragStart || !boxDragCurrent) return;
                  const finalized = clampRegionBox([
                    Math.min(boxDragStart[0], boxDragCurrent[0]),
                    Math.min(boxDragStart[1], boxDragCurrent[1]),
                    Math.max(0.02, Math.abs(boxDragCurrent[0] - boxDragStart[0])),
                    Math.max(0.02, Math.abs(boxDragCurrent[1] - boxDragStart[1])),
                  ]);
                  setDraftRegionBox(finalized);
                  setBoxDragStart(null);
                  setBoxDragCurrent(null);
                  setIsDrawingRegionBox(false);
                  setReviewFeedOpen(true);
                  setComposerOpen(true);
                }}
                className={`absolute inset-0 z-20 h-full w-full ${
                  isDrawingRegionBox ? "pointer-events-auto cursor-crosshair bg-black/15" : "pointer-events-none"
                }`}
              >
                {visibleRegionOverlay && (
                  <>
                    <rect
                      x={visibleRegionOverlay.box[0] * 100}
                      y={visibleRegionOverlay.box[1] * 100}
                      width={visibleRegionOverlay.box[2] * 100}
                      height={visibleRegionOverlay.box[3] * 100}
                      fill={visibleRegionOverlay.fill}
                      stroke={visibleRegionOverlay.stroke}
                      strokeWidth="0.45"
                      strokeDasharray="1.4 0.9"
                    />
                    <text
                      x={visibleRegionOverlay.box[0] * 100 + 0.8}
                      y={Math.max(3, visibleRegionOverlay.box[1] * 100 - 1.0)}
                      fill={visibleRegionOverlay.stroke}
                      fontSize="2.2"
                      fontFamily="monospace"
                      fontWeight="bold"
                    >
                      {visibleRegionOverlay.label}
                    </text>
                  </>
                )}
              </svg>
            )}
          </div>

          {!ready && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#090d12]/80">
              <div className="rounded-lg border border-white/10 bg-[#141b24] px-5 py-3 text-sm text-[#e8c87a]">
                {loadingMsg}
              </div>
            </div>
          )}

          {/* Bottom-right Telemetry Pill */}
          {status && (
            <div className="pointer-events-none absolute right-5 bottom-4 flex items-center gap-3 rounded-md border border-white/10 bg-[#0e141c]/85 px-3 py-1.5 font-mono text-[11px] text-[#cbd5e1] backdrop-blur">
              <span className="text-[#86d0c2]">{status.backend.toUpperCase()}</span>
              <span>·</span>
              <span>{status.elevationSource === "live-terrarium" ? `Terrarium DEM (${status.tileCount} 瓦片)` : "离线回退"}</span>
              <span>·</span>
              <span>视野 {Math.round(status.widthKm)} km</span>
              <span>·</span>
              <span>{status.renderMs} ms/帧</span>
            </div>
          )}

          {exportProgress && (
            <div className="absolute top-16 left-1/2 z-30 -translate-x-1/2 rounded-md border border-[#3f9a8c] bg-[#111923]/95 px-4 py-2 font-mono text-xs text-[#86d0c2] shadow-lg">
              {exportProgress}
            </div>
          )}

          {agentToast && (
            <div
              data-testid="agent-live-toast"
              className="pointer-events-none absolute top-4 left-1/2 z-30 -translate-x-1/2 rounded-md border border-emerald-400/50 bg-[#0d171c]/95 px-4 py-1.5 font-mono text-xs text-emerald-200 shadow-lg backdrop-blur"
            >
              {agentToast}
            </div>
          )}
        </main>

        {workspaceMode === "review" && reviewFeedOpen && (
          <ReviewFeedPanel
            project={project}
            notes={reviewDoc.notes}
            currentTime={currentTime}
            activeSceneId={activeTimedScene.scene.id}
            activeSceneTitle={activeTimedScene.scene.title}
            selectedNoteId={selectedNoteId}
            composerOpen={composerOpen}
            draftComment={draftComment}
            draftRegionBox={draftRegionBox}
            isDrawingBox={isDrawingRegionBox}
            hotReloadEnabled={hotReloadEnabled}
            hotReloadStatus={hotReloadStatus}
            onToggleComposer={(open) => {
              if (open) setPlaying(false);
              setComposerOpen(open);
            }}
            onChangeDraftComment={setDraftComment}
            onToggleDrawBox={() => {
              setPlaying(false);
              setIsDrawingRegionBox((v) => !v);
            }}
            onClearDraftRegionBox={() => setDraftRegionBox(null)}
            onSubmitNote={handleSubmitReviewNote}
            onSelectNote={handleSelectReviewNote}
            onUpdateStatus={(id, nextStatus, reply) =>
              persistReviewDoc(updateReviewNoteStatus(reviewDoc, id, nextStatus, reply))
            }
            onDeleteNote={(id) => {
              persistReviewDoc(deleteReviewNote(reviewDoc, id));
              if (selectedNoteId === id) setSelectedNoteId(null);
            }}
            onCopyAiPacket={handleCopyAiReviewPacket}
            onExportNotesJson={handleExportNotesJson}
            onImportNotesJson={(raw) => {
              try {
                const imported = parseReviewNotesJson(raw, project);
                persistReviewDoc(imported);
              } catch (err) {
                alert(`导入备注失败: ${String(err)}`);
              }
            }}
            onToggleHotReload={() => setHotReloadEnabled((v) => !v)}
            onCollapse={() => setReviewFeedOpen(false)}
          />
        )}

        {workspaceMode === "edit" && (
          <RightInspector
            project={project}
            activeScene={activeTimedScene.scene}
            selection={selection}
            collisionCount={status?.collisionCount ?? 0}
            onAutoAvoid={handleAutoAvoid}
            onUpdatePlace={(placeId, patch: Partial<Place>) => commitProject(updatePlace(project, placeId, patch))}
            onDeletePlace={(placeId) => {
              commitProject(deletePlace(project, placeId));
              setSelection({ kind: "none" });
            }}
            onUpdateRoute={(routeId, patch) => commitProject(updateRoute(project, routeId, patch))}
            onBindRouteKeyword={(routeId, which, keyword) =>
              commitProject(
                updateRouteEvent(project, activeTimedScene.scene.id, routeId, { [which]: { keyword } }),
              )
            }
            onDeleteRoute={(routeId) => {
              commitProject(deleteRoute(project, routeId));
              setSelection({ kind: "none" });
            }}
            onUpdateTerritoryChange={(sceneId, idx, patch: Partial<TerritoryChange>) =>
              commitProject(updateTerritoryChange(project, sceneId, idx, patch))
            }
            onBindTerritoryKeyword={(sceneId, idx, keyword) =>
              commitProject(updateTerritoryChange(project, sceneId, idx, { at: { keyword } }))
            }
            onDeleteTerritoryChange={(sceneId, idx) => {
              commitProject(deleteTerritoryChange(project, sceneId, idx));
              setSelection({ kind: "none" });
            }}
            onUpdateScene={(sceneId, patch: Partial<Scene>) => commitProject(updateScene(project, sceneId, patch))}
            getRegionName={(regionId) => engineRef.current?.getRegionName(regionId) ?? regionId}
            renderMode={project.meta.renderMode}
            stylePreset={project.map.stylePreset}
            onChangeStylePreset={(stylePreset) => updateProjectLighting({ stylePreset })}
            qualityPreset={qualityPreset}
            onChangeQualityPreset={async (q) => {
              if (q === qualityPreset) return;
              setQualityPreset(q);
              await applyProjectToEngine(project, geoJsonRef.current, q);
            }}
            sunAzimuth={project.map.lighting.sunAzimuthDeg}
            onChangeSunAzimuth={(sunAzimuthDeg) => updateProjectLighting({ sunAzimuthDeg })}
            sunAltitude={project.map.lighting.sunAltitudeDeg}
            onChangeSunAltitude={(sunAltitudeDeg) => updateProjectLighting({ sunAltitudeDeg })}
            exaggeration={project.map.elevation.exaggeration}
            onChangeExaggeration={(exaggeration) => updateProjectLighting({ exaggeration })}
            shadowSoftness={project.map.lighting.shadowSoftness}
            onChangeShadowSoftness={(shadowSoftness) => updateProjectLighting({ shadowSoftness })}
            ambientOcclusion={project.map.lighting.ambientOcclusion}
            onChangeAmbientOcclusion={(ambientOcclusion) => updateProjectLighting({ ambientOcclusion })}
            reliefHeightKm={project.map.elevation.reliefHeightKm}
            onChangeReliefHeightKm={(reliefHeightKm) => updateProjectLighting({ reliefHeightKm })}
            encoderLabel={encoderLabel}
          />
        )}
      </div>

      {/* Bottom Timeline: Minimal Review Timeline (default) vs Precision Multi-Track Timeline (edit) */}
      {workspaceMode === "review" ? (
        <MinimalReviewTimeline
          project={project}
          timeline={timeline}
          activeTimedScene={activeTimedScene}
          currentTime={currentTime}
          playing={playing}
          playbackSpeed={playbackSpeed}
          notes={reviewDoc.notes}
          selectedNoteId={selectedNoteId}
          isDrawingBox={isDrawingRegionBox}
          onTogglePlay={() => setPlaying((p) => !p)}
          onChangeSpeed={setPlaybackSpeed}
          onScrub={handleScrub}
          onStepFrame={(deltaFrames) => {
            const fps = project.meta.fps || 30;
            handleScrub(currentTime + deltaFrames / fps);
          }}
          onOpenComposer={() => {
            setPlaying(false);
            setReviewFeedOpen(true);
            setComposerOpen(true);
          }}
          onToggleDrawBox={() => {
            setPlaying(false);
            setReviewFeedOpen(true);
            setIsDrawingRegionBox((v) => !v);
          }}
          onSelectNote={handleSelectReviewNote}
        />
      ) : (
        <MultiTrackTimeline
          project={project}
          timeline={timeline}
          activeTimedScene={activeTimedScene}
          currentTime={currentTime}
          playing={playing}
          aspectMode={aspectMode}
          snapToCaptions={snapToCaptions}
          selection={selection}
          onTogglePlay={() => setPlaying((p) => !p)}
          onScrub={handleScrub}
          onToggleSnap={() => setSnapToCaptions((v) => !v)}
          onAddKeyframe={handleAddKeyframe}
          onResetPortraitCamera={(sid) => commitProject(clearPortraitCameraOverride(project, sid))}
          onSelectSelection={setSelection}
          onBindToKeyword={(keyword) => {
            if (selection.kind === "route") {
              commitProject(
                updateRouteEvent(project, activeTimedScene.scene.id, selection.routeId, {
                  from: { keyword },
                }),
              );
            } else if (selection.kind === "territory") {
              commitProject(
                updateTerritoryChange(project, selection.sceneId, selection.index, {
                  at: { keyword },
                }),
              );
            }
          }}
          getRegionName={(regionId) => engineRef.current?.getRegionName(regionId) ?? regionId}
        />
      )}

      {covers && (
        <CoverExportModal
          projectId={project.meta.id}
          covers={covers}
          onRegenerate={generateAllCovers}
          onClose={() => setCovers(null)}
        />
      )}

      {activeModal === "ai" && (
        <AiCoCreateModal
          onLoadProject={(nextProj) => {
            setSampleKey("blank");
            commitProject(nextProj);
            const fKeys = Object.keys(nextProj.factions);
            if (fKeys[0]) setActiveFactionId(fKeys[0]);
            setSelection({ kind: "none" });
            handleScrub(0);
          }}
          onClose={() => setActiveModal("none")}
        />
      )}

      {activeModal === "qc" && (
        <AudioPolyphoneQcModal
          project={project}
          onJumpToScene={(sceneId) => {
            const target = timeline.scenes.find((s) => s.scene.id === sceneId);
            if (target) handleScrub(target.startSec + target.scene.leadSec);
          }}
          onClose={() => setActiveModal("none")}
        />
      )}

      {activeModal === "wikimedia" && (
        <WikimediaPickerModal
          activeSceneId={activeTimedScene.scene.id}
          onAttachPhoto={(photo, pos) => {
            const next = attachPhotoAsScenePip(project, activeTimedScene.scene.id, photo, pos);
            commitProject(next);
            const engine = engineRef.current;
            if (engine) {
              void engine.preloadProjectMedia(next, "").then(() => {
                const mid = activeTimedScene.startSec + activeTimedScene.durationSec * 0.5;
                handleScrub(mid);
              });
            }
          }}
          onClose={() => setActiveModal("none")}
        />
      )}

      {activeModal === "bridge" && bridgeInfo && (
        <AgentBridgeModal
          bridgeInfo={bridgeInfo}
          activities={bridgeActivities}
          onClose={() => setActiveModal("none")}
        />
      )}
    </div>
  );
}
