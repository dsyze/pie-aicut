import {
  collectProjectSfxCues,
  anchorContextFor,
  resolveTimeAnchor,
  type MappieProject,
  type ProjectTimeline,
  type TimeAnchor,
  type TimedScene,
} from "@mappie/schema";
import {
  Film,
  KeyRound,
  Magnet,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  RotateCcw,
  Route as RouteIcon,
  Sparkles,
  VolumeX,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { AudioTrackMutes, DecodedWaveform } from "../editor/audio-preview";
import type { SelectionState } from "../editor/types";
import { useI18n } from "../i18n";
import { SceneWaveformCanvas } from "./AudioWaveformCanvas";

interface MultiTrackTimelineProps {
  project: MappieProject;
  timeline: ProjectTimeline;
  activeTimedScene: TimedScene;
  currentTime: number;
  playing: boolean;
  aspectMode: "16:9" | "9:16";
  snapToCaptions: boolean;
  selection: SelectionState;
  audioMutes: AudioTrackMutes;
  waveformRev: number;
  getWaveform: (file: string | undefined) => DecodedWaveform | null;
  onToggleAudioMute: (track: keyof AudioTrackMutes) => void;
  onTogglePlay: () => void;
  onScrub: (tSec: number) => void;
  onToggleSnap: () => void;
  onAddKeyframe: () => void;
  onResetPortraitCamera: (sceneId: string) => void;
  onSelectSelection: (sel: SelectionState) => void;
  onBindToKeyword: (keyword: string) => void;
  getRegionName: (regionId: string) => string;
}

function formatTimecode(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${s.toFixed(2).padStart(5, "0")}`;
}

export function MultiTrackTimeline(props: MultiTrackTimelineProps) {
  const { t } = useI18n();
  const [timelineZoom, setTimelineZoom] = useState(1);
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);

  const ts = props.activeTimedScene;
  const scene = ts.scene;
  const sceneDur = Math.max(0.5, ts.durationSec);
  const anchorCtx = anchorContextFor(props.project, ts);
  const anchorSec = (a: TimeAnchor) => resolveTimeAnchor(a, sceneDur, scene.voice.captions, scene.leadSec, anchorCtx).sec;
  const localSec = Math.max(0, Math.min(sceneDur, props.currentTime - ts.startSec));
  const playheadPct = (localSec / sceneDur) * 100;

  const isPortraitTrack =
    props.aspectMode === "9:16" && Boolean(scene.camera916 && scene.camera916.length > 0);
  const activeCameraTrack = isPortraitTrack ? scene.camera916! : scene.camera;
  const hasSelectedBindable =
    props.selection.kind === "route" || props.selection.kind === "territory";

  const showMapLanes =
    props.project.map.enabled !== false ||
    scene.territoryChanges.length > 0 ||
    scene.routeEvents.length > 0;
  const hasBgm = Boolean(props.project.audio?.bgm?.file);
  const sceneSfxCues = useMemo(
    () => collectProjectSfxCues(props.project).filter((c) => c.sceneId === scene.id),
    [props.project, scene.id],
  );
  const voiceWf = useMemo(
    () => props.getWaveform(scene.voice.file),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scene.voice.file, props.waveformRev, props.getWaveform],
  );
  const bgmWf = useMemo(
    () => props.getWaveform(props.project.audio?.bgm?.file),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.project.audio?.bgm?.file, props.waveformRev, props.getWaveform],
  );
  const bgmDur = bgmWf?.durationSec && bgmWf.durationSec > 0 ? bgmWf.durationSec : Math.max(0.1, props.timeline.totalDurationSec);
  const bgmSlice: [number, number] = [
    Math.max(0, Math.min(1, (ts.startSec % bgmDur) / bgmDur)),
    Math.max(0.01, Math.min(1, ((ts.startSec % bgmDur) + sceneDur) / bgmDur)),
  ];

  const seekFromClientX = (clientX: number) => {
    const el = rulerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    props.onScrub(ts.startSec + frac * sceneDur);
  };

  return (
    <footer className="flex h-64 shrink-0 flex-col border-t border-white/10 bg-[#121821]">
      {/* Transport Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-white/10 px-3 text-xs">
        <div className="flex items-center gap-2.5">
          <button
            onClick={props.onTogglePlay}
            title={t("播放 / 暂停 (Space)", "Play / Pause (Space)")}
            className="flex h-6 w-6 items-center justify-center rounded bg-[#3f9a8c] text-[#0b1218] hover:bg-[#52b8a8]"
          >
            {props.playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <span className="font-mono text-[#f4efe6]">
            {formatTimecode(props.currentTime)} / {formatTimecode(props.timeline.totalDurationSec)}
          </span>
          <span className="rounded bg-[#1d2735] px-1.5 py-0.5 font-mono text-[10px] text-[#e8c87a]">
            {scene.id} ({localSec.toFixed(1)}s / {sceneDur.toFixed(1)}s)
          </span>

          {props.aspectMode === "9:16" && (
            <div className="flex items-center gap-1 rounded border border-[#e8c87a]/40 bg-[#e8c87a]/10 px-1.5 py-0.5 text-[10px] text-[#e8c87a]">
              <span>
                {isPortraitTrack
                  ? t("9:16 独立运镜", "9:16 Custom Camera")
                  : t("9:16 跟随横屏（打帧即覆盖）", "9:16 Follows 16:9 (K to override)")}
              </span>
              {isPortraitTrack && (
                <button
                  onClick={() => props.onResetPortraitCamera(scene.id)}
                  title={t("删除 9:16 独立运镜并跟随 16:9", "Reset 9:16 camera to follow 16:9")}
                  className="ml-1 rounded bg-white/10 p-0.5 hover:bg-white/20"
                >
                  <RotateCcw className="h-2.5 w-2.5" />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <button
            onClick={props.onToggleSnap}
            title={t("开启后点击字幕块可直接将所选路线/变色绑定到字幕关键词", "Click any caption block to bind selected route/territory to its keyword")}
            className={`flex items-center gap-1 rounded border px-2 py-0.5 transition ${
              props.snapToCaptions
                ? "border-[#3f9a8c]/60 bg-[#3f9a8c]/15 text-[#86d0c2]"
                : "border-white/10 text-[#94a3b8] hover:text-white"
            }`}
          >
            <Magnet className="h-3 w-3" /> {t("吸附字幕关键词", "Snap Captions")}
          </button>

          <button
            onClick={props.onAddKeyframe}
            className="flex items-center gap-1 rounded bg-[#e8c87a]/15 px-2 py-0.5 font-semibold text-[#e8c87a] hover:bg-[#e8c87a]/25"
          >
            <KeyRound className="h-3 w-3" /> {t("+ 关键帧 (K)", "+ Keyframe (K)")}
          </button>

          <div className="flex items-center gap-1 rounded border border-white/10 bg-[#0c1117] px-1.5 py-0.5">
            <button
              onClick={() => setTimelineZoom((z) => Math.max(1, Number((z / 1.5).toFixed(2))))}
              className="text-[#94a3b8] hover:text-white"
            >
              <ZoomOut className="h-3 w-3" />
            </button>
            <span className="w-8 text-center font-mono text-[10px] text-[#cbd5e1]">{timelineZoom.toFixed(1)}x</span>
            <button
              onClick={() => setTimelineZoom((z) => Math.min(4, Number((z * 1.5).toFixed(2))))}
              className="text-[#94a3b8] hover:text-white"
            >
              <ZoomIn className="h-3 w-3" />
            </button>
          </div>

          <span className="hidden items-center gap-1 font-mono text-[#94a3b8] xl:flex">
            <Film className="h-3 w-3" /> {props.project.meta.fps}fps
          </span>
          <span className="hidden items-center gap-1 font-mono text-[#94a3b8] xl:flex">
            <RouteIcon className="h-3 w-3" /> {props.project.routes.length}线
          </span>
        </div>
      </div>

      {/* Global Scene Strip */}
      <div className="flex h-6 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-white/10 bg-[#0c1117] px-3">
        {props.timeline.scenes.map((item) => {
          const pctW = (item.durationSec / Math.max(1, props.timeline.totalDurationSec)) * 100;
          const active = item.scene.id === scene.id;
          return (
            <button
              key={item.scene.id}
              onClick={() => props.onScrub(item.startSec + item.scene.leadSec)}
              style={{ width: `${Math.max(2.2, pctW)}%` }}
              className={`h-4 shrink-0 truncate rounded px-1 font-mono text-[9px] transition ${
                active ? "bg-[#3f9a8c] font-bold text-[#0b1218]" : "bg-[#1b2533] text-[#94a3b8] hover:bg-[#263447]"
              }`}
            >
              {item.scene.id}
            </button>
          );
        })}
      </div>

      {/* Scrollable Synchronized Active-Scene Multi-Track Lanes */}
      <div className="relative flex-1 overflow-x-auto overflow-y-auto bg-[#0d121a] px-3 py-1.5">
        <div
          ref={rulerRef}
          style={{ width: `${timelineZoom * 100}%` }}
          onMouseDown={(e) => {
            scrubbingRef.current = true;
            seekFromClientX(e.clientX);
          }}
          onMouseMove={(e) => {
            if (scrubbingRef.current) seekFromClientX(e.clientX);
          }}
          onMouseUp={() => {
            scrubbingRef.current = false;
          }}
          onMouseLeave={() => {
            scrubbingRef.current = false;
          }}
          className="relative flex min-h-full min-w-full cursor-ew-resize flex-col gap-1.5 select-none"
        >
          {/* Unified Vertical Playhead */}
          <div
            style={{ left: `${playheadPct}%` }}
            className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-[#f43f5e]"
          >
            <div className="absolute -top-1 -left-1.5 h-2.5 w-3.5 rounded-sm bg-[#f43f5e]" />
          </div>

          {/* Lane 1: Camera Keyframes (Map) or Video/Motion Clips (Canvas) */}
          {showMapLanes ? (
            <>
              <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
                <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-[#e8c87a]">
                  {isPortraitTrack ? t("🎥 竖屏帧", "🎥 9:16 Cam") : t("🎥 镜头轨", "🎥 Camera")}
                </span>
                <div className="relative h-full flex-1">
                  <div className="absolute top-1/2 right-0 left-0 h-0.5 -translate-y-1/2 bg-[#e8c87a]/25" />
                  {activeCameraTrack.map((kf, idx) => {
                    const tSec = anchorSec(kf.at);
                    const leftPct = Math.max(0, Math.min(100, (tSec / sceneDur) * 100));
                    const isSel =
                      props.selection.kind === "keyframe" &&
                      props.selection.sceneId === scene.id &&
                      props.selection.index === idx;
                    return (
                      <button
                        key={idx}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onSelectSelection({
                            kind: "keyframe",
                            sceneId: scene.id,
                            index: idx,
                            aspect: props.aspectMode,
                          });
                          props.onScrub(ts.startSec + tSec);
                        }}
                        style={{ left: `${leftPct}%` }}
                        title={`镜头关键帧 #${idx + 1} (${tSec.toFixed(2)}s · ${Math.round(kf.widthKm)}km)`}
                        className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border transition ${
                          isSel
                            ? "scale-125 border-white bg-[#7de2d1]"
                            : "border-[#0b1218] bg-[#e8c87a] hover:scale-125"
                        }`}
                      />
                    );
                  })}
                </div>
              </div>

              {/* Lane 2: Territory Changes */}
              <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
                <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-[#86d0c2]">
                  {t("🗺️ 疆域轨", "🗺️ Region")}
                </span>
                <div className="relative h-full flex-1">
                  {scene.territoryChanges.map((tc, idx) => {
                    const tSec = anchorSec(tc.at);
                    const leftPct = Math.max(0, Math.min(96, (tSec / sceneDur) * 100));
                    const fill = props.project.factions[tc.toFaction]?.fill ?? "#3f9a8c";
                    const isSel =
                      props.selection.kind === "territory" &&
                      props.selection.sceneId === scene.id &&
                      props.selection.index === idx;
                    return (
                      <button
                        key={`${tc.regionId}-${idx}`}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onSelectSelection({ kind: "territory", sceneId: scene.id, index: idx });
                          props.onScrub(ts.startSec + tSec);
                        }}
                        style={{ left: `${leftPct}%`, borderColor: fill }}
                        className={`absolute top-1/2 flex h-4 -translate-y-1/2 items-center gap-1 rounded border px-1.5 text-[9px] font-semibold transition ${
                          isSel ? "bg-[#e8c87a] text-[#0b1218]" : "bg-[#1a2433] text-white hover:bg-[#243247]"
                        }`}
                      >
                        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: fill }} />
                        <span>{props.getRegionName(tc.regionId)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Lane 3: Route Animations */}
              <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
                <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-[#fca5a5]">
                  {t("➡️ 路线轨", "➡️ Route")}
                </span>
                <div className="relative h-full flex-1">
                  {scene.routeEvents.map((ev) => {
                    const tFrom = anchorSec(ev.from);
                    const tTo = anchorSec(ev.to);
                    const leftPct = Math.max(0, Math.min(98, (tFrom / sceneDur) * 100));
                    const widthPct = Math.max(3, Math.min(100 - leftPct, ((tTo - tFrom) / sceneDur) * 100));
                    const route = props.project.routes.find((r) => r.id === ev.routeId);
                    const fill = (route && props.project.factions[route.faction]?.fill) ?? "#d96b38";
                    const isSel = props.selection.kind === "route" && props.selection.routeId === ev.routeId;
                    return (
                      <button
                        key={ev.routeId}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onSelectSelection({ kind: "route", routeId: ev.routeId });
                          props.onScrub(ts.startSec + tFrom);
                        }}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%`, backgroundColor: `${fill}44`, borderColor: fill }}
                        className={`absolute top-1/2 h-4 -translate-y-1/2 truncate rounded border px-1.5 text-left font-mono text-[9px] text-white ${
                          isSel ? "ring-1 ring-[#e8c87a]" : ""
                        }`}
                      >
                        {ev.routeId}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Media Track (videoClips + imageClips) for non-map studio projects */}
              <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
                <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-[#a8c7fa]">
                  {t("🎬 素材轨", "🎬 Media")}
                </span>
                <div className="relative h-full flex-1">
                  {(scene.videoClips ?? []).map((vc) => {
                    const tFrom = anchorSec(vc.from);
                    const tTo = anchorSec(vc.to);
                    const leftPct = Math.max(0, Math.min(98, (tFrom / sceneDur) * 100));
                    const widthPct = Math.max(2, Math.min(100 - leftPct, ((tTo - tFrom) / sceneDur) * 100));
                    return (
                      <div
                        key={vc.id}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        title={`${vc.id} · ${vc.file} (${vc.layout})`}
                        className="absolute top-1/2 flex h-4 -translate-y-1/2 items-center overflow-hidden rounded border border-[#3f9a8c]/70 bg-[#3f9a8c]/25 px-1.5 font-mono text-[9px] text-[#c2f0e6]"
                      >
                        <span className="truncate">{vc.file.split(/[\\/]/).pop()}</span>
                      </div>
                    );
                  })}
                  {(scene.imageClips ?? []).map((ic) => {
                    const tFrom = anchorSec(ic.from);
                    const tTo = anchorSec(ic.to);
                    const leftPct = Math.max(0, Math.min(98, (tFrom / sceneDur) * 100));
                    const widthPct = Math.max(2, Math.min(100 - leftPct, ((tTo - tFrom) / sceneDur) * 100));
                    return (
                      <div
                        key={ic.id}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        title={`${ic.id} · ${ic.file} (${ic.fit})`}
                        className="absolute top-1/2 flex h-4 -translate-y-1/2 items-center overflow-hidden rounded border border-[#a8c7fa]/70 bg-[#a8c7fa]/25 px-1.5 font-mono text-[9px] text-[#e0edff]"
                      >
                        <span className="truncate">{ic.file.split(/[\\/]/).pop()}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Motion Cards Track */}
              <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
                <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-[#e8c87a]">
                  {t("🧩 动效轨", "🧩 Motion")}
                </span>
                <div className="relative h-full flex-1">
                  {(scene.motionCards ?? []).map((mc) => {
                    const tFrom = anchorSec(mc.from);
                    const tTo = anchorSec(mc.to);
                    const leftPct = Math.max(0, Math.min(98, (tFrom / sceneDur) * 100));
                    const widthPct = Math.max(2, Math.min(100 - leftPct, ((tTo - tFrom) / sceneDur) * 100));
                    return (
                      <div
                        key={mc.id}
                        style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        title={`${mc.template}: ${mc.title}`}
                        className="absolute top-1/2 flex h-4 -translate-y-1/2 items-center overflow-hidden rounded border border-[#e8c87a]/65 bg-[#e8c87a]/20 px-1.5 font-mono text-[9px] text-[#fbe6a2]"
                      >
                        <span className="truncate">{mc.template}</span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* 3D Scene Lane */}
          {(scene.scene3dClips?.length ?? 0) > 0 && (
            <div className="relative flex h-6 items-center rounded bg-[#141626] px-2">
              <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-violet-300">
                {t("🧊 3D 轨", "🧊 3D")}
              </span>
              <div className="relative h-full flex-1">
                {scene.scene3dClips!.map((s3) => {
                  const tFrom = anchorSec(s3.from);
                  const tTo = anchorSec(s3.to);
                  const leftPct = Math.max(0, Math.min(98, (tFrom / sceneDur) * 100));
                  const widthPct = Math.max(2, Math.min(100 - leftPct, ((tTo - tFrom) / sceneDur) * 100));
                  const isSel = props.selection.kind === "scene3d" && props.selection.clipId === s3.id;
                  const label = s3.title || s3.modelFile?.split(/[\\/]/).pop() || s3.script?.replace(/^builtin:\/\//, "") || s3.id;
                  return (
                    <button
                      key={s3.id}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onSelectSelection({ kind: "scene3d", sceneId: scene.id, clipId: s3.id });
                        const local = props.currentTime - ts.startSec;
                        if (local < tFrom || local >= tTo) props.onScrub(ts.startSec + (tFrom + tTo) / 2);
                      }}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={`${s3.id} · ${label} (${s3.studio})`}
                      className={`absolute top-1/2 flex h-4 -translate-y-1/2 items-center overflow-hidden rounded border px-1.5 font-mono text-[9px] ${
                        isSel
                          ? "border-white bg-violet-400/55 text-white"
                          : "border-violet-400/70 bg-violet-500/25 text-violet-100 hover:border-white"
                      }`}
                    >
                      <span className="truncate">{label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Text Lane */}
          {(scene.textClips?.length ?? 0) > 0 && (
            <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
              <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-[#a8c7fa]">
                {t("🔤 文字轨", "🔤 Text")}
              </span>
              <div className="relative h-full flex-1">
                {scene.textClips!.map((tc) => {
                  const tFrom = anchorSec(tc.from);
                  const tTo = anchorSec(tc.to);
                  const leftPct = Math.max(0, Math.min(98, (tFrom / sceneDur) * 100));
                  const widthPct = Math.max(2, Math.min(100 - leftPct, ((tTo - tFrom) / sceneDur) * 100));
                  const isSel = props.selection.kind === "text" && props.selection.textId === tc.id;
                  return (
                    <button
                      key={tc.id}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onSelectSelection({ kind: "text", sceneId: scene.id, textId: tc.id });
                        const local = props.currentTime - ts.startSec;
                        if (local < tFrom || local >= tTo) props.onScrub(ts.startSec + (tFrom + tTo) / 2);
                      }}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={tc.text}
                      className={`absolute top-1/2 flex h-4 -translate-y-1/2 items-center overflow-hidden rounded border px-1.5 text-[9px] ${
                        isSel
                          ? "border-white bg-[#a8c7fa]/60 text-white"
                          : "border-[#a8c7fa]/70 bg-[#a8c7fa]/25 text-[#e0edff] hover:border-white"
                      }`}
                    >
                      <span className="truncate">{tc.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Captions Lane */}
          <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
            <span className="pointer-events-none z-10 w-20 shrink-0 text-[10px] font-semibold text-[#cbd5e1]">
              {t("💬 字幕轨", "💬 Captions")}
            </span>
            <div className="relative h-full flex-1">
              {scene.voice.captions.map((cue, idx) => {
                const absLocalStart = scene.leadSec + cue.start;
                const cueDur = Math.max(0.2, cue.end - cue.start);
                const leftPct = Math.max(0, Math.min(98, (absLocalStart / sceneDur) * 100));
                const widthPct = Math.max(2, Math.min(100 - leftPct, (cueDur / sceneDur) * 100));
                return (
                  <button
                    key={idx}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onScrub(ts.startSec + absLocalStart);
                      if (props.snapToCaptions && hasSelectedBindable) {
                        props.onBindToKeyword(cue.text.slice(0, 6));
                      }
                    }}
                    title={
                      props.snapToCaptions && hasSelectedBindable
                        ? `点击绑定已选动画到此句：「${cue.text}」`
                        : cue.text
                    }
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    className="absolute top-1/2 flex h-4 -translate-y-1/2 items-center overflow-hidden rounded border border-white/15 bg-[#1f2937] px-1 text-left text-[9px] text-[#e7e2d8] hover:border-[#3f9a8c]"
                  >
                    <span className="truncate">{cue.text}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Voice Audio Waveform Lane */}
          <div className="relative flex h-8 items-center rounded bg-[#141c27] px-2">
            <button
              type="button"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                props.onToggleAudioMute("voice");
              }}
              title={props.audioMutes.voice ? t("取消静音人声轨", "Unmute Voice") : t("静音人声轨", "Mute Voice")}
              className={`z-10 flex w-20 shrink-0 items-center gap-1 text-left text-[10px] font-semibold transition ${
                props.audioMutes.voice ? "text-[#64748b] line-through" : "text-[#81c995] hover:text-[#a8e6b8]"
              }`}
            >
              {props.audioMutes.voice ? <MicOff className="h-3 w-3 shrink-0" /> : <Mic className="h-3 w-3 shrink-0" />}
              <span>{t("人声轨", "Voice")}</span>
            </button>
            <div className="relative h-full flex-1 py-0.5">
              {scene.voice.file ? (
                <div
                  style={{
                    left: `${Math.max(0, Math.min(98, (scene.leadSec / sceneDur) * 100))}%`,
                    width: `${Math.max(2, Math.min(100, (scene.voice.durationSec / sceneDur) * 100))}%`,
                  }}
                  title={`${scene.voice.file} (${scene.voice.durationSec.toFixed(2)}s)`}
                  className={`relative h-full overflow-hidden rounded border ${
                    props.audioMutes.voice
                      ? "border-white/10 bg-white/[0.04]"
                      : "border-[#81c995]/50 bg-[#81c995]/10"
                  }`}
                >
                  <SceneWaveformCanvas
                    peaks={voiceWf?.peaks ?? null}
                    color="rgba(129, 201, 149, 0.85)"
                    muted={props.audioMutes.voice}
                    fallbackDensity={0.55}
                  />
                  <span className="pointer-events-none absolute top-0.5 left-1.5 rounded bg-[#0d121a]/75 px-1 font-mono text-[8.5px] text-[#c7f2d2]">
                    {scene.voice.file.split(/[\\/]/).pop()}
                  </span>
                </div>
              ) : (
                <span className="flex h-full items-center text-[10px] text-[#64748b]">
                  {t("无独立配音文件", "No voice file")}
                </span>
              )}
            </div>
          </div>

          {/* BGM Audio Waveform Lane */}
          {hasBgm && (
            <div className="relative flex h-7 items-center rounded bg-[#141c27] px-2">
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggleAudioMute("bgm");
                }}
                title={props.audioMutes.bgm ? t("取消静音 BGM 轨", "Unmute BGM") : t("静音 BGM 轨", "Mute BGM")}
                className={`z-10 flex w-20 shrink-0 items-center gap-1 text-left text-[10px] font-semibold transition ${
                  props.audioMutes.bgm ? "text-[#64748b] line-through" : "text-[#c58af9] hover:text-[#dfb8ff]"
                }`}
              >
                {props.audioMutes.bgm ? <VolumeX className="h-3 w-3 shrink-0" /> : <Music className="h-3 w-3 shrink-0" />}
                <span>BGM</span>
              </button>
              <div className="relative h-full flex-1 py-0.5">
                <div
                  title={props.project.audio?.bgm?.file}
                  className={`relative h-full w-full overflow-hidden rounded border ${
                    props.audioMutes.bgm
                      ? "border-white/10 bg-white/[0.04]"
                      : "border-[#c58af9]/45 bg-[#c58af9]/10"
                  }`}
                >
                  <SceneWaveformCanvas
                    peaks={bgmWf?.peaks ?? null}
                    slice={bgmSlice}
                    color="rgba(197, 138, 249, 0.8)"
                    muted={props.audioMutes.bgm}
                    fallbackDensity={0.4}
                  />
                  <span className="pointer-events-none absolute top-0.5 left-1.5 rounded bg-[#0d121a]/75 px-1 font-mono text-[8.5px] text-[#e9d5ff]">
                    {props.project.audio?.bgm?.file.split(/[\\/]/).pop()}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* SFX Cues Lane */}
          {sceneSfxCues.length > 0 && (
            <div className="relative flex h-6 items-center rounded bg-[#141c27] px-2">
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  props.onToggleAudioMute("sfx");
                }}
                title={props.audioMutes.sfx ? t("取消静音音效轨", "Unmute SFX") : t("静音音效轨", "Mute SFX")}
                className={`z-10 flex w-20 shrink-0 items-center gap-1 text-left text-[10px] font-semibold transition ${
                  props.audioMutes.sfx ? "text-[#64748b] line-through" : "text-[#fdd663] hover:text-[#ffe79c]"
                }`}
              >
                <Sparkles className="h-3 w-3 shrink-0" />
                <span>{t("音效轨", "SFX")}</span>
              </button>
              <div className="relative h-full flex-1">
                {sceneSfxCues.map((cue) => {
                  const localCueSec = Math.max(0, cue.timeSec - ts.startSec);
                  const leftPct = Math.max(0, Math.min(96, (localCueSec / sceneDur) * 100));
                  return (
                    <button
                      key={cue.id}
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onScrub(cue.timeSec);
                      }}
                      style={{ left: `${leftPct}%` }}
                      title={`${cue.sfx} @ ${localCueSec.toFixed(2)}s (${cue.origin})`}
                      className={`absolute top-1/2 flex h-4 -translate-y-1/2 items-center rounded border px-1.5 font-mono text-[9px] transition ${
                        props.audioMutes.sfx
                          ? "border-white/10 bg-white/5 text-[#64748b]"
                          : "border-[#fdd663]/60 bg-[#fdd663]/20 text-[#ffe899] hover:bg-[#fdd663]/35"
                      }`}
                    >
                      {cue.sfx}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </footer>
  );
}
