import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  HardDriveDownload,
  Package,
  Puzzle,
  RefreshCw,
  RotateCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  cancelDownload,
  clearFinishedDownloads,
  formatBytes,
  formatEta,
  formatSpeed,
  isDownloadActive,
  openDownloadPopover,
  closeDownloadPopover,
  removeDownload,
  retryDownload,
  toggleDownloadPopover,
  useDownloadManagerState,
  type DownloadKind,
  type DownloadStatus,
  type DownloadTask,
} from "../editor/download-manager";
import { useI18n, type Locale } from "../i18n";
import { isTauriRuntime, openLocalPath, revealInExplorer } from "../tauri-bridge";

function statusLabel(status: DownloadStatus, locale: Locale): string {
  const zh = locale !== "en";
  switch (status) {
    case "queued":
      return zh ? "排队中" : "Queued";
    case "downloading":
      return zh ? "下载中" : "Downloading";
    case "verifying":
      return zh ? "校验 SHA-256" : "Verifying";
    case "extracting":
      return zh ? "正在解压" : "Extracting";
    case "completed":
      return zh ? "已完成" : "Completed";
    case "cancelled":
      return zh ? "已暂停/取消" : "Cancelled";
    case "failed":
      return zh ? "下载失败" : "Failed";
  }
}

function KindIcon(props: { kind: DownloadKind; className?: string }) {
  const cls = props.className ?? "h-3.5 w-3.5";
  switch (props.kind) {
    case "asset":
      return <Package className={cls} />;
    case "plugin":
      return <Puzzle className={cls} />;
    case "app-update":
      return <ArrowDownToLine className={cls} />;
    case "runtime-binary":
      return <Cpu className={cls} />;
    case "model":
      return <Sparkles className={cls} />;
    case "geopack":
      return <Globe className={cls} />;
    default:
      return <HardDriveDownload className={cls} />;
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
  const clamped = props.progress == null ? 0.3 : Math.min(1, Math.max(0.04, props.progress));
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
        className="transition-[stroke-dashoffset] duration-150 ease-out"
      />
    </svg>
  );
}

function safeHostLabel(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

function isUsingFallbackUrl(task: DownloadTask): boolean {
  return Boolean(task.activeUrl && task.url && task.activeUrl !== task.url);
}

// ── 1. TitleBar Status Trigger Pill ───────────────────────────────────────────

export function DownloadTitleBarTrigger() {
  const { locale, t } = useI18n();
  const { tasks, summary, popoverOpen } = useDownloadManagerState();

  if (tasks.length === 0) return null;

  const hasActive = summary.activeCount > 0;
  const hasFailed = !hasActive && summary.failedCount > 0;
  const highlightCompleted = !hasActive && !hasFailed && summary.unreadCompletedCount > 0;

  let pillClass =
    "border-white/[0.1] bg-[#1b1c1e] text-[#c4c7c5] hover:border-white/[0.2] hover:bg-[#282a2c] hover:text-white";
  if (hasActive) {
    pillClass =
      "border-[#a8c7fa]/40 bg-[#172336]/95 text-[#c2e7ff] hover:border-[#a8c7fa]/65 hover:bg-[#1e2f48]";
  } else if (hasFailed) {
    pillClass =
      "border-[#f28b82]/40 bg-[#311817]/90 text-[#f28b82] hover:border-[#f28b82]/65 hover:bg-[#3e1e1c]";
  } else if (highlightCompleted) {
    pillClass =
      "border-[#81c995]/45 bg-[#13291c]/95 text-[#81c995] hover:border-[#81c995]/70 hover:bg-[#193524]";
  }

  const pct =
    summary.aggregateProgress != null ? `${Math.round(summary.aggregateProgress * 100)}%` : null;

  let label: string;
  if (hasActive) {
    if (summary.activeCount === 1) {
      label = pct ?? t("下载中", "Downloading");
    } else {
      label = pct
        ? t(`${summary.activeCount} 项 · ${pct}`, `${summary.activeCount} · ${pct}`)
        : t(`下载 ${summary.activeCount}`, `${summary.activeCount} Active`);
    }
  } else if (hasFailed) {
    label = t(`下载失败 (${summary.failedCount})`, `${summary.failedCount} Failed`);
  } else if (highlightCompleted) {
    label = t(`已完成 (${summary.completedCount})`, `Done (${summary.completedCount})`);
  } else {
    label = t(`下载 (${summary.totalCount})`, `Downloads (${summary.totalCount})`);
  }

  const speedTitle =
    hasActive && summary.totalSpeedBps > 0
      ? ` · ${formatSpeed(summary.totalSpeedBps)}`
      : "";
  const tooltip = hasActive
    ? `${t("下载管理", "Downloads")} (${summary.activeCount}${speedTitle})`
    : locale === "en"
      ? "Open Download Manager"
      : "打开下载管理面板";

  return (
    <button
      type="button"
      data-testid="titlebar-download-pill"
      aria-expanded={popoverOpen}
      onClick={toggleDownloadPopover}
      title={tooltip}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
        popoverOpen ? "ring-1 ring-[#a8c7fa]/50" : ""
      } ${pillClass}`}
    >
      {hasActive ? (
        <CircularProgressRing progress={summary.aggregateProgress} size={13} strokeWidth={2} />
      ) : hasFailed ? (
        <AlertCircle className="h-3 w-3 shrink-0 text-[#f28b82]" />
      ) : (
        <CheckCircle2
          className={`h-3 w-3 shrink-0 ${highlightCompleted ? "text-[#81c995]" : "text-[#9aa0a6]"}`}
        />
      )}
      <span className="font-mono">{label}</span>
    </button>
  );
}

// ── 2. Anchored Download Manager Popover ──────────────────────────────────────

type PopoverFilter = "all" | "active" | "completed" | "failed";

export function DownloadManagerPopover() {
  const { locale, t } = useI18n();
  const { tasks, summary, popoverOpen } = useDownloadManagerState();
  const [filter, setFilter] = useState<PopoverFilter>("all");
  const panelRef = useRef<HTMLDivElement | null>(null);
  const inDesktop = isTauriRuntime();

  useEffect(() => {
    if (!popoverOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeDownloadPopover();
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest('[data-testid="titlebar-download-pill"]')) return;
      closeDownloadPopover();
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
    };
  }, [popoverOpen]);

  const filteredTasks = useMemo(() => {
    switch (filter) {
      case "active":
        return tasks.filter((item) => isDownloadActive(item.status));
      case "completed":
        return tasks.filter((item) => item.status === "completed");
      case "failed":
        return tasks.filter((item) => item.status === "failed" || item.status === "cancelled");
      default:
        return tasks;
    }
  }, [tasks, filter]);

  if (!popoverOpen) return null;

  const hasClearable = summary.completedCount > 0 || summary.failedCount > 0 || summary.cancelledCount > 0;

  return (
    <div
      ref={panelRef}
      data-testid="download-manager-popover"
      role="dialog"
      aria-label={t("下载管理中心", "Download Manager")}
      className="fixed top-14 right-4 z-50 flex max-h-[min(78vh,620px)] w-[410px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-3xl border border-white/[0.12] bg-[#1a1b1d] text-[#e3e3e3] shadow-[0_24px_80px_rgba(0,0,0,0.7)]"
    >
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#242628] ring-1 ring-white/[0.08]">
            <Download className="h-3.5 w-3.5 text-[#a8c7fa]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-[#f1f3f4]">
                {t("下载管理", "Downloads")}
              </span>
              {summary.activeCount > 0 && summary.totalSpeedBps > 0 && (
                <span className="rounded-full bg-[#172336] px-2 py-0.5 font-mono text-[10px] text-[#a8c7fa]">
                  {formatSpeed(summary.totalSpeedBps)}
                </span>
              )}
            </div>
            <div className="text-[10px] text-[#8e918f]">
              {summary.activeCount > 0
                ? t(
                    `${summary.activeCount} 项进行中 · 共 ${summary.totalCount} 项`,
                    `${summary.activeCount} active · ${summary.totalCount} total`,
                  )
                : t(`共 ${summary.totalCount} 项任务`, `${summary.totalCount} tasks`)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          {hasClearable && (
            <button
              type="button"
              data-testid="btn-downloads-clear"
              onClick={() => void clearFinishedDownloads(summary.completedCount === 0)}
              title={
                summary.completedCount > 0
                  ? t("清空已完成任务", "Clear completed tasks")
                  : t("清空失败/已取消任务", "Clear failed/cancelled tasks")
              }
              className="rounded-full px-2.5 py-1 text-[10px] font-medium text-[#9aa0a6] transition hover:bg-white/[0.07] hover:text-[#e3e3e3]"
            >
              {summary.completedCount > 0
                ? t("清空已完成", "Clear Done")
                : t("清空记录", "Clear All")}
            </button>
          )}
          <button
            type="button"
            data-testid="btn-downloads-close"
            onClick={closeDownloadPopover}
            title={t("关闭", "Close")}
            className="rounded-full p-1.5 text-[#9aa0a6] transition hover:bg-white/[0.08] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Filter Pills */}
      {tasks.length > 1 && (
        <div className="flex items-center gap-1 border-b border-white/[0.06] bg-[#141517] px-4 py-2 text-[10px]">
          {(
            [
              ["all", t(`全部 (${tasks.length})`, `All (${tasks.length})`)],
              ["active", t(`进行中 (${summary.activeCount})`, `Active (${summary.activeCount})`)],
              ["completed", t(`已完成 (${summary.completedCount})`, `Done (${summary.completedCount})`)],
              [
                "failed",
                t(
                  `异常 (${summary.failedCount + summary.cancelledCount})`,
                  `Stopped (${summary.failedCount + summary.cancelledCount})`,
                ),
              ],
            ] as Array<[PopoverFilter, string]>
          ).map(([id, text]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilter(id)}
              className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                filter === id
                  ? "bg-[#282a2c] text-[#e3e3e3]"
                  : "text-[#8e918f] hover:bg-white/[0.05] hover:text-[#c4c7c5]"
              }`}
            >
              {text}
            </button>
          ))}
        </div>
      )}

      {/* Task List */}
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {filteredTasks.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.08] bg-[#131314]/70 py-10 text-center text-xs text-[#8e918f]">
            {tasks.length === 0
              ? t("当前没有下载任务", "No active or recent downloads")
              : t("该分类下暂无任务", "No downloads match this filter")}
          </div>
        ) : (
          filteredTasks.map((task) => {
            const active = isDownloadActive(task.status);
            const isPctKnown = task.progress != null && Number.isFinite(task.progress);
            const pctValue = isPctKnown ? Math.round(task.progress! * 100) : null;
            const etaText = formatEta(task.etaSec, locale);
            const fallbackHost = isUsingFallbackUrl(task) ? safeHostLabel(task.activeUrl) : null;

            return (
              <div
                key={task.id}
                data-testid={`download-task-row-${task.id}`}
                className="rounded-2xl border border-white/[0.07] bg-[#131314] p-3 text-xs transition hover:border-white/[0.12]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-start gap-2.5">
                    <div
                      className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                        task.status === "completed"
                          ? "bg-[#13291c] text-[#81c995]"
                          : task.status === "failed"
                            ? "bg-[#311817] text-[#f28b82]"
                            : task.status === "cancelled"
                              ? "bg-[#2b220d] text-[#fdd663]"
                              : "bg-[#1a2234] text-[#a8c7fa]"
                      }`}
                    >
                      <KindIcon kind={task.kind} className="h-3.5 w-3.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate font-medium text-[#f1f3f4]">{task.title}</span>
                      </div>
                      {task.subtitle && (
                        <div className="mt-0.5 truncate font-mono text-[10px] text-[#8e918f]">
                          {task.subtitle}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex shrink-0 items-center gap-1">
                    {active && (
                      <button
                        type="button"
                        data-testid={`btn-download-cancel-${task.id}`}
                        onClick={() => void cancelDownload(task.id)}
                        title={t("取消下载", "Cancel download")}
                        className="rounded-full p-1 text-[#9aa0a6] transition hover:bg-white/[0.08] hover:text-white"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {(task.status === "failed" || task.status === "cancelled") && (
                      <button
                        type="button"
                        data-testid={`btn-download-retry-${task.id}`}
                        onClick={() => void retryDownload(task.id)}
                        title={
                          task.resumable && task.downloadedBytes > 0
                            ? t("继续断点下载", "Resume download")
                            : t("重试下载", "Retry download")
                        }
                        className="rounded-full p-1 text-[#a8c7fa] transition hover:bg-[#1a2234] hover:text-white"
                      >
                        <RotateCw className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {task.status === "completed" && task.openPath && inDesktop && (
                      <button
                        type="button"
                        data-testid={`btn-download-open-${task.id}`}
                        onClick={() => void openLocalPath(task.openPath!)}
                        title={t("打开/运行文件", "Open file")}
                        className="rounded-full p-1 text-[#81c995] transition hover:bg-[#13291c] hover:text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {task.status === "completed" && task.destPath && inDesktop && (
                      <button
                        type="button"
                        data-testid={`btn-download-reveal-${task.id}`}
                        onClick={() => void revealInExplorer(task.destPath!)}
                        title={t("打开所在目录", "Show in folder")}
                        className="rounded-full p-1 text-[#c4c7c5] transition hover:bg-white/[0.08] hover:text-white"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                    )}

                    {!active && (
                      <button
                        type="button"
                        data-testid={`btn-download-remove-${task.id}`}
                        onClick={() => void removeDownload(task.id)}
                        title={t("移除记录", "Remove")}
                        className="rounded-full p-1 text-[#6e7275] transition hover:bg-[#311817] hover:text-[#f28b82]"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Progress Bar */}
                {(active || (task.status === "cancelled" && task.downloadedBytes > 0)) && (
                  <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                    {isPctKnown && task.status !== "verifying" ? (
                      <div
                        className={`h-full rounded-full transition-[width] duration-150 ${
                          task.status === "cancelled"
                            ? "bg-[#fdd663]/75"
                            : task.status === "extracting"
                              ? "bg-gradient-to-r from-[#8E6BFF] to-[#81c995]"
                              : "bg-gradient-to-r from-[#4285F4] to-[#a8c7fa]"
                        }`}
                        style={{ width: `${Math.max(3, pctValue ?? 0)}%` }}
                      />
                    ) : (
                      <div className="h-full w-1/3 animate-pulse rounded-full bg-[#a8c7fa]/80" />
                    )}
                  </div>
                )}

                {/* Metrics & Status Row */}
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-medium ${
                        task.status === "completed"
                          ? "text-[#81c995]"
                          : task.status === "failed"
                            ? "text-[#f28b82]"
                            : task.status === "cancelled"
                              ? "text-[#fdd663]"
                              : "text-[#a8c7fa]"
                      }`}
                    >
                      {statusLabel(task.status, locale)}
                    </span>
                    {fallbackHost && active && (
                      <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] text-[#9aa0a6]">
                        {t("备用源", "Mirror")}: {fallbackHost}
                      </span>
                    )}
                    {task.status === "cancelled" && task.resumable && task.downloadedBytes > 0 && (
                      <span className="rounded bg-[#2b220d] px-1.5 py-0.5 text-[9px] text-[#fdd663]">
                        {t("支持断点续传", "Resumable")}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 font-mono text-[#9aa0a6]">
                    {(task.downloadedBytes > 0 || (task.totalBytes != null && task.totalBytes > 0)) && (
                      <span>
                        {task.totalBytes != null && task.totalBytes > 0
                          ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
                          : formatBytes(task.downloadedBytes)}
                      </span>
                    )}
                    {task.status === "downloading" && task.speedBps > 0 && (
                      <span className="text-[#c4c7c5]">{formatSpeed(task.speedBps)}</span>
                    )}
                    {task.status === "downloading" && etaText && <span>{etaText}</span>}
                    {active && pctValue != null && (
                      <span className="text-[#e3e3e3]">{pctValue}%</span>
                    )}
                  </div>
                </div>

                {task.status === "failed" && task.error && (
                  <div className="mt-1.5 line-clamp-2 rounded-lg bg-[#311817]/60 px-2 py-1 text-[10px] text-[#f6d6d3]">
                    {task.error}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ── 3. Unified Inline Action / Progress Button ────────────────────────────────

export interface DownloadActionButtonProps {
  variant?: "pill" | "card" | "banner";
  task: DownloadTask | null;
  idleLabel: string;
  idleHint?: string | null;
  completedLabel?: string;
  openLabel?: string;
  disabled?: boolean;
  onStart: () => Promise<unknown> | void;
  onOpenCompleted?: (task: DownloadTask) => void;
  onRevealCompleted?: (task: DownloadTask) => void;
  testId?: string;
  className?: string;
}

export function DownloadActionButton(props: DownloadActionButtonProps) {
  const { locale, t } = useI18n();
  const variant = props.variant ?? "pill";
  const task = props.task;
  const active = task ? isDownloadActive(task.status) : false;
  const pct =
    task?.progress != null && Number.isFinite(task.progress)
      ? Math.round(task.progress * 100)
      : null;

  // ── Variant: Compact Pill (for AssetsHub cards & AssetPreviewModal header) ───
  if (variant === "pill") {
    if (!task) {
      return (
        <button
          type="button"
          data-testid={props.testId}
          disabled={props.disabled}
          onClick={() => {
            void Promise.resolve(props.onStart()).catch((err) => {
              console.error("[DownloadActionButton] onStart failed:", err);
            });
          }}
          className={`inline-flex items-center gap-1 rounded-full bg-[#a8c7fa] px-2.5 py-0.5 text-[10px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-60 ${props.className ?? ""}`}
        >
          <Download className="h-3 w-3" />
          <span>{props.idleLabel}</span>
        </button>
      );
    }

    if (active) {
      const stageText =
        task.status === "verifying"
          ? t("校验中", "Verify")
          : task.status === "extracting"
            ? t("解压中", "Extract")
            : task.status === "queued"
              ? t("排队中", "Queued")
              : pct != null
                ? `${pct}%`
                : t("下载中", "Loading");

      return (
        <div
          data-testid={props.testId}
          className={`relative inline-flex items-center overflow-hidden rounded-full border border-[#a8c7fa]/45 bg-[#172336] text-[10px] font-medium text-[#c2e7ff] ${props.className ?? ""}`}
        >
          {pct != null && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 bg-[#a8c7fa]/25 transition-[width] duration-150"
              style={{ width: `${Math.max(6, pct)}%` }}
            />
          )}
          <button
            type="button"
            onClick={openDownloadPopover}
            title={
              task.speedBps > 0
                ? `${statusLabel(task.status, locale)} · ${formatSpeed(task.speedBps)}`
                : statusLabel(task.status, locale)
            }
            className="relative z-10 inline-flex items-center gap-1 py-0.5 pr-1 pl-2 hover:text-white"
          >
            <RefreshCw className="h-2.5 w-2.5 animate-spin text-[#a8c7fa]" />
            <span className="font-mono">{stageText}</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void cancelDownload(task.id);
            }}
            title={t("取消下载", "Cancel")}
            className="relative z-10 flex h-full items-center px-1.5 py-0.5 text-[#9aa0a6] transition hover:bg-white/[0.12] hover:text-white"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>
      );
    }

    if (task.status === "failed" || task.status === "cancelled") {
      const isResume = task.resumable && task.downloadedBytes > 0;
      return (
        <button
          type="button"
          data-testid={props.testId}
          onClick={() => void retryDownload(task.id)}
          title={task.error || statusLabel(task.status, locale)}
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-medium transition ${
            task.status === "failed"
              ? "border-[#f28b82]/40 bg-[#311817] text-[#f28b82] hover:bg-[#3e1e1c]"
              : "border-[#fdd663]/40 bg-[#2b220d] text-[#fdd663] hover:bg-[#3a2e12]"
          } ${props.className ?? ""}`}
        >
          <RotateCw className="h-2.5 w-2.5" />
          <span>{isResume ? t("继续", "Resume") : t("重试", "Retry")}</span>
        </button>
      );
    }

    // Completed pill
    return (
      <span
        data-testid={props.testId}
        className={`inline-flex items-center gap-1 rounded-full border border-[#81c995]/30 bg-[#13291c] px-2 py-0.5 text-[10px] font-medium text-[#81c995] ${props.className ?? ""}`}
      >
        <Check className="h-2.5 w-2.5" />
        <span>{props.completedLabel ?? t("已就绪", "Ready")}</span>
      </span>
    );
  }

  // ── Variant: Banner / Card (for AboutModal & EnvironmentNotice) ──────────────
  if (!task) {
    return (
      <button
        type="button"
        data-testid={props.testId}
        disabled={props.disabled}
        onClick={() => void props.onStart()}
        className={`inline-flex items-center gap-1.5 rounded-full bg-[#81c995] px-3.5 py-1.5 text-[11px] font-semibold text-[#0b2314] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-50 ${props.className ?? ""}`}
      >
        <Download className="h-3.5 w-3.5" />
        <span>{props.idleLabel}</span>
        {props.idleHint && <span className="font-mono opacity-80">({props.idleHint})</span>}
      </button>
    );
  }

  if (active) {
    const etaText = formatEta(task.etaSec, locale);
    const fallbackHost = isUsingFallbackUrl(task) ? safeHostLabel(task.activeUrl) : null;

    return (
      <div
        data-testid={props.testId}
        className={`w-full rounded-xl border border-[#a8c7fa]/30 bg-[#151e2e]/90 p-3 text-xs ${props.className ?? ""}`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <CircularProgressRing progress={task.progress ?? null} size={15} strokeWidth={2} className="text-[#a8c7fa]" />
            <span className="truncate font-medium text-[#e3e3e3]">
              {statusLabel(task.status, locale)}
            </span>
            {task.subtitle && (
              <span className="truncate font-mono text-[10px] text-[#9aa0a6]">{task.subtitle}</span>
            )}
            {fallbackHost && (
              <span className="shrink-0 rounded bg-white/[0.08] px-1.5 py-0.5 font-mono text-[9px] text-[#c4c7c5]">
                {t("备用源", "Mirror")}: {fallbackHost}
              </span>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {pct != null && (
              <span className="font-mono text-[11px] font-semibold text-[#a8c7fa]">{pct}%</span>
            )}
            <button
              type="button"
              onClick={() => void cancelDownload(task.id)}
              className="rounded-full border border-white/[0.1] bg-black/25 px-2.5 py-0.5 text-[10px] text-[#c4c7c5] transition hover:bg-white/[0.12] hover:text-white"
            >
              {t("取消", "Cancel")}
            </button>
          </div>
        </div>

        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
          {pct != null && task.status !== "verifying" ? (
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#4285F4] to-[#a8c7fa] transition-[width] duration-150"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          ) : (
            <div className="h-full w-1/3 animate-pulse rounded-full bg-[#a8c7fa]" />
          )}
        </div>

        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px] text-[#9aa0a6]">
          <span>
            {task.totalBytes != null && task.totalBytes > 0
              ? `${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
              : formatBytes(task.downloadedBytes)}
          </span>
          <div className="flex items-center gap-2">
            {task.status === "downloading" && task.speedBps > 0 && (
              <span>{formatSpeed(task.speedBps)}</span>
            )}
            {task.status === "downloading" && etaText && (
              <span>
                {t("剩余", "ETA")} {etaText}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (task.status === "failed" || task.status === "cancelled") {
    const isResume = task.resumable && task.downloadedBytes > 0;
    return (
      <div
        data-testid={props.testId}
        className={`w-full rounded-xl border p-3 text-xs ${
          task.status === "failed"
            ? "border-[#f28b82]/35 bg-[#311817]/65 text-[#f6d6d3]"
            : "border-[#fdd663]/30 bg-[#2b220d]/65 text-[#f7e7b4]"
        } ${props.className ?? ""}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="font-medium">
              {statusLabel(task.status, locale)}
              {task.downloadedBytes > 0 && task.totalBytes
                ? ` · ${formatBytes(task.downloadedBytes)} / ${formatBytes(task.totalBytes)}`
                : ""}
            </div>
            {task.error && <div className="mt-0.5 text-[11px] opacity-90">{task.error}</div>}
          </div>
          <button
            type="button"
            onClick={() => void retryDownload(task.id)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/[0.14] px-3 py-1 text-[11px] font-semibold text-white transition hover:bg-white/[0.22]"
          >
            <RotateCw className="h-3 w-3" />
            <span>{isResume ? t("继续下载", "Resume") : t("重试下载", "Retry")}</span>
          </button>
        </div>
      </div>
    );
  }

  // Completed banner/card
  const inDesktop = isTauriRuntime();
  return (
    <div
      data-testid={props.testId}
      className={`w-full rounded-xl border border-[#81c995]/35 bg-[#13291c]/70 p-3 text-xs ${props.className ?? ""}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-[#81c995]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <div className="truncate font-medium">
              {props.completedLabel ?? t("下载完成，已就绪", "Download complete")}
            </div>
            {task.destPath && (
              <div className="truncate font-mono text-[10px] text-[#a8dab5]/85">
                {task.destPath}
              </div>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {task.openPath && inDesktop && (
            <button
              type="button"
              onClick={() => {
                if (props.onOpenCompleted) props.onOpenCompleted(task);
                else void openLocalPath(task.openPath!);
              }}
              className="inline-flex items-center gap-1 rounded-full bg-[#81c995] px-3 py-1 text-[11px] font-semibold text-[#0b2314] transition hover:brightness-105"
            >
              <ExternalLink className="h-3 w-3" />
              <span>{props.openLabel ?? t("立即打开", "Open")}</span>
            </button>
          )}
          {task.destPath && inDesktop && (
            <button
              type="button"
              onClick={() => {
                if (props.onRevealCompleted) props.onRevealCompleted(task);
                else void revealInExplorer(task.destPath!);
              }}
              className="inline-flex items-center gap-1 rounded-full border border-white/[0.15] bg-black/25 px-2.5 py-1 text-[11px] text-[#e3e3e3] transition hover:bg-black/40"
            >
              <FolderOpen className="h-3 w-3" />
              <span>{t("打开目录", "Folder")}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
