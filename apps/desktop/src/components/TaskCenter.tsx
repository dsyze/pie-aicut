import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  ExternalLink,
  Film,
  FolderOpen,
  Layers,
  Mic,
  Plus,
  RefreshCw,
  RotateCw,
  ScanEye,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from "lucide-react";
import { formatBytes, formatEta } from "../editor/download-manager";
import type { ExportAspect, ExportBatchResult } from "../editor/export-batch";
import {
  cancelBackgroundTask,
  clearFinishedBackgroundTasks,
  closeTaskCenterPopover,
  isTaskActive,
  removeBackgroundTask,
  retryBackgroundTask,
  toggleTaskCenterPopover,
  updateTasksConfig,
  useTaskManagerState,
  type BackgroundTaskDto,
  type BackgroundTaskKind,
  type BackgroundTaskStatus,
} from "../editor/task-manager";
import { useI18n, type Locale } from "../i18n";
import { isTauriRuntime, openLocalPath, revealInExplorer } from "../tauri-bridge";

function taskStatusLabel(status: BackgroundTaskStatus, stage: string, locale: Locale): string {
  const zh = locale !== "en";
  switch (status) {
    case "queued":
      return zh ? "排队中" : "Queued";
    case "running":
      if (stage === "preparing") return zh ? "准备渲染" : "Preparing";
      if (stage === "rendering") return zh ? "后台渲染" : "Rendering";
      if (stage === "transcribing") return zh ? "语音转写" : "Transcribing";
      if (stage === "indexing") return zh ? "视觉索引" : "Indexing";
      if (stage === "analyzing") return zh ? "口播分析" : "Analyzing";
      if (stage === "transcoding") return zh ? "代理转码" : "Transcoding";
      if (stage === "synthesizing") return zh ? "配音合成" : "Synthesizing";
      return zh ? "执行中" : "Running";
    case "muxing":
      return zh ? "混音封装" : "Muxing Audio";
    case "done":
      return zh ? "已完成" : "Done";
    case "failed":
      return zh ? "失败" : "Failed";
    case "cancelled":
      return zh ? "已取消" : "Cancelled";
  }
}

function TaskKindIcon(props: { kind: BackgroundTaskKind; className?: string }) {
  const cls = props.className ?? "h-3.5 w-3.5";
  switch (props.kind) {
    case "export":
      return <Film className={cls} />;
    case "transcribe":
      return <Mic className={cls} />;
    case "visual-index":
      return <ScanEye className={cls} />;
    case "talking-head":
      return <Sparkles className={cls} />;
    case "video-proxy":
      return <Cpu className={cls} />;
    case "synthesize-voice":
      return <Volume2 className={cls} />;
  }
}

function CircularProgressRing(props: {
  progress: number | null;
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const size = props.size ?? 14;
  const stroke = props.strokeWidth ?? 2;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const indeterminate = props.progress == null;
  const clamped = props.progress == null ? 0.28 : Math.min(1, Math.max(0.04, props.progress));
  const dashOffset = circumference * (1 - clamped);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={`${indeterminate ? "animate-spin" : "-rotate-90"} shrink-0 ${props.className ?? ""}`}
      aria-hidden="true"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.22}
        strokeWidth={stroke}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
      />
    </svg>
  );
}

/**
 * TitleBar trigger pill for the unified Background Task & Batch Export Queue Center.
 */
export function TaskCenterTitleBarTrigger() {
  const { locale, t } = useI18n();
  const state = useTaskManagerState();
  const { summary, aggregateProgress, unreadDoneCount, unreadFailedCount, popoverOpen } = state;
  const activeCount = summary.totalActiveCount;
  const hasFailed = unreadFailedCount > 0;
  const hasDone = unreadDoneCount > 0;

  const pctText =
    aggregateProgress != null && activeCount > 0
      ? `${Math.round(aggregateProgress * 100)}%`
      : null;

  const tooltip =
    activeCount > 0
      ? t(
          `后台任务队列：${summary.activeExportCount + summary.queuedExportCount} 个导出，${summary.activeAiCount + summary.queuedAiCount} 个 AI/媒体任务（可边导出边剪辑）`,
          `Background queue: ${summary.activeExportCount + summary.queuedExportCount} export(s), ${summary.activeAiCount + summary.queuedAiCount} AI/media job(s)`,
        )
      : t(
          "后台任务与批量导出队列（支持边导出边剪辑与 AI 多路并行）",
          "Background Tasks & Batch Export Queue (edit while exporting)",
        );

  return (
    <button
      type="button"
      data-testid="btn-task-center"
      onClick={() => toggleTaskCenterPopover()}
      title={tooltip}
      className={`relative flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
        popoverOpen
          ? "border-[#a8c7fa]/60 bg-[#a8c7fa]/18 text-[#e3e3e3]"
          : activeCount > 0
            ? "border-[#a8c7fa]/45 bg-[#1b2433] text-[#a8c7fa] hover:bg-[#232f42]"
            : hasFailed
              ? "border-[#f28b82]/45 bg-[#331b1b] text-[#f28b82] hover:bg-[#3f2222]"
              : "border-white/[0.1] bg-[#1e1f20] text-[#c4c7c5] hover:border-white/25 hover:text-white"
      }`}
    >
      {activeCount > 0 ? (
        <CircularProgressRing progress={aggregateProgress} size={13} strokeWidth={2} />
      ) : (
        <Layers className="h-3.5 w-3.5 shrink-0" />
      )}
      <span className="hidden sm:inline">
        {activeCount > 0
          ? pctText
            ? `${locale === "en" ? "Queue" : "后台"} ${pctText}`
            : locale === "en"
              ? `Queue (${activeCount})`
              : `后台 (${activeCount})`
          : locale === "en"
            ? "Queue"
            : "导出队列"}
      </span>
      {activeCount > 0 && (
        <span className="rounded-full bg-[#a8c7fa]/20 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-[#a8c7fa]">
          {activeCount}
        </span>
      )}
      {activeCount === 0 && (hasDone || hasFailed) && (
        <span
          className={`h-2 w-2 rounded-full ${hasFailed ? "bg-[#f28b82]" : "bg-[#81c995]"}`}
        />
      )}
    </button>
  );
}

interface TaskCenterPopoverProps {
  canEnqueueCurrentProject?: boolean;
  currentProjectTitle?: string;
  exportMode: ExportAspect | "dual";
  onEnqueueCurrentProject?: (aspects: ExportAspect[]) => Promise<ExportBatchResult>;
}

const exportAspects: ExportAspect[] = ["16:9", "9:16"];

export function TaskCenterPopover(props: TaskCenterPopoverProps) {
  const { locale, t } = useI18n();
  const state = useTaskManagerState();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<"all" | "export" | "ai">("all");
  const [enqueuing, setEnqueuing] = useState(false);
  const [selection, setSelection] = useState<ExportAspect[] | null>(null);
  const [enqueueError, setEnqueueError] = useState<string | null>(null);
  const selected = selection ?? (props.exportMode === "dual" ? exportAspects : [props.exportMode]);

  useEffect(() => {
    setSelection(null);
    setEnqueueError(null);
  }, [props.exportMode, props.currentProjectTitle, state.popoverOpen]);

  useEffect(() => {
    if (!state.popoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTaskCenterPopover();
    };
    const onClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest('[data-testid="btn-task-center"]')) return;
      closeTaskCenterPopover();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onClickOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onClickOutside);
    };
  }, [state.popoverOpen]);

  const filteredTasks = useMemo(() => {
    if (tab === "export") return state.tasks.filter((item) => item.kind === "export");
    if (tab === "ai") return state.tasks.filter((item) => item.kind !== "export");
    return state.tasks;
  }, [state.tasks, tab]);

  if (!state.popoverOpen) return null;

  const { summary } = state;
  const finishedCount = state.tasks.filter((x) => !isTaskActive(x.status)).length;
  const maxExports = summary.config.maxConcurrentExports;

  const handleEnqueueClick = async () => {
    if (!props.onEnqueueCurrentProject || enqueuing || !selected.length) return;
    setEnqueuing(true);
    setEnqueueError(null);
    try {
      const { jobs, errors } = await props.onEnqueueCurrentProject(selected);
      if (jobs.length) setTab("export");
      if (errors.length) {
        const accepted = jobs.map((job) => job.aspect).join(" + ");
        const prefix = accepted ? t(`${accepted} 已入队。`, `${accepted} queued. `) : "";
        setEnqueueError(prefix + errors.map(({ aspect, error }) =>
          t(`${aspect} 入队失败 · ${error}`, `${aspect} failed to queue · ${error}`),
        ).join(" / "));
        // A retry should only submit the missing output.
        setSelection(errors.map(({ aspect }) => aspect));
      }
    } catch (err) {
      setEnqueueError(t(`加入导出队列失败 · ${String(err)}`, `Export failed to queue · ${String(err)}`));
    } finally {
      setEnqueuing(false);
    }
  };

  return (
    <div
      ref={panelRef}
      data-testid="task-center-popover"
      className="fixed top-12 right-4 z-50 flex max-h-[78vh] w-[420px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-white/[0.12] bg-[#181a1d]/98 text-[#e3e3e3] shadow-2xl backdrop-blur-xl"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-[#a8c7fa]" />
          <div>
            <div className="text-xs font-semibold text-white">
              {t("后台任务与批量导出队列", "Background Tasks & Export Queue")}
            </div>
            <div className="text-[10px] text-[#9aa0a6]">
              {t(
                "独立渲染进程，边导出边剪辑，支持 AI 多工程并行",
                "Isolated render workers — edit while exporting & parallel AI jobs",
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => closeTaskCenterPopover()}
          aria-label={t("关闭任务中心", "Close task center")}
          className="rounded-lg p-1 text-[#9aa0a6] hover:bg-white/10 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Quick Action Bar: Enqueue Current Project + Export Concurrency */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#131518]/80 px-4 py-2">
        {props.canEnqueueCurrentProject && props.onEnqueueCurrentProject ? (
          <>
            <fieldset className="w-full min-w-0" disabled={enqueuing}>
              <legend className="mb-1.5 max-w-full truncate text-[11px] font-medium text-[#c4c7c5]">
                {t("导出画幅", "Export formats")} · {props.currentProjectTitle}
              </legend>
              <div className="grid grid-cols-2 gap-2">
                {exportAspects.map((aspect) => {
                  const active = selected.includes(aspect);
                  const portrait = aspect === "9:16";
                  return (
                    <label
                      key={aspect}
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] transition ${
                        active
                          ? "border-[#a8c7fa]/50 bg-[#a8c7fa]/10 text-[#dbe9ff]"
                          : "border-white/10 text-[#c4c7c5] hover:bg-white/5"
                      }`}
                    >
                      <input
                        type="checkbox"
                        data-testid={portrait ? "export-portrait" : "export-landscape"}
                        checked={active}
                        onChange={() => {
                          setSelection(exportAspects.filter((a) => a === aspect ? !active : selected.includes(a)));
                          setEnqueueError(null);
                        }}
                        className="h-3.5 w-3.5 shrink-0 accent-[#a8c7fa]"
                      />
                      <span>
                        {portrait ? t("竖屏", "Portrait") : t("横屏", "Landscape")} {aspect}
                        <span className="block font-mono text-[10px] text-[#9aa0a6]">
                          {portrait ? "1080 × 1920" : "1920 × 1080"}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
            {enqueueError && <div role="alert" className="w-full break-words text-[11px] text-[#f28b82]">{enqueueError}</div>}
            <button
              type="button"
              data-testid="btn-enqueue-current-export"
              disabled={enqueuing || selected.length === 0 || !isTauriRuntime()}
              title={isTauriRuntime() ? undefined : t("请在桌面端导出视频", "Use the desktop app to export videos")}
              onClick={() => void handleEnqueueClick()}
              className="flex items-center gap-1.5 rounded-lg bg-[#a8c7fa] px-2.5 py-1 text-[11px] font-semibold text-[#0b1218] transition hover:bg-[#bdd6ff] disabled:opacity-50"
            >
              {enqueuing ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              <span>
                {selected.length === 2 ? t("横竖双版加入队列", "Queue both formats") : t("加入导出队列", "Queue export")}
              </span>
            </button>
          </>
        ) : (
          <span className="text-[11px] text-[#9aa0a6]">
            {t("在 Studio 打开工程或由 AI 直接提交导出", "Open a project or enqueue via AI")}
          </span>
        )}

        <div className="flex items-center gap-1 text-[10px] text-[#9aa0a6]">
          <span>{t("并发导出", "Parallel")}</span>
          {[1, 2, 3].map((n) => (
            <button
              key={n}
              type="button"
              data-testid={`btn-export-concurrency-${n}`}
              onClick={() => void updateTasksConfig({ maxConcurrentExports: n })}
              className={`rounded px-1.5 py-0.5 font-mono transition ${
                maxExports === n
                  ? "bg-[#a8c7fa]/25 font-semibold text-[#a8c7fa]"
                  : "bg-white/[0.05] text-[#9aa0a6] hover:bg-white/10 hover:text-white"
              }`}
              title={t(`最多同时导出 ${n} 个成片`, `Run up to ${n} concurrent exports`)}
            >
              {n}x
            </button>
          ))}
        </div>
      </div>

      {/* Tabs + Clear */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-1.5 text-[11px]">
        <div className="flex items-center gap-1">
          {(
            [
              ["all", t("全部", "All"), state.tasks.length],
              [
                "export",
                t("导出队列", "Exports"),
                state.tasks.filter((x) => x.kind === "export").length,
              ],
              [
                "ai",
                t("AI / 媒体", "AI / Media"),
                state.tasks.filter((x) => x.kind !== "export").length,
              ],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`rounded-md px-2 py-1 transition ${
                tab === id
                  ? "bg-white/12 font-medium text-white"
                  : "text-[#9aa0a6] hover:bg-white/[0.06] hover:text-[#e3e3e3]"
              }`}
            >
              {label}
              <span className="ml-1 font-mono text-[10px] opacity-75">{count}</span>
            </button>
          ))}
        </div>

        {finishedCount > 0 && (
          <button
            type="button"
            onClick={() => void clearFinishedBackgroundTasks()}
            className="text-[10px] text-[#9aa0a6] hover:text-white"
          >
            {t("清理已完成", "Clear finished")}
          </button>
        )}
      </div>

      {/* Task List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {filteredTasks.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center text-xs text-[#9aa0a6]">
            <Layers className="mb-2 h-6 w-6 opacity-40" />
            <div>{t("暂无后台任务", "No background tasks yet")}</div>
            <div className="mt-1 text-[11px] opacity-75">
              {t(
                "点击上方按钮加入导出队列，或让 AI 批量提交成片导出与素材分析",
                "Add projects to the export queue or let AI batch-submit exports and media jobs",
              )}
            </div>
          </div>
        ) : (
          filteredTasks.map((task) => (
            <TaskItemCard key={task.jobId} task={task} locale={locale} />
          ))
        )}
      </div>
    </div>
  );
}

function TaskItemCard(props: { task: BackgroundTaskDto; locale: Locale }) {
  const { task, locale } = props;
  const zh = locale !== "en";
  const active = isTaskActive(task.status);
  const etaStr = formatEta(task.etaSec, zh ? "zh" : "en");

  const statusColor =
    task.status === "done"
      ? "text-[#81c995]"
      : task.status === "failed"
        ? "text-[#f28b82]"
        : task.status === "cancelled"
          ? "text-[#9aa0a6]"
          : "text-[#a8c7fa]";

  return (
    <div
      data-testid={`task-card-${task.jobId}`}
      className="rounded-xl border border-white/[0.08] bg-[#202226]/85 p-3 transition hover:border-white/[0.14]"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <div className={`mt-0.5 rounded-lg bg-white/[0.06] p-1.5 ${statusColor}`}>
            <TaskKindIcon kind={task.kind} className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-white" title={task.title}>
              {task.title}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-[#9aa0a6]">
              {task.kind === "export" && task.aspect && (
                <span className="rounded bg-[#a8c7fa]/10 px-1 text-[#a8c7fa]">{task.aspect}</span>
              )}
              <span className={statusColor}>
                {taskStatusLabel(task.status, task.stage, locale)}
                {task.status === "queued" && task.queuePosition
                  ? ` #${task.queuePosition}`
                  : ""}
              </span>
              {task.subtitle && <span>{task.subtitle}</span>}
              {task.encoder && <span>{task.encoder}</span>}
              {task.workerId && active && (
                <span className="rounded bg-white/[0.06] px-1 text-[#a8c7fa]/85">
                  {task.workerId.replace("render-", "")}
                </span>
              )}
              {task.bytes != null && task.bytes > 0 && <span>{formatBytes(task.bytes)}</span>}
              {task.integratedLufs != null && (
                <span>{task.integratedLufs.toFixed(1)} LUFS</span>
              )}
            </div>
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex shrink-0 items-center gap-1">
          {active && (
            <button
              type="button"
              onClick={() => void cancelBackgroundTask(task.jobId)}
              title={zh ? "取消任务" : "Cancel"}
              className="rounded-md bg-white/[0.06] px-2 py-1 text-[10px] text-[#f28b82] hover:bg-[#f28b82]/15"
            >
              {zh ? "取消" : "Cancel"}
            </button>
          )}
          {(task.status === "failed" || task.status === "cancelled") && (
            <button
              type="button"
              onClick={() => void retryBackgroundTask(task.jobId)}
              title={zh ? "重试" : "Retry"}
              className="rounded-md bg-white/[0.06] p-1 text-[#a8c7fa] hover:bg-white/15"
            >
              <RotateCw className="h-3.5 w-3.5" />
            </button>
          )}
          {task.status === "done" && task.outputPath && isTauriRuntime() && (
            <>
              <button
                type="button"
                onClick={() => void openLocalPath(task.outputPath!)}
                title={zh ? "播放成片" : "Open file"}
                className="rounded-md bg-white/[0.06] p-1 text-[#81c995] hover:bg-white/15"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void revealInExplorer(task.outputPath!)}
                title={zh ? "在文件夹中显示" : "Reveal in folder"}
                className="rounded-md bg-white/[0.06] p-1 text-[#c4c7c5] hover:bg-white/15"
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </button>
            </>
          )}
          {!active && (
            <button
              type="button"
              onClick={() => void removeBackgroundTask(task.jobId)}
              title={zh ? "移除记录" : "Remove"}
              className="rounded-md p-1 text-[#9aa0a6] hover:bg-white/10 hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar & Live Details */}
      {active && (
        <div className="mt-2">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className={`h-full rounded-full transition-all duration-200 ${
                task.status === "queued" ? "bg-[#9aa0a6]/40" : "bg-[#a8c7fa]"
              }`}
              style={{
                width: `${
                  task.status === "queued"
                    ? 8
                    : Math.max(3, Math.min(100, task.percent || 0))
                }%`,
              }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#9aa0a6]">
            <span>
              {task.kind === "export" && task.totalFrames
                ? `${Math.round(task.percent)}% · ${task.renderedFrames ?? 0}/${task.totalFrames} ${zh ? "帧" : "frames"}`
                : task.message ?? `${Math.round(task.percent)}%`}
            </span>
            <span>
              {etaStr
                ? `${zh ? "约剩" : "ETA"} ${etaStr}`
                : task.elapsedSec > 0
                  ? `${task.elapsedSec.toFixed(1)}s`
                  : ""}
            </span>
          </div>
        </div>
      )}

      {task.status === "done" && task.outputPath && (
        <div
          className="mt-1.5 flex items-center gap-1 truncate font-mono text-[10px] text-[#81c995]/90"
          title={task.outputPath}
        >
          <CheckCircle2 className="h-3 w-3 shrink-0" />
          <span className="truncate">{task.outputPath}</span>
        </div>
      )}

      {task.status === "failed" && task.error && (
        <div
          className="mt-1.5 flex items-start gap-1 text-[10px] text-[#f28b82]"
          title={task.error}
        >
          <AlertCircle className="mt-0.5 h-3 w-3 shrink-0" />
          <span className="line-clamp-2 break-all">{task.error}</span>
        </div>
      )}
    </div>
  );
}
