import { useRef, useState } from "react";
import type { MappieProject } from "@mappie/schema";
import {
  Check,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Flag,
  MessageSquarePlus,
  PanelRightClose,
  RefreshCw,
  RotateCcw,
  SquareDashedMousePointer,
  Trash2,
  Upload,
} from "lucide-react";
import {
  formatTimecode,
  type RegionBox,
  type ReviewNote,
  type ReviewNoteStatus,
} from "../editor/review-notes";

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
  hotReloadEnabled: boolean;
  hotReloadStatus: string | null;
  onToggleComposer: (open: boolean) => void;
  onChangeDraftComment: (val: string) => void;
  onToggleDrawBox: () => void;
  onClearDraftRegionBox: () => void;
  onSubmitNote: () => void;
  onSelectNote: (note: ReviewNote) => void;
  onUpdateStatus: (id: string, status: ReviewNoteStatus, agentReply?: string) => void;
  onDeleteNote: (id: string) => void;
  onCopyAiPacket: () => Promise<boolean> | boolean;
  onExportNotesJson: () => void;
  onImportNotesJson: (raw: string) => void;
  onToggleHotReload: () => void;
  onCollapse: () => void;
}

export function ReviewFeedPanel(props: ReviewFeedPanelProps) {
  const [filter, setFilter] = useState<"all" | ReviewNoteStatus>("all");
  const [copiedAi, setCopiedAi] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const counts = {
    open: props.notes.filter((n) => n.status === "open").length,
    resolved: props.notes.filter((n) => n.status === "resolved").length,
    approved: props.notes.filter((n) => n.status === "approved").length,
  };

  const visibleNotes =
    filter === "all" ? props.notes : props.notes.filter((n) => n.status === filter);

  const handleCopyAi = async () => {
    const ok = await props.onCopyAiPacket();
    if (ok) {
      setCopiedAi(true);
      setTimeout(() => setCopiedAi(false), 1800);
    }
  };

  return (
    <aside
      data-testid="review-feed-panel"
      className="flex h-full w-84 shrink-0 flex-col border-l border-white/10 bg-[#111720] text-[#e7e2d8]"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.notes.json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) f.text().then(props.onImportNotesJson);
          e.target.value = "";
        }}
      />

      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/10 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Flag className="h-4 w-4 text-[#e8c87a]" />
          <span className="text-xs font-bold tracking-wide text-white">导演审片备注</span>
          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
            待改 {counts.open}
          </span>
          {counts.resolved > 0 && (
            <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
              待验 {counts.resolved}
            </span>
          )}
        </div>
        <button
          onClick={props.onCollapse}
          title="收起备注栏"
          className="rounded p-1 text-[#94a3b8] hover:bg-white/10 hover:text-white"
        >
          <PanelRightClose className="h-4 w-4" />
        </button>
      </div>

      {/* Sync / AI Export Action Strip */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-white/10 bg-[#0d1219] px-3 py-2">
        <button
          data-testid="btn-copy-ai-notes"
          onClick={() => void handleCopyAi()}
          className="flex flex-1 items-center justify-center gap-1 rounded bg-[#3f9a8c] px-2.5 py-1.5 text-[11px] font-semibold text-[#0b1218] transition hover:bg-[#4eb3a3]"
        >
          {copiedAi ? <Check className="h-3.5 w-3.5" /> : <ClipboardCopy className="h-3.5 w-3.5" />}
          {copiedAi ? "已复制审阅包" : "复制给 AI 改片"}
        </button>

        <button
          onClick={props.onExportNotesJson}
          title="导出 review.notes.json"
          className="flex items-center gap-1 rounded border border-white/10 bg-[#17202b] px-2 py-1.5 text-[11px] text-[#cbd5e1] hover:bg-[#202c3b]"
        >
          <Download className="h-3 w-3" /> 导出
        </button>

        <button
          onClick={() => fileInputRef.current?.click()}
          title="导入 AI 更新后的 review.notes.json"
          className="flex items-center gap-1 rounded border border-white/10 bg-[#17202b] px-2 py-1.5 text-[11px] text-[#cbd5e1] hover:bg-[#202c3b]"
        >
          <Upload className="h-3 w-3" /> 导入
        </button>
      </div>

      {/* Hot-reload indicator + Filter tabs */}
      <div className="flex items-center justify-between border-b border-white/10 px-3 py-1.5 text-[11px]">
        <div className="flex items-center gap-1">
          {(
            [
              ["all", `全部 (${props.notes.length})`],
              ["open", `待改 (${counts.open})`],
              ["resolved", `待验 (${counts.resolved})`],
              ["approved", `通过 (${counts.approved})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                filter === key
                  ? "bg-[#222d3b] font-semibold text-white"
                  : "text-[#94a3b8] hover:text-white"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          onClick={props.onToggleHotReload}
          title="开启后将自动监听桌面端 project.mappie.json 与 review.notes.json 外部改动"
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[#94a3b8] hover:bg-white/5 hover:text-white"
        >
          <RefreshCw className={`h-2.5 w-2.5 ${props.hotReloadEnabled ? "text-emerald-400" : ""}`} />
          <span>{props.hotReloadEnabled ? "热重载" : "手动"}</span>
        </button>
      </div>

      {props.hotReloadStatus && (
        <div className="border-b border-emerald-500/20 bg-emerald-500/10 px-3 py-1 text-[10px] text-emerald-300">
          {props.hotReloadStatus}
        </div>
      )}

      {/* Quick Composer */}
      {props.composerOpen ? (
        <div className="border-b border-[#e8c87a]/30 bg-[#161e2a] p-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="rounded bg-[#e8c87a]/20 px-1.5 py-0.5 font-mono font-bold text-[#e8c87a]">
                {formatTimecode(props.currentTime)}
              </span>
              <span className="truncate font-mono text-[10px] text-[#86d0c2]">
                {props.activeSceneId} {props.activeSceneTitle}
              </span>
            </div>
            <button
              onClick={() => props.onToggleComposer(false)}
              className="text-[10px] text-[#94a3b8] hover:text-white"
            >
              取消
            </button>
          </div>

          <div className="mb-2 flex items-center justify-between gap-2 text-[10px]">
            {props.draftRegionBox ? (
              <div className="flex flex-1 items-center justify-between rounded border border-red-400/40 bg-red-500/10 px-2 py-1 font-mono text-red-200">
                <span>
                  已框选区域 [{props.draftRegionBox.map((n) => n.toFixed(2)).join(", ")}]
                </span>
                <button
                  onClick={props.onClearDraftRegionBox}
                  className="ml-2 text-red-300 hover:text-white"
                >
                  清除
                </button>
              </div>
            ) : (
              <button
                onClick={props.onToggleDrawBox}
                className={`flex items-center gap-1 rounded border px-2 py-1 text-[10px] transition ${
                  props.isDrawingBox
                    ? "border-red-400 bg-red-500/20 text-red-200"
                    : "border-white/15 bg-white/5 text-[#cbd5e1] hover:bg-white/10"
                }`}
              >
                <SquareDashedMousePointer className="h-3 w-3" />
                {props.isDrawingBox ? "请在左侧画布拖出红框…" : "附带画布圈选区 (B)"}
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
            placeholder="写下你的修改意见，例如：这里镜头推太快，武昌地名有点挡长江..."
            className="w-full rounded-md border border-white/15 bg-[#0b1017] p-2 text-xs text-white outline-none focus:border-[#e8c87a]"
          />

          <div className="mt-2 flex items-center justify-between">
            <span className="text-[10px] text-[#64748b]">Enter 直接保存 · Shift+Enter 换行</span>
            <button
              data-testid="btn-submit-note"
              disabled={!props.draftComment.trim()}
              onClick={props.onSubmitNote}
              className="rounded-md bg-[#e8c87a] px-3 py-1 text-xs font-bold text-[#0b1218] transition hover:bg-[#f2d68d] disabled:opacity-40"
            >
              保存备注
            </button>
          </div>
        </div>
      ) : (
        <div className="border-b border-white/10 p-2.5">
          <button
            onClick={() => props.onToggleComposer(true)}
            className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-[#e8c87a]/45 bg-[#e8c87a]/8 py-1.5 text-xs font-medium text-[#e8c87a] transition hover:bg-[#e8c87a]/15"
          >
            <MessageSquarePlus className="h-3.5 w-3.5" /> 在当前时间 {formatTimecode(props.currentTime)} 写备注 (M)
          </button>
        </div>
      )}

      {/* Notes Feed */}
      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {visibleNotes.length === 0 ? (
          <div className="rounded-lg border border-white/10 bg-[#0d1219] p-4 text-center text-xs leading-relaxed text-[#94a3b8]">
            当前暂无{filter === "all" ? "" : "该状态"}审片备注。
            <br />
            播放或拖动下方时间轴，按 <kbd className="rounded bg-white/10 px-1 py-0.5 font-mono text-[10px] text-[#e8c87a]">M</kbd> 随时记下修改意见，再一键复制给 AI 处理。
          </div>
        ) : (
          visibleNotes.map((note) => {
            const isSelected = note.id === props.selectedNoteId;
            const badge =
              note.status === "open"
                ? { text: "待 AI 改", cls: "bg-amber-500/20 text-amber-300" }
                : note.status === "resolved"
                  ? { text: "AI 已改待验", cls: "bg-emerald-500/20 text-emerald-300" }
                  : { text: "已通过", cls: "bg-slate-600/30 text-slate-300" };

            return (
              <div
                key={note.id}
                data-testid={`review-card-${note.id}`}
                onClick={() => props.onSelectNote(note)}
                className={`cursor-pointer rounded-lg border p-2.5 transition ${
                  isSelected
                    ? "border-[#e8c87a]/70 bg-[#172130]"
                    : "border-white/10 bg-[#0d1219] hover:border-white/25 hover:bg-[#131a24]"
                }`}
              >
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-bold text-white">{note.id}</span>
                    <span className="rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] text-[#e8c87a]">
                      {formatTimecode(note.timeSec)}
                    </span>
                    <span className="font-mono text-[10px] text-[#86d0c2]">{note.sceneId}</span>
                  </div>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}>
                    {badge.text}
                  </span>
                </div>

                {note.captionExcerpt && (
                  <div className="mb-1 truncate text-[10px] text-[#64748b]">
                    台词：{note.captionExcerpt}
                  </div>
                )}

                {note.regionBox && (
                  <div className="mb-1 inline-flex items-center gap-1 rounded bg-red-500/12 px-1.5 py-0.5 font-mono text-[10px] text-red-300">
                    <SquareDashedMousePointer className="h-2.5 w-2.5" />
                    画面区域 [{note.regionBox.map((n) => n.toFixed(2)).join(", ")}]
                  </div>
                )}

                <p className="text-xs leading-relaxed text-[#f1f5f9]">{note.comment}</p>

                {note.agentReply && (
                  <div className="mt-1.5 rounded border border-emerald-500/25 bg-emerald-500/10 px-2 py-1 text-[11px] text-emerald-200">
                    AI 回复：{note.agentReply}
                  </div>
                )}

                <div
                  className="mt-2 flex items-center justify-end gap-1.5 border-t border-white/5 pt-1.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  {note.status === "open" && (
                    <button
                      data-testid={`btn-resolve-${note.id}`}
                      onClick={() => props.onUpdateStatus(note.id, "resolved", "已人工/AI 标记完成修改")}
                      className="flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <CheckCircle2 className="h-3 w-3" /> 标记已改
                    </button>
                  )}

                  {note.status === "resolved" && (
                    <>
                      <button
                        data-testid="btn-approve-note"
                        onClick={() => props.onUpdateStatus(note.id, "approved")}
                        className="flex items-center gap-1 rounded bg-emerald-500 px-2 py-0.5 text-[10px] font-bold text-[#0b1218] hover:bg-emerald-400"
                      >
                        <Check className="h-3 w-3" /> 验收通过
                      </button>
                      <button
                        onClick={() => props.onUpdateStatus(note.id, "open")}
                        className="flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-300 hover:bg-amber-500/25"
                      >
                        <RotateCcw className="h-3 w-3" /> 打回
                      </button>
                    </>
                  )}

                  {note.status === "approved" && (
                    <button
                      onClick={() => props.onUpdateStatus(note.id, "open")}
                      className="flex items-center gap-1 rounded bg-white/5 px-2 py-0.5 text-[10px] text-[#94a3b8] hover:bg-white/10 hover:text-white"
                    >
                      <RotateCcw className="h-3 w-3" /> 重开
                    </button>
                  )}

                  <button
                    onClick={() => props.onDeleteNote(note.id)}
                    title="删除此备注"
                    className="rounded p-1 text-[#64748b] hover:bg-red-500/15 hover:text-red-300"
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
