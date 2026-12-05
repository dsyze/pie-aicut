import type { CaptionCue, MappieProject, Scene, TimeAnchor } from "./index.js";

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
