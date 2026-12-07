import { useCallback, useRef, useState } from "react";
import { findSceneAtTime, type MappieProject, type ProjectTimeline, type TimedScene } from "@mappie/schema";
import {
  ChevronLeft,
  ChevronRight,
  Flag,
  MessageSquarePlus,
  Pause,
  Play,
  SquareDashedMousePointer,
} from "lucide-react";
import { formatTimecode, type ReviewNote } from "../editor/review-notes";
import { useI18n } from "../i18n";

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

  const totalDur = Math.max(0.1, props.timeline.totalDurationSec);
  const progressPct = Math.max(0, Math.min(100, (props.currentTime / totalDur) * 100));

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
      className="flex h-[112px] shrink-0 flex-col justify-between border-t border-white/[0.08] bg-[#1e1f20] px-5 py-3 select-none"
    >
      {/* Row 1: Gemini Pill Preview Controls + Scene Context + Quick Review Actions */}
      <div className="flex items-center justify-between gap-4">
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

      {/* Row 2: Ultra-Clean Preview Scrubber + 3-Color Review Flags */}
      <div className="relative flex h-11 items-center">
        {hoverInfo && (
          <div
            style={{ left: `${Math.max(4, Math.min(96, hoverInfo.pct))}%` }}
            className="pointer-events-none absolute -top-7 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/[0.1] bg-[#282a2c] px-2.5 py-0.5 font-mono text-[10px] text-[#e3e3e3] shadow-lg"
          >
            {formatTimecode(hoverInfo.timeSec)} · {hoverInfo.sceneLabel}
          </div>
        )}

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
          className="relative h-6 w-full cursor-pointer rounded-full border border-white/[0.08] bg-[#131314]"
        >
          {/* Scene boundary ticks & active scene highlight */}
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
                } ${isCurrent ? "bg-white/[0.05]" : ""}`}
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

          {/* Playhead cursor */}
          <div
            style={{ left: `${progressPct}%` }}
            className="pointer-events-none absolute -top-1 -bottom-1 z-20 w-0.5 -translate-x-1/2 rounded-full bg-[#e3e3e3] shadow-[0_0_8px_rgba(168,199,250,0.9)]"
          />
        </div>
      </div>
    </footer>
  );
}
