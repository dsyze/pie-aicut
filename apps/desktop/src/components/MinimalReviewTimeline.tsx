import { useCallback, useMemo, useRef, useState } from "react";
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
  MessageSquarePlus,
  Mic,
  MicOff,
  Music,
  Pause,
  Play,
  Sparkles,
  SquareDashedMousePointer,
  VolumeX,
} from "lucide-react";
import type { AudioTrackMutes, DecodedWaveform } from "../editor/audio-preview";
import { formatTimecode, type ReviewNote } from "../editor/review-notes";
import { useI18n } from "../i18n";
import { GlobalBgmWaveformCanvas, GlobalVoiceWaveformCanvas } from "./AudioWaveformCanvas";

interface MinimalReviewTimelineProps {
  project: MappieProject;
  timeline: ProjectTimeline;
  activeTimedScene: TimedScene;
  currentTime: number;
  playing: boolean;
  playbackSpeed: number;
  notes: ReviewNote[];
  selectedNoteId: string | null;
  isDrawingBox: boolean;
  audioMutes: AudioTrackMutes;
  audioLevel: number;
  waveformRev: number;
  getWaveform: (file: string | undefined) => DecodedWaveform | null;
  onToggleAudioMute: (track: keyof AudioTrackMutes) => void;
  onTogglePlay: () => void;
  onChangeSpeed: (speed: number) => void;
  onScrub: (tSec: number) => void;
  onStepFrame: (deltaFrames: number) => void;
  onOpenComposer: () => void;
  onToggleDrawBox: () => void;
  onSelectNote: (note: ReviewNote) => void;
}

const SPEED_OPTIONS = [0.5, 1, 1.5, 2];

export function MinimalReviewTimeline(props: MinimalReviewTimelineProps) {
  const { t } = useI18n();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const scrubbingRef = useRef(false);
  const [hoverInfo, setHoverInfo] = useState<{ pct: number; timeSec: number; sceneLabel: string } | null>(null);
  const [showAudioLanes, setShowAudioLanes] = useState(true);

  const totalDur = Math.max(0.1, props.timeline.totalDurationSec);
  const progressPct = Math.max(0, Math.min(100, (props.currentTime / totalDur) * 100));

  const voicedSceneCount = useMemo(
    () => props.project.scenes.filter((s) => Boolean(s.voice.file)).length,
    [props.project.scenes],
  );
  const hasBgm = Boolean(props.project.audio?.bgm?.file);
  const sfxCues = useMemo(() => collectProjectSfxCues(props.project), [props.project]);
  const hasAnyAudio = voicedSceneCount > 0 || hasBgm || sfxCues.length > 0;
  const audioLanesExpanded = hasAnyAudio && showAudioLanes;

  const localVoiceSec = props.currentTime - props.activeTimedScene.startSec - props.activeTimedScene.scene.leadSec;
  const activeCaption =
    props.activeTimedScene.scene.voice.captions.find(
      (c) => localVoiceSec >= c.start - 0.15 && localVoiceSec <= c.end + 0.15,
    )?.text ??
    props.activeTimedScene.scene.voice.narration.slice(0, 42);

  const timeFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return null;
      const pct = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const tSec = pct * totalDur;
      return { pct: pct * 100, tSec };
    },
    [totalDur],
  );

  return (
    <footer
      data-testid="minimal-review-timeline"
      className="flex shrink-0 flex-col gap-2 border-t border-white/[0.08] bg-[#1e1f20] px-5 py-3 select-none"
    >
      {/* Row 1: Gemini Pill Preview Controls + Audio Mixer + Scene Context + Quick Review Actions */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            onClick={props.onTogglePlay}
            title={t("播放 / 暂停 (Space)", "Play / Pause (Space)")}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#a8c7fa] text-[#062e6f] transition hover:bg-[#c2d9fc]"
          >
            {props.playing ? <Pause className="h-4 w-4" /> : <Play className="ml-0.5 h-4 w-4" />}
          </button>

          <div className="flex shrink-0 items-center rounded-full bg-[#131314] p-0.5">
            <button
              onClick={() => props.onStepFrame(-1)}
              title={t("上一帧 (←)", "Previous frame (←)")}
              className="flex items-center gap-0.5 rounded-full px-2.5 py-1 text-[11px] text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> {t("-1帧", "-1f")}
            </button>
            <button
              onClick={() => props.onStepFrame(1)}
              title={t("下一帧 (→)", "Next frame (→)")}
              className="flex items-center gap-0.5 rounded-full px-2.5 py-1 text-[11px] text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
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

          {/* Live Audio Track Mixer Pill + VU Meter */}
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
                  onClick={() => props.onToggleAudioMute("voice")}
                  title={
                    props.audioMutes.voice
                      ? t("取消静音人声轨", "Unmute voice track")
                      : t(`静音人声轨（${voicedSceneCount} 段）`, `Mute voice track (${voicedSceneCount} clips)`)
                  }
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                    props.audioMutes.voice
                      ? "text-[#6e7275] line-through hover:text-[#9aa0a6]"
                      : "bg-[#81c995]/15 text-[#81c995] hover:bg-[#81c995]/25"
                  }`}
                >
                  {props.audioMutes.voice ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                  <span>{t("人声", "Voice")}</span>
                </button>
              )}

              {hasBgm && (
                <button
                  type="button"
                  onClick={() => props.onToggleAudioMute("bgm")}
                  title={
                    props.audioMutes.bgm
                      ? t("取消静音 BGM 轨", "Unmute BGM track")
                      : t("静音 BGM 轨", "Mute BGM track")
                  }
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                    props.audioMutes.bgm
                      ? "text-[#6e7275] line-through hover:text-[#9aa0a6]"
                      : "bg-[#c58af9]/15 text-[#c58af9] hover:bg-[#c58af9]/25"
                  }`}
                >
                  {props.audioMutes.bgm ? <VolumeX className="h-3 w-3" /> : <Music className="h-3 w-3" />}
                  <span>BGM</span>
                </button>
              )}

              {sfxCues.length > 0 && (
                <button
                  type="button"
                  onClick={() => props.onToggleAudioMute("sfx")}
                  title={
                    props.audioMutes.sfx
                      ? t("取消静音音效轨", "Unmute SFX track")
                      : t(`静音音效轨（${sfxCues.length} 处）`, `Mute SFX track (${sfxCues.length} cues)`)
                  }
                  className={`flex items-center gap-1 rounded-full px-2 py-0.5 transition ${
                    props.audioMutes.sfx
                      ? "text-[#6e7275] line-through hover:text-[#9aa0a6]"
                      : "bg-[#fdd663]/15 text-[#fdd663] hover:bg-[#fdd663]/25"
                  }`}
                >
                  <Sparkles className="h-3 w-3" />
                  <span>{t(`音效 ${sfxCues.length}`, `SFX ${sfxCues.length}`)}</span>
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

          <div className="hidden min-w-0 items-center gap-2 border-l border-white/[0.08] pl-3 xl:flex">
            <span className="shrink-0 rounded-full bg-[#282a2c] px-2.5 py-0.5 font-mono text-[11px] font-medium text-[#a8c7fa]">
              {props.activeTimedScene.scene.id}
              {props.activeTimedScene.scene.title ? ` · ${props.activeTimedScene.scene.title}` : ""}
            </span>
            {activeCaption && (
              <span className="truncate text-xs text-[#9aa0a6]">{activeCaption}</span>
            )}
          </div>
        </div>

        {/* Right: Minimal Review Actions (Draw Region Box + Add Note) */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            data-testid="btn-draw-region"
            onClick={props.onToggleDrawBox}
            title={t("在画布上框选具体问题区域 (快捷键 B)", "Draw a red highlight box on the canvas (B)")}
            className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
              props.isDrawingBox
                ? "border-[#f28b82]/60 bg-[#311817] text-[#f28b82]"
                : "border-white/[0.08] bg-[#282a2c] text-[#e3e3e3] hover:bg-[#333537]"
            }`}
          >
            <SquareDashedMousePointer className="h-3.5 w-3.5" />
            {props.isDrawingBox ? t("拖拽画布中…", "Drag on canvas…") : t("画布框选 (B)", "Region Box (B)")}
          </button>

          <button
            data-testid="btn-add-note"
            onClick={props.onOpenComposer}
            title={t("在当前时间写下审片备注 (快捷键 M)", "Add a review note at current time (M)")}
            className="flex items-center gap-1.5 rounded-full bg-[#a8c7fa] px-4 py-1.5 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />
            {t("写备注 (M)", "Add Note (M)")}
          </button>
        </div>
      </div>

      {/* Row 2: Synchronized Scrubber + Review Flags + Visual Audio Waveform Lanes */}
      <div className="flex items-stretch gap-2">
        {/* Compact left lane labels aligned with rows below (only when audio lanes expanded) */}
        {audioLanesExpanded && (
          <div className="flex w-14 shrink-0 flex-col justify-between py-0.5 text-[10px] font-medium text-[#8e918f]">
            <div className="flex h-6 items-center">{t("画面轨", "Video")}</div>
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

        {/* Unified scrubbable timeline container (scrubber + audio lanes share 100% identical X axis & playhead) */}
        <div
          ref={trackRef}
          onMouseDown={(e) => {
            scrubbingRef.current = true;
            const info = timeFromClientX(e.clientX);
            if (info) props.onScrub(info.tSec);
          }}
          onMouseMove={(e) => {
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
          onMouseUp={() => {
            scrubbingRef.current = false;
          }}
          onMouseLeave={() => {
            scrubbingRef.current = false;
            setHoverInfo(null);
          }}
          className="relative flex flex-1 cursor-pointer flex-col gap-1 py-0.5"
        >
          {hoverInfo && (
            <div
              style={{ left: `${Math.max(4, Math.min(96, hoverInfo.pct))}%` }}
              className="pointer-events-none absolute -top-7 z-30 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/[0.1] bg-[#282a2c] px-2.5 py-0.5 font-mono text-[10px] text-[#e3e3e3] shadow-lg"
            >
              {formatTimecode(hoverInfo.timeSec)} · {hoverInfo.sceneLabel}
            </div>
          )}

          {/* Main Video / Scene Scrubber Track */}
          <div className="relative h-6 w-full rounded-full border border-white/[0.08] bg-[#131314]">
            {props.timeline.scenes.map((ts, idx) => {
              const leftPct = (ts.startSec / totalDur) * 100;
              const widthPct = Math.max(0.2, (ts.durationSec / totalDur) * 100);
              const isCurrent = ts.scene.id === props.activeTimedScene.scene.id;
              return (
                <div
                  key={ts.scene.id}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                  className={`pointer-events-none absolute top-0 bottom-0 ${
                    idx === 0 ? "" : "border-l border-white/[0.08]"
                  } ${isCurrent ? "bg-white/[0.06]" : ""}`}
                />
              );
            })}

            {/* Gemini gradient progress bar */}
            <div
              style={{ width: `${progressPct}%` }}
              className="pointer-events-none absolute top-0 bottom-0 left-0 rounded-l-full bg-gradient-to-r from-[#4285f4]/40 via-[#9b72cb]/45 to-[#a8c7fa]/75"
            />

            {/* 3-color review flag pins */}
            {props.notes.map((note) => {
              const pct = Math.max(0.4, Math.min(99.6, (note.timeSec / totalDur) * 100));
              const isSelected = note.id === props.selectedNoteId;
              const colorClass =
                note.status === "open"
                  ? "border-[#fdd663] bg-[#fdd663] text-[#1f1a0d]"
                  : note.status === "resolved"
                    ? "border-[#81c995] bg-[#81c995] text-[#0c2616]"
                    : "border-[#8e918f] bg-[#3c4043] text-[#e3e3e3]";
              return (
                <button
                  key={note.id}
                  type="button"
                  data-testid={`timeline-flag-${note.id}`}
                  style={{ left: `${pct}%` }}
                  title={`[${note.id}] ${formatTimecode(note.timeSec)} · ${note.comment}`}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onSelectNote(note);
                  }}
                  className={`absolute -top-2 z-10 flex h-5 -translate-x-1/2 items-center gap-0.5 rounded-full border px-1.5 font-mono text-[9px] font-bold shadow transition ${colorClass} ${
                    isSelected ? "scale-110 ring-2 ring-[#e3e3e3]" : "opacity-95 hover:scale-105"
                  }`}
                >
                  <Flag className="h-2.5 w-2.5" />
                  <span>{note.id.replace("r-", "#")}</span>
                </button>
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
                  />
                </div>
              )}

              {sfxCues.length > 0 && (
                <div className="relative h-3.5 w-full overflow-hidden rounded-md border border-white/[0.05] bg-[#131314]">
                  {sfxCues.map((cue) => {
                    const leftPct = Math.max(0.2, Math.min(99.6, (cue.timeSec / totalDur) * 100));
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

          {/* Unified Full-Height Playhead Cursor across Video + Audio Lanes */}
          <div
            style={{ left: `${progressPct}%` }}
            className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 -translate-x-1/2 rounded-full bg-[#e3e3e3] shadow-[0_0_8px_rgba(168,199,250,0.9)]"
          />
        </div>
      </div>
    </footer>
  );
}
