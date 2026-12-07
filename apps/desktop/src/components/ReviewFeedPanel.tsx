import { useState } from "react";
import type { MappieProject } from "@mappie/schema";
import {
  Check,
  CheckCircle2,
  Flag,
  MessageSquarePlus,
  PanelRightClose,
  RotateCcw,
  SquareDashedMousePointer,
  Trash2,
} from "lucide-react";
import {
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
  onToggleComposer: (open: boolean) => void;
  onChangeDraftComment: (val: string) => void;
  onToggleDrawBox: () => void;
  onClearDraftRegionBox: () => void;
  onSubmitNote: () => void;
  onSelectNote: (note: ReviewNote) => void;
  onUpdateStatus: (id: string, status: ReviewNoteStatus, agentReply?: string) => void;
  onDeleteNote: (id: string) => void;
  onCollapse: () => void;
}

export function ReviewFeedPanel(props: ReviewFeedPanelProps) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<"all" | ReviewNoteStatus>("all");

  const counts = {
    open: props.notes.filter((n) => n.status === "open").length,
    resolved: props.notes.filter((n) => n.status === "resolved").length,
    approved: props.notes.filter((n) => n.status === "approved").length,
  };

  const visibleNotes =
    filter === "all" ? props.notes : props.notes.filter((n) => n.status === filter);

  return (
    <aside
      data-testid="review-feed-panel"
      className="flex h-full w-88 shrink-0 flex-col border-l border-white/[0.08] bg-[#1e1f20] text-[#e3e3e3]"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
        <div className="flex items-center gap-2">
          <Flag className="h-4 w-4 text-[#a8c7fa]" />
          <span className="text-xs font-medium tracking-wide text-[#e3e3e3]">{t("审片备注", "Review Notes")}</span>
          <span className="rounded-full bg-[#2b220d] px-2 py-0.5 font-mono text-[10px] font-medium text-[#fdd663]">
            {t(`待改 ${counts.open}`, `Open ${counts.open}`)}
          </span>
          {counts.resolved > 0 && (
            <span className="rounded-full bg-[#0f291e] px-2 py-0.5 font-mono text-[10px] font-medium text-[#81c995]">
              {t(`待验 ${counts.resolved}`, `Review ${counts.resolved}`)}
            </span>
          )}
        </div>
        <button
          onClick={props.onCollapse}
          title={t("收起备注栏", "Collapse notes panel")}
          className="rounded-full p-1.5 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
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
            <div className="flex items-center gap-1.5">
              <span className="rounded-full bg-[#004a77] px-2 py-0.5 font-mono font-medium text-[#c2e7ff]">
                {formatTimecode(props.currentTime)}
              </span>
              <span className="truncate font-mono text-[10px] text-[#9aa0a6]">
                {props.activeSceneId} {props.activeSceneTitle}
              </span>
            </div>
            <button
              onClick={() => props.onToggleComposer(false)}
              className="rounded-full px-2 py-0.5 text-[11px] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              {t("取消", "Cancel")}
            </button>
          </div>

          <div className="mb-2.5 flex items-center justify-between gap-2 text-[10px]">
            {props.draftRegionBox ? (
              <div className="flex flex-1 items-center justify-between rounded-full border border-[#f28b82]/35 bg-[#311817] px-3 py-1 font-mono text-[#f28b82]">
                <span>
                  {t("已框选", "Region")} [{props.draftRegionBox.map((n) => n.toFixed(2)).join(", ")}]
                </span>
                <button
                  onClick={props.onClearDraftRegionBox}
                  className="ml-2 text-[#f28b82] hover:text-white"
                >
                  {t("清除", "Clear")}
                </button>
              </div>
            ) : (
              <button
                onClick={props.onToggleDrawBox}
                className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] transition ${
                  props.isDrawingBox
                    ? "border-[#f28b82]/60 bg-[#311817] text-[#f28b82]"
                    : "border-white/[0.08] bg-[#282a2c] text-[#c4c7c5] hover:bg-[#333537]"
                }`}
              >
                <SquareDashedMousePointer className="h-3 w-3" />
                {props.isDrawingBox ? t("请在左侧画布拖出红框…", "Drag a box on the canvas…") : t("附带画布圈选区 (B)", "Attach Region Box (B)")}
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
              {t("Enter 保存 · Shift+Enter 换行", "Enter to save · Shift+Enter newline")}
            </span>
            <button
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
        <div className="border-b border-white/[0.08] p-3">
          <button
            onClick={() => props.onToggleComposer(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-full border border-[#a8c7fa]/30 bg-[#004a77]/35 py-2 text-xs font-medium text-[#a8c7fa] transition hover:bg-[#004a77]/55"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" />{" "}
            {t(`在当前时间 ${formatTimecode(props.currentTime)} 写备注 (M)`, `Add note at ${formatTimecode(props.currentTime)} (M)`)}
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
            const badge =
              note.status === "open"
                ? { text: t("待 AI 改", "Open"), cls: "bg-[#2b220d] text-[#fdd663]" }
                : note.status === "resolved"
                  ? { text: t("AI 已改待验", "Resolved"), cls: "bg-[#0f291e] text-[#81c995]" }
                  : { text: t("已通过", "Approved"), cls: "bg-[#282a2c] text-[#9aa0a6]" };

            return (
              <div
                key={note.id}
                data-testid={`review-card-${note.id}`}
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
                    台词：{note.captionExcerpt}
                  </div>
                )}

                {note.regionBox && (
                  <div className="mb-1.5 inline-flex items-center gap-1 rounded-full bg-[#311817] px-2 py-0.5 font-mono text-[10px] text-[#f28b82]">
                    <SquareDashedMousePointer className="h-2.5 w-2.5" />
                    画面区域 [{note.regionBox.map((n) => n.toFixed(2)).join(", ")}]
                  </div>
                )}

                <p className="text-xs leading-relaxed text-[#e3e3e3]">{note.comment}</p>

                {note.agentReply && (
                  <div className="mt-2 rounded-xl border border-[#81c995]/20 bg-[#0f291e] px-2.5 py-1.5 text-[11px] text-[#81c995]">
                    AI 回复：{note.agentReply}
                  </div>
                )}

                <div
                  className="mt-2.5 flex items-center justify-end gap-1.5 border-t border-white/[0.06] pt-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  {note.status === "open" && (
                    <button
                      data-testid={`btn-resolve-${note.id}`}
                      onClick={() => props.onUpdateStatus(note.id, "resolved", t("已人工/AI 标记完成修改", "Marked resolved"))}
                      className="flex items-center gap-1 rounded-full bg-[#0f291e] px-2.5 py-1 text-[10px] font-medium text-[#81c995] transition hover:bg-[#173d2d]"
                    >
                      <CheckCircle2 className="h-3 w-3" /> {t("标记已改", "Resolve")}
                    </button>
                  )}

                  {note.status === "resolved" && (
                    <>
                      <button
                        data-testid="btn-approve-note"
                        onClick={() => props.onUpdateStatus(note.id, "approved")}
                        className="flex items-center gap-1 rounded-full bg-[#81c995] px-3 py-1 text-[10px] font-semibold text-[#0c2616] transition hover:bg-[#9cd7ac]"
                      >
                        <Check className="h-3 w-3" /> {t("验收通过", "Approve")}
                      </button>
                      <button
                        onClick={() => props.onUpdateStatus(note.id, "open")}
                        className="flex items-center gap-1 rounded-full bg-[#2b220d] px-2.5 py-1 text-[10px] text-[#fdd663] transition hover:bg-[#3d3014]"
                      >
                        <RotateCcw className="h-3 w-3" /> {t("打回", "Reopen")}
                      </button>
                    </>
                  )}

                  {note.status === "approved" && (
                    <button
                      onClick={() => props.onUpdateStatus(note.id, "open")}
                      className="flex items-center gap-1 rounded-full bg-[#282a2c] px-2.5 py-1 text-[10px] text-[#c4c7c5] transition hover:bg-[#333537]"
                    >
                      <RotateCcw className="h-3 w-3" /> {t("重开", "Reopen")}
                    </button>
                  )}

                  <button
                    onClick={() => props.onDeleteNote(note.id)}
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
    </aside>
  );
}
