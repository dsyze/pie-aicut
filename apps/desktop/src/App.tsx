import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronRight,
  Maximize2,
  Minimize2,
  PanelRightOpen,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  encodePcmToWavBase64,
  MapPieEngine,
  sharedSfxPlayer,
  synthesizeSfxPcm,
  type EngineStatus,
  type GeoJsonFeatureCollection,
  type PendingCodeMotionApproval,
  type SouthChinaSeaInsetData,
  type WaterGeoPack,
} from "@mappie/engine";
import {
  buildSpeedAudioSegments,
  collectProjectSfxCues,
  computeProjectTimeline,
  createAiScienceDemoProject,
  createBlankStudioProject,
  createChinaStarterProject,
  createProjectFromTemplate,
  DOWNLOADABLE_OFFICIAL_ASSETS,
  findSceneAtTime,
  getClipMediaTimeSec,
  MAP_KIT_ASSETS,
  MappieProjectSchema,
  resolveSceneAnchorSec,
  resolveTimeAnchor,
  type Faction,
  type MappieProject,
  type Place,
  type Route,
  type Scene,
  type StylePreset,
  type TerritoryChange,
  type TimeAnchor,
  TextClipSchema,
  type TextClip,
} from "@mappie/schema";
import { AboutModal } from "./components/AboutModal";
import { AgentBridgeModal, buildAgentConnectPrompt } from "./components/AgentBridgeModal";
import { useI18n } from "./i18n";
import { AssetsHub } from "./components/AssetsHub";
import { AudioPolyphoneQcModal } from "./components/AudioPolyphoneQcModal";
import { CoverExportModal } from "./components/CoverExportModal";
import { DownloadManagerPopover } from "./components/DownloadCenter";
import { EnvironmentNotice } from "./components/EnvironmentNotice";
import { FloatingToolbar } from "./components/FloatingToolbar";
import { HubNoticeBanner } from "./components/HubNoticeBanner";
import { LeftResourcePanel } from "./components/LeftResourcePanel";
import { MinimalReviewTimeline } from "./components/MinimalReviewTimeline";
import { MissingAssetsModal } from "./components/MissingAssetsModal";
import { MultiTrackTimeline } from "./components/MultiTrackTimeline";
import { ProjectHub } from "./components/ProjectHub";
import { PluginsHub } from "./components/PluginsHub";
import { RecorderDock } from "./components/RecorderDock";
import { ReviewFeedPanel } from "./components/ReviewFeedPanel";
import { ReviewRegionOverlay, type RegionDisplayOverlay } from "./components/ReviewRegionOverlay";
import { RightInspector } from "./components/RightInspector";
import { TitleBar } from "./components/TitleBar";
import {
  buildFallbackTimelineAudioQc,
  executeAgentBridgeCommandAsync,
  type AgentBridgeHost,
  type BridgeActivityEntry,
} from "./editor/agent-bridge";
import {
  createLocalAsset,
  filterAssets,
  installAssetFromSource,
  listInstalledAssets,
  listLocalSfxRecords,
} from "./editor/asset-manager";
import { AudioTrackPreviewPlayer, toggleSoloAudioTrack, type AudioTrackMutes } from "./editor/audio-preview";
import { initDownloadManager, onDownloadCompleted } from "./editor/download-manager";
import { notifyLocalAiChanged, summarizeLocalAiForHealth } from "./editor/local-ai";
import { ensureFontFaceLoaded, resolveAssetStoreUrl, syncInstalledFontFaces } from "./editor/font-loader";
import {
  buildMissingAssetsAiPrompt,
  detectMissingProjectAssets,
  replaceProjectAssetPath,
  type MissingAssetEntry,
} from "./editor/missing-assets";
import {
  collectEnvironmentIssues,
  formatEnvironmentResolvedSummary,
  type EnvironmentIssueId,
} from "./editor/environment-issues";
import {
  buildDraftProjectFromRecordingBundle,
  joinBundleMediaPath,
  normalizeBundlePath,
  parseRecordingBundleJson,
  parseRecordingEventsJsonl,
} from "./editor/recording-bundle";
import {
  syncPluginCatalog,
  type PluginCatalogItem,
} from "./editor/plugin-manager";
import {
  getSessionProject,
  loadRecentProjects,
  removeRecentProject,
  togglePinRecentProject,
  upsertRecentProject,
  type RecentProjectEntry,
} from "./editor/recent-projects";
import { loadProjectTerritories } from "./editor/project-territories";
import {
  addReviewNote,
  buildAiReviewPromptPacket,
  createEmptyReviewDoc,
  deleteReviewNote,
  formatTimecode,
  parseReviewNotesJson,
  reopenReviewNoteWithReason,
  restoreReviewNote,
  serializeReviewNotes,
  updateReviewNote,
  updateReviewNoteStatus,
  type RegionBox,
  type ReviewNote,
  type ReviewNotesDocument,
} from "./editor/review-notes";
import {
  bucketFromInstallHash,
  buildTelemetryPayload,
  dismissNoticeId,
  fetchBootstrap,
  getInstallHash,
  hasSentTelemetryToday,
  HUB_API_BASE,
  isHubOfflineEffective,
  loadDismissedNoticeIds,
  loadHubPrefs,
  mapPolicyToTelemetryChannel,
  markTelemetrySentToday,
  normalizeEncoderKind,
  saveHubPrefs,
  sendTelemetryPing,
  type BootstrapData,
  type HubPreferences,
  type TelemetryPingPayload,
} from "./editor/hub-client";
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
  deleteTextClip,
  upsertTextClip,
} from "./editor/project-ops";
import {
  beginRestoreLastSession,
  endRestoreLastSession,
  markExporting,
  saveLastSession,
  takeInterruptedExport,
} from "./editor/last-session";
import {
  PRESET_TEMPLATE_ASSET_IDS,
  QUALITY_CONFIG,
  type CoverRenderItem,
  type EditorTool,
  type PresetTemplateKey,
  type QualityPreset,
  type SampleKey,
  type SelectionState,
} from "./editor/types";
import {
  assetsReadMotionBundle,
  assetsSetCodeTrust,
  cancelExportSession,
  checkMediaFilesExist,
  createProjectFile,
  detectAudioSilences,
  analyzeMusicBeats,
  detectHostPlatform,
  ensureVideoProxy,
  finishExportSession,
  getBridgeInfo,
  getDefaultExportOutputPath,
  getFileMtime,
  getHubRuntimeInfo,
  inspectAudioTracksQc,
  inspectEncodePreviewClip,
  inspectProbeMedia,
  inspectRenderAudioClip,
  inspectWriteScratchBase64,
  materializeSfxWav,
  isMacOS,
  isTauriRuntime,
  listenBridgeRequests,
  listenRecorderImportBundle,
  listenRecorderOpenPlugins,
  listenRecordingHandoff,
  loadXinhaiFromHost,
  localAiGetPronunciations,
  localAiGetStatus,
  localAiSavePronunciations,
  localAiTtsListVoices,
  mediaAnalyzeTalkingHead,
  mediaIndexVisual,
  mediaSynthesizeVoice,
  mixAudioAndMux,
  pickMediaFile,
  pluginsListInstalled,
  pluginsRuntimeStatus,
  postExportFrame,
  postExportRepeat,
  probeAsr,
  probeFfmpeg,
  readTextFile,
  recorderBarOpen,
  resolveWorkspaceReviewPaths,
  respondToBridgeRequest,
  revealInExplorer,
  signalExportFinish,
  startExportSession,
  transcribeMedia,
  writeTextFile,
  type AsrCapabilities,
  type AudioMixConfig,
  type AudioSliceTrackDto,
  type BgmSpec,
  type BridgeInfo,
  type FfmpegCapabilities,
  type HubRuntimeInfoDto,
  type SfxClipSpec,
  type VideoAudioClipSpec,
  type VoiceClipSpec,
  type WorkspaceSyncPaths,
} from "./tauri-bridge";

const AUTOSAVE_KEY = "pie-aicut:autosave:v1";
const REVIEW_STORAGE_PREFIX = "pie-aicut:review-notes:v1:";
const REVIEW_PANEL_WIDTH_KEY = "pie-aicut:review-panel-width:v1";
const MASTER_VOLUME_KEY = "pie-aicut:master-volume:v1";
const ROUTE_KINDS: Array<Route["kind"]> = ["attack", "retreat", "dashed", "railway"];

function loadReviewPanelWidth(): number {
  try {
    const str = localStorage.getItem(REVIEW_PANEL_WIDTH_KEY);
    if (str === null || str.trim() === "") return 352;
    const raw = Number(str);
    if (Number.isFinite(raw) && raw >= 280 && raw <= 480) return Math.round(raw);
  } catch {
    // ignore
  }
  return 352;
}

function loadMasterVolume(): number {
  try {
    const str = localStorage.getItem(MASTER_VOLUME_KEY);
    if (str === null || str.trim() === "") return 1;
    const raw = Number(str);
    if (Number.isFinite(raw) && raw >= 0 && raw <= 1) return raw;
  } catch {
    // ignore
  }
  return 1;
}

type WorkspaceMode = "review" | "edit";
type AppView = "hub" | "studio";

function countOpenNotesInStorage(projectId: string): number {
  try {
    const raw = localStorage.getItem(`${REVIEW_STORAGE_PREFIX}${projectId}`);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { notes?: Array<{ status?: string }> };
    if (!Array.isArray(parsed.notes)) return 0;
    return parsed.notes.filter((n) => n.status === "open").length;
  } catch {
    return 0;
  }
}

function collectOfficialAssetIdsFromProject(project: MappieProject): string[] {
  const ids = new Set<string>();
  const addFromUri = (uri: string | undefined) => {
    if (!uri) return;
    const m = uri.trim().match(/^asset:\/\/official\/([^/?#]+)/i);
    if (m?.[1]) ids.add(m[1]);
  };
  addFromUri(project.audio?.bgm?.file);
  for (const sc of project.scenes) {
    addFromUri(sc.voice.file);
    for (const vc of sc.videoClips ?? []) addFromUri(vc.file);
    for (const ic of sc.imageClips ?? []) addFromUri(ic.file);
  }
  if (project.meta.id === "xinhai-1911") {
    ids.add("geopack-china-cycles-8k");
    ids.add("media-xinhai-audio-pack");
  }
  return Array.from(ids);
}

function resolveProjectLocalPath(file: string, projectFilePath?: string): string {
  const trimmed = file.trim();
  if (!trimmed) return "";
  if (/^([a-zA-Z]:[\\/]|\/|https?:\/\/|blob:|data:|asset:\/\/)/i.test(trimmed)) return trimmed;
  const normProj = projectFilePath ? projectFilePath.replace(/\\/g, "/") : "";
  const baseDir = normProj.includes("/") ? normProj.slice(0, normProj.lastIndexOf("/")) : "";
  if (!baseDir) return trimmed;
  return `${baseDir}/${trimmed.replace(/^\.\//, "")}`;
}

function hasProjectMediaClips(project: MappieProject): boolean {
  return project.scenes.some(
    (s) => (s.videoClips?.length ?? 0) > 0 || (s.imageClips?.length ?? 0) > 0,
  );
}

function resolveProjectAudioTracks(
  project: MappieProject,
  projectFilePath?: string,
): AudioSliceTrackDto[] {
  const tl = computeProjectTimeline(project);
  const resolveFile = (f: string) => resolveProjectLocalPath(f, projectFilePath);

  const tracks: AudioSliceTrackDto[] = [];
  for (const ts of tl.scenes) {
    if (ts.scene.voice.file) {
      tracks.push({
        id: `voice:${ts.scene.id}`,
        kind: "voice",
        file: resolveFile(ts.scene.voice.file),
        startSec: ts.voiceStartSec,
        durationSec: ts.scene.voice.durationSec,
        gain: 1.0,
      });
    }
    for (const vc of ts.scene.videoClips ?? []) {
      if (vc.muted || (vc.volume ?? 1) <= 0.001) continue;
      const tFrom = resolveSceneAnchorSec(project, ts, vc.from);
      const tTo = resolveSceneAnchorSec(project, ts, vc.to);
      const clipDur = Math.max(0.05, tTo - tFrom);
      const resolvedVideo = resolveFile(vc.file);
      if (!resolvedVideo) continue;
      const speedContext = { clipGlobalStartSec: ts.startSec + tFrom, beats: project.audio?.beatGrid?.beats };
      tracks.push({
        id: `video:${ts.scene.id}:${vc.id}`,
        kind: "video",
        file: resolvedVideo,
        startSec: ts.startSec + tFrom,
        durationSec: clipDur,
        sourceOffsetSec: vc.trimInSec ?? 0,
        playbackRate: vc.playbackRate ?? 1,
        speedSegments: buildSpeedAudioSegments(vc, 0, tTo - tFrom, tTo - tFrom, speedContext),
        gain: vc.volume ?? 1,
        audioFadeSec: vc.audioFadeSec,
      });
    }
  }
  if (project.audio?.bgm?.file) {
    tracks.push({
      id: "bgm:main",
      kind: "bgm",
      file: resolveFile(project.audio.bgm.file),
      startSec: 0,
      durationSec: tl.totalDurationSec,
      gain: project.audio.bgm.duckGain ?? project.audio.bgm.openGain ?? 0.25,
    });
  }
  return tracks;
}

const materializedSfxWavCache = new Map<string, string>();

async function materializeBuiltinSfxWav(cue: {
  sfx: string;
  pitch: number;
  durationSec: number;
  variant: number;
}): Promise<string> {
  const cacheKey = `${cue.sfx}|${cue.pitch.toFixed(3)}|${cue.durationSec.toFixed(3)}|v${cue.variant}`;
  const pcm = synthesizeSfxPcm(cue.sfx, {
    sampleRate: 48000,
    pitch: cue.pitch,
    durationSec: cue.durationSec,
    variant: cue.variant,
  });
  if (!pcm) return "";
  try {
    // Always call backend materializeSfxWav (idempotent on disk in dedicated pie-aicut-sfx-cache/)
    // so even if OS cleans %TEMP%, the WAV is guaranteed to exist before FFmpeg runs.
    const b64 = encodePcmToWavBase64(pcm);
    const written = await materializeSfxWav(cacheKey, b64);
    materializedSfxWavCache.set(cacheKey, written.filePath);
    return written.filePath;
  } catch (err) {
    console.warn(`[sfx] Failed to materialize builtin SFX "${cue.sfx}":`, err);
    return materializedSfxWavCache.get(cacheKey) ?? "";
  }
}

async function resolveProjectAudioTracksWithSfx(
  project: MappieProject,
  projectFilePath?: string,
  range?: { startSec: number; endSec: number },
): Promise<AudioSliceTrackDto[]> {
  const tracks = resolveProjectAudioTracks(project, projectFilePath);
  const resolveFile = (f: string) => resolveProjectLocalPath(f, projectFilePath);

  const cues = collectProjectSfxCues(project);
  const filteredCues = range
    ? cues.filter((c) => c.timeSec + Math.max(0.05, c.durationSec) > range.startSec && c.timeSec < range.endSec)
    : cues;
  const hasLocalSfxCue = filteredCues.some((c) => !c.builtin && /^asset:\/\/(local|official|community)\//i.test(c.sfx));
  const localDurationMap = hasLocalSfxCue
    ? new Map((await listLocalSfxRecords()).map((s) => [s.id.toLowerCase(), s.durationSec]))
    : null;
  for (const cue of filteredCues) {
    if (cue.builtin) {
      const wavPath = await materializeBuiltinSfxWav(cue);
      if (wavPath) {
        tracks.push({
          id: cue.id,
          kind: "sfx",
          file: wavPath,
          startSec: cue.timeSec,
          durationSec: cue.durationSec,
          gain: cue.volume,
        });
      }
    } else {
      const resolved = resolveFile(cue.sfx);
      if (resolved) {
        const localDur = localDurationMap?.get(cue.sfx.trim().toLowerCase());
        const durationSec = localDur ? Math.max(cue.durationSec, localDur) : Math.max(cue.durationSec, 2.0);
        tracks.push({
          id: cue.id,
          kind: "sfx",
          file: resolved,
          startSec: cue.timeSec,
          durationSec,
          playbackRate: cue.pitch,
          gain: cue.volume,
        });
      }
    }
  }
  return tracks;
}

interface ExportJobRecord {
  jobId: string;
  status: "running" | "muxing" | "done" | "failed" | "cancelled";
  stage: string;
  projectId: string;
  projectTitle: string;
  outputPath: string;
  outNoBgmPath: string | null;
  width: number;
  height: number;
  fps: number;
  aspect: "16:9" | "9:16";
  startSec: number;
  endSec: number;
  durationSec: number;
  totalFrames: number;
  renderedFrames: number;
  percent: number;
  startedAtMs: number;
  elapsedSec: number;
  etaSec: number | null;
  encoder: string;
  bytes: number | null;
  integratedLufs: number | null;
  truePeakDb: number | null;
  perf?: {
    renderMsAvg: number;
    readbackMsAvg: number;
    uploadMsAvg: number;
    effectiveFps: number;
    uniqueFrames: number;
    repeatedFrames: number;
    frameMismatch?: number;
    frameRecovered?: number;
  };
  error: string | null;
}

async function buildExportAudioMixConfig(
  project: MappieProject,
  projectFilePath: string | undefined,
  videoPath: string,
  outPath: string,
  rangeStartSec: number,
  rangeEndSec: number,
  alsoExportNoBgm: boolean,
): Promise<AudioMixConfig> {
  const tl = computeProjectTimeline(project);
  const resolveFile = (f: string) => resolveProjectLocalPath(f, projectFilePath);
  const s0 = Math.max(0, rangeStartSec);
  const s1 = Math.max(s0 + 0.1, rangeEndSec);
  const dur = Number((s1 - s0).toFixed(3));

  const voiceClips: VoiceClipSpec[] = [];
  const videoAudioClips: VideoAudioClipSpec[] = [];

  for (const ts of tl.scenes) {
    if (ts.scene.voice.file && ts.scene.voice.durationSec > 0) {
      const cStart = ts.voiceStartSec;
      const cEnd = cStart + ts.scene.voice.durationSec;
      if (cEnd > s0 && cStart < s1) {
        const oStart = Math.max(cStart, s0);
        const oEnd = Math.min(cEnd, s1);
        voiceClips.push({
          file: resolveFile(ts.scene.voice.file),
          startSec: Number((oStart - s0).toFixed(3)),
          durationSec: Number((oEnd - oStart).toFixed(3)),
          sourceOffsetSec: Number((oStart - cStart).toFixed(3)),
        });
      }
    }
    for (const vc of ts.scene.videoClips ?? []) {
      if (vc.muted || (vc.volume ?? 1) <= 0.001) continue;
      const tFrom = resolveSceneAnchorSec(project, ts, vc.from);
      const tTo = resolveSceneAnchorSec(project, ts, vc.to);
      if (tTo <= tFrom) continue;
      const cStart = ts.startSec + tFrom;
      const cEnd = cStart + (vc.speedRamp ? tTo - tFrom : Math.max(0.05, tTo - tFrom));
      if (cEnd <= s0 || cStart >= s1) continue;
      const oStart = Math.max(cStart, s0);
      const oEnd = Math.min(cEnd, s1);
      const resolvedVideo = resolveFile(vc.file);
      if (!resolvedVideo) continue;
      const speedContext = { clipGlobalStartSec: cStart, beats: project.audio?.beatGrid?.beats };
      const sourceOffset = getClipMediaTimeSec(vc, oStart - cStart, tTo - tFrom, speedContext);
      videoAudioClips.push({
        file: resolvedVideo,
        startSec: oStart - s0,
        durationSec: oEnd - oStart,
        sourceOffsetSec: sourceOffset,
        playbackRate: vc.playbackRate ?? 1,
        speedSegments: buildSpeedAudioSegments(vc, oStart - cStart, oEnd - cStart, tTo - tFrom, speedContext),
        gain: vc.volume ?? 1,
        audioFadeSec: vc.audioFadeSec,
      });
    }
  }

  const sfxClips: SfxClipSpec[] = [];
  const cues = collectProjectSfxCues(project);
  for (const cue of cues) {
    if (cue.timeSec < s0 - 0.01 || cue.timeSec >= s1) continue;
    const file = cue.builtin ? await materializeBuiltinSfxWav(cue) : resolveFile(cue.sfx);
    if (file) {
      sfxClips.push({
        file,
        startSec: Number(Math.max(0, cue.timeSec - s0).toFixed(3)),
        gain: cue.volume,
        pitch: cue.builtin ? 1.0 : cue.pitch,
      });
    }
  }

  let bgm: BgmSpec | undefined;
  if (project.audio?.bgm?.file) {
    bgm = {
      file: resolveFile(project.audio.bgm.file),
      loopBgm: project.audio.bgm.loop ?? true,
      duckGain: project.audio.bgm.duckGain ?? 0.18,
      openGain: project.audio.bgm.openGain ?? 0.55,
      fadeSec: project.audio.bgm.fadeSec ?? 0.35,
      sourceOffsetSec: Number(s0.toFixed(3)),
    };
  }

  const outNoBgmPath =
    alsoExportNoBgm && bgm
      ? outPath.replace(/\.mp4$/i, "-nobgm.mp4")
      : undefined;

  return {
    videoPath,
    outPath,
    outNoBgmPath,
    totalDurationSec: dur,
    voiceClips,
    bgm,
    sfxClips,
    videoAudioClips,
    targetLufs: project.audio?.targetLufs ?? -14.0,
    truePeakDb: project.audio?.truePeakDb ?? -1.5,
    deleteSourceVideo: true,
  };
}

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
  | { kind: "text"; sceneId: string; textId: string; grabX: number; grabY: number; moved: boolean }
  | null;

export default function App() {
  const { locale, t } = useI18n();
  /** Read by async callbacks (hub samples, Agent bridge) that create projects from official templates. */
  const uiLocaleRef = useRef(locale);
  uiLocaleRef.current = locale;
  const stageOuterRef = useRef<HTMLElement | null>(null);
  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const stageContainerRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<MapPieEngine | null>(null);
  const audioPreviewRef = useRef<AudioTrackPreviewPlayer | null>(null);
  if (!audioPreviewRef.current) {
    audioPreviewRef.current = new AudioTrackPreviewPlayer();
  }
  const dragRef = useRef<DragInteraction>(null);

  const [view, setView] = useState<AppView>("hub");
  const [hubTab, setHubTab] = useState<"projects" | "assets" | "plugins">("projects");
  const [recorderOpen, setRecorderOpen] = useState(false);
  const [pendingHandoffBundlePath, setPendingHandoffBundlePath] = useState<string | null>(null);
  const [pluginUpdateCount, setPluginUpdateCount] = useState(0);
  const [runningPluginCount, setRunningPluginCount] = useState(0);
  const [installedOfficialPluginIds, setInstalledOfficialPluginIds] = useState<string[]>([]);
  const installedOfficialPluginIdsRef = useRef<string[]>([]);
  installedOfficialPluginIdsRef.current = installedOfficialPluginIds;
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>(() => loadRecentProjects());

  const [history, setHistory] = useState<HistoryState<MappieProject>>(() =>
    createHistory(createBlankStudioProject({ locale })),
  );
  const project = history.present;
  const [ready, setReady] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState("正在初始化渲染画布...");
  const [status, setStatus] = useState<EngineStatus | null>(null);
  // The UI only reads `collisionCount` (and `backend`) from engine status. Skip state updates when
  // neither changed so pan/zoom/resize/hover/scrub never re-render the whole App tree for nothing.
  const publishEngineStatus = useCallback((next: EngineStatus | null) => {
    setStatus((old) =>
      old && next && old.collisionCount === next.collisionCount && old.backend === next.backend
        ? old
        : next,
    );
  }, []);

  const [playing, setPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [currentTime, setCurrentTime] = useState(0);
  const [audioMutes, setAudioMutes] = useState<AudioTrackMutes>({ voice: false, bgm: false, sfx: false });
  const [audioLevel, setAudioLevel] = useState(0);
  const [waveformRev, setWaveformRev] = useState(0);
  const audioMutesRef = useRef<AudioTrackMutes>(audioMutes);
  audioMutesRef.current = audioMutes;
  const [aspectMode, setAspectMode] = useState<"16:9" | "9:16">("16:9");
  const [qualityPreset, setQualityPreset] = useState<QualityPreset>("z7");
  const [encoderLabel, setEncoderLabel] = useState("探测中...");
  const [ffmpegCaps, setFfmpegCaps] = useState<FfmpegCapabilities | null>(null);
  const ffmpegCapsRef = useRef<FfmpegCapabilities | null>(null);
  ffmpegCapsRef.current = ffmpegCaps;
  const [asrCaps, setAsrCaps] = useState<AsrCapabilities | null>(null);
  const asrCapsRef = useRef<AsrCapabilities | null>(null);
  asrCapsRef.current = asrCaps;
  const [renderBackend, setRenderBackend] = useState<"webgpu" | "webgl2">("webgpu");
  const [envModalOpen, setEnvModalOpen] = useState(false);
  const [envModalFocusId, setEnvModalFocusId] = useState<EnvironmentIssueId | null>(null);
  const [envRechecking, setEnvRechecking] = useState(false);

  // Milestone 5: Minimal Director Review Studio (default workspace mode)
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>("review");
  const [reviewDoc, setReviewDoc] = useState<ReviewNotesDocument>(() =>
    createEmptyReviewDoc(createBlankStudioProject({ locale })),
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [hoveredNoteId, setHoveredNoteId] = useState<string | null>(null);
  const [composerOpen, setComposerOpen] = useState(false);
  const [draftComment, setDraftComment] = useState("");
  const [draftRegionBox, setDraftRegionBox] = useState<RegionBox | null>(null);
  const [isDrawingRegionBox, setIsDrawingRegionBox] = useState(false);
  const [hotReloadStatus, setHotReloadStatus] = useState<string | null>(null);
  const [reviewPanelCollapsed, setReviewPanelCollapsed] = useState(false);
  const [reviewPanelWidth, setReviewPanelWidth] = useState<number>(() => loadReviewPanelWidth());
  const [immersivePreview, setImmersivePreview] = useState(false);
  const [loopPlayback, setLoopPlayback] = useState(false);
  const [masterVolume, setMasterVolume] = useState<number>(() => loadMasterVolume());
  const [masterMuted, setMasterMuted] = useState(false);
  const [hasManualCamera, setHasManualCamera] = useState(false);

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
  const [bridgeModalOpen, setBridgeModalOpen] = useState(false);
  const [aboutModalOpen, setAboutModalOpen] = useState(false);
  const [audioQcModalOpen, setAudioQcModalOpen] = useState(false);
  const [globalPronunciations, setGlobalPronunciations] = useState<Record<string, string>>({});

  const openAudioQcModal = useCallback(async () => {
    setAudioQcModalOpen(true);
    try {
      const cfg = await localAiGetPronunciations();
      setGlobalPronunciations(cfg.entries ?? {});
    } catch {
      // ignore read failure in web preview if bridge server unavailable
    }
  }, []);
  const [bridgeInfo, setBridgeInfo] = useState<BridgeInfo | null>(null);
  const bridgeInfoRef = useRef<BridgeInfo | null>(null);
  bridgeInfoRef.current = bridgeInfo;
  const [bridgeActivities, setBridgeActivities] = useState<BridgeActivityEntry[]>([]);
  const bridgeActivitiesCountRef = useRef(0);
  bridgeActivitiesCountRef.current = bridgeActivities.length;
  const renderBackendRef = useRef<"webgpu" | "webgl2">("webgpu");
  renderBackendRef.current = renderBackend;
  const [agentToast, setAgentToast] = useState<string | null>(null);
  const [projectSwitchToast, setProjectSwitchToast] = useState<{
    fromId: string;
    fromTitle: string;
    fromFilePath?: string;
    fromSnapshot: MappieProject;
    toTitle: string;
    toFilePath: string;
    autoSaved: boolean;
  } | null>(null);
  const projectSwitchToastTimerRef = useRef<number | null>(null);
  const [copiedConnectPrompt, setCopiedConnectPrompt] = useState(false);
  const [missingAssets, setMissingAssets] = useState<MissingAssetEntry[]>([]);
  const [missingAssetsChecking, setMissingAssetsChecking] = useState(false);
  const [missingAssetsModalOpen, setMissingAssetsModalOpen] = useState(false);
  const [missingAssetsCollapsed, setMissingAssetsCollapsed] = useState(false);
  const [copiedMissingPrompt, setCopiedMissingPrompt] = useState(false);
  const [pendingCodeApprovals, setPendingCodeApprovals] = useState<PendingCodeMotionApproval[]>([]);
  const [codeConsentTarget, setCodeConsentTarget] = useState<PendingCodeMotionApproval | null>(null);
  const [codeConsentBusy, setCodeConsentBusy] = useState(false);
  const mediaBaseUrlRef = useRef("");
  const missingCheckSeqRef = useRef(0);
  const lastMissingCheckRef = useRef<{
    project: MappieProject;
    projectFilePath?: string;
    mediaBaseUrl: string;
  } | null>(null);
  const prevMissingKeysRef = useRef<Set<string>>(new Set());
  const exportJobsRef = useRef<Map<string, ExportJobRecord>>(new Map());
  const latestExportJobIdRef = useRef<string | null>(null);
  const activeExportRef = useRef<{
    jobId: string;
    cancelRequested: boolean;
    promise: Promise<ExportJobRecord>;
  } | null>(null);
  const renderQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const [activeExportBanner, setActiveExportBanner] = useState<ExportJobRecord | null>(null);

  // DeskFamiliar Hub (updates, notices & optional zero-PII telemetry)
  const [hubRuntime, setHubRuntime] = useState<HubRuntimeInfoDto>(() => ({
    version: "1.0.9",
    os: detectHostPlatform(),
    arch: "x86_64",
    offlineEnv: false,
    apiBaseOverride: null,
  }));
  const [hubRuntimeLoaded, setHubRuntimeLoaded] = useState(false);
  const [hubPrefs, setHubPrefs] = useState<HubPreferences>(() => loadHubPrefs());
  const [hubBootstrap, setHubBootstrap] = useState<BootstrapData | null>(null);
  const [hubChecking, setHubChecking] = useState(false);
  const [hubCheckFailed, setHubCheckFailed] = useState(false);
  const [dismissedNoticeIds, setDismissedNoticeIds] = useState<number[]>(() =>
    loadDismissedNoticeIds(),
  );
  const [telemetryPreview, setTelemetryPreview] = useState<TelemetryPingPayload | null>(null);
  const hubStartupRanRef = useRef(false);

  const viewRef = useRef<AppView>(view);
  viewRef.current = view;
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
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const immersivePreviewRef = useRef(immersivePreview);
  immersivePreviewRef.current = immersivePreview;
  const composerOpenRef = useRef(composerOpen);
  composerOpenRef.current = composerOpen;
  const loopPlaybackRef = useRef(loopPlayback);
  loopPlaybackRef.current = loopPlayback;
  const effectiveMasterVol = masterMuted ? 0 : masterVolume;
  const effectiveMasterVolRef = useRef(effectiveMasterVol);
  effectiveMasterVolRef.current = effectiveMasterVol;
  const syncPathsRef = useRef<WorkspaceSyncPaths | null>(null);
  const boundProjectFilePathRef = useRef<string | null>(null);
  const lastMtimeRef = useRef<{ proj: number; notes: number }>({ proj: 0, notes: 0 });
  const pendingProjectWritesRef = useRef(0);
  const pendingNotesWritesRef = useRef(0);
  const lastPersistedProjectRef = useRef<MappieProject | null>(null);
  const engineInitPromiseRef = useRef<Promise<void> | null>(null);
  const projectLoadSeqRef = useRef(0);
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
  const snapToCaptionsRef = useRef(snapToCaptions);
  snapToCaptionsRef.current = snapToCaptions;

  const timeline = useMemo(() => computeProjectTimeline(project), [project]);
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const projectSfxCues = useMemo(() => collectProjectSfxCues(project), [project]);
  const projectSfxCuesRef = useRef(projectSfxCues);
  projectSfxCuesRef.current = projectSfxCues;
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
      publishEngineStatus(engine.syncProject(nextProject));
    }
  }, []);

  const previewProjectDuringDrag = useCallback((nextProject: MappieProject) => {
    const nextHist = replacePresentHistory(historyRef.current, nextProject);
    historyRef.current = nextHist;
    setHistory(nextHist);
    const engine = engineRef.current;
    if (engine) {
      publishEngineStatus(engine.syncProject(nextProject));
    }
  }, []);

  const lastTextEditRef = useRef({ key: "", at: 0 });
  /** Typing, dragging and number stepping on one text clip collapse into a single undo step. */
  const updateTextClip = useCallback(
    (sceneId: string, textId: string, patch: Partial<TextClip>) => {
      const cur = historyRef.current.present;
      const clip = cur.scenes.find((s) => s.id === sceneId)?.textClips?.find((c) => c.id === textId);
      if (!clip) return;
      const next = upsertTextClip(cur, sceneId, { ...clip, ...patch });
      const key = `${textId}:${Object.keys(patch).join()}`;
      const now = Date.now();
      const continues = lastTextEditRef.current.key === key && now - lastTextEditRef.current.at < 800;
      lastTextEditRef.current = { key, at: now };
      (continues ? previewProjectDuringDrag : commitProject)(next);
    },
    [commitProject, previewProjectDuringDrag],
  );

  const syncEngineHints = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.setEditorHints({
      selectedPlaceId: workspaceMode === "edit" && selection.kind === "place" ? selection.placeId : null,
      selectedRouteId: workspaceMode === "edit" && selection.kind === "route" ? selection.routeId : null,
      selectedTextId: workspaceMode === "edit" && selection.kind === "text" ? selection.textId : null,
      draftRoutePoints: workspaceMode === "edit" ? draftRoutePoints : [],
      draftRouteCursor: workspaceMode === "edit" ? draftRouteCursor : null,
      draftRouteFaction: activeFactionId,
      draftRouteKind,
      hoveredRegionName: workspaceMode === "edit" ? hoveredRegionName : null,
      showCameraPath: workspaceMode === "edit" && showCameraPath,
      activeAspect: aspectMode,
    });
    publishEngineStatus(engine.getStatus());
  }, [workspaceMode, selection, draftRoutePoints, draftRouteCursor, activeFactionId, draftRouteKind, hoveredRegionName, showCameraPath, aspectMode]);

  useEffect(() => {
    if (!ready) return;
    syncEngineHints();
  }, [ready, syncEngineHints]);

  const persistProjectToDisk = useCallback(
    async (
      targetProject: MappieProject,
      explicitPath?: string | null,
    ): Promise<{ savedToDisk: boolean; filePath: string | null; diskWriteError?: string }> => {
      const filePath = explicitPath ?? boundProjectFilePathRef.current;
      if (!filePath) {
        return { savedToDisk: false, filePath: null };
      }
      const serialized = JSON.stringify(targetProject, null, 2) + "\n";
      pendingProjectWritesRef.current += 1;
      try {
        if (isTauriRuntime()) {
          const mt = await writeTextFile(filePath, serialized);
          if (mt > lastMtimeRef.current.proj) {
            lastMtimeRef.current.proj = mt;
          }
        } else {
          const resp = await fetch("/__bridge/write-file", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ path: filePath, content: serialized, overwrite: true }),
          });
          if (!resp.ok) {
            const errText = await resp.text().catch(() => `HTTP ${resp.status}`);
            return { savedToDisk: false, filePath, diskWriteError: errText || `HTTP ${resp.status}` };
          }
        }
        lastPersistedProjectRef.current = targetProject;
        return { savedToDisk: true, filePath };
      } catch (err) {
        return { savedToDisk: false, filePath, diskWriteError: String(err) };
      } finally {
        pendingProjectWritesRef.current = Math.max(0, pendingProjectWritesRef.current - 1);
      }
    },
    [],
  );

  // Remember what is open, so a restart returns to it instead of an empty project
  useEffect(() => {
    if (!ready) return;
    const recent = recentProjects.find((p) => p.id === project.meta.id);
    saveLastSession(
      view === "studio"
        ? {
            projectId: project.meta.id,
            filePath: boundProjectFilePathRef.current ?? undefined,
            sourceSample: recent?.sourceSample,
            aspect: aspectMode,
          }
        : null,
    );
  }, [aspectMode, project.meta.id, ready, recentProjects, view]);

  // Debounced autosave to localStorage + bound external .mappie.json file on disk
  useEffect(() => {
    if (!ready) return;
    const handle = window.setTimeout(() => {
      try {
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(project));
      } catch {
        // Ignore quota errors for large custom imports
      }
      if (boundProjectFilePathRef.current && lastPersistedProjectRef.current !== project) {
        void persistProjectToDisk(project);
      }
    }, 450);
    return () => window.clearTimeout(handle);
  }, [persistProjectToDisk, project, ready]);

  const mediaFingerprintsRef = useRef<Map<string, string>>(new Map());

  const collectProjectLocalDiskPaths = useCallback(
    (targetProject: MappieProject, projectFilePath?: string): string[] => {
      const seen = new Set<string>();
      const add = (raw?: string) => {
        if (!raw) return;
        const trimmed = raw.trim();
        if (!trimmed) return;
        if (/^(https?:|blob:|data:|asset:\/\/)/i.test(trimmed) || /^\/(examples|geodata|asset-store)\//i.test(trimmed)) {
          return;
        }
        const diskPath = resolveProjectLocalPath(trimmed, projectFilePath);
        if (diskPath) seen.add(diskPath);
      };
      for (const m of targetProject.media) add(m.file);
      add(targetProject.audio?.bgm?.file);
      add(targetProject.map?.bakedBasemap?.url);
      for (const sc of targetProject.scenes) {
        add(sc.voice.file);
        for (const vc of sc.videoClips ?? []) {
          add(vc.file);
          add(vc.proxyFile);
          add(vc.cursorTrack?.file);
        }
        for (const ic of sc.imageClips ?? []) {
          add(ic.file);
        }
      }
      for (const cue of collectProjectSfxCues(targetProject)) {
        if (!cue.builtin) add(cue.sfx);
      }
      return Array.from(seen);
    },
    [],
  );

  const refreshMediaFingerprints = useCallback(
    async (targetProject: MappieProject, projectFilePath?: string): Promise<boolean> => {
      const paths = collectProjectLocalDiskPaths(targetProject, projectFilePath);
      if (paths.length === 0) return false;
      try {
        const items = await checkMediaFilesExist(paths);
        let changed = false;
        for (const item of items) {
          const normKey = (item.raw || item.resolvedPath || "").replace(/\\/g, "/");
          if (!normKey) continue;
          const nextFp =
            item.exists && item.mtimeMs != null
              ? `${item.mtimeMs}-${item.sizeBytes ?? 0}`
              : "";
          const prevFp = mediaFingerprintsRef.current.get(normKey) ?? "";
          if (nextFp) {
            if (prevFp !== nextFp) {
              mediaFingerprintsRef.current.set(normKey, nextFp);
              changed = true;
            }
          } else if (prevFp) {
            mediaFingerprintsRef.current.delete(normKey);
            changed = true;
          }
        }
        return changed;
      } catch {
        return false;
      }
    },
    [collectProjectLocalDiskPaths],
  );

  const buildProjectMediaResolver = useCallback(
    (projectFilePath?: string, mediaBaseUrl = "") =>
      (file: string): string => {
        const trimmed = file.trim();
        if (!trimmed) return trimmed;
        if (/^asset:\/\//i.test(trimmed)) {
          return resolveAssetStoreUrl(trimmed);
        }
        if (/^(https?:|blob:|data:)/i.test(trimmed) || /^\/(examples|geodata|asset-store)\//i.test(trimmed)) {
          return trimmed;
        }
        const isAbs = /^([a-zA-Z]:[\\/]|\/)/.test(trimmed);
        if (!isAbs && mediaBaseUrl && /^(\/|https?:)/i.test(mediaBaseUrl)) {
          return `${mediaBaseUrl.replace(/\/+$/, "")}/${trimmed.replace(/^\.\//, "")}`;
        }
        const diskPath = resolveProjectLocalPath(trimmed, projectFilePath);
        if (!diskPath) return trimmed;
        const bridgeOrigin = isTauriRuntime()
          ? (bridgeInfoRef.current?.url ?? "http://127.0.0.1:17420")
          : "";
        const fp = mediaFingerprintsRef.current.get(diskPath.replace(/\\/g, "/"));
        const vSuffix = fp ? `&v=${encodeURIComponent(fp)}` : "";
        return `${bridgeOrigin}/api/media/file?path=${encodeURIComponent(diskPath)}${vSuffix}`;
      },
    [],
  );

  const ensureFreshProjectMedia = useCallback(
    async (targetProject: MappieProject, projectFilePath?: string, mediaBaseUrl = ""): Promise<boolean> => {
      const changed = await refreshMediaFingerprints(targetProject, projectFilePath);
      if (!changed) return false;
      const resolver = buildProjectMediaResolver(projectFilePath, mediaBaseUrl);
      audioPreviewRef.current?.prepareProject(targetProject, resolver, true);
      sharedSfxPlayer.setExternalUrlResolver(resolver);
      sharedSfxPlayer.preloadExternalCues(collectProjectSfxCues(targetProject));
      if (engineRef.current && (targetProject.media.length > 0 || hasProjectMediaClips(targetProject))) {
        await engineRef.current.preloadProjectMedia(targetProject, resolver);
        await engineRef.current.prepareVideosForTime(currentTimeRef.current);
      }
      return true;
    },
    [buildProjectMediaResolver, refreshMediaFingerprints],
  );

  const runMissingAssetsCheck = useCallback(
    async (
      targetProject: MappieProject,
      projectFilePath?: string,
      mediaBaseUrl = "",
    ) => {
      const seq = ++missingCheckSeqRef.current;
      lastMissingCheckRef.current = { project: targetProject, projectFilePath, mediaBaseUrl };
      setMissingAssetsChecking(true);
      try {
        const nextMissing = await detectMissingProjectAssets(targetProject, {
          projectFilePath,
          mediaBaseUrl,
          isTauri: isTauriRuntime(),
          resolveAssetUrl: resolveAssetStoreUrl,
          checkDiskFiles: isTauriRuntime() ? checkMediaFilesExist : undefined,
        });
        if (seq !== missingCheckSeqRef.current) return;
        const nextKeys = new Set(nextMissing.map((item) => item.key));
        const hasNewKey = nextMissing.some((item) => !prevMissingKeysRef.current.has(item.key));
        prevMissingKeysRef.current = nextKeys;
        setMissingAssets(nextMissing);
        if (nextMissing.length === 0 || hasNewKey) {
          setMissingAssetsCollapsed(false);
        }
      } catch {
        // Ignore check errors cleanly without interrupting playback
      } finally {
        if (seq === missingCheckSeqRef.current) {
          setMissingAssetsChecking(false);
        }
      }
    },
    [],
  );

  const handleRecheckMissingAssets = useCallback(async () => {
    const curProj = historyRef.current.present;
    const filePath = syncPathsRef.current?.projectPath;
    const base = mediaBaseUrlRef.current;
    await refreshMediaFingerprints(curProj, filePath);
    const resolver = buildProjectMediaResolver(filePath, base);
    if (engineRef.current) {
      await engineRef.current.preloadProjectMedia(curProj, resolver);
      engineRef.current.renderAt(currentTimeRef.current);
    }
    audioPreviewRef.current?.prepareProject(curProj, resolver, true);
    sharedSfxPlayer.setExternalUrlResolver(resolver);
    sharedSfxPlayer.preloadExternalCues(collectProjectSfxCues(curProj));
    await runMissingAssetsCheck(curProj, filePath, base);
  }, [buildProjectMediaResolver, refreshMediaFingerprints, runMissingAssetsCheck]);

  const handleRelinkMissingAsset = useCallback(
    async (item: MissingAssetEntry) => {
      const candidatePath =
        item.resolvedPath ||
        (item.checkMode === "disk" && !item.rawPath.startsWith("asset://")
          ? item.checkTarget
          : undefined) ||
        syncPathsRef.current?.projectPath;
      const filterKind =
        item.kind === "video"
          ? "video"
          : item.kind === "voice" || item.kind === "bgm" || item.kind === "sfx"
            ? "audio"
            : "image";
      const chosen = await pickMediaFile(candidatePath, filterKind);
      if (!chosen) return;
      const nextProject = replaceProjectAssetPath(
        historyRef.current.present,
        item.rawPath,
        chosen,
      );
      if (nextProject === historyRef.current.present) return;
      commitProject(nextProject);
      const filePath = syncPathsRef.current?.projectPath;
      await refreshMediaFingerprints(nextProject, filePath);
      const resolver = buildProjectMediaResolver(filePath, mediaBaseUrlRef.current);
      if (engineRef.current) {
        await engineRef.current.preloadProjectMedia(nextProject, resolver);
        await engineRef.current.prepareVideosForTime(currentTimeRef.current);
        engineRef.current.renderAt(currentTimeRef.current);
      }
      audioPreviewRef.current?.prepareProject(nextProject, resolver, true);
      sharedSfxPlayer.setExternalUrlResolver(resolver);
      sharedSfxPlayer.preloadExternalCues(collectProjectSfxCues(nextProject));
      setHotReloadStatus(`已重新定位资产：${chosen}`);
      await runMissingAssetsCheck(nextProject, filePath, mediaBaseUrlRef.current);
    },
    [buildProjectMediaResolver, commitProject, refreshMediaFingerprints, runMissingAssetsCheck],
  );

  const handleCopyMissingPrompt = useCallback(async () => {
    const prompt = buildMissingAssetsAiPrompt(
      historyRef.current.present,
      missingAssets,
      syncPathsRef.current?.projectPath,
    );
    try {
      await navigator.clipboard.writeText(prompt);
      setCopiedMissingPrompt(true);
      window.setTimeout(() => setCopiedMissingPrompt(false), 2600);
    } catch {
      setAgentToast("无法写入剪贴板，请手动复制文件路径");
    }
  }, [missingAssets]);

  const applyProjectToEngine = useCallback(
    async (
      nextProject: MappieProject,
      geoJson: GeoJsonFeatureCollection | null,
      qOverride?: QualityPreset,
      mediaBaseUrl = "",
      opts?: { recordRecent?: boolean; sourceSample?: SampleKey; filePath?: string; skipAutoInstall?: boolean },
    ) => {
      const loadSeq = ++projectLoadSeqRef.current;
      if (engineInitPromiseRef.current) {
        await engineInitPromiseRef.current;
      }
      if (loadSeq !== projectLoadSeqRef.current) return;
      const engine = engineRef.current;
      if (!engine) return;
      const q = qOverride ?? qualityRef.current;
      qualityRef.current = q;
      geoJsonRef.current = geoJson;
      const cfg = QUALITY_CONFIG[q];
      const mapEnabled = nextProject.map.enabled !== false;

      setReady(false);
      setLoadingMsg(
        mapEnabled
          ? nextProject.map.bakedBasemap
            ? "正在加载 Cycles 烘焙高清底图..."
            : `正在加载地形与 Terrarium ${cfg.label} 高程瓦片...`
          : "正在准备纯暗色视频画布...",
      );
      let waterGeo: WaterGeoPack | null = null;
      if (mapEnabled) {
        const [wg, insetData] = await Promise.all([loadAsiaWaterPack(), loadSouthChinaSeaInset()]);
        if (loadSeq !== projectLoadSeqRef.current) return;
        waterGeo = wg;
        engine.setInsetData(insetData);
      } else {
        engine.setInsetData(null);
      }
      const grid = await engine.loadProject(nextProject, geoJson, {
        isTauri: isTauriRuntime(),
        resolveFileUrl: buildProjectMediaResolver(opts?.filePath, mediaBaseUrl),
        gridWidth: cfg.width,
        gridHeight: cfg.height,
        zoom: cfg.zoom,
        waterGeo,
        onProgress: (loaded, total) => {
          setLoadingMsg(`正在加载 Terrarium 高程瓦片 (${loaded}/${total})...`);
        },
      });
      if (loadSeq !== projectLoadSeqRef.current) return;
      await refreshMediaFingerprints(nextProject, opts?.filePath);
      const mediaResolver = buildProjectMediaResolver(opts?.filePath, mediaBaseUrl);
      await engine.preloadProjectMedia(nextProject, mediaResolver);
      await engine.preloadCustomMotionCards(nextProject);
      if (loadSeq !== projectLoadSeqRef.current) return;
      audioPreviewRef.current?.prepareProject(nextProject, mediaResolver);
      sharedSfxPlayer.setExternalUrlResolver(mediaResolver);
      sharedSfxPlayer.preloadExternalCues(collectProjectSfxCues(nextProject));
      await engine.prepareVideosForTime(0);
      await engine.prepareCustomMotionCardsForTime(0);
      if (loadSeq !== projectLoadSeqRef.current) return;
      setPendingCodeApprovals(engine.getPendingCodeMotionApprovals());
      engine.renderAt(0);
      const freshHist = createHistory(nextProject);
      historyRef.current = freshHist;
      setHistory(freshHist);
      lastPersistedProjectRef.current = nextProject;

      // Load/bind director review notes for this project
      let loadedDoc = loadReviewDocFromStorage(nextProject);
      if (opts?.filePath) {
        boundProjectFilePathRef.current = opts.filePath;
        const normalized = opts.filePath.replace(/\\/g, "/");
        const dir = normalized.includes("/") ? normalized.slice(0, normalized.lastIndexOf("/")) : ".";
        const notesPath = `${dir}/review.notes.json`;
        syncPathsRef.current = { projectPath: opts.filePath, notesPath };
        if (isTauriRuntime()) {
          try {
            const [projMtime, notesMtime] = await Promise.all([
              getFileMtime(opts.filePath),
              getFileMtime(notesPath),
            ]);
            lastMtimeRef.current = { proj: projMtime, notes: notesMtime };
            if (notesMtime > 0) {
              const rawNotes = await readTextFile(notesPath);
              loadedDoc = parseReviewNotesJson(rawNotes, nextProject);
            }
          } catch {
            // Ignore workspace path sync errors during initial load
          }
        }
      } else if (isTauriRuntime()) {
        boundProjectFilePathRef.current = null;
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
      } else {
        boundProjectFilePathRef.current = null;
        syncPathsRef.current = null;
      }
      reviewDocRef.current = loadedDoc;
      setReviewDoc(loadedDoc);
      setSelectedNoteId(null);
      setHoveredNoteId(null);
      setComposerOpen(false);
      setDraftComment("");
      setDraftRegionBox(null);
      setIsDrawingRegionBox(false);
      setHasManualCamera(false);

      setSelection({ kind: "none" });
      draftRouteRef.current = [];
      setDraftRoutePoints([]);
      setDraftRouteCursor(null);
      const factionKeys = Object.keys(nextProject.factions);
      setActiveFactionId(nextProject.factions["gm"] ? "gm" : (factionKeys[0] ?? "gm"));
      setCurrentTime(0);
      setPlaying(false);
      publishEngineStatus(engine.getStatus());
      setLoadingMsg(
        !mapEnabled
          ? "纯画布就绪"
          : grid.sourceStatus === "baked-cycles"
            ? `已加载 Cycles 烘焙底图 (${grid.width}×${grid.height})`
            : grid.sourceStatus === "live-terrarium"
              ? `已加载 ${grid.tileCount} 块实时 Terrarium 高程瓦片`
              : "离线回退高程模式",
      );
      if (opts?.recordRecent !== false) {
        setRecentProjects(
          upsertRecentProject(nextProject, {
            filePath: opts?.filePath,
            sourceSample: opts?.sourceSample,
          }),
        );
      }
      setReady(true);
      mediaBaseUrlRef.current = mediaBaseUrl;
      void runMissingAssetsCheck(
        nextProject,
        syncPathsRef.current?.projectPath ?? opts?.filePath,
        mediaBaseUrl,
      );

      // Auto-fetch any missing official downloadable assets referenced by this project
      // (e.g. official BGM tracks `bgm-km-*`, Xinhai voice pack, Cycles 8K basemap) in the background,
      // then force-reload audio elements & waveforms so live playback and timeline lanes work immediately.
      if (opts?.skipAutoInstall !== true) {
        const requiredIds = collectOfficialAssetIdsFromProject(nextProject);
        if (requiredIds.length > 0) {
          const allDownloadable = [...DOWNLOADABLE_OFFICIAL_ASSETS, ...MAP_KIT_ASSETS];
          const projectId = nextProject.meta.id;
          void (async () => {
            try {
              const installed = await listInstalledAssets();
              const installedById = new Map(installed.map((a) => [a.id, a]));
              const missing = requiredIds
                .map((id) => {
                  const diskRec = installedById.get(id);
                  if (diskRec?.installed) return null;
                  return diskRec ?? allDownloadable.find((a) => a.id === id) ?? null;
                })
                .filter((a): a is NonNullable<typeof a> => Boolean(a && !a.installed && a.downloadUrl));
              if (missing.length === 0) return;
              setHotReloadStatus(
                missing.length === 1
                  ? `正在按需下载官方资源「${missing[0]!.name}」…`
                  : `正在按需下载 ${missing.length} 项官方音轨/资源…`,
              );
              let installedAny = false;
              let installedBasemap = false;
              for (const item of missing) {
                await installAssetFromSource({
                  source: "official",
                  manifest: item as unknown as Record<string, unknown>,
                  downloadUrl: item.downloadUrl,
                  sha256: item.sha256,
                });
                installedAny = true;
                if (item.id === "geopack-china-cycles-8k") installedBasemap = true;
              }
              if (installedAny && historyRef.current.present.meta.id === projectId) {
                const resolver = buildProjectMediaResolver(
                  syncPathsRef.current?.projectPath ?? opts?.filePath,
                  mediaBaseUrl,
                );
                audioPreviewRef.current?.prepareProject(historyRef.current.present, resolver, true);
                if (installedBasemap) {
                  await applyProjectToEngine(
                    historyRef.current.present,
                    geoJson,
                    qOverride,
                    mediaBaseUrl,
                    { recordRecent: false, filePath: opts?.filePath, skipAutoInstall: true },
                  );
                } else {
                  await engineRef.current?.preloadProjectMedia(historyRef.current.present, resolver);
                  engineRef.current?.renderAt(currentTimeRef.current);
                }
                setHotReloadStatus(
                  missing.length === 1
                    ? `「${missing[0]!.name}」已就绪，音轨与波形已加载`
                    : `${missing.length} 项官方音轨/资源已就绪，点击播放即可收听`,
                );
              }
            } catch {
              // Offline graceful fallback; user can install manually in Assets Hub
            } finally {
              if (historyRef.current.present.meta.id === projectId) {
                void runMissingAssetsCheck(
                  historyRef.current.present,
                  syncPathsRef.current?.projectPath ?? opts?.filePath,
                  mediaBaseUrl,
                );
              }
            }
          })();
        }
      }
    },
    [buildProjectMediaResolver, runMissingAssetsCheck],
  );

  const applyAspect = useCallback((aspect: "16:9" | "9:16") => {
    aspectRef.current = aspect;
    setAspectMode(aspect);
    engineRef.current?.setActiveAspect(aspect);
  }, []);

  const openSampleTemplate = useCallback(
    async (key: SampleKey) => {
      viewRef.current = "studio";
      setView("studio");
      if (key === "blank-studio") {
        await applyProjectToEngine(createBlankStudioProject({ locale: uiLocaleRef.current }), null, undefined, "", {
          recordRecent: true,
          sourceSample: "blank-studio",
        });
      } else if (key === "starter") {
        await applyProjectToEngine(createChinaStarterProject(), null, undefined, "", {
          recordRecent: true,
          sourceSample: "starter",
        });
      } else if (key === "ai-science") {
        await applyProjectToEngine(createAiScienceDemoProject({ locale: uiLocaleRef.current }), null, undefined, "", {
          recordRecent: true,
          sourceSample: "ai-science",
        });
      } else if (key in PRESET_TEMPLATE_ASSET_IDS) {
        const preset = createProjectFromTemplate(PRESET_TEMPLATE_ASSET_IDS[key as PresetTemplateKey], {
          locale: uiLocaleRef.current,
        });
        if (preset) {
          applyAspect(preset.meta.aspect === "9:16" ? "9:16" : "16:9");
          await applyProjectToEngine(preset, null, undefined, "", {
            recordRecent: true,
            sourceSample: key,
          });
        }
      } else if (key === "blank") {
        await applyProjectToEngine(createBlankChinaProject(), geoJsonRef.current, undefined, "", {
          recordRecent: true,
          sourceSample: "blank",
        });
      } else {
        const bundle = await loadXinhaiFromHost();
        const parsed = MappieProjectSchema.parse(JSON.parse(bundle.projectJson));
        const geo = bundle.territoriesGeojson
          ? (JSON.parse(bundle.territoriesGeojson) as GeoJsonFeatureCollection)
          : null;
        await applyProjectToEngine(parsed, geo, undefined, "/examples/xinhai-imported", {
          recordRecent: true,
          sourceSample: "xinhai",
        });
      }
    },
    [applyProjectToEngine],
  );

  const openExternalProjectFile = useCallback(
    async (filePath: string) => {
      const trimmed = filePath.trim();
      if (!trimmed) throw new Error("工程文件路径不能为空");
      const readText = async (path: string): Promise<string> => {
        if (isTauriRuntime()) return readTextFile(path);
        const resp = await fetch("/__bridge/read-file", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path }),
        });
        if (!resp.ok) {
          throw new Error(`读取工程文件失败 (${resp.status}): ${await resp.text()}`);
        }
        return ((await resp.json()) as { content: string }).content;
      };
      const parsed = MappieProjectSchema.parse(JSON.parse(await readText(trimmed)));
      const geoJson = await loadProjectTerritories(trimmed, readText, {
        geoJson: geoJsonRef.current,
        projectId: historyRef.current.present.meta.id,
        nextProjectId: parsed.meta.id,
      });
      viewRef.current = "studio";
      setView("studio");
      applyAspect(parsed.meta.aspect === "9:16" ? "9:16" : "16:9");
      await applyProjectToEngine(parsed, geoJson, undefined, "", {
        recordRecent: true,
        filePath: trimmed,
      });
      return parsed;
    },
    [applyProjectToEngine],
  );

  /** Reopen what was on screen when the app last closed. Returns whether a project was restored. */
  const restoreLastSession = useCallback(async (): Promise<boolean> => {
    const session = beginRestoreLastSession();
    if (!session) return false;
    try {
      if (session.filePath) {
        await openExternalProjectFile(session.filePath);
      } else {
        const raw = localStorage.getItem(AUTOSAVE_KEY);
        const saved = raw ? MappieProjectSchema.parse(JSON.parse(raw)) : null;
        if (saved?.meta.id !== session.projectId) return false;
        // Only the sample loader knows where this one keeps its territories
        if (session.sourceSample === "xinhai") await openSampleTemplate("xinhai");
        viewRef.current = "studio";
        setView("studio");
        await applyProjectToEngine(saved, geoJsonRef.current, undefined, mediaBaseUrlRef.current, {
          recordRecent: true,
          sourceSample: session.sourceSample,
        });
      }
      applyAspect(session.aspect);
      return true;
    } catch {
      viewRef.current = "hub";
      setView("hub");
      return false;
    } finally {
      endRestoreLastSession();
    }
  }, [applyAspect, applyProjectToEngine, openExternalProjectFile, openSampleTemplate]);

  const openRecentEntry = useCallback(
    async (entry: RecentProjectEntry) => {
      try {
        if (entry.pointerKind === "file" && entry.filePath) {
          await openExternalProjectFile(entry.filePath);
          return;
        }
        if (entry.pointerKind === "sample" && entry.sourceSample) {
          await openSampleTemplate(entry.sourceSample);
          return;
        }
        const cached = getSessionProject(entry.id);
        if (cached) {
          viewRef.current = "studio";
          setView("studio");
          await applyProjectToEngine(cached, null, undefined, "", { recordRecent: true });
          return;
        }
        alert("该会话工程未绑定外部磁盘路径（Pie AICut 不囤积项目副本），请重新从工作目录打开 .mappie.json 或由 AI 通过 project_open_file 打开。");
      } catch (err) {
        alert(`打开最近项目失败: ${String(err)}`);
      }
    },
    [applyProjectToEngine, openExternalProjectFile, openSampleTemplate],
  );

  // M5 stable helpers for review notes & scrubbing (must have [] deps so WebGPU init never restarts)
  const persistReviewDoc = useCallback((nextDoc: ReviewNotesDocument, writeDisk = true) => {
    reviewDocRef.current = nextDoc;
    setReviewDoc(nextDoc);
    const content = serializeReviewNotes(nextDoc);
    try {
      localStorage.setItem(`${REVIEW_STORAGE_PREFIX}${nextDoc.projectId}`, content);
    } catch {
      // Ignore quota errors
    }
    const paths = syncPathsRef.current;
    if (writeDisk && isTauriRuntime() && paths) {
      // While our own write is in flight the hot-reload watcher must not treat the new mtime as an
      // external edit (it would re-read our own file and could briefly roll back a newer edit).
      pendingNotesWritesRef.current += 1;
      void writeTextFile(paths.notesPath, content)
        .then((mt) => {
          if (mt > lastMtimeRef.current.notes) lastMtimeRef.current.notes = mt;
        })
        .catch(() => {
          // Disk write failures keep the localStorage copy; next successful write resyncs
        })
        .finally(() => {
          pendingNotesWritesRef.current = Math.max(0, pendingNotesWritesRef.current - 1);
        });
    }
  }, []);

  const importRecordingBundleFromDisk = useCallback(
    async (opts: {
      bundlePath: string;
      openInStudio?: boolean;
      autoZoom?: boolean;
      autoKeystrokeBadges?: boolean;
      aspect?: "16:9" | "9:16";
    }) => {
      const readDiskText = async (path: string): Promise<string> => {
        if (isTauriRuntime()) {
          return readTextFile(path);
        }
        const resp = await fetch("/__bridge/read-file", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path }),
        });
        if (!resp.ok) {
          throw new Error(`读取录制文件失败 (${resp.status}): ${await resp.text()}`);
        }
        const payload = (await resp.json()) as { content: string };
        return payload.content;
      };

      const { bundleJsonPath, bundleDir } = normalizeBundlePath(opts.bundlePath);
      const bundleRaw = await readDiskText(bundleJsonPath);
      const bundle = parseRecordingBundleJson(bundleRaw);

      let events: ReturnType<typeof parseRecordingEventsJsonl> = [];
      if (bundle.events?.file) {
        const eventsPath = joinBundleMediaPath(bundleDir, bundle.events.file);
        try {
          const evRaw = await readDiskText(eventsPath);
          events = parseRecordingEventsJsonl(evRaw);
        } catch {
          events = [];
        }
      }

      const draft = buildDraftProjectFromRecordingBundle(bundle, bundleDir, events, {
        aspect: opts.aspect,
        autoZoom: opts.autoZoom,
        autoKeystrokeBadges: opts.autoKeystrokeBadges,
      });

      const projectFilePath = `${bundleDir.replace(/[\\/]+$/, "")}/project.mappie.json`.replace(/\\/g, "/");
      if (isTauriRuntime()) {
        await writeTextFile(projectFilePath, JSON.stringify(draft.project, null, 2));
      }

      if (opts.openInStudio !== false) {
        viewRef.current = "studio";
        setView("studio");
        await applyProjectToEngine(draft.project, null, undefined, "", {
          recordRecent: true,
          filePath: projectFilePath,
          skipAutoInstall: true,
        });
        persistReviewDoc(draft.reviewDoc, true);
      }

      return {
        projectId: draft.project.meta.id,
        title: draft.project.meta.title,
        bundleId: bundle.bundleId,
        filePath: projectFilePath,
        durationSec: draft.summary.durationSec,
        summary: draft.summary,
        reviewNotesCreated: draft.reviewDoc.notes.length,
      };
    },
    [applyProjectToEngine, persistReviewDoc],
  );
  const importRecordingBundleRef = useRef(importRecordingBundleFromDisk);
  importRecordingBundleRef.current = importRecordingBundleFromDisk;

  const handleScrub = useCallback((tSec: number) => {
    setPlaying(false);
    setHasManualCamera(false);
    const curProj = historyRef.current.present;
    const tl = computeProjectTimeline(curProj);
    const totalDur = tl.totalDurationSec;
    const clamped = Math.max(0, Math.min(totalDur, tSec));
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
    audioPreviewRef.current?.pauseAll();
    audioPreviewRef.current?.seekPaused(curProj, tl, clamped);
    setAudioLevel(0);
    const engine = engineRef.current;
    if (engine) {
      engine.setManualCamera(null);
      publishEngineStatus(engine.renderAt(clamped));
    }
  }, []);

  const handleResetManualCamera = useCallback(() => {
    setHasManualCamera(false);
    const engine = engineRef.current;
    if (engine) {
      engine.setManualCamera(null);
      publishEngineStatus(engine.renderAt(currentTimeRef.current));
    }
  }, [publishEngineStatus]);

  const handleTogglePlay = useCallback(() => {
    sharedSfxPlayer.unlock();
    if (!playingRef.current) {
      const totalDur = Math.max(0.1, timelineRef.current.totalDurationSec);
      if (currentTimeRef.current >= totalDur - 0.05) {
        currentTimeRef.current = 0;
        setCurrentTime(0);
        engineRef.current?.renderAt(0);
      }
      setHasManualCamera(false);
      setPlaying(true);
    } else {
      setPlaying(false);
    }
  }, []);

  const handleResizeReviewPanel = useCallback((nextWidth: number) => {
    const clamped = Math.max(280, Math.min(480, Math.round(nextWidth)));
    setReviewPanelWidth(clamped);
    try {
      localStorage.setItem(REVIEW_PANEL_WIDTH_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleChangeMasterVolume = useCallback((nextVol: number) => {
    const clamped = Math.max(0, Math.min(1, Number(nextVol.toFixed(2))));
    setMasterVolume(clamped);
    setMasterMuted(clamped <= 0.001);
    try {
      localStorage.setItem(MASTER_VOLUME_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleToggleMasterMute = useCallback(() => {
    setMasterMuted((prev) => {
      if (prev && masterVolume <= 0.001) {
        setMasterVolume(0.8);
        try {
          localStorage.setItem(MASTER_VOLUME_KEY, "0.8");
        } catch {
          // ignore
        }
        return false;
      }
      return !prev;
    });
  }, [masterVolume]);

  // Action handlers wrapped cleanly for both UI buttons, keyboard shortcuts & debug hooks
  const handleUndo = useCallback(() => {
    if (!canUndo(historyRef.current)) return;
    const next = undoHistory(historyRef.current);
    historyRef.current = next;
    setHistory(next);
    const engine = engineRef.current;
    if (engine) publishEngineStatus(engine.syncProject(next.present));
  }, []);

  const handleRedo = useCallback(() => {
    if (!canRedo(historyRef.current)) return;
    const next = redoHistory(historyRef.current);
    historyRef.current = next;
    setHistory(next);
    const engine = engineRef.current;
    if (engine) publishEngineStatus(engine.syncProject(next.present));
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
    publishEngineStatus(engine.renderAt(currentTimeRef.current));
  }, [commitProject]);

  const handleAddText = useCallback(() => {
    const cur = historyRef.current.present;
    const ts = findSceneAtTime(computeProjectTimeline(cur), currentTimeRef.current);
    const from = Math.max(0, Math.min(ts.durationSec - 0.5, currentTimeRef.current - ts.startSec));
    const clip = TextClipSchema.parse({
      id: `text_${Date.now().toString(36).slice(-6)}`,
      text: uiLocaleRef.current === "en" ? "Your text" : "输入文字",
      fontSize: 96,
      shadowBlur: 18,
      from: { sec: Number(from.toFixed(2)) },
      to: { sec: Number(Math.min(ts.durationSec, from + 3).toFixed(2)) },
      fadeSec: 0.25,
    });
    commitProject(upsertTextClip(cur, ts.scene.id, clip));
    setSelection({ kind: "text", sceneId: ts.scene.id, textId: clip.id });
    toolRef.current = "select";
    setTool("select");
    // At its first instant the text is still fading in and cannot be seen or grabbed.
    const visibleAt = ts.startSec + Math.min(ts.durationSec - 0.1, from + 0.3);
    if (currentTimeRef.current < visibleAt) handleScrub(visibleAt);
  }, [commitProject, handleScrub]);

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
    if (snapToCaptionsRef.current && voiceRel >= 0 && voiceRel <= ts.scene.voice.durationSec) {
      const cue = ts.scene.voice.captions.find((c) => voiceRel >= c.start && voiceRel <= c.end);
      if (cue && cue.text.trim().length >= 2) {
        return { keyword: cue.text.trim().slice(0, 6) };
      }
    }
    return { sec: Number(localSec.toFixed(2)) };
  }, []);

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
        if (engine.hitTestTextClip(sx, sy)) return; // already selected on mouse down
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
    engine.setVideoProbeFps(async (file, url) => {
      try {
        const mediaUrl = new URL(url, location.href);
        const diskPath = mediaUrl.pathname === "/api/media/file" ? mediaUrl.searchParams.get("path") : null;
        const info = await inspectProbeMedia(diskPath ?? file);
        // An irregular frame clock cannot be represented by a single frame rate.
        if (info.fps && info.nominalFps && Math.abs(info.fps - info.nominalFps) > 1e-6) return undefined;
        return typeof info.fps === "number" && info.fps > 0 ? info.fps : undefined;
      } catch {
        return undefined;
      }
    });
    engine.setCustomMotionLoader(assetsReadMotionBundle);
    engineRef.current = engine;

    (async () => {
      const rect = container.getBoundingClientRect();
      const initPromise = engine.init(
        container,
        Math.max(640, rect.width || 1280),
        Math.max(360, rect.height || 720),
      );
      engineInitPromiseRef.current = initPromise;
      await initPromise;
      if (disposed) {
        engine.dispose();
        return;
      }
      // An encoder session left by a reloaded page can never finish; release it (and its sleep block)
      if (isTauriRuntime()) await cancelExportSession().catch(() => {});
      const interruptedExport = takeInterruptedExport();
      const restored = projectLoadSeqRef.current === 0 && (await restoreLastSession());
      if (disposed) return;
      if (interruptedExport) {
        setHotReloadStatus(t(`上次导出中断，成片没有生成，请重新导出：${interruptedExport}`, `The last export was interrupted. Please export again: ${interruptedExport}`));
      } else if (restored) {
        setHotReloadStatus(t("已恢复上次打开的工程", "Reopened your last project"));
      }
      if (projectLoadSeqRef.current === 0) {
        const blankStarter = createBlankStudioProject({ locale: uiLocaleRef.current });
        await applyProjectToEngine(blankStarter, null, undefined, "", { recordRecent: false });
      }

      void listInstalledAssets()
        .then((assets) => syncInstalledFontFaces(assets))
        .then((loaded) => {
          if (!disposed && loaded.length > 0) {
            engine.renderCurrent();
          }
        })
        .catch(() => {});

      if (!disposed) {
        setRenderBackend(engine.getStatus().backend);
      }

      const [ff, asr] = await Promise.all([probeFfmpeg(), probeAsr()]);
      if (!disposed) {
        ffmpegCapsRef.current = ff;
        setFfmpegCaps(ff);
        asrCapsRef.current = asr;
        setAsrCaps(asr);
        setEncoderLabel(
          ff.available
            ? ff.ffprobeAvailable === false
              ? `${ff.preferredEncoder} (缺 ffprobe)`
              : ff.preferredEncoder
            : isTauriRuntime()
              ? "未找到 FFmpeg"
              : "浏览器预览模式",
        );
      }

      // Automation / headless benchmark & verification debug bridge
      (window as unknown as { __mappieDebug?: unknown }).__mappieDebug = {
        waitForReady: () => Boolean(engineRef.current && engineRef.current.getStatus().tileCount >= 0),
        getView: () => viewRef.current,
        setView: (nextView: AppView) => {
          viewRef.current = nextView;
          setView(nextView);
          return nextView;
        },
        loadSample: async (key: SampleKey) => {
          await openSampleTemplate(key);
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
          await applyProjectToEngine(historyRef.current.present, geoJsonRef.current, q, "", {
            recordRecent: false,
            filePath: boundProjectFilePathRef.current ?? undefined,
          });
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
  }, [applyProjectToEngine, finishDraftRoute, generateAllCovers, handleAddKeyframe, handleAutoAvoid, handleCanvasClickPoint, handleRedo, handleScrub, handleUndo, openSampleTemplate, persistReviewDoc]);

  // Resize viewport when container, aspectMode, view, or workspace layout changes
  useEffect(() => {
    if (view !== "studio") return;
    const engine = engineRef.current;
    const outer = stageOuterRef.current;
    const frame = stageFrameRef.current;
    if (!engine || !outer || !frame) return;
    // updateSize fires from the initial call, rAF, ResizeObserver and window resize (often several
    // times per frame while dragging the window). Only resize the WebGPU canvas + re-render when the
    // computed stage size actually changed.
    let lastW = -1;
    let lastH = -1;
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
      const fw = Math.floor(w);
      const fh = Math.floor(h);
      if (fw === lastW && fh === lastH) return;
      lastW = fw;
      lastH = fh;
      frame.style.width = `${fw}px`;
      frame.style.height = `${fh}px`;
      engine.resize(fw, fh);
      engine.setActiveAspect(aspectMode);
      publishEngineStatus(engine.getStatus());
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
  }, [aspectMode, ready, workspaceMode, view, reviewPanelCollapsed, immersivePreview]);

  // Hot-reload file watcher (Tauri runtime): reloads project.mappie.json & review.notes.json on external Agent edits
  useEffect(() => {
    if (!ready || !isTauriRuntime()) return;
    let disposed = false;
    let inFlight = false;
    const timer = window.setInterval(async () => {
      if (disposed || inFlight || viewRef.current !== "studio" || document.hidden) return;
      const paths = syncPathsRef.current;
      if (!paths) return;
      inFlight = true;
      try {
        const [projMt, notesMt] = await Promise.all([
          getFileMtime(paths.projectPath),
          getFileMtime(paths.notesPath),
        ]);
        if (disposed) return;
        if (
          projMt > 0 &&
          projMt > lastMtimeRef.current.proj &&
          pendingProjectWritesRef.current === 0
        ) {
          lastMtimeRef.current.proj = projMt;
          const rawProj = await readTextFile(paths.projectPath);
          if (disposed) return;
          const parsed = MappieProjectSchema.parse(JSON.parse(rawProj));
          lastPersistedProjectRef.current = parsed;
          commitProject(parsed);
          setHotReloadStatus("已检测到外部修改，画布已热重载");
        }
        if (
          notesMt > 0 &&
          notesMt > lastMtimeRef.current.notes &&
          pendingNotesWritesRef.current === 0
        ) {
          lastMtimeRef.current.notes = notesMt;
          const rawNotes = await readTextFile(paths.notesPath);
          if (disposed) return;
          const doc = parseReviewNotesJson(rawNotes, historyRef.current.present);
          persistReviewDoc(doc, false);
          setHotReloadStatus("已同步 AI 审片状态更新");
        }
      } catch {
        // Ignore transient half-written file reads
      } finally {
        inFlight = false;
      }
    }, 1200);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [commitProject, persistReviewDoc, ready]);

  const openEnvModal = useCallback((issueId?: EnvironmentIssueId) => {
    setEnvModalFocusId(issueId ?? null);
    setEnvModalOpen(true);
  }, []);

  const probeEnvironmentNow = useCallback(async (forceRefresh: boolean) => {
    setEnvRechecking(true);
    try {
      const [ff, asr, localAiStatus] = await Promise.all([
        probeFfmpeg(forceRefresh),
        probeAsr(),
        localAiGetStatus().catch(() => null),
      ]);
      ffmpegCapsRef.current = ff;
      setFfmpegCaps(ff);
      asrCapsRef.current = asr;
      setAsrCaps(asr);
      setEncoderLabel(
        ff.available
          ? ff.ffprobeAvailable === false
            ? `${ff.preferredEncoder} (缺 ffprobe)`
            : ff.preferredEncoder
          : isTauriRuntime()
            ? "未找到 FFmpeg"
            : "浏览器预览模式",
      );
      const backend = engineRef.current?.getStatus().backend ?? "webgpu";
      setRenderBackend(backend);
      if (isTauriRuntime()) {
        const nextBridge = await getBridgeInfo();
        if (nextBridge) {
          bridgeInfoRef.current = nextBridge;
          setBridgeInfo(nextBridge);
        }
      }
      return {
        runtime: isTauriRuntime() ? "tauri-desktop" : "web-preview",
        platform: ff.platform ?? detectHostPlatform(),
        renderBackend: backend,
        ffmpeg: ff,
        asr,
        localAi: summarizeLocalAiForHealth(localAiStatus),
        bridgeRunning: bridgeInfoRef.current?.running ?? true,
      };
    } finally {
      setEnvRechecking(false);
    }
  }, []);

  // Coalesce concurrent environment probes: a forced probe clears the FFmpeg cache and test-encodes
  // every hardware encoder, so overlapping callers (download completion + panel callbacks + bridge)
  // share one in-flight probe instead of racing each other. A forced request that arrives while a
  // non-forced probe runs is chained after it.
  const envProbeInFlightRef = useRef<{
    promise: ReturnType<typeof probeEnvironmentNow>;
    force: boolean;
  } | null>(null);
  const refreshEnvironment = useCallback(
    (forceRefresh = true): ReturnType<typeof probeEnvironmentNow> => {
      const inflight = envProbeInFlightRef.current;
      if (inflight && (inflight.force || !forceRefresh)) {
        return inflight.promise;
      }
      const promise = inflight
        ? inflight.promise.catch(() => undefined).then(() => probeEnvironmentNow(forceRefresh))
        : probeEnvironmentNow(forceRefresh);
      const entry = { promise, force: forceRefresh };
      envProbeInFlightRef.current = entry;
      void promise
        .catch(() => undefined)
        .then(() => {
          if (envProbeInFlightRef.current === entry) envProbeInFlightRef.current = null;
        });
      return promise;
    },
    [probeEnvironmentNow],
  );

  useEffect(() => {
    let cleanupListen: (() => void) | null = null;
    let disposed = false;
    void initDownloadManager().then((unlisten) => {
      if (disposed) {
        unlisten();
      } else {
        cleanupListen = unlisten;
      }
    });
    const unsubCompleted = onDownloadCompleted((task) => {
      if (task.kind === "runtime-binary" || task.kind === "model") {
        // Single source of truth for local-AI / environment refresh after runtime & model downloads
        // (panels subscribe via notifyLocalAiChanged instead of re-triggering their own probes).
        notifyLocalAiChanged();
        // Only a freshly installed FFmpeg needs the expensive forced encoder re-probe; Whisper/TTS/VLM
        // runtimes and models only affect the (uncached) ASR probe.
        void refreshEnvironment(task.key === "runtime:ffmpeg");
      } else if (task.kind === "asset") {
        const installed = task.meta?.installedAsset as { manifest?: { kind?: string } } | undefined;
        if (installed?.manifest?.kind === "font") {
          window.setTimeout(() => {
            engineRef.current?.renderCurrent();
          }, 150);
        }
      }
    });
    return () => {
      disposed = true;
      unsubCompleted();
      if (cleanupListen) cleanupListen();
    };
  }, [refreshEnvironment]);

  // Local-AI config changes (active Whisper/TTS/VLM model, delete, save) only affect the ASR probe;
  // reuse the cached FFmpeg capabilities instead of re-running hardware encoder test encodes.
  const handleEnvironmentChanged = useCallback(() => {
    void refreshEnvironment(false);
  }, [refreshEnvironment]);

  const handlePluginCatalogSynced = useCallback((list: PluginCatalogItem[]) => {
    setPluginUpdateCount(list.filter((i) => i.installed && i.hasUpdate).length);
    setRunningPluginCount(list.filter((i) => i.runtime?.running).length);
    setInstalledOfficialPluginIds((prev) => {
      const next = list.filter((i) => i.installed && i.trustLevel === "official").map((i) => i.pluginId);
      if (prev.length === next.length && prev.every((id, idx) => id === next[idx])) {
        return prev;
      }
      return next;
    });
  }, []);

  // Ensure `sharedSfxPlayer` always has a default asset:// resolver before any project loads
  useEffect(() => {
    sharedSfxPlayer.setExternalUrlResolver(resolveAssetStoreUrl);
  }, []);

  // Milestone 6: Live Local Port Agent Bridge (Tauri native HTTP/MCP or Vite preview long-poll mirror)
  useEffect(() => {
    let disposed = false;
    let toastTimer: number | null = null;

    const showToast = (msg: string) => {
      setAgentToast(msg);
      if (toastTimer !== null) window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(() => setAgentToast(null), 4500);
    };

    const runCommand = async (command: string, params: Record<string, unknown>) => {
      const host: AgentBridgeHost = {
        getProject: () => historyRef.current.present,
        getProjectFilePath: () => boundProjectFilePathRef.current,
        commitProject: async (next) => {
          const prevAspect = historyRef.current.present.meta.aspect;
          if (next.meta.aspect !== prevAspect && (next.meta.aspect === "9:16" || next.meta.aspect === "16:9")) {
            aspectRef.current = next.meta.aspect;
            setAspectMode(next.meta.aspect);
            engineRef.current?.setActiveAspect(next.meta.aspect);
          }
          const prevMapEnabled = historyRef.current.present.map.enabled !== false;
          const nextMapEnabled = next.map.enabled !== false;
          const enteringFromHub = viewRef.current !== "studio";
          if (enteringFromHub) {
            viewRef.current = "studio";
            setView("studio");
          }
          if (enteringFromHub || prevMapEnabled !== nextMapEnabled) {
            await applyProjectToEngine(next, geoJsonRef.current, undefined, "", {
              recordRecent: true,
              filePath: boundProjectFilePathRef.current ?? undefined,
            });
            return await persistProjectToDisk(next);
          }
          commitProject(next);
          const boundPath = boundProjectFilePathRef.current;
          setRecentProjects(upsertRecentProject(next, { filePath: boundPath ?? undefined }));
          const diskSavePromise = persistProjectToDisk(next, boundPath);
          const fpChanged = await refreshMediaFingerprints(next, syncPathsRef.current?.projectPath);
          const patchMediaResolver = buildProjectMediaResolver(syncPathsRef.current?.projectPath);
          audioPreviewRef.current?.prepareProject(next, patchMediaResolver, fpChanged);
          sharedSfxPlayer.setExternalUrlResolver(patchMediaResolver);
          sharedSfxPlayer.preloadExternalCues(collectProjectSfxCues(next));
          await engineRef.current?.preloadCustomMotionCards(next);
          if (next.media.length > 0 || hasProjectMediaClips(next)) {
            await engineRef.current?.preloadProjectMedia(next, patchMediaResolver);
            await engineRef.current?.prepareVideosForTime(currentTimeRef.current);
          }
          await engineRef.current?.prepareCustomMotionCardsForTime(currentTimeRef.current);
          setPendingCodeApprovals(engineRef.current?.getPendingCodeMotionApprovals() ?? []);
          const st = engineRef.current?.renderAt(currentTimeRef.current);
          if (st) publishEngineStatus(st);
          return await diskSavePromise;
        },
        getAutoAvoidOffsets: () => engineRef.current?.computeAutoAvoidOffsets() ?? {},
        getUiLocale: () => uiLocaleRef.current,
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
        captureFrameForAgentAsync: async (tSec, opts) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          await ensureFreshProjectMedia(
            historyRef.current.present,
            syncPathsRef.current?.projectPath,
            mediaBaseUrlRef.current,
          );
          return engineRef.current.captureFrameForAgentAsync(tSec, opts);
        },
        captureStoryboardStrip: (s0, s1, count, aspect) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          return engineRef.current.captureStoryboardStrip(s0, s1, count, aspect);
        },
        captureStoryboardStripAsync: async (s0, s1, count, aspect) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          await ensureFreshProjectMedia(
            historyRef.current.present,
            syncPathsRef.current?.projectPath,
            mediaBaseUrlRef.current,
          );
          return engineRef.current.captureStoryboardStripAsync(s0, s1, count, aspect);
        },
        probeMedia: (rawPath) =>
          inspectProbeMedia(resolveProjectLocalPath(rawPath, syncPathsRef.current?.projectPath)),
        detectSilences: (opts) =>
          detectAudioSilences(
            resolveProjectLocalPath(opts.path, syncPathsRef.current?.projectPath),
            {
              thresholdDb: opts.thresholdDb,
              minSilenceSec: opts.minSilenceSec,
              keepPaddingSec: opts.keepPaddingSec,
            },
          ),
        analyzeBeats: (opts) =>
          analyzeMusicBeats(resolveProjectLocalPath(opts.path, syncPathsRef.current?.projectPath), {
            minBpm: opts.minBpm,
            maxBpm: opts.maxBpm,
          }),
        transcribeMedia: (opts) =>
          transcribeMedia({
            path: resolveProjectLocalPath(opts.path, syncPathsRef.current?.projectPath),
            subtitlePath: opts.subtitlePath
              ? resolveProjectLocalPath(opts.subtitlePath, syncPathsRef.current?.projectPath)
              : undefined,
            language: opts.language,
            model: opts.model,
            forceTranscribe: opts.forceTranscribe,
            snapToSilence: opts.snapToSilence,
          }),
        indexMediaVisual: (opts) =>
          mediaIndexVisual({
            ...opts,
            path: resolveProjectLocalPath(opts.path, syncPathsRef.current?.projectPath),
          }),
        analyzeTalkingHead: (opts) =>
          mediaAnalyzeTalkingHead({
            ...opts,
            path: resolveProjectLocalPath(opts.path, syncPathsRef.current?.projectPath),
            subtitlePath: opts.subtitlePath
              ? resolveProjectLocalPath(opts.subtitlePath, syncPathsRef.current?.projectPath)
              : undefined,
          }),
        ensureVideoProxy: (rawPath) =>
          ensureVideoProxy(resolveProjectLocalPath(rawPath, syncPathsRef.current?.projectPath)),
        listTtsVoices: () => localAiTtsListVoices(),
        synthesizeVoice: (opts) =>
          mediaSynthesizeVoice({
            ...opts,
            outputPath: opts.outputPath
              ? resolveProjectLocalPath(opts.outputPath, syncPathsRef.current?.projectPath)
              : undefined,
          }),
        getTtsPronunciations: async () => (await localAiGetPronunciations()).entries ?? {},
        saveTtsPronunciations: async (entries) => {
          const saved = await localAiSavePronunciations({ entries });
          setGlobalPronunciations(saved.entries ?? {});
          return saved.entries ?? {};
        },
        getCurrentTimeSec: () => currentTimeRef.current,
        renderAt: (tSec) => {
          const st = engineRef.current?.renderAt(tSec);
          if (st) publishEngineStatus(st);
          return st?.collisionCount ?? 0;
        },
        getAspectMode: () => aspectRef.current,
        getWorkspaceMode: () => workspaceModeRef.current,
        listAssets: async (opts) => {
          const all = await listInstalledAssets();
          return filterAssets(all, opts);
        },
        installAsset: async (input) => {
          const installed = await installAssetFromSource(input);
          if (installed.kind === "font") {
            await ensureFontFaceLoaded(installed);
            engineRef.current?.renderCurrent();
          }
          return installed;
        },
        createLocalAsset: async (manifest, files) => {
          const created = await createLocalAsset(manifest, files);
          engineRef.current?.invalidateCustomMotionAsset(created.uri);
          await engineRef.current?.preloadCustomMotionCards(historyRef.current.present);
          setPendingCodeApprovals(engineRef.current?.getPendingCodeMotionApprovals() ?? []);
          engineRef.current?.renderCurrent();
          return created;
        },
        openProjectFile: async (filePath) => {
          const prevProj = historyRef.current.present;
          const prevPath = boundProjectFilePathRef.current;
          const wasInStudio = viewRef.current === "studio";
          const isWin =
            typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent || "");
          const normPath = (p: string) => {
            const s = p.trim().replace(/\\/g, "/").replace(/\/+$/, "");
            return isWin ? s.toLowerCase() : s;
          };
          const switchingAway =
            wasInStudio && (!prevPath || normPath(prevPath) !== normPath(filePath));

          let previousProject:
            | { id: string; title: string; filePath: string | null; autoSaved: boolean }
            | undefined;

          if (switchingAway) {
            let autoSaved = false;
            try {
              localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(prevProj));
              upsertRecentProject(prevProj, { filePath: prevPath ?? undefined });
            } catch {
              // Ignore localStorage quota failures
            }
            if (prevPath) {
              const saveRes = await persistProjectToDisk(prevProj, prevPath);
              autoSaved = saveRes.savedToDisk;
            } else {
              autoSaved = true;
            }
            previousProject = {
              id: prevProj.meta.id,
              title: prevProj.meta.title,
              filePath: prevPath ?? null,
              autoSaved,
            };
          }

          const opened = await openExternalProjectFile(filePath);
          const tl = computeProjectTimeline(opened);

          if (switchingAway && previousProject) {
            setProjectSwitchToast({
              fromId: prevProj.meta.id,
              fromTitle: prevProj.meta.title,
              fromFilePath: prevPath ?? undefined,
              fromSnapshot: prevProj,
              toTitle: opened.meta.title,
              toFilePath: filePath,
              autoSaved: previousProject.autoSaved,
            });
            if (projectSwitchToastTimerRef.current !== null) {
              window.clearTimeout(projectSwitchToastTimerRef.current);
            }
            projectSwitchToastTimerRef.current = window.setTimeout(() => {
              setProjectSwitchToast(null);
            }, 15000);
          }

          return {
            id: opened.meta.id,
            title: opened.meta.title,
            scenes: opened.scenes.length,
            totalDurationSec: Number(tl.totalDurationSec.toFixed(2)),
            filePath,
            ...(previousProject ? { previousProject } : {}),
          };
        },
        createProjectFile: ({ path, content, overwrite }) =>
          createProjectFile(path, content, overwrite),
        inspectLayout: (tSec, opts) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          return engineRef.current.inspectLayoutAt(tSec, opts);
        },
        inspectLayoutAsync: async (tSec, opts) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          const dump = await engineRef.current.inspectLayoutAtAsync(tSec, opts);
          setPendingCodeApprovals(engineRef.current.getPendingCodeMotionApprovals());
          return dump;
        },
        getPendingCodeApprovals: () =>
          engineRef.current?.getPendingCodeMotionApprovals() ?? [],
        writeScratchBase64: (prefix, ext, base64) => inspectWriteScratchBase64(prefix, ext, base64),
        renderAudioClip: async ({ startSec, endSec, sampleRate }) => {
          const tracks = await resolveProjectAudioTracksWithSfx(
            historyRef.current.present,
            syncPathsRef.current?.projectPath,
            { startSec, endSec },
          );
          return inspectRenderAudioClip(tracks, startSec, endSec, sampleRate);
        },
        renderPreviewClip: async ({ startSec, endSec, fps, width, aspect, withAudio }) => {
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          if (activeExportRef.current) {
            const curJob = exportJobsRef.current.get(activeExportRef.current.jobId);
            throw new Error(
              `当前正在导出成片 (${activeExportRef.current.jobId}, ${curJob?.percent ?? 0}%)，请等待完成或取消后再渲染预览短片`,
            );
          }

          // Serialize concurrent `render_preview_clip` calls so they never collide on WebGPU/FFmpeg
          const runJob = async () => {
            const engine = engineRef.current;
            if (!engine) throw new Error("WebGPU engine not initialized");
            const curProj = historyRef.current.present;
            await ensureFreshProjectMedia(
              curProj,
              syncPathsRef.current?.projectPath,
              mediaBaseUrlRef.current,
            );
            const tl = computeProjectTimeline(curProj);
            const safeFps = Math.max(5, Math.min(30, Math.round(fps ?? 15)));
            const targetAspect = aspect ?? aspectRef.current;
            const rawW = Math.max(320, Math.min(1280, Math.round(width ?? 960)));
            const makeEven = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
            const tw = makeEven(targetAspect === "9:16" ? Math.round((rawW * 9) / 16) : rawW);
            const th = makeEven(targetAspect === "9:16" ? rawW : Math.round((rawW * 9) / 16));
            const s0 = Math.max(0, Math.min(tl.totalDurationSec, startSec));
            const s1 = Math.max(s0 + 0.25, Math.min(tl.totalDurationSec, Math.min(s0 + 15, endSec)));
            const durationSec = Number((s1 - s0).toFixed(3));
            const totalFrames = Math.max(2, Math.round(durationSec * safeFps));

            let audioWavPath: string | undefined;
            let hasSourceAudio = false;
            if (withAudio !== false) {
              const tracks = await resolveProjectAudioTracksWithSfx(
                curProj,
                syncPathsRef.current?.projectPath,
                { startSec: s0, endSec: s1 },
              );
              const audioSlice = await inspectRenderAudioClip(tracks, s0, s1, 24000);
              audioWavPath = audioSlice.filePath;
              hasSourceAudio = audioSlice.hasSourceAudio;
            }

            if (isTauriRuntime()) {
              // Binary streaming RGBA directly into hardware-accelerated FFmpeg stdin (constant 1-frame RAM, zero base64!)
              const session = await startExportSession({
                width: tw,
                height: th,
                fps: safeFps,
                totalFrames,
                outPath: "",
                audioPath: audioWavPath,
                fastPreview: true,
              });
              try {
                await engine.streamRenderFramesAsync(s0, s1, {
                  fps: safeFps,
                  width: tw,
                  height: th,
                  aspect: targetAspect,
                  onFrame: (rgba) => postExportFrame(session, rgba),
                  onRepeatFrames: (count) => postExportRepeat(session, count),
                });
                await signalExportFinish(session);
                const finished = await finishExportSession();
                return {
                  filePath: finished.outPath,
                  mimeType: "video/mp4",
                  width: tw,
                  height: th,
                  fps: safeFps,
                  frameCount: finished.framesWritten,
                  durationSec: finished.durationSec,
                  hasAudio: true,
                  hasSourceAudio,
                  bytes: finished.bytes,
                  startSec: Number(s0.toFixed(3)),
                  endSec: Number(s1.toFixed(3)),
                  encoder: session.encoder,
                };
              } catch (err) {
                await cancelExportSession().catch(() => {});
                throw err;
              }
            }

            // Browser dev-preview fallback
            const captured = await engine.capturePreviewFramesAsync(s0, s1, {
              fps: safeFps,
              width: rawW,
              aspect: targetAspect,
            });
            const clip = await inspectEncodePreviewClip(
              captured.width,
              captured.height,
              captured.fps,
              captured.framesRgba,
              audioWavPath,
            );
            return {
              ...clip,
              startSec: captured.startSec,
              endSec: captured.endSec,
              hasSourceAudio,
            };
          };

          const chained = renderQueueRef.current.then(runJob, runJob);
          renderQueueRef.current = chained.then(
            () => undefined,
            () => undefined,
          );
          return chained;
        },
        exportVideo: async (opts) => {
          if (!isTauriRuntime()) {
            throw new Error("成片视频导出需要运行在 Pie AICut 桌面端（依赖本地 FFmpeg 流式管道）");
          }
          if (!engineRef.current) {
            throw new Error("WebGPU engine not initialized");
          }
          if (activeExportRef.current) {
            const curJob = exportJobsRef.current.get(activeExportRef.current.jobId);
            throw new Error(
              `已有正在进行的导出任务 (${activeExportRef.current.jobId}, ${curJob?.percent ?? 0}%)，请先通过 export_status 等待完成或取消`,
            );
          }

          // Wait for any in-flight short preview clip to finish before taking the export session
          await renderQueueRef.current.catch(() => {});

          const engine = engineRef.current;
          if (!engine) throw new Error("WebGPU engine not initialized");
          const curProj = historyRef.current.present;
          const projFilePath = syncPathsRef.current?.projectPath;
          await ensureFreshProjectMedia(curProj, projFilePath, mediaBaseUrlRef.current);
          // A file that exists but failed to open would export as a placeholder, so retry it and then refuse.
          const findUnopenedVideos = async (): Promise<string[]> => {
            const failed = engine.getFailedVideoFiles().map((f) => resolveProjectLocalPath(f, projFilePath));
            if (failed.length === 0) return [];
            return (await checkMediaFilesExist(failed)).filter((item) => item.exists).map((item) => item.raw);
          };
          if ((await findUnopenedVideos()).length > 0) {
            await engine.preloadProjectMedia(
              curProj,
              buildProjectMediaResolver(projFilePath, mediaBaseUrlRef.current),
            );
            const unopened = await findUnopenedVideos();
            if (unopened.length > 0) {
              throw new Error(`以下视频素材打不开，无法导出：${unopened.join("、")}`);
            }
          }
          await syncInstalledFontFaces(await listInstalledAssets()).catch(() => []);
          const tl = computeProjectTimeline(curProj);
          const targetAspect: "16:9" | "9:16" =
            opts.aspect ?? (curProj.meta.aspect === "9:16" ? "9:16" : aspectRef.current);
          const makeEven = (v: number) => Math.max(2, Math.floor(v / 2) * 2);
          const defaultW = targetAspect === "9:16" ? 1080 : 1920;
          const tw = makeEven(Math.max(320, Math.min(3840, Math.round(opts.width ?? defaultW))));
          const defaultH =
            targetAspect === "9:16" ? Math.round((tw * 16) / 9) : Math.round((tw * 9) / 16);
          const th = makeEven(Math.max(180, Math.min(3840, Math.round(opts.height ?? defaultH))));
          const fps = Math.max(10, Math.min(60, Math.round(opts.fps ?? curProj.meta.fps ?? 30)));

          const s0 = Math.max(0, Math.min(tl.totalDurationSec, opts.startSec ?? 0));
          const s1 = Math.max(
            s0 + 1 / fps,
            Math.min(tl.totalDurationSec, opts.endSec ?? tl.totalDurationSec),
          );
          const durationSec = Number((s1 - s0).toFixed(3));
          const totalFrames = Math.max(1, Math.round(durationSec * fps));
          const withAudio = opts.withAudio !== false;

          let finalOutPath = opts.outputPath
            ? resolveProjectLocalPath(opts.outputPath, projFilePath)
            : await getDefaultExportOutputPath(curProj.meta.id, projFilePath);
          if (!/\.mp4$/i.test(finalOutPath)) {
            finalOutPath = `${finalOutPath}.mp4`;
          }
          const videoStageOutPath = withAudio
            ? finalOutPath.replace(/\.mp4$/i, ".video-tmp.mp4")
            : finalOutPath;

          // Pause live playback so animation loop does not compete with export rendering
          setPlaying(false);

          const session = await startExportSession({
            width: tw,
            height: th,
            fps,
            totalFrames,
            outPath: videoStageOutPath,
            encoder: opts.encoder,
            quality: opts.quality,
            fastPreview: false,
          });

          const jobId = `exp-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
          const startedAtMs = Date.now();
          const job: ExportJobRecord = {
            jobId,
            status: "running",
            stage: "rendering",
            projectId: curProj.meta.id,
            projectTitle: curProj.meta.title,
            outputPath: finalOutPath,
            outNoBgmPath: null,
            width: tw,
            height: th,
            fps,
            aspect: targetAspect,
            startSec: Number(s0.toFixed(3)),
            endSec: Number(s1.toFixed(3)),
            durationSec,
            totalFrames,
            renderedFrames: 0,
            percent: 0,
            startedAtMs,
            elapsedSec: 0,
            etaSec: null,
            encoder: session.encoder,
            bytes: null,
            integratedLufs: null,
            truePeakDb: null,
            error: null,
          };

          exportJobsRef.current.set(jobId, job);
          latestExportJobIdRef.current = jobId;
          setActiveExportBanner({ ...job });

          const control = {
            jobId,
            cancelRequested: false,
            promise: Promise.resolve(job),
          };

          markExporting(finalOutPath);
          let lastUiPaintMs = 0;
          const runPipeline = async (): Promise<ExportJobRecord> => {
            try {
              const updateRenderProgress = (doneFrames: number, total: number) => {
                const now = Date.now();
                const elapsed = Math.max(0.01, (now - startedAtMs) / 1000);
                const rate = doneFrames / elapsed;
                const remaining = Math.max(0, total - doneFrames);
                const renderWeight = withAudio ? 92 : 100;
                job.renderedFrames = doneFrames;
                job.elapsedSec = Number(elapsed.toFixed(1));
                job.percent = Math.min(renderWeight, Math.floor((doneFrames / Math.max(1, total)) * renderWeight));
                job.etaSec = rate > 0.1 ? Math.ceil(remaining / rate) : null;
                if (now - lastUiPaintMs >= 250 || doneFrames === total) {
                  lastUiPaintMs = now;
                  setActiveExportBanner({ ...job });
                }
              };
              const streamRes = await engine.streamRenderFramesAsync(s0, s1, {
                fps,
                width: tw,
                height: th,
                aspect: targetAspect,
                exactVideoFrames: true,
                shouldCancel: () => control.cancelRequested,
                onFrame: async (rgba, frameIdx, total) => {
                  await postExportFrame(session, rgba);
                  updateRenderProgress(frameIdx + 1, total);
                },
                onRepeatFrames: async (count, lastFrameIdx, total) => {
                  await postExportRepeat(session, count);
                  updateRenderProgress(lastFrameIdx + 1, total);
                },
              });
              job.perf = streamRes.perf;

              if (streamRes.cancelled || control.cancelRequested) {
                await cancelExportSession().catch(() => {});
                job.status = "cancelled";
                job.stage = "cancelled";
                job.etaSec = 0;
                job.elapsedSec = Number(((Date.now() - startedAtMs) / 1000).toFixed(1));
                setActiveExportBanner({ ...job });
                setTimeout(() => {
                  setActiveExportBanner((cur) => (cur?.jobId === jobId ? null : cur));
                }, 3000);
                return { ...job };
              }

              await signalExportFinish(session);
              const finished = await finishExportSession();

              if (withAudio) {
                job.status = "muxing";
                job.stage = "muxing-audio";
                job.percent = 94;
                job.etaSec = null;
                job.elapsedSec = Number(((Date.now() - startedAtMs) / 1000).toFixed(1));
                setActiveExportBanner({ ...job });

                const mixCfg = await buildExportAudioMixConfig(
                  curProj,
                  projFilePath,
                  finished.outPath,
                  finalOutPath,
                  s0,
                  s1,
                  Boolean(opts.alsoExportNoBgm),
                );
                const mixRes = await mixAudioAndMux(mixCfg);
                job.outputPath = mixRes.outPath;
                job.outNoBgmPath = mixRes.outNoBgmPath;
                job.bytes = mixRes.bytes;
                job.integratedLufs = Number(mixRes.integratedLufs.toFixed(2));
                job.truePeakDb = Number(mixRes.truePeakDb.toFixed(2));
              } else {
                job.outputPath = finished.outPath;
                job.bytes = finished.bytes;
              }

              job.status = "done";
              job.stage = "done";
              job.percent = 100;
              job.etaSec = 0;
              job.elapsedSec = Number(((Date.now() - startedAtMs) / 1000).toFixed(1));
              setActiveExportBanner({ ...job });
              setTimeout(() => {
                setActiveExportBanner((cur) => (cur?.jobId === jobId ? null : cur));
              }, 8000);
              return { ...job };
            } catch (err) {
              await cancelExportSession().catch(() => {});
              job.status = control.cancelRequested ? "cancelled" : "failed";
              job.stage = job.status;
              job.error = control.cancelRequested ? null : String(err);
              job.etaSec = 0;
              job.elapsedSec = Number(((Date.now() - startedAtMs) / 1000).toFixed(1));
              setActiveExportBanner({ ...job });
              setTimeout(() => {
                setActiveExportBanner((cur) => (cur?.jobId === jobId ? null : cur));
              }, 8000);
              return { ...job };
            } finally {
              markExporting(null);
              if (activeExportRef.current?.jobId === jobId) {
                activeExportRef.current = null;
              }
            }
          };

          control.promise = runPipeline();
          activeExportRef.current = control;

          if (opts.wait) {
            return await control.promise;
          }
          return { ...job };
        },
        getExportStatus: async ({ jobId, cancel }) => {
          const targetId = jobId ?? latestExportJobIdRef.current;
          if (!targetId) {
            return { status: "idle", jobId: null };
          }
          const job = exportJobsRef.current.get(targetId);
          if (!job) {
            throw new Error(`未找到导出任务: ${targetId}`);
          }
          if (cancel && activeExportRef.current?.jobId === targetId) {
            activeExportRef.current.cancelRequested = true;
            await cancelExportSession().catch(() => {});
            job.status = "cancelled";
            job.stage = "cancelled";
            job.etaSec = 0;
            job.elapsedSec = Number(((Date.now() - job.startedAtMs) / 1000).toFixed(1));
            setActiveExportBanner({ ...job });
          } else if (job.status === "running" || job.status === "muxing") {
            job.elapsedSec = Number(((Date.now() - job.startedAtMs) / 1000).toFixed(1));
          }
          return { ...job };
        },
        runAudioQc: async ({ startSec, endSec }) => {
          const curProj = historyRef.current.present;
          const base = buildFallbackTimelineAudioQc(curProj, startSec, endSec);
          const allTracks = await resolveProjectAudioTracksWithSfx(
            curProj,
            syncPathsRef.current?.projectPath,
          );
          const w0 = base.window.startSec;
          const w1 = base.window.endSec;
          const scopedTracks = allTracks.filter(
            (t) => t.startSec + Math.max(0.1, t.durationSec) >= w0 && t.startSec <= w1,
          );
          const trackMetrics =
            scopedTracks.length > 0 ? await inspectAudioTracksQc(scopedTracks) : [];
          return {
            ...base,
            trackMetrics,
          };
        },
        getEnvironmentStatus: async (opts) => {
          const force = Boolean(opts?.refresh);
          if (force || !ffmpegCapsRef.current) {
            return refreshEnvironment(force);
          }
          const backend = engineRef.current?.getStatus().backend ?? "webgpu";
          const localAiStatus = await localAiGetStatus().catch(() => null);
          return {
            runtime: isTauriRuntime() ? "tauri-desktop" : "web-preview",
            platform: ffmpegCapsRef.current.platform ?? detectHostPlatform(),
            renderBackend: backend,
            ffmpeg: ffmpegCapsRef.current,
            asr: asrCapsRef.current,
            localAi: summarizeLocalAiForHealth(localAiStatus),
            bridgeRunning: bridgeInfoRef.current?.running ?? true,
          };
        },
        importRecordingBundle: async (opts) => importRecordingBundleRef.current(opts),
        onRecordingHandoff: (payload) => {
          const bp = payload.bundlePath || payload.bundleDir;
          if (bp) {
            setPendingHandoffBundlePath(bp);
            setRecorderOpen(true);
          }
          showToast(`收到录制交接：${payload.bundleId ?? "bundle.json"}，可一键生成粗剪工程`);
        },
      };

      const res = await executeAgentBridgeCommandAsync(command, params, host);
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
        showToast(`AI 直连更新：${res.summary}（${isMacOS() ? "⌘Z" : "Ctrl+Z"} 可撤回）`);
      }
      return res;
    };

    if (isTauriRuntime()) {
      let unlisten: (() => void) | null = null;
      void (async () => {
        const fn = await listenBridgeRequests(async (req) => {
          const res = await runCommand(req.command, req.params ?? {});
          await respondToBridgeRequest({
            requestId: req.requestId,
            ok: res.ok,
            data: res.ok ? res.data : null,
            error: res.ok ? undefined : res.error,
          });
        });
        if (disposed) {
          fn();
          return;
        }
        unlisten = fn;
        const info = await getBridgeInfo();
        if (!disposed && info) {
          bridgeInfoRef.current = info;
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
    const browserInfo: BridgeInfo = {
      running: true,
      port: portNum,
      url: origin,
      mcpUrl: `${origin}/mcp`,
      discoveryPath: "~/.pie-aicut/bridge.json（开发态镜像）",
      contractUrl: `${origin}/api/contract`,
    };
    bridgeInfoRef.current = browserInfo;
    setBridgeInfo(browserInfo);

    const ctrl = new AbortController();
    void (async () => {
      while (!disposed) {
        try {
          const pollStartedAt = performance.now();
          const resp = await fetch("/__bridge/poll", { signal: ctrl.signal });
          if (disposed) break;
          if (resp.status === 204 || !resp.ok) {
            if (!resp.ok) {
              await new Promise((r) => setTimeout(r, 400));
            } else if (performance.now() - pollStartedAt < 1000) {
              // The dev server answers 204 immediately when another preview tab takes over the poll
              // slot; back off so two tabs never ping-pong each other in a tight request loop.
              await new Promise((r) => setTimeout(r, 1500));
            }
            continue;
          }
          const job = (await resp.json()) as {
            requestId: string;
            command: string;
            params: Record<string, unknown>;
          };
          const res = await runCommand(job.command, job.params ?? {});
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
  }, [
    applyProjectToEngine,
    buildProjectMediaResolver,
    commitProject,
    openExternalProjectFile,
    persistProjectToDisk,
    persistReviewDoc,
    refreshEnvironment,
  ]);

  useEffect(() => {
    if (view !== "studio" || !ready) return;
    const handle = window.setTimeout(() => {
      const filePath = syncPathsRef.current?.projectPath;
      const base = mediaBaseUrlRef.current;
      const last = lastMissingCheckRef.current;
      // Project load / relink / recheck already ran this exact check; skip the duplicate disk scan.
      if (
        last &&
        last.project === project &&
        last.projectFilePath === filePath &&
        last.mediaBaseUrl === base
      ) {
        return;
      }
      void runMissingAssetsCheck(project, filePath, base);
    }, 500);
    return () => window.clearTimeout(handle);
  }, [project, ready, runMissingAssetsCheck, view]);

  // Global keyboard shortcuts (guarded against inputs/textareas)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === "INPUT" || target?.tagName === "TEXTAREA" || target?.tagName === "SELECT";
      if (inInput) return;

      if (viewRef.current !== "studio") {
        if (e.key === "Escape") setBridgeModalOpen(false);
        return;
      }

      if (e.key === " ") {
        e.preventDefault();
        handleTogglePlay();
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

      if (workspaceModeRef.current === "review") {
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && k === "b") {
          e.preventDefault();
          setReviewPanelCollapsed((v) => !v);
        } else if (k === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          setImmersivePreview((v) => !v);
        } else if (k === "m" && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          setPlaying(false);
          setReviewPanelCollapsed(false);
          setComposerOpen(true);
        } else if (k === "b" && !e.ctrlKey && !e.metaKey) {
          e.preventDefault();
          setPlaying(false);
          setIsDrawingRegionBox((v) => !v);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          const fps = historyRef.current.present.meta.fps || 30;
          const stepSec = (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 1 : 1 / fps);
          handleScrub(currentTimeRef.current + stepSec);
        } else if (e.key === "Escape") {
          if (isDrawingBoxRef.current) setIsDrawingRegionBox(false);
          else if (immersivePreviewRef.current) setImmersivePreview(false);
          else if (composerOpenRef.current) setComposerOpen(false);
        }
        return;
      }

      const k = e.key.toLowerCase();
      if (k === "v") setTool("select");
      else if (k === "h") setTool("pan");
      else if (k === "p") setTool("place");
      else if (k === "r") setTool("route");
      else if (k === "f") setTool("paint");
      else if (k === "t" && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        handleAddText();
      }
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
        if (sel.kind === "text") {
          commitProject(deleteTextClip(cur, sel.sceneId, sel.textId));
          setSelection({ kind: "none" });
        } else if (sel.kind === "place") {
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
  }, [cancelDraftRoute, commitProject, finishDraftRoute, handleAddKeyframe, handleAddText, handleRedo, handleScrub, handleTogglePlay, handleUndo]);

  // Subscribe to background audio waveform decode updates & clean up on unmount
  useEffect(() => {
    const player = audioPreviewRef.current;
    if (!player) return;
    const unsub = player.subscribe(() => setWaveformRev((r) => r + 1));
    return () => {
      unsub();
      player.dispose();
    };
  }, []);

  const handleToggleAudioMute = useCallback((track: keyof AudioTrackMutes) => {
    setAudioMutes((prev) => {
      const next = { ...prev, [track]: !prev[track] };
      audioMutesRef.current = next;
      return next;
    });
  }, []);

  const handleSoloAudioTrack = useCallback((track: keyof AudioTrackMutes) => {
    const cur = historyRef.current.present;
    const available = {
      voice: cur.scenes.some((s) => Boolean(s.voice.file)),
      bgm: Boolean(cur.audio?.bgm?.file),
      sfx: collectProjectSfxCues(cur).length > 0,
    };
    setAudioMutes((prev) => {
      const next = toggleSoloAudioTrack(prev, track, available);
      audioMutesRef.current = next;
      return next;
    });
  }, []);

  const getDecodedWaveform = useCallback(
    (file: string | undefined) => audioPreviewRef.current?.getWaveform(file) ?? null,
    [],
  );

  // Immediately propagate master volume/mute updates while playing
  useEffect(() => {
    if (!playing || !ready) return;
    audioPreviewRef.current?.sync(
      historyRef.current.present,
      timelineRef.current,
      currentTimeRef.current,
      true,
      playbackSpeedRef.current,
      audioMutesRef.current,
      effectiveMasterVol,
    );
    engineRef.current?.syncVideoPlayback(true, playbackSpeedRef.current, effectiveMasterVol);
  }, [effectiveMasterVol, playing, ready]);

  // Playback loop (supports review speed multiplier + live voice/BGM/SFX + VideoLayer sync + optional loop)
  useEffect(() => {
    if (!playing || !ready) {
      engineRef.current?.syncVideoPlayback(false, playbackSpeedRef.current, effectiveMasterVolRef.current);
      audioPreviewRef.current?.pauseAll();
      setAudioLevel(0);
      return;
    }
    const initProj = historyRef.current.present;
    const initTl = timelineRef.current;
    audioPreviewRef.current?.sync(
      initProj,
      initTl,
      currentTimeRef.current,
      true,
      playbackSpeedRef.current,
      audioMutesRef.current,
      effectiveMasterVolRef.current,
    );
    let rafId = 0;
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = ((now - lastTs) / 1000) * playbackSpeedRef.current;
      lastTs = now;
      const prev = currentTimeRef.current;
      const curProj = historyRef.current.present;
      const curTl = timelineRef.current;
      const totalDur = Math.max(0.1, curTl.totalDurationSec);
      const next = prev + dt;
      const masterVol = effectiveMasterVolRef.current;

      if (next >= totalDur && !loopPlaybackRef.current) {
        if (!audioMutesRef.current.sfx && totalDur > prev) {
          sharedSfxPlayer.triggerWindow(prev, totalDur, projectSfxCuesRef.current, masterVol);
        }
        currentTimeRef.current = totalDur;
        const engine = engineRef.current;
        if (engine) {
          engine.setManualCamera(null);
          publishEngineStatus(engine.renderAt(totalDur));
          engine.syncVideoPlayback(false, playbackSpeedRef.current, masterVol);
        }
        audioPreviewRef.current?.pauseAll();
        setAudioLevel(0);
        setCurrentTime(totalDur);
        setPlaying(false);
        return;
      }

      const wrapped = next >= totalDur ? 0 : next;
      currentTimeRef.current = wrapped;

      if (wrapped > prev && !audioMutesRef.current.sfx) {
        sharedSfxPlayer.triggerWindow(prev, wrapped, projectSfxCuesRef.current, masterVol);
      }
      const snap = audioPreviewRef.current?.sync(
        curProj,
        curTl,
        wrapped,
        true,
        playbackSpeedRef.current,
        audioMutesRef.current,
        masterVol,
      );
      if (snap) {
        setAudioLevel((old) => (Math.abs(old - snap.level) > 0.04 ? snap.level : old));
      }
      const engine = engineRef.current;
      if (engine) {
        engine.setManualCamera(null);
        publishEngineStatus(engine.renderAt(wrapped));
        engine.syncVideoPlayback(true, playbackSpeedRef.current, masterVol);
      }
      setCurrentTime(wrapped);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      engineRef.current?.syncVideoPlayback(false, playbackSpeedRef.current, effectiveMasterVolRef.current);
      audioPreviewRef.current?.pauseAll();
      setAudioLevel(0);
    };
  }, [playing, ready, timeline.totalDurationSec]);

  const handleImportJsonText = async (text: string) => {
    try {
      const raw = JSON.parse(text) as { notes?: unknown; scenes?: unknown };
      if (Array.isArray(raw.notes) && !Array.isArray(raw.scenes)) {
        const doc = parseReviewNotesJson(text, project);
        persistReviewDoc(doc);
        if (doc.notes[0]) {
          setSelectedNoteId(doc.notes[0].id);
          handleScrub(doc.notes[0].timeSec);
        }
        return;
      }
      const parsed = MappieProjectSchema.parse(raw);
      viewRef.current = "studio";
      setView("studio");
      await applyProjectToEngine(parsed, geoJsonRef.current, undefined, "", { recordRecent: true });
    } catch (err) {
      alert(`JSON 工程格式校验失败: ${String(err)}`);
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

  const selectedNote = useMemo(
    () => reviewDoc.notes.find((n) => n.id === selectedNoteId) ?? null,
    [reviewDoc.notes, selectedNoteId],
  );

  const hoveredNote = useMemo(
    () => (hoveredNoteId ? reviewDoc.notes.find((n) => n.id === hoveredNoteId) ?? null : null),
    [reviewDoc.notes, hoveredNoteId],
  );

  const editableDraftBox: RegionBox | null =
    workspaceMode === "review" && composerOpen && draftRegionBox ? draftRegionBox : null;

  const displayRegionOverlay: RegionDisplayOverlay | null = useMemo(() => {
    if (workspaceMode !== "review") return null;
    const target =
      hoveredNote?.regionBox
        ? hoveredNote
        : selectedNote?.regionBox && Math.abs(currentTime - selectedNote.timeSec) <= 2.5
          ? selectedNote
          : null;
    if (!target?.regionBox) return null;
    const statusText =
      target.status === "resolved"
        ? t("AI 已改待验", "Resolved")
        : target.status === "approved"
          ? t("已通过", "Approved")
          : t("待 AI 改", "Open");
    return {
      box: target.regionBox,
      stroke: target.status === "resolved" ? "#81c995" : "#f28b82",
      fill:
        target.status === "resolved"
          ? "rgba(129, 201, 149, 0.14)"
          : "rgba(242, 139, 130, 0.15)",
      label: `${target.id} · ${statusText}`,
    };
  }, [currentTime, hoveredNote, selectedNote, t, workspaceMode]);

  const cursorClass =
    workspaceMode === "review"
      ? isDrawingRegionBox
        ? "cursor-crosshair"
        : "cursor-pointer"
      : tool === "pan"
        ? "cursor-grab active:cursor-grabbing"
        : tool === "place" || tool === "route" || tool === "paint"
          ? "cursor-crosshair"
          : "cursor-default";

  const isFontInstalled = useCallback((family: string) => engineRef.current?.hasFont(family) !== false, []);
  const selectedTextClip =
    selection.kind === "text"
      ? project.scenes.find((s) => s.id === selection.sceneId)?.textClips?.find((c) => c.id === selection.textId)
      : undefined;
  const selectedTextScene =
    selection.kind === "text" ? timeline.scenes.find((s) => s.scene.id === selection.sceneId) : undefined;
  const selectedText =
    selectedTextClip && selectedTextScene
      ? {
          clip: selectedTextClip,
          range: engineRef.current?.resolveClipRange(selectedTextScene, selectedTextClip) ?? { from: 0, to: 0 },
          sceneDurationSec: selectedTextScene.durationSec,
          isFontInstalled,
        }
      : undefined;
  const openNoteCount = reviewDoc.notes.filter((n) => n.status === "open").length;
  const resolvedNoteCount = reviewDoc.notes.filter((n) => n.status === "resolved").length;

  const defaultBridgeInfo = useMemo<BridgeInfo>(
    () => ({
      running: true,
      port: 17420,
      url: "http://127.0.0.1:17420",
      mcpUrl: "http://127.0.0.1:17420/mcp",
      discoveryPath: "~/.pie-aicut/bridge.json",
      contractUrl: "http://127.0.0.1:17420/api/contract",
    }),
    [],
  );
  const activeBridgeInfo: BridgeInfo = bridgeInfo ?? defaultBridgeInfo;

  const hostPlatform = useMemo(() => detectHostPlatform(), []);
  const envIssues = useMemo(
    () =>
      collectEnvironmentIssues(
        {
          isDesktop: isTauriRuntime(),
          platform: hostPlatform,
          renderBackend,
          ffmpeg: ffmpegCaps,
          asr: asrCaps,
          bridgeInfo: activeBridgeInfo,
        },
        locale,
      ),
    [activeBridgeInfo, asrCaps, ffmpegCaps, hostPlatform, locale, renderBackend],
  );
  const envResolvedSummary = useMemo(
    () => formatEnvironmentResolvedSummary({ ffmpeg: ffmpegCaps, asr: asrCaps, renderBackend }, locale),
    [asrCaps, ffmpegCaps, locale, renderBackend],
  );

  const handleCopyAgentConnectPrompt = async () => {
    try {
      await navigator.clipboard.writeText(buildAgentConnectPrompt(activeBridgeInfo, locale));
      setCopiedConnectPrompt(true);
      window.setTimeout(() => setCopiedConnectPrompt(false), 2200);
    } catch {
      setBridgeModalOpen(true);
    }
  };

  // Load DeskFamiliar Hub runtime info (version, os, arch, PIE_AICUT_OFFLINE env)
  useEffect(() => {
    let cancelled = false;
    void getHubRuntimeInfo()
      .then((info) => {
        if (!cancelled) {
          setHubRuntime(info);
          setHubRuntimeLoaded(true);
        }
      })
      .catch(() => {
        if (!cancelled) setHubRuntimeLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const runHubBootstrap = useCallback(
    async (opts?: { manual?: boolean; prefsOverride?: HubPreferences }) => {
      const activePrefs = opts?.prefsOverride ?? hubPrefs;
      if (isHubOfflineEffective(activePrefs, hubRuntime.offlineEnv)) {
        return null;
      }
      if (!opts?.manual && activePrefs.updateChannel === "off") {
        return null;
      }
      const policy = activePrefs.updateChannel === "off" ? "stable" : activePrefs.updateChannel;
      const baseUrl = hubRuntime.apiBaseOverride || HUB_API_BASE;

      setHubChecking(true);
      setHubCheckFailed(false);
      try {
        let bucket: number | undefined;
        if (activePrefs.telemetryEnabled) {
          try {
            const hash = await getInstallHash();
            bucket = bucketFromInstallHash(hash);
          } catch {
            bucket = undefined;
          }
        }
        const data = await fetchBootstrap({
          version: hubRuntime.version,
          os: hubRuntime.os,
          arch: hubRuntime.arch,
          policy,
          lang: locale === "zh" ? "zh-CN" : "en",
          bucket,
          baseUrl,
          timeoutMs: 5000,
        });
        if (data) {
          setHubBootstrap(data);
        } else if (opts?.manual) {
          setHubCheckFailed(true);
        }
        return data;
      } finally {
        setHubChecking(false);
      }
    },
    [hubPrefs, hubRuntime, locale],
  );

  const hubPrefsRef = useRef(hubPrefs);
  hubPrefsRef.current = hubPrefs;
  const hubRuntimeRef = useRef(hubRuntime);
  hubRuntimeRef.current = hubRuntime;
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const runHubBootstrapRef = useRef(runHubBootstrap);
  runHubBootstrapRef.current = runHubBootstrap;

  // Startup delayed async bootstrap (4s delay, never blocks editor startup) + daily zero-PII telemetry
  useEffect(() => {
    if (!hubRuntimeLoaded || hubStartupRanRef.current) return;

    const timer = window.setTimeout(() => {
      if (hubStartupRanRef.current) return;
      hubStartupRanRef.current = true;

      const curPrefs = hubPrefsRef.current;
      const curRuntime = hubRuntimeRef.current;
      const curLocale = localeRef.current;
      const effectiveOffline = isHubOfflineEffective(curPrefs, curRuntime.offlineEnv);
      if (effectiveOffline) return;

      void (async () => {
        const installedDisk = await pluginsListInstalled().catch(() => []);
        const officialIds = installedDisk
          .filter((p) => p.trustLevel === "official")
          .map((p) => p.pluginId);
        setInstalledOfficialPluginIds(officialIds);
        installedOfficialPluginIdsRef.current = officialIds;

        const [bootstrap, pluginSync] = await Promise.all([
          curPrefs.updateChannel !== "off" ? runHubBootstrapRef.current({ manual: false }) : Promise.resolve(null),
          syncPluginCatalog({
            hubPrefs: curPrefs,
            offlineEnv: curRuntime.offlineEnv,
            appVersion: curRuntime.version,
            os: curRuntime.os,
            arch: curRuntime.arch,
            lang: curLocale === "zh" ? "zh-CN" : "en-US",
            apiBase: curRuntime.apiBaseOverride,
          }).catch(() => null),
        ]);

        if (pluginSync) {
          setPluginUpdateCount(pluginSync.items.filter((i) => i.installed && i.hasUpdate).length);
          setRunningPluginCount(pluginSync.items.filter((i) => i.runtime?.running).length);
        }

        const serverAllowsTelemetry = bootstrap ? bootstrap.telemetry_enabled !== false : true;
        if (
          !isHubOfflineEffective(curPrefs, curRuntime.offlineEnv) &&
          curPrefs.telemetryEnabled &&
          serverAllowsTelemetry &&
          !hasSentTelemetryToday()
        ) {
          try {
            const installHash = await getInstallHash();
            const ff = ffmpegCapsRef.current;
            const payload = buildTelemetryPayload({
              installHash,
              appVersion: curRuntime.version,
              channel: mapPolicyToTelemetryChannel(curPrefs.updateChannel),
              os: curRuntime.os,
              arch: curRuntime.arch,
              locale: curLocale === "zh" ? "zh-CN" : "en-US",
              renderer: renderBackendRef.current,
              hasFfmpeg: Boolean(ff?.available),
              encoder: normalizeEncoderKind(ff?.preferredEncoder, Boolean(ff?.available)),
              mcpBridgeUsed: bridgeActivitiesCountRef.current > 0,
              exportOk: 0,
              exportErr: 0,
              installedPlugins: installedOfficialPluginIdsRef.current,
            });
            const ok = await sendTelemetryPing({
              payload,
              baseUrl: curRuntime.apiBaseOverride || HUB_API_BASE,
              timeoutMs: 5000,
            });
            if (ok) {
              markTelemetrySentToday();
            }
          } catch {
            // Silent ignore per contract
          }
        }
      })();
    }, 4000);

    return () => window.clearTimeout(timer);
  }, [hubRuntimeLoaded]);

  // Listen to native Tauri recording handoffs & floating recorder bar commands
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    let pollInFlight = false;
    let unlistenHandoff: (() => void) | null = null;
    let unlistenBarImport: (() => void) | null = null;
    let unlistenBarPlugins: (() => void) | null = null;
    void listenRecordingHandoff((payload) => {
      if (disposed) return;
      const bp = payload.bundlePath || payload.bundleDir;
      if (bp) {
        setPendingHandoffBundlePath(bp);
      }
    }).then((fn) => {
      if (disposed) fn();
      else unlistenHandoff = fn;
    });
    void listenRecorderImportBundle((bundlePath) => {
      if (disposed) return;
      void importRecordingBundleRef.current({ bundlePath, openInStudio: true });
    }).then((fn) => {
      if (disposed) fn();
      else unlistenBarImport = fn;
    });
    void listenRecorderOpenPlugins(() => {
      if (disposed) return;
      viewRef.current = "hub";
      setView("hub");
      setHubTab("plugins");
    }).then((fn) => {
      if (disposed) fn();
      else unlistenBarPlugins = fn;
    });
    const pollId = window.setInterval(() => {
      if (disposed || pollInFlight || document.hidden) return;
      pollInFlight = true;
      void pluginsRuntimeStatus()
        .then((list) => {
          if (!disposed) {
            setRunningPluginCount(list.filter((s) => s.running).length);
          }
        })
        .catch(() => undefined)
        .finally(() => {
          pollInFlight = false;
        });
    }, 4000);
    return () => {
      disposed = true;
      unlistenHandoff?.();
      unlistenBarImport?.();
      unlistenBarPlugins?.();
      window.clearInterval(pollId);
    };
  }, []);

  // Build transparent plaintext telemetry payload preview when About/Settings modal is open
  useEffect(() => {
    if (!aboutModalOpen) return;
    let cancelled = false;
    void (async () => {
      const hash = hubPrefs.telemetryEnabled
        ? await getInstallHash().catch(() => "0".repeat(64))
        : "<disabled — not generated or sent>";
      if (cancelled) return;
      const ff = ffmpegCaps;
      setTelemetryPreview(
        buildTelemetryPayload({
          installHash: hash,
          appVersion: hubRuntime.version,
          channel: mapPolicyToTelemetryChannel(hubPrefs.updateChannel),
          os: hubRuntime.os,
          arch: hubRuntime.arch,
          locale: locale === "zh" ? "zh-CN" : "en-US",
          renderer: renderBackend,
          hasFfmpeg: Boolean(ff?.available),
          encoder: normalizeEncoderKind(ff?.preferredEncoder, Boolean(ff?.available)),
          mcpBridgeUsed: bridgeActivities.length > 0,
          exportOk: 0,
          exportErr: 0,
          installedPlugins: installedOfficialPluginIds,
        }),
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [
    aboutModalOpen,
    bridgeActivities.length,
    ffmpegCaps,
    hubPrefs.telemetryEnabled,
    hubPrefs.updateChannel,
    hubRuntime,
    locale,
    renderBackend,
  ]);

  const handleUpdateHubPrefs = useCallback(
    (patch: Partial<HubPreferences>) => {
      const next = saveHubPrefs({ ...hubPrefs, ...patch });
      setHubPrefs(next);
      if (isHubOfflineEffective(next, hubRuntime.offlineEnv)) {
        setHubCheckFailed(false);
        return;
      }
      if (
        (patch.updateChannel && patch.updateChannel !== "off") ||
        patch.networkMode === "online"
      ) {
        void runHubBootstrap({ manual: false, prefsOverride: next });
      }
    },
    [hubPrefs, hubRuntime.offlineEnv, runHubBootstrap],
  );

  const handleDismissHubNotice = useCallback((noticeId: number) => {
    setDismissedNoticeIds(dismissNoticeId(noticeId));
  }, []);

  const visibleHubNotices = useMemo(() => {
    if (isHubOfflineEffective(hubPrefs, hubRuntime.offlineEnv)) return [];
    const notices = hubBootstrap?.notices ?? [];
    return notices.filter((n) => !n.dismissible || !dismissedNoticeIds.includes(n.id));
  }, [dismissedNoticeIds, hubBootstrap, hubPrefs, hubRuntime.offlineEnv]);

  const hubUpdateVersion = useMemo(() => {
    if (isHubOfflineEffective(hubPrefs, hubRuntime.offlineEnv)) return null;
    if (!hubBootstrap?.has_update || !hubBootstrap.latest_release) return null;
    return hubBootstrap.latest_release.version;
  }, [hubBootstrap, hubPrefs, hubRuntime.offlineEnv]);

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
      className="flex h-screen w-screen flex-col bg-[#131314] text-[#e3e3e3]"
    >
      {/* Frameless Integrated Three-Zone Title Bar */}
      {!(view === "studio" && workspaceMode === "review" && immersivePreview) && (
        <TitleBar
          view={view}
          hubTab={hubTab}
          onOpenAbout={() => setAboutModalOpen(true)}
          onSelectHubTab={setHubTab}
          onBackToHub={() => {
            setPlaying(false);
            viewRef.current = "hub";
            setView("hub");
          }}
          projectTitle={project.meta.title}
          projectFilePath={syncPathsRef.current?.projectPath}
          mapEnabled={project.map.enabled !== false}
          totalDurationSec={timeline.totalDurationSec}
          workspaceMode={workspaceMode}
          openNoteCount={openNoteCount}
          resolvedNoteCount={resolvedNoteCount}
          bridgeInfo={activeBridgeInfo}
          bridgeActivityCount={bridgeActivities.length}
          copiedConnectPrompt={copiedConnectPrompt}
          onOpenBridgeModal={() => setBridgeModalOpen(true)}
          onCopyConnectPrompt={() => void handleCopyAgentConnectPrompt()}
          envIssues={envIssues}
          onOpenEnvModal={openEnvModal}
          hubUpdateVersion={hubUpdateVersion}
          hubUpdateLevel={hubBootstrap?.update_level}
          pluginUpdateCount={pluginUpdateCount}
          runningPluginCount={runningPluginCount}
          onOpenAudioQc={() => void openAudioQcModal()}
        />
      )}

      {visibleHubNotices.length > 0 && (
        <HubNoticeBanner notices={visibleHubNotices} onDismiss={handleDismissHubNotice} />
      )}

      {/* Project Hub / Assets Hub (Default Start Screen) */}
      {view === "hub" && hubTab === "projects" && (
        <ProjectHub
          recentProjects={recentProjects}
          bridgePort={activeBridgeInfo.port}
          contractUrl={activeBridgeInfo.contractUrl}
          copiedConnectPrompt={copiedConnectPrompt}
          onCopyConnectPrompt={() => void handleCopyAgentConnectPrompt()}
          onSelectTemplate={(key) => void openSampleTemplate(key)}
          onOpenRecent={(entry) => void openRecentEntry(entry)}
          onTogglePinRecent={(id) => setRecentProjects(togglePinRecentProject(id))}
          onRemoveRecent={(id) => setRecentProjects(removeRecentProject(id))}
          onImportJsonFile={(raw) => void handleImportJsonText(raw)}
          onOpenBridgeModal={() => setBridgeModalOpen(true)}
          getOpenNoteCount={countOpenNotesInStorage}
          envIssues={envIssues}
          recheckingEnv={envRechecking}
          onRecheckEnv={() => void refreshEnvironment(true)}
          onOpenEnvModal={openEnvModal}
          onOpenRecorder={() => {
            if (isTauriRuntime()) {
              void recorderBarOpen().catch((err) => {
                setAgentToast(err instanceof Error ? err.message : String(err));
                setRecorderOpen(true);
              });
            } else {
              setRecorderOpen(true);
            }
          }}
        />
      )}

      {view === "hub" && hubTab === "assets" && <AssetsHub />}

      {view === "hub" && hubTab === "plugins" && (
        <PluginsHub
          hubPrefs={hubPrefs}
          hubRuntime={hubRuntime}
          onOpenRecorder={() => {
            if (isTauriRuntime()) {
              void recorderBarOpen().catch((err) => {
                setAgentToast(err instanceof Error ? err.message : String(err));
                setRecorderOpen(true);
              });
            } else {
              setRecorderOpen(true);
            }
          }}
          onEnvironmentChanged={handleEnvironmentChanged}
          onCatalogSynced={handlePluginCatalogSynced}
        />
      )}

      {/* Main Studio Workspace (Kept mounted so WebGPU & AI Bridge remain live across Hub <-> Studio) */}
      <div className={view === "studio" ? "flex min-h-0 flex-1 flex-col" : "hidden"}>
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
                publishEngineStatus(engineRef.current.getStatus());
              }
            }}
            onTogglePlaceVisibility={(placeId) =>
              commitProject(togglePlaceInScene(project, activeTimedScene.scene.id, placeId))
            }
            onSelectRoute={(routeId) => setSelection({ kind: "route", routeId })}
          />
        )}

        {/* Center Stage: Interactive WebGPU Canvas */}
        <main ref={stageOuterRef} className="group/stage relative flex min-w-0 flex-1 items-center justify-center bg-[#131314]">
          {workspaceMode === "edit" && (
            <FloatingToolbar
              tool={tool}
              onSelectTool={(t) => {
                if (t !== "route" && draftRoutePoints.length > 0) cancelDraftRoute();
                setTool(t);
              }}
              onAddKeyframe={handleAddKeyframe}
              onAddText={handleAddText}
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
            className={`relative shrink-0 overflow-hidden rounded-2xl border border-white/[0.08] shadow-2xl ${cursorClass}`}
          >
            <div
              ref={stageContainerRef}
              onContextMenu={(e) => {
                e.preventDefault();
                if (workspaceMode === "edit" && tool === "route") cycleDraftRouteKind();
              }}
              onMouseDown={(e) => {
                if (workspaceMode === "review") {
                  const mapEnabled = project.map.enabled !== false;
                  if (mapEnabled && (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey))) {
                    dragRef.current = { kind: "pan", lastX: e.clientX, lastY: e.clientY, moved: false };
                  }
                  return;
                }

                const rect = e.currentTarget.getBoundingClientRect();
                const sx = e.clientX - rect.left;
                const sy = e.clientY - rect.top;

                // Middle click or right click or pan tool -> pan
                if (e.button === 1 || e.button === 2 || tool === "pan") {
                  dragRef.current = { kind: "pan", lastX: e.clientX, lastY: e.clientY, moved: false };
                  return;
                }
                if (e.button !== 0) return;

                if (tool === "select") {
                  const textId = engineRef.current?.hitTestTextClip(sx, sy) ?? null;
                  const sceneId = activeTimedRef.current.scene.id;
                  const clip = activeTimedRef.current.scene.textClips?.find((c) => c.id === textId);
                  if (clip) {
                    setSelection({ kind: "text", sceneId, textId: clip.id });
                    dragRef.current = {
                      kind: "text",
                      sceneId,
                      textId: clip.id,
                      grabX: clip.x - sx / rect.width,
                      grabY: clip.y - sy / rect.height,
                      moved: false,
                    };
                    return;
                  }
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
                    if (Math.hypot(dx, dy) > 2) {
                      drag.moved = true;
                      if (workspaceMode === "review") setHasManualCamera(true);
                    }
                    drag.lastX = e.clientX;
                    drag.lastY = e.clientY;
                    engine.panByPixels(dx, dy);
                    publishEngineStatus(engine.getStatus());
                    return;
                  }
                  if (drag.kind === "text") {
                    // Snap to the centre lines within a few screen pixels
                    const snap = (v: number, size: number) =>
                      Math.abs(v - 0.5) * size < 6 ? 0.5 : Number(v.toFixed(4));
                    const limit = (v: number) => Math.max(-1, Math.min(2, v));
                    drag.moved = true;
                    updateTextClip(drag.sceneId, drag.textId, {
                      x: snap(limit(sx / rect.width + drag.grabX), rect.width),
                      y: snap(limit(sy / rect.height + drag.grabY), rect.height),
                    });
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

                if (workspaceMode === "review") {
                  if (e.button === 0 && !isDrawingRegionBox && !e.shiftKey) {
                    handleTogglePlay();
                  }
                  return;
                }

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
                if (workspaceMode === "review" && !isDrawingRegionBox) {
                  setImmersivePreview((v) => !v);
                  return;
                }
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
                if (workspaceMode === "review") {
                  if (project.map.enabled !== false && (e.altKey || e.ctrlKey)) {
                    e.preventDefault();
                    engineRef.current?.zoomByFactor(e.deltaY > 0 ? 1.12 : 0.89);
                    publishEngineStatus(engineRef.current?.getStatus() ?? null);
                    setHasManualCamera(true);
                  }
                  return;
                }
                e.preventDefault();
                engineRef.current?.zoomByFactor(e.deltaY > 0 ? 1.12 : 0.89);
                publishEngineStatus(engineRef.current?.getStatus() ?? null);
              }}
              className="h-full w-full"
            />

            {/* Crisp HTML Director Review Region-Box Overlay (non-distorted & editable) */}
            {workspaceMode === "review" && (
              <ReviewRegionOverlay
                isDrawing={isDrawingRegionBox}
                editableBox={editableDraftBox}
                editableLabel={t("待保存问题区域（可拖拽调整）", "Draft region (drag to adjust)")}
                displayOverlay={displayRegionOverlay}
                onFinishDraw={(finalized) => {
                  setDraftRegionBox(finalized);
                  setIsDrawingRegionBox(false);
                  setReviewPanelCollapsed(false);
                  setComposerOpen(true);
                }}
                onCancelDraw={() => setIsDrawingRegionBox(false)}
                onChangeEditableBox={(nextBox) => setDraftRegionBox(nextBox)}
              />
            )}
          </div>

          {!ready && (
            <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-[#131314]/80">
              <div className="rounded-full border border-white/[0.1] bg-[#1e1f20] px-5 py-2.5 text-sm text-[#a8c7fa] shadow-xl">
                {loadingMsg}
              </div>
            </div>
          )}

          {activeExportBanner && (
            <div
              data-testid="export-live-banner"
              className="absolute top-14 left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-full border border-[#a8c7fa]/35 bg-[#131722]/95 px-4 py-1.5 font-mono text-xs text-[#e3e3e3] shadow-xl backdrop-blur"
            >
              <span
                className={
                  activeExportBanner.status === "done"
                    ? "text-[#81c995]"
                    : activeExportBanner.status === "failed"
                      ? "text-[#f28b82]"
                      : "text-[#a8c7fa]"
                }
              >
                {activeExportBanner.status === "done"
                  ? `成片导出完成 (${activeExportBanner.bytes ? `${(activeExportBanner.bytes / 1048576).toFixed(1)} MB` : ""})`
                  : activeExportBanner.status === "muxing"
                    ? `正在混音封装 (${activeExportBanner.percent}%)…`
                    : activeExportBanner.status === "failed"
                      ? `导出失败: ${activeExportBanner.error ?? "未知错误"}`
                      : activeExportBanner.status === "cancelled"
                        ? "已取消导出"
                        : `渲染成片 ${activeExportBanner.percent}% · ${activeExportBanner.renderedFrames}/${activeExportBanner.totalFrames} 帧${activeExportBanner.etaSec !== null ? ` · 约剩 ${activeExportBanner.etaSec}s` : ""}`}
              </span>
              {(activeExportBanner.status === "running" || activeExportBanner.status === "muxing") && (
                <button
                  type="button"
                  onClick={() => {
                    if (activeExportRef.current?.jobId === activeExportBanner.jobId) {
                      activeExportRef.current.cancelRequested = true;
                      void cancelExportSession();
                    }
                  }}
                  className="rounded-full bg-white/10 px-2 py-0.5 text-[11px] text-[#f28b82] hover:bg-white/20"
                >
                  取消
                </button>
              )}
            </div>
          )}

          {agentToast && (
            <div
              data-testid="agent-live-toast"
              className="pointer-events-none absolute top-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-[#81c995]/35 bg-[#0f291e]/95 px-4 py-1.5 font-mono text-xs text-[#81c995] shadow-lg backdrop-blur"
            >
              {agentToast}
            </div>
          )}

          {projectSwitchToast && (
            <div
              data-testid="project-switch-toast"
              className={`pointer-events-auto absolute ${activeExportBanner ? "top-24" : "top-14"} left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-[#a8c7fa]/40 bg-[#131722]/95 px-4 py-1.5 text-xs text-[#e3e3e3] shadow-xl backdrop-blur`}
            >
              <span>
                已打开「{projectSwitchToast.toTitle}」· 原工程「{projectSwitchToast.fromTitle}」
                {projectSwitchToast.autoSaved ? "已自动保存" : "已保留快照"}
              </span>
              <button
                type="button"
                onClick={() => {
                  const snap = projectSwitchToast;
                  if (projectSwitchToastTimerRef.current !== null) {
                    window.clearTimeout(projectSwitchToastTimerRef.current);
                    projectSwitchToastTimerRef.current = null;
                  }
                  setProjectSwitchToast(null);
                  if (snap.fromFilePath) {
                    void openExternalProjectFile(snap.fromFilePath);
                  } else {
                    void applyProjectToEngine(snap.fromSnapshot, geoJsonRef.current, undefined, "", {
                      recordRecent: true,
                    });
                  }
                }}
                className="rounded-full bg-[#a8c7fa]/20 px-2.5 py-0.5 font-medium text-[#a8c7fa] transition hover:bg-[#a8c7fa]/35"
              >
                切回《{projectSwitchToast.fromTitle}》
              </button>
              <button
                type="button"
                aria-label="关闭切换提示"
                onClick={() => {
                  if (projectSwitchToastTimerRef.current !== null) {
                    window.clearTimeout(projectSwitchToastTimerRef.current);
                    projectSwitchToastTimerRef.current = null;
                  }
                  setProjectSwitchToast(null);
                }}
                className="rounded-full p-0.5 text-[#9aa0a6] hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {pendingCodeApprovals.length > 0 && !immersivePreview && (
            <div
              data-testid="custom-code-consent-banner"
              className={`pointer-events-auto absolute ${
                activeExportBanner && projectSwitchToast
                  ? "top-36"
                  : activeExportBanner || projectSwitchToast
                    ? "top-24"
                    : "top-14"
              } left-1/2 z-30 flex -translate-x-1/2 items-center gap-2.5 rounded-full border border-amber-400/50 bg-[#271b0c]/95 px-4 py-1.5 text-xs text-amber-100 shadow-xl backdrop-blur`}
            >
              <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
              <span>
                {t(
                  `检测到 ${pendingCodeApprovals.length} 个未授权社区代码动效卡片（已安全拦截，API 不可自动授权）`,
                  `${pendingCodeApprovals.length} custom code motion card(s) require manual Studio approval`,
                )}
              </span>
              <button
                type="button"
                data-testid="btn-open-code-consent"
                onClick={() => setCodeConsentTarget(pendingCodeApprovals[0] ?? null)}
                className="rounded-full bg-amber-400 px-3 py-0.5 font-semibold text-[#1a1206] transition hover:bg-amber-300"
              >
                {t("审阅代码并授权", "Review & Approve")}
              </button>
            </div>
          )}

          {/* Top-right Stage Floating Pills (Missing Assets + Reopen Collapsed Review Feed / Exit Immersive) */}
          <div className="absolute top-3.5 right-4 z-30 flex items-center gap-2">
            {ready && missingAssets.length > 0 && !immersivePreview && (
              <div
                data-testid="preview-missing-assets-pill"
                className="flex items-center gap-1 rounded-full border border-[#fdd663]/40 bg-[#2b220d]/95 text-xs text-[#fdd663] shadow-lg backdrop-blur"
              >
                <button
                  type="button"
                  onClick={() => setMissingAssetsModalOpen(true)}
                  title={
                    missingAssetsCollapsed
                      ? t(`缺失 ${missingAssets.length} 个工程资产，点击查看并定位`, `${missingAssets.length} missing assets — click to locate`)
                      : t("点击查看缺失资产列表并重新定位", "View and relink missing assets")
                  }
                  className="inline-flex items-center gap-1.5 py-1.5 pl-3 pr-2 font-medium transition hover:text-[#ffe699]"
                >
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {missingAssetsCollapsed ? (
                    <span className="font-mono font-semibold">{missingAssets.length}</span>
                  ) : (
                    <span>{t(`缺失 ${missingAssets.length} 个资产`, `${missingAssets.length} Missing`)}</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMissingAssetsCollapsed((v) => !v)}
                  aria-label={missingAssetsCollapsed ? t("展开缺失资产提示", "Expand missing assets") : t("收起缺失资产提示", "Collapse missing assets")}
                  className="rounded-full p-1 pr-2 text-[#fdd663]/75 transition hover:text-[#ffe699]"
                >
                  <ChevronRight
                    className={`h-3.5 w-3.5 transition-transform ${
                      missingAssetsCollapsed ? "rotate-180" : ""
                    }`}
                  />
                </button>
              </div>
            )}

            {workspaceMode === "review" && reviewPanelCollapsed && !immersivePreview && (
              <button
                type="button"
                data-testid="btn-open-review-feed"
                onClick={() => setReviewPanelCollapsed(false)}
                title={t("展开审片备注栏 (Ctrl+B)", "Open review notes panel (Ctrl+B)")}
                className="flex items-center gap-1.5 rounded-full border border-white/[0.14] bg-[#1e1f20]/92 px-3 py-1.5 text-xs font-medium text-[#e3e3e3] shadow-lg backdrop-blur transition hover:border-[#a8c7fa]/50 hover:bg-[#282a2c]"
              >
                <PanelRightOpen className="h-3.5 w-3.5 text-[#a8c7fa]" />
                <span>{t("审片备注", "Notes")}</span>
                {openNoteCount > 0 && (
                  <span className="rounded-full bg-[#2b220d] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#fdd663]">
                    {openNoteCount}
                  </span>
                )}
              </button>
            )}

            {workspaceMode === "review" && immersivePreview && (
              <button
                type="button"
                data-testid="btn-exit-immersive"
                onClick={() => setImmersivePreview(false)}
                title={t("退出沉浸预览 (F / Esc)", "Exit immersive preview (F / Esc)")}
                className="flex items-center gap-1.5 rounded-full border border-white/[0.15] bg-[#131314]/85 px-3 py-1.5 text-xs text-[#e3e3e3] shadow-lg backdrop-blur transition hover:bg-[#282a2c]"
              >
                <Minimize2 className="h-3.5 w-3.5 text-[#a8c7fa]" />
                <span>{t("退出沉浸 (Esc)", "Exit Immersive (Esc)")}</span>
              </button>
            )}
          </div>

          {/* Bottom-right Stage Controls: Reset Map Camera + Enter Immersive */}
          {workspaceMode === "review" && !immersivePreview && (
            <div className="absolute right-4 bottom-3.5 z-30 flex items-center gap-2">
              {project.map.enabled !== false && hasManualCamera && (
                <button
                  type="button"
                  data-testid="btn-reset-camera"
                  onClick={handleResetManualCamera}
                  title={t("重置镜头回到当前时间轴视角", "Reset camera to timeline view")}
                  className="flex items-center gap-1.5 rounded-full border border-[#a8c7fa]/40 bg-[#1e1f20]/92 px-3 py-1.5 text-xs font-medium text-[#a8c7fa] shadow-lg backdrop-blur transition hover:bg-[#282a2c]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>{t("重置视角", "Reset View")}</span>
                </button>
              )}

              <button
                type="button"
                data-testid="btn-enter-immersive"
                onClick={() => setImmersivePreview(true)}
                title={t("沉浸全屏预览 (快捷键 F 或双击画面)", "Immersive preview (F or double-click canvas)")}
                className="flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#1e1f20]/80 p-2 text-[#c4c7c5] opacity-0 shadow-lg backdrop-blur transition group-hover/stage:opacity-100 hover:bg-[#282a2c] hover:text-white"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Hover-revealed Mini Playback Bar in Immersive Mode */}
          {workspaceMode === "review" && immersivePreview && (
            <div
              data-testid="immersive-mini-bar"
              className="absolute bottom-4 left-1/2 z-30 flex w-[min(560px,86%)] -translate-x-1/2 items-center gap-3 rounded-full border border-white/[0.12] bg-[#131314]/88 px-4 py-2 text-xs text-[#e3e3e3] opacity-25 shadow-2xl backdrop-blur transition-opacity hover:opacity-100 group-hover/stage:opacity-95"
            >
              <button
                type="button"
                onClick={handleTogglePlay}
                title={t("播放 / 暂停 (Space)", "Play / Pause (Space)")}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#a8c7fa] text-[#062e6f] transition hover:bg-[#c2d9fc]"
              >
                {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
              </button>
              <span className="shrink-0 font-mono text-[11px] text-[#e3e3e3]">
                {formatTimecode(currentTime)}{" "}
                <span className="text-[#8e918f]">/ {formatTimecode(timeline.totalDurationSec)}</span>
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, timeline.totalDurationSec)}
                step={0.05}
                value={currentTime}
                onChange={(e) => handleScrub(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer accent-[#a8c7fa]"
              />
              <button
                type="button"
                onClick={() => setImmersivePreview(false)}
                title={t("退出沉浸预览", "Exit immersive preview")}
                className="shrink-0 rounded-full p-1 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-white"
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </main>

        {workspaceMode === "review" && !reviewPanelCollapsed && !immersivePreview && (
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
            hotReloadStatus={hotReloadStatus}
            widthPx={reviewPanelWidth}
            onResizeWidth={handleResizeReviewPanel}
            onCollapse={() => setReviewPanelCollapsed(true)}
            onToggleComposer={(open) => {
              if (open) setPlaying(false);
              setComposerOpen(open);
            }}
            onClearComposerDraft={() => {
              setDraftComment("");
              setDraftRegionBox(null);
              setIsDrawingRegionBox(false);
              setComposerOpen(false);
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
            onEditNote={(id, patch) =>
              persistReviewDoc(updateReviewNote(reviewDoc, id, patch))
            }
            onReopenNote={(id, reason) =>
              persistReviewDoc(
                reopenReviewNoteWithReason(
                  reviewDoc,
                  id,
                  reason,
                  t("[打回补充]", "[Reopen note]"),
                ),
              )
            }
            onDeleteNote={(id) => {
              persistReviewDoc(deleteReviewNote(reviewDoc, id));
              if (selectedNoteId === id) setSelectedNoteId(null);
            }}
            onRestoreNote={(note) => {
              persistReviewDoc(restoreReviewNote(reviewDoc, note));
              setSelectedNoteId(note.id);
            }}
            onHoverNote={setHoveredNoteId}
          />
        )}

        {workspaceMode === "edit" && (
          <RightInspector
            selectedText={selectedText}
            onUpdateText={(patch) => {
              if (selection.kind === "text") updateTextClip(selection.sceneId, selection.textId, patch);
            }}
            onDeleteText={() => {
              if (selection.kind !== "text") return;
              commitProject(deleteTextClip(project, selection.sceneId, selection.textId));
              setSelection({ kind: "none" });
            }}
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
              await applyProjectToEngine(project, geoJsonRef.current, q, "", {
                recordRecent: false,
                filePath: boundProjectFilePathRef.current ?? undefined,
              });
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
            envIssues={envIssues}
            onOpenEnvModal={openEnvModal}
          />
        )}
      </div>

      {/* Bottom Timeline: Minimal Review Timeline (default) vs Precision Multi-Track Timeline (edit) */}
      {workspaceMode === "review" ? (
        !immersivePreview && (
          <MinimalReviewTimeline
            project={project}
            timeline={timeline}
            activeTimedScene={activeTimedScene}
            currentTime={currentTime}
            playing={playing}
            playbackSpeed={playbackSpeed}
            loopPlayback={loopPlayback}
            notes={reviewDoc.notes}
            selectedNoteId={selectedNoteId}
            isDrawingBox={isDrawingRegionBox}
            audioMutes={audioMutes}
            audioLevel={audioLevel}
            masterVolume={masterVolume}
            masterMuted={masterMuted}
            waveformRev={waveformRev}
            reviewPanelCollapsed={reviewPanelCollapsed}
            openNoteCount={openNoteCount}
            getWaveform={getDecodedWaveform}
            onToggleAudioMute={handleToggleAudioMute}
            onSoloAudioTrack={handleSoloAudioTrack}
            onChangeMasterVolume={handleChangeMasterVolume}
            onToggleMasterMute={handleToggleMasterMute}
            onTogglePlay={handleTogglePlay}
            onToggleLoop={() => setLoopPlayback((v) => !v)}
            onChangeSpeed={setPlaybackSpeed}
            onScrub={handleScrub}
            onStepFrame={(deltaFrames) => {
              const fps = project.meta.fps || 30;
              handleScrub(currentTime + deltaFrames / fps);
            }}
            onOpenComposer={() => {
              setPlaying(false);
              setReviewPanelCollapsed(false);
              setComposerOpen(true);
            }}
            onToggleDrawBox={() => {
              setPlaying(false);
              setIsDrawingRegionBox((v) => !v);
            }}
            onSelectNote={handleSelectReviewNote}
            onOpenReviewPanel={() => setReviewPanelCollapsed(false)}
          />
        )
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
          audioMutes={audioMutes}
          waveformRev={waveformRev}
          getWaveform={getDecodedWaveform}
          onToggleAudioMute={handleToggleAudioMute}
          onTogglePlay={handleTogglePlay}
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
      </div>

      {covers && (
        <CoverExportModal
          projectId={project.meta.id}
          covers={covers}
          onRegenerate={generateAllCovers}
          onClose={() => setCovers(null)}
        />
      )}

      {bridgeModalOpen && bridgeInfo && (
        <AgentBridgeModal
          bridgeInfo={bridgeInfo}
          activities={bridgeActivities}
          envIssues={envIssues}
          recheckingEnv={envRechecking}
          onRecheckEnv={() => void refreshEnvironment(true)}
          onOpenEnvModal={openEnvModal}
          onClose={() => setBridgeModalOpen(false)}
        />
      )}

      {aboutModalOpen && (
        <AboutModal
          bridgeInfo={activeBridgeInfo}
          encoderLabel={encoderLabel}
          envIssues={envIssues}
          recheckingEnv={envRechecking}
          onRecheckEnv={() => void refreshEnvironment(true)}
          onOpenEnvModal={openEnvModal}
          onOpenBridgeModal={() => setBridgeModalOpen(true)}
          hubRuntime={hubRuntime}
          hubPrefs={hubPrefs}
          hubBootstrap={hubBootstrap}
          hubChecking={hubChecking}
          hubCheckFailed={hubCheckFailed}
          telemetryPreview={telemetryPreview}
          onUpdateHubPrefs={handleUpdateHubPrefs}
          onCheckUpdatesNow={() => void runHubBootstrap({ manual: true })}
          onClose={() => setAboutModalOpen(false)}
        />
      )}

      {envModalOpen && (
        <EnvironmentNotice
          variant="modal"
          issues={envIssues}
          activeIssueId={envModalFocusId}
          rechecking={envRechecking}
          resolvedSummary={envResolvedSummary}
          onRecheck={() => void refreshEnvironment(true)}
          onOpenPlugins={() => {
            viewRef.current = "hub";
            setView("hub");
            setHubTab("plugins");
          }}
          onClose={() => setEnvModalOpen(false)}
        />
      )}

      {audioQcModalOpen && (
        <AudioPolyphoneQcModal
          project={project}
          globalPronunciations={globalPronunciations}
          onJumpToScene={(sceneId) => {
            const target = timeline.scenes.find((s) => s.scene.id === sceneId);
            if (target) handleScrub(target.startSec + target.scene.leadSec);
          }}
          onSaveProjectPronunciations={(entries) => {
            const nextAudio = { ...(project.audio ?? {}) };
            if (Object.keys(entries).length > 0) nextAudio.pronunciations = entries;
            else delete nextAudio.pronunciations;
            commitProject({ ...project, audio: nextAudio });
          }}
          onSaveGlobalPronunciations={async (entries) => {
            const saved = await localAiSavePronunciations({ entries });
            setGlobalPronunciations(saved.entries ?? {});
            return saved.entries ?? {};
          }}
          onClose={() => setAudioQcModalOpen(false)}
        />
      )}

      {codeConsentTarget && (
        <div
          data-testid="custom-code-consent-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm"
        >
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-amber-400/35 bg-[#14171f] shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <ShieldAlert className="h-4 w-4 text-amber-400" />
                <h2 className="text-sm font-bold text-white">
                  {t("审阅自定义代码动效卡片（SHA-256 签名授权）", "Review Custom Code Motion Card (SHA-256 Trust)")}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCodeConsentTarget(null)}
                className="rounded-md p-1 text-[#94a3b8] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {pendingCodeApprovals.length > 1 && (
              <div className="flex flex-wrap gap-1.5 border-b border-white/10 bg-[#0e1118] px-5 py-2">
                {pendingCodeApprovals.map((item) => (
                  <button
                    key={item.uri}
                    type="button"
                    onClick={() => setCodeConsentTarget(item)}
                    className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] transition ${
                      codeConsentTarget.uri === item.uri
                        ? "bg-amber-400 font-semibold text-[#1a1206]"
                        : "bg-white/10 text-[#cbd5e1] hover:bg-white/15"
                    }`}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-white/10 bg-[#0d1017] p-3">
                <div>
                  <span className="text-[#94a3b8]">{t("资产 URI: ", "Asset URI: ")}</span>
                  <span className="font-mono text-white">{codeConsentTarget.uri}</span>
                </div>
                <div>
                  <span className="text-[#94a3b8]">{t("入口文件: ", "Entry: ")}</span>
                  <span className="font-mono text-white">{codeConsentTarget.entryName}</span>
                  <span className="ml-2 rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
                    {codeConsentTarget.trustStatus}
                  </span>
                </div>
                <div className="col-span-2 break-all">
                  <span className="text-[#94a3b8]">SHA-256: </span>
                  <span className="font-mono text-[11px] text-[#86d0c2]">{codeConsentTarget.entrySha256}</span>
                </div>
              </div>

              <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                {t(
                  "安全隔离：批准后脚本仅在无 DOM、无网络(fetch/XHR/WS)、无本地文件与 Tauri IPC 的隔离 Web Worker 沙箱中运行，单帧限时 50ms。若磁盘文件被修改，SHA-256 立即失效并需重新授权。",
                  "Sandboxed execution: runs in an isolated Web Worker without DOM, network, storage, or Tauri IPC (50ms timeout). Any file change invalidates SHA-256 approval automatically.",
                )}
              </div>

              <div>
                <div className="mb-1 text-[11px] font-semibold text-[#cbd5e1]">
                  {t("只读源码审计", "Read-only Source Inspection")} ({codeConsentTarget.entryName})
                </div>
                <pre className="max-h-72 overflow-auto rounded-lg border border-white/10 bg-[#090b10] p-3 font-mono text-[11px] leading-relaxed text-[#e2e8f0]">
                  {codeConsentTarget.entryContent}
                </pre>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 border-t border-white/10 bg-[#0e1118] px-5 py-3">
              <button
                type="button"
                disabled={codeConsentBusy}
                onClick={() => setCodeConsentTarget(null)}
                className="rounded-lg bg-white/10 px-3.5 py-1.5 text-xs text-[#cbd5e1] hover:bg-white/15 disabled:opacity-40"
              >
                {t("暂不处理", "Cancel")}
              </button>
              <button
                type="button"
                disabled={codeConsentBusy}
                onClick={() => {
                  const target = codeConsentTarget;
                  setCodeConsentBusy(true);
                  void (async () => {
                    try {
                      await assetsSetCodeTrust(target.uri, target.entrySha256, false);
                      engineRef.current?.invalidateCustomMotionAsset(target.uri);
                      await engineRef.current?.preloadCustomMotionCards(historyRef.current.present);
                      await engineRef.current?.prepareCustomMotionCardsForTime(currentTimeRef.current);
                      const remaining = engineRef.current?.getPendingCodeMotionApprovals() ?? [];
                      setPendingCodeApprovals(remaining);
                      setCodeConsentTarget(remaining.find((r) => r.uri !== target.uri) ?? null);
                      engineRef.current?.renderCurrent();
                    } catch (err) {
                      setAgentToast(`更新代码信任状态失败: ${String(err)}`);
                    } finally {
                      setCodeConsentBusy(false);
                    }
                  })();
                }}
                className="rounded-lg border border-red-400/40 bg-red-500/15 px-3.5 py-1.5 text-xs font-medium text-red-200 hover:bg-red-500/25 disabled:opacity-40"
              >
                {t("拒绝执行", "Reject")}
              </button>
              <button
                type="button"
                data-testid="btn-approve-code-card"
                disabled={codeConsentBusy}
                onClick={() => {
                  const target = codeConsentTarget;
                  setCodeConsentBusy(true);
                  void (async () => {
                    try {
                      await assetsSetCodeTrust(target.uri, target.entrySha256, true);
                      engineRef.current?.invalidateCustomMotionAsset(target.uri);
                      await engineRef.current?.preloadCustomMotionCards(historyRef.current.present);
                      await engineRef.current?.prepareCustomMotionCardsForTime(currentTimeRef.current);
                      const remaining = engineRef.current?.getPendingCodeMotionApprovals() ?? [];
                      setPendingCodeApprovals(remaining);
                      setCodeConsentTarget(remaining.find((r) => r.uri !== target.uri) ?? null);
                      engineRef.current?.renderCurrent();
                      setAgentToast(`已信任并启用自定义代码卡片: ${target.name}`);
                    } catch (err) {
                      setAgentToast(`授权代码卡片失败: ${String(err)}`);
                    } finally {
                      setCodeConsentBusy(false);
                    }
                  })();
                }}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-400 px-4 py-1.5 text-xs font-semibold text-[#062016] hover:bg-emerald-300 disabled:opacity-40"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {codeConsentBusy ? t("授权中…", "Approving…") : t("信任并启用", "Trust & Enable")}
              </button>
            </div>
          </div>
        </div>
      )}

      <DownloadManagerPopover />

      <MissingAssetsModal
        open={missingAssetsModalOpen}
        projectTitle={project.meta.title}
        projectFilePath={syncPathsRef.current?.projectPath}
        missing={missingAssets}
        checking={missingAssetsChecking}
        inDesktop={isTauriRuntime()}
        onClose={() => setMissingAssetsModalOpen(false)}
        onRecheck={() => void handleRecheckMissingAssets()}
        onRelink={handleRelinkMissingAsset}
        onRevealParent={(p) => {
          void revealInExplorer(p).then((ok) => {
            if (!ok) setAgentToast(`目录不存在: ${p}`);
          });
        }}
        onOpenAssetsHub={() => {
          setMissingAssetsModalOpen(false);
          setPlaying(false);
          viewRef.current = "hub";
          setView("hub");
          setHubTab("assets");
        }}
        onCopyAiPrompt={() => void handleCopyMissingPrompt()}
        copiedAiPrompt={copiedMissingPrompt}
      />

      <RecorderDock
        open={recorderOpen}
        onClose={() => setRecorderOpen(false)}
        onOpenPluginsTab={() => {
          viewRef.current = "hub";
          setView("hub");
          setHubTab("plugins");
        }}
        onImportRecordingBundle={async (bp) => {
          await importRecordingBundleFromDisk({ bundlePath: bp, openInStudio: true });
        }}
        pendingBundlePath={pendingHandoffBundlePath}
        onClearPendingBundle={() => setPendingHandoffBundlePath(null)}
      />
    </div>
  );
}
