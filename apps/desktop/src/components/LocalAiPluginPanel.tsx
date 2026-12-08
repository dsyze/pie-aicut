import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Eye,
  FileAudio,
  FolderOpen,
  Globe,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Video,
  Wrench,
} from "lucide-react";
import {
  formatBytes,
  isDownloadActive,
  syncDownloadTask,
  useDownloadByKey,
} from "../editor/download-manager";
import {
  formatHostHardwareBadge,
  formatKeepHintLabel,
  formatShotTypeLabel,
  localAiModelDownloadKey,
  localAiRuntimeDownloadKey,
  matchesLocalAiCards,
  recommendLocalAiPresetId,
  subscribeLocalAiChanged,
  summarizeVisualWindows,
} from "../editor/local-ai";
import type { PluginKind } from "../editor/plugin-manager";
import { useI18n } from "../i18n";
import {
  detectHostPlatform,
  isTauriRuntime,
  listenMediaIndexProgress,
  localAiDeleteModel,
  localAiDownloadModel,
  localAiDownloadRuntime,
  localAiGetStatus,
  localAiSaveConfig,
  localAiStartVlm,
  localAiStopVlm,
  mediaAnalyzeTalkingHead,
  mediaIndexVisual,
  revealInExplorer,
  type HubRuntimeInfoDto,
  type LocalAiStatusDto,
  type LocalModelPresetDto,
  type MediaIndexProgressEventDto,
  type TalkingHeadAnalysisResultDto,
  type VisualIndexResultDto,
} from "../tauri-bridge";
import { DownloadActionButton } from "./DownloadCenter";

export interface LocalAiPluginPanelProps {
  statusFilter?: "all" | "installed" | "updatable";
  kindFilter: "all" | PluginKind;
  query: string;
  hubRuntime?: HubRuntimeInfoDto;
  onEnvironmentChanged?: () => void;
  onSummaryChange?: (summary: { total: number; installed: number; visionInstalled: boolean; whisperInstalled: boolean }) => void;
}

interface PresetRowProps {
  preset: LocalModelPresetDto;
  recommendedId: string;
  busy: boolean;
  onSelectActive: (id: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDownloaded?: () => void;
  onError?: (message: string) => void;
}

function LocalModelPresetRow({
  preset,
  recommendedId,
  busy,
  onSelectActive,
  onDelete,
  onDownloaded,
  onError,
}: PresetRowProps) {
  const { t } = useI18n();
  const downloadKey = localAiModelDownloadKey(preset.category, preset.id);
  const task = useDownloadByKey(downloadKey);
  const taskActive = task ? isDownloadActive(task.status) : false;
  const taskFailedOrCancelled =
    task?.status === "failed" || task?.status === "cancelled";

  useEffect(() => {
    if (task?.status === "completed") {
      onDownloaded?.();
    }
  }, [onDownloaded, task?.status]);

  const showDownloadAction = !preset.installed || taskActive || taskFailedOrCancelled;
  const isHardwareSweetSpot = preset.id === recommendedId;

  return (
    <div
      data-testid={`local-ai-preset-${preset.id}`}
      className={`rounded-xl border px-3 py-2.5 transition ${
        preset.active
          ? "border-[#a8c7fa]/40 bg-[#1a2436]/65"
          : "border-white/[0.07] bg-[#131416]/85"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-[#f1f3f4]">{preset.name}</span>
            {isHardwareSweetSpot && (
              <span className="rounded-full border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-[#c4c7c5]">
                {t("本机推荐", "Recommended")}
              </span>
            )}
            <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] text-[#c4c7c5]">
              {preset.quantization} · {formatBytes(preset.actualBytes > 0 ? preset.actualBytes : preset.approxBytes)}
            </span>
            {preset.active && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#a8c7fa]/20 px-2 py-0.5 text-[10px] font-medium text-[#a8c7fa]">
                <Check className="h-2.5 w-2.5" />
                {t("当前默认", "Active")}
              </span>
            )}
          </div>
          <p className="text-[11px] leading-relaxed text-[#9aa0a6]">{preset.description}</p>
          <div className="font-mono text-[10px] text-[#757a82]">
            {preset.repo} · {preset.license}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {showDownloadAction ? (
            <DownloadActionButton
              variant="pill"
              testId={`btn-dl-model-${preset.id}`}
              disabled={busy}
              task={taskActive || taskFailedOrCancelled ? task : null}
              idleLabel={t("下载权重", "Download")}
              onStart={async () => {
                try {
                  const dto = await localAiDownloadModel(preset.id);
                  syncDownloadTask(dto);
                } catch (err) {
                  onError?.(err instanceof Error ? err.message : String(err));
                }
              }}
            />
          ) : (
            <>
              {!preset.active && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onSelectActive(preset.id)}
                  className="rounded-full border border-[#a8c7fa]/35 bg-[#1d2c44] px-2.5 py-0.5 text-[10px] font-medium text-[#c2d9fc] transition hover:bg-[#273a59] disabled:opacity-50"
                >
                  {t("设为默认", "Use")}
                </button>
              )}
              <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#c4c7c5]">
                <CheckCircle2 className="h-2.5 w-2.5 text-[#9aa0a6]" />
                {t("已安装", "Installed")}
              </span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDelete(preset.id)}
                title={t("删除模型权重释放磁盘空间", "Delete model weights")}
                className="rounded-full border border-white/[0.1] bg-black/25 p-1 text-[#9aa0a6] transition hover:border-[#f28b82]/40 hover:text-[#f28b82] disabled:opacity-50"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function LocalAiPluginPanel({
  statusFilter = "all",
  kindFilter,
  query,
  hubRuntime,
  onEnvironmentChanged,
  onSummaryChange,
}: LocalAiPluginPanelProps) {
  const { locale, t } = useI18n();
  const inDesktop = isTauriRuntime();
  const isMac = (hubRuntime?.os ?? detectHostPlatform()) === "macos";

  const visibility = matchesLocalAiCards(kindFilter, query);
  const [status, setStatus] = useState<LocalAiStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Local editable config fields synced with `status.config`
  const [backendMode, setBackendMode] = useState<"builtin" | "custom">("builtin");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customModelName, setCustomModelName] = useState("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [idleUnloadSecs, setIdleUnloadSecs] = useState(240);

  // Quick Talking-Head / Visual scan test runner state
  const [scanPath, setScanPath] = useState("");
  const [fusedMode, setFusedMode] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<MediaIndexProgressEventDto | null>(null);
  const [scanVisualResult, setScanVisualResult] = useState<VisualIndexResultDto | null>(null);
  const [scanFusedResult, setScanFusedResult] = useState<TalkingHeadAnalysisResultDto | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [copiedTimeline, setCopiedTimeline] = useState(false);

  const llamaTask = useDownloadByKey(localAiRuntimeDownloadKey("llama-cpp"));
  const whisperTask = useDownloadByKey(localAiRuntimeDownloadKey("whisper-cpp"));

  const refreshStatus = useCallback(async () => {
    if (!isTauriRuntime()) return;
    setLoading(true);
    try {
      const next = await localAiGetStatus();
      if (next) {
        setStatus(next);
        setBackendMode(next.config.backendMode === "custom" ? "custom" : "builtin");
        setCustomBaseUrl(next.config.customBaseUrl ?? "");
        setCustomModelName(next.config.customModelName ?? "");
        setCustomApiKey(next.config.customApiKey ?? "");
        setIdleUnloadSecs(next.config.idleUnloadSecs ?? 240);
      }
    } catch (err) {
      setBannerError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!visibility.anyVisible || !inDesktop) return;
    void refreshStatus();
  }, [inDesktop, refreshStatus, visibility.anyVisible]);

  useEffect(() => {
    return subscribeLocalAiChanged(() => {
      void refreshStatus();
    });
  }, [refreshStatus]);

  useEffect(() => {
    if (llamaTask?.status === "completed" || whisperTask?.status === "completed") {
      void refreshStatus();
      onEnvironmentChanged?.();
    }
  }, [llamaTask?.status, onEnvironmentChanged, refreshStatus, whisperTask?.status]);

  useEffect(() => {
    if (!inDesktop) return;
    let dispose: (() => void) | null = null;
    let cancelled = false;
    void listenMediaIndexProgress((ev) => {
      setScanProgress(ev);
    }).then((unlisten) => {
      if (cancelled) unlisten();
      else dispose = unlisten;
    });
    return () => {
      cancelled = true;
      dispose?.();
    };
  }, [inDesktop]);

  const visionInstalled = Boolean(
    status?.vlmReadyForScan ||
      status?.llamaServerAvailable ||
      status?.vlmModels.some((m) => m.installed),
  );
  const whisperInstalled = Boolean(
    status?.whisperReady ||
      status?.whisperRuntimeAvailable ||
      status?.whisperModels.some((m) => m.installed),
  );

  useEffect(() => {
    onSummaryChange?.({
      total: 2,
      installed: (visionInstalled ? 1 : 0) + (whisperInstalled ? 1 : 0),
      visionInstalled,
      whisperInstalled,
    });
  }, [onSummaryChange, visionInstalled, whisperInstalled]);

  const showVisionCard =
    visibility.showVision &&
    (statusFilter === "all" || (statusFilter === "installed" && visionInstalled));
  const showWhisperCard =
    visibility.showWhisper &&
    (statusFilter === "all" || (statusFilter === "installed" && whisperInstalled));

  if (!showVisionCard && !showWhisperCard) {
    return null;
  }

  const runMutation = async (key: string, fn: () => Promise<LocalAiStatusDto>, notifyEnv = false) => {
    setBusyKey(key);
    setBannerError(null);
    try {
      const next = await fn();
      setStatus(next);
      if (notifyEnv) onEnvironmentChanged?.();
    } catch (err) {
      setBannerError(String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const hardwareEnv = {
    os: status?.hardware?.os ?? hubRuntime?.os ?? detectHostPlatform(),
    arch: status?.hardware?.arch ?? hubRuntime?.arch ?? "aarch64",
    totalRamBytes: status?.hardware?.totalRamBytes,
    gpuVramBytes: status?.hardware?.gpuVramBytes,
    unifiedMemory: status?.hardware?.unifiedMemory,
    gpuName: status?.hardware?.gpuName,
  };
  const recommendedVlmId = recommendLocalAiPresetId("vlm", hardwareEnv);
  const recommendedWhisperId = recommendLocalAiPresetId("whisper", hardwareEnv);
  const hardwareBadge = formatHostHardwareBadge(status?.hardware);

  const handleRunScan = async () => {
    const cleanPath = scanPath.trim();
    if (!cleanPath) {
      setScanError(t("请先填写本地 MP4 / MOV 视频路径", "Enter a local MP4/MOV video path"));
      return;
    }
    setScanning(true);
    setScanError(null);
    setScanProgress(null);
    setScanVisualResult(null);
    setScanFusedResult(null);
    try {
      if (fusedMode) {
        const res = await mediaAnalyzeTalkingHead({
          path: cleanPath,
          includeVisual: true,
        });
        setScanFusedResult(res);
      } else {
        const res = await mediaIndexVisual({
          path: cleanPath,
          profile: "talking-head",
        });
        setScanVisualResult(res);
      }
      void refreshStatus();
    } catch (err) {
      setScanError(String(err));
    } finally {
      setScanning(false);
    }
  };

  const activeScanTimeline =
    scanFusedResult?.fusedCompactTimeline ?? scanVisualResult?.compactVisualScript ?? "";
  const activeScanWindows =
    scanFusedResult?.visualIndex?.windows ?? scanVisualResult?.windows ?? [];
  const windowSummary = summarizeVisualWindows(activeScanWindows);

  const llamaActiveOrFailed =
    llamaTask != null &&
    (isDownloadActive(llamaTask.status) ||
      llamaTask.status === "failed" ||
      llamaTask.status === "cancelled");
  const whisperActiveOrFailed =
    whisperTask != null &&
    (isDownloadActive(whisperTask.status) ||
      whisperTask.status === "failed" ||
      whisperTask.status === "cancelled");

  return (
    <div className="space-y-4" data-testid="local-ai-plugins-panel">
      {bannerError && (
        <div className="flex items-start gap-2 rounded-xl border border-[#f28b82]/35 bg-[#311817]/75 px-3.5 py-2.5 text-xs text-[#f6d6d3]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f28b82]" />
          <div className="min-w-0 flex-1">{bannerError}</div>
        </div>
      )}

      {/* Card A: Local Qwen2.5-VL + llama.cpp (No Ollama) */}
      {showVisionCard && (
        <section
          data-testid="local-ai-vision-card"
          className="rounded-2xl border border-[#a8c7fa]/25 bg-gradient-to-b from-[#1a202c]/85 to-[#17181b] p-4 shadow-[0_10px_30px_rgba(0,0,0,0.22)] space-y-3.5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-[#a8c7fa]/15 text-[#a8c7fa]">
                  <Eye className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-semibold text-[#f1f3f4]">
                  {t(
                    "内置本地视觉内容理解插件（Qwen2.5-VL + llama.cpp）",
                    "Built-in Local Vision Indexer (Qwen2.5-VL + llama.cpp)",
                  )}
                </h3>
                <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#9aa0a6]">
                  {isMac
                    ? t("免 Ollama · 懒加载 Metal GPU", "No Ollama · Lazy Metal GPU")
                    : t("免 Ollama · 懒加载 GPU", "No Ollama · Lazy GPU")}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-[#9aa0a6]">
                {t(
                  "专治长口播「无声音但屏幕在关键演示」防误剪、低头翻稿/NG识别与录屏 OCR 检索；按需自动拉起 llama-server，闲置后自动卸载释放内存。",
                  "Detects silent screen demos, speaker NG/retake cues, and on-screen OCR keywords. Auto-starts llama-server on demand and unloads memory when idle.",
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {status && (
                <button
                  type="button"
                  onClick={() => void refreshStatus()}
                  title={t("刷新本地模型与进程状态", "Refresh local AI status")}
                  className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#202226] px-2.5 py-1 text-[11px] text-[#c4c7c5] transition hover:bg-[#2a2d32]"
                >
                  <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
                  <span>{t("刷新", "Refresh")}</span>
                </button>
              )}
              {inDesktop && status?.storageDir && (
                <button
                  type="button"
                  onClick={() => void revealInExplorer(status.storageDir)}
                  className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#202226] px-2.5 py-1 text-[11px] text-[#c4c7c5] transition hover:bg-[#2a2d32]"
                >
                  <FolderOpen className="h-3 w-3" />
                  <span>
                    {t("权重目录", "Models Dir")} ({formatBytes(status.diskUsageBytes)})
                  </span>
                </button>
              )}
            </div>
          </div>

          {!inDesktop ? (
            <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#131416] p-3 text-xs text-[#9aa0a6]">
              {t(
                "当前为浏览器预览态；本地 llama.cpp 与 Whisper 模型下载、GPU 推理与口播索引请在 Tauri 桌面端使用。",
                "Local llama.cpp / Whisper downloads and inference run in the Tauri desktop app.",
              )}
            </div>
          ) : (
            <>
              {/* Runtime & Server Live Status Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#131416]/90 px-3 py-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      status?.llamaServerAvailable
                        ? "border-white/[0.1] bg-white/[0.04] text-[#c4c7c5]"
                        : "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]"
                    }`}
                  >
                    <Cpu className="h-3 w-3" />
                    {status?.llamaServerAvailable
                      ? t("llama-server 已就绪", "llama-server Ready")
                      : t("未安装 llama-server", "llama-server Missing")}
                  </span>

                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                      status?.vlmRunning
                        ? "border-[#a8c7fa]/40 bg-[#182840] text-[#a8c7fa]"
                        : "border-white/[0.08] bg-white/[0.04] text-[#9aa0a6]"
                    }`}
                  >
                    <Activity className="h-3 w-3" />
                    {status?.vlmRunning
                      ? t(
                          `推理常驻中 :${status.vlmPort ?? ""} (${status.vlmRunningModelId ?? ""})`,
                          `Running :${status.vlmPort ?? ""}`,
                        )
                      : t("休眠省内存（扫片时按需秒启）", "Idle (0 MB RAM)")}
                  </span>

                  {hardwareBadge && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 font-mono text-[10px] text-[#9aa0a6]">
                      {hardwareBadge}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(!status?.llamaServerAvailable || llamaActiveOrFailed) && (
                    <DownloadActionButton
                      variant="pill"
                      testId="btn-dl-llama-cpp"
                      disabled={busyKey !== null}
                      task={llamaActiveOrFailed ? llamaTask : null}
                      idleLabel={t("一键安装 llama.cpp 引擎", "Install llama.cpp")}
                      onStart={async () => {
                        setBannerError(null);
                        try {
                          const dto = await localAiDownloadRuntime("llama-cpp");
                          syncDownloadTask(dto);
                        } catch (err) {
                          setBannerError(err instanceof Error ? err.message : String(err));
                        }
                      }}
                    />
                  )}

                  {status?.vlmRunning ? (
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={() =>
                        void runMutation("stop-vlm", () => localAiStopVlm())
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-[#fdd663]/35 bg-[#2b220d] px-2.5 py-0.5 text-[10px] font-medium text-[#fdd663] transition hover:bg-[#3a2e12] disabled:opacity-50"
                    >
                      <Pause className="h-2.5 w-2.5" />
                      <span>{t("立即卸载释放内存", "Unload RAM")}</span>
                    </button>
                  ) : (
                    status?.vlmReadyForScan && (
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runMutation("start-vlm", () => localAiStartVlm())
                        }
                        className="inline-flex items-center gap-1 rounded-full border border-[#a8c7fa]/35 bg-[#1b2b44] px-2.5 py-0.5 text-[10px] font-medium text-[#c2d9fc] transition hover:bg-[#24395a] disabled:opacity-50"
                      >
                        <Play className="h-2.5 w-2.5" />
                        <span>
                          {busyKey === "start-vlm"
                            ? t("预热启动中...", "Starting...")
                            : t("预热启动测试", "Warmup VLM")}
                        </span>
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Mirror Switcher + Preset Models */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#c4c7c5]">
                    {t(
                      "视觉理解模型预设（自动配对主模型 + mmproj，支持断点续传）",
                      "VLM Presets (paired model + mmproj, resumable download)",
                    )}
                  </span>
                  <div className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#131416] p-0.5 text-[10px]">
                    <Globe className="ml-1.5 h-3 w-3 text-[#9aa0a6]" />
                    {(
                      [
                        ["hf-mirror", t("hf-mirror 国内加速", "hf-mirror")],
                        ["huggingface", t("Hugging Face 官方源", "huggingface.co")],
                      ] as const
                    ).map(([mode, label]) => {
                      const active = (status?.config.mirrorMode ?? "hf-mirror") === mode;
                      return (
                        <button
                          key={mode}
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            void runMutation(`mirror-${mode}`, () =>
                              localAiSaveConfig({ mirrorMode: mode }),
                            )
                          }
                          className={`rounded-full px-2 py-0.5 transition ${
                            active
                              ? "bg-[#a8c7fa] font-semibold text-[#062e6f]"
                              : "text-[#9aa0a6] hover:text-white"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2">
                  {(status?.vlmModels ?? []).map((preset) => (
                    <LocalModelPresetRow
                      key={preset.id}
                      preset={preset}
                      recommendedId={recommendedVlmId}
                      busy={busyKey !== null}
                      onSelectActive={(id) =>
                        runMutation(`use-${id}`, () =>
                          localAiSaveConfig({ activeVlmModelId: id }),
                        )
                      }
                      onDelete={(id) =>
                        runMutation(`del-${id}`, () => localAiDeleteModel(id))
                      }
                      onDownloaded={() => void refreshStatus()}
                      onError={(msg) => setBannerError(msg)}
                    />
                  ))}
                </div>
              </div>

              {/* Quick Interactive Scanner Runner */}
              <div className="rounded-xl border border-white/[0.08] bg-[#131416]/85 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#e3e3e3]">
                    <Video className="h-3.5 w-3.5 text-[#a8c7fa]" />
                    <span>
                      {t(
                        "快速测试：口播长素材智能索引 / 音视融合扫描",
                        "Quick Test: Talking-Head Visual & Audio Fused Scan",
                      )}
                    </span>
                  </div>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[#c4c7c5]">
                    <input
                      type="checkbox"
                      checked={fusedMode}
                      onChange={(e) => setFusedMode(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#a8c7fa]"
                    />
                    <span>
                      {t(
                        "联合静音 + whisper.cpp 转写 + 视觉打标",
                        "Fuse silences + whisper.cpp + visual tags",
                      )}
                    </span>
                  </label>
                </div>

                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={scanPath}
                    onChange={(e) => setScanPath(e.target.value)}
                    placeholder={
                      isMac
                        ? "/Users/you/Movies/talking_head_30min.mp4"
                        : "D:\\videos\\talking_head_30min.mp4"
                    }
                    className="min-w-[220px] flex-1 rounded-xl border border-white/[0.1] bg-[#1b1c1e] px-3 py-1.5 font-mono text-xs text-[#f1f3f4] placeholder:text-[#6e7275] focus:border-[#a8c7fa] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={scanning || (!status?.vlmReadyForScan && !fusedMode)}
                    onClick={() => void handleRunScan()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#a8c7fa] px-3.5 py-1.5 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {scanning ? (
                      <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {scanning
                        ? t("正在分析中...", "Analyzing...")
                        : t("开始扫描测试", "Run Scan")}
                    </span>
                  </button>
                </div>

                {scanning && scanProgress && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono text-[10px] text-[#a8c7fa]">
                      <span>{scanProgress.message}</span>
                      <span>
                        {scanProgress.totalWindows > 0
                          ? `${scanProgress.completedWindows}/${scanProgress.totalWindows}`
                          : scanProgress.stage}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#4285F4] to-[#81c995] transition-[width] duration-200"
                        style={{
                          width: `${
                            scanProgress.totalWindows > 0
                              ? Math.max(
                                  6,
                                  Math.round(
                                    (scanProgress.completedWindows / scanProgress.totalWindows) *
                                      100,
                                  ),
                                )
                              : 18
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {scanError && (
                  <div className="rounded-lg border border-[#f28b82]/30 bg-[#311817]/60 px-2.5 py-1.5 text-[11px] text-[#f6d6d3]">
                    {scanError}
                  </div>
                )}

                {(scanVisualResult || scanFusedResult) && (
                  <div className="space-y-2 rounded-xl border border-[#81c995]/25 bg-[#101c16]/75 p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                        <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[#e3e3e3]">
                          {t("总窗口", "Windows")}: {windowSummary.total}
                        </span>
                        <span className="rounded-full bg-[#13291c] px-2 py-0.5 text-[#81c995]">
                          {formatKeepHintLabel("keep", locale)}: {windowSummary.keep}
                        </span>
                        <span className="rounded-full bg-[#182840] px-2 py-0.5 text-[#a8c7fa]">
                          {formatKeepHintLabel("silent-demo-keep", locale)}:{" "}
                          {windowSummary.silentDemoKeep}
                        </span>
                        <span className="rounded-full bg-[#311817] px-2 py-0.5 text-[#f28b82]">
                          {formatKeepHintLabel("ng-cut", locale)}: {windowSummary.ngCut}
                        </span>
                        {scanFusedResult?.asrEngine && (
                          <span className="rounded-full bg-white/[0.08] px-2 py-0.5 font-mono text-[#c4c7c5]">
                            ASR: {scanFusedResult.asrEngine}
                          </span>
                        )}
                      </div>

                      {activeScanTimeline && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(activeScanTimeline);
                            setCopiedTimeline(true);
                            window.setTimeout(() => setCopiedTimeline(false), 1800);
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-white/[0.12] bg-[#1e2024] px-2.5 py-0.5 text-[10px] font-medium text-[#e3e3e3] transition hover:bg-[#2a2d32]"
                        >
                          {copiedTimeline ? (
                            <Check className="h-3 w-3 text-[#81c995]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>
                            {copiedTimeline
                              ? t("已复制时间线", "Copied")
                              : t("复制融合时间线", "Copy Timeline")}
                          </span>
                        </button>
                      )}
                    </div>

                    {activeScanWindows.length > 0 && (
                      <div className="max-h-32 space-y-1 overflow-y-auto pr-1 text-[11px]">
                        {activeScanWindows.slice(0, 12).map((w) => (
                          <div
                            key={w.index}
                            className="flex items-start justify-between gap-2 rounded-lg bg-black/25 px-2 py-1"
                          >
                            <span className="shrink-0 font-mono text-[10px] text-[#8e918f]">
                              #{w.index} [{w.startSec.toFixed(1)}s–{w.endSec.toFixed(1)}s]
                            </span>
                            <span className="min-w-0 flex-1 text-[#d7dae0]">
                              [{formatShotTypeLabel(w.shotType, locale)}] {w.summary}
                            </span>
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${
                                w.keepHint === "ng-cut"
                                  ? "bg-[#311817] text-[#f28b82]"
                                  : w.keepHint === "silent-demo-keep"
                                    ? "bg-[#182840] text-[#a8c7fa]"
                                    : "bg-[#13291c] text-[#81c995]"
                              }`}
                            >
                              {w.keepHint}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Collapsible Advanced Config: Idle Unload + Custom OpenAI Endpoint */}
              <div className="rounded-xl border border-white/[0.07] bg-[#131416]/70">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-[11px] font-medium text-[#c4c7c5] hover:text-white"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Wrench className="h-3.5 w-3.5 text-[#9aa0a6]" />
                    <span>
                      {t(
                        "高级选项：自动卸载空闲内存 / 连接自定义 OpenAI 视觉接口（仍无需 Ollama）",
                        "Advanced: Idle Memory Auto-Unload & Custom OpenAI Vision Endpoint",
                      )}
                    </span>
                  </span>
                  {advancedOpen ? (
                    <ChevronDown className="h-3.5 w-3.5 text-[#9aa0a6]" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 text-[#9aa0a6]" />
                  )}
                </button>

                {advancedOpen && (
                  <div className="space-y-3 border-t border-white/[0.06] px-3 py-3 text-xs">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[#9aa0a6]">
                          {t("推理后端模式", "Vision Backend Mode")}
                        </span>
                        <select
                          value={backendMode}
                          onChange={(e) =>
                            setBackendMode(e.target.value === "custom" ? "custom" : "builtin")
                          }
                          className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 text-xs text-[#f1f3f4]"
                        >
                          <option value="builtin">
                            {t("内置 llama.cpp 懒加载守护（推荐）", "Built-in llama.cpp (Recommended)")}
                          </option>
                          <option value="custom">
                            {t("自定义 OpenAI 兼容视觉服务 (LM Studio / vLLM / 等)", "Custom OpenAI Vision Endpoint")}
                          </option>
                        </select>
                      </label>

                      <label className="block space-y-1">
                        <span className="text-[11px] text-[#9aa0a6]">
                          {t("空闲自动卸载内存时间", "Idle Auto-Unload Timeout")}
                        </span>
                        <select
                          value={idleUnloadSecs}
                          onChange={(e) => setIdleUnloadSecs(Number(e.target.value))}
                          className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 text-xs text-[#f1f3f4]"
                        >
                          <option value={120}>{t("2 分钟 (120s)", "2 min (120s)")}</option>
                          <option value={240}>{t("4 分钟 (240s，推荐)", "4 min (240s, Default)")}</option>
                          <option value={600}>{t("10 分钟 (600s)", "10 min (600s)")}</option>
                          <option value={0}>{t("不自动卸载（手动控制）", "Never auto-unload")}</option>
                        </select>
                      </label>
                    </div>

                    {backendMode === "custom" && (
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-[#9aa0a6]">Base URL</span>
                          <input
                            type="text"
                            value={customBaseUrl}
                            onChange={(e) => setCustomBaseUrl(e.target.value)}
                            placeholder="http://127.0.0.1:1234"
                            className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 font-mono text-[11px] text-[#f1f3f4]"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-[#9aa0a6]">Model Name</span>
                          <input
                            type="text"
                            value={customModelName}
                            onChange={(e) => setCustomModelName(e.target.value)}
                            placeholder="qwen2.5-vl-7b-instruct"
                            className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 font-mono text-[11px] text-[#f1f3f4]"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-[#9aa0a6]">API Key (Optional)</span>
                          <input
                            type="password"
                            value={customApiKey}
                            onChange={(e) => setCustomApiKey(e.target.value)}
                            placeholder="sk-..."
                            className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 font-mono text-[11px] text-[#f1f3f4]"
                          />
                        </label>
                      </div>
                    )}

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() =>
                          void runMutation("save-adv", () =>
                            localAiSaveConfig({
                              backendMode,
                              customBaseUrl,
                              customModelName,
                              customApiKey,
                              idleUnloadSecs,
                            }),
                          )
                        }
                        className="rounded-full bg-[#a8c7fa] px-3.5 py-1 text-[11px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-50"
                      >
                        {busyKey === "save-adv"
                          ? t("保存中...", "Saving...")
                          : t("保存视觉后端配置", "Save Settings")}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      )}

      {/* Card B: Built-in Zero-Python whisper.cpp ASR */}
      {showWhisperCard && (
        <section
          data-testid="local-ai-whisper-card"
          className="rounded-2xl border border-white/[0.08] bg-[#17181b] p-4 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex h-7 w-7 items-center justify-center rounded-xl bg-white/[0.06] text-[#c4c7c5]">
                  <FileAudio className="h-4 w-4" />
                </span>
                <h3 className="text-sm font-semibold text-[#f1f3f4]">
                  {t(
                    "内置原生语音转写引擎（whisper.cpp · 免 Python）",
                    "Built-in Native Speech-to-Text (whisper.cpp · Zero Python)",
                  )}
                </h3>
                <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[10px] font-medium text-[#9aa0a6]">
                  {isMac
                    ? t("Metal / CPU 原生词级时间戳", "Native Metal / CPU Word Timestamps")
                    : t("GPU / CPU 原生词级时间戳", "Native GPU / CPU Word Timestamps")}
                </span>
              </div>
              <p className="text-xs leading-relaxed text-[#9aa0a6]">
                {isMac
                  ? t(
                      "macOS 可通过内置一键调用 Homebrew 安装 whisper-cpp 并自动配对量化 GGML 模型，免装 Python 与 faster-whisper 即可秒出 30 分钟长口播文字稿。",
                      "Uses native whisper-cli (auto-installed via Homebrew on macOS) + GGML models for fast talking-head word timestamps without Python.",
                    )
                  : t(
                      "一键拉取 ggml-org/whisper.cpp 官方静态二进制与量化 GGML 权重，免装 Python 即可为口播视频生成带词级时间戳文字稿。",
                      "Downloads ggml-org/whisper.cpp binaries and quantized GGML models for fast word-level transcription without Python.",
                    )}
              </p>
            </div>

            {inDesktop && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                    status?.whisperRuntimeAvailable
                      ? "border-white/[0.1] bg-white/[0.04] text-[#c4c7c5]"
                      : "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]"
                  }`}
                >
                  {status?.whisperRuntimeAvailable
                    ? t("whisper-cli 已就绪", "whisper-cli Ready")
                    : t("未安装 whisper-cli", "whisper-cli Missing")}
                </span>

                {(!status?.whisperRuntimeAvailable || whisperActiveOrFailed) && (
                  <DownloadActionButton
                    variant="pill"
                    testId="btn-dl-whisper-cpp"
                    disabled={busyKey !== null}
                    task={whisperActiveOrFailed ? whisperTask : null}
                    idleLabel={
                      isMac
                        ? t("一键安装 whisper-cpp", "Install whisper-cpp")
                        : t("下载 whisper.cpp", "Download whisper.cpp")
                    }
                    onStart={async () => {
                      setBannerError(null);
                      try {
                        const dto = await localAiDownloadRuntime("whisper-cpp");
                        syncDownloadTask(dto);
                      } catch (err) {
                        setBannerError(err instanceof Error ? err.message : String(err));
                      }
                    }}
                  />
                )}
              </div>
            )}
          </div>

          {inDesktop && (
            <div className="space-y-2">
              {(status?.whisperModels ?? []).map((preset) => (
                <LocalModelPresetRow
                  key={preset.id}
                  preset={preset}
                  recommendedId={recommendedWhisperId}
                  busy={busyKey !== null}
                  onSelectActive={(id) =>
                    runMutation(
                      `use-w-${id}`,
                      () => localAiSaveConfig({ activeWhisperModelId: id }),
                      true,
                    )
                  }
                  onDelete={(id) =>
                    runMutation(`del-w-${id}`, () => localAiDeleteModel(id), true)
                  }
                  onDownloaded={() => {
                    void refreshStatus();
                    onEnvironmentChanged?.();
                  }}
                  onError={(msg) => setBannerError(msg)}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
