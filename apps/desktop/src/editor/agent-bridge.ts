import {
  normalizeTemplateLocale,
  type TemplateLocale,
  anchorContextFor,
  AudioConfigSchema,
  BUILTIN_OFFICIAL_ASSETS,
  buildBeatSpeedRampKeys,
  computeProjectTimeline,
  createProjectFromTemplate,
  DOWNLOADABLE_OFFICIAL_ASSETS,
  evaluateTimelineV2,
  extractLocalSfxRecords,
  findSceneAtTime,
  getClipMediaTimeSec,
  integrateSpeedRamp,
  MappieProjectSchema,
  OFFICIAL_TEMPLATE_FACTORIES,
  parseDeclarativeMotionSpecStrict,
  PortraitLayoutSchema,
  resolveTimeAnchor,
  resolveSceneAnchorSec,
  Scene3DClipSchema,
  searchIcons,
  searchSfx,
  solveTimelineDurationForSourceSpan,
  sourceOffsetToClipSec,
  splitSpeedRamp,
  SpeedRampSchema,
  upcastV1ToV2,
  type AssetKind,
  type AssetRecord,
  type AssetSource,
  type CameraKeyframe,
  type EffectItem,
  type Faction,
  type IconSticker,
  type ImageClipOverlay,
  type TextClip,
  type LabelOffset,
  type MappieProject,
  type MapRiversConfig,
  type MotionCardItem,
  type Place,
  type PortraitLayout,
  type Route,
  type Scene,
  type Scene3DClip,
  type SfxEvent,
  type SpeedRamp,
  type StylePreset,
  type ThemeOverrides,
  type VideoClipOverlay,
} from "@mappie/schema";
import { scanProjectPolyphones } from "./polyphone-qc";
import {
  applyKineticSequence,
  applySetBeatGrid,
  buildBeatGrid,
  type BeatReportLike,
  type KineticSequenceOp,
  type SetBeatGridOp,
} from "./fast-cut-ops";
import {
  addPlaceToScene,
  applyPlaceLabelOffsets,
  deleteRoute,
  deleteScene3DClip,
  deleteTextClip,
  updateFaction,
  updatePlace,
  updateScene,
  upsertScene3DClip,
  upsertTextClip,
} from "./project-ops";
import {
  findCaptionAtTime,
  type RegionBox,
  type ReviewNote,
  type ReviewNotesDocument,
  type ReviewNoteStatus,
} from "./review-notes";

import { assetQuery } from "./asset-query";
import { mapCutCaptions, type CutCaption } from "./cut-captions";

export interface TalkingHeadCutSpec {
  id?: string;
  inSec: number;
  outSec: number;
  title?: string;
  playbackRate?: number;
  speedRamp?: SpeedRamp;
  zoom?: number;
  zoomScale?: number;
  narration?: string;
  captions?: CutCaption[];
  captionTimeBase?: "source" | "clip";
  callout?:
    | string
    | {
        title: string;
        kicker?: string;
        subtitle?: string;
        anchor?: "center" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "lower-third";
        sfx?: string;
      };
  calloutKicker?: string;
  sfx?: string;
}

export type ProjectPatchOp =
  | { op: "auto_avoid_labels" }
  | { op: "update_place"; placeId: string; patch: Partial<Place> }
  | { op: "add_place"; sceneId: string; place: Place }
  | { op: "update_scene"; sceneId: string; patch: Omit<Partial<Scene>, "voice"> & {
      voice?: Omit<Partial<Scene["voice"]>, "file"> & { file?: string | null };
    } }
  | { op: "set_audio_bgm"; patch: Partial<NonNullable<MappieProject["audio"]["bgm"]>> | null }
  | { op: "update_project_meta"; patch: Partial<Omit<MappieProject["meta"], "id">> }
  | { op: "set_portrait_layout"; layout?: PortraitLayout | null }
  | {
      op: "update_camera_keyframe";
      sceneId: string;
      index: number;
      patch: Partial<CameraKeyframe>;
      aspect?: "16:9" | "9:16";
    }
  | { op: "update_faction"; factionId: string; patch: Partial<Faction> }
  | { op: "update_rivers"; patch: Partial<MapRiversConfig> }
  | { op: "upsert_route"; route: Route }
  | { op: "delete_route"; routeId: string }
  | {
      op: "update_lighting";
      patch: {
        renderMode?: "2d" | "2.5d";
        stylePreset?: StylePreset;
        sunAzimuthDeg?: number;
        sunAltitudeDeg?: number;
        exaggeration?: number;
        reliefHeightKm?: number;
        shadowSoftness?: number;
        ambientOcclusion?: number;
      };
    }
  | { op: "upsert_motion_card"; sceneId: string; card: MotionCardItem }
  | { op: "delete_motion_card"; sceneId: string; cardId: string }
  | { op: "upsert_icon_sticker"; sceneId: string; sticker: IconSticker }
  | { op: "delete_icon_sticker"; sceneId: string; stickerId: string }
  | { op: "upsert_sfx_event"; sceneId: string; event: SfxEvent }
  | { op: "delete_sfx_event"; sceneId: string; eventId: string }
  | { op: "upsert_video_clip"; sceneId: string; clip: VideoClipOverlay }
  | { op: "delete_video_clip"; sceneId: string; clipId: string }
  | { op: "split_video_clip"; sceneId: string; clipId: string; atSec: number; newClipId?: string }
  | {
      op: "speed_ramp_beats";
      sceneId: string;
      clipId: string;
      base?: number;
      peak?: number;
      hitHoldFrames?: number;
      decaySec?: number;
      preCutAccel?: boolean;
      beats?: number[];
      everyNthBeat?: number;
    }
  | { op: "upsert_image_clip"; sceneId: string; clip: ImageClipOverlay }
  | { op: "delete_image_clip"; sceneId: string; clipId: string }
  | { op: "upsert_text_clip"; sceneId: string; clip: TextClip }
  | { op: "delete_text_clip"; sceneId: string; clipId: string }
  | { op: "upsert_scene3d_clip"; sceneId: string; clip: Scene3DClip }
  | { op: "delete_scene3d_clip"; sceneId: string; clipId: string }
  | {
      op: "assemble_talking_head_cut";
      sourceFile: string;
      proxyFile?: string;
      sourceRotate?: VideoClipOverlay["sourceRotate"];
      title?: string;
      aspect?: "16:9" | "9:16";
      fps?: number;
      theme?: string;
      autoJumpCutZoom?: number;
      audioCrossfadeSec?: number;
      cuts: TalkingHeadCutSpec[];
      bgm?: { file: string; loop?: boolean; duckGain?: number; openGain?: number; fadeSec?: number };
    }
  | SetBeatGridOp
  | KineticSequenceOp
  | { op: "set_project_effects"; effects: EffectItem[] }
  | { op: "set_audio_pronunciations"; pronunciations: Record<string, string>; mode?: "merge" | "replace" }
  | { op: "set_project_theme"; theme: string | null; overrides?: ThemeOverrides | null }
  | { op: "load_template"; template: string; /** "zh" | "en"; omitted = the Studio UI language */ locale?: string }
  | { op: "replace_project"; project: MappieProject };

export interface BridgeActivityEntry {
  id: string;
  timestamp: string;
  command: string;
  summary: string;
  ok: boolean;
}

export interface CommitProjectResult {
  savedToDisk?: boolean;
  filePath?: string | null;
  diskWriteError?: string;
}

export interface AgentBridgeHost {
  getProject: () => MappieProject;
  /** Bound `.mappie.json` disk path when opened from an external workspace file, else null. */
  getProjectFilePath?: () => string | null;
  /** Current Studio UI language: the default copy language of official templates. */
  getUiLocale?: () => TemplateLocale;
  commitProject: (
    next: MappieProject,
    summary?: string,
  ) => void | CommitProjectResult | Promise<void | CommitProjectResult>;
  getAutoAvoidOffsets: () => Record<string, LabelOffset>;
  getCollisionCount: () => number;
  getReviewDoc: () => ReviewNotesDocument;
  updateReviewStatus: (
    noteId: string,
    status: ReviewNoteStatus,
    agentReply?: string,
  ) => ReviewNote | null;
  captureFrameForAgent: (
    timeSec: number,
    opts?: {
      aspect?: "16:9" | "9:16";
      width?: number;
      highlightBox?: RegionBox;
      highlightLabel?: string;
      showCollisions?: boolean;
    },
  ) => { base64: string; width: number; height: number; collisionCount: number };
  captureFrameForAgentAsync?: (
    timeSec: number,
    opts?: {
      aspect?: "16:9" | "9:16";
      width?: number;
      highlightBox?: RegionBox;
      highlightLabel?: string;
      showCollisions?: boolean;
    },
  ) => Promise<{ base64: string; width: number; height: number; collisionCount: number }>;
  captureStoryboardStrip: (
    startSec: number,
    endSec: number,
    count?: number,
    aspect?: "16:9" | "9:16",
  ) => { base64: string; width: number; height: number; timestamps: number[] };
  captureStoryboardStripAsync?: (
    startSec: number,
    endSec: number,
    count?: number,
    aspect?: "16:9" | "9:16",
  ) => Promise<{ base64: string; width: number; height: number; timestamps: number[] }>;
  probeMedia?: (path: string) => Promise<unknown>;
  detectSilences?: (opts: {
    path: string;
    thresholdDb?: number;
    minSilenceSec?: number;
    keepPaddingSec?: number;
  }) => Promise<unknown>;
  transcribeMedia?: (opts: {
    path: string;
    subtitlePath?: string;
    language?: string;
    model?: string;
    prompt?: string;
    hotwords?: string[];
    forceTranscribe?: boolean;
    snapToSilence?: boolean;
  }) => Promise<unknown>;
  indexMediaVisual?: (opts: {
    path: string;
    profile?: string;
    windowSec?: number;
    maxWindows?: number;
    force?: boolean;
  }) => Promise<unknown>;
  analyzeTalkingHead?: (opts: {
    path: string;
    subtitlePath?: string;
    language?: string;
    asrModel?: string;
    prompt?: string;
    hotwords?: string[];
    includeVisual?: boolean;
    windowSec?: number;
    maxWindows?: number;
    thresholdDb?: number;
    minSilenceSec?: number;
    force?: boolean;
  }) => Promise<unknown>;
  listTtsVoices?: () => Promise<unknown>;
  synthesizeVoice?: (opts: {
    text?: string;
    segments?: string[];
    outputPath?: string;
    voiceId?: string;
    speed?: number;
    modelId?: string;
    returnBase64?: boolean;
    returnCaptions?: boolean;
    captionMaxChars?: number;
    sentencePauseMs?: number;
    pronunciations?: Record<string, string>;
  }) => Promise<unknown>;
  getTtsPronunciations?: () => Promise<Record<string, string>>;
  saveTtsPronunciations?: (entries: Record<string, string>) => Promise<Record<string, string>>;
  ensureVideoProxy?: (path: string) => Promise<unknown>;
  analyzeBeats?: (opts: { path: string; minBpm?: number; maxBpm?: number }) => Promise<unknown>;
  getCurrentTimeSec: () => number;
  renderAt: (timeSec: number) => number;
  getAspectMode: () => "16:9" | "9:16";
  getWorkspaceMode: () => "review" | "edit";
  listAssets?: (opts?: { kind?: AssetKind; source?: AssetSource; query?: string }) => Promise<AssetRecord[]> | AssetRecord[];
  installAsset?: (input: {
    source?: "official" | "community";
    namespace?: string;
    manifest: Record<string, unknown>;
    downloadUrl?: string;
    sha256?: string;
  }) => Promise<AssetRecord>;
  createLocalAsset?: (
    manifest: Record<string, unknown>,
    files?: Array<{ name: string; content: string; base64?: boolean }>,
  ) => Promise<AssetRecord>;
  openProjectFile?: (filePath: string) => Promise<{
    id: string;
    title: string;
    scenes: number;
    totalDurationSec: number;
    filePath: string;
    previousProject?: {
      id: string;
      title: string;
      filePath: string | null;
      autoSaved: boolean;
    };
  }>;
  createProjectFile?: (opts: {
    path: string;
    content: string;
    overwrite?: boolean;
  }) => Promise<string>;
  inspectLayout?: (
    timeSec: number,
    opts?: { aspect?: "16:9" | "9:16"; width?: number },
  ) => unknown;
  inspectLayoutAsync?: (
    timeSec: number,
    opts?: { aspect?: "16:9" | "9:16"; width?: number },
  ) => Promise<unknown>;
  getPendingCodeApprovals?: () => Array<{
    uri: string;
    id: string;
    name: string;
    entryName: string;
    entrySha256: string;
    trustStatus: string;
  }>;
  writeScratchBase64?: (
    prefix: string,
    ext: string,
    base64: string,
  ) => Promise<{ filePath: string; bytes: number }>;
  renderPreviewClip?: (opts: {
    startSec: number;
    endSec: number;
    fps?: number;
    width?: number;
    aspect?: "16:9" | "9:16";
    withAudio?: boolean;
  }) => Promise<unknown>;
  renderAudioClip?: (opts: {
    startSec: number;
    endSec: number;
    sampleRate?: number;
  }) => Promise<unknown>;
  runAudioQc?: (opts: import("./audio-qc").AudioQcOptions) => Promise<unknown>;
  exportVideo?: (opts: {
    projectPath?: string;
    outputPath?: string;
    aspect?: "16:9" | "9:16";
    dualAspect?: boolean;
    width?: number;
    height?: number;
    fps?: number;
    startSec?: number;
    endSec?: number;
    withAudio?: boolean;
    alsoExportNoBgm?: boolean;
    encoder?: string;
    quality?: "fast" | "balanced" | "high";
    priority?: "normal" | "high";
    wait?: boolean;
  }) => Promise<unknown>;
  getExportStatus?: (opts: { jobId?: string; cancel?: boolean }) => Promise<unknown>;
  /**
   * Optional multi-project router: when an Agent passes an explicit `projectPath` that
   * differs from the currently open Studio project, runs `fn` against an isolated
   * per-file host (locked per path + backed by `render-worker-inspect` for visual ops)
   * without switching the Studio UI!
   */
  withExternalProjectHost?: <T>(
    projectPath: string,
    fn: (externalHost: AgentBridgeHost) => Promise<T>,
  ) => Promise<T>;
  getEnvironmentStatus?: (opts?: { refresh?: boolean }) => Promise<unknown> | unknown;
  importRecordingBundle?: (opts: {
    bundlePath: string;
    openInStudio?: boolean;
    autoZoom?: boolean;
    autoKeystrokeBadges?: boolean;
    aspect?: "16:9" | "9:16";
  }) => Promise<unknown>;
  onRecordingHandoff?: (payload: {
    bundleId?: string;
    bundleDir?: string;
    bundlePath?: string;
    durationSec?: number;
  }) => void;
}

const bgmPatchSchema = AudioConfigSchema.shape.bgm.unwrap().partial().strict();
const metaPatchSchema = MappieProjectSchema.shape.meta.omit({ id: true }).partial().strict();
const portraitPatchSchema = PortraitLayoutSchema.strict();

export function applyProjectPatchOps(
  project: MappieProject,
  ops: ProjectPatchOp[],
  getAutoAvoidOffsets?: () => Record<string, LabelOffset>,
  defaultTemplateLocale: TemplateLocale = "zh",
): { ok: true; project: MappieProject; appliedCount: number } | { ok: false; error: string } {
  let cur = project;
  for (const [index, op] of ops.entries()) {
    if (!op || typeof op !== "object" || typeof op.op !== "string") {
      return { ok: false, error: `ops[${index}] 缺少操作名 op` };
    }
    const label = `ops[${index}] ${op.op}`;
    if ("sceneId" in op && !cur.scenes.some((scene) => scene.id === op.sceneId)) {
      return { ok: false, error: `${label} 未找到场景: ${op.sceneId}` };
    }
    if (op.op === "auto_avoid_labels") {
      if (getAutoAvoidOffsets) {
        cur = applyPlaceLabelOffsets(cur, getAutoAvoidOffsets());
      }
    } else if (op.op === "update_place") {
      cur = updatePlace(cur, op.placeId, op.patch);
    } else if (op.op === "add_place") {
      cur = addPlaceToScene(cur, op.sceneId, op.place);
    } else if (op.op === "update_scene") {
      const scene = cur.scenes.find((s) => s.id === op.sceneId);
      if (!scene || !op.patch || typeof op.patch !== "object") {
        return { ok: false, error: `${label} 需要有效的 sceneId 和 patch` };
      }
      const { voice, ...patch } = op.patch;
      if (voice !== undefined) {
        if (!voice || typeof voice !== "object" || Array.isArray(voice)) {
          return { ok: false, error: `${label} voice 必须是对象` };
        }
        const nextVoice = { ...scene.voice, ...voice, file: voice.file === null ? undefined : voice.file ?? scene.voice.file };
        cur = updateScene(cur, op.sceneId, { ...patch, voice: nextVoice });
      } else {
        cur = updateScene(cur, op.sceneId, patch);
      }
    } else if (op.op === "set_audio_bgm") {
      const audio = { ...cur.audio };
      if (op.patch === null) {
        delete audio.bgm;
      } else {
        const fields = bgmPatchSchema.safeParse(op.patch);
        if (!fields.success || !Object.keys(fields.data).length) {
          return { ok: false, error: `${label} patch 无效: ${fields.error?.message ?? "空对象"}` };
        }
        const next = AudioConfigSchema.shape.bgm.unwrap().safeParse({ ...audio.bgm, ...fields.data });
        if (!next.success || !next.data.file.trim()) {
          return { ok: false, error: `${label} 首次设置 BGM 需要 file` };
        }
        audio.bgm = next.data;
      }
      cur = { ...cur, audio };
    } else if (op.op === "update_project_meta") {
      const fields = metaPatchSchema.safeParse(op.patch);
      if (!fields.success || !Object.keys(fields.data).length) {
        return { ok: false, error: `${label} patch 无效: ${fields.error?.message ?? "空对象"}` };
      }
      cur = { ...cur, meta: { ...cur.meta, ...fields.data } };
    } else if (op.op === "update_camera_keyframe") {
      const targetAspect = op.aspect ?? "16:9";
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) => {
          if (sc.id !== op.sceneId) return sc;
          const track = targetAspect === "9:16" ? [...(sc.camera916 ?? sc.camera)] : [...sc.camera];
          const existing = track[op.index];
          if (!existing) return sc;
          track[op.index] = { ...existing, ...op.patch };
          return targetAspect === "9:16"
            ? { ...sc, camera916: track }
            : { ...sc, camera: track };
        }),
      };
    } else if (op.op === "update_faction") {
      cur = updateFaction(cur, op.factionId, op.patch);
    } else if (op.op === "update_rivers") {
      cur = {
        ...cur,
        map: {
          ...cur.map,
          rivers: {
            ...cur.map.rivers,
            ...op.patch,
          },
        },
      };
    } else if (op.op === "upsert_route") {
      const existing = cur.routes ?? [];
      const has = existing.some((r) => r.id === op.route.id);
      cur = {
        ...cur,
        routes: has
          ? existing.map((r) => (r.id === op.route.id ? op.route : r))
          : [...existing, op.route],
      };
    } else if (op.op === "delete_route") {
      cur = deleteRoute(cur, op.routeId);
    } else if (op.op === "update_lighting") {
      cur = {
        ...cur,
        meta: {
          ...cur.meta,
          renderMode: op.patch.renderMode ?? cur.meta.renderMode,
        },
        map: {
          ...cur.map,
          stylePreset: op.patch.stylePreset ?? cur.map.stylePreset,
          elevation: {
            ...cur.map.elevation,
            exaggeration: op.patch.exaggeration ?? cur.map.elevation.exaggeration,
            reliefHeightKm: op.patch.reliefHeightKm ?? cur.map.elevation.reliefHeightKm,
          },
          lighting: {
            sunAzimuthDeg: op.patch.sunAzimuthDeg ?? cur.map.lighting.sunAzimuthDeg,
            sunAltitudeDeg: op.patch.sunAltitudeDeg ?? cur.map.lighting.sunAltitudeDeg,
            shadowSoftness: op.patch.shadowSoftness ?? cur.map.lighting.shadowSoftness,
            ambientOcclusion: op.patch.ambientOcclusion ?? cur.map.lighting.ambientOcclusion,
          },
        },
      };
    } else if (op.op === "upsert_motion_card") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) => {
          if (sc.id !== op.sceneId) return sc;
          const existing = sc.motionCards ?? [];
          const has = existing.some((c) => c.id === op.card.id);
          return {
            ...sc,
            motionCards: has
              ? existing.map((c) => (c.id === op.card.id ? op.card : c))
              : [...existing, op.card],
          };
        }),
      };
    } else if (op.op === "delete_motion_card") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) =>
          sc.id === op.sceneId
            ? { ...sc, motionCards: (sc.motionCards ?? []).filter((c) => c.id !== op.cardId) }
            : sc,
        ),
      };
    } else if (op.op === "upsert_icon_sticker") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) => {
          if (sc.id !== op.sceneId) return sc;
          const existing = sc.iconStickers ?? [];
          const has = existing.some((s) => s.id === op.sticker.id);
          return {
            ...sc,
            iconStickers: has
              ? existing.map((s) => (s.id === op.sticker.id ? op.sticker : s))
              : [...existing, op.sticker],
          };
        }),
      };
    } else if (op.op === "delete_icon_sticker") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) =>
          sc.id === op.sceneId
            ? { ...sc, iconStickers: (sc.iconStickers ?? []).filter((s) => s.id !== op.stickerId) }
            : sc,
        ),
      };
    } else if (op.op === "upsert_sfx_event") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) => {
          if (sc.id !== op.sceneId) return sc;
          const existing = sc.sfxEvents ?? [];
          const has = existing.some((e) => e.id === op.event.id);
          return {
            ...sc,
            sfxEvents: has
              ? existing.map((e) => (e.id === op.event.id ? op.event : e))
              : [...existing, op.event],
          };
        }),
      };
    } else if (op.op === "delete_sfx_event") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) =>
          sc.id === op.sceneId
            ? { ...sc, sfxEvents: (sc.sfxEvents ?? []).filter((e) => e.id !== op.eventId) }
            : sc,
        ),
      };
    } else if (op.op === "upsert_video_clip" || op.op === "speed_ramp_beats") {
      const timed = computeProjectTimeline(cur).scenes.find((t) => t.scene.id === op.sceneId);
      if (!timed) {
        return { ok: false, error: `未找到场景: ${op.sceneId}` };
      }
      const existing = timed.scene.videoClips ?? [];
      let clip: VideoClipOverlay;
      if (op.op === "speed_ramp_beats") {
        const target = existing.find((vc) => vc.id === op.clipId);
        if (!target) return { ok: false, error: `场景 ${op.sceneId} 中未找到视频片段: ${op.clipId}` };
        const grid = cur.audio?.beatGrid?.beats;
        if (!grid?.length) return { ok: false, error: "speed_ramp_beats 需要 audio.beatGrid" };
        if ((op.beats !== undefined && (!Array.isArray(op.beats) ||
            op.beats.some((beat) => !Number.isInteger(beat) || beat < 0 || beat >= grid.length))) ||
            (op.beats !== undefined && op.everyNthBeat !== undefined) ||
            (op.everyNthBeat !== undefined && (!Number.isInteger(op.everyNthBeat) || op.everyNthBeat < 1)) ||
            (op.hitHoldFrames !== undefined && (!Number.isInteger(op.hitHoldFrames) || op.hitHoldFrames < 0)) ||
            (op.decaySec !== undefined && (!Number.isFinite(op.decaySec) || op.decaySec <= 0)) ||
            (op.preCutAccel !== undefined && typeof op.preCutAccel !== "boolean") ||
            [op.base, op.peak].some((rate) => rate !== undefined && !(Number.isFinite(rate) && rate >= 0.05 && rate <= 16))) {
          return { ok: false, error: "speed_ramp_beats 的鼓点选择、倍速或时间参数无效" };
        }
        const from = resolveSceneAnchorSec(cur, timed, target.from);
        const to = resolveSceneAnchorSec(cur, timed, target.to);
        if (to <= from) return { ok: false, error: "speed_ramp_beats 需要正时长片段" };
        const beatTimesSec = op.beats ? [...new Set(op.beats)].sort((a, b) => a - b).map((i) => grid[i]!) : grid;
        clip = { ...target, speedRamp: { keys: buildBeatSpeedRampKeys({
          ...op,
          beatTimesSec,
          clipGlobalStartSec: timed.startSec + from,
          clipDurationSec: to - from,
          fps: cur.meta.fps,
        }) } };
      } else {
        clip = op.clip;
        if (clip.speedRamp?.preserveDuration) {
          const parsed = SpeedRampSchema.safeParse(clip.speedRamp);
          if (!parsed.success) return { ok: false, error: parsed.error.message };
          const previous = existing.find((vc) => vc.id === clip.id) ?? { ...clip, speedRamp: undefined };
          const oldFrom = resolveSceneAnchorSec(cur, timed, previous.from);
          const oldTo = resolveSceneAnchorSec(cur, timed, previous.to);
          const beats = cur.audio?.beatGrid?.beats;
          const sourceSpan = integrateSpeedRamp(previous, oldTo - oldFrom, oldTo - oldFrom, {
            clipGlobalStartSec: timed.startSec + oldFrom, beats,
          });
          const from = resolveSceneAnchorSec(cur, timed, clip.from);
          const clipDuration = solveTimelineDurationForSourceSpan({ ...clip, speedRamp: parsed.data }, sourceSpan, {
            clipGlobalStartSec: timed.startSec + from, beats,
          });
          if (clipDuration <= 0 || from + clipDuration > timed.durationSec + 1e-8) {
            return { ok: false, error: "speedRamp.preserveDuration 调整后的片段超出场景时间范围" };
          }
          clip = { ...clip, trimInSec: previous.trimInSec, to: { sec: Math.min(timed.durationSec, from + clipDuration) } };
        }
      }
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) => {
          if (sc.id !== op.sceneId) return sc;
          const has = existing.some((vc) => vc.id === clip.id);
          return {
            ...sc,
            videoClips: has
              ? existing.map((vc) => (vc.id === clip.id ? clip : vc))
              : [...existing, clip],
          };
        }),
      };
    } else if (op.op === "delete_video_clip") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) =>
          sc.id === op.sceneId
            ? { ...sc, videoClips: (sc.videoClips ?? []).filter((vc) => vc.id !== op.clipId) }
            : sc,
        ),
      };
    } else if (op.op === "split_video_clip") {
      const targetScene = cur.scenes.find((sc) => sc.id === op.sceneId);
      if (!targetScene) {
        return { ok: false, error: `未找到场景: ${op.sceneId}` };
      }
      const existing = targetScene.videoClips ?? [];
      const targetIdx = existing.findIndex((vc) => vc.id === op.clipId);
      if (targetIdx < 0) {
        return { ok: false, error: `场景 ${op.sceneId} 中未找到视频片段: ${op.clipId}` };
      }
      const clip = existing[targetIdx]!;
      const sceneDur = targetScene.leadSec + targetScene.voice.durationSec + targetScene.tailSec;
      const splitTimed = computeProjectTimeline(cur).scenes.find((t) => t.scene.id === op.sceneId);
      const splitCtx = splitTimed ? anchorContextFor(cur, splitTimed) : undefined;
      const tFrom = resolveTimeAnchor(clip.from, sceneDur, targetScene.voice.captions, targetScene.leadSec, splitCtx).sec;
      const tTo = resolveTimeAnchor(clip.to, sceneDur, targetScene.voice.captions, targetScene.leadSec, splitCtx).sec;
      if (!Number.isFinite(op.atSec) || op.atSec <= tFrom + 0.05 || op.atSec >= tTo - 0.05) {
        return {
          ok: false,
          error: `分割时间点 atSec (${op.atSec}) 必须严格位于片段区间 (${tFrom.toFixed(2)}s, ${tTo.toFixed(2)}s) 内（两端至少保留 0.05s）`,
        };
      }
      const splitSec = op.atSec;
      const speedContext = { beats: splitCtx?.beats, clipGlobalStartSec: (splitTimed?.startSec ?? 0) + tFrom };
      const rightTrimIn = getClipMediaTimeSec(clip, splitSec - tFrom, tTo - tFrom, speedContext);
      const [leftRamp, rightRamp] = clip.speedRamp
        ? splitSpeedRamp(clip.speedRamp, splitSec - tFrom, tTo - tFrom, speedContext)
        : [undefined, undefined];
      const usedIds = new Set(existing.map((vc) => vc.id));
      let rightId = op.newClipId?.trim() || `${clip.id}_b`;
      if (usedIds.has(rightId)) {
        let suffix = 2;
        while (usedIds.has(`${rightId}_${suffix}`)) suffix += 1;
        rightId = `${rightId}_${suffix}`;
      }
      const leftClip: VideoClipOverlay = { ...clip, speedRamp: leftRamp, to: { sec: splitSec }, exit: undefined };
      const rightClip: VideoClipOverlay = {
        ...clip,
        id: rightId,
        speedRamp: rightRamp,
        trimInSec: rightTrimIn,
        from: { sec: splitSec },
        enter: undefined,
        sfx: undefined,
      };
      const nextClips = [
        ...existing.slice(0, targetIdx),
        leftClip,
        rightClip,
        ...existing.slice(targetIdx + 1),
      ];
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) => (sc.id === op.sceneId ? { ...sc, videoClips: nextClips } : sc)),
      };
    } else if (op.op === "upsert_image_clip") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) => {
          if (sc.id !== op.sceneId) return sc;
          const existing = sc.imageClips ?? [];
          const has = existing.some((ic) => ic.id === op.clip.id);
          return {
            ...sc,
            imageClips: has
              ? existing.map((ic) => (ic.id === op.clip.id ? op.clip : ic))
              : [...existing, op.clip],
          };
        }),
      };
    } else if (op.op === "delete_image_clip") {
      cur = {
        ...cur,
        scenes: cur.scenes.map((sc) =>
          sc.id === op.sceneId
            ? { ...sc, imageClips: (sc.imageClips ?? []).filter((ic) => ic.id !== op.clipId) }
            : sc,
        ),
      };
    } else if (op.op === "upsert_text_clip") {
      cur = upsertTextClip(cur, op.sceneId, op.clip);
    } else if (op.op === "delete_text_clip") {
      cur = deleteTextClip(cur, op.sceneId, op.clipId);
    } else if (op.op === "upsert_scene3d_clip") {
      const parsedClip = Scene3DClipSchema.parse(op.clip);
      cur = upsertScene3DClip(cur, op.sceneId, parsedClip);
    } else if (op.op === "delete_scene3d_clip") {
      cur = deleteScene3DClip(cur, op.sceneId, op.clipId);
    } else if (op.op === "assemble_talking_head_cut") {
      const src = op.sourceFile?.trim();
      if (!src) {
        return { ok: false, error: "assemble_talking_head_cut 缺少 sourceFile" };
      }
      if (!Array.isArray(op.cuts) || op.cuts.length === 0) {
        return { ok: false, error: "assemble_talking_head_cut 需要至少 1 段 cuts" };
      }
      const useAspect = op.aspect ?? cur.meta.aspect;
      const useResolution: [number, number] = useAspect === "9:16" ? [1080, 1920] : [1920, 1080];
      const useFps = op.fps && op.fps >= 12 && op.fps <= 60 ? Math.round(op.fps) : cur.meta.fps;
      const jumpZoom =
        typeof op.autoJumpCutZoom === "number" && op.autoJumpCutZoom > 1.01
          ? Math.min(1.5, op.autoJumpCutZoom)
          : 1.0;
      const audioFade =
        typeof op.audioCrossfadeSec === "number"
          ? Math.max(0, Math.min(0.5, op.audioCrossfadeSec))
          : 0.035;

      const assembledScenes: Scene[] = [];
      let startSec = 0;
      for (let i = 0; i < op.cuts.length; i++) {
        const cut = op.cuts[i]!;
        const inSec = Math.max(0, Number(cut.inSec) || 0);
        const outSec = Math.max(inSec + 0.08, Number(cut.outSec) || inSec + 0.5);
        const rate =
          typeof cut.playbackRate === "number" && Number.isFinite(cut.playbackRate)
            ? Math.max(0.25, Math.min(4, cut.playbackRate))
            : 1;
        const parsedRamp = SpeedRampSchema.optional().safeParse(cut.speedRamp);
        if (!parsedRamp.success) return { ok: false, error: parsedRamp.error.message };
        const speedRamp = parsedRamp.data;
        const speedSpec = { playbackRate: rate, speedRamp };
        const speedContext = { clipGlobalStartSec: startSec, beats: op.bgm?.file ? undefined : cur.audio?.beatGrid?.beats };
        const dur = speedRamp
          ? solveTimelineDurationForSourceSpan(speedSpec, outSec - inSec, speedContext)
          : Number(((outSec - inSec) / rate).toFixed(3));
        startSec += dur;
        const sceneId = cut.id?.trim() || `C${String(i + 1).padStart(2, "0")}`;
        const mapped = mapCutCaptions(cut, inSec, outSec, dur, (offset) =>
          sourceOffsetToClipSec(speedSpec, offset, dur, speedContext));
        if (typeof mapped === "string") return { ok: false, error: `cuts[${i}].${mapped}` };
        let captions = mapped;
        if (captions.length === 0 && cut.narration?.trim()) {
          captions = [{ text: cut.narration.trim(), start: 0, end: dur }];
        }
        const narration = cut.narration?.trim() || captions.map((c) => c.text).join(" ");

        const explicitZoom =
          typeof cut.zoomScale === "number" && Number.isFinite(cut.zoomScale)
            ? cut.zoomScale
            : typeof cut.zoom === "number" && Number.isFinite(cut.zoom)
              ? cut.zoom
              : null;
        const zoom =
          explicitZoom !== null
            ? Math.max(0.5, Math.min(3, explicitZoom))
            : jumpZoom > 1.01 && i % 2 === 1
              ? jumpZoom
              : 1.0;

        const videoClip: VideoClipOverlay = {
          id: `v_${sceneId}`,
          file: src,
          ...(op.proxyFile?.trim() ? { proxyFile: op.proxyFile.trim() } : {}),
          ...(op.sourceRotate !== undefined ? { sourceRotate: op.sourceRotate } : {}),
          layout: "fullscreen",
          fit: "cover",
          trimInSec: speedRamp ? inSec : Number(inSec.toFixed(3)),
          playbackRate: rate,
          speedRamp,
          volume: 1,
          muted: false,
          fadeSec: 0,
          audioFadeSec: audioFade,
          opacity: 1,
          ...(zoom > 1.005 ? { keyframes: [{ at: { sec: 0 }, scale: zoom }] } : {}),
          from: { sec: 0 },
          to: { sec: dur },
        };

        const motionCards: MotionCardItem[] = [];
        if (typeof cut.callout === "string" && cut.callout.trim()) {
          motionCards.push({
            id: `mc_${sceneId}`,
            template: "kinetic-callout",
            title: cut.callout.trim(),
            ...(cut.calloutKicker?.trim() ? { kicker: cut.calloutKicker.trim() } : {}),
            anchor: useAspect === "9:16" ? "center" : "lower-third",
            backdropDim: 0,
            items: [],
            ...(cut.sfx?.trim() ? { sfx: cut.sfx.trim() } : {}),
            from: { pct: 0.08 },
            to: { pct: 0.9 },
          });
        } else if (cut.callout && typeof cut.callout === "object" && cut.callout.title?.trim()) {
          const co = cut.callout;
          const sfxId = co.sfx?.trim() || cut.sfx?.trim();
          motionCards.push({
            id: `mc_${sceneId}`,
            template: "kinetic-callout",
            title: co.title.trim(),
            ...(co.kicker?.trim() || cut.calloutKicker?.trim()
              ? { kicker: (co.kicker ?? cut.calloutKicker)!.trim() }
              : {}),
            ...(co.subtitle?.trim() ? { subtitle: co.subtitle.trim() } : {}),
            anchor: co.anchor ?? (useAspect === "9:16" ? "center" : "lower-third"),
            backdropDim: 0,
            items: [],
            ...(sfxId ? { sfx: sfxId } : {}),
            from: { pct: 0.08 },
            to: { pct: 0.9 },
          });
        }

        assembledScenes.push({
          id: sceneId,
          title: cut.title?.trim() || captions[0]?.text.slice(0, 18) || `片段 ${i + 1}`,
          yearLabel: "",
          dateLabel: "",
          leadSec: 0,
          tailSec: 0,
          voice: {
            durationSec: dur,
            narration,
            captions,
          },
          camera: [{ at: { pct: 0 }, center: [104.5, 35], widthKm: 2000, pitchDeg: 0, bearingDeg: 0, ease: "linear" }],
          territoryChanges: [],
          routeEvents: [],
          visiblePlaces: [],
          pip: [],
          videoClips: [videoClip],
          ...(motionCards.length > 0 ? { motionCards } : {}),
        });
      }

      cur = {
        ...cur,
        meta: {
          ...cur.meta,
          title: op.title?.trim() || cur.meta.title,
          aspect: useAspect,
          resolution: useResolution,
          fps: useFps,
          renderMode: "2d",
        },
        map: {
          ...cur.map,
          enabled: false,
        },
        ...(op.theme ? { theme: op.theme } : {}),
        ...(op.bgm?.file
          ? {
              audio: {
                targetLufs: cur.audio?.targetLufs ?? -14,
                truePeakDb: cur.audio?.truePeakDb ?? -1.5,
                bgm: {
                  file: op.bgm.file,
                  loop: op.bgm.loop ?? true,
                  duckGain: op.bgm.duckGain ?? 0.22,
                  openGain: op.bgm.openGain ?? 0.55,
                  fadeSec: op.bgm.fadeSec ?? 0.6,
                },
              },
            }
          : {}),
        scenes: assembledScenes,
      };
    } else if (op.op === "set_beat_grid") {
      const next = applySetBeatGrid(cur, op);
      if (typeof next === "string") return { ok: false, error: next };
      cur = next;
    } else if (op.op === "kinetic_sequence") {
      const next = applyKineticSequence(cur, op);
      if (typeof next === "string") return { ok: false, error: next };
      cur = next;
    } else if (op.op === "set_portrait_layout") {
      if (op.layout === null) {
        cur = { ...cur };
        delete cur.portraitLayout;
      } else {
        const layout = portraitPatchSchema.safeParse(op.layout ?? {});
        if (!layout.success) return { ok: false, error: `${label} layout 无效: ${layout.error.message}` };
        cur = { ...cur, portraitLayout: layout.data };
      }
    } else if (op.op === "set_project_effects") {
      cur = {
        ...cur,
        effects: op.effects,
      };
    } else if (op.op === "set_audio_pronunciations") {
      const sanitized: Record<string, string> = {};
      if (op.pronunciations && typeof op.pronunciations === "object") {
        for (const [k, v] of Object.entries(op.pronunciations)) {
          if (typeof v !== "string") continue;
          const kt = k.trim();
          const vt = v.trim();
          if (kt && vt) sanitized[kt] = vt;
        }
      }
      const nextMap =
        op.mode === "replace"
          ? sanitized
          : { ...(cur.audio?.pronunciations ?? {}), ...sanitized };
      const nextAudio = { ...(cur.audio ?? {}) };
      if (Object.keys(nextMap).length > 0) {
        nextAudio.pronunciations = nextMap;
      } else {
        delete nextAudio.pronunciations;
      }
      cur = {
        ...cur,
        audio: nextAudio,
      };
    } else if (op.op === "set_project_theme") {
      const next: MappieProject = { ...cur };
      if (op.theme) next.theme = op.theme;
      else delete next.theme;
      if (op.overrides === null) delete next.themeOverrides;
      else if (op.overrides) next.themeOverrides = op.overrides;
      cur = next;
    } else if (op.op === "load_template") {
      const tpl = createProjectFromTemplate(op.template, {
        locale: op.locale ? normalizeTemplateLocale(op.locale) : defaultTemplateLocale,
      });
      if (!tpl) {
        return {
          ok: false,
          error: `未知模板: ${op.template}（可用: ${Object.keys(OFFICIAL_TEMPLATE_FACTORIES).join(", ")}）`,
        };
      }
      cur = tpl;
    } else if (op.op === "replace_project") {
      cur = op.project;
    } else {
      return { ok: false, error: `${label} 未知补丁操作` };
    }
  }

  const parsed = MappieProjectSchema.safeParse(cur);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("; ");
    return { ok: false, error: `工程校验失败: ${details}` };
  }

  return { ok: true, project: parsed.data, appliedCount: ops.length };
}

function qcResult(project: MappieProject, collisionCount: number, layout?: unknown) {
  const frame = layout as { labelCollisionCount?: number; warnings?: string[]; safeAreaDiagnostics?: unknown[] } | undefined;
  const polyphones = scanProjectPolyphones(project);
  const count = frame?.labelCollisionCount ?? collisionCount;
  return {
    ok: true as const,
    data: {
      collisionCount: count,
      polyphoneCount: polyphones.length,
      highRiskCount: polyphones.filter((p) => p.severity === "high").length,
      polyphones: polyphones.slice(0, 30),
      ...(frame && { warnings: frame.warnings ?? [], safeAreaDiagnostics: frame.safeAreaDiagnostics ?? [] }),
    },
    summary: `质检完成 (碰撞 ${count}, 多音字 ${polyphones.length})`,
  };
}

export function executeAgentBridgeCommand(
  command: string,
  params: Record<string, unknown>,
  host: AgentBridgeHost,
): { ok: true; data: unknown; summary: string } | { ok: false; error: string } {
  const project = host.getProject();
  const reviewDoc = host.getReviewDoc();

  if (command === "studio_health" || command === "health") {
    const tl = computeProjectTimeline(project);
    return {
      ok: true,
      data: {
        ok: true,
        bridgeReady: true,
        frontendReady: true,
        projectId: project.meta.id,
        projectTitle: project.meta.title,
        projectFilePath: host.getProjectFilePath?.() ?? null,
        sceneCount: project.scenes.length,
        totalDurationSec: Number(tl.totalDurationSec.toFixed(2)),
        currentTimeSec: Number(host.getCurrentTimeSec().toFixed(2)),
        aspect: host.getAspectMode(),
        workspaceMode: host.getWorkspaceMode(),
        openReviewNotes: reviewDoc.notes.filter((n) => n.status === "open").length,
        resolvedReviewNotes: reviewDoc.notes.filter((n) => n.status === "resolved").length,
        collisionCount: host.getCollisionCount(),
      },
      summary: "健康状态检查",
    };
  }

  if (command === "icons_search") {
    const q = typeof params.q === "string" ? params.q : typeof params.query === "string" ? params.query : undefined;
    const category = typeof params.category === "string" ? params.category : undefined;
    const rawStyle = typeof params.style === "string" ? params.style : undefined;
    const style = rawStyle === "stroke" || rawStyle === "fill" || rawStyle === "all" ? rawStyle : undefined;
    const limit = typeof params.limit === "number" ? params.limit : undefined;
    const res = searchIcons({ q, category, style, limit });
    return {
      ok: true,
      data: res,
      summary: `搜索内置 SVG 图标 (${res.icons.length}/${res.matched}，总库 ${res.totalCatalog})`,
    };
  }

  if (command === "sfx_search") {
    const q = typeof params.q === "string" ? params.q : typeof params.query === "string" ? params.query : undefined;
    const category = typeof params.category === "string" ? params.category : undefined;
    const source =
      params.source === "builtin-dsp" || params.source === "local-file" || params.source === "all"
        ? params.source
        : undefined;
    const limit = typeof params.limit === "number" ? params.limit : undefined;
    const res = searchSfx({ q, category, source, limit });
    return {
      ok: true,
      data: res,
      summary: `搜索内置 DSP 音效 (${res.sfx.length}/${res.matched}，总库 ${res.totalCatalog})`,
    };
  }

  if (command === "review_list_notes") {
    const rawStatus = typeof params.status === "string" ? params.status : "open";
    const notes =
      rawStatus === "all"
        ? reviewDoc.notes
        : reviewDoc.notes.filter((n) => n.status === rawStatus);
    return {
      ok: true,
      data: {
        projectId: reviewDoc.projectId,
        projectTitle: reviewDoc.projectTitle,
        filter: rawStatus,
        count: notes.length,
        notes,
      },
      summary: `读取审片备注 (${rawStatus}: ${notes.length} 条)`,
    };
  }

  if (command === "project_get_context") {
    const tl = computeProjectTimeline(project);
    const reqSceneId = typeof params.sceneId === "string" ? params.sceneId : undefined;
    const reqTime = typeof params.timeSec === "number" ? params.timeSec : host.getCurrentTimeSec();
    const timed = reqSceneId
      ? (tl.scenes.find((s) => s.scene.id === reqSceneId) ?? findSceneAtTime(tl, reqTime))
      : findSceneAtTime(tl, reqTime);

    const visibleSet = new Set(timed.scene.visiblePlaces);
    const visiblePlaces = project.places.filter((p) => visibleSet.has(p.id));
    const routeIds = new Set(timed.scene.routeEvents.map((e) => e.routeId));
    const activeRoutes = project.routes.filter((r) => routeIds.has(r.id));

    return {
      ok: true,
      data: {
        projectId: project.meta.id,
        projectTitle: project.meta.title,
        renderMode: project.meta.renderMode,
        stylePreset: project.map.stylePreset,
        theme: project.theme ?? null,
        themeOverrides: project.themeOverrides ?? null,
        portraitLayout: project.portraitLayout ?? null,
        effects: project.effects ?? [],
        totalDurationSec: Number(tl.totalDurationSec.toFixed(2)),
        window: {
          startSec: Number(timed.startSec.toFixed(2)),
          endSec: Number(timed.endSec.toFixed(2)),
          durationSec: Number(timed.durationSec.toFixed(2)),
        },
        scene: timed.scene,
        scene3dClips: (timed.scene.scene3dClips ?? []).map((c) => ({
          id: c.id,
          title: c.title,
          script: c.script,
          hasInlineCode: Boolean(c.code?.trim()),
          modelFile: c.modelFile,
          studio: c.studio,
          background: c.background,
          layout: c.layout,
          zIndex: c.zIndex ?? 5,
          params: c.params,
          from: c.from,
          to: c.to,
        })),
        visiblePlaces,
        activeRoutes,
        factions: project.factions,
        collisionCount: host.getCollisionCount(),
      },
      summary: `读取场景上下文 (${timed.scene.id})`,
    };
  }

  if (command === "render_frame_at") {
    const timeSec =
      typeof params.timeSec === "number" && Number.isFinite(params.timeSec)
        ? Math.max(0, params.timeSec)
        : host.getCurrentTimeSec();
    const noteId = typeof params.noteId === "string" && params.noteId.trim() ? params.noteId.trim() : undefined;
    const note = noteId ? reviewDoc.notes.find((n) => n.id === noteId) : undefined;
    const aspect =
      params.aspect === "9:16" || params.aspect === "16:9"
        ? params.aspect
        : note?.aspect ?? host.getAspectMode();
    const width =
      typeof params.width === "number" && Number.isFinite(params.width) ? params.width : 1280;

    const frame = host.captureFrameForAgent(timeSec, {
      aspect,
      width,
      highlightBox: note?.regionBox,
      highlightLabel: note ? `${note.id} (${note.sceneId})` : undefined,
      showCollisions: true,
    });
    const ctx = findCaptionAtTime(project, timeSec);
    return {
      ok: true,
      data: {
        mimeType: "image/png",
        base64: frame.base64,
        width: frame.width,
        height: frame.height,
        timeSec: Number(timeSec.toFixed(2)),
        sceneId: ctx.sceneId,
        sceneTitle: ctx.sceneTitle,
        captionExcerpt: ctx.captionExcerpt,
        noteId: note?.id ?? null,
        collisionCount: frame.collisionCount,
      },
      summary: `渲染帧截图 @ ${timeSec.toFixed(1)}s${note ? ` (叠加 ${note.id} 框选)` : ""}`,
    };
  }

  if (command === "render_strip") {
    const tl = computeProjectTimeline(project);
    const startSec =
      typeof params.startSec === "number" && Number.isFinite(params.startSec)
        ? Math.max(0, params.startSec)
        : 0;
    const endSec =
      typeof params.endSec === "number" && Number.isFinite(params.endSec)
        ? Math.min(tl.totalDurationSec, Math.max(startSec + 0.2, params.endSec))
        : Math.min(tl.totalDurationSec, startSec + 10);
    const count =
      typeof params.count === "number" && Number.isFinite(params.count) ? params.count : 4;
    const aspect =
      params.aspect === "9:16" || params.aspect === "16:9" ? params.aspect : host.getAspectMode();
    const strip = host.captureStoryboardStrip(startSec, endSec, count, aspect);
    return {
      ok: true,
      data: {
        mimeType: "image/png",
        base64: strip.base64,
        width: strip.width,
        height: strip.height,
        timestamps: strip.timestamps,
      },
      summary: `生成分镜预览条 (${strip.timestamps.length} 帧: ${startSec.toFixed(1)}s~${endSec.toFixed(1)}s)`,
    };
  }

  if (command === "project_apply_patch") {
    const ops = Array.isArray(params.ops) ? (params.ops as ProjectPatchOp[]) : [];
    const dryRun = params.dryRun === true;
    const summary =
      typeof params.summary === "string" && params.summary.trim()
        ? params.summary.trim()
        : `AI 执行 ${ops.length} 项修改`;
    if (ops.length === 0) {
      return { ok: false, error: "ops 数组不能为空" };
    }
    const patched = applyProjectPatchOps(project, ops, host.getAutoAvoidOffsets, host.getUiLocale?.() ?? "zh");
    if (!patched.ok) {
      return patched;
    }
    if (dryRun) {
      return {
        ok: true,
        data: {
          ok: true,
          dryRun: true,
          appliedCount: patched.appliedCount,
          sceneCount: patched.project.scenes.length,
          collisionCount: host.getCollisionCount(),
          summary,
        },
        summary: `[dryRun] ${summary}`,
      };
    }
    const commitRes = host.commitProject(patched.project, summary);
    const syncCommit =
      commitRes && typeof commitRes === "object" && !("then" in commitRes)
        ? (commitRes as CommitProjectResult)
        : undefined;
    const resolvedFilePath =
      syncCommit?.filePath !== undefined ? syncCommit.filePath : host.getProjectFilePath?.();
    return {
      ok: true,
      data: {
        ok: true,
        dryRun: false,
        appliedCount: patched.appliedCount,
        collisionCount: host.getCollisionCount(),
        summary,
        ...(syncCommit?.savedToDisk !== undefined ? { savedToDisk: syncCommit.savedToDisk } : {}),
        ...(resolvedFilePath !== undefined ? { filePath: resolvedFilePath } : {}),
        ...(syncCommit?.diskWriteError ? { diskWriteError: syncCommit.diskWriteError } : {}),
      },
      summary,
    };
  }

  if (command === "review_mark_resolved") {
    const noteId = typeof params.noteId === "string" ? params.noteId.trim() : "";
    if (!noteId) return { ok: false, error: "缺少 noteId" };
    const status: ReviewNoteStatus =
      params.status === "open" || params.status === "approved" ? params.status : "resolved";
    const reply =
      typeof params.reply === "string" && params.reply.trim() ? params.reply.trim() : "AI 已完成修改";
    const updated = host.updateReviewStatus(noteId, status, reply);
    if (!updated) {
      return { ok: false, error: `未找到审片备注 ${noteId}` };
    }
    return {
      ok: true,
      data: updated,
      summary: `更新备注 ${noteId} 为 ${status}`,
    };
  }

  if (command === "qc_check") {
    const timeSec =
      typeof params.timeSec === "number" && Number.isFinite(params.timeSec)
        ? params.timeSec
        : undefined;
    if (project.meta.safeArea && host.getAspectMode() === "9:16") {
      if (!host.inspectLayout) return { ok: false, error: "引擎尚未就绪，无法检查安全区" };
      const frame = host.inspectLayout(timeSec ?? host.getCurrentTimeSec(), { aspect: "9:16" });
      return qcResult(project, host.getCollisionCount(), frame);
    }
    return qcResult(project, timeSec !== undefined ? host.renderAt(timeSec) : host.getCollisionCount());
  }

  if (command === "project_export_v2") {
    const v2 = upcastV1ToV2(project);
    const resolvedTimeline = evaluateTimelineV2(v2);
    return {
      ok: true,
      data: { v2, resolvedTimeline },
      summary: `导出 Schema v2 多轨 DAG (${v2.tracks.length} 轨, ${resolvedTimeline.clips.length} 片段)`,
    };
  }

  if (command === "assets_list") {
    const filtered = assetQuery(params).filter([...BUILTIN_OFFICIAL_ASSETS, ...DOWNLOADABLE_OFFICIAL_ASSETS]);
    return {
      ok: true,
      data: { count: filtered.length, assets: filtered },
      summary: `列出可用资产 (${filtered.length} 项)`,
    };
  }

  if (command === "layout_dump") {
    if (!host.inspectLayout) {
      return { ok: false, error: "引擎尚未就绪，无法导出空间布局" };
    }
    const timeSec =
      typeof params.timeSec === "number" && Number.isFinite(params.timeSec)
        ? params.timeSec
        : host.getCurrentTimeSec();
    const aspect = params.aspect === "9:16" || params.aspect === "16:9" ? params.aspect : undefined;
    const width =
      typeof params.width === "number" && Number.isFinite(params.width)
        ? Math.max(320, Math.min(1920, Math.round(params.width)))
        : 1920;
    const layout = host.inspectLayout(timeSec, { aspect, width });
    return {
      ok: true,
      data: layout,
      summary: `L0 空间布局分析 @ ${timeSec.toFixed(1)}s`,
    };
  }

  return { ok: false, error: `未知 Bridge 指令: ${command}` };
}

const PROJECT_SCOPED_EXTERNAL_COMMANDS = new Set([
  "project_apply_patch",
  "project_get_context",
  "project_export_v2",
  "review_list_notes",
  "review_mark_resolved",
  "qc_check",
  "render_frame_at",
  "render_strip",
  "render_preview_clip",
  "render_audio_clip",
  "layout_dump",
  "audio_qc_check",
  "tts_pronunciations",
]);

function normalizeBridgePath(p: string | null | undefined): string {
  return (p ?? "").trim().replace(/\\/g, "/");
}

function asrHints({ prompt, hotwords }: Record<string, unknown>): { prompt?: string; hotwords?: string[] } {
  if (prompt != null && typeof prompt !== "string") throw new Error("prompt 应为字符串");
  if (hotwords != null && (!Array.isArray(hotwords) || hotwords.some((w) => typeof w !== "string"))) {
    throw new Error("hotwords 应为字符串数组");
  }
  return { prompt: prompt ?? undefined, hotwords: hotwords ?? undefined };
}

export async function executeAgentBridgeCommandAsync(
  command: string,
  params: Record<string, unknown>,
  host: AgentBridgeHost,
): Promise<{ ok: true; data: unknown; summary: string } | { ok: false; error: string }> {
  const requestedProjectPath =
    typeof params.projectPath === "string" && params.projectPath.trim()
      ? params.projectPath.trim()
      : null;
  if (
    requestedProjectPath &&
    PROJECT_SCOPED_EXTERNAL_COMMANDS.has(command) &&
    host.withExternalProjectHost &&
    normalizeBridgePath(requestedProjectPath) !== normalizeBridgePath(host.getProjectFilePath?.())
  ) {
    try {
      const { projectPath: _consumed, ...restParams } = params;
      return await host.withExternalProjectHost(requestedProjectPath, (extHost) =>
        executeAgentBridgeCommandAsync(command, restParams, extHost),
      );
    } catch (err) {
      return { ok: false, error: `外部工程 (${requestedProjectPath}) 执行 ${command} 失败: ${String(err)}` };
    }
  }

  if (command === "project_open_file") {
    if (!host.openProjectFile) {
      return { ok: false, error: "当前宿主未启用外部工程路径打开能力" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };
    try {
      const opened = await host.openProjectFile(filePath);
      const prev = opened.previousProject;
      const prevNote = prev
        ? `（原工程「${prev.title}」${prev.autoSaved ? (prev.filePath ? "已自动保存" : "已保存本地快照") : "未能自动保存"}）`
        : "";
      return {
        ok: true,
        data: opened,
        summary: `直接打开外部工程 ${opened.title} (${opened.filePath})${prevNote}`,
      };
    } catch (err) {
      return { ok: false, error: `打开外部工程失败: ${String(err)}` };
    }
  }

  if (command === "project_create") {
    if (!host.createProjectFile) {
      return { ok: false, error: "当前宿主未启用工程文件创建能力" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };

    const templateName =
      typeof params.template === "string" && params.template.trim()
        ? params.template.trim()
        : "template-blank-studio";
    const templateLocale =
      typeof params.locale === "string" && params.locale.trim()
        ? normalizeTemplateLocale(params.locale)
        : (host.getUiLocale?.() ?? "zh");
    const base = createProjectFromTemplate(templateName, { locale: templateLocale });
    if (!base) {
      return {
        ok: false,
        error: `未知模板: ${templateName}（可用: ${Object.keys(OFFICIAL_TEMPLATE_FACTORIES).join(", ")}）`,
      };
    }

    const next: MappieProject = structuredClone(base);
    if (typeof params.title === "string" && params.title.trim()) {
      next.meta.title = params.title.trim();
    }
    if (typeof params.id === "string" && params.id.trim()) {
      next.meta.id = params.id.trim();
    } else if (templateName.replace(/^asset:\/\/official\//i, "").toLowerCase() === "template-blank-studio") {
      const stem = filePath
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.mappie\.json$/i, "")
        .replace(/\.json$/i, "") ?? "";
      const rawHint = stem || next.meta.title;
      const slug = rawHint
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "");
      if (slug) next.meta.id = slug;
    }

    const aspectMap: Record<"16:9" | "9:16" | "4:3" | "3:4", [number, number]> = {
      "16:9": [1920, 1080],
      "9:16": [1080, 1920],
      "4:3": [1440, 1080],
      "3:4": [1080, 1440],
    };
    if (
      params.aspect === "16:9" ||
      params.aspect === "9:16" ||
      params.aspect === "4:3" ||
      params.aspect === "3:4"
    ) {
      if (next.meta.aspect !== params.aspect) {
        next.meta.aspect = params.aspect;
        next.meta.resolution = aspectMap[params.aspect];
      }
    }

    if (typeof params.fps === "number" && Number.isFinite(params.fps)) {
      next.meta.fps = Math.max(15, Math.min(120, Math.round(params.fps)));
    }

    if (typeof params.theme === "string") {
      const rawTheme = params.theme.trim();
      if (rawTheme) {
        next.theme = rawTheme.startsWith("asset://") ? rawTheme : `asset://official/${rawTheme}`;
      } else {
        delete next.theme;
      }
    }

    if (params.themeOverrides && typeof params.themeOverrides === "object" && !Array.isArray(params.themeOverrides)) {
      next.themeOverrides = params.themeOverrides as ThemeOverrides;
    }

    let validated: MappieProject;
    try {
      validated = MappieProjectSchema.parse(next);
    } catch (err) {
      return { ok: false, error: `工程骨架校验失败: ${String(err)}` };
    }

    try {
      const writtenPath = await host.createProjectFile({
        path: filePath,
        content: `${JSON.stringify(validated, null, 2)}\n`,
        overwrite: params.overwrite === true,
      });
      let openedInStudio = false;
      if (params.openInStudio === true && host.openProjectFile) {
        await host.openProjectFile(writtenPath);
        openedInStudio = true;
      }
      return {
        ok: true,
        data: {
          filePath: writtenPath,
          id: validated.meta.id,
          title: validated.meta.title,
          template: templateName,
          aspect: validated.meta.aspect,
          resolution: validated.meta.resolution,
          fps: validated.meta.fps,
          theme: validated.theme ?? null,
          scenes: validated.scenes.length,
          openedInStudio,
          project: validated,
        },
        summary: `创建工程文件 ${validated.meta.title} (${writtenPath}${openedInStudio ? ", 已在客户端打开" : ""})`,
      };
    } catch (err) {
      return { ok: false, error: `创建工程文件失败: ${String(err)}` };
    }
  }

  if (command === "media_probe") {
    if (!host.probeMedia) {
      return { ok: false, error: "当前宿主未启用媒体文件探测能力" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };
    try {
      const info = await host.probeMedia(filePath);
      return {
        ok: true,
        data: info,
        summary: `探测媒体文件 ${filePath}`,
      };
    } catch (err) {
      return { ok: false, error: `探测媒体文件失败: ${String(err)}` };
    }
  }

  if (command === "media_analyze_beats") {
    if (!host.analyzeBeats) {
      return { ok: false, error: "当前宿主未启用音乐节拍分析能力（需 Tauri 桌面端）" };
    }
    const project = host.getProject();
    const bgm = project.audio.bgm;
    const explicit = typeof params.path === "string" ? params.path.trim() : "";
    const filePath = explicit || bgm?.file || "";
    if (!filePath) return { ok: false, error: "缺少 path 参数，且当前工程未设置 audio.bgm" };
    try {
      const report = (await host.analyzeBeats({
        path: filePath,
        minBpm: typeof params.minBpm === "number" ? params.minBpm : undefined,
        maxBpm: typeof params.maxBpm === "number" ? params.maxBpm : undefined,
      })) as BeatReportLike & { confidence?: number; beatStrengths?: number[] };
      const beatCount = Array.isArray(report?.beats) ? report.beats.length : 0;
      let applied = false;
      let grid: ReturnType<typeof buildBeatGrid> | null = null;
      if (params.apply === true && beatCount > 0) {
        const isBgm = !explicit || explicit === bgm?.file;
        grid = buildBeatGrid(report, {
          offsetSec: typeof params.offsetSec === "number" ? params.offsetSec : 0,
          loop: typeof params.loop === "boolean" ? params.loop : isBgm ? (bgm?.loop ?? true) : false,
          totalDurationSec: computeProjectTimeline(project).totalDurationSec,
          source: filePath,
        });
        const next: MappieProject = { ...project, audio: { ...project.audio, beatGrid: grid } };
        await host.commitProject(next, `写入音乐节拍网格 ${grid.bpm} BPM / ${grid.beats.length} 拍`);
        applied = true;
      }
      return {
        ok: true,
        data: { ...report, applied, ...(grid ? { appliedBeatCount: grid.beats.length } : {}) },
        summary: `节拍分析完成：${report.bpm} BPM / ${beatCount} 拍${applied ? "（已写入 audio.beatGrid，可用 { beat: n } 锚点）" : ""}`,
      };
    } catch (err) {
      return { ok: false, error: `节拍分析失败: ${String(err)}` };
    }
  }

  if (command === "media_detect_silences") {
    if (!host.detectSilences) {
      return { ok: false, error: "当前宿主未启用静音气口探测能力" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };
    try {
      const keepPaddingSec =
        typeof params.keepPaddingSec === "number"
          ? params.keepPaddingSec
          : typeof params.padSec === "number"
            ? params.padSec
            : undefined;
      const report = (await host.detectSilences({
        path: filePath,
        thresholdDb: typeof params.thresholdDb === "number" ? params.thresholdDb : undefined,
        minSilenceSec: typeof params.minSilenceSec === "number" ? params.minSilenceSec : undefined,
        keepPaddingSec,
      })) as {
        durationSec?: number;
        silences?: Array<{ durationSec?: number }>;
        speechSegments?: unknown[];
        trimRatio?: number;
      };
      const speechCount = Array.isArray(report?.speechSegments) ? report.speechSegments.length : 0;
      const silenceCount = Array.isArray(report?.silences) ? report.silences.length : 0;
      const trimPct = typeof report?.trimRatio === "number" ? Math.round(report.trimRatio * 100) : 0;
      return {
        ok: true,
        data: report,
        summary: `气口静音检测完成：${speechCount} 段人声 / ${silenceCount} 处静音 (可砍 ${trimPct}%)`,
      };
    } catch (err) {
      return { ok: false, error: `静音气口检测失败: ${String(err)}` };
    }
  }

  if (command === "media_transcribe") {
    if (!host.transcribeMedia) {
      return { ok: false, error: "当前宿主未启用语音转写 / 字幕解析能力" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };
    try {
      const subtitlePath =
        typeof params.subtitlePath === "string" && params.subtitlePath.trim()
          ? params.subtitlePath.trim()
          : typeof params.transcriptPath === "string" && params.transcriptPath.trim()
            ? params.transcriptPath.trim()
            : undefined;
      const result = (await host.transcribeMedia({
        path: filePath,
        ...asrHints(params),
        subtitlePath,
        language: typeof params.language === "string" ? params.language.trim() : undefined,
        model: typeof params.model === "string" ? params.model.trim() : undefined,
        forceTranscribe: params.forceTranscribe === true || params.force === true,
        snapToSilence: params.snapToSilence === undefined ? undefined : params.snapToSilence !== false,
      })) as { engine?: string; segmentCount?: number; cached?: boolean };
      return {
        ok: true,
        data: result,
        summary: `已生成带时间戳文字稿（引擎: ${result?.engine ?? "unknown"}，共 ${result?.segmentCount ?? 0} 句${result?.cached ? "，命中缓存" : ""}）`,
      };
    } catch (err) {
      return { ok: false, error: `语音转写失败: ${String(err)}` };
    }
  }

  if (command === "media_index_visual") {
    if (!host.indexMediaVisual) {
      return { ok: false, error: "当前宿主未启用本地视觉内容索引能力（请在桌面端运行并配置视觉插件）" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };
    try {
      const result = (await host.indexMediaVisual({
        path: filePath,
        profile: typeof params.profile === "string" ? params.profile : undefined,
        windowSec: typeof params.windowSec === "number" ? params.windowSec : undefined,
        maxWindows: typeof params.maxWindows === "number" ? params.maxWindows : undefined,
        force: params.force === true,
      })) as { engine?: string; windowCount?: number; cached?: boolean };
      return {
        ok: true,
        data: result,
        summary: `已完成视觉内容索引（引擎: ${result?.engine ?? "unknown"}，共 ${result?.windowCount ?? 0} 个时间窗${result?.cached ? "，命中缓存" : ""}）`,
      };
    } catch (err) {
      return { ok: false, error: `视觉内容索引失败: ${String(err)}` };
    }
  }

  if (command === "media_analyze_talking_head") {
    if (!host.analyzeTalkingHead) {
      return { ok: false, error: "当前宿主未启用音视融合口播分析能力（请在桌面端运行）" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };
    try {
      const result = (await host.analyzeTalkingHead({
        path: filePath,
        ...asrHints(params),
        subtitlePath: typeof params.subtitlePath === "string" ? params.subtitlePath : undefined,
        language: typeof params.language === "string" ? params.language : undefined,
        asrModel: typeof params.asrModel === "string" ? params.asrModel : undefined,
        includeVisual: typeof params.includeVisual === "boolean" ? params.includeVisual : undefined,
        windowSec: typeof params.windowSec === "number" ? params.windowSec : undefined,
        maxWindows: typeof params.maxWindows === "number" ? params.maxWindows : undefined,
        thresholdDb: typeof params.thresholdDb === "number" ? params.thresholdDb : undefined,
        minSilenceSec: typeof params.minSilenceSec === "number" ? params.minSilenceSec : undefined,
        force: params.force === true,
      })) as { asrEngine?: string | null; visualEngine?: string | null; visualAvailable?: boolean };
      return {
        ok: true,
        data: result,
        summary: `已完成口播音视融合分析（ASR: ${result?.asrEngine ?? "unavailable"}，视觉: ${result?.visualAvailable ? result?.visualEngine ?? "ready" : "未启用/跳过"}）`,
      };
    } catch (err) {
      return { ok: false, error: `口播融合分析失败: ${String(err)}` };
    }
  }

  if (command === "tts_list_voices") {
    if (!host.listTtsVoices) {
      return { ok: false, error: "当前宿主未启用本地配音引擎能力" };
    }
    try {
      const result = await host.listTtsVoices();
      const voices = Array.isArray((result as { voices?: unknown[] })?.voices)
        ? ((result as { voices: unknown[] }).voices?.length ?? 0)
        : 0;
      const ready = Boolean((result as { ttsReady?: boolean })?.ttsReady);
      return {
        ok: true,
        data: result,
        summary: `已查询本地配音音色（就绪: ${ready ? "是" : "否"}，音色数: ${voices}）`,
      };
    } catch (err) {
      return { ok: false, error: `查询配音音色失败: ${String(err)}` };
    }
  }

  if (command === "media_synthesize_voice") {
    if (!host.synthesizeVoice) {
      return { ok: false, error: "当前宿主未启用本地语音合成能力" };
    }
    const text = typeof params.text === "string" ? params.text.trim() : "";
    const segments = Array.isArray(params.segments)
      ? params.segments
          .filter((s): s is string => typeof s === "string")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    if (!text && (!segments || segments.length === 0)) {
      return { ok: false, error: "缺少 text 或非空 segments 参数" };
    }
    const outputPath = typeof params.outputPath === "string" && params.outputPath.trim()
      ? params.outputPath.trim()
      : undefined;
    const voiceId = typeof params.voiceId === "string" && params.voiceId.trim()
      ? params.voiceId.trim()
      : undefined;
    const speed = typeof params.speed === "number" && Number.isFinite(params.speed)
      ? params.speed
      : undefined;
    const modelId = typeof params.modelId === "string" && params.modelId.trim()
      ? params.modelId.trim()
      : undefined;
    const returnBase64 = typeof params.returnBase64 === "boolean" ? params.returnBase64 : undefined;
    const returnCaptions = typeof params.returnCaptions === "boolean" ? params.returnCaptions : undefined;
    const captionMaxChars =
      typeof params.captionMaxChars === "number" && Number.isFinite(params.captionMaxChars)
        ? Math.round(params.captionMaxChars)
        : undefined;
    const sentencePauseMs =
      typeof params.sentencePauseMs === "number" && Number.isFinite(params.sentencePauseMs)
        ? Math.round(params.sentencePauseMs)
        : undefined;
    const projectPronunciations = host.getProject().audio?.pronunciations ?? {};
    const mergedPronunciations: Record<string, string> = { ...projectPronunciations };
    if (params.pronunciations && typeof params.pronunciations === "object" && !Array.isArray(params.pronunciations)) {
      for (const [k, v] of Object.entries(params.pronunciations as Record<string, unknown>)) {
        if (typeof v !== "string") continue;
        const kt = k.trim();
        const vt = v.trim();
        if (kt && vt) mergedPronunciations[kt] = vt;
      }
    }
    const hasPronunciations = Object.keys(mergedPronunciations).length > 0;
    try {
      const result = (await host.synthesizeVoice({
        ...(text ? { text } : {}),
        ...(segments && segments.length > 0 ? { segments } : {}),
        outputPath,
        voiceId,
        speed,
        modelId,
        returnBase64,
        ...(returnCaptions !== undefined ? { returnCaptions } : {}),
        ...(captionMaxChars !== undefined ? { captionMaxChars } : {}),
        ...(sentencePauseMs !== undefined ? { sentencePauseMs } : {}),
        ...(hasPronunciations ? { pronunciations: mergedPronunciations } : {}),
      })) as {
        path?: string;
        durationSec?: number;
        engine?: string;
        voiceId?: string;
        captions?: unknown[];
        captionAlignment?: string;
      };
      const capCount = Array.isArray(result?.captions) ? result.captions.length : 0;
      const capSuffix = capCount > 0 ? `, ${capCount} 条字幕(${result?.captionAlignment ?? "auto"})` : "";
      return {
        ok: true,
        data: result,
        summary: `配音合成完成 (${result?.engine ?? "tts"}, ${result?.voiceId ?? voiceId ?? "default"}, ${Number(result?.durationSec ?? 0).toFixed(2)}s${capSuffix}): ${result?.path ?? ""}`,
      };
    } catch (err) {
      return { ok: false, error: `语音合成失败: ${String(err)}` };
    }
  }

  if (command === "tts_pronunciations") {
    const rawAction = typeof params.action === "string" ? params.action.trim().toLowerCase() : "get";
    const action = rawAction || "get";
    if (!["get", "set", "merge", "delete"].includes(action)) {
      return { ok: false, error: `不支持的 action: ${action}（支持 get / set / merge / delete）` };
    }
    const rawScope = typeof params.scope === "string" ? params.scope.trim().toLowerCase() : "";
    const scope = rawScope || (action === "get" ? "merged" : "global");
    if (!["global", "project", "merged"].includes(scope)) {
      return { ok: false, error: `不支持的 scope: ${scope}（支持 global / project / merged）` };
    }

    const sanitizeDict = (input: unknown): Record<string, string> => {
      const out: Record<string, string> = {};
      if (!input || typeof input !== "object" || Array.isArray(input)) return out;
      for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
        if (typeof v !== "string") continue;
        const kt = k.trim();
        const vt = v.trim();
        if (kt && vt) out[kt] = vt;
      }
      return out;
    };

    const curProject = host.getProject();
    const projectMap = { ...(curProject.audio?.pronunciations ?? {}) };
    const loadGlobal = async (): Promise<Record<string, string>> => {
      if (!host.getTtsPronunciations) return {};
      return sanitizeDict(await host.getTtsPronunciations());
    };

    if (action === "get") {
      try {
        const globalMap = scope === "project" ? {} : await loadGlobal();
        const mergedMap = { ...globalMap, ...projectMap };
        const entries =
          scope === "global" ? globalMap : scope === "project" ? projectMap : mergedMap;
        return {
          ok: true,
          data: {
            ok: true,
            scope,
            entries,
            globalCount: Object.keys(globalMap).length,
            projectCount: Object.keys(projectMap).length,
            mergedCount: Object.keys(mergedMap).length,
            ...(scope === "merged" ? { global: globalMap, project: projectMap } : {}),
          },
          summary: `已读取 ${scope} 发音词典（${Object.keys(entries).length} 条）`,
        };
      } catch (err) {
        return { ok: false, error: `读取 TTS 发音词典失败: ${String(err)}` };
      }
    }

    if (scope === "merged") {
      return {
        ok: false,
        error: "写入/删除发音词典时请指定 scope 为 'global' 或 'project'（merged 仅用于只读查询）",
      };
    }

    const incomingEntries = sanitizeDict(params.entries);
    const deleteKeys = Array.isArray(params.keys)
      ? params.keys.filter((k): k is string => typeof k === "string").map((k) => k.trim()).filter(Boolean)
      : [];

    if (scope === "project") {
      let nextMap: Record<string, string>;
      if (action === "set") {
        nextMap = incomingEntries;
      } else if (action === "merge") {
        nextMap = { ...projectMap, ...incomingEntries };
      } else {
        nextMap = { ...projectMap };
        for (const k of deleteKeys) delete nextMap[k];
      }
      const nextAudio = { ...(curProject.audio ?? {}) };
      if (Object.keys(nextMap).length > 0) nextAudio.pronunciations = nextMap;
      else delete nextAudio.pronunciations;
      const nextProject: MappieProject = { ...curProject, audio: nextAudio };
      const parsed = MappieProjectSchema.safeParse(nextProject);
      if (!parsed.success) {
        return { ok: false, error: `更新工程发音词典校验失败: ${parsed.error.message}` };
      }
      await host.commitProject(parsed.data, `更新工程发音词典 (${action}: ${Object.keys(nextMap).length} 条)`);
      return {
        ok: true,
        data: { ok: true, scope: "project", entries: nextMap },
        summary: `已更新工程发音词典（${Object.keys(nextMap).length} 条）`,
      };
    }

    if (!host.saveTtsPronunciations) {
      return { ok: false, error: "当前宿主未启用全局 TTS 发音词典保存能力" };
    }
    try {
      const existingGlobal = action === "set" ? {} : await loadGlobal();
      let nextGlobal: Record<string, string>;
      if (action === "set") {
        nextGlobal = incomingEntries;
      } else if (action === "merge") {
        nextGlobal = { ...existingGlobal, ...incomingEntries };
      } else {
        nextGlobal = { ...existingGlobal };
        for (const k of deleteKeys) delete nextGlobal[k];
      }
      const saved = await host.saveTtsPronunciations(nextGlobal);
      return {
        ok: true,
        data: { ok: true, scope: "global", entries: saved },
        summary: `已更新全局 TTS 发音词典（${Object.keys(saved).length} 条）`,
      };
    } catch (err) {
      return { ok: false, error: `保存全局 TTS 发音词典失败: ${String(err)}` };
    }
  }

  if (command === "media_ensure_proxy") {
    if (!host.ensureVideoProxy) {
      return { ok: false, error: "当前宿主未启用代理视频转码能力" };
    }
    const filePath = typeof params.path === "string" ? params.path.trim() : "";
    if (!filePath) return { ok: false, error: "缺少 path 参数" };
    try {
      const result = (await host.ensureVideoProxy(filePath)) as { proxyPath?: string; cached?: boolean };
      return {
        ok: true,
        data: result,
        summary: `预览代理已就绪 (${result?.cached ? "缓存命中" : "新转码"}): ${result?.proxyPath ?? ""}`,
      };
    } catch (err) {
      return { ok: false, error: `生成代理视频失败: ${String(err)}` };
    }
  }

  if (command === "project_apply_patch") {
    const project = host.getProject();
    const ops = Array.isArray(params.ops) ? (params.ops as ProjectPatchOp[]) : [];
    const dryRun = params.dryRun === true;
    const summary =
      typeof params.summary === "string" && params.summary.trim()
        ? params.summary.trim()
        : `AI 执行 ${ops.length} 项修改`;
    if (ops.length === 0) {
      return { ok: false, error: "ops 数组不能为空" };
    }
    const patched = applyProjectPatchOps(project, ops, host.getAutoAvoidOffsets, host.getUiLocale?.() ?? "zh");
    if (!patched.ok) {
      return patched;
    }
    if (dryRun) {
      return {
        ok: true,
        data: {
          ok: true,
          dryRun: true,
          appliedCount: patched.appliedCount,
          sceneCount: patched.project.scenes.length,
          collisionCount: host.getCollisionCount(),
          summary,
        },
        summary: `[dryRun] ${summary}`,
      };
    }
    const commitRes = await host.commitProject(patched.project, summary);
    const asyncCommit =
      commitRes && typeof commitRes === "object" ? (commitRes as CommitProjectResult) : undefined;
    const resolvedFilePath =
      asyncCommit?.filePath !== undefined ? asyncCommit.filePath : host.getProjectFilePath?.();
    const resolvedSavedToDisk =
      asyncCommit?.savedToDisk !== undefined
        ? asyncCommit.savedToDisk
        : host.getProjectFilePath
          ? false
          : undefined;
    return {
      ok: true,
      data: {
        ok: true,
        dryRun: false,
        appliedCount: patched.appliedCount,
        collisionCount: host.getCollisionCount(),
        summary,
        ...(resolvedSavedToDisk !== undefined ? { savedToDisk: resolvedSavedToDisk } : {}),
        ...(resolvedFilePath !== undefined ? { filePath: resolvedFilePath } : {}),
        ...(asyncCommit?.diskWriteError ? { diskWriteError: asyncCommit.diskWriteError } : {}),
      },
      summary,
    };
  }

  if (command === "render_frame_at" || command === "render_strip") {
    const project = host.getProject();
    const reviewDoc = host.getReviewDoc();
    let resultData: Record<string, unknown>;
    let resultSummary: string;

    if (command === "render_frame_at") {
      const timeSec =
        typeof params.timeSec === "number" && Number.isFinite(params.timeSec)
          ? Math.max(0, params.timeSec)
          : host.getCurrentTimeSec();
      const noteId = typeof params.noteId === "string" && params.noteId.trim() ? params.noteId.trim() : undefined;
      const note = noteId ? reviewDoc.notes.find((n) => n.id === noteId) : undefined;
      const aspect =
        params.aspect === "9:16" || params.aspect === "16:9"
          ? params.aspect
          : note?.aspect ?? host.getAspectMode();
      const width =
        typeof params.width === "number" && Number.isFinite(params.width) ? params.width : 1280;
      const frame = host.captureFrameForAgentAsync
        ? await host.captureFrameForAgentAsync(timeSec, {
            aspect,
            width,
            highlightBox: note?.regionBox,
            highlightLabel: note ? `${note.id} (${note.sceneId})` : undefined,
            showCollisions: true,
          })
        : host.captureFrameForAgent(timeSec, {
            aspect,
            width,
            highlightBox: note?.regionBox,
            highlightLabel: note ? `${note.id} (${note.sceneId})` : undefined,
            showCollisions: true,
          });
      const ctx = findCaptionAtTime(project, timeSec);
      resultData = {
        mimeType: "image/png",
        base64: frame.base64,
        width: frame.width,
        height: frame.height,
        timeSec: Number(timeSec.toFixed(2)),
        sceneId: ctx.sceneId,
        sceneTitle: ctx.sceneTitle,
        captionExcerpt: ctx.captionExcerpt,
        noteId: note?.id ?? null,
        collisionCount: frame.collisionCount,
      };
      resultSummary = `渲染帧截图 @ ${timeSec.toFixed(1)}s${note ? ` (叠加 ${note.id} 框选)` : ""}`;
    } else {
      const tl = computeProjectTimeline(project);
      const startSec =
        typeof params.startSec === "number" && Number.isFinite(params.startSec)
          ? Math.max(0, params.startSec)
          : 0;
      const endSec =
        typeof params.endSec === "number" && Number.isFinite(params.endSec)
          ? Math.min(tl.totalDurationSec, Math.max(startSec + 0.2, params.endSec))
          : Math.min(tl.totalDurationSec, startSec + 10);
      const count =
        typeof params.count === "number" && Number.isFinite(params.count) ? params.count : 4;
      const aspect =
        params.aspect === "9:16" || params.aspect === "16:9" ? params.aspect : host.getAspectMode();
      const strip = host.captureStoryboardStripAsync
        ? await host.captureStoryboardStripAsync(startSec, endSec, count, aspect)
        : host.captureStoryboardStrip(startSec, endSec, count, aspect);
      resultData = {
        mimeType: "image/png",
        base64: strip.base64,
        width: strip.width,
        height: strip.height,
        timestamps: strip.timestamps,
      };
      resultSummary = `生成分镜预览条 (${strip.timestamps.length} 帧: ${startSec.toFixed(1)}s~${endSec.toFixed(1)}s)`;
    }

    if (params.output === "path") {
      if (!host.writeScratchBase64) {
        return { ok: false, error: "当前宿主未启用临时文件落盘能力" };
      }
      const b64 = typeof resultData.base64 === "string" ? resultData.base64 : "";
      if (!b64) return { ok: false, error: "渲染结果缺少图像数据" };
      try {
        const prefix = command === "render_frame_at" ? "frame" : "strip";
        const written = await host.writeScratchBase64(prefix, "png", b64);
        const { base64: _drop, ...meta } = resultData;
        return {
          ok: true,
          data: { ...meta, output: "path", filePath: written.filePath, bytes: written.bytes },
          summary: `${resultSummary} → ${written.filePath}`,
        };
      } catch (err) {
        return { ok: false, error: `写入临时图片失败: ${String(err)}` };
      }
    }

    return {
      ok: true,
      data: resultData,
      summary: resultSummary,
    };
  }

  if (command === "render_preview_clip") {
    if (!host.renderPreviewClip) {
      return { ok: false, error: "当前宿主未启用 L3 预览短片渲染能力" };
    }
    const startSec =
      typeof params.startSec === "number" && Number.isFinite(params.startSec)
        ? Math.max(0, params.startSec)
        : 0;
    const endSec =
      typeof params.endSec === "number" && Number.isFinite(params.endSec)
        ? Math.max(startSec + 0.25, params.endSec)
        : startSec + 3.0;
    const fps = typeof params.fps === "number" && Number.isFinite(params.fps) ? params.fps : 15;
    const width =
      typeof params.width === "number" && Number.isFinite(params.width) ? params.width : 960;
    const aspect = params.aspect === "9:16" || params.aspect === "16:9" ? params.aspect : undefined;
    const withAudio = params.withAudio !== false;
    try {
      const data = await host.renderPreviewClip({ startSec, endSec, fps, width, aspect, withAudio });
      return {
        ok: true,
        data,
        summary: `L3 渲染预览短片 (${startSec.toFixed(1)}s~${endSec.toFixed(1)}s, ${fps}fps)`,
      };
    } catch (err) {
      return { ok: false, error: `渲染预览短片失败: ${String(err)}` };
    }
  }

  if (command === "render_audio_clip") {
    if (!host.renderAudioClip) {
      return { ok: false, error: "当前宿主未启用音频切片能力" };
    }
    const startSec =
      typeof params.startSec === "number" && Number.isFinite(params.startSec)
        ? Math.max(0, params.startSec)
        : 0;
    const endSec =
      typeof params.endSec === "number" && Number.isFinite(params.endSec)
        ? Math.max(startSec + 0.25, params.endSec)
        : startSec + 5.0;
    const sampleRate =
      typeof params.sampleRate === "number" && Number.isFinite(params.sampleRate)
        ? params.sampleRate
        : 24000;
    try {
      const data = await host.renderAudioClip({ startSec, endSec, sampleRate });
      return {
        ok: true,
        data,
        summary: `导出局部音频审听切片 (${startSec.toFixed(1)}s~${endSec.toFixed(1)}s)`,
      };
    } catch (err) {
      return { ok: false, error: `导出音频切片失败: ${String(err)}` };
    }
  }

  if (command === "project_export_video") {
    if (!host.exportVideo) {
      return { ok: false, error: "当前宿主未启用成片视频导出能力（需运行在 Pie AICut 桌面端）" };
    }
    if (params.dualAspect !== undefined && typeof params.dualAspect !== "boolean") {
      return { ok: false, error: "dualAspect 必须是布尔值" };
    }
    const dualAspect = params.dualAspect === true;
    const projectPath = typeof params.projectPath === "string" && params.projectPath.trim() ? params.projectPath.trim() : undefined;
    const outputPath = typeof params.outputPath === "string" && params.outputPath.trim() ? params.outputPath.trim() : undefined;
    const aspect = params.aspect === "9:16" ? "9:16" : params.aspect === "16:9" ? "16:9" : undefined;
    const width = typeof params.width === "number" && Number.isFinite(params.width) ? Math.round(params.width) : undefined;
    const height = typeof params.height === "number" && Number.isFinite(params.height) ? Math.round(params.height) : undefined;
    const fps = typeof params.fps === "number" && Number.isFinite(params.fps) ? Math.round(params.fps) : undefined;
    const startSec = typeof params.startSec === "number" && Number.isFinite(params.startSec) ? Math.max(0, params.startSec) : undefined;
    const endSec = typeof params.endSec === "number" && Number.isFinite(params.endSec) ? Math.max(0, params.endSec) : undefined;
    const withAudio = params.withAudio !== false;
    const alsoExportNoBgm = params.alsoExportNoBgm === true;
    const encoder = typeof params.encoder === "string" && params.encoder.trim() ? params.encoder.trim() : undefined;
    const quality =
      params.quality === "fast" || params.quality === "balanced" || params.quality === "high"
        ? params.quality
        : undefined;
    const priority = params.priority === "high" ? "high" : params.priority === "normal" ? "normal" : undefined;
    const wait = params.wait === true;
    try {
      const data = await host.exportVideo({
        projectPath,
        outputPath,
        ...(dualAspect ? { dualAspect } : { aspect }),
        width,
        height,
        fps,
        startSec,
        endSec,
        withAudio,
        alsoExportNoBgm,
        encoder,
        quality,
        priority,
        wait,
      });
      if (dualAspect) {
        const batch = data as import("./export-batch").ExportBatchResult;
        if (!Array.isArray(batch?.jobs) || !Array.isArray(batch.errors)) {
          return { ok: false, error: "宿主未返回横竖双版导出任务" };
        }
        const ids = batch.jobs.map(job => job.jobId).join("、");
        const errors = [
          ...batch.errors.map(item => `${item.aspect} ${item.error}`),
          ...batch.jobs.filter(job => job.status === "failed" || job.status === "cancelled")
            .map(job => `${job.jobId} ${job.error || job.status}`),
        ].join("、");
        if (!batch.jobs.length || batch.jobs.every(job => job.status === "failed" || job.status === "cancelled")) {
          return { ok: false, error: `横竖双版导出失败 · ${errors || "未收到导出任务"}` };
        }
        return { ok: true, data, summary: `横竖双版导出任务 ${ids}${errors ? `，异常：${errors}` : ""}` };
      }
      const rec = data as { jobId?: string; status?: string; width?: number; height?: number; fps?: number; queuePosition?: number | null };
      const qNote = rec.status === "queued" && rec.queuePosition ? ` · 队列 #${rec.queuePosition}` : "";
      return {
        ok: true,
        data,
        summary: `加入导出队列 ${rec.jobId ?? ""} (${rec.width ?? width ?? ""}×${rec.height ?? height ?? ""} ${rec.fps ?? fps ?? ""}fps · ${rec.status ?? "running"}${qNote})`,
      };
    } catch (err) {
      return { ok: false, error: `成片导出失败: ${String(err)}` };
    }
  }

  if (command === "export_status") {
    if (!host.getExportStatus) {
      return { ok: false, error: "当前宿主未启用导出状态查询" };
    }
    const jobId = typeof params.jobId === "string" && params.jobId.trim() ? params.jobId.trim() : undefined;
    const cancel = params.cancel === true || params.cancel === "true" || params.cancel === "1";
    try {
      const data = await host.getExportStatus({ jobId, cancel });
      const rec = data as { status?: string; percent?: number; jobId?: string };
      return {
        ok: true,
        data,
        summary: cancel
          ? `取消导出任务 ${rec.jobId ?? jobId ?? ""}`
          : `查询导出进度 ${rec.jobId ?? ""} (${rec.status ?? "idle"} ${rec.percent ?? 0}%)`,
      };
    } catch (err) {
      return { ok: false, error: `查询导出状态失败: ${String(err)}` };
    }
  }

  if (command === "audio_qc_check") {
    const startSec =
      typeof params.startSec === "number" && Number.isFinite(params.startSec)
        ? params.startSec
        : undefined;
    const endSec =
      typeof params.endSec === "number" && Number.isFinite(params.endSec)
        ? params.endSec
        : undefined;
    const { minBgmUnderVoiceDb, maxSfxOverVoiceDb } = params;
    if ((minBgmUnderVoiceDb !== undefined && (typeof minBgmUnderVoiceDb !== "number" ||
        !Number.isFinite(minBgmUnderVoiceDb) || minBgmUnderVoiceDb < 0)) ||
        (maxSfxOverVoiceDb !== undefined && (typeof maxSfxOverVoiceDb !== "number" ||
        !Number.isFinite(maxSfxOverVoiceDb)))) {
      return { ok: false, error: "请使用有效的 dB 阈值，minBgmUnderVoiceDb 不能为负" };
    }
    try {
      const data = host.runAudioQc
        ? await host.runAudioQc({ startSec, endSec, minBgmUnderVoiceDb, maxSfxOverVoiceDb })
        : buildFallbackTimelineAudioQc(host.getProject(), startSec, endSec);
      return {
        ok: true,
        data,
        summary: "音频结构化质检完成",
      };
    } catch (err) {
      return { ok: false, error: `音频质检失败: ${String(err)}` };
    }
  }
  if (command === "sfx_search" && host.listAssets) {
    try {
      const q = typeof params.q === "string" ? params.q : typeof params.query === "string" ? params.query : undefined;
      const category = typeof params.category === "string" ? params.category : undefined;
      const source =
        params.source === "builtin-dsp" || params.source === "local-file" || params.source === "all"
          ? params.source
          : undefined;
      const limit = typeof params.limit === "number" ? params.limit : undefined;
      // User imports + installed official/community recorded SFX packs
      const localAssets = await host.listAssets({ kind: "media" });
      const customSfx = extractLocalSfxRecords(localAssets);
      const res = searchSfx({ q, category, source, limit, customSfx });
      const localSuffix = customSfx.length > 0 ? `，含 ${customSfx.length} 条本地/音效包音频` : "";
      return {
        ok: true,
        data: res,
        summary: `搜索音效库 (${res.sfx.length}/${res.matched}，总库 ${res.totalCatalog}${localSuffix})`,
      };
    } catch (err) {
      return { ok: false, error: `搜索音效库失败: ${String(err)}` };
    }
  }

  if (command === "assets_list" && host.listAssets) {
    try {
      const { kind, source, filter } = assetQuery(params);
      const assets = filter(await host.listAssets({ kind, source }));
      return {
        ok: true,
        data: { count: assets.length, assets },
        summary: `查询资产库 (${assets.length} 项)`,
      };
    } catch (err) {
      return { ok: false, error: `查询资产库失败: ${String(err)}` };
    }
  }

  if (command === "assets_install" && host.installAsset) {
    try {
      const manifest = params.manifest as Record<string, unknown> | undefined;
      if (!manifest || typeof manifest !== "object") {
        return { ok: false, error: "缺少 manifest 对象" };
      }
      const installed = await host.installAsset({
        source: params.source === "official" ? "official" : "community",
        namespace: typeof params.namespace === "string" ? params.namespace : undefined,
        manifest,
        downloadUrl: typeof params.downloadUrl === "string" ? params.downloadUrl : undefined,
        sha256: typeof params.sha256 === "string" ? params.sha256 : undefined,
      });
      return {
        ok: true,
        data: installed,
        summary: `安装资产 ${installed.uri}`,
      };
    } catch (err) {
      return { ok: false, error: `安装资产失败: ${String(err)}` };
    }
  }

  if (command === "assets_create_local" && host.createLocalAsset) {
    try {
      const rawManifest = params.manifest as Record<string, unknown> | undefined;
      const manifest =
        rawManifest && typeof rawManifest === "object"
          ? rawManifest
          : typeof params.id === "string" && typeof params.kind === "string"
            ? {
                id: params.id,
                name: params.name ?? params.id,
                kind: params.kind,
                version: params.version ?? "1.0.0",
                description: params.description ?? "",
                license: params.license ?? "GPL-3.0-or-later",
                tags: Array.isArray(params.tags) ? params.tags : [],
                ...(typeof params.entry === "string" && params.entry.trim()
                  ? { entry: params.entry.trim() }
                  : {}),
                ...(typeof params.trustLevel === "string" && params.trustLevel.trim()
                  ? { trustLevel: params.trustLevel.trim() }
                  : {}),
                ...(params.paramsSchema && typeof params.paramsSchema === "object"
                  ? { paramsSchema: params.paramsSchema }
                  : {}),
                ...(typeof params.author === "string" && params.author.trim()
                  ? { author: params.author.trim() }
                  : {}),
                ...(typeof params.attribution === "string" && params.attribution.trim()
                  ? { attribution: params.attribution.trim() }
                  : {}),
              }
            : undefined;
      if (!manifest || typeof manifest !== "object") {
        return { ok: false, error: "缺少 manifest 对象" };
      }
      const files = Array.isArray(params.files)
        ? (params.files as Array<{ name: string; content: string; base64?: boolean }>)
        : [];
      if (manifest.kind === "motion" && manifest.trustLevel !== "community-code" && files.length > 0) {
        const declaredEntry =
          typeof manifest.entry === "string" && manifest.entry.trim() ? manifest.entry.trim() : undefined;
        const entryFile =
          (declaredEntry
            ? files.find((f) => typeof f?.name === "string" && f.name.toLowerCase() === declaredEntry.toLowerCase())
            : undefined) ??
          files.find((f) => typeof f?.name === "string" && f.name.toLowerCase().endsWith(".json"));
        if (entryFile && !entryFile.base64 && entryFile.name.toLowerCase().endsWith(".json")) {
          try {
            parseDeclarativeMotionSpecStrict(entryFile.content);
          } catch (specErr) {
            return {
              ok: false,
              error: `创建本地资产失败: 声明式动效规格校验未通过 — ${
                specErr instanceof Error ? specErr.message : String(specErr)
              }`,
            };
          }
        }
      }
      const created = await host.createLocalAsset(manifest, files);
      return {
        ok: true,
        data: created,
        summary: `创建本地资产 ${created.uri}`,
      };
    } catch (err) {
      return { ok: false, error: `创建本地资产失败: ${String(err)}` };
    }
  }

  if ((command === "studio_health" || command === "health") && host.getEnvironmentStatus) {
    const base = executeAgentBridgeCommand(command, params, host);
    if (!base.ok) return base;
    const refresh =
      params.refresh === true || params.refresh === "1" || params.refresh === "true";
    try {
      const environment = await host.getEnvironmentStatus({ refresh });
      return {
        ok: true,
        data: {
          ...(base.data as Record<string, unknown>),
          environment,
        },
        summary: refresh ? "刷新环境探测与健康状态" : base.summary,
      };
    } catch (err) {
      return {
        ok: true,
        data: {
          ...(base.data as Record<string, unknown>),
          environmentError: String(err),
        },
        summary: base.summary,
      };
    }
  }

  if (command === "recording_handoff") {
    host.onRecordingHandoff?.({
      bundleId: typeof params.bundleId === "string" ? params.bundleId : undefined,
      bundleDir: typeof params.bundleDir === "string" ? params.bundleDir : undefined,
      bundlePath: typeof params.bundlePath === "string" ? params.bundlePath : undefined,
      durationSec: typeof params.durationSec === "number" ? params.durationSec : undefined,
    });
    return {
      ok: true,
      data: { received: true, bundleId: params.bundleId ?? null },
      summary: `收到录制完成交接 (${String(params.bundleId ?? "bundle")})`,
    };
  }

  if (command === "recording_import_bundle") {
    if (!host.importRecordingBundle) {
      return { ok: false, error: "当前宿主未启用录制包导入能力（需运行在 Pie AICut 桌面端）" };
    }
    const bundlePath = typeof params.bundlePath === "string" ? params.bundlePath.trim() : "";
    if (!bundlePath) {
      return { ok: false, error: "recording_import_bundle 需要必填参数 bundlePath" };
    }
    try {
      const data = await host.importRecordingBundle({
        bundlePath,
        openInStudio: params.openInStudio !== false,
        autoZoom: params.autoZoom !== false,
        autoKeystrokeBadges: params.autoKeystrokeBadges !== false,
        aspect: params.aspect === "9:16" ? "9:16" : params.aspect === "16:9" ? "16:9" : undefined,
      });
      return {
        ok: true,
        data,
        summary: `导入录制包并生成粗剪工程 (${bundlePath})`,
      };
    } catch (err) {
      return { ok: false, error: `导入录制包失败: ${String(err)}` };
    }
  }

  // External hosts render on a worker. Their synchronous renderAt/getCollisionCount are stubs.
  if (command === "qc_check" && host.getProject().meta.safeArea && host.getAspectMode() === "9:16" && host.inspectLayoutAsync) {
    const timeSec = typeof params.timeSec === "number" && Number.isFinite(params.timeSec)
      ? params.timeSec : host.getCurrentTimeSec();
    try {
      const project = host.getProject();
      const frame = await host.inspectLayoutAsync(timeSec, { aspect: "9:16" });
      return qcResult(project, host.getCollisionCount(), frame);
    } catch (err) {
      return { ok: false, error: `安全区检查失败: ${String(err)}` };
    }
  }

  if (command === "layout_dump") {
    if (!host.inspectLayoutAsync && !host.inspectLayout) {
      return { ok: false, error: "引擎尚未就绪，无法导出空间布局" };
    }
    const timeSec =
      typeof params.timeSec === "number" && Number.isFinite(params.timeSec)
        ? params.timeSec
        : host.getCurrentTimeSec();
    const aspect = params.aspect === "9:16" || params.aspect === "16:9" ? params.aspect : undefined;
    const width =
      typeof params.width === "number" && Number.isFinite(params.width)
        ? Math.max(320, Math.min(1920, Math.round(params.width)))
        : 1920;
    try {
      const rawLayout = host.inspectLayoutAsync
        ? await host.inspectLayoutAsync(timeSec, { aspect, width })
        : host.inspectLayout!(timeSec, { aspect, width });
      const pending = host.getPendingCodeApprovals?.() ?? [];
      const data =
        pending.length > 0 && rawLayout && typeof rawLayout === "object"
          ? {
              ...(rawLayout as Record<string, unknown>),
              pendingCodeApprovals: pending.map((p) => ({
                uri: p.uri,
                name: p.name,
                entryName: p.entryName,
                entrySha256: p.entrySha256,
                trustStatus: p.trustStatus,
              })),
            }
          : rawLayout;
      return {
        ok: true,
        data,
        summary: `L0 空间布局分析 @ ${timeSec.toFixed(1)}s`,
      };
    } catch (err) {
      return { ok: false, error: `空间布局检查失败: ${String(err)}` };
    }
  }

  return executeAgentBridgeCommand(command, params, host);
}

export interface TimelineAudioIssue {
  sceneId?: string;
  severity: "info" | "warn";
  code: string;
  message: string;
}

export function buildFallbackTimelineAudioQc(
  project: MappieProject,
  startSec?: number,
  endSec?: number,
) {
  const tl = computeProjectTimeline(project);
  const w0 = Math.max(0, startSec ?? 0);
  const w1 = Math.min(tl.totalDurationSec, endSec ?? tl.totalDurationSec);
  const issues: TimelineAudioIssue[] = [];
  const voiceSummary: Array<{
    sceneId: string;
    startSec: number;
    durationSec: number;
    file: string | null;
    captionCount: number;
    maxCaptionEndSec: number;
  }> = [];

  for (const ts of tl.scenes) {
    if (ts.endSec <= w0 || ts.startSec >= w1) continue;
    const maxCapEnd = ts.scene.voice.captions.reduce((m, c) => Math.max(m, c.end), 0);
    voiceSummary.push({
      sceneId: ts.scene.id,
      startSec: Number(ts.voiceStartSec.toFixed(3)),
      durationSec: Number(ts.scene.voice.durationSec.toFixed(3)),
      file: ts.scene.voice.file ?? null,
      captionCount: ts.scene.voice.captions.length,
      maxCaptionEndSec: Number(maxCapEnd.toFixed(3)),
    });
    if (!ts.scene.voice.file) {
      issues.push({
        sceneId: ts.scene.id,
        severity: "info",
        code: "voice_file_unbound",
        message: `场次 ${ts.scene.id} 尚未绑定旁白音频文件（仅字幕文本预览态）`,
      });
    }
    if (maxCapEnd > ts.scene.voice.durationSec + 0.35) {
      issues.push({
        sceneId: ts.scene.id,
        severity: "warn",
        code: "caption_exceeds_voice",
        message: `场次 ${ts.scene.id} 字幕末尾 (${maxCapEnd.toFixed(2)}s) 超出旁白时长 (${ts.scene.voice.durationSec.toFixed(2)}s)`,
      });
    }
  }

  const polyphones = scanProjectPolyphones(project);
  return {
    window: { startSec: Number(w0.toFixed(3)), endSec: Number(w1.toFixed(3)) },
    totalDurationSec: Number(tl.totalDurationSec.toFixed(3)),
    hasBgm: Boolean(project.audio?.bgm?.file),
    bgmFile: project.audio?.bgm?.file ?? null,
    targetLufs: project.audio?.targetLufs ?? -14,
    voiceSummary,
    trackMetrics: [],
    timelineIssues: issues,
    polyphoneCount: polyphones.length,
    polyphones: polyphones.slice(0, 20),
  };
}
