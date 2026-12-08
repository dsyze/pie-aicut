import type { CaptionCue, MappieProject, Scene, TimeAnchor } from "./index.js";
import { getSfxById, SFX_VARIANT_COUNT } from "./sfx.js";

export interface AnchorResolution {
  sec: number;
  matched: boolean;
}

/**
 * Resolve a TimeAnchor into scene-local seconds (within [0, sceneDurationSec]).
 * Keyword anchors match the first caption cue containing the keyword substring.
 */
export function resolveTimeAnchor(
  anchor: TimeAnchor,
  sceneDurationSec: number,
  captions: readonly CaptionCue[],
  voiceLeadSec = 0,
): AnchorResolution {
  const clamp = (v: number) => Math.max(0, Math.min(sceneDurationSec, v));

  if ("sec" in anchor) {
    return { sec: clamp(anchor.sec), matched: true };
  }
  if ("pct" in anchor) {
    return { sec: clamp(anchor.pct * sceneDurationSec), matched: true };
  }
  const cue = captions.find((c) => c.text.includes(anchor.keyword));
  if (cue) {
    const offset = anchor.offsetSec ?? 0;
    return { sec: clamp(voiceLeadSec + cue.start + offset), matched: true };
  }
  return { sec: clamp(voiceLeadSec), matched: false };
}

export interface TimedScene {
  scene: Scene;
  index: number;
  startSec: number;
  durationSec: number;
  endSec: number;
  voiceStartSec: number;
  voiceEndSec: number;
}

export interface ProjectTimeline {
  fps: number;
  totalDurationSec: number;
  totalFrames: number;
  scenes: TimedScene[];
}

export function computeProjectTimeline(project: MappieProject): ProjectTimeline {
  const fps = project.meta.fps;
  const scenes: TimedScene[] = [];
  let cursor = 0;

  for (let i = 0; i < project.scenes.length; i++) {
    const scene = project.scenes[i]!;
    const durationSec = scene.leadSec + scene.voice.durationSec + scene.tailSec;
    const voiceStartSec = cursor + scene.leadSec;
    const voiceEndSec = voiceStartSec + scene.voice.durationSec;
    scenes.push({
      scene,
      index: i,
      startSec: cursor,
      durationSec,
      endSec: cursor + durationSec,
      voiceStartSec,
      voiceEndSec,
    });
    cursor += durationSec;
  }

  return {
    fps,
    totalDurationSec: cursor,
    totalFrames: Math.max(1, Math.round(cursor * fps)),
    scenes,
  };
}

export function findSceneAtTime(timeline: ProjectTimeline, timeSec: number): TimedScene {
  const t = Math.max(0, timeSec);
  for (let i = timeline.scenes.length - 1; i >= 0; i--) {
    const s = timeline.scenes[i]!;
    if (t >= s.startSec) {
      return s;
    }
  }
  return timeline.scenes[0]!;
}

export interface ResolvedSfxCue {
  id: string;
  sceneId: string;
  /** Built-in SFX preset ID or external file path */
  sfx: string;
  /** True when `sfx` matches a built-in deterministic DSP preset */
  builtin: boolean;
  /** Absolute trigger time on the project timeline (seconds) */
  timeSec: number;
  /** Expected duration (seconds) */
  durationSec: number;
  /** Relative gain (0..2) */
  volume: number;
  /** Optional pitch multiplier for built-in DSP sounds */
  pitch: number;
  /** Built-in DSP variant index (0..SFX_VARIANT_COUNT-1); repeated presets rotate automatically. */
  variant: number;
  origin: "event" | "motion-card" | "icon-sticker" | "video-clip" | "image-clip" | "transition";
}

/**
 * Collect and time-resolve every SFX cue in a project:
 *  - Explicit `scene.sfxEvents` (supports sec, pct, and caption keyword anchors)
 *  - Declarative `motionCard.sfx` (aligned to card `from`)
 *  - Declarative `iconSticker.sfx` (aligned to sticker `from`)
 *  - Declarative `scene.transitionOut.sfx` (centered on scene boundary, matching transition duration)
 */
export function collectProjectSfxCues(project: MappieProject): ResolvedSfxCue[] {
  const tl = computeProjectTimeline(project);
  const cues: ResolvedSfxCue[] = [];

  for (let i = 0; i < tl.scenes.length; i++) {
    const ts = tl.scenes[i]!;
    const sc = ts.scene;
    const captions = sc.voice.captions;

    // 1. Explicit scene SFX events
    for (const ev of sc.sfxEvents ?? []) {
      const localSec = resolveTimeAnchor(ev.at, ts.durationSec, captions, sc.leadSec).sec;
      const preset = getSfxById(ev.sfx);
      cues.push({
        id: `sfx:${sc.id}:${ev.id}`,
        sceneId: sc.id,
        sfx: preset ? preset.id : ev.sfx,
        builtin: Boolean(preset),
        timeSec: Math.max(0, ts.startSec + localSec),
        durationSec: ev.durationSec ?? preset?.durationSec ?? 0.5,
        volume: ev.volume ?? preset?.defaultVolume ?? 0.55,
        pitch: ev.pitch ?? 1.0,
        variant: ev.variant !== undefined ? ev.variant - 1 : -1,
        origin: "event",
      });
    }

    // 2. Motion card entrance SFX
    for (const mc of sc.motionCards ?? []) {
      if (!mc.sfx) continue;
      const localSec = resolveTimeAnchor(mc.from, ts.durationSec, captions, sc.leadSec).sec;
      const preset = getSfxById(mc.sfx);
      cues.push({
        id: `sfx:${sc.id}:card:${mc.id}`,
        sceneId: sc.id,
        sfx: preset ? preset.id : mc.sfx,
        builtin: Boolean(preset),
        timeSec: Math.max(0, ts.startSec + localSec),
        durationSec: preset?.durationSec ?? 0.35,
        volume: mc.sfxVolume ?? preset?.defaultVolume ?? 0.55,
        pitch: 1.0,
        variant: -1,
        origin: "motion-card",
      });
    }

    // 3. Icon sticker entrance SFX
    for (const st of sc.iconStickers ?? []) {
      if (!st.sfx) continue;
      const localSec = resolveTimeAnchor(st.from, ts.durationSec, captions, sc.leadSec).sec;
      const preset = getSfxById(st.sfx);
      cues.push({
        id: `sfx:${sc.id}:sticker:${st.id}`,
        sceneId: sc.id,
        sfx: preset ? preset.id : st.sfx,
        builtin: Boolean(preset),
        timeSec: Math.max(0, ts.startSec + localSec),
        durationSec: preset?.durationSec ?? 0.25,
        volume: st.sfxVolume ?? preset?.defaultVolume ?? 0.55,
        pitch: 1.0,
        variant: -1,
        origin: "icon-sticker",
      });
    }

    // 3b. Video & Image clip entrance SFX
    for (const vc of sc.videoClips ?? []) {
      if (!vc.sfx) continue;
      const localSec = resolveTimeAnchor(vc.from, ts.durationSec, captions, sc.leadSec).sec;
      const preset = getSfxById(vc.sfx);
      cues.push({
        id: `sfx:${sc.id}:video:${vc.id}`,
        sceneId: sc.id,
        sfx: preset ? preset.id : vc.sfx,
        builtin: Boolean(preset),
        timeSec: Math.max(0, ts.startSec + localSec),
        durationSec: preset?.durationSec ?? 0.3,
        volume: vc.sfxVolume ?? preset?.defaultVolume ?? 0.55,
        pitch: 1.0,
        variant: -1,
        origin: "video-clip",
      });
    }
    for (const ic of sc.imageClips ?? []) {
      if (!ic.sfx) continue;
      const localSec = resolveTimeAnchor(ic.from, ts.durationSec, captions, sc.leadSec).sec;
      const preset = getSfxById(ic.sfx);
      cues.push({
        id: `sfx:${sc.id}:image:${ic.id}`,
        sceneId: sc.id,
        sfx: preset ? preset.id : ic.sfx,
        builtin: Boolean(preset),
        timeSec: Math.max(0, ts.startSec + localSec),
        durationSec: preset?.durationSec ?? 0.3,
        volume: ic.sfxVolume ?? preset?.defaultVolume ?? 0.55,
        pitch: 1.0,
        variant: -1,
        origin: "image-clip",
      });
    }

    // 4. Scene transition SFX (aligned to transitionOut window before scene end)
    if (sc.transitionOut?.sfx && i < tl.scenes.length - 1) {
      const preset = getSfxById(sc.transitionOut.sfx);
      const transDur = sc.transitionOut.durationSec ?? 0.5;
      const dur = preset ? Math.max(0.15, Math.min(2.0, transDur)) : transDur;
      // Start slightly before the scene boundary so the whoosh/impact peaks right on the cut
      const triggerSec = Math.max(0, ts.endSec - dur * 0.55);
      cues.push({
        id: `sfx:${sc.id}:transition`,
        sceneId: sc.id,
        sfx: preset ? preset.id : sc.transitionOut.sfx,
        builtin: Boolean(preset),
        timeSec: triggerSec,
        durationSec: dur,
        volume: sc.transitionOut.sfxVolume ?? preset?.defaultVolume ?? 0.58,
        pitch: 1.0,
        variant: -1,
        origin: "transition",
      });
    }
  }

  cues.sort((a, b) => a.timeSec - b.timeSec || a.id.localeCompare(b.id));

  // Auto-rotate variants of repeated built-in presets in timeline order (explicit variants win)
  const useCount = new Map<string, number>();
  for (const cue of cues) {
    if (!cue.builtin) {
      cue.variant = 0;
      continue;
    }
    const k = useCount.get(cue.sfx) ?? 0;
    useCount.set(cue.sfx, k + 1);
    if (cue.variant < 0) cue.variant = k % SFX_VARIANT_COUNT;
  }
  return cues;
}
