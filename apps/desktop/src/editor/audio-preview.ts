import { MAX_PREVIEW_VOLUME, releasePreviewMediaGain, setPreviewMediaGain } from "@mappie/engine";
import {
  findSceneAtTime,
  resolveSceneAnchorSec,
  type MappieProject,
  type ProjectTimeline,
} from "@mappie/schema";

export const AUDIO_TRACKS = ["video", "voice", "bgm", "sfx"] as const;
export type AudioTrack = (typeof AUDIO_TRACKS)[number];
export type AudioTrackMutes = Record<AudioTrack, boolean>;
export type AvailableAudioTracks = Record<AudioTrack, boolean>;
export type AudioTrackVolumes = Record<AudioTrack, number>;

export const DEFAULT_TRACK_VOLUMES: AudioTrackVolumes = { video: 1, voice: 1, bgm: 1, sfx: 1 };
export const NO_TRACK_MUTES: AudioTrackMutes = { video: false, voice: false, bgm: false, sfx: false };

export function availableAudioTracks(project: MappieProject, hasSfx: boolean): AvailableAudioTracks {
  return {
    video: project.scenes.some((scene) =>
      scene.videoClips?.some((clip) => !clip.muted && (clip.volume ?? 1) > 0.001),
    ),
    voice: project.scenes.some((scene) => Boolean(scene.voice.file)),
    bgm: Boolean(project.audio?.bgm?.file),
    sfx: hasSfx,
  };
}

const TRACK_VOLUME_KEY = "pie-aicut:preview-volumes:v1:";

export function loadTrackVolumes(projectId: string): AudioTrackVolumes {
  const volumes = { ...DEFAULT_TRACK_VOLUMES };
  try {
    const saved = JSON.parse(localStorage.getItem(TRACK_VOLUME_KEY + projectId) ?? "{}");
    for (const track of AUDIO_TRACKS) {
      const value = saved?.[track];
      if (Number.isFinite(value) && value >= 0 && value <= MAX_PREVIEW_VOLUME) volumes[track] = value;
    }
  } catch {
    // Storage is optional. Corrupt preferences should never silence a new project.
  }
  return volumes;
}

export function saveTrackVolumes(projectId: string, volumes: AudioTrackVolumes): void {
  try {
    localStorage.setItem(TRACK_VOLUME_KEY + projectId, JSON.stringify(volumes));
  } catch {
    // Keep the in-memory mix if storage is unavailable.
  }
}

export function clampPreviewVolume(volume: number): number {
  return Number.isFinite(volume) ? Math.max(0, Math.min(MAX_PREVIEW_VOLUME, volume)) : 1;
}

/** Local monitor gains only. The project's clip levels and BGM envelope are applied separately. */
export function previewGains(
  master: number,
  volumes: AudioTrackVolumes,
  mutes: AudioTrackMutes,
): AudioTrackVolumes {
  const gains = { ...DEFAULT_TRACK_VOLUMES };
  const masterGain = clampPreviewVolume(master);
  for (const track of AUDIO_TRACKS) {
    gains[track] = mutes[track] ? 0 : masterGain * clampPreviewVolume(volumes[track]);
  }
  return gains;
}

/**
 * Return which track is currently soloed (only that track unmuted among available tracks),
 * or `null` if multiple tracks are active (or fewer than 2 tracks exist).
 */
export function getSoloedAudioTrack(
  current: AudioTrackMutes,
  available: AvailableAudioTracks,
): keyof AudioTrackMutes | null {
  const present = AUDIO_TRACKS.filter((k) => available[k]);
  if (present.length < 2) return null;
  const active = present.filter((k) => !current[k]);
  return active.length === 1 ? active[0]! : null;
}

/**
 * Toggle Solo on `track`: if `track` is already the only unmuted available track,
 * unmute all tracks; otherwise unmute `track` and mute all others.
 */
export function toggleSoloAudioTrack(
  current: AudioTrackMutes,
  track: keyof AudioTrackMutes,
  available: AvailableAudioTracks,
): AudioTrackMutes {
  if (!available[track]) return current;
  if (getSoloedAudioTrack(current, available) === track) return NO_TRACK_MUTES;
  const next = { ...NO_TRACK_MUTES };
  for (const key of AUDIO_TRACKS) next[key] = key !== track && available[key];
  return next;
}

export interface AudioPlaybackSnapshot {
  /** Whether a voice file is actively sounding at this timestamp. */
  voiceActive: boolean;
  /** Whether BGM is actively sounding at this timestamp. */
  bgmActive: boolean;
  /** Instantaneous normalized display level (0..1) from decoded waveform peaks. */
  level: number;
  /** Active voice scene ID, if any. */
  activeVoiceSceneId: string | null;
  /** Computed BGM gain at current time (including ducking & edge fades). */
  bgmGain: number;
}

export type AudioUrlResolver = (file: string) => string;

/**
 * Compute BGM linear gain at `timeSec`, applying intro/outro fades and automatic
 * ducking whenever a scene's voiceover window is active.
 */
export function computeBgmGainAtTime(
  project: MappieProject,
  timeline: ProjectTimeline,
  timeSec: number,
): number {
  const bgm = project.audio?.bgm;
  if (!bgm?.file) return 0;

  const totalDur = Math.max(0.1, timeline.totalDurationSec);
  const fadeSec = Math.max(0, bgm.fadeSec ?? 0.6);
  const openGain = Math.max(0, Math.min(1, bgm.openGain ?? 0.65));
  const duckGain = Math.min(openGain, Math.max(0, bgm.duckGain ?? 0.32));
  const ramp = Math.max(0.01, fadeSec);
  // Match build_bgm_ducking_expr, including overlapping original audio and narration.
  let duckFactor = 0;
  function addWindow(start: number, end: number) {
    if (end <= start) return;
    const s = Math.max(0, start - ramp);
    const e = end + ramp;
    if (timeSec >= s && timeSec < e) {
      duckFactor += Math.min(1, (timeSec - s) / ramp, (e - timeSec) / ramp);
    }
  }
  for (const ts of timeline.scenes) {
    if (timeSec < ts.startSec - ramp) break;
    if (timeSec > ts.endSec + ramp) continue;
    if (ts.scene.voice.file) addWindow(ts.voiceStartSec, ts.voiceStartSec + ts.scene.voice.durationSec);
    for (const vc of ts.scene.videoClips ?? []) {
      if (vc.muted || vc.volume < 0.35) continue;
      addWindow(ts.startSec + resolveSceneAnchorSec(project, ts, vc.from),
        ts.startSec + resolveSceneAnchorSec(project, ts, vc.to));
    }
    if (duckFactor >= 1) break;
  }

  let gain = openGain + (duckGain - openGain) * Math.min(1, duckFactor);
  if (fadeSec > 0.01) {
    const fadeIn = Math.min(1, Math.max(0, timeSec) / fadeSec);
    const fadeOut = Math.min(1, Math.max(0, totalDur - timeSec) / fadeSec);
    gain *= Math.min(fadeIn, fadeOut);
  }
  return Math.max(0, Math.min(1, gain));
}

/**
 * Downsample raw PCM channel data into `bucketCount` normalized peak bars (0..1).
 * Pure function suitable for unit testing.
 */
export function extractWaveformPeaksFromPcm(
  samples: Float32Array,
  bucketCount: number,
): number[] {
  const count = Math.max(1, Math.round(bucketCount));
  if (samples.length === 0) return new Array<number>(count).fill(0);

  const peaks = new Array<number>(count).fill(0);
  const step = samples.length / count;
  let globalMax = 0.001;

  for (let i = 0; i < count; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * step)));
    // Sample stride keeps decoding fast even on 20-minute stereo tracks
    const stride = Math.max(1, Math.floor((end - start) / 128));
    let peak = 0;
    for (let j = start; j < end; j += stride) {
      const a = Math.abs(samples[j]!);
      if (a > peak) peak = a;
    }
    peaks[i] = peak;
    if (peak > globalMax) globalMax = peak;
  }

  // Gentle soft normalization so quiet narration remains visually readable without flattening dynamics
  const norm = Math.max(0.18, globalMax);
  for (let i = 0; i < count; i++) {
    const v = Math.min(1, peaks[i]! / norm);
    peaks[i] = Number(Math.pow(v, 0.85).toFixed(3));
  }
  return peaks;
}

export interface DecodedWaveform {
  peaks: number[];
  durationSec: number;
}

/**
 * Real-time preview audio controller + background waveform peak decoder for Studio playback.
 * Synchronizes `scene.voice.file` and `project.audio.bgm.file` with timeline scrubbing & speed.
 */
export class AudioTrackPreviewPlayer {
  private voicePool = new Map<string, HTMLAudioElement>();
  private bgmAudio: HTMLAudioElement | null = null;
  private bgmUrl = "";
  private waveforms = new Map<string, DecodedWaveform>();
  private pendingUrls = new Set<string>();
  private decodeQueue: Array<{ url: string; buckets: number }> = [];
  private activeDecodes = 0;
  private decodeCtx: AudioContext | null = null;
  private listeners = new Set<() => void>();
  private resolver: AudioUrlResolver = (f) => f;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  private emitChange(): void {
    for (const fn of this.listeners) fn();
  }

  setResolver(resolver: AudioUrlResolver): void {
    this.resolver = resolver;
  }

  resolveUrl(file: string | undefined): string {
    if (!file) return "";
    return this.resolver(file);
  }

  getWaveform(file: string | undefined): DecodedWaveform | null {
    const url = this.resolveUrl(file);
    if (!url) return null;
    return this.waveforms.get(url) ?? null;
  }

  /**
   * Prepare audio elements and kick off throttled background waveform peak extraction
   * for the project's voice tracks & BGM.
   * Pass `forceReload = true` after downloading missing official audio assets so previously
   * 404'd elements reload cleanly and decode their waveforms.
   */
  prepareProject(project: MappieProject, resolver: AudioUrlResolver, forceReload = false): void {
    this.resolver = resolver;
    if (typeof window === "undefined") return;

    const validUrls = new Set<string>();
    for (const sc of project.scenes) {
      if (!sc.voice.file) continue;
      const url = resolver(sc.voice.file);
      if (!url) continue;
      validUrls.add(url);
      if (forceReload) {
        const existing = this.voicePool.get(url);
        if (existing && (existing.error || existing.readyState === 0)) {
          this.teardownAudio(existing);
          this.voicePool.delete(url);
        }
        this.waveforms.delete(url);
      }
      this.enqueueWaveform(url, 64);
    }

    // Evict stale voice elements no longer belonging to the current project
    for (const [url, el] of this.voicePool.entries()) {
      if (!validUrls.has(url)) {
        this.teardownAudio(el);
        this.voicePool.delete(url);
      }
    }

    const bgmFile = project.audio?.bgm?.file;
    const nextBgmUrl = bgmFile ? resolver(bgmFile) : "";
    const shouldRebuildBgm =
      nextBgmUrl !== this.bgmUrl ||
      (forceReload && Boolean(nextBgmUrl) && (!this.bgmAudio || Boolean(this.bgmAudio.error) || this.bgmAudio.readyState === 0));
    if (shouldRebuildBgm) {
      if (this.bgmAudio) {
        this.teardownAudio(this.bgmAudio);
        this.bgmAudio = null;
      }
      this.bgmUrl = nextBgmUrl;
      if (nextBgmUrl) {
        if (forceReload) this.waveforms.delete(nextBgmUrl);
        const el = this.createAudioElement(nextBgmUrl, Boolean(project.audio?.bgm?.loop));
        this.bgmAudio = el;
        this.enqueueWaveform(nextBgmUrl, 220);
      }
    } else if (this.bgmAudio) {
      this.bgmAudio.loop = Boolean(project.audio?.bgm?.loop);
      if (nextBgmUrl) this.enqueueWaveform(nextBgmUrl, 220);
    }
  }

  private createAudioElement(url: string, loop = false): HTMLAudioElement {
    const el = new Audio();
    el.preload = "auto";
    el.crossOrigin = "anonymous";
    el.loop = loop;
    el.src = url;
    return el;
  }

  private teardownAudio(el: HTMLAudioElement): void {
    releasePreviewMediaGain(el);
    try {
      el.pause();
    } catch {
      // ignore
    }
    el.removeAttribute("src");
    try {
      el.load();
    } catch {
      // ignore
    }
  }

  private ensureVoiceElement(url: string): HTMLAudioElement {
    const existing = this.voicePool.get(url);
    if (existing) return existing;
    const el = this.createAudioElement(url, false);
    this.voicePool.set(url, el);
    return el;
  }

  private enqueueWaveform(url: string, buckets: number): void {
    if (!url || this.waveforms.has(url) || this.pendingUrls.has(url)) return;
    this.pendingUrls.add(url);
    this.decodeQueue.push({ url, buckets });
    this.pumpDecodeQueue();
  }

  private pumpDecodeQueue(): void {
    const MAX_CONCURRENT = 2;
    while (this.activeDecodes < MAX_CONCURRENT && this.decodeQueue.length > 0) {
      const job = this.decodeQueue.shift()!;
      this.activeDecodes++;
      void this.decodeWaveformJob(job.url, job.buckets).finally(() => {
        this.activeDecodes--;
        this.pumpDecodeQueue();
      });
    }
  }

  private async decodeWaveformJob(url: string, buckets: number): Promise<void> {
    try {
      const resp = await fetch(url);
      if (!resp.ok) return;
      const buf = await resp.arrayBuffer();
      if (buf.byteLength < 64) return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!this.decodeCtx) {
        this.decodeCtx = new AudioCtx();
      }
      const decoded = await this.decodeCtx.decodeAudioData(buf.slice(0));
      const ch0 = decoded.getChannelData(0);
      const peaks = extractWaveformPeaksFromPcm(ch0, buckets);
      this.waveforms.set(url, { peaks, durationSec: decoded.duration });
      this.emitChange();
    } catch {
      // Silently ignore unavailable/unreadable local audio files in web preview
    } finally {
      this.pendingUrls.delete(url);
    }
  }

  /**
   * Synchronize live voice & BGM audio elements to `timeSec`.
   * Call every animation frame while playing, and with `playing = false` on pause/stop.
   */
  sync(
    project: MappieProject,
    timeline: ProjectTimeline,
    timeSec: number,
    playing: boolean,
    speedMultiplier: number,
    gains: AudioTrackVolumes,
  ): AudioPlaybackSnapshot {
    const rate = Math.max(0.25, Math.min(4, speedMultiplier || 1));
    const ts = findSceneAtTime(timeline, timeSec);
    const voiceOffset = timeSec - ts.voiceStartSec;
    const voiceDur = ts.scene.voice.durationSec;
    const voiceUrl = ts.scene.voice.file ? this.resolveUrl(ts.scene.voice.file) : "";
    const inVoiceWindow = Boolean(voiceUrl) && voiceOffset >= 0 && voiceOffset < voiceDur - 0.02;

    // Pre-warm current & next scene voice elements for gapless scene cuts
    if (voiceUrl) {
      this.ensureVoiceElement(voiceUrl);
    }
    const nextScene = timeline.scenes[ts.index + 1]?.scene;
    if (nextScene?.voice.file) {
      const nextUrl = this.resolveUrl(nextScene.voice.file);
      if (nextUrl) this.ensureVoiceElement(nextUrl);
    }

    // Pause all non-active voice elements
    for (const [url, el] of this.voicePool.entries()) {
      if (!playing || !inVoiceWindow || url !== voiceUrl) {
        if (!el.paused) {
          try {
            el.pause();
          } catch {
            // ignore
          }
        }
      }
    }

    let voiceActive = false;
    if (playing && inVoiceWindow && voiceUrl) {
      const el = this.ensureVoiceElement(voiceUrl);
      if (Math.abs(el.playbackRate - rate) > 0.01) {
        try {
          el.playbackRate = rate;
        } catch {
          // ignore
        }
      }
      // Keep muted elements on the timeline for seamless live A/B comparisons.
      setPreviewMediaGain(el, gains.voice);
      const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : voiceDur;
      const target = Math.max(0, Math.min(voiceOffset, Math.max(0, dur - 0.02)));
      if (Math.abs(el.currentTime - target) > 0.22) {
        try {
          el.currentTime = target;
        } catch {
          // ignore
        }
      }
      if (el.paused && target < dur - 0.03) {
        void el.play().catch(() => {});
      }
      voiceActive = gains.voice > 0;
    }

    // BGM track synchronization with automatic ducking
    const envelope = computeBgmGainAtTime(project, timeline, timeSec);
    const bgmGain = envelope * gains.bgm;
    let bgmActive = false;
    const bgmCfg = project.audio?.bgm;
    if (this.bgmAudio && bgmCfg?.file) {
      const el = this.bgmAudio;
      if (!playing || envelope <= 0.002) {
        if (!el.paused) {
          try {
            el.pause();
          } catch {
            // ignore
          }
        }
      } else {
        el.loop = Boolean(bgmCfg.loop);
        if (Math.abs(el.playbackRate - rate) > 0.01) {
          try {
            el.playbackRate = rate;
          } catch {
            // ignore
          }
        }
        setPreviewMediaGain(el, bgmGain);
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : Infinity;
        if (bgmCfg.loop || !Number.isFinite(dur) || timeSec < dur - 0.04) {
          const target = Number.isFinite(dur) && bgmCfg.loop ? timeSec % dur : Math.max(0, timeSec);
          if (Math.abs(el.currentTime - target) > 0.28) {
            try {
              el.currentTime = target;
            } catch {
              // ignore
            }
          }
          if (el.paused) {
            void el.play().catch(() => {});
          }
          bgmActive = bgmGain > 0;
        } else if (!el.paused) {
          try {
            el.pause();
          } catch {
            // ignore
          }
        }
      }
    }

    // Compute instantaneous VU meter level from decoded waveform peaks
    let level = 0;
    if (playing) {
      if (voiceActive && voiceUrl) {
        const wf = this.waveforms.get(voiceUrl);
        if (wf && wf.peaks.length > 0) {
          const frac = Math.max(0, Math.min(0.999, voiceOffset / Math.max(0.1, wf.durationSec || voiceDur)));
          level = (wf.peaks[Math.floor(frac * wf.peaks.length)] ?? 0) * gains.voice;
        } else {
          level = 0.45 * gains.voice;
        }
      }
      if (bgmActive && this.bgmUrl) {
        const wf = this.waveforms.get(this.bgmUrl);
        if (wf && wf.peaks.length > 0) {
          const dur = Math.max(0.1, wf.durationSec || timeline.totalDurationSec);
          const frac = ((timeSec % dur) + dur) % dur / dur;
          level = Math.max(level, (wf.peaks[Math.floor(frac * wf.peaks.length)] ?? 0) * bgmGain * 0.85);
        } else {
          level = Math.max(level, bgmGain * 0.35);
        }
      }
    }

    return {
      voiceActive,
      bgmActive,
      level: Math.max(0, Math.min(1, level)),
      activeVoiceSceneId: voiceActive ? ts.scene.id : null,
      bgmGain,
    };
  }

  /** Pre-seek active audio tracks when the user scrubs while paused so resuming is instant. */
  seekPaused(project: MappieProject, timeline: ProjectTimeline, timeSec: number): void {
    const ts = findSceneAtTime(timeline, timeSec);
    const voiceUrl = ts.scene.voice.file ? this.resolveUrl(ts.scene.voice.file) : "";
    if (voiceUrl) {
      const el = this.ensureVoiceElement(voiceUrl);
      const offset = Math.max(0, timeSec - ts.voiceStartSec);
      if (el.readyState >= 1) {
        const dur = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : ts.scene.voice.durationSec;
        try {
          el.currentTime = Math.min(offset, Math.max(0, dur - 0.02));
        } catch {
          // ignore
        }
      }
    }
    if (this.bgmAudio && this.bgmAudio.readyState >= 1 && project.audio?.bgm?.file) {
      const dur = Number.isFinite(this.bgmAudio.duration) && this.bgmAudio.duration > 0 ? this.bgmAudio.duration : Infinity;
      const target = Number.isFinite(dur) && project.audio.bgm.loop ? timeSec % dur : Math.min(timeSec, Math.max(0, dur - 0.02));
      try {
        this.bgmAudio.currentTime = Math.max(0, target);
      } catch {
        // ignore
      }
    }
  }

  pauseAll(): void {
    for (const el of this.voicePool.values()) {
      if (!el.paused) {
        try {
          el.pause();
        } catch {
          // ignore
        }
      }
    }
    if (this.bgmAudio && !this.bgmAudio.paused) {
      try {
        this.bgmAudio.pause();
      } catch {
        // ignore
      }
    }
  }

  dispose(): void {
    for (const el of this.voicePool.values()) {
      this.teardownAudio(el);
    }
    this.voicePool.clear();
    if (this.bgmAudio) {
      this.teardownAudio(this.bgmAudio);
      this.bgmAudio = null;
    }
    this.bgmUrl = "";
    this.decodeQueue = [];
    this.pendingUrls.clear();
    this.listeners.clear();
    if (this.decodeCtx) {
      void this.decodeCtx.close().catch(() => {});
      this.decodeCtx = null;
    }
  }
}
