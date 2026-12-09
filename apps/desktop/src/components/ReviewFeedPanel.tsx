import { useEffect, useRef, useState } from "react";
import type { MappieProject } from "@mappie/schema";
import {
  Check,
  CheckCircle2,
  Flag,
  MessageSquarePlus,
  PanelRightClose,
  Pencil,
  RotateCcw,
  SquareDashedMousePointer,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  formatRegionPixels,
  formatTimecode,
  type RegionBox,
  type ReviewNote,
  type ReviewNoteStatus,
} from "../editor/review-notes";
import { useI18n } from "../i18n";

interface ReviewFeedPanelProps {
  project: MappieProject;
  notes: ReviewNote[];
  currentTime: number;
  activeSceneId: string;
  activeSceneTitle: string;
  selectedNoteId: string | null;
  composerOpen: boolean;
  draftComment: string;
  draftRegionBox: RegionBox | null;
  isDrawingBox: boolean;
  hotReloadStatus: string | null;
  widthPx: number;
  onResizeWidth: (widthPx: number) => void;
  onCollapse: () => void;
  onToggleComposer: (open: boolean) => void;
  onClearComposerDraft: () => void;
  onChangeDraftComment: (val: string) => void;
  onToggleDrawBox: () => void;
  onClearDraftRegionBox: () => void;
  onSubmitNote: () => void;
  onSelectNote: (note: ReviewNote) => void;
  onUpdateStatus: (id: string, status: ReviewNoteStatus, agentReply?: string) => void;
  onEditNote: (id: string, patch: { comment?: string; regionBox?: RegionBox | null }) => void;
  onReopenNote: (id: string, reason?: string) => void;
  onDeleteNote: (id: string) => void;
  onRestoreNote: (note: ReviewNote) => void;
  onHoverNote: (id: string | null) => void;
}

export function ReviewFeedPanel(props: ReviewFeedPanelProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<"all" | ReviewNoteStatus>("all");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [editClearBox, setEditClearBox] = useState(false);

  const [reopeningNoteId, setReopeningNoteId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");

  const [undoDeletedNote, setUndoDeletedNote] = useState<ReviewNote | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());
  const lastAutoScrolledIdRef = useRef<string | null>(null);
  const pendingScrollIdRef = useRef<string | null>(null);
  const resizeDragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    return () => {
      if (undoTimerRef.current !== null) {
        window.clearTimeout(undoTimerRef.current);
      }
    };
  }, []);

  // Only auto-unfilter & scroll when selectedNoteId genuinely changes (e.g. picked from timeline),
  // never when props.notes updates from card action buttons / hot-reload or when user switches filter tabs.
  useEffect(() => {
    const selId = props.selectedNoteId;
    if (!selId) {
      lastAutoScrolledIdRef.current = null;
      pendingScrollIdRef.current = null;
      return;
    }
    if (lastAutoScrolledIdRef.current === selId) return;
    lastAutoScrolledIdRef.current = selId;

    const match = props.notes.find((n) => n.id === selId);
    if (!match) return;
    if (filter !== "all" && match.status !== filter) {
      pendingScrollIdRef.current = selId;
      setFilter("all");
      return;
    }
    const el = cardRefs.current.get(selId);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } else {
      pendingScrollIdRef.current = selId;
    }
  }, [props.selectedNoteId]);

  useEffect(() => {
    const pendingId = pendingScrollIdRef.current;
    if (!pendingId) return;
    const el = cardRefs.current.get(pendingId);
    if (el) {
      pendingScrollIdRef.current = null;
      el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [filter, props.notes]);

  const counts = {
    open: props.notes.filter((n) => n.status === "open").length,
    resolved: props.notes.filter((n) => n.status === "resolved").length,
    approved: props.notes.filter((n) => n.status === "approved").length,
  };

  const visibleNotes =
    filter === "all" ? props.notes : props.notes.filter((n) => n.status === filter);

  const currentAspect: "16:9" | "9:16" =
    props.project.meta.aspect === "9:16" ? "9:16" : "16:9";

  const triggerDeleteWithUndo = (note: ReviewNote) => {
    if (editingNoteId === note.id) setEditingNoteId(null);
    if (reopeningNoteId === note.id) setReopeningNoteId(null);
    props.onHoverNote(null);
    props.onDeleteNote(note.id);
    setUndoDeletedNote(note);
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
    }
    undoTimerRef.current = window.setTimeout(() => {
      undoTimerRef.current = null;
      setUndoDeletedNote(null);
    }, 5000);
  };

  const handleUndoDelete = () => {
    if (!undoDeletedNote) return;
    if (undoTimerRef.current !== null) {
      window.clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
    const toRestore = undoDeletedNote;
    setUndoDeletedNote(null);
    props.onRestoreNote(toRestore);
  };

  const startInlineEdit = (note: ReviewNote) => {
    setReopeningNoteId(null);
    setEditingNoteId(note.id);
    setEditDraft(note.comment);
    setEditClearBox(false);
  };

  const saveInlineEdit = (note: ReviewNote) => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    props.onEditNote(note.id, {
      comment: trimmed,
      ...(editClearBox ? { regionBox: null } : {}),
    });
    setEditingNoteId(null);
    setEditDraft("");
    setEditClearBox(false);
  };

  return (
    <aside
      data-testid="review-feed-panel"
      style={{ width: `${props.widthPx}px` }}
      className="relative flex h-full shrink-0 flex-col border-l border-white/[0.08] bg-[#1e1f20] text-[#e3e3e3]"
    >
      {/* Left Edge Drag-to-Resize Handle */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("拖拽调整备注栏宽度", "Drag to resize review panel")}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          resizeDragRef.current = { startX: e.clientX, startWidth: props.widthPx };
        }}
        onPointerMove={(e) => {
          const drag = resizeDragRef.current;
          if (!drag) return;
          const next = Math.max(280, Math.min(480, Math.round(drag.startWidth + (drag.startX - e.clientX))));
          props.onResizeWidth(next);
        }}
        onPointerUp={(e) => {
          resizeDragRef.current = null;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={(e) => {
          resizeDragRef.current = null;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        className="absolute top-0 bottom-0 -left-0.5 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-[#a8c7fa]/45"
      />

      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <Flag className="h-4 w-4 shrink-0 text-[#a8c7fa]" />
          <span className="truncate text-xs font-medium tracking-wide text-[#e3e3e3]">
            {t("审片备注", "Review Notes")}
          </span>
          <span className="shrink-0 rounded-full bg-[#2b220d] px-2 py-0.5 font-mono text-[10px] font-medium text-[#fdd663]">
            {t(`待改 ${counts.open}`, `Open ${counts.open}`)}
          </span>
          {counts.resolved > 0 && (
            <span className="shrink-0 rounded-full bg-[#0f291e] px-2 py-0.5 font-mono text-[10px] font-medium text-[#81c995]">
              {t(`待验 ${counts.resolved}`, `Review ${counts.resolved}`)}
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid="btn-collapse-review-feed"
          onClick={props.onCollapse}
          title={t("收起备注栏", "Collapse review panel")}
          className="rounded-full p-1 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      {/* Gemini Pill Filter Tabs */}
      <div className="flex items-center gap-1 border-b border-white/[0.08] px-3.5 py-2 text-[11px]">
        {(
          [
            ["all", `${t("全部", "All")} (${props.notes.length})`],
            ["open", `${t("待改", "Open")} (${counts.open})`],
            ["resolved", `${t("待验", "Resolved")} (${counts.resolved})`],
            ["approved", `${t("通过", "Approved")} (${counts.approved})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`rounded-full px-2.5 py-1 text-[11px] transition ${
              filter === key
                ? "bg-[#004a77] font-medium text-[#c2e7ff]"
                : "text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {props.hotReloadStatus && (
        <div className="border-b border-[#81c995]/20 bg-[#0f291e] px-4 py-1.5 text-[11px] text-[#81c995]">
          {props.hotReloadStatus}
        </div>
      )}

      {/* Quick Composer */}
      {props.composerOpen ? (
        <div className="border-b border-white/[0.08] bg-[#131314]/70 p-3.5">
          <div className="mb-2.5 flex items-center justify-between text-[11px]">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 rounded-full bg-[#004a77] px-2 py-0.5 font-mono font-medium text-[#c2e7ff]">
                {formatTimecode(props.currentTime)}
              </span>
              <span className="truncate font-mono text-[10px] text-[#9aa0a6]">
                {props.activeSceneId} {props.activeSceneTitle}
              </span>
            </div>
            <button
              type="button"
              onClick={props.onClearComposerDraft}
              className="shrink-0 rounded-full px-2 py-0.5 text-[11px] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              {t("取消", "Cancel")}
            </button>
          </div>

          <div className="mb-2.5 flex items-center justify-between gap-2 text-[10px]">
            {props.draftRegionBox ? (
              <div
                title={formatRegionPixels(props.draftRegionBox, currentAspect)}
                className="flex flex-1 items-center justify-between rounded-full border border-[#f28b82]/35 bg-[#311817] px-3 py-1 text-[#f28b82]"
              >
                <span className="flex items-center gap-1.5 truncate">
                  <SquareDashedMousePointer className="h-3 w-3 shrink-0" />
                  <span>{t("已框选画面区域", "Region selected")}</span>
                  <span className="text-[9px] text-[#f28b82]/75">
                    {t("可在画布拖拽调整", "Drag on canvas")}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={props.onClearDraftRegionBox}
                  className="ml-2 shrink-0 text-[#f28b82] hover:text-white"
                >
                  {t("清除", "Clear")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-testid="btn-draw-region"
                onClick={props.onToggleDrawBox}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] transition ${
                  props.isDrawingBox
                    ? "border-[#f28b82]/60 bg-[#311817] text-[#f28b82]"
                    : "border-white/[0.08] bg-[#282a2c] text-[#c4c7c5] hover:bg-[#333537]"
                }`}
              >
                <SquareDashedMousePointer className="h-3 w-3" />
                {props.isDrawingBox
                  ? t("请在左侧画布拖出红框…", "Drag a box on the canvas…")
                  : t("附带画布圈选区 (B)", "Attach Region Box (B)")}
              </button>
            )}
          </div>

          <textarea
            data-testid="review-note-input"
            rows={3}
            autoFocus
            value={props.draftComment}
            onChange={(e) => props.onChangeDraftComment(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                props.onToggleComposer(false);
                return;
              }
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if ((e.ctrlKey || e.metaKey || !e.shiftKey) && e.key === "Enter") {
                e.preventDefault();
                if (props.draftComment.trim()) props.onSubmitNote();
              }
            }}
            placeholder={t(
              "写下修改意见，例如：这里镜头推太快、文字位置略挤...",
              "Describe what to change, e.g. slow down the camera push or adjust overlapping labels...",
            )}
            className="w-full rounded-2xl border border-white/[0.1] bg-[#1e1f20] p-3 text-xs text-[#e3e3e3] placeholder-[#8e918f] outline-none transition focus:border-[#a8c7fa]"
          />

          <div className="mt-2.5 flex items-center justify-between">
            <span className="text-[10px] text-[#8e918f]">
              {t("Enter 保存 · Shift+Enter 换行 · Esc 收起", "Enter save · Shift+Enter newline · Esc hide")}
            </span>
            <button
              type="button"
              data-testid="btn-submit-note"
              disabled={!props.draftComment.trim()}
              onClick={props.onSubmitNote}
              className="rounded-full bg-[#a8c7fa] px-4 py-1.5 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-35"
            >
              {t("保存备注", "Save Note")}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-2 border-b border-white/[0.08] p-3">
          <button
            type="button"
            data-testid="btn-add-note"
            onClick={() => props.onToggleComposer(true)}
            className="flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-full border border-[#a8c7fa]/30 bg-[#004a77]/35 px-3 py-2 text-xs font-medium text-[#a8c7fa] transition hover:bg-[#004a77]/55"
          >
            <MessageSquarePlus className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">
              {t(
                `在 ${formatTimecode(props.currentTime)} 写备注 (M)`,
                `Note at ${formatTimecode(props.currentTime)} (M)`,
              )}
            </span>
          </button>

          <button
            type="button"
            data-testid="btn-draw-region"
            onClick={props.onToggleDrawBox}
            title={t("画布框选 (B)", "Region Box (B)")}
            className={`flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-2 text-xs font-medium transition ${
              props.isDrawingBox
                ? "border-[#f28b82]/60 bg-[#311817] text-[#f28b82]"
                : "border-white/[0.08] bg-[#282a2c] text-[#e3e3e3] hover:bg-[#333537]"
            }`}
          >
            <SquareDashedMousePointer className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{t("框选", "Box")}</span>
          </button>
        </div>
      )}

      {/* Notes Feed */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
        {visibleNotes.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-5 text-center text-xs leading-relaxed text-[#9aa0a6]">
            {t(
              `当前暂无${filter === "all" ? "" : "该状态"}审片备注。播放或拖动下方时间轴，按 M 随时记下修改意见，AI 将通过本地接口直接读取并修改。`,
              "No review notes yet. Scrub the timeline and press M to leave feedback — your AI agent will read and apply patches directly.",
            )}
          </div>
        ) : (
          visibleNotes.map((note) => {
            const isSelected = note.id === props.selectedNoteId;
            const isEditing = editingNoteId === note.id;
            const isReopening = reopeningNoteId === note.id;
            const badge =
              note.status === "open"
                ? { text: t("待 AI 改", "Open"), cls: "bg-[#2b220d] text-[#fdd663]" }
                : note.status === "resolved"
                  ? { text: t("AI 已改待验", "Resolved"), cls: "bg-[#0f291e] text-[#81c995]" }
                  : { text: t("已通过", "Approved"), cls: "bg-[#282a2c] text-[#9aa0a6]" };

            return (
              <div
                key={note.id}
                ref={(el) => {
                  if (el) cardRefs.current.set(note.id, el);
                  else cardRefs.current.delete(note.id);
                }}
                data-testid={`review-card-${note.id}`}
                onMouseEnter={() => props.onHoverNote(note.id)}
                onMouseLeave={() => props.onHoverNote(null)}
                onClick={() => props.onSelectNote(note)}
                className={`cursor-pointer rounded-2xl border p-3 transition ${
                  isSelected
                    ? "border-[#a8c7fa]/60 bg-[#282a2c]"
                    : "border-white/[0.06] bg-[#131314] hover:border-white/[0.14] hover:bg-[#232527]"
                }`}
              >
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-semibold text-[#e3e3e3]">{note.id}</span>
                    <span className="rounded-full bg-[#282a2c] px-2 py-0.5 font-mono text-[10px] text-[#a8c7fa]">
                      {formatTimecode(note.timeSec)}
                    </span>
                    <span className="font-mono text-[10px] text-[#9aa0a6]">{note.sceneId}</span>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                    {badge.text}
                  </span>
                </div>

                {note.captionExcerpt && (
                  <div className="mb-1.5 truncate text-[10px] text-[#8e918f]">
                    {t("台词：", "Caption: ")}
                    {note.captionExcerpt}
                  </div>
                )}

                {note.regionBox && (
                  <div
                    title={formatRegionPixels(note.regionBox, note.aspect)}
                    className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-[#311817] px-2 py-0.5 text-[10px] text-[#f28b82]"
                  >
                    <SquareDashedMousePointer className="h-2.5 w-2.5" />
                    <span>{t("已框选区域", "Region pinned")}</span>
                  </div>
                )}

                {isEditing ? (
                  <div className="mt-1 space-y-2" onClick={(e) => e.stopPropagation()}>
                    <textarea
                      rows={3}
                      autoFocus
                      value={editDraft}
                      onChange={(e) => setEditDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setEditingNoteId(null);
                          return;
                        }
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if ((e.ctrlKey || e.metaKey || !e.shiftKey) && e.key === "Enter") {
                          e.preventDefault();
                          saveInlineEdit(note);
                        }
                      }}
                      className="w-full rounded-xl border border-[#a8c7fa]/50 bg-[#1e1f20] p-2.5 text-xs text-[#e3e3e3] outline-none"
                    />
                    {note.regionBox && (
                      <label className="flex items-center gap-1.5 text-[11px] text-[#f28b82]">
                        <input
                          type="checkbox"
                          checked={editClearBox}
                          onChange={(e) => setEditClearBox(e.target.checked)}
                          className="accent-[#f28b82]"
                        />
                        <span>{t("清除关联的画布框选区", "Clear attached region box")}</span>
                      </label>
                    )}
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingNoteId(null)}
                        className="rounded-full px-2.5 py-1 text-[10px] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-white"
                      >
                        {t("取消", "Cancel")}
                      </button>
                      <button
                        type="button"
                        disabled={!editDraft.trim()}
                        onClick={() => saveInlineEdit(note)}
                        className="rounded-full bg-[#a8c7fa] px-3 py-1 text-[10px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-40"
                      >
                        {t("保存", "Save")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <p
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      startInlineEdit(note);
                    }}
                    title={t("双击可编辑备注内容", "Double-click to edit")}
                    className="whitespace-pre-line text-xs leading-relaxed text-[#e3e3e3]"
                  >
                    {note.comment}
                  </p>
                )}

                {note.agentReply && (
                  <div className="mt-2 rounded-xl border border-[#81c995]/20 bg-[#0f291e] px-2.5 py-1.5 text-[11px] text-[#81c995]">
                    {t("AI 回复：", "AI Reply: ")}
                    {note.agentReply}
                  </div>
                )}

                {/* Reopen with optional follow-up reason */}
                {isReopening && (
                  <div
                    className="mt-2 space-y-1.5 rounded-xl border border-[#fdd663]/30 bg-[#1c180c] p-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <input
                      type="text"
                      autoFocus
                      value={reopenReason}
                      onChange={(e) => setReopenReason(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setReopeningNoteId(null);
                          return;
                        }
                        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                        if (e.key === "Enter") {
                          e.preventDefault();
                          props.onReopenNote(note.id, reopenReason);
                          setReopeningNoteId(null);
                          setReopenReason("");
                        }
                      }}
                      placeholder={t("补充未改到位的原因（可选）…", "Optional reason for reopening…")}
                      className="w-full rounded-lg border border-white/[0.1] bg-[#131314] px-2.5 py-1.5 text-[11px] text-[#e3e3e3] placeholder-[#8e918f] outline-none focus:border-[#fdd663]"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setReopeningNoteId(null)}
                        className="rounded-full px-2 py-0.5 text-[10px] text-[#9aa0a6] hover:text-white"
                      >
                        {t("取消", "Cancel")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          props.onReopenNote(note.id, reopenReason);
                          setReopeningNoteId(null);
                          setReopenReason("");
                        }}
                        className="rounded-full bg-[#fdd663] px-2.5 py-0.5 text-[10px] font-semibold text-[#1f1a0d] hover:bg-[#ffe38f]"
                      >
                        {t("确认打回", "Confirm Reopen")}
                      </button>
                    </div>
                  </div>
                )}

                <div
                  className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => startInlineEdit(note)}
                    title={t("编辑此备注", "Edit note")}
                    className="rounded-full p-1.5 text-[#8e918f] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                  >
                    <Pencil className="h-3 w-3" />
                  </button>

                  {note.status === "open" && (
                    <button
                      type="button"
                      data-testid={`btn-resolve-${note.id}`}
                      onClick={() =>
                        props.onUpdateStatus(
                          note.id,
                          "resolved",
                          t("已人工/AI 标记完成修改", "Marked resolved"),
                        )
                      }
                      className="flex items-center gap-1 rounded-full bg-[#0f291e] px-2.5 py-1 text-[10px] font-medium text-[#81c995] transition hover:bg-[#173d2d]"
                    >
                      <CheckCircle2 className="h-3 w-3" /> {t("标记已改", "Resolve")}
                    </button>
                  )}

                  {note.status === "resolved" && (
                    <>
                      <button
                        type="button"
                        data-testid="btn-approve-note"
                        onClick={() => props.onUpdateStatus(note.id, "approved")}
                        className="flex items-center gap-1 rounded-full bg-[#81c995] px-3 py-1 text-[10px] font-semibold text-[#0c2616] transition hover:bg-[#9cd7ac]"
                      >
                        <Check className="h-3 w-3" /> {t("验收通过", "Approve")}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingNoteId(null);
                          setReopenReason("");
                          setReopeningNoteId((prev) => (prev === note.id ? null : note.id));
                        }}
                        className="flex items-center gap-1 rounded-full bg-[#2b220d] px-2.5 py-1 text-[10px] text-[#fdd663] transition hover:bg-[#3d3014]"
                      >
                        <RotateCcw className="h-3 w-3" /> {t("打回", "Reopen")}
                      </button>
                    </>
                  )}

                  {note.status === "approved" && (
                    <button
                      type="button"
                      onClick={() => props.onReopenNote(note.id)}
                      className="flex items-center gap-1 rounded-full bg-[#282a2c] px-2.5 py-1 text-[10px] text-[#c4c7c5] transition hover:bg-[#333537]"
                    >
                      <RotateCcw className="h-3 w-3" /> {t("重开", "Reopen")}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => triggerDeleteWithUndo(note)}
                    title={t("删除此备注", "Delete note")}
                    className="rounded-full p-1.5 text-[#8e918f] transition hover:bg-[#311817] hover:text-[#f28b82]"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* 5s Undo Toast after Deleting a Note */}
      {undoDeletedNote && (
        <div
          data-testid="review-undo-toast"
          className="flex items-center justify-between border-t border-white/[0.1] bg-[#282a2c] px-3.5 py-2 text-xs text-[#e3e3e3]"
        >
          <span className="truncate">
            {t(`已删除备注 ${undoDeletedNote.id}`, `Deleted note ${undoDeletedNote.id}`)}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handleUndoDelete}
              className="flex items-center gap-1 rounded-full bg-[#a8c7fa] px-2.5 py-0.5 text-[11px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
            >
              <Undo2 className="h-3 w-3" /> {t("撤销", "Undo")}
            </button>
            <button
              type="button"
              onClick={() => setUndoDeletedNote(null)}
              className="rounded-full p-1 text-[#9aa0a6] hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      )}
    </aside>
  );
}
