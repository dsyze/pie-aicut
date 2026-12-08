import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  collectProjectSfxCues,
  findSceneAtTime,
  type MappieProject,
  type ProjectTimeline,
  type TimedScene,
} from "@mappie/schema";
import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  Flag,
  Focus,
  MessageSquarePlus,
  Mic,
  MicOff,
  Minus,
  Music,
  PanelRightOpen,
  Pause,
  Play,
  Plus,
  Repeat,
  Sparkles,
  SquareDashedMousePointer,
  Volume1,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  getSoloedAudioTrack,
  type AudioTrackMutes,
  type DecodedWaveform,
} from "../editor/audio-preview";
import { formatTimecode, type ReviewNote, type ReviewNoteStatus } from "../editor/review-notes";
import {
  clampTimelineViewport,
  clusterTimelineNotes,
  computeTimelineTicks,
} from "../editor/review-timeline";
import { useI18n } from "../i18n";
import { GlobalBgmWaveformCanvas, GlobalVoiceWaveformCanvas } from "./AudioWaveformCanvas";

interface MinimalReviewTimelineProps {
  project: MappieProject;
  timeline: ProjectTimeline;
  activeTimedScene: TimedScene;
  currentTime: number;
  playing: boolean;
  playbackSpeed: number;
  loopPlayback: boolean;
  notes: ReviewNote[];
  selectedNoteId: string | null;
  isDrawingBox: boolean;
  audioMutes: AudioTrackMutes;
  audioLevel: number;
  masterVolume: number;
  masterMuted: boolean;
  waveformRev: number;
  reviewPanelCollapsed: boolean;
  openNoteCount: number;
  getWaveform: (file: string | undefined) => DecodedWaveform | null;
  onToggleAudioMute: (track: keyof AudioTrackMutes) => void;
  onSoloAudioTrack: (track: keyof AudioTrackMutes) => void;
  onChangeMasterVolume: (vol: number) => void;
  onToggleMasterMute: () => void;
  onTogglePlay: () => void;
  onToggleLoop: () => void;
  onChangeSpeed: (speed: number) => void;
  onScrub: (tSec: number) => void;
  onStepFrame: (deltaFrames: number) => void;
  onOpenComposer: () => void;
  onToggleDrawBox: () => void;
  onSelectNote: (note: ReviewNote) => void;
  onOpenReviewPanel: () => void;
}

const SPEED_OPTIONS = [0.5, 1, 1.5, 2];
const SCENE_TOP_ACCENTS = [
  "bg-[#7baaf7]/70",
  "bg-[#c58af9]/65",
  "bg-[#78d9ec]/65",
  "bg-[#81c995]/65",
] as const;

function pinColorByStatus(status: ReviewNoteStatus): string {
  if (status === "open") return "border-[#fdd663] bg-[#fdd663] text-[#1f1a0d]";
  if (status === "resolved") return "border-[#81c995] bg-[#81c995] text-[#0c2616]";
  return "border-[#8e918f] bg-[#3c4043] text-[#e3e3e3]";
}

function statusDotClass(status: ReviewNoteStatus): string {
  if (status === "open") return "bg-[#fdd663]";
  if (status === "resolved") return "bg-[#81c995]";
  return "bg-[#9aa0a6]";
}

export function MinimalReviewTimeline(props: MinimalReviewTimelineProps) {
  const { t } = useI18n();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const scrollbarRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const panDragRef = useRef<{ startClientX: number; startViewSec: number } | null>(null);

  const [trackWidthPx, setTrackWidthPx] = useState(720);
  const [zoom, setZoom] = useState(1);
  const [viewStartRaw, setViewStartRaw] = useState(0);
  const [hoverInfo, setHoverInfo] = useState<{ pct: number; timeSec: number; sceneLabel: string } | null>(null);
  const [showAudioLanes, setShowAudioLanes] = useState(true);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [openClusterId, setOpenClusterId] = useState<string | null>(null);

  const totalDur = Math.max(0.1, props.timeline.totalDurationSec);

  // Reset zoom & pan when switching projects
  useEffect(() => {
    setZoom(1);
    setViewStartRaw(0);
    setOpenClusterId(null);
  }, [props.project.meta.id]);

  // Measure track pixel width for clustering, ruler ticks & scene label thresholds
  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const update = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 40) setTrackWidthPx(w);
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const viewport = useMemo(
    () => clampTimelineViewport(viewStartRaw, zoom, totalDur),
    [viewStartRaw, zoom, totalDur],
  );
  const { viewStartSec, viewEndSec } = viewport;
  const viewSpan = Math.max(0.05, viewEndSec - viewStartSec);

  // Auto-follow playhead while playing in zoomed-in mode
  useEffect(() => {
    if (!props.playing || viewport.zoom <= 1.01) return;
    if (props.currentTime < viewStartSec || props.currentTime > viewEndSec - viewSpan * 0.08) {
      const targetStart = Math.max(0, props.currentTime - viewSpan * 0.15);
      const next = clampTimelineViewport(targetStart, viewport.zoom, totalDur);
      setViewStartRaw(next.viewStartSec);
    }
  }, [props.playing, props.currentTime, viewport.zoom, viewStartSec, viewEndSec, viewSpan, totalDur]);

  // Close cluster popover on outside click or Escape
  useEffect(() => {
    if (!openClusterId) return;
    const onPointerDown = () => setOpenClusterId(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenClusterId(null);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [openClusterId]);

  const applyZoom = useCallback(
    (nextZoom: number, anchorTimeSec: number) => {
      const clampedZoom = Math.max(1, Math.min(16, nextZoom));
      if (clampedZoom <= 1.01) {
        setZoom(1);
        setViewStartRaw(0);
        return;
      }
      const frac = Math.max(0, Math.min(1, (anchorTimeSec - viewStartSec) / viewSpan));
      const nextSpan = totalDur / clampedZoom;
      const nextStart = anchorTimeSec - frac * nextSpan;
      const next = clampTimelineViewport(nextStart, clampedZoom, totalDur);
      setZoom(next.zoom);
      setViewStartRaw(next.viewStartSec);
    },
    [totalDur, viewSpan, viewStartSec],
  );

  const isSceneFocused = useMemo(() => {
    if (viewport.zoom <= 1.05) return false;
    const scStart = props.activeTimedScene.startSec;
    const scDur = Math.max(0.5, props.activeTimedScene.durationSec);
    return (
      Math.abs(viewStartSec - scStart) < Math.max(0.4, scDur * 0.12) &&
      Math.abs(viewSpan - scDur) < Math.max(0.8, scDur * 0.2)
    );
  }, [props.activeTimedScene.durationSec, props.activeTimedScene.startSec, viewSpan, viewStartSec, viewport.zoom]);

  const toggleFocusScene = useCallback(() => {
    if (isSceneFocused) {
      setZoom(1);
      setViewStartRaw(0);
      return;
    }
    const scDur = Math.max(0.5, props.activeTimedScene.durationSec);
    const targetZoom = Math.max(1, Math.min(16, totalDur / scDur));
    const next = clampTimelineViewport(props.activeTimedScene.startSec, targetZoom, totalDur);
    setZoom(next.zoom);
    setViewStartRaw(next.viewStartSec);
  }, [isSceneFocused, props.activeTimedScene.durationSec, props.activeTimedScene.startSec, totalDur]);

  const voicedSceneCount = useMemo(
    () => props.project.scenes.filter((s) => Boolean(s.voice.file)).length,
    [props.project.scenes],
  );
  const hasBgm = Boolean(props.project.audio?.bgm?.file);
  const sfxCues = useMemo(() => collectProjectSfxCues(props.project), [props.project]);
  const hasAnyAudio = voicedSceneCount > 0 || hasBgm || sfxCues.length > 0;
  const audioLanesExpanded = hasAnyAudio && showAudioLanes;

  const availableTracks = useMemo(
    () => ({
      voice: voicedSceneCount > 0,
      bgm: hasBgm,
      sfx: sfxCues.length > 0,
    }),
    [voicedSceneCount, hasBgm, sfxCues.length],
  );
  const soloedTrack = useMemo(
    () => getSoloedAudioTrack(props.audioMutes, availableTracks),
    [props.audioMutes, availableTracks],
  );

  const localVoiceSec =
    props.currentTime - props.activeTimedScene.startSec - props.activeTimedScene.scene.leadSec;
  const activeCaption =
    props.activeTimedScene.scene.voice.captions.find(
      (c) => localVoiceSec >= c.start - 0.15 && localVoiceSec <= c.end + 0.15,
    )?.text ??
    props.activeTimedScene.scene.voice.narration.slice(0, 48);

  const timeFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const tSec = viewStartSec + pct * viewSpan;
      return { pct: pct * 100, tSec };
    },
    [viewStartSec, viewSpan],
  );

  const rulerTicks = useMemo(
    () => computeTimelineTicks(viewStartSec, viewEndSec, trackWidthPx),
    [viewStartSec, viewEndSec, trackWidthPx],
  );

  const noteClusters = useMemo(
    () => clusterTimelineNotes(props.notes, viewStartSec, viewEndSec, trackWidthPx, 22),
    [props.notes, viewStartSec, viewEndSec, trackWidthPx],
  );

  const playheadVisible =
    props.currentTime >= viewStartSec - 0.01 && props.currentTime <= viewEndSec + 0.01;
  const progressPct = Math.max(
    0,
    Math.min(100, ((props.currentTime - viewStartSec) / viewSpan) * 100),
  );
  const fillWidthPct = props.currentTime <= viewStartSec ? 0 : progressPct;

  const effectiveVolume = props.masterMuted ? 0 : props.masterVolume;
  const VolumeIcon =
    effectiveVolume <= 0.001 ? VolumeX : effectiveVolume < 0.5 ? Volume1 : Volume2;

  return (
    <footer
      data-testid="minimal-review-timeline"
      className="flex shrink-0 flex-col gap-1.5 border-t border-white/[0.08] bg-[#1e1f20] px-5 py-2.5 select-none"
    >
      {/* Row 1: Playback Controls + Loop + Master Volume + Audio Mixer + Scene Context + Zoom / Collapsed Actions */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={props.onTogglePlay}
            title={t("播放 / 暂停 (Space)", "Play / Pause (Space)")}
            className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full bg-[#a8c7fa] text-[#062e6f] transition hover:bg-[#c2d9fc]"
          >
            {props.playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>

          <div className="flex shrink-0 items-center rounded-full bg-[#131314] p-0.5">
            <button
              type="button"
              onClick={() => props.onStepFrame(-1)}
              title={t("上一帧 (←)", "Previous frame (←)")}
              className="flex items-center gap-0.5 rounded-full px-2 py-1 text-[11px] text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> {t("-1帧", "-1f")}
            </button>
            <button
              type="button"
              onClick={() => props.onStepFrame(1)}
              title={t("下一帧 (→)", "Next frame (→)")}
              className="flex items-center gap-0.5 rounded-full px-2 py-1 text-[11px] text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              {t("+1帧", "+1f")} <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <span className="shrink-0 font-mono text-xs font-medium text-[#e3e3e3]">
            {formatTimecode(props.currentTime)}{" "}
            <span className="text-[#8e918f]">/ {formatTimecode(totalDur)}</span>
          </span>

          <div className="flex shrink-0 items-center rounded-full bg-[#131314] p-0.5 text-[11px]">
            {SPEED_OPTIONS.map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => props.onChangeSpeed(sp)}
                className={`rounded-full px-2 py-0.5 font-mono transition ${
                  props.playbackSpeed === sp
                    ? "bg-[#004a77] font-semibold text-[#c2e7ff]"
                    : "text-[#9aa0a6] hover:text-[#e3e3e3]"
                }`}
              >
                {sp}x
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="btn-toggle-loop"
            onClick={props.onToggleLoop}
            title={props.loopPlayback ? t("关闭循环播放", "Disable loop playback") : t("循环播放", "Loop playback")}
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${
              props.loopPlayback
                ? "border-[#a8c7fa]/45 bg-[#004a77]/65 text-[#c2e7ff]"
                : "border-white/[0.06] bg-[#131314] text-[#9aa0a6] hover:text-[#e3e3e3]"
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>

          {/* Master Volume Control */}
          <div
            className="relative flex shrink-0 items-center"
            onMouseEnter={() => setVolumeOpen(true)}
            onMouseLeave={() => setVolumeOpen(false)}
          >
            <div className="flex items-center gap-1 rounded-full border border-white/[0.06] bg-[#131314] px-2 py-0.5 text-[11px]">
              <button
                type="button"
                data-testid="btn-master-mute"
                onClick={props.onToggleMasterMute}
                title={
                  props.masterMuted || props.masterVolume <= 0.001
                    ? t("取消静音", "Unmute master volume")
                    : t(`静音 (${Math.round(props.masterVolume * 100)}%)`, `Mute (${Math.round(props.masterVolume * 100)}%)`)
                }
                className={`flex items-center justify-center rounded-full p-0.5 transition ${
                  props.masterMuted || props.masterVolume <= 0.001
                    ? "text-[#f28b82]"
                    : "text-[#c4c7c5] hover:text-white"
                }`}
              >
                <VolumeIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setVolumeOpen((v) => !v)}
                className="font-mono text-[10px] text-[#9aa0a6] hover:text-[#e3e3e3]"
                title={t("调节总音量", "Adjust master volume")}
              >
                {Math.round(effectiveVolume * 100)}%
              </button>
            </div>

            {volumeOpen && (
              <div
                data-testid="master-volume-popover"
                className="absolute bottom-full left-0 z-30 pb-1.5"
              >
                <div className="flex items-center gap-2 rounded-full border border-white/[0.12] bg-[#282a2c] px-3 py-1.5 shadow-xl">
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    aria-label={t("总音量", "Master volume")}
                    value={effectiveVolume}
                    onChange={(e) => props.onChangeMasterVolume(Number(e.target.value))}
                    className="h-1.5 w-24 cursor-pointer accent-[#a8c7fa]"
                  />
                  <span className="w-8 text-right font-mono text-[10px] text-[#e3e3e3]">
                    {Math.round(effectiveVolume * 100)}%
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Live Audio Track Mixer Pill + VU Meter + Solo */}
          {hasAnyAudio && (
            <div
              data-testid="review-audio-mixer"
              className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.06] bg-[#131314] px-1.5 py-0.5 text-[11px]"
            >
              {/* Tiny 4-bar live audio level indicator */}
              <div
                className="flex h-3.5 items-end gap-[2px] px-1"
                title={t("实时预览音频电平", "Live preview audio level")}
              >
                {[0.25, 0.5, 0.75, 0.95].map((thr, idx) => {
                  const active = props.playing && props.audioLevel >= thr * 0.55;
                  const hPx = 4 + idx * 3;
                  return (
                    <span
                      key={idx}
                      style={{ height: `${hPx}px` }}
                      className={`w-[2.5px] rounded-full transition-colors ${
                        active ? "bg-[#81c995]" : "bg-white/15"
                      }`}
                    />
                  );
                })}
              </div>

              {voicedSceneCount > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.altKey) props.onSoloAudioTrack("voice");
                    else props.onToggleAudioMute("voice");
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    props.onSoloAudioTrack("voice");
                  }}
                  title={t(
                    `点击静音/取消静音人声轨（${voicedSceneCount} 段） · Alt+点击或右键独奏 (Solo)`,
                    `Click to mute/unmute voice (${voicedSceneCount} clips) · Alt+Click or Right-click to Solo`,
                  )}
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                    props.audioMutes.voice
                      ? "text-[#6e7275] line-through hover:text-[#9aa0a6]"
                      : soloedTrack === "voice"
                        ? "bg-[#81c995]/25 text-[#81c995] ring-1 ring-[#81c995]/50"
                        : "bg-[#81c995]/15 text-[#81c995] hover:bg-[#81c995]/25"
                  }`}
                >
                  {props.audioMutes.voice ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                  <span>{t("人声", "Voice")}</span>
                  {soloedTrack === "voice" && (
                    <span className="rounded bg-[#81c995] px-1 text-[9px] font-bold text-[#0c2616]">S</span>
                  )}
                </button>
              )}

              {hasBgm && (
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.altKey) props.onSoloAudioTrack("bgm");
                    else props.onToggleAudioMute("bgm");
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    props.onSoloAudioTrack("bgm");
                  }}
                  title={t(
                    "点击静音/取消静音 BGM 轨 · Alt+点击或右键独奏 (Solo)",
                    "Click to mute/unmute BGM · Alt+Click or Right-click to Solo",
                  )}
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                    props.audioMutes.bgm
                      ? "text-[#6e7275] line-through hover:text-[#9aa0a6]"
                      : soloedTrack === "bgm"
                        ? "bg-[#c58af9]/25 text-[#c58af9] ring-1 ring-[#c58af9]/50"
                        : "bg-[#c58af9]/15 text-[#c58af9] hover:bg-[#c58af9]/25"
                  }`}
                >
                  {props.audioMutes.bgm ? <VolumeX className="h-3 w-3" /> : <Music className="h-3 w-3" />}
                  <span>BGM</span>
                  {soloedTrack === "bgm" && (
                    <span className="rounded bg-[#c58af9] px-1 text-[9px] font-bold text-[#1d0f2b]">S</span>
                  )}
                </button>
              )}

              {sfxCues.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    if (e.altKey) props.onSoloAudioTrack("sfx");
                    else props.onToggleAudioMute("sfx");
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    props.onSoloAudioTrack("sfx");
                  }}
                  title={t(
                    `点击静音/取消静音音效轨（${sfxCues.length} 处） · Alt+点击或右键独奏 (Solo)`,
                    `Click to mute/unmute SFX (${sfxCues.length} cues) · Alt+Click or Right-click to Solo`,
                  )}
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                    props.audioMutes.sfx
                      ? "text-[#6e7275] line-through hover:text-[#9aa0a6]"
                      : soloedTrack === "sfx"
                        ? "bg-[#fdd663]/25 text-[#fdd663] ring-1 ring-[#fdd663]/50"
                        : "bg-[#fdd663]/15 text-[#fdd663] hover:bg-[#fdd663]/25"
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  <span>{t(`音效 ${sfxCues.length}`, `SFX ${sfxCues.length}`)}</span>
                  {soloedTrack === "sfx" && (
                    <span className="rounded bg-[#fdd663] px-1 text-[9px] font-bold text-[#1f1a0d]">S</span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowAudioLanes((v) => !v)}
                title={
                  showAudioLanes
                    ? t("收起音频波形轨", "Hide audio waveform lanes")
                    : t("展开音频波形轨", "Show audio waveform lanes")
                }
                className={`rounded-full p-1 transition ${
                  showAudioLanes
                    ? "bg-white/[0.08] text-[#e3e3e3]"
                    : "text-[#8e918f] hover:text-[#e3e3e3]"
                }`}
              >
                <AudioLines className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Scene & active caption (visible from md+) */}
          <div className="hidden min-w-0 items-center gap-2 border-l border-white/[0.08] pl-3 md:flex">
            <span className="shrink-0 rounded-full bg-[#282a2c] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#a8c7fa]">
              {props.activeTimedScene.scene.id}
              {props.activeTimedScene.scene.title ? ` · ${props.activeTimedScene.scene.title}` : ""}
            </span>
            {activeCaption && (
              <span className="truncate text-xs text-[#9aa0a6]">{activeCaption}</span>
            )}
          </div>
        </div>

        {/* Right: Timeline Zoom Controls + Fallback Review Actions (only when ReviewFeedPanel collapsed) */}
        <div className="flex shrink-0 items-center gap-2">
          <div
            data-testid="timeline-zoom-controls"
            className="flex shrink-0 items-center gap-0.5 rounded-full border border-white/[0.06] bg-[#131314] p-0.5 text-[10px]"
          >
            <button
              type="button"
              onClick={() => applyZoom(viewport.zoom / 1.5, props.currentTime)}
              disabled={viewport.zoom <= 1.01}
              title={t("缩小时间轴", "Zoom out timeline")}
              className="rounded-full p-1 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-white disabled:opacity-35"
            >
              <Minus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => {
                setZoom(1);
                setViewStartRaw(0);
              }}
              title={t("重置时间轴缩放为 100%", "Reset timeline zoom to 100%")}
              className="min-w-[38px] rounded-full px-1.5 py-0.5 text-center font-mono text-[#c4c7c5] hover:bg-[#282a2c] hover:text-white"
            >
              {Math.round(viewport.zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => applyZoom(viewport.zoom * 1.5, props.currentTime)}
              disabled={viewport.zoom >= 15.99}
              title={t("放大时间轴 (Ctrl+滚轮)", "Zoom in timeline (Ctrl+Wheel)")}
              className="rounded-full p-1 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-white disabled:opacity-35"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={toggleFocusScene}
              title={
                isSceneFocused
                  ? t("还原全局时间轴", "Show full timeline")
                  : t("聚焦当前场次", "Focus current scene")
              }
              className={`ml-0.5 flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                isSceneFocused
                  ? "bg-[#004a77] text-[#c2e7ff]"
                  : "text-[#9aa0a6] hover:bg-[#282a2c] hover:text-white"
              }`}
            >
              <Focus className="h-3 w-3" />
              <span className="hidden lg:inline">{t("聚焦本场", "Focus")}</span>
            </button>
          </div>

          {props.reviewPanelCollapsed && (
            <>
              <button
                type="button"
                data-testid="btn-draw-region"
                onClick={props.onToggleDrawBox}
                title={t("在画布上框选具体问题区域 (快捷键 B)", "Draw a red highlight box on the canvas (B)")}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  props.isDrawingBox
                    ? "border-[#f28b82]/60 bg-[#311817] text-[#f28b82]"
                    : "border-white/[0.08] bg-[#282a2c] text-[#e3e3e3] hover:bg-[#333537]"
                }`}
              >
                <SquareDashedMousePointer className="h-3.5 w-3.5" />
                {props.isDrawingBox ? t("拖拽画布中…", "Drag on canvas…") : t("框选 (B)", "Box (B)")}
              </button>

              <button
                type="button"
                data-testid="btn-add-note"
                onClick={props.onOpenComposer}
                title={t("在当前时间写下审片备注 (快捷键 M)", "Add a review note at current time (M)")}
                className="flex items-center gap-1.5 rounded-full bg-[#a8c7fa] px-3.5 py-1.5 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
              >
                <MessageSquarePlus className="h-3.5 w-3.5" />
                {t("写备注 (M)", "Add Note (M)")}
              </button>

              <button
                type="button"
                onClick={props.onOpenReviewPanel}
                title={t("展开审片备注栏", "Open review notes panel")}
                className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#282a2c] px-2.5 py-1.5 text-xs text-[#e3e3e3] transition hover:bg-[#333537]"
              >
                <PanelRightOpen className="h-3.5 w-3.5 text-[#a8c7fa]" />
                {props.openNoteCount > 0 && (
                  <span className="rounded-full bg-[#2b220d] px-1.5 py-0.2 font-mono text-[10px] text-[#fdd663]">
                    {props.openNoteCount}
                  </span>
                )}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Row 2: Synchronized Ruler + Scrubber + Clustered Flags + Audio Lanes */}
      <div className="flex items-stretch gap-2">
        {/* Left lane labels aligned row-by-row with right track container */}
        {audioLanesExpanded && (
          <div className="flex w-14 shrink-0 flex-col gap-1 py-0.5 text-[10px] font-medium text-[#8e918f]">
            <div className="h-3.5" aria-hidden="true" />
            <div className="flex h-7 items-center">{t("画面轨", "Video")}</div>
            {voicedSceneCount > 0 && (
              <div
                className={`flex h-5 items-center gap-1 ${
                  props.audioMutes.voice ? "text-[#5f6368] line-through" : "text-[#81c995]"
                }`}
              >
                <Mic className="h-2.5 w-2.5 shrink-0" />
                <span>{t("人声", "Voice")}</span>
              </div>
            )}
            {hasBgm && (
              <div
                className={`flex h-4 items-center gap-1 ${
                  props.audioMutes.bgm ? "text-[#5f6368] line-through" : "text-[#c58af9]"
                }`}
              >
                <Music className="h-2.5 w-2.5 shrink-0" />
                <span>BGM</span>
              </div>
            )}
            {sfxCues.length > 0 && (
              <div
                className={`flex h-3.5 items-center gap-1 ${
                  props.audioMutes.sfx ? "text-[#5f6368] line-through" : "text-[#fdd663]"
                }`}
              >
                <Sparkles className="h-2.5 w-2.5 shrink-0" />
                <span>{t("音效", "SFX")}</span>
              </div>
            )}
          </div>
        )}

        {/* Unified scrubbable timeline container (Ruler + Video + Audio Lanes share 100% X axis & playhead) */}
        <div
          ref={trackRef}
          onWheel={(e) => {
            const info = timeFromClientX(e.clientX);
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault();
              const factor = e.deltaY < 0 ? 1.25 : 0.8;
              applyZoom(viewport.zoom * factor, info?.tSec ?? props.currentTime);
            } else if (viewport.zoom > 1.01 && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) {
              e.preventDefault();
              const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
              const deltaSec = (deltaPx / Math.max(200, trackWidthPx)) * viewSpan * 0.85;
              const next = clampTimelineViewport(viewStartSec + deltaSec, viewport.zoom, totalDur);
              setViewStartRaw(next.viewStartSec);
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const target = e.target as HTMLElement | null;
            if (target?.closest('[data-timeline-flag="true"], [data-timeline-popover="true"]')) {
              return;
            }
            setOpenClusterId(null);
            scrubbingRef.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
            const info = timeFromClientX(e.clientX);
            if (info) props.onScrub(info.tSec);
          }}
          onPointerMove={(e) => {
            const info = timeFromClientX(e.clientX);
            if (!info) return;
            const hit = findSceneAtTime(props.timeline, info.tSec);
            setHoverInfo({
              pct: info.pct,
              timeSec: info.tSec,
              sceneLabel: hit.scene.title ? `${hit.scene.id} ${hit.scene.title}` : hit.scene.id,
            });
            if (scrubbingRef.current) {
              props.onScrub(info.tSec);
            }
          }}
          onPointerUp={(e) => {
            scrubbingRef.current = false;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerCancel={(e) => {
            scrubbingRef.current = false;
            if (e.currentTarget.hasPointerCapture(e.pointerId)) {
              e.currentTarget.releasePointerCapture(e.pointerId);
            }
          }}
          onPointerLeave={() => {
            if (!scrubbingRef.current) {
              setHoverInfo(null);
            }
          }}
          className="relative flex flex-1 cursor-pointer flex-col gap-1 py-0.5 touch-none"
        >
          {hoverInfo && !openClusterId && (
            <div
              style={{ left: `${Math.max(4, Math.min(96, hoverInfo.pct))}%` }}
              className="pointer-events-none absolute -top-6 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/[0.1] bg-[#282a2c] px-2.5 py-0.5 font-mono text-[10px] text-[#e3e3e3] shadow-lg"
            >
              {formatTimecode(hoverInfo.timeSec)} · {hoverInfo.sceneLabel}
            </div>
          )}

          {/* Time Ruler */}
          <div className="relative h-3.5 w-full overflow-hidden text-[9px] font-mono text-[#7c8086]">
            {rulerTicks.map((tick) => {
              const alignCls =
                tick.pct <= 3
                  ? "translate-x-0 pl-0.5"
                  : tick.pct >= 97
                    ? "-translate-x-full pr-0.5"
                    : "-translate-x-1/2 pl-1";
              return (
                <div
                  key={tick.timeSec}
                  style={{ left: `${tick.pct}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 flex items-end"
                >
                  <span className="h-1.5 w-px bg-white/[0.14]" />
                  <span className={`${alignCls} leading-none`}>{tick.label}</span>
                </div>
              );
            })}
          </div>

          {/* Main Video / Scene Scrubber Track */}
          <div className="relative h-7 w-full rounded-lg border border-white/[0.12] bg-[#0b0c0e]">
            {/* Clipped inner layer for scene blocks & bottom progress bar so -top-2 flags are never clipped */}
            <div className="relative h-full w-full overflow-hidden rounded-[7px]">
              {props.timeline.scenes.map((ts, idx) => {
                const segStart = Math.max(ts.startSec, viewStartSec);
                const segEnd = Math.min(ts.endSec, viewEndSec);
                if (segEnd <= segStart) return null;
                const leftPct = ((segStart - viewStartSec) / viewSpan) * 100;
                const widthPct = Math.max(0.25, ((segEnd - segStart) / viewSpan) * 100);
                const segWidthPx = (widthPct / 100) * trackWidthPx;
                const isCurrent = ts.scene.id === props.activeTimedScene.scene.id;
                const isEven = idx % 2 === 0;
                const showFullLabel = segWidthPx >= 76;
                const showShortId = !showFullLabel && segWidthPx >= 26;
                const topAccent = isCurrent
                  ? "bg-[#a8c7fa] h-[2.5px]"
                  : `${SCENE_TOP_ACCENTS[idx % SCENE_TOP_ACCENTS.length]} h-[1.5px] opacity-75`;

                return (
                  <div
                    key={ts.scene.id}
                    style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                    className="pointer-events-none absolute top-0 bottom-0 px-[1.5px] py-[1px]"
                  >
                    <div
                      className={`relative flex h-full w-full items-center overflow-hidden rounded-[3px] transition-colors ${
                        showFullLabel ? "px-1.5" : "justify-center px-0.5"
                      } ${
                        isCurrent
                          ? "bg-[#193b61]/90 ring-1 ring-inset ring-[#a8c7fa]/80"
                          : isEven
                            ? "bg-[#181c24] ring-1 ring-inset ring-white/[0.06]"
                            : "bg-[#2c3342] ring-1 ring-inset ring-white/[0.11]"
                      }`}
                    >
                      <span className={`absolute top-0 right-0 left-0 ${topAccent}`} />
                      {showFullLabel && (
                        <span
                          className={`truncate font-mono text-[10px] ${
                            isCurrent ? "font-semibold text-[#e8f0fe]" : "font-medium text-[#d2d7e0]"
                          }`}
                        >
                          {ts.scene.title ? `${ts.scene.id} ${ts.scene.title}` : ts.scene.id}
                        </span>
                      )}
                      {showShortId && (
                        <span
                          className={`font-mono text-[8.5px] tracking-tighter ${
                            isCurrent ? "font-bold text-[#e8f0fe]" : "text-[#c4cad4]"
                          }`}
                        >
                          {ts.scene.id}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

              {/* Bottom sleek progress bar so played scenes keep sharp segment borders */}
              {fillWidthPct > 0 && (
                <div
                  style={{ width: `${fillWidthPct}%` }}
                  className="pointer-events-none absolute bottom-0 left-0 z-[2] h-[3px] bg-gradient-to-r from-[#4285f4] via-[#9b72cb] to-[#a8c7fa]"
                />
              )}
            </div>

            {/* Clustered 3-color review flag pins */}
            {noteClusters.map((cluster) => {
              if (cluster.notes.length === 1) {
                const note = cluster.notes[0]!;
                const isSelected = note.id === props.selectedNoteId;
                return (
                  <button
                    key={note.id}
                    type="button"
                    data-timeline-flag="true"
                    data-testid={`timeline-flag-${note.id}`}
                    style={{ left: `${cluster.pct}%` }}
                    title={`[${note.id}] ${formatTimecode(note.timeSec)} · ${note.comment}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenClusterId(null);
                      props.onSelectNote(note);
                    }}
                    className={`absolute -top-2 flex h-5 -translate-x-1/2 items-center gap-0.5 rounded-full border px-1.5 font-mono text-[9px] font-bold shadow transition ${pinColorByStatus(note.status)} ${
                      isSelected
                        ? "z-20 scale-110 ring-2 ring-[#e3e3e3]"
                        : "z-10 opacity-95 hover:z-20 hover:scale-105"
                    }`}
                  >
                    <Flag className="h-2.5 w-2.5" />
                    <span>{note.id.replace("r-", "#")}</span>
                  </button>
                );
              }

              const containsSelected = cluster.notes.some((n) => n.id === props.selectedNoteId);
              const popoverOpen = openClusterId === cluster.id;
              return (
                <div
                  key={cluster.id}
                  style={{ left: `${cluster.pct}%` }}
                  onMouseEnter={() => setOpenClusterId(cluster.id)}
                  onMouseLeave={() => {
                    if (openClusterId === cluster.id) setOpenClusterId(null);
                  }}
                  className={`absolute -top-2 -translate-x-1/2 ${
                    popoverOpen || containsSelected ? "z-30" : "z-10"
                  }`}
                >
                  <button
                    type="button"
                    data-timeline-flag="true"
                    data-testid={`timeline-cluster-${cluster.id}`}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenClusterId((prev) => (prev === cluster.id ? null : cluster.id));
                    }}
                    title={t(
                      `此处聚集了 ${cluster.notes.length} 条备注，点击展开选择`,
                      `${cluster.notes.length} notes clustered here — click to pick`,
                    )}
                    className={`flex h-5 items-center gap-0.5 rounded-full border px-1.5 font-mono text-[9px] font-bold shadow transition ${pinColorByStatus(cluster.priorityStatus)} ${
                      containsSelected ? "scale-110 ring-2 ring-[#e3e3e3]" : "hover:scale-105"
                    }`}
                  >
                    <Flag className="h-2.5 w-2.5" />
                    <span>×{cluster.notes.length}</span>
                  </button>

                  {popoverOpen && (
                    <div
                      data-timeline-popover="true"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute bottom-full left-1/2 z-40 -translate-x-1/2 pb-1.5"
                    >
                      <div className="w-64 rounded-xl border border-white/[0.14] bg-[#202124] p-1.5 shadow-2xl">
                        <div className="mb-1 px-2 py-0.5 text-[10px] font-medium text-[#9aa0a6]">
                          {t(`${cluster.notes.length} 条邻近备注`, `${cluster.notes.length} nearby notes`)}
                        </div>
                        <div className="max-h-44 space-y-1 overflow-y-auto">
                          {cluster.notes.map((n) => (
                            <button
                              key={n.id}
                              type="button"
                              data-testid={`timeline-flag-${n.id}`}
                              onClick={() => {
                                setOpenClusterId(null);
                                props.onSelectNote(n);
                              }}
                              className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[11px] transition ${
                                n.id === props.selectedNoteId
                                  ? "bg-[#004a77]/65 text-white"
                                  : "hover:bg-[#282a2c] text-[#e3e3e3]"
                              }`}
                            >
                              <span
                                className={`mt-1 h-2 w-2 shrink-0 rounded-full ${statusDotClass(n.status)}`}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#a8c7fa]">
                                  <span>{n.id}</span>
                                  <span>{formatTimecode(n.timeSec)}</span>
                                </div>
                                <div className="truncate text-[11px] text-[#d2d5d3]">{n.comment}</div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Visual Audio Lanes (Voice Waveform + BGM Ducking Waveform + SFX Cue Ticks) */}
          {audioLanesExpanded && (
            <div data-testid="review-audio-lanes" className="flex flex-col gap-1">
              {voicedSceneCount > 0 && (
                <div className="relative h-5 w-full overflow-hidden rounded-md border border-white/[0.06] bg-[#131314]">
                  <GlobalVoiceWaveformCanvas
                    project={props.project}
                    timeline={props.timeline}
                    getWaveform={props.getWaveform}
                    waveformRev={props.waveformRev}
                    muted={props.audioMutes.voice}
                    viewStartSec={viewStartSec}
                    viewEndSec={viewEndSec}
                  />
                </div>
              )}

              {hasBgm && (
                <div
                  title={props.project.audio?.bgm?.file}
                  className="relative h-4 w-full overflow-hidden rounded-md border border-white/[0.06] bg-[#131314]"
                >
                  <GlobalBgmWaveformCanvas
                    project={props.project}
                    timeline={props.timeline}
                    getWaveform={props.getWaveform}
                    waveformRev={props.waveformRev}
                    muted={props.audioMutes.bgm}
                    viewStartSec={viewStartSec}
                    viewEndSec={viewEndSec}
                  />
                </div>
              )}

              {sfxCues.length > 0 && (
                <div className="relative h-3.5 w-full overflow-hidden rounded-md border border-white/[0.05] bg-[#131314]">
                  {sfxCues.map((cue) => {
                    if (cue.timeSec < viewStartSec || cue.timeSec > viewEndSec) return null;
                    const leftPct = Math.max(
                      0.2,
                      Math.min(99.6, ((cue.timeSec - viewStartSec) / viewSpan) * 100),
                    );
                    return (
                      <span
                        key={cue.id}
                        style={{ left: `${leftPct}%` }}
                        title={`${formatTimecode(cue.timeSec)} · SFX: ${cue.sfx} (${cue.origin})`}
                        className={`absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1px] ${
                          props.audioMutes.sfx ? "bg-[#5f6368]" : "bg-[#fdd663]"
                        }`}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Cross-lane vertical scene cut markers across audio lanes */}
          {audioLanesExpanded &&
            props.timeline.scenes.slice(1).map((ts) => {
              if (ts.startSec <= viewStartSec + 0.001 || ts.startSec >= viewEndSec - 0.001) return null;
              const cutPct = ((ts.startSec - viewStartSec) / viewSpan) * 100;
              return (
                <div
                  key={`cut-${ts.scene.id}`}
                  style={{ left: `${cutPct}%` }}
                  className="pointer-events-none absolute top-[46px] bottom-0 z-[5] w-px bg-white/[0.14]"
                />
              );
            })}

          {/* Unified Full-Height Playhead Cursor across Ruler + Video + Audio Lanes */}
          {playheadVisible && (
            <div
              style={{ left: `${progressPct}%` }}
              className="pointer-events-none absolute top-3.5 bottom-0 z-20 w-0.5 -translate-x-1/2 rounded-full bg-[#e3e3e3] shadow-[0_0_8px_rgba(168,199,250,0.9)]"
            />
          )}
        </div>
      </div>

      {/* Horizontal Pan Scrollbar when timeline is zoomed in */}
      {viewport.zoom > 1.01 && (
        <div className="flex items-center gap-2">
          {audioLanesExpanded && <div className="w-14 shrink-0" />}
          <div
            ref={scrollbarRef}
            data-testid="timeline-zoom-scrollbar"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              const el = scrollbarRef.current;
              if (!el) return;
              const rect = el.getBoundingClientRect();
              const thumbStartPx = (viewStartSec / totalDur) * rect.width;
              const thumbWidthPx = Math.max(24, (viewSpan / totalDur) * rect.width);
              const clickX = e.clientX - rect.left;

              e.currentTarget.setPointerCapture(e.pointerId);
              if (clickX >= thumbStartPx && clickX <= thumbStartPx + thumbWidthPx) {
                panDragRef.current = { startClientX: e.clientX, startViewSec: viewStartSec };
              } else {
                const centerSec = (clickX / rect.width) * totalDur;
                const next = clampTimelineViewport(centerSec - viewSpan / 2, viewport.zoom, totalDur);
                setViewStartRaw(next.viewStartSec);
                panDragRef.current = { startClientX: e.clientX, startViewSec: next.viewStartSec };
              }
            }}
            onPointerMove={(e) => {
              const drag = panDragRef.current;
              const el = scrollbarRef.current;
              if (!drag || !el) return;
              const rect = el.getBoundingClientRect();
              if (rect.width <= 0) return;
              const deltaSec = ((e.clientX - drag.startClientX) / rect.width) * totalDur;
              const next = clampTimelineViewport(drag.startViewSec + deltaSec, viewport.zoom, totalDur);
              setViewStartRaw(next.viewStartSec);
            }}
            onPointerUp={(e) => {
              panDragRef.current = null;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerCancel={(e) => {
              panDragRef.current = null;
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                e.currentTarget.releasePointerCapture(e.pointerId);
              }
            }}
            className="relative h-2 flex-1 cursor-grab rounded-full bg-[#131314] active:cursor-grabbing"
          >
            <div
              style={{
                left: `${(viewStartSec / totalDur) * 100}%`,
                width: `${Math.max(4, (viewSpan / totalDur) * 100)}%`,
              }}
              className="absolute top-0 bottom-0 rounded-full bg-[#444746] transition-colors hover:bg-[#5f6368]"
            />
          </div>
        </div>
      )}
    </footer>
  );
}
