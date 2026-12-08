import { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Info,
  RefreshCw,
  Sparkles,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import {
  enqueueFfmpegDownload,
  isDownloadActive,
  useDownloadByKey,
} from "../editor/download-manager";
import type {
  EnvironmentIssue,
  EnvironmentIssueId,
  EnvironmentSeverity,
} from "../editor/environment-issues";
import { useI18n } from "../i18n";
import { isTauriRuntime, openExternalUrl, revealInExplorer } from "../tauri-bridge";
import { DownloadActionButton } from "./DownloadCenter";

export interface EnvironmentNoticeProps {
  /**
   * Presentation variant of the unified environment notice component:
   * - "pill": compact status badge (TitleBar / Inspector / status chips)
   * - "inline": embedded alert bar inside modals or panels
   * - "modal": full interactive AI-agent setup & diagnostics dialog
   */
  variant: "pill" | "inline" | "modal";
  /** Active environment issues to render */
  issues: EnvironmentIssue[];
  /** Optional initially focused issue ID (for modal / inline selection) */
  activeIssueId?: EnvironmentIssueId | null;
  /** Optional live re-check callback (e.g., re-probe FFmpeg without restarting) */
  onRecheck?: (issueId?: EnvironmentIssueId) => Promise<void> | void;
  /** Whether a re-check is currently in progress */
  rechecking?: boolean;
  /** Optional summary text shown when an open modal transitions to 0 issues */
  resolvedSummary?: string | null;
  /** Called when user clicks a pill or inline "Details" button to open the modal */
  onOpenModal?: (issueId?: EnvironmentIssueId) => void;
  /** Called to jump to Plugins Hub (e.g. to install built-in whisper.cpp) */
  onOpenPlugins?: () => void;
  /** Called when closing the modal variant */
  onClose?: () => void;
  /** Compact density for pill / inline contexts */
  compact?: boolean;
  /** Optional extra CSS classes */
  className?: string;
  /** Optional data-testid override */
  testId?: string;
}

const SEVERITY_STYLE: Record<
  EnvironmentSeverity,
  {
    pill: string;
    dot: string;
    inlineBox: string;
    badge: string;
    iconColor: string;
  }
> = {
  error: {
    pill: "border-[#f28b82]/35 bg-[#311817]/90 text-[#f28b82] hover:border-[#f28b82]/60 hover:bg-[#3e1e1c]",
    dot: "bg-[#f28b82]",
    inlineBox: "border-[#f28b82]/30 bg-[#311817]/55 text-[#f6d6d3]",
    badge: "border-[#f28b82]/30 bg-[#311817] text-[#f28b82]",
    iconColor: "text-[#f28b82]",
  },
  warning: {
    pill: "border-[#fdd663]/35 bg-[#2b220d]/90 text-[#fdd663] hover:border-[#fdd663]/60 hover:bg-[#382c10]",
    dot: "bg-[#fdd663]",
    inlineBox: "border-[#fdd663]/28 bg-[#2b220d]/55 text-[#f7e7b4]",
    badge: "border-[#fdd663]/30 bg-[#2b220d] text-[#fdd663]",
    iconColor: "text-[#fdd663]",
  },
  info: {
    pill: "border-[#a8c7fa]/30 bg-[#1a2234]/90 text-[#a8c7fa] hover:border-[#a8c7fa]/55 hover:bg-[#222d44]",
    dot: "bg-[#a8c7fa]",
    inlineBox: "border-[#a8c7fa]/25 bg-[#1a2234]/55 text-[#d6e4fc]",
    badge: "border-[#a8c7fa]/30 bg-[#1a2234] text-[#a8c7fa]",
    iconColor: "text-[#a8c7fa]",
  },
};

function SeverityIcon(props: { severity: EnvironmentSeverity; className?: string }) {
  const cls = `${SEVERITY_STYLE[props.severity].iconColor} ${props.className ?? "h-4 w-4"}`;
  if (props.severity === "error") return <AlertCircle className={cls} />;
  if (props.severity === "warning") return <AlertTriangle className={cls} />;
  return <Info className={cls} />;
}

export function EnvironmentNotice(props: EnvironmentNoticeProps) {
  const { t } = useI18n();
  const [selectedId, setSelectedId] = useState<EnvironmentIssueId | null>(
    props.activeIssueId ?? props.issues[0]?.id ?? null,
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const inDesktop = isTauriRuntime();
  const ffmpegTask = useDownloadByKey("runtime:ffmpeg");

  useEffect(() => {
    if (props.activeIssueId && props.issues.some((i) => i.id === props.activeIssueId)) {
      setSelectedId(props.activeIssueId);
    } else if (props.issues.length > 0 && !props.issues.some((i) => i.id === selectedId)) {
      setSelectedId(props.issues[0]!.id);
    }
  }, [props.activeIssueId, props.issues, selectedId]);

  useEffect(() => {
    if (props.variant !== "modal" || !props.onClose) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props.variant, props.onClose]);

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2000);
    } catch {
      setCopiedKey(null);
    }
  };

  const primary = props.issues[0] ?? null;

  // ── Variant 1: Compact Pill (TitleBar / Inspector / Status trigger) ──────────
  if (props.variant === "pill") {
    if (!primary) return null;
    const sty = SEVERITY_STYLE[primary.severity];
    const label =
      props.issues.length === 1
        ? primary.badgeLabel
        : t(`${props.issues.length} 项环境待配置`, `${props.issues.length} Env Checks`);

    return (
      <button
        type="button"
        data-testid={props.testId ?? "env-notice-pill"}
        onClick={() => props.onOpenModal?.(primary.id)}
        title={t(
          `${primary.title} — 点击查看并复制 AI Agent 环境调试提示词`,
          `${primary.title} — click to open setup & copy AI Agent prompt`,
        )}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border font-medium transition ${
          props.compact ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-1 text-[11px]"
        } ${sty.pill} ${props.className ?? ""}`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${sty.dot}`} />
        <span className="truncate">{label}</span>
        {!props.compact && <Wrench className="h-3 w-3 shrink-0 opacity-80" />}
      </button>
    );
  }

  // ── Variant 2: Inline Alert Strip (inside panels & feature modals) ───────────
  if (props.variant === "inline") {
    if (!primary) return null;
    const active =
      props.issues.find((i) => i.id === selectedId) ?? primary;
    const sty = SEVERITY_STYLE[active.severity];
    const copyId = `inline-prompt-${active.id}`;

    return (
      <div
        data-testid={props.testId ?? `env-notice-inline-${active.id}`}
        className={`rounded-xl border ${
          props.compact ? "px-3 py-2" : "px-3.5 py-2.5"
        } ${sty.inlineBox} ${props.className ?? ""}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <SeverityIcon
              severity={active.severity}
              className={props.compact ? "mt-0.5 h-3.5 w-3.5 shrink-0" : "mt-0.5 h-4 w-4 shrink-0"}
            />
            <div className="min-w-0 flex-1">
              <div className={props.compact ? "text-[11px] font-semibold" : "text-xs font-semibold"}>
                {active.title}
                {props.issues.length > 1 && (
                  <span className="ml-1.5 rounded-full bg-black/25 px-1.5 py-0.5 text-[10px] font-normal opacity-80">
                    +{props.issues.length - 1}
                  </span>
                )}
              </div>
              <div
                className={`mt-0.5 leading-relaxed opacity-85 ${
                  props.compact ? "text-[10px]" : "text-[11px]"
                }`}
              >
                {active.summary}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {inDesktop && (active.id === "ffmpeg-missing" || active.id === "ffprobe-missing") && (
              <DownloadActionButton
                variant="pill"
                testId="env-inline-download-ffmpeg"
                task={
                  ffmpegTask?.status === "completed" && !props.rechecking
                    ? null
                    : ffmpegTask
                }
                idleLabel={t("一键安装", "Install FFmpeg")}
                onStart={() => enqueueFfmpegDownload()}
              />
            )}

            {active.aiPrompt && (
              <button
                type="button"
                data-testid={`env-inline-copy-${active.id}`}
                onClick={() => void copyText(copyId, active.aiPrompt!)}
                className="inline-flex items-center gap-1 rounded-full bg-gradient-to-r from-[#4285F4] via-[#8E6BFF] to-[#EB6A9A] px-2.5 py-1 text-[10px] font-semibold text-white shadow-sm transition hover:brightness-110"
              >
                {copiedKey === copyId ? (
                  <>
                    <Check className="h-3 w-3" /> {t("已复制提示词", "Prompt Copied")}
                  </>
                ) : (
                  <>
                    <Sparkles className="h-3 w-3" /> {t("复制给 AI 调试", "Copy AI Prompt")}
                  </>
                )}
              </button>
            )}

            {active.canRecheck && props.onRecheck && (
              <button
                type="button"
                disabled={props.rechecking}
                onClick={() => void props.onRecheck?.(active.id)}
                title={t("重新检测环境", "Re-check environment")}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-black/25 px-2 py-1 text-[10px] font-medium text-white/90 transition hover:bg-black/40 disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${props.rechecking ? "animate-spin" : ""}`} />
                {!props.compact && <span>{t("重检", "Re-check")}</span>}
              </button>
            )}

            {props.onOpenModal && (
              <button
                type="button"
                onClick={() => props.onOpenModal?.(active.id)}
                className="rounded-full border border-white/15 bg-black/25 px-2.5 py-1 text-[10px] font-medium text-white/90 transition hover:bg-black/40"
              >
                {t("详情", "Details")}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ── Variant 3: Unified Environment Setup & Diagnostics Modal ─────────────────
  const activeIssue =
    props.issues.find((i) => i.id === selectedId) ?? props.issues[0] ?? null;
  const promptCopyId = activeIssue ? `modal-prompt-${activeIssue.id}` : "modal-prompt";
  const cmdCopyId = activeIssue ? `modal-cmd-${activeIssue.id}` : "modal-cmd";

  return (
    <div
      data-testid={props.testId ?? "env-notice-modal"}
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose?.();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm sm:p-6"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-white/[0.1] bg-[#1e1f20] text-[#e3e3e3] shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-[#282a2c] ring-1 ring-white/[0.08]">
              <Wrench className="h-3.5 w-3.5 text-[#a8c7fa]" />
            </div>
            <h2 className="text-sm font-semibold text-[#f1f3f4]">
              {t("运行环境检测与配置", "Environment Setup & Diagnostics")}
            </h2>
            {props.issues.length === 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#81c995]/30 bg-[#0f291e] px-2.5 py-0.5 text-[11px] font-medium text-[#81c995]">
                <CheckCircle2 className="h-3 w-3" />
                {t("已就绪", "Ready")}
              </span>
            ) : (
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                  SEVERITY_STYLE[props.issues[0]!.severity].badge
                }`}
              >
                {t(`${props.issues.length} 项待处理`, `${props.issues.length} Needs Setup`)}
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="env-modal-close"
            onClick={() => props.onClose?.()}
            title={t("关闭", "Close")}
            className="rounded-full p-1.5 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Multi-issue Tabs (only shown when > 1 issue) */}
        {props.issues.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-white/[0.07] bg-[#17181a] px-6 py-2.5">
            {props.issues.map((item) => {
              const isSelected = activeIssue?.id === item.id;
              const sty = SEVERITY_STYLE[item.severity];
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(item.id);
                    setManualOpen(false);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                    isSelected
                      ? "border-white/20 bg-[#2b2d30] text-white shadow-sm"
                      : "border-transparent bg-transparent text-[#9aa0a6] hover:bg-white/[0.05] hover:text-[#e3e3e3]"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${sty.dot}`} />
                  <span>{item.badgeLabel}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-6">
          {!activeIssue ? (
            <div
              data-testid="env-modal-all-clear"
              className="rounded-2xl border border-[#81c995]/30 bg-[#0f291e]/60 p-6 text-center"
            >
              <CheckCircle2 className="mx-auto h-10 w-10 text-[#81c995]" />
              <div className="mt-3 text-sm font-semibold text-[#e3e3e3]">
                {t("所有环境检测已通过", "All environment checks passed")}
              </div>
              {props.resolvedSummary && (
                <div className="mt-1.5 font-mono text-xs text-[#81c995]">
                  {props.resolvedSummary}
                </div>
              )}
              <p className="mt-2 text-xs text-[#9aa0a6]">
                {t(
                  "已自动识别最新运行环境，无需重启 Pie AICut 即可继续使用。",
                  "Pie AICut detected your updated environment live — no restart required.",
                )}
              </p>
            </div>
          ) : (
            <>
              {/* Issue Summary Header */}
              <div className="rounded-2xl border border-white/[0.07] bg-[#131314] p-4">
                <div className="flex items-start gap-3">
                  <SeverityIcon severity={activeIssue.severity} className="mt-0.5 h-5 w-5 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <h3 className="text-sm font-semibold text-[#f1f3f4]">{activeIssue.title}</h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#9aa0a6]">
                      {activeIssue.summary}
                    </p>
                    {activeIssue.affectedFeatures && activeIssue.affectedFeatures.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] text-[#6e7275]">
                          {t("受影响能力：", "Affected:")}
                        </span>
                        {activeIssue.affectedFeatures.map((feat) => (
                          <span
                            key={feat}
                            className="rounded-full border border-white/[0.07] bg-[#1e1f20] px-2 py-0.5 text-[10px] text-[#c4c7c5]"
                          >
                            {feat}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Built-in One-Click FFmpeg + FFprobe Downloader (Desktop Tauri only) */}
              {inDesktop &&
                (activeIssue.id === "ffmpeg-missing" ||
                  activeIssue.id === "ffprobe-missing") && (
                  <div
                    data-testid="env-modal-ffmpeg-download-card"
                    className="rounded-2xl border border-[#81c995]/30 bg-[#132119]/75 p-4"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#e3e3e3]">
                      <Download className="h-3.5 w-3.5 text-[#81c995]" />
                      <span>
                        {t(
                          "内置一键下载 FFmpeg + FFprobe",
                          "One-Click Built-in FFmpeg + FFprobe",
                        )}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-[#9aa0a6]">
                      {t(
                        "自动下载并解压官方静态编译版至 Pie AICut 托管目录，完成后免重启自动刷新生效（无需手动配置 PATH）。",
                        "Downloads & extracts official static builds into Pie AICut's managed bin directory — active immediately without restarting.",
                      )}
                    </p>
                    <div className="mt-3">
                      <DownloadActionButton
                        variant="banner"
                        testId="env-modal-download-ffmpeg"
                        task={
                          ffmpegTask?.status === "completed" &&
                          !props.rechecking &&
                          !isDownloadActive(ffmpegTask.status)
                            ? null
                            : ffmpegTask
                        }
                        idleLabel={t("一键下载并安装 FFmpeg", "Download & Install FFmpeg")}
                        completedLabel={t(
                          "已安装 FFmpeg，正在验证环境…",
                          "FFmpeg installed — verifying…",
                        )}
                        onStart={() => enqueueFfmpegDownload()}
                        onRevealCompleted={(task) => {
                          if (task.destPath) void revealInExplorer(task.destPath);
                        }}
                      />
                    </div>
                  </div>
                )}

              {/* Built-in One-Click whisper.cpp Installer Shortcut (Desktop Tauri only) */}
              {inDesktop &&
                activeIssue.id === "asr-missing" &&
                props.onOpenPlugins && (
                  <div
                    data-testid="env-modal-asr-plugins-card"
                    className="rounded-2xl border border-[#81c995]/30 bg-[#132119]/75 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#e3e3e3]">
                          <Download className="h-3.5 w-3.5 text-[#81c995]" />
                          <span>
                            {t(
                              "内置一键安装 whisper.cpp（免 Python）",
                              "Built-in One-Click whisper.cpp (Zero Python)",
                            )}
                          </span>
                        </div>
                        <p className="text-[11px] leading-relaxed text-[#9aa0a6]">
                          {t(
                            "前往「插件」中心安装原生 whisper.cpp 与量化 GGML 语音模型，无需配置 Python 环境。",
                            "Open Plugins Hub to install native whisper.cpp and quantized GGML weights without Python setup.",
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          props.onClose?.();
                          props.onOpenPlugins?.();
                        }}
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#81c995] px-3.5 py-1.5 text-[11px] font-semibold text-[#0b2314] transition hover:brightness-105"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{t("前往插件安装", "Open Plugins Hub")}</span>
                      </button>
                    </div>
                  </div>
                )}

              {/* Primary Focal Card: One-click Copy Prompt for Local AI Agent */}
              {activeIssue.aiPrompt && (
                <div className="rounded-2xl border border-[#4285f4]/40 bg-gradient-to-b from-[#1a2234] via-[#171b24] to-[#131314] p-4 shadow-[0_0_28px_rgba(66,133,244,0.12)]">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#e3e3e3]">
                    <Sparkles className="h-3.5 w-3.5 text-[#a8c7fa]" />
                    <span>
                      {activeIssue.aiPromptTitle ??
                        t(
                          "复制这段提示词给 AI Agent，自动安装并调试环境",
                          "Copy this prompt for your AI Agent to install & troubleshoot",
                        )}
                    </span>
                  </div>
                  {activeIssue.aiPromptHint && (
                    <p className="mt-1 text-[11px] leading-relaxed text-[#9aa0a6]">
                      {activeIssue.aiPromptHint}
                    </p>
                  )}

                  <pre
                    data-testid="env-modal-ai-prompt"
                    className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-white/[0.08] bg-[#131314]/90 p-3 font-mono text-[11px] leading-relaxed text-[#e3e3e3] select-all"
                  >
                    {activeIssue.aiPrompt}
                  </pre>

                  <button
                    type="button"
                    data-testid="env-modal-copy-ai-prompt"
                    onClick={() => void copyText(promptCopyId, activeIssue.aiPrompt!)}
                    className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#4285F4] via-[#8E6BFF] to-[#EB6A9A] px-4 py-2 text-xs font-semibold text-white shadow-[0_4px_18px_rgba(142,107,255,0.35)] transition hover:brightness-110"
                  >
                    {copiedKey === promptCopyId ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        {t("已复制提示词，直接发给本地 AI Agent", "Copied — paste to your AI Agent")}
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        {t("一键复制给 AI Agent 安装并调试", "Copy Prompt for AI Agent")}
                      </>
                    )}
                  </button>
                </div>
              )}

              {/* Collapsible Manual Setup & Diagnostic Details */}
              {(activeIssue.manualCommand ||
                (activeIssue.details && activeIssue.details.length > 0) ||
                activeIssue.docsUrl) && (
                <div className="rounded-2xl border border-white/[0.06] bg-[#131314]">
                  <button
                    type="button"
                    data-testid="env-modal-toggle-manual"
                    onClick={() => setManualOpen((v) => !v)}
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-[#c4c7c5] transition hover:text-white"
                  >
                    <span className="flex items-center gap-1.5">
                      <Terminal className="h-3.5 w-3.5 text-[#8e918f]" />
                      {t("手动命令行与环境诊断明细", "Manual Command & Diagnostics")}
                    </span>
                    {manualOpen ? (
                      <ChevronDown className="h-4 w-4 text-[#8e918f]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-[#8e918f]" />
                    )}
                  </button>

                  {manualOpen && (
                    <div className="space-y-3 border-t border-white/[0.06] px-4 py-3.5 text-xs">
                      {activeIssue.manualCommand && (
                        <div>
                          <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#0d0e10] px-3 py-2 font-mono text-[11px] text-[#e3e3e3]">
                            <code className="truncate select-all">{activeIssue.manualCommand}</code>
                            <button
                              type="button"
                              onClick={() => void copyText(cmdCopyId, activeIssue.manualCommand!)}
                              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#282a2c] px-2.5 py-1 text-[10px] font-sans font-medium text-[#e3e3e3] transition hover:bg-[#333537]"
                            >
                              {copiedKey === cmdCopyId ? (
                                <>
                                  <Check className="h-3 w-3 text-[#81c995]" /> {t("已复制", "Copied")}
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" /> {t("复制命令", "Copy")}
                                </>
                              )}
                            </button>
                          </div>
                          {activeIssue.manualCommandNote && (
                            <p className="mt-1.5 text-[11px] leading-relaxed text-[#8e918f]">
                              {activeIssue.manualCommandNote}
                            </p>
                          )}
                        </div>
                      )}

                      {activeIssue.details && activeIssue.details.length > 0 && (
                        <div className="space-y-1.5 text-[11px]">
                          {activeIssue.details.map((row) => (
                            <div
                              key={row.label}
                              className="flex items-start justify-between gap-3 border-b border-white/[0.04] pb-1.5 last:border-b-0 last:pb-0"
                            >
                              <span className="shrink-0 text-[#6e7275]">{row.label}</span>
                              <span
                                className={`break-all text-right text-[#c4c7c5] ${
                                  row.mono ? "font-mono text-[10.5px]" : ""
                                }`}
                              >
                                {row.value}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {activeIssue.docsUrl && (
                        <button
                          type="button"
                          onClick={() => void openExternalUrl(activeIssue.docsUrl!)}
                          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#a8c7fa] transition hover:text-white"
                        >
                          <span>{activeIssue.docsLabel ?? activeIssue.docsUrl}</span>
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-white/[0.08] bg-[#17181a] px-6 py-3.5">
          <div>
            {props.onRecheck && (activeIssue?.canRecheck !== false || props.issues.length === 0) && (
              <button
                type="button"
                data-testid="env-modal-recheck"
                disabled={props.rechecking}
                onClick={() => void props.onRecheck?.(activeIssue?.id)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.12] bg-[#242628] px-3.5 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:border-white/[0.22] hover:bg-[#2e3033] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${props.rechecking ? "animate-spin" : ""}`} />
                <span>
                  {props.rechecking
                    ? t("正在重新检测…", "Re-checking…")
                    : t("重新检测环境", "Re-check Environment")}
                </span>
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => props.onClose?.()}
            className="rounded-full bg-[#282a2c] px-4 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:bg-[#333537]"
          >
            {props.issues.length === 0 ? t("完成", "Done") : t("稍后处理", "Later")}
          </button>
        </div>
      </div>
    </div>
  );
}
