import { z } from "zod";
import type { MappieProject } from "./index.js";
import { computeProjectTimeline, resolveSceneAnchorSec } from "./timing.js";
import { safeAreaMetaFields } from "./safe-area.js";

export const TimeRefV2Schema = z.union([
  z.object({ absSec: z.number().min(0) }),
  z.object({
    afterClip: z.string().min(1),
    overlapSec: z.number().min(-60).max(60).default(0),
  }),
  z.object({
    captionKeyword: z.string().min(1),
    offsetSec: z.number().default(0),
  }),
]);
export type TimeRefV2 = z.infer<typeof TimeRefV2Schema>;

export const TransitionV2Schema = z.object({
  type: z.enum(["cut", "crossfade", "wipe-left"]).default("crossfade"),
  durationSec: z.number().min(0).max(5).default(0.4),
});
export type TransitionV2 = z.infer<typeof TransitionV2Schema>;

export const ClipV2Schema = z.object({
  id: z.string().min(1),
  layerKind: z.enum(["map", "video", "scene3d", "image", "text", "motion-card", "audio-voice", "audio-bgm"]),
  start: TimeRefV2Schema,
  end: TimeRefV2Schema.optional(),
  durationSec: z.number().positive().optional(),
  transitionIn: TransitionV2Schema.optional(),
  transitionOut: TransitionV2Schema.optional(),
  props: z.record(z.string(), z.unknown()).default({}),
});
export type ClipV2 = z.infer<typeof ClipV2Schema>;

export const TrackV2Schema = z.object({
  id: z.string().min(1),
  kind: z.enum(["visual", "overlay", "audio-voice", "audio-bgm"]),
  name: z.string().min(1),
  locked: z.boolean().default(false),
  muted: z.boolean().default(false),
  clips: z.array(ClipV2Schema).default([]),
});
export type TrackV2 = z.infer<typeof TrackV2Schema>;

export const StudioProjectV2Schema = z.object({
  schemaVersion: z.literal(2),
  meta: z.object({
    ...safeAreaMetaFields,
    id: z.string().min(1),
    title: z.string().min(1),
    fps: z.number().int().min(15).max(120).default(30),
    aspect: z.enum(["16:9", "9:16", "4:3", "3:4"]).default("16:9"),
    resolution: z.tuple([z.number().int().positive(), z.number().int().positive()]).default([1920, 1080]),
    sourceSchemaVersion: z.number().int().optional(),
  }),
  tracks: z.array(TrackV2Schema).default([]),
});
export type StudioProjectV2 = z.infer<typeof StudioProjectV2Schema>;

export interface ResolvedClipV2 {
  trackId: string;
  trackKind: TrackV2["kind"];
  clip: ClipV2;
  startSec: number;
  endSec: number;
  durationSec: number;
}

/**
 * Pure DAG topological timeline evaluator for Schema v2.
 * Resolves `absSec`, `captionKeyword`, and `afterClip` dependency chains safely with cycle detection.
 */
export function evaluateTimelineV2(projectV2: StudioProjectV2): {
  totalDurationSec: number;
  clips: ResolvedClipV2[];
  warnings: string[];
} {
  const warnings: string[] = [];
  const allEntries: Array<{ track: TrackV2; clip: ClipV2 }> = [];
  const clipById = new Map<string, { track: TrackV2; clip: ClipV2 }>();

  for (const track of projectV2.tracks) {
    for (const clip of track.clips) {
      allEntries.push({ track, clip });
      clipById.set(clip.id, { track, clip });
    }
  }

  // First extract global caption index from audio-voice tracks (using best-effort start hints)
  const captionCues: Array<{ text: string; absStartSec: number }> = [];
  for (const track of projectV2.tracks) {
    if (track.kind !== "audio-voice") continue;
    for (const clip of track.clips) {
      const hintStart =
        "absSec" in clip.start
          ? clip.start.absSec
          : typeof clip.props.absStartHint === "number"
            ? clip.props.absStartHint
            : 0;
      const cues = clip.props.captions;
      if (Array.isArray(cues)) {
        for (const c of cues) {
          if (c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string") {
            const cueStart = typeof (c as { start?: unknown }).start === "number" ? (c as { start: number }).start : 0;
            captionCues.push({
              text: (c as { text: string }).text,
              absStartSec: Math.max(0, hintStart + cueStart),
            });
          }
        }
      }
    }
  }

  const resolvedMap = new Map<string, ResolvedClipV2>();
  const visiting = new Set<string>();

  const resolveRef = (ref: TimeRefV2): number => {
    if ("absSec" in ref) return Math.max(0, ref.absSec);
    if ("captionKeyword" in ref) {
      const hit = captionCues.find((c) => c.text.includes(ref.captionKeyword));
      if (!hit) {
        warnings.push(`captionKeyword "${ref.captionKeyword}" not found; defaulted to 0s`);
        return Math.max(0, ref.offsetSec ?? 0);
      }
      return Math.max(0, hit.absStartSec + (ref.offsetSec ?? 0));
    }
    const prev = resolveClip(ref.afterClip);
    if (!prev) {
      warnings.push(`afterClip "${ref.afterClip}" not found or cyclic; defaulted to 0s`);
      return 0;
    }
    return Math.max(0, prev.endSec - (ref.overlapSec ?? 0));
  };

  const resolveClip = (clipId: string): ResolvedClipV2 | null => {
    const cached = resolvedMap.get(clipId);
    if (cached) return cached;
    if (visiting.has(clipId)) {
      warnings.push(`Cyclic clip dependency detected at "${clipId}"`);
      return null;
    }
    const entry = clipById.get(clipId);
    if (!entry) return null;

    visiting.add(clipId);
    const startSec = resolveRef(entry.clip.start);
    let endSec = startSec + (entry.clip.durationSec ?? 5.0);
    if (entry.clip.end) {
      endSec = Math.max(startSec + 0.05, resolveRef(entry.clip.end));
    }
    visiting.delete(clipId);

    const resolved: ResolvedClipV2 = {
      trackId: entry.track.id,
      trackKind: entry.track.kind,
      clip: entry.clip,
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      durationSec: Number((endSec - startSec).toFixed(3)),
    };
    resolvedMap.set(clipId, resolved);
    return resolved;
  };

  const resolvedList: ResolvedClipV2[] = [];
  let maxEnd = 0;
  for (const { clip } of allEntries) {
    const r = resolveClip(clip.id);
    if (r) {
      resolvedList.push(r);
      if (r.endSec > maxEnd) maxEnd = r.endSec;
    }
  }

  return {
    totalDurationSec: Number(maxEnd.toFixed(3)),
    clips: resolvedList,
    warnings,
  };
}

/**
 * Lossless upcaster from `schemaVersion: 1` (`MappieProject`) to multi-track `StudioProjectV2`.
 */
export function upcastV1ToV2(v1: MappieProject): StudioProjectV2 {
  const tl = computeProjectTimeline(v1);
  const mapClips: ClipV2[] = [];
  const videoClips: ClipV2[] = [];
  const motionClips: ClipV2[] = [];
  const pipClips: ClipV2[] = [];
  const voiceClips: ClipV2[] = [];

  for (const ts of tl.scenes) {
    const s = ts.scene;
    mapClips.push({
      id: `map_${s.id}`,
      layerKind: "map",
      start: { absSec: Number(ts.startSec.toFixed(3)) },
      durationSec: Number(ts.durationSec.toFixed(3)),
      props: {
        sceneId: s.id,
        title: s.title,
        yearLabel: s.yearLabel,
        dateLabel: s.dateLabel,
        camera: s.camera,
        camera916: s.camera916,
        visiblePlaces: s.visiblePlaces,
        territoryChanges: s.territoryChanges,
        routeEvents: s.routeEvents,
      },
    } as ClipV2);

    voiceClips.push({
      id: `vo_${s.id}`,
      layerKind: "audio-voice",
      start: { absSec: Number(ts.voiceStartSec.toFixed(3)) },
      durationSec: Number(s.voice.durationSec.toFixed(3)),
      props: {
        sceneId: s.id,
        file: s.voice.file,
        absStartHint: Number(ts.voiceStartSec.toFixed(3)),
        narration: s.voice.narration,
        captions: s.voice.captions,
      },
    });

    for (const mc of s.motionCards ?? []) {
      const f = resolveSceneAnchorSec(v1, ts, mc.from);
      const t = resolveSceneAnchorSec(v1, ts, mc.to);
      const dur = Math.max(0.1, t - f);
      motionClips.push({
        id: `mc_${s.id}_${mc.id}`,
        layerKind: "motion-card",
        start: { absSec: Number((ts.startSec + f).toFixed(3)) },
        durationSec: Number(dur.toFixed(3)),
        props: {
          template: mc.template,
          title: mc.title,
          subtitle: mc.subtitle,
          body: mc.body,
          kicker: mc.kicker,
          footnote: mc.footnote,
          unit: mc.unit,
          columns: mc.columns,
          target: mc.target,
          targetRadius: mc.targetRadius,
          listStyle: mc.listStyle,
          points: mc.points,
          penShape: mc.penShape,
          icon: mc.icon,
          items: mc.items,
          anchor: mc.anchor,
          scale: mc.scale,
          accentColor: mc.accentColor,
          backdropDim: mc.backdropDim,
        },
      });
    }

    for (const vc of s.videoClips ?? []) {
      const f = resolveSceneAnchorSec(v1, ts, vc.from);
      const t = resolveSceneAnchorSec(v1, ts, vc.to);
      const dur = Math.max(0.1, t - f);
      videoClips.push({
        id: `vid_${s.id}_${vc.id}`,
        layerKind: "video",
        start: { absSec: Number((ts.startSec + f).toFixed(3)) },
        durationSec: Number(dur.toFixed(3)),
        props: {
          file: vc.file,
          caption: vc.caption,
          layout: vc.layout,
          rect: vc.rect,
          fit: vc.fit,
          sourceRotate: vc.sourceRotate,
          backdrop: vc.backdrop,
          zoomTracks: vc.zoomTracks,
          cursorTrack: vc.cursorTrack,
          trimInSec: vc.trimInSec,
          playbackRate: vc.playbackRate,
          volume: vc.volume,
          muted: vc.muted,
          fadeSec: vc.fadeSec,
          opacity: vc.opacity,
          zIndex: vc.zIndex,
          enter: vc.enter,
          exit: vc.exit,
          motion: vc.motion,
          keyframes: vc.keyframes,
          mask: vc.mask,
          radius: vc.radius,
          shadow: vc.shadow,
          borderColor: vc.borderColor,
          borderWidth: vc.borderWidth,
          blurPx: vc.blurPx,
          brightness: vc.brightness,
          contrast: vc.contrast,
          saturate: vc.saturate,
        },
      });
    }

    for (const { id, from, to, ...props } of s.textClips ?? []) {
      const f = resolveSceneAnchorSec(v1, ts, from);
      const t = resolveSceneAnchorSec(v1, ts, to);
      pipClips.push({
        id: `txt_${s.id}_${id}`,
        layerKind: "text",
        start: { absSec: Number((ts.startSec + f).toFixed(3)) },
        durationSec: Number(Math.max(0.1, t - f).toFixed(3)),
        props,
      });
    }

    for (const s3 of s.scene3dClips ?? []) {
      const f = resolveSceneAnchorSec(v1, ts, s3.from);
      const t = resolveSceneAnchorSec(v1, ts, s3.to);
      const dur = Math.max(0.1, t - f);
      pipClips.push({
        id: `s3d_${s.id}_${s3.id}`,
        layerKind: "scene3d",
        start: { absSec: Number((ts.startSec + f).toFixed(3)) },
        durationSec: Number(dur.toFixed(3)),
        props: {
          title: s3.title,
          script: s3.script,
          modelFile: s3.modelFile,
          studio: s3.studio,
          background: s3.background,
          post: s3.post,
          fov: s3.fov,
          renderScale: s3.renderScale,
          params: s3.params,
          layout: s3.layout,
          rect: s3.rect,
          fit: s3.fit,
          fadeSec: s3.fadeSec,
          opacity: s3.opacity,
          zIndex: s3.zIndex,
          enter: s3.enter,
          exit: s3.exit,
          motion: s3.motion,
          keyframes: s3.keyframes,
          mask: s3.mask,
          radius: s3.radius,
          shadow: s3.shadow,
          borderColor: s3.borderColor,
          borderWidth: s3.borderWidth,
          blurPx: s3.blurPx,
          brightness: s3.brightness,
          contrast: s3.contrast,
          saturate: s3.saturate,
        },
      });
    }

    for (const ic of s.imageClips ?? []) {
      const f = resolveSceneAnchorSec(v1, ts, ic.from);
      const t = resolveSceneAnchorSec(v1, ts, ic.to);
      const dur = Math.max(0.1, t - f);
      pipClips.push({
        id: `img_${s.id}_${ic.id}`,
        layerKind: "image",
        start: { absSec: Number((ts.startSec + f).toFixed(3)) },
        durationSec: Number(dur.toFixed(3)),
        props: {
          file: ic.file,
          caption: ic.caption,
          layout: ic.layout,
          rect: ic.rect,
          fit: ic.fit,
          fadeSec: ic.fadeSec,
          opacity: ic.opacity,
          zIndex: ic.zIndex,
          enter: ic.enter,
          exit: ic.exit,
          motion: ic.motion,
          keyframes: ic.keyframes,
          mask: ic.mask,
          radius: ic.radius,
          shadow: ic.shadow,
          borderColor: ic.borderColor,
          borderWidth: ic.borderWidth,
          blurPx: ic.blurPx,
          brightness: ic.brightness,
          contrast: ic.contrast,
          saturate: ic.saturate,
        },
      });
    }

    for (const pip of s.pip ?? []) {
      const f = resolveSceneAnchorSec(v1, ts, pip.from);
      const t = resolveSceneAnchorSec(v1, ts, pip.to);
      const dur = Math.max(0.1, t - f);
      pipClips.push({
        id: `pip_${s.id}_${pip.mediaId}`,
        layerKind: "image",
        start: { absSec: Number((ts.startSec + f).toFixed(3)) },
        durationSec: Number(dur.toFixed(3)),
        props: {
          mediaId: pip.mediaId,
          position: pip.position,
        },
      });
    }
  }

  const tracks: TrackV2[] = [
    { id: "t_map", kind: "visual", name: "主地理底图轨", locked: false, muted: false, clips: mapClips },
    { id: "t_video", kind: "overlay", name: "实拍 / UE 视频轨", locked: false, muted: false, clips: videoClips },
    { id: "t_gfx", kind: "overlay", name: "科普动效卡片轨", locked: false, muted: false, clips: motionClips },
    { id: "t_pip", kind: "overlay", name: "老照片画中画轨", locked: false, muted: false, clips: pipClips },
    { id: "t_vo", kind: "audio-voice", name: "主旁白与字幕轨", locked: false, muted: false, clips: voiceClips },
  ];

  if (v1.audio.bgm) {
    tracks.push({
      id: "t_bgm",
      kind: "audio-bgm",
      name: "自适应避让 BGM 轨",
      locked: false,
      muted: false,
      clips: [
        {
          id: "bgm_main",
          layerKind: "audio-bgm",
          start: { absSec: 0 },
          durationSec: Math.max(0.1, Number(tl.totalDurationSec.toFixed(3))),
          props: {
            file: v1.audio.bgm.file,
            loop: v1.audio.bgm.loop,
            duckGain: v1.audio.bgm.duckGain,
            openGain: v1.audio.bgm.openGain,
            targetLufs: v1.audio.targetLufs,
          },
        },
      ],
    });
  }

  return StudioProjectV2Schema.parse({
    schemaVersion: 2,
    meta: {
      id: v1.meta.id,
      title: v1.meta.title,
      fps: v1.meta.fps,
      aspect: v1.meta.aspect,
      resolution: v1.meta.resolution,
      safeArea: v1.meta.safeArea,
      maxCaptionCharsPerLine: v1.meta.maxCaptionCharsPerLine,
      sourceSchemaVersion: 1,
    },
    tracks,
  });
}
