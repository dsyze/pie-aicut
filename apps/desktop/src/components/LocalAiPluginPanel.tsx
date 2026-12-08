import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  FolderOpen,
  Globe,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  Video,
  Volume2,
  Wrench,
} from "lucide-react";
import {
  formatBytes,
  isDownloadActive,
  syncDownloadTask,
  useDownloadByKey,
  useDownloadManagerState,
} from "../editor/download-manager";
import {
  formatHostHardwareBadge,
  formatKeepHintLabel,
  formatShotTypeLabel,
  localAiModelDownloadKey,
  localAiRuntimeDownloadKey,
  recommendLocalAiPresetId,
  subscribeLocalAiChanged,
  summarizeVisualWindows,
} from "../editor/local-ai";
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
  mediaSynthesizeVoice,
  revealInExplorer,
  type HubRuntimeInfoDto,
  type LocalAiStatusDto,
  type LocalModelPresetDto,
  type MediaIndexProgressEventDto,
  type TalkingHeadAnalysisResultDto,
  type TtsSynthesizeResultDto,
  type VisualIndexResultDto,
} from "../tauri-bridge";
import { DownloadActionButton } from "./DownloadCenter";

export interface LocalAiStateController {
  inDesktop: boolean;
  isMac: boolean;
  status: LocalAiStatusDto | null;
  loading: boolean;
  busyKey: string | null;
  bannerError: string | null;
  setBannerError: (msg: string | null) => void;
  refreshStatus: () => Promise<void>;
  runMutation: (key: string, fn: () => Promise<LocalAiStatusDto>, notifyEnv?: boolean) => Promise<void>;
  recommendedVlmId: string;
  recommendedWhisperId: string;
  recommendedTtsId: string;
  hardwareBadge: string | null;
  visionInstalled: boolean;
  visionReady: boolean;
  visionActiveDownloads: number;
  visionInstalledBytes: number;
  whisperInstalled: boolean;
  whisperReady: boolean;
  whisperActiveDownloads: number;
  whisperInstalledBytes: number;
  ttsInstalled: boolean;
  ttsReady: boolean;
  ttsActiveDownloads: number;
  ttsInstalledBytes: number;
}

export function useLocalAiPluginState(
  hubRuntime?: HubRuntimeInfoDto,
  onEnvironmentChanged?: () => void,
): LocalAiStateController {
  const inDesktop = isTauriRuntime();
  const isMac = (hubRuntime?.os ?? detectHostPlatform()) === "macos";
  const { tasks } = useDownloadManagerState();

  const [status, setStatus] = useState<LocalAiStatusDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const llamaKey = localAiRuntimeDownloadKey("llama-cpp");
  const whisperKey = localAiRuntimeDownloadKey("whisper-cpp");
  const sherpaKey = localAiRuntimeDownloadKey("sherpa-onnx");
  const llamaTask = tasks.find((t) => t.key === llamaKey) ?? null;
  const whisperTask = tasks.find((t) => t.key === whisperKey) ?? null;
  const sherpaTask = tasks.find((t) => t.key === sherpaKey) ?? null;

  const refreshStatus = useCallback(async () => {
    if (!isTauriRuntime()) return;
    setLoading(true);
    try {
      const next = await localAiGetStatus();
      if (next) setStatus(next);
    } catch (err) {
      setBannerError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!inDesktop) return;
    void refreshStatus();
  }, [inDesktop, refreshStatus]);

  useEffect(() => {
    return subscribeLocalAiChanged(() => {
      void refreshStatus();
    });
  }, [refreshStatus]);

  const onEnvChangedRef = useRef(onEnvironmentChanged);
  onEnvChangedRef.current = onEnvironmentChanged;
  const handledCompletedTasksRef = useRef<Set<string> | null>(null);
  if (handledCompletedTasksRef.current === null) {
    // Seed with tasks already completed before mount so re-opening the Plugins tab never fires duplicate IPC probes
    handledCompletedTasksRef.current = new Set(
      [llamaTask, whisperTask, sherpaTask]
        .filter((task): task is NonNullable<typeof task> => Boolean(task && task.status === "completed"))
        .map((task) => `${task.id}:${task.updatedAtMs ?? ""}`),
    );
  }

  const llamaDoneSig = llamaTask?.status === "completed" ? `${llamaTask.id}:${llamaTask.updatedAtMs ?? ""}` : "";
  const whisperDoneSig = whisperTask?.status === "completed" ? `${whisperTask.id}:${whisperTask.updatedAtMs ?? ""}` : "";
  const sherpaDoneSig = sherpaTask?.status === "completed" ? `${sherpaTask.id}:${sherpaTask.updatedAtMs ?? ""}` : "";

  useEffect(() => {
    const handled = handledCompletedTasksRef.current!;
    const sigs = [llamaDoneSig, whisperDoneSig, sherpaDoneSig].filter(Boolean);
    const hasNewCompletion = sigs.some((sig) => !handled.has(sig));
    if (hasNewCompletion) {
      for (const sig of sigs) handled.add(sig);
      void refreshStatus();
    }
  }, [llamaDoneSig, refreshStatus, sherpaDoneSig, whisperDoneSig]);

  const runMutation = useCallback(
    async (key: string, fn: () => Promise<LocalAiStatusDto>, notifyEnv = false) => {
      setBusyKey(key);
      setBannerError(null);
      try {
        const next = await fn();
        setStatus(next);
        if (notifyEnv) onEnvChangedRef.current?.();
      } catch (err) {
        setBannerError(String(err));
      } finally {
        setBusyKey(null);
      }
    },
    [],
  );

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
  const recommendedTtsId = recommendLocalAiPresetId("tts", hardwareEnv);
  const hardwareBadge = formatHostHardwareBadge(status?.hardware);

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
  const ttsInstalled = Boolean(
    status?.ttsReady ||
      status?.ttsRuntimeAvailable ||
      status?.ttsModels.some((m) => m.installed),
  );

  const visionInstalledBytes = (status?.vlmModels ?? [])
    .filter((m) => m.installed)
    .reduce((acc, m) => acc + (m.actualBytes > 0 ? m.actualBytes : m.approxBytes), 0);
  const whisperInstalledBytes = (status?.whisperModels ?? [])
    .filter((m) => m.installed)
    .reduce((acc, m) => acc + (m.actualBytes > 0 ? m.actualBytes : m.approxBytes), 0);
  const ttsInstalledBytes = (status?.ttsModels ?? [])
    .filter((m) => m.installed)
    .reduce((acc, m) => acc + (m.actualBytes > 0 ? m.actualBytes : m.approxBytes), 0);

  const visionActiveDownloads = tasks.filter(
    (tk) =>
      isDownloadActive(tk.status) &&
      (tk.key === localAiRuntimeDownloadKey("llama-cpp") || tk.key.startsWith("model:vlm:")),
  ).length;
  const whisperActiveDownloads = tasks.filter(
    (tk) =>
      isDownloadActive(tk.status) &&
      (tk.key === localAiRuntimeDownloadKey("whisper-cpp") || tk.key.startsWith("model:whisper:")),
  ).length;
  const ttsActiveDownloads = tasks.filter(
    (tk) =>
      isDownloadActive(tk.status) &&
      (tk.key === localAiRuntimeDownloadKey("sherpa-onnx") || tk.key.startsWith("model:tts:")),
  ).length;

  return {
    inDesktop,
    isMac,
    status,
    loading,
    busyKey,
    bannerError,
    setBannerError,
    refreshStatus,
    runMutation,
    recommendedVlmId,
    recommendedWhisperId,
    recommendedTtsId,
    hardwareBadge,
    visionInstalled,
    visionReady: Boolean(status?.vlmReadyForScan),
    visionActiveDownloads,
    visionInstalledBytes,
    whisperInstalled,
    whisperReady: Boolean(status?.whisperReady),
    whisperActiveDownloads,
    whisperInstalledBytes,
    ttsInstalled,
    ttsReady: Boolean(status?.ttsReady),
    ttsActiveDownloads,
    ttsInstalledBytes,
  };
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

  const onDownloadedRef = useRef(onDownloaded);
  onDownloadedRef.current = onDownloaded;
  const initialDoneSig = task?.status === "completed" ? `${task.id}:${task.updatedAtMs ?? ""}` : null;
  const handledCompletedIdRef = useRef<string | null>(initialDoneSig);

  useEffect(() => {
    if (task?.status === "completed") {
      const sig = `${task.id}:${task.updatedAtMs ?? ""}`;
      if (handledCompletedIdRef.current !== sig) {
        handledCompletedIdRef.current = sig;
        onDownloadedRef.current?.();
      }
    }
  }, [task?.id, task?.status, task?.updatedAtMs]);

  const showDownloadAction = !preset.installed || taskActive || taskFailedOrCancelled;
  const isHardwareSweetSpot = preset.id === recommendedId;

  return (
    <div
      data-testid={`local-ai-preset-${preset.id}`}
      className={`rounded-xl border px-3.5 py-2.5 transition ${
        preset.active
          ? "border-[#a8c7fa]/40 bg-[#1a2436]/60"
          : "border-white/[0.07] bg-[#131416]/85"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2.5">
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

interface MirrorSwitchProps {
  mirrorMode: string;
  disabled: boolean;
  onChange: (mode: "hf-mirror" | "huggingface") => void;
}

function MirrorSwitcher({ mirrorMode, disabled, onChange }: MirrorSwitchProps) {
  const { t } = useI18n();
  return (
    <div className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#131416] p-0.5 text-[10px]">
      <Globe className="ml-1.5 h-3 w-3 text-[#9aa0a6]" />
      {(
        [
          ["hf-mirror", t("hf-mirror 国内加速", "hf-mirror")],
          ["huggingface", t("Hugging Face 官方源", "huggingface.co")],
        ] as const
      ).map(([mode, label]) => {
        const active = mirrorMode === mode;
        return (
          <button
            key={mode}
            type="button"
            disabled={disabled}
            onClick={() => onChange(mode)}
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
  );
}

function base64ToAudioObjectUrl(base64: string): string {
  const binStr = window.atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const isRiffWav =
    bytes.length >= 4 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46;
  const blob = new Blob([bytes], { type: isRiffWav ? "audio/wav" : "audio/mpeg" });
  return URL.createObjectURL(blob);
}

export interface LocalAiDetailBodyProps {
  kind: "vision" | "whisper" | "tts";
  ctrl: LocalAiStateController;
  onEnvironmentChanged?: () => void;
}

export function LocalAiDetailBody({
  kind,
  ctrl,
  onEnvironmentChanged,
}: LocalAiDetailBodyProps) {
  const { locale, t } = useI18n();
  const {
    inDesktop,
    isMac,
    status,
    busyKey,
    bannerError,
    setBannerError,
    refreshStatus,
    runMutation,
    recommendedVlmId,
    recommendedWhisperId,
    recommendedTtsId,
    hardwareBadge,
  } = ctrl;

  const llamaTask = useDownloadByKey(localAiRuntimeDownloadKey("llama-cpp"));
  const whisperTask = useDownloadByKey(localAiRuntimeDownloadKey("whisper-cpp"));
  const sherpaTask = useDownloadByKey(localAiRuntimeDownloadKey("sherpa-onnx"));

  // Advanced config local form state (vision only)
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [backendMode, setBackendMode] = useState<"builtin" | "custom">("builtin");
  const [customBaseUrl, setCustomBaseUrl] = useState("");
  const [customModelName, setCustomModelName] = useState("");
  const [customApiKey, setCustomApiKey] = useState("");
  const [idleUnloadSecs, setIdleUnloadSecs] = useState(240);

  // TTS config & live audition state
  const [ttsAdvancedOpen, setTtsAdvancedOpen] = useState(false);
  const [ttsBackendMode, setTtsBackendMode] = useState<"builtin" | "custom">("builtin");
  const [ttsVoiceId, setTtsVoiceId] = useState("zf_001");
  const [ttsSpeed, setTtsSpeed] = useState(1.0);
  const [ttsCustomBaseUrl, setTtsCustomBaseUrl] = useState("");
  const [ttsCustomModelName, setTtsCustomModelName] = useState("");
  const [ttsCustomVoiceName, setTtsCustomVoiceName] = useState("");
  const [ttsCustomApiKey, setTtsCustomApiKey] = useState("");
  const [ttsText, setTtsText] = useState(() =>
    locale === "en"
      ? "Welcome to the local voiceover engine, ready to generate natural narration for your videos."
      : "欢迎使用本地配音引擎，无需额外配置，即可生成自然流畅的中文视频旁白。",
  );
  const [ttsSynthesizing, setTtsSynthesizing] = useState(false);
  const [ttsResult, setTtsResult] = useState<TtsSynthesizeResultDto | null>(null);
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [auditionUrl, setAuditionUrl] = useState<string | null>(null);

  // Quick scanner runner state (vision only)
  const [scanOpen, setScanOpen] = useState(false);
  const [scanPath, setScanPath] = useState("");
  const [fusedMode, setFusedMode] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<MediaIndexProgressEventDto | null>(null);
  const [scanVisualResult, setScanVisualResult] = useState<VisualIndexResultDto | null>(null);
  const [scanFusedResult, setScanFusedResult] = useState<TalkingHeadAnalysisResultDto | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [copiedTimeline, setCopiedTimeline] = useState(false);

  useEffect(() => {
    if (!status) return;
    setBackendMode(status.config.backendMode === "custom" ? "custom" : "builtin");
    setCustomBaseUrl(status.config.customBaseUrl ?? "");
    setCustomModelName(status.config.customModelName ?? "");
    setCustomApiKey(status.config.customApiKey ?? "");
    setIdleUnloadSecs(status.config.idleUnloadSecs ?? 240);

    setTtsBackendMode(status.config.ttsBackendMode === "custom" ? "custom" : "builtin");
    setTtsVoiceId(status.config.activeTtsVoiceId || "zf_001");
    setTtsSpeed(
      typeof status.config.ttsSpeed === "number" && Number.isFinite(status.config.ttsSpeed)
        ? status.config.ttsSpeed
        : 1.0,
    );
    setTtsCustomBaseUrl(status.config.ttsCustomBaseUrl ?? "");
    setTtsCustomModelName(status.config.ttsCustomModelName ?? "");
    setTtsCustomVoiceName(status.config.ttsCustomVoiceName ?? "");
    setTtsCustomApiKey(status.config.ttsCustomApiKey ?? "");
  }, [status]);

  useEffect(() => {
    return () => {
      if (auditionUrl) {
        URL.revokeObjectURL(auditionUrl);
      }
    };
  }, [auditionUrl]);

  useEffect(() => {
    if (!inDesktop || kind !== "vision") return;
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
  }, [inDesktop, kind]);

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

  const handleTtsAudition = async () => {
    const cleanText = ttsText.trim();
    if (!cleanText) {
      setTtsError(t("请先输入需要试听的旁白文案", "Enter narration text to audition"));
      return;
    }
    setTtsSynthesizing(true);
    setTtsError(null);
    try {
      const res = await mediaSynthesizeVoice({
        text: cleanText,
        voiceId: ttsVoiceId || undefined,
        speed: ttsSpeed,
        returnBase64: true,
      });
      setTtsResult(res);
      if (res.audioBase64) {
        const nextUrl = base64ToAudioObjectUrl(res.audioBase64);
        setAuditionUrl(nextUrl);
      } else {
        setAuditionUrl(null);
      }
      void refreshStatus();
    } catch (err) {
      setTtsError(String(err));
    } finally {
      setTtsSynthesizing(false);
    }
  };

  if (!inDesktop) {
    return (
      <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#131416] p-4 text-xs text-[#9aa0a6]">
        {t(
          "当前为浏览器预览态；本地 llama.cpp、Whisper 与 Kokoro 配音引擎下载及推理请在 Tauri 桌面端使用。",
          "Local llama.cpp, Whisper, and Kokoro TTS downloads and inference run in the Tauri desktop app.",
        )}
      </div>
    );
  }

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
  const sherpaActiveOrFailed =
    sherpaTask != null &&
    (isDownloadActive(sherpaTask.status) ||
      sherpaTask.status === "failed" ||
      sherpaTask.status === "cancelled");

  const activeScanTimeline =
    scanFusedResult?.fusedCompactTimeline ?? scanVisualResult?.compactVisualScript ?? "";
  const activeScanWindows =
    scanFusedResult?.visualIndex?.windows ?? scanVisualResult?.windows ?? [];
  const windowSummary = summarizeVisualWindows(activeScanWindows);

  if (kind === "vision") {
    return (
      <div className="space-y-4" data-testid="local-ai-vision-detail">
        {bannerError && (
          <div className="flex items-start gap-2 rounded-xl border border-[#f28b82]/35 bg-[#311817]/75 px-3.5 py-2.5 text-xs text-[#f6d6d3]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f28b82]" />
            <div className="min-w-0 flex-1">{bannerError}</div>
          </div>
        )}

        {/* Runtime & Server Live Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#131416] px-3.5 py-2.5 text-xs">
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
                onClick={() => void runMutation("stop-vlm", () => localAiStopVlm())}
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
                  onClick={() => void runMutation("start-vlm", () => localAiStartVlm())}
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

        {/* Model Presets */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#c4c7c5]">
              {t(
                "视觉理解模型预设（自动配对主模型 + mmproj，支持断点续传）",
                "VLM Presets (paired model + mmproj, resumable download)",
              )}
            </span>
            <MirrorSwitcher
              mirrorMode={status?.config.mirrorMode ?? "hf-mirror"}
              disabled={busyKey !== null}
              onChange={(mode) =>
                void runMutation(`mirror-${mode}`, () =>
                  localAiSaveConfig({ mirrorMode: mode }),
                )
              }
            />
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

        {/* Collapsible Quick Scan Test */}
        <div className="rounded-xl border border-white/[0.07] bg-[#131416]">
          <button
            type="button"
            onClick={() => setScanOpen((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[11px] font-medium text-[#c4c7c5] hover:text-white"
          >
            <span className="inline-flex items-center gap-1.5">
              <Video className="h-3.5 w-3.5 text-[#a8c7fa]" />
              <span>
                {t("快速测试：口播长素材智能索引 / 音视融合扫描", "Quick Test: Talking-Head Visual & Audio Fused Scan")}
              </span>
            </span>
            {scanOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#9aa0a6]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#9aa0a6]" />
            )}
          </button>

          {scanOpen && (
            <div className="space-y-2.5 border-t border-white/[0.06] px-3.5 py-3">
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
                    {scanning ? t("正在分析中...", "Analyzing...") : t("开始扫描测试", "Run Scan")}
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
                                  (scanProgress.completedWindows / scanProgress.totalWindows) * 100,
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
                <div className="space-y-2 rounded-xl border border-white/[0.1] bg-[#101414] p-2.5">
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
          )}
        </div>

        {/* Collapsible Advanced Config */}
        <div className="rounded-xl border border-white/[0.07] bg-[#131416]">
          <button
            type="button"
            onClick={() => setAdvancedOpen((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[11px] font-medium text-[#c4c7c5] hover:text-white"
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
            <div className="space-y-3 border-t border-white/[0.06] px-3.5 py-3 text-xs">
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
                      {t("自定义 OpenAI 兼容视觉服务 (LM Studio / vLLM 等)", "Custom OpenAI Vision Endpoint")}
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
      </div>
    );
  }

  if (kind === "tts") {
    const voiceOptions = status?.ttsVoices ?? [];
    const hasCustomVoiceFallback =
      ttsVoiceId && !voiceOptions.some((v) => v.id === ttsVoiceId);

    return (
      <div className="space-y-4" data-testid="local-ai-tts-detail">
        {bannerError && (
          <div className="flex items-start gap-2 rounded-xl border border-[#f28b82]/35 bg-[#311817]/75 px-3.5 py-2.5 text-xs text-[#f6d6d3]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f28b82]" />
            <div className="min-w-0 flex-1">{bannerError}</div>
          </div>
        )}

        {/* Engine Status Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#131416] px-3.5 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                status?.ttsRuntimeAvailable
                  ? "border-white/[0.1] bg-white/[0.04] text-[#c4c7c5]"
                  : "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]"
              }`}
            >
              <Cpu className="h-3 w-3" />
              {status?.ttsRuntimeAvailable
                ? t("sherpa-onnx 配音引擎已就绪", "sherpa-onnx Engine Ready")
                : t("尚未安装 sherpa-onnx 引擎", "sherpa-onnx Engine Missing")}
            </span>
            <span className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[10px] text-[#9aa0a6]">
              {ttsBackendMode === "custom"
                ? t("当前路由：自定义 OpenAI 语音接口", "Route: Custom OpenAI Speech API")
                : t("免 Python 原生 Kokoro 中英双语合成", "Zero-Python Native Kokoro Bilingual TTS")}
            </span>
          </div>

          {(!status?.ttsRuntimeAvailable || sherpaActiveOrFailed) && (
            <DownloadActionButton
              variant="pill"
              testId="btn-dl-sherpa-onnx"
              disabled={busyKey !== null}
              task={sherpaActiveOrFailed ? sherpaTask : null}
              idleLabel={t("一键安装配音引擎", "Install sherpa-onnx")}
              onStart={async () => {
                setBannerError(null);
                try {
                  const dto = await localAiDownloadRuntime("sherpa-onnx");
                  syncDownloadTask(dto);
                } catch (err) {
                  setBannerError(err instanceof Error ? err.message : String(err));
                }
              }}
            />
          )}
        </div>

        {/* Kokoro Voice Model Presets */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-[#c4c7c5]">
              {t(
                "Kokoro v1.1 多音色模型包（.tar.bz2 下载后自动解压，含中英文音色与词典）",
                "Kokoro v1.1 Voice Packages (auto-extracted .tar.bz2 bundles)",
              )}
            </span>
          </div>

          <div className="space-y-2">
            {(status?.ttsModels ?? []).map((preset) => (
              <LocalModelPresetRow
                key={preset.id}
                preset={preset}
                recommendedId={recommendedTtsId}
                busy={busyKey !== null}
                onSelectActive={(id) =>
                  runMutation(
                    `use-tts-${id}`,
                    () => localAiSaveConfig({ activeTtsModelId: id }),
                    true,
                  )
                }
                onDelete={(id) =>
                  runMutation(`del-tts-${id}`, () => localAiDeleteModel(id), true)
                }
                onDownloaded={() => {
                  void refreshStatus();
                  onEnvironmentChanged?.();
                }}
                onError={(msg) => setBannerError(msg)}
              />
            ))}
          </div>
        </div>

        {/* Live Audition Sandbox */}
        <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#131416] p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#e3e3e3]">
              <Volume2 className="h-3.5 w-3.5 text-[#a8c7fa]" />
              <span>{t("音色试听工作台", "Voice Audition")}</span>
            </div>
            <span className="text-[11px] text-[#8e918f]">
              {ttsBackendMode === "custom"
                ? t("当前通过自定义 OpenAI /v1/audio/speech 合成", "Using Custom OpenAI Endpoint")
                : status?.ttsReady
                  ? t("点击试听将本地生成 24kHz WAV", "Generates local 24kHz WAV on demand")
                  : t("需先安装引擎与至少 1 个 Kokoro 模型包", "Requires sherpa-onnx engine & a Kokoro package")}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-[#9aa0a6]">
                {t("选择音色（支持默认保存）", "Voice Preset")}
              </span>
              <select
                data-testid="select-tts-voice"
                value={ttsVoiceId}
                onChange={(e) => {
                  const nextVoice = e.target.value;
                  setTtsVoiceId(nextVoice);
                  void runMutation(
                    "save-tts-voice",
                    () => localAiSaveConfig({ activeTtsVoiceId: nextVoice }),
                    true,
                  );
                }}
                className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 text-xs text-[#f1f3f4] focus:border-[#a8c7fa]/60 focus:outline-none"
              >
                {hasCustomVoiceFallback && (
                  <option value={ttsVoiceId}>{ttsVoiceId}</option>
                )}
                {voiceOptions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} · {v.language.toUpperCase()} · {v.style} (#{v.sid})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <div className="flex items-center justify-between text-[11px] text-[#9aa0a6]">
                <span>{t("语速倍率", "Speech Speed")}</span>
                <span className="font-mono text-[#c4c7c5]">{ttsSpeed.toFixed(2)}x</span>
              </div>
              <div className="flex h-[34px] items-center rounded-lg border border-white/[0.08] bg-[#1b1c1e] px-2.5">
                <input
                  data-testid="input-tts-speed"
                  type="range"
                  min={0.6}
                  max={1.6}
                  step={0.05}
                  value={ttsSpeed}
                  onChange={(e) => setTtsSpeed(Number(e.target.value))}
                  onMouseUp={() =>
                    void runMutation(
                      "save-tts-speed",
                      () => localAiSaveConfig({ ttsSpeed }),
                    )
                  }
                  onKeyUp={() =>
                    void runMutation(
                      "save-tts-speed",
                      () => localAiSaveConfig({ ttsSpeed }),
                    )
                  }
                  className="w-full accent-[#a8c7fa]"
                />
              </div>
            </label>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-[#9aa0a6]">
              {t("试听旁白文案（长句自动分段拼接）", "Sample Narration Text")}
            </span>
            <textarea
              data-testid="textarea-tts-sample"
              rows={2}
              value={ttsText}
              onChange={(e) => setTtsText(e.target.value)}
              placeholder={t("输入中文或英文旁白文案试听...", "Enter Chinese or English narration text...")}
              className="w-full resize-y rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-2 text-xs leading-relaxed text-[#f1f3f4] placeholder-[#5f6368] focus:border-[#a8c7fa]/60 focus:outline-none"
            />
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              data-testid="btn-tts-audition"
              disabled={ttsSynthesizing}
              onClick={() => void handleTtsAudition()}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#a8c7fa] px-4 py-1.5 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-50"
            >
              {ttsSynthesizing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>
                {ttsSynthesizing ? t("正在合成...", "Synthesizing...") : t("生成并试听", "Synthesize & Play")}
              </span>
            </button>

            {ttsResult && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#9aa0a6]">
                <span className="rounded-full border border-white/[0.08] bg-[#1b1c1e] px-2 py-0.5 font-mono text-[#c4c7c5]">
                  {ttsResult.durationSec.toFixed(2)}s · {ttsResult.sampleRate} Hz · {ttsResult.engine}
                </span>
                <button
                  type="button"
                  onClick={() => void revealInExplorer(ttsResult.path)}
                  className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#202226] px-2 py-0.5 text-[10px] text-[#c4c7c5] hover:text-white"
                  title={ttsResult.path}
                >
                  <FolderOpen className="h-3 w-3" />
                  {t("定位 WAV", "Show WAV")}
                </button>
              </div>
            )}
          </div>

          {ttsError && (
            <div className="flex items-start gap-2 rounded-lg border border-[#f28b82]/35 bg-[#311817]/75 px-3 py-2 text-[11px] text-[#f6d6d3]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#f28b82]" />
              <div className="min-w-0 flex-1">{ttsError}</div>
            </div>
          )}

          {auditionUrl && (
            <div className="rounded-lg border border-white/[0.08] bg-[#1b1c1e] p-2">
              <audio
                key={auditionUrl}
                controls
                autoPlay
                src={auditionUrl}
                className="h-8 w-full"
              />
            </div>
          )}
        </div>

        {/* Collapsible Custom OpenAI /v1/audio/speech Endpoint Config */}
        <div className="rounded-xl border border-white/[0.08] bg-[#131416]">
          <button
            type="button"
            onClick={() => setTtsAdvancedOpen((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs text-[#c4c7c5] hover:text-white"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Wrench className="h-3.5 w-3.5 text-[#9aa0a6]" />
              {t(
                "高级配音后端：自定义 OpenAI /v1/audio/speech 接口（Fish Speech / Qwen-TTS / Kokoro-FastAPI）",
                "Advanced Backend: Custom OpenAI /v1/audio/speech Endpoint",
              )}
            </span>
            {ttsAdvancedOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#9aa0a6]" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-[#9aa0a6]" />
            )}
          </button>

          {ttsAdvancedOpen && (
            <div className="space-y-3 border-t border-white/[0.06] px-3.5 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[#9aa0a6]">{t("合成路由:", "Backend Route:")}</span>
                {(
                  [
                    ["builtin", t("内置 Kokoro · 免 Python", "Built-in Kokoro")],
                    ["custom", t("自定义 OpenAI /v1/audio/speech", "Custom OpenAI Endpoint")],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setTtsBackendMode(mode)}
                    className={`rounded-full px-2.5 py-1 text-[11px] transition ${
                      ttsBackendMode === mode
                        ? "bg-[#a8c7fa] font-semibold text-[#062e6f]"
                        : "border border-white/[0.1] bg-[#1b1c1e] text-[#c4c7c5] hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {ttsBackendMode === "custom" && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#9aa0a6]">Base URL</span>
                    <input
                      type="text"
                      value={ttsCustomBaseUrl}
                      onChange={(e) => setTtsCustomBaseUrl(e.target.value)}
                      placeholder="http://127.0.0.1:8880/v1"
                      className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 font-mono text-[11px] text-[#f1f3f4]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#9aa0a6]">Model</span>
                    <input
                      type="text"
                      value={ttsCustomModelName}
                      onChange={(e) => setTtsCustomModelName(e.target.value)}
                      placeholder="kokoro"
                      className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 font-mono text-[11px] text-[#f1f3f4]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#9aa0a6]">Default Voice</span>
                    <input
                      type="text"
                      value={ttsCustomVoiceName}
                      onChange={(e) => setTtsCustomVoiceName(e.target.value)}
                      placeholder="zf_001"
                      className="w-full rounded-lg border border-white/[0.1] bg-[#1b1c1e] px-2.5 py-1.5 font-mono text-[11px] text-[#f1f3f4]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] text-[#9aa0a6]">API Key (Optional)</span>
                    <input
                      type="password"
                      value={ttsCustomApiKey}
                      onChange={(e) => setTtsCustomApiKey(e.target.value)}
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
                    void runMutation(
                      "save-tts-adv",
                      () =>
                        localAiSaveConfig({
                          ttsBackendMode,
                          ttsCustomBaseUrl,
                          ttsCustomModelName,
                          ttsCustomVoiceName,
                          ttsCustomApiKey,
                          activeTtsVoiceId: ttsVoiceId,
                          ttsSpeed,
                        }),
                      true,
                    )
                  }
                  className="rounded-full bg-[#a8c7fa] px-3.5 py-1 text-[11px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-50"
                >
                  {busyKey === "save-tts-adv"
                    ? t("保存中...", "Saving...")
                    : t("保存配音后端配置", "Save Voice Settings")}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // Whisper detail body
  return (
    <div className="space-y-4" data-testid="local-ai-whisper-detail">
      {bannerError && (
        <div className="flex items-start gap-2 rounded-xl border border-[#f28b82]/35 bg-[#311817]/75 px-3.5 py-2.5 text-xs text-[#f6d6d3]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#f28b82]" />
          <div className="min-w-0 flex-1">{bannerError}</div>
        </div>
      )}

      {/* Engine Status Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#131416] px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
              status?.whisperRuntimeAvailable
                ? "border-white/[0.1] bg-white/[0.04] text-[#c4c7c5]"
                : "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]"
            }`}
          >
            <Cpu className="h-3 w-3" />
            {status?.whisperRuntimeAvailable
              ? t("whisper-cli 引擎已就绪", "whisper-cli Ready")
              : t("尚未安装 whisper-cli 引擎", "whisper-cli Missing")}
          </span>
          <span className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2 py-0.5 text-[10px] text-[#9aa0a6]">
            {isMac
              ? t("Metal / CPU 原生词级时间戳", "Native Metal / CPU Word Timestamps")
              : t("GPU / CPU 原生词级时间戳", "Native GPU / CPU Word Timestamps")}
          </span>
        </div>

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

      {/* Whisper Model Presets */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-[#c4c7c5]">
            {t("语音转写模型预设（GGML 量化权重，支持断点续传）", "Whisper GGML Model Presets")}
          </span>
          <MirrorSwitcher
            mirrorMode={status?.config.mirrorMode ?? "hf-mirror"}
            disabled={busyKey !== null}
            onChange={(mode) =>
              void runMutation(`mirror-${mode}`, () =>
                localAiSaveConfig({ mirrorMode: mode }),
              )
            }
          />
        </div>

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
      </div>
    </div>
  );
}
