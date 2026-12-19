import {
  encodePcmToWavBase64,
  synthesizeSfxPcm,
  type GeoJsonFeatureCollection,
  type SouthChinaSeaInsetData,
  type WaterGeoPack,
} from "@mappie/engine";
import {
  buildSpeedAudioSegments,
  collectProjectSfxCues,
  computeProjectTimeline,
  getClipMediaTimeSec,
  MappieProjectSchema,
  resolveSceneAnchorSec,
  type MappieProject,
} from "@mappie/schema";
import { listLocalSfxRecords } from "./asset-manager";
import { resolveAssetStoreUrl } from "./font-loader";
import {
  isTauriRuntime,
  materializeSfxWav,
  readTextFile,
  type AudioMixConfig,
  type AudioSliceTrackDto,
  type BgmSpec,
  type SfxClipSpec,
  type VideoAudioClipSpec,
  type VoiceClipSpec,
} from "../tauri-bridge";

export function resolveProjectLocalPath(file: string, projectFilePath?: string): string {
  const trimmed = file.trim();
  if (!trimmed) return "";
  if (/^([a-zA-Z]:[\\/]|\/|https?:\/\/|blob:|data:|asset:\/\/)/i.test(trimmed)) return trimmed;
  const normProj = projectFilePath ? projectFilePath.replace(/\\/g, "/") : "";
  const baseDir = normProj.includes("/") ? normProj.slice(0, normProj.lastIndexOf("/")) : "";
  if (!baseDir) return trimmed;
  return `${baseDir}/${trimmed.replace(/^\.\//, "")}`;
}

export function normalizeProjectPathKey(path: string | null | undefined): string {
  return (path ?? "").trim().replace(/\\/g, "/");
}

export function hasProjectMediaClips(project: MappieProject): boolean {
  return project.scenes.some(
    (s) =>
      (s.videoClips?.length ?? 0) > 0 ||
      (s.imageClips?.length ?? 0) > 0 ||
      (s.scene3dClips?.length ?? 0) > 0,
  );
}

export function createProjectMediaResolver(opts: {
  projectFilePath?: string;
  mediaBaseUrl?: string;
  bridgeUrl?: string;
  fingerprints?: ReadonlyMap<string, string>;
}): (file: string) => string {
  const { projectFilePath, mediaBaseUrl = "", bridgeUrl, fingerprints } = opts;
  return (file: string): string => {
    const trimmed = file.trim();
    if (!trimmed) return trimmed;
    if (/^asset:\/\//i.test(trimmed)) {
      return resolveAssetStoreUrl(trimmed);
    }
    if (
      /^(https?:|blob:|data:)/i.test(trimmed) ||
      /^\/(examples|geodata|asset-store)\//i.test(trimmed)
    ) {
      return trimmed;
    }
    const isAbs = /^([a-zA-Z]:[\\/]|\/)/.test(trimmed);
    if (!isAbs && mediaBaseUrl && /^(\/|https?:)/i.test(mediaBaseUrl)) {
      return `${mediaBaseUrl.replace(/\/+$/, "")}/${trimmed.replace(/^\.\//, "")}`;
    }
    const diskPath = resolveProjectLocalPath(trimmed, projectFilePath);
    if (!diskPath) return trimmed;
    const bridgeOrigin = isTauriRuntime() ? (bridgeUrl ?? "http://127.0.0.1:17420") : "";
    const fp = fingerprints?.get(diskPath.replace(/\\/g, "/"));
    const vSuffix = fp ? `&v=${encodeURIComponent(fp)}` : "";
    return `${bridgeOrigin}/api/media/file?path=${encodeURIComponent(diskPath)}${vSuffix}`;
  };
}

const materializedSfxWavCache = new Map<string, string>();

export async function materializeBuiltinSfxWav(cue: {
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
    const b64 = encodePcmToWavBase64(pcm);
    const written = await materializeSfxWav(cacheKey, b64);
    materializedSfxWavCache.set(cacheKey, written.filePath);
    return written.filePath;
  } catch (err) {
    console.warn(`[sfx] Failed to materialize builtin SFX "${cue.sfx}":`, err);
    return materializedSfxWavCache.get(cacheKey) ?? "";
  }
}

export function resolveProjectAudioTracks(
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
      const speedContext = {
        clipGlobalStartSec: ts.startSec + tFrom,
        beats: project.audio?.beatGrid?.beats,
      };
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
      gain: project.audio.bgm.openGain,
      bgm: { ...project.audio.bgm, loopBgm: project.audio.bgm.loop },
    });
  }
  return tracks;
}

export async function resolveProjectAudioTracksWithSfx(
  project: MappieProject,
  projectFilePath?: string,
  range?: { startSec: number; endSec: number },
): Promise<AudioSliceTrackDto[]> {
  const tracks = resolveProjectAudioTracks(project, projectFilePath);
  const resolveFile = (f: string) => resolveProjectLocalPath(f, projectFilePath);

  const cues = collectProjectSfxCues(project);
  const filteredCues = range
    ? cues.filter(
        (c) =>
          c.timeSec + Math.max(0.05, c.durationSec) > range.startSec &&
          c.timeSec < range.endSec,
      )
    : cues;
  const hasLocalSfxCue = filteredCues.some(
    (c) => !c.builtin && /^asset:\/\/(local|official|community)\//i.test(c.sfx),
  );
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
        const durationSec = localDur
          ? Math.max(cue.durationSec, localDur)
          : Math.max(cue.durationSec, 2.0);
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

export async function buildExportAudioMixConfig(
  project: MappieProject,
  projectFilePath: string | undefined,
  videoPath: string,
  outPath: string,
  rangeStartSec: number,
  rangeEndSec: number,
  alsoExportNoBgm: boolean,
  // Optional QC sidecar in input order. Keep source ids even when cuts reuse the same file.
  qcTracks?: AudioSliceTrackDto[],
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
        qcTracks?.push({
          id: `voice:${ts.scene.id}`, kind: "voice", file: resolveFile(ts.scene.voice.file),
          startSec: oStart - s0, durationSec: oEnd - oStart,
        });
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
      const speedContext = {
        clipGlobalStartSec: cStart,
        beats: project.audio?.beatGrid?.beats,
      };
      const sourceOffset = getClipMediaTimeSec(vc, oStart - cStart, tTo - tFrom, speedContext);
      qcTracks?.push({
        id: `video:${ts.scene.id}:${vc.id}`, kind: "video", file: resolvedVideo,
        startSec: oStart - s0, durationSec: oEnd - oStart,
      });
      videoAudioClips.push({
        file: resolvedVideo,
        startSec: oStart - s0,
        durationSec: oEnd - oStart,
        sourceOffsetSec: sourceOffset,
        playbackRate: vc.playbackRate ?? 1,
        speedSegments: buildSpeedAudioSegments(
          vc,
          oStart - cStart,
          oEnd - cStart,
          tTo - tFrom,
          speedContext,
        ),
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
      qcTracks?.push({
        id: cue.id, kind: "sfx", file, startSec: Math.max(0, cue.timeSec - s0), durationSec: cue.durationSec,
      });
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
    qcTracks?.push({
      id: "bgm:main", kind: "bgm", file: resolveFile(project.audio.bgm.file),
      startSec: 0, durationSec: dur,
    });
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
    alsoExportNoBgm && bgm ? outPath.replace(/\.mp4$/i, "-nobgm.mp4") : undefined;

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

let waterPackPromise: Promise<WaterGeoPack | null> | null = null;
export function loadAsiaWaterPack(): Promise<WaterGeoPack | null> {
  if (!waterPackPromise) {
    waterPackPromise = fetch("/geodata/asia-water.json")
      .then((r) => (r.ok ? (r.json() as Promise<WaterGeoPack>) : null))
      .catch(() => null);
  }
  return waterPackPromise;
}

let insetPackPromise: Promise<SouthChinaSeaInsetData | null> | null = null;
export function loadSouthChinaSeaInset(): Promise<SouthChinaSeaInsetData | null> {
  if (!insetPackPromise) {
    insetPackPromise = fetch("/geodata/south-china-sea-inset.json")
      .then((r) => (r.ok ? (r.json() as Promise<SouthChinaSeaInsetData>) : null))
      .catch(() => null);
  }
  return insetPackPromise;
}

export async function loadExternalProjectBundle(projectPath: string): Promise<{
  project: MappieProject;
  territoriesGeojson: GeoJsonFeatureCollection | null;
}> {
  const raw = await readTextFile(projectPath);
  const parsed = MappieProjectSchema.parse(JSON.parse(raw));
  let territoriesGeojson: GeoJsonFeatureCollection | null = null;
  if (parsed.map?.enabled !== false) {
    const norm = projectPath.replace(/\\/g, "/");
    const dir = norm.includes("/") ? norm.slice(0, norm.lastIndexOf("/")) : "";
    if (dir) {
      try {
        const geoRaw = await readTextFile(`${dir}/geo/territories.geojson`);
        territoriesGeojson = JSON.parse(geoRaw) as GeoJsonFeatureCollection;
      } catch {
        territoriesGeojson = null;
      }
    }
  }
  return { project: parsed, territoriesGeojson };
}
