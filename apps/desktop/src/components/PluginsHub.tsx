import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  FileAudio,
  FolderOpen,
  Globe,
  HardDriveUpload,
  Loader2,
  Lock,
  Play,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  Video,
  Volume2,
  WifiOff,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import { formatBytes, useDownloadManagerState } from "../editor/download-manager";
import type { HubPreferences } from "../editor/hub-client";
import { matchesLocalAiCards } from "../editor/local-ai";
import {
  getCachedPluginCatalog,
  installPluginFromCatalogItem,
  isValidNonZeroSha256,
  OFFICIAL_PLUGIN_FALLBACK_REGISTRY_URL,
  subscribePluginsChanged,
  syncPluginCatalog,
  type PluginCatalogItem,
  type PluginKind,
} from "../editor/plugin-manager";
import {
  isTauriRuntime,
  pickMediaFile,
  pluginsGetRootDir,
  pluginsImportArchive,
  pluginsIpcCall,
  pluginsSaveRegistries,
  pluginsStart,
  pluginsStop,
  pluginsUninstall,
  revealInExplorer,
  type HubRuntimeInfoDto,
  type PluginRegistryConfig,
} from "../tauri-bridge";
import { DownloadActionButton } from "./DownloadCenter";
import { LocalAiDetailBody, useLocalAiPluginState } from "./LocalAiPluginPanel";

interface PluginsHubProps {
  hubPrefs: HubPreferences;
  hubRuntime: HubRuntimeInfoDto;
  onOpenRecorder?: () => void;
  onCatalogSynced?: (items: PluginCatalogItem[]) => void;
  onEnvironmentChanged?: () => void;
}

type ActivePluginDetail =
  | { type: "vision" }
  | { type: "whisper" }
  | { type: "tts" }
  | { type: "external"; pluginId: string };

const KIND_TABS: Array<{ id: "all" | PluginKind; label: [string, string] }> = [
  { id: "all", label: ["全部类型", "All"] },
  { id: "recorder", label: ["采集录制", "Recorder"] },
  { id: "asr", label: ["语音与配音", "Speech & TTS"] },
  { id: "vision", label: ["视觉理解", "Vision"] },
  { id: "codec", label: ["编解码", "Codec"] },
  { id: "integration", label: ["生态集成", "Integration"] },
];

const PERM_LABELS: Record<string, [string, string]> = {
  screen_recording: ["屏幕录制", "Screen Recording"],
  camera: ["摄像头", "Camera"],
  microphone: ["麦克风", "Microphone"],
  accessibility: ["辅助功能", "Accessibility"],
  input_monitoring: ["键鼠监听", "Input Monitoring"],
};

const CAPABILITY_LABELS: Record<string, [string, string]> = {
  "screen-capture-cursorless": ["无光标 4K 录屏", "Cursorless 4K Capture"],
  "camera-independent-track": ["独立摄像头轨", "Dedicated Camera Track"],
  "audio-split-mic-system": ["麦 / 系统音分轨", "Split Mic & System Audio"],
  "telemetry-cursor-shape": ["光标形态追踪", "Cursor Shape Telemetry"],
  "telemetry-hotkeys": ["快捷键打点", "Hotkey Captions"],
  "crash-safe-mkv-remux": ["防崩溃无损拆封", "Crash-Safe Remux"],
};

const KIND_LABELS: Record<PluginKind, [string, string]> = {
  recorder: ["采集录制", "Recorder"],
  asr: ["语音与配音", "Speech & TTS"],
  vision: ["视觉理解", "Vision"],
  codec: ["编解码", "Codec"],
  integration: ["生态集成", "Integration"],
};

function shortPresetLabel(id: string): string {
  switch (id) {
    case "qwen2.5-vl-7b-q8":
      return "Qwen2.5-VL 7B Q8";
    case "qwen2.5-vl-7b-q4":
      return "Qwen2.5-VL 7B Q4";
    case "qwen2.5-vl-3b-q4":
      return "Qwen2.5-VL 3B Q4";
    case "whisper-large-v3-turbo-q5":
      return "Large-v3 Turbo";
    case "whisper-medium-q5":
      return "Whisper Medium";
    case "whisper-small-q5":
      return "Whisper Small";
    case "kokoro-v1.1-zh-int8":
      return "Kokoro v1.1 INT8";
    case "kokoro-v1.1-zh-fp32":
      return "Kokoro v1.1 FP32";
    default:
      return id;
  }
}

let cachedPluginsRootDir = "~/.pie-aicut/plugins";

export function PluginsHub({
  hubPrefs,
  hubRuntime,
  onOpenRecorder,
  onCatalogSynced,
  onEnvironmentChanged,
}: PluginsHubProps) {
  const { locale, t } = useI18n();
  const { tasks } = useDownloadManagerState();
  const localAi = useLocalAiPluginState(hubRuntime, onEnvironmentChanged);

  const initialCatalog = getCachedPluginCatalog();
  const [items, setItems] = useState<PluginCatalogItem[]>(() => initialCatalog?.items ?? []);
  const [loading, setLoading] = useState(() => !initialCatalog);
  const [offline, setOffline] = useState(() => initialCatalog?.offline ?? false);
  const [hubReachable, setHubReachable] = useState(() => initialCatalog?.hubReachable ?? true);
  const [rootDir, setRootDir] = useState(() => cachedPluginsRootDir);

  const [statusFilter, setStatusFilter] = useState<"all" | "installed" | "updatable">("all");
  const [kindFilter, setKindFilter] = useState<"all" | PluginKind>("all");
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Offline archive import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importPath, setImportPath] = useState("");
  const [importing, setImporting] = useState(false);

  // Custom registries drawer
  const [registriesOpen, setRegistriesOpen] = useState(false);
  const [registries, setRegistries] = useState<PluginRegistryConfig[]>(
    () => initialCatalog?.registries ?? [],
  );
  const [newRegName, setNewRegName] = useState("");
  const [newRegUrl, setNewRegUrl] = useState("");

  // Unified Plugin Detail Modal
  const [activeDetail, setActiveDetail] = useState<ActivePluginDetail | null>(null);
  const [diagOpen, setDiagOpen] = useState(false);
  const [healthProbe, setHealthProbe] = useState<Record<string, unknown> | null>(null);
  const [probingHealth, setProbingHealth] = useState(false);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);
  const [copiedMcpName, setCopiedMcpName] = useState<string | null>(null);

  const handleCopyMcpName = (mcpName: string) => {
    void navigator.clipboard.writeText(mcpName).then(() => {
      setCopiedMcpName(mcpName);
      window.setTimeout(() => {
        setCopiedMcpName((cur) => (cur === mcpName ? null : cur));
      }, 2000);
    }).catch(() => {});
  };

  const showToast = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  const onCatalogSyncedRef = useRef(onCatalogSynced);
  onCatalogSyncedRef.current = onCatalogSynced;
  const hubPrefsRef = useRef(hubPrefs);
  hubPrefsRef.current = hubPrefs;
  const refreshSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    if (!getCachedPluginCatalog()) {
      setLoading(true);
    }
    try {
      const [dir, res] = await Promise.all([
        pluginsGetRootDir().catch(() => "~/.pie-aicut/plugins"),
        syncPluginCatalog({
          hubPrefs: hubPrefsRef.current,
          offlineEnv: hubRuntime.offlineEnv,
          appVersion: hubRuntime.version,
          os: hubRuntime.os,
          arch: hubRuntime.arch,
          lang: locale === "zh" ? "zh-CN" : "en-US",
          apiBase: hubRuntime.apiBaseOverride,
        }),
      ]);
      if (!mountedRef.current || seq !== refreshSeqRef.current) return;
      cachedPluginsRootDir = dir;
      setRootDir(dir);
      setItems(res.items);
      setOffline(res.offline);
      setHubReachable(res.hubReachable);
      setRegistries(res.registries);
      onCatalogSyncedRef.current?.(res.items);
    } catch (err) {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        showToast("err", err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (mountedRef.current && seq === refreshSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    hubPrefs.networkMode,
    hubPrefs.updateChannel,
    hubRuntime.apiBaseOverride,
    hubRuntime.arch,
    hubRuntime.offlineEnv,
    hubRuntime.os,
    hubRuntime.version,
    locale,
    showToast,
  ]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    return subscribePluginsChanged(() => {
      void refresh();
    });
  }, [refresh]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (importOpen) setImportOpen(false);
      else if (activeDetail) setActiveDetail(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDetail, importOpen]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === "installed" && !item.installed) return false;
      if (statusFilter === "updatable" && !(item.installed && item.hasUpdate)) return false;
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (q) {
        const capLabels = item.capabilities.map((c) => {
          const pair = CAPABILITY_LABELS[c];
          return pair ? `${pair[0]} ${pair[1]}` : c;
        });
        const haystack = [
          item.pluginId,
          item.name,
          item.nameEn,
          item.nameZh,
          item.summary,
          item.description,
          item.author,
          ...item.capabilities,
          ...capLabels,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, kindFilter, query, statusFilter]);

  const localMatch = useMemo(() => matchesLocalAiCards(kindFilter, query), [kindFilter, query]);
  const showVisionCard =
    localMatch.showVision &&
    (statusFilter === "all" || (statusFilter === "installed" && localAi.visionInstalled));
  const showWhisperCard =
    localMatch.showWhisper &&
    (statusFilter === "all" || (statusFilter === "installed" && localAi.whisperInstalled));
  const showTtsCard =
    localMatch.showTts &&
    (statusFilter === "all" || (statusFilter === "installed" && localAi.ttsInstalled));

  const detailItem = useMemo(
    () =>
      activeDetail?.type === "external"
        ? items.find((i) => i.pluginId === activeDetail.pluginId) ?? null
        : null,
    [activeDetail, items],
  );

  const updatableCount = useMemo(
    () => items.filter((i) => i.installed && i.hasUpdate).length,
    [items],
  );
  const totalCount = items.length + 3;
  const installedCount =
    items.filter((i) => i.installed).length +
    (localAi.visionInstalled ? 1 : 0) +
    (localAi.whisperInstalled ? 1 : 0) +
    (localAi.ttsInstalled ? 1 : 0);

  const probeHealthFor = async (pluginId: string) => {
    setProbingHealth(true);
    try {
      const res = await pluginsIpcCall(pluginId, "GET", "/api/health");
      setHealthProbe(res);
    } catch {
      setHealthProbe(null);
    } finally {
      setProbingHealth(false);
    }
  };

  const openExternalDetail = (item: PluginCatalogItem) => {
    setActiveDetail({ type: "external", pluginId: item.pluginId });
    setDiagOpen(false);
    setHealthProbe(null);
    if (item.runtime?.running) {
      void probeHealthFor(item.pluginId);
    }
  };

  const handleInstallOrUpdate = async (item: PluginCatalogItem) => {
    if (item.trustLevel === "community") {
      const ok = window.confirm(
        t(
          `「${item.name}」来自第三方社区源，将在本机运行原生可执行文件。确认验证 SHA-256 并安装吗？`,
          `"${item.name}" is from a third-party community source and runs native code locally. Verify SHA-256 and install?`,
        ),
      );
      if (!ok) return;
    }
    try {
      await installPluginFromCatalogItem(item);
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : String(err));
    }
  };

  const handleStart = async (item: PluginCatalogItem) => {
    setBusyPluginId(item.pluginId);
    try {
      await pluginsStart(item.pluginId);
      showToast("ok", t(`${item.name} 伴侣进程已启动`, `${item.name} started`));
      await refresh();
      if (activeDetail?.type === "external" && activeDetail.pluginId === item.pluginId) {
        void probeHealthFor(item.pluginId);
      }
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleStop = async (item: PluginCatalogItem) => {
    setBusyPluginId(item.pluginId);
    try {
      await pluginsStop(item.pluginId);
      showToast("ok", t(`${item.name} 已安全停止`, `${item.name} stopped`));
      setHealthProbe(null);
      await refresh();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleUninstall = async (item: PluginCatalogItem) => {
    if (
      !window.confirm(
        t(
          `确认卸载插件「${item.name}」？若正在运行将先停止进程，并删除本地安装目录（不会删除你的项目与录制素材）。`,
          `Uninstall "${item.name}"? Running processes will stop first. Your projects and recordings are kept safe.`,
        ),
      )
    ) {
      return;
    }
    setBusyPluginId(item.pluginId);
    try {
      await pluginsUninstall(item.pluginId);
      showToast("ok", t(`已卸载 ${item.name}`, `Uninstalled ${item.name}`));
      if (activeDetail?.type === "external" && activeDetail.pluginId === item.pluginId) {
        setActiveDetail(null);
      }
      await refresh();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : String(err));
    } finally {
      setBusyPluginId(null);
    }
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!importPath.trim()) return;
    setImporting(true);
    try {
      const installed = await pluginsImportArchive(importPath.trim());
      setImportOpen(false);
      setImportPath("");
      showToast(
        "ok",
        t(
          `离线包导入成功：${installed.pluginId} v${installed.version}`,
          `Imported ${installed.pluginId} v${installed.version}`,
        ),
      );
      await refresh();
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  };

  const handleAddRegistry = async (e: FormEvent) => {
    e.preventDefault();
    const url = newRegUrl.trim();
    const name = newRegName.trim() || url;
    if (!url.startsWith("https://") && !url.startsWith("http://127.0.0.1")) {
      showToast("err", t("自定义源仅支持 HTTPS 或 127.0.0.1", "Only HTTPS or 127.0.0.1 is allowed"));
      return;
    }
    const next: PluginRegistryConfig[] = [
      ...registries,
      {
        id: `custom-${Date.now()}`,
        name,
        url,
        kind: "community",
        enabled: true,
      },
    ];
    await pluginsSaveRegistries(next);
    setRegistries(next);
    setNewRegName("");
    setNewRegUrl("");
    await refresh();
  };

  const handleToggleRegistry = async (id: string) => {
    const next = registries.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r));
    await pluginsSaveRegistries(next);
    setRegistries(next);
    await refresh();
  };

  const handleRemoveRegistry = async (id: string) => {
    const next = registries.filter((r) => r.id !== id);
    await pluginsSaveRegistries(next);
    setRegistries(next);
    await refresh();
  };

  const activeVlmModel = localAi.status?.vlmModels.find((m) => m.installed && m.active)
    ?? localAi.status?.vlmModels.find((m) => m.installed);
  const visionStatusPill = (() => {
    if (localAi.visionActiveDownloads > 0) {
      return {
        label: t("下载中", "Downloading"),
        cls: "border-[#a8c7fa]/35 bg-[#172336] text-[#a8c7fa]",
      };
    }
    if (localAi.status?.vlmRunning) {
      return {
        label: t("运行中", "Running"),
        cls: "border-[#a8c7fa]/35 bg-[#172336] text-[#a8c7fa]",
      };
    }
    if (localAi.visionReady) {
      return {
        label: t("已就绪", "Ready"),
        cls: "border-white/[0.1] bg-[#131314] text-[#c4c7c5]",
      };
    }
    if (localAi.visionInstalled) {
      return {
        label: t("待补全", "Incomplete"),
        cls: "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]",
      };
    }
    return {
      label: t("待配置", "Setup"),
      cls: "border-white/[0.08] bg-[#131314] text-[#9aa0a6]",
    };
  })();

  const whisperStatusPill = (() => {
    if (localAi.whisperActiveDownloads > 0) {
      return {
        label: t("下载中", "Downloading"),
        cls: "border-[#a8c7fa]/35 bg-[#172336] text-[#a8c7fa]",
      };
    }
    if (localAi.whisperReady) {
      return {
        label: t("已就绪", "Ready"),
        cls: "border-white/[0.1] bg-[#131314] text-[#c4c7c5]",
      };
    }
    if (localAi.whisperInstalled) {
      const missingEngine = !localAi.status?.whisperRuntimeAvailable;
      return {
        label: missingEngine ? t("缺引擎", "No Engine") : t("待下模型", "No Model"),
        cls: "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]",
      };
    }
    return {
      label: t("待配置", "Setup"),
      cls: "border-white/[0.08] bg-[#131314] text-[#9aa0a6]",
    };
  })();

  const activeTtsModel = localAi.status?.ttsModels.find((m) => m.installed && m.active)
    ?? localAi.status?.ttsModels.find((m) => m.installed);
  const ttsCustomReady =
    localAi.status?.config.ttsBackendMode === "custom" &&
    Boolean(localAi.status?.config.ttsCustomBaseUrl?.trim());
  const ttsStatusPill = (() => {
    if (localAi.ttsActiveDownloads > 0) {
      return {
        label: t("下载中", "Downloading"),
        cls: "border-[#a8c7fa]/35 bg-[#172336] text-[#a8c7fa]",
      };
    }
    if (localAi.ttsReady) {
      return {
        label: t("已就绪", "Ready"),
        cls: "border-white/[0.1] bg-[#131314] text-[#c4c7c5]",
      };
    }
    if (ttsCustomReady) {
      return {
        label: t("自定义接口", "Custom API"),
        cls: "border-[#a8c7fa]/35 bg-[#172336] text-[#a8c7fa]",
      };
    }
    if (localAi.ttsInstalled) {
      const missingEngine = !localAi.status?.ttsRuntimeAvailable;
      return {
        label: missingEngine ? t("缺引擎", "No Engine") : t("待下模型", "No Model"),
        cls: "border-[#fdd663]/35 bg-[#2b220d] text-[#fdd663]",
      };
    }
    return {
      label: t("待配置", "Setup"),
      cls: "border-white/[0.08] bg-[#131314] text-[#9aa0a6]",
    };
  })();

  const visibleCardCount =
    (showVisionCard ? 1 : 0) +
    (showWhisperCard ? 1 : 0) +
    (showTtsCard ? 1 : 0) +
    filteredItems.length;

  return (
    <div
      data-testid="plugins-hub"
      className="flex flex-1 flex-col overflow-y-auto bg-[#131314] px-6 py-8 text-[#e3e3e3]"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-5">
        {/* Clean Header */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-[#e3e3e3]">
                {t("插件中心", "Plugins Hub")}
              </h1>
              {offline ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#fdd663]/35 bg-[#2b220d] px-2.5 py-0.5 text-[11px] font-medium text-[#fdd663]">
                  <WifiOff className="h-3 w-3" /> {t("严格离线模式", "Offline Mode")}
                </span>
              ) : hubReachable ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#1e1f20] px-2.5 py-0.5 text-[11px] font-medium text-[#9aa0a6]">
                  <ShieldCheck className="h-3 w-3 text-[#9aa0a6]" /> {t("Pie AICut 官方源", "Pie AICut Official")}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#a8c7fa]/30 bg-[#172336] px-2.5 py-0.5 text-[11px] font-medium text-[#a8c7fa]">
                  <Globe className="h-3 w-3" /> {t("GitHub 静态索引兜底", "Static Registry Fallback")}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[#9aa0a6]">
              {t(
                "按需安装扩展能力与本地 AI 模型，点击任意卡片可查看详情、配置模型与管理存储。",
                "Install companion tools and local AI models on demand. Click any card for details and configuration.",
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isTauriRuntime() && (
              <button
                type="button"
                data-testid="btn-plugin-import-offline"
                onClick={() => setImportOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#1e1f20] px-3.5 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:border-white/[0.2] hover:bg-[#282a2c]"
              >
                <HardDriveUpload className="h-3.5 w-3.5 text-[#a8c7fa]" />
                {t("导入离线包", "Import Archive")}
              </button>
            )}
            <button
              type="button"
              data-testid="btn-plugin-registries"
              onClick={() => setRegistriesOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#1e1f20] px-3.5 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:border-white/[0.2] hover:bg-[#282a2c]"
            >
              <Globe className="h-3.5 w-3.5 text-[#9aa0a6]" />
              {t("插件源", "Registries")}
            </button>
            <button
              type="button"
              data-testid="btn-plugin-refresh"
              onClick={() => {
                void refresh();
                void localAi.refreshStatus();
              }}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#1e1f20] px-3.5 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:border-white/[0.2] hover:bg-[#282a2c] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              {t("刷新", "Refresh")}
            </button>
          </div>
        </div>

        {/* Custom Registries Drawer */}
        {registriesOpen && (
          <div className="rounded-2xl border border-white/[0.1] bg-[#1b1c1e] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {t("插件索引源与安装目录", "Plugin Registries & Storage")}
                </h2>
                <p className="mt-0.5 text-[11px] text-[#9aa0a6]">
                  {t(
                    "默认优先使用 Pie AICut 官方源（自动镜像择优），断网或未配置时自动降级到 GitHub 静态索引。",
                    "Pie AICut Official is primary with static GitHub registry fallback.",
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {isTauriRuntime() && (
                  <button
                    type="button"
                    onClick={() => void revealInExplorer(rootDir)}
                    className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#131314] px-3 py-1 text-[11px] text-[#c4c7c5] hover:text-white"
                  >
                    <FolderOpen className="h-3 w-3" />
                    {t("打开插件目录", "Open Folder")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setRegistriesOpen(false)}
                  className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#131314] px-3.5 py-2.5 text-xs">
              <div className="min-w-0">
                <div className="font-medium text-[#e3e3e3]">{t("官方静态兜底索引", "Official Static Fallback")}</div>
                <div className="truncate font-mono text-[10px] text-[#8e918f]">
                  {OFFICIAL_PLUGIN_FALLBACK_REGISTRY_URL}
                </div>
              </div>
              <span className="rounded-full bg-[#202226] px-2 py-0.5 text-[10px] text-[#9aa0a6]">
                {t("内置只读", "Built-in")}
              </span>
            </div>

            {registries.length > 0 && (
              <div className="space-y-2">
                {registries.map((reg) => (
                  <div
                    key={reg.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#131314] px-3.5 py-2 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-[#e3e3e3]">{reg.name}</div>
                      <div className="truncate font-mono text-[10px] text-[#8e918f]">{reg.url}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleRegistry(reg.id)}
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-medium ${
                          reg.enabled
                            ? "bg-[#172336] text-[#a8c7fa]"
                            : "bg-[#282a2c] text-[#8e918f]"
                        }`}
                      >
                        {reg.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRemoveRegistry(reg.id)}
                        className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-[#f28b82]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={(e) => void handleAddRegistry(e)} className="flex flex-wrap gap-2">
              <input
                value={newRegName}
                onChange={(e) => setNewRegName(e.target.value)}
                placeholder={t("源名称（可选）", "Registry name (optional)")}
                className="w-44 rounded-xl border border-white/[0.1] bg-[#131314] px-3 py-1.5 text-xs text-white"
              />
              <input
                value={newRegUrl}
                onChange={(e) => setNewRegUrl(e.target.value)}
                placeholder="https://.../plugins.index.json"
                required
                className="min-w-[240px] flex-1 rounded-xl border border-white/[0.1] bg-[#131314] px-3 py-1.5 text-xs font-mono text-white"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-xl bg-[#a8c7fa] px-3.5 py-1.5 text-xs font-semibold text-[#062e6f] hover:bg-[#c2d9fc]"
              >
                <Plus className="h-3.5 w-3.5" />
                {t("添加社区源", "Add Source")}
              </button>
            </form>
          </div>
        )}

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#1b1c1e] p-1 text-xs">
              {(
                [
                  ["all", `${t("全部", "All")} (${totalCount})`],
                  ["installed", `${t("已安装", "Installed")} (${installedCount})`],
                  ["updatable", `${t("可更新", "Updates")} (${updatableCount})`],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`rounded-full px-3 py-1 text-xs transition ${
                    statusFilter === tab
                      ? "bg-[#a8c7fa] font-semibold text-[#062e6f]"
                      : "text-[#9aa0a6] hover:text-white"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-full border border-white/[0.08] bg-[#1b1c1e] p-1 text-xs">
              {KIND_TABS.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => setKindFilter(k.id)}
                  className={`rounded-full px-3 py-1 text-xs transition ${
                    kindFilter === k.id
                      ? "bg-[#282a2c] font-medium text-white"
                      : "text-[#9aa0a6] hover:text-white"
                  }`}
                >
                  {t(k.label[0], k.label[1])}
                </button>
              ))}
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8e918f]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("搜索插件名称 / 能力...", "Search plugins...")}
              className="w-full rounded-full border border-white/[0.08] bg-[#1b1c1e] py-1.5 pr-3 pl-8 text-xs text-[#e3e3e3] placeholder-[#8e918f] focus:border-[#a8c7fa]/50 focus:outline-none"
            />
          </div>
        </div>

        {/* Unified 3-Column Compact Thumbnail Grid */}
        {loading && items.length === 0 && !showVisionCard && !showWhisperCard && !showTtsCard ? (
          <div className="rounded-2xl border border-white/[0.07] bg-[#1b1c1e] p-10 text-center text-xs text-[#9aa0a6]">
            {t("正在同步插件目录...", "Loading plugin catalog...")}
          </div>
        ) : visibleCardCount === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#1b1c1e]/60 p-10 text-center space-y-2">
            <Puzzle className="mx-auto h-7 w-7 text-[#5f6368]" />
            <div className="text-sm font-medium text-[#c4c7c5]">
              {offline
                ? t("离线模式下暂无匹配的已安装插件", "No matching locally installed plugins in offline mode")
                : t("暂无匹配的插件", "No plugins match the current filter")}
            </div>
            <p className="text-xs text-[#8e918f]">
              {t(
                "你可以通过「导入离线包」安装本地 .zip 或 .tar.gz 插件压缩包。",
                "You can install a local .zip or .tar.gz plugin archive via Import Archive.",
              )}
            </p>
          </div>
        ) : (
          <div
            data-testid="plugins-compact-grid"
            className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3"
          >
            {/* Compact Card 1: Built-in Local Vision */}
            {showVisionCard && (
              <div
                role="button"
                tabIndex={0}
                data-testid="local-ai-vision-card"
                onClick={() => setActiveDetail({ type: "vision" })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveDetail({ type: "vision" });
                  }
                }}
                className="group flex min-h-[168px] cursor-pointer flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#1b1c1e] p-4 transition hover:border-white/[0.18] hover:bg-[#1f2023]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#172336] text-[#a8c7fa] ring-1 ring-[#a8c7fa]/20">
                        <Eye className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-[#f1f3f4]">
                          {t("本地视觉理解", "Local Vision")}
                        </h3>
                        <div className="truncate text-[11px] text-[#8e918f]">
                          {t("内置 · Qwen2.5-VL", "Built-in · Qwen2.5-VL")}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${visionStatusPill.cls}`}
                    >
                      {visionStatusPill.label}
                    </span>
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-[#9aa0a6]">
                    {t(
                      "识别长口播无声屏幕演示、低头翻稿 NG 与画面 OCR，按需秒启并闲置卸载内存。",
                      "Detects silent demos, NG retakes, and on-screen OCR. Lazy-loads GPU memory only while scanning.",
                    )}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                  <span className="truncate text-[11px] text-[#8e918f]">
                    {activeVlmModel
                      ? `${shortPresetLabel(activeVlmModel.id)} · ${formatBytes(localAi.visionInstalledBytes)}`
                      : `${t("推荐", "Rec")}: ${shortPresetLabel(localAi.recommendedVlmId)}`}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveDetail({ type: "vision" });
                    }}
                    className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition ${
                      localAi.visionReady
                        ? "border border-white/[0.12] bg-[#24262a] text-[#e3e3e3] hover:bg-[#2e3137]"
                        : "bg-[#a8c7fa] font-semibold text-[#062e6f] hover:bg-[#c2d9fc]"
                    }`}
                  >
                    {localAi.visionReady ? t("管理", "Manage") : t("去配置", "Configure")}
                  </button>
                </div>
              </div>
            )}

            {/* Compact Card 2: Built-in Native Whisper */}
            {showWhisperCard && (
              <div
                role="button"
                tabIndex={0}
                data-testid="local-ai-whisper-card"
                onClick={() => setActiveDetail({ type: "whisper" })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveDetail({ type: "whisper" });
                  }
                }}
                className="group flex min-h-[168px] cursor-pointer flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#1b1c1e] p-4 transition hover:border-white/[0.18] hover:bg-[#1f2023]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-[#d7dae0] ring-1 ring-white/[0.1]">
                        <FileAudio className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-[#f1f3f4]">
                          {t("本地语音转写", "Speech-to-Text")}
                        </h3>
                        <div className="truncate text-[11px] text-[#8e918f]">
                          {t("内置 · whisper.cpp", "Built-in · whisper.cpp")}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${whisperStatusPill.cls}`}
                    >
                      {whisperStatusPill.label}
                    </span>
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-[#9aa0a6]">
                    {t(
                      "免 Python 原生词级时间戳转写，中英文口播秒出文字稿并辅助精准去 NG。",
                      "Zero-Python native speech recognition with word timestamps for fast talking-head cuts.",
                    )}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                  <span className="truncate text-[11px] text-[#8e918f]">
                    {localAi.whisperInstalledBytes > 0
                      ? `${t("已装权重", "Models")} · ${formatBytes(localAi.whisperInstalledBytes)}`
                      : t("免 Python · 词级时间戳", "Zero Python · Timestamps")}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveDetail({ type: "whisper" });
                    }}
                    className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition ${
                      localAi.whisperReady
                        ? "border border-white/[0.12] bg-[#24262a] text-[#e3e3e3] hover:bg-[#2e3137]"
                        : "bg-[#a8c7fa] font-semibold text-[#062e6f] hover:bg-[#c2d9fc]"
                    }`}
                  >
                    {localAi.whisperReady
                      ? t("管理", "Manage")
                      : localAi.whisperInstalled && !localAi.status?.whisperRuntimeAvailable
                        ? t("补全引擎", "Get Engine")
                        : t("去配置", "Configure")}
                  </button>
                </div>
              </div>
            )}

            {/* Compact Card 3: Built-in Kokoro Voiceover TTS */}
            {showTtsCard && (
              <div
                role="button"
                tabIndex={0}
                data-testid="local-ai-tts-card"
                onClick={() => setActiveDetail({ type: "tts" })}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    setActiveDetail({ type: "tts" });
                  }
                }}
                className="group flex min-h-[168px] cursor-pointer flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#1b1c1e] p-4 transition hover:border-white/[0.18] hover:bg-[#1f2023]"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#172336] text-[#a8c7fa] ring-1 ring-[#a8c7fa]/20">
                        <Volume2 className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-[#f1f3f4]">
                          {t("本地配音合成", "Voiceover TTS")}
                        </h3>
                        <div className="truncate text-[11px] text-[#8e918f]">
                          {t("内置 · Kokoro TTS", "Built-in · Kokoro TTS")}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${ttsStatusPill.cls}`}
                    >
                      {ttsStatusPill.label}
                    </span>
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-[#9aa0a6]">
                    {t(
                      "免 Python 原生中英文多音色合成，支持内置 Kokoro 试听与自定义 OpenAI 语音接口。",
                      "Zero-Python bilingual voice synthesis via Kokoro or custom OpenAI /v1/audio/speech endpoints.",
                    )}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                  <span className="truncate text-[11px] text-[#8e918f]">
                    {ttsCustomReady
                      ? localAi.status?.config.ttsCustomModelName || "OpenAI Speech"
                      : activeTtsModel
                        ? `${shortPresetLabel(activeTtsModel.id)} · ${formatBytes(localAi.ttsInstalledBytes)}`
                        : `${t("推荐", "Rec")}: ${shortPresetLabel(localAi.recommendedTtsId)}`}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setActiveDetail({ type: "tts" });
                    }}
                    className={`shrink-0 rounded-full px-3 py-1 text-[11px] font-medium transition ${
                      localAi.ttsReady || ttsCustomReady
                        ? "border border-white/[0.12] bg-[#24262a] text-[#e3e3e3] hover:bg-[#2e3137]"
                        : "bg-[#a8c7fa] font-semibold text-[#062e6f] hover:bg-[#c2d9fc]"
                    }`}
                  >
                    {localAi.ttsReady || ttsCustomReady
                      ? t("试听 / 管理", "Audition")
                      : localAi.ttsInstalled && !localAi.status?.ttsRuntimeAvailable
                        ? t("补全引擎", "Get Engine")
                        : t("去配置", "Configure")}
                  </button>
                </div>
              </div>
            )}

            {/* Compact Cards 4+: External Plugins */}
            {filteredItems.map((item) => {
              const dlTask = tasks.find((tk) => tk.key === `plugin:${item.pluginId}`) ?? null;
              const isRunning = Boolean(item.runtime?.running);
              const shaValid = item.artifact ? isValidNonZeroSha256(item.artifact.sha256) : false;
              const kindPair = KIND_LABELS[item.kind] ?? ["扩展", "Plugin"];
              const verText = item.installedVersion || item.latestVersion;

              const extStatus = item.installed
                ? item.hasUpdate
                  ? {
                      label: t("有更新", "Update"),
                      cls: "border-[#a8c7fa]/35 bg-[#172336] text-[#a8c7fa]",
                    }
                  : isRunning
                    ? {
                        label: t("运行中", "Active"),
                        cls: "border-[#a8c7fa]/35 bg-[#172336] text-[#a8c7fa]",
                      }
                    : {
                        label: t("已安装", "Installed"),
                        cls: "border-white/[0.1] bg-[#131314] text-[#c4c7c5]",
                      }
                : {
                    label: t("未安装", "Available"),
                    cls: "border-white/[0.08] bg-[#131314] text-[#9aa0a6]",
                  };

              return (
                <div
                  key={item.pluginId}
                  role="button"
                  tabIndex={0}
                  data-testid={`plugin-card-${item.pluginId}`}
                  onClick={() => openExternalDetail(item)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openExternalDetail(item);
                    }
                  }}
                  className="group flex min-h-[168px] cursor-pointer flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#1b1c1e] p-4 transition hover:border-white/[0.18] hover:bg-[#1f2023]"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#172336] text-[#a8c7fa] ring-1 ring-[#a8c7fa]/20">
                          {item.kind === "recorder" ? <Video className="h-4.5 w-4.5" /> : <Puzzle className="h-4.5 w-4.5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <h3 className="truncate text-sm font-semibold text-[#f1f3f4]">
                              {item.name}
                            </h3>
                            <TrustBadge trust={item.trustLevel} />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#8e918f]">
                            <span className="truncate">
                              {t(kindPair[0], kindPair[1])}
                              {verText ? ` · v${verText}` : ""}
                            </span>
                            {item.agentTools.length > 0 && (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.08] bg-[#131314] px-1.5 py-0.5 text-[10px] text-[#c4c7c5]">
                                <Terminal className="h-2.5 w-2.5 text-[#a8c7fa]" />
                                {t(`AI 工具 ×${item.agentTools.length}`, `Agent ×${item.agentTools.length}`)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium ${extStatus.cls}`}
                      >
                        {extStatus.label}
                      </span>
                    </div>

                    <p className="line-clamp-2 text-xs leading-relaxed text-[#9aa0a6]">
                      {item.summary || item.description}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
                    <span className="truncate text-[11px] text-[#8e918f]">
                      {!item.compatible
                        ? t(`需 v${item.minAppVersion ?? "?"}+`, `Requires v${item.minAppVersion ?? "?"}+`)
                        : item.installed && item.hasUpdate && item.latestVersion
                          ? `v${item.installedVersion} → v${item.latestVersion}`
                          : t("点击查看详情", "Click for details")}
                    </span>

                    <div
                      className="shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {!item.installed ? (
                        item.artifact && item.latestVersion ? (
                          <DownloadActionButton
                            variant="pill"
                            testId={`btn-install-plugin-${item.pluginId}`}
                            task={dlTask}
                            idleLabel={shaValid ? t("安装", "Install") : t("暂无安装包", "Unavailable")}
                            disabled={!item.compatible || !shaValid || offline}
                            onStart={() => handleInstallOrUpdate(item)}
                          />
                        ) : (
                          <button
                            type="button"
                            onClick={() => openExternalDetail(item)}
                            className="rounded-full border border-white/[0.12] bg-[#24262a] px-3 py-1 text-[11px] font-medium text-[#e3e3e3] hover:bg-[#2e3137]"
                          >
                            {t("查看", "Details")}
                          </button>
                        )
                      ) : item.pluginId === "pie-recorder" && onOpenRecorder ? (
                        <button
                          type="button"
                          data-testid="btn-open-recorder-from-plugin"
                          onClick={onOpenRecorder}
                          className="inline-flex items-center gap-1 rounded-full bg-[#a8c7fa] px-3 py-1 text-[11px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
                        >
                          <Video className="h-3 w-3" />
                          {t("打开录制器", "Open Recorder")}
                        </button>
                      ) : item.hasUpdate && item.artifact && item.latestVersion ? (
                        <DownloadActionButton
                          variant="pill"
                          testId={`btn-update-plugin-${item.pluginId}`}
                          task={dlTask}
                          idleLabel={t("更新", "Update")}
                          disabled={!item.compatible || !shaValid || offline}
                          onStart={() => handleInstallOrUpdate(item)}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => openExternalDetail(item)}
                          className="rounded-full border border-white/[0.12] bg-[#24262a] px-3 py-1 text-[11px] font-medium text-[#e3e3e3] hover:bg-[#2e3137]"
                        >
                          {t("管理", "Manage")}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Offline Archive Import Modal */}
      {importOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setImportOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleImportSubmit(e)}
            className="w-full max-w-lg rounded-3xl border border-white/[0.12] bg-[#1a1b1d] p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">
                {t("导入本地离线插件包", "Import Offline Plugin Archive")}
              </h3>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[#9aa0a6]">
              {t(
                "输入本地已下载的 .zip 或 .tar.gz 插件包绝对路径。导入时会自动校验包内 plugin.json、当前操作系统可执行入口及 SHA-256。",
                "Enter the full path to a local .zip or .tar.gz plugin archive containing plugin.json.",
              )}
            </p>
            <div className="flex items-center gap-2">
              <input
                value={importPath}
                onChange={(e) => setImportPath(e.target.value)}
                placeholder={
                  hubRuntime.os === "windows"
                    ? "D:\\Downloads\\pie-recorder-windows-x64.zip"
                    : "/Users/name/Downloads/pie-recorder-macos-arm64.tar.gz"
                }
                required
                className="min-w-0 flex-1 rounded-xl border border-white/[0.12] bg-[#131314] px-3.5 py-2 text-xs font-mono text-white focus:border-[#a8c7fa]/60 focus:outline-none"
              />
              {isTauriRuntime() && (
                <button
                  type="button"
                  onClick={() => {
                    void pickMediaFile(null, "archive").then((chosen) => {
                      if (chosen) setImportPath(chosen);
                    });
                  }}
                  className="shrink-0 rounded-xl border border-white/[0.12] bg-[#202226] px-3 py-2 text-xs text-[#e3e3e3] transition hover:bg-[#2a2d33]"
                >
                  {t("浏览...", "Browse...")}
                </button>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-full px-4 py-1.5 text-xs text-[#c4c7c5] hover:bg-white/[0.08]"
              >
                {t("取消", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={importing}
                className="rounded-full bg-[#a8c7fa] px-4 py-1.5 text-xs font-semibold text-[#062e6f] hover:bg-[#c2d9fc] disabled:opacity-50"
              >
                {importing ? t("正在校验并解压...", "Installing...") : t("开始导入", "Import")}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Unified Plugin Detail Modal */}
      {activeDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setActiveDetail(null)}
        >
          <div
            data-testid="plugin-detail-modal"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-white/[0.12] bg-[#1a1b1d] shadow-2xl"
          >
            {/* Modal Header for Vision / Whisper / TTS */}
            {(activeDetail.type === "vision" ||
              activeDetail.type === "whisper" ||
              activeDetail.type === "tts") && (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] px-6 py-4">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#172336] text-[#a8c7fa]">
                      {activeDetail.type === "vision" ? (
                        <Eye className="h-5 w-5" />
                      ) : activeDetail.type === "whisper" ? (
                        <FileAudio className="h-5 w-5" />
                      ) : (
                        <Volume2 className="h-5 w-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-white">
                          {activeDetail.type === "vision"
                            ? t("本地视觉内容理解（Qwen2.5-VL + llama.cpp）", "Local Vision Indexer (Qwen2.5-VL + llama.cpp)")
                            : activeDetail.type === "whisper"
                              ? t("本地原生语音转写（whisper.cpp · 免 Python）", "Native Speech-to-Text (whisper.cpp)")
                              : t("本地配音合成（Kokoro v1.1 · 免 Python）", "Local Voiceover Synthesis (Kokoro v1.1)")}
                        </h3>
                        <span className="rounded-full border border-white/[0.1] bg-[#202226] px-2 py-0.5 text-[10px] font-medium text-[#c4c7c5]">
                          {t("内置插件", "Built-in")}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#9aa0a6]">
                        {activeDetail.type === "vision"
                          ? t(
                              "识别长口播无声演示防误剪、低头翻稿 NG 与录屏 OCR；按需自动拉起推理，闲置自动卸载释放内存。",
                              "Detects silent screen demos, NG retakes, and on-screen OCR. Auto-starts and unloads GPU memory when idle.",
                            )
                          : activeDetail.type === "whisper"
                            ? t(
                                "一键拉取官方静态二进制与 GGML 量化权重，免装 Python 即可生成词级时间戳字幕。",
                                "Downloads native whisper.cpp binaries and GGML models for word-level transcription without Python.",
                              )
                            : t(
                                "内置 sherpa-onnx 原生 Kokoro 推理，支持多音色中文/英文合成试听与自定义 OpenAI /v1/audio/speech 接口。",
                                "Native sherpa-onnx Kokoro TTS with bilingual voices, live audition, and custom OpenAI /v1/audio/speech support.",
                              )}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {localAi.inDesktop && localAi.status?.storageDir && (
                      <button
                        type="button"
                        onClick={() => void revealInExplorer(localAi.status!.storageDir)}
                        className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#202226] px-2.5 py-1 text-[11px] text-[#c4c7c5] hover:text-white"
                      >
                        <FolderOpen className="h-3 w-3" />
                        <span>
                          {t("权重目录", "Models Dir")} ({formatBytes(localAi.status.diskUsageBytes)})
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void localAi.refreshStatus()}
                      className="rounded-full border border-white/[0.1] bg-[#202226] p-1.5 text-[#c4c7c5] hover:text-white"
                      title={t("刷新状态", "Refresh")}
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${localAi.loading ? "animate-spin" : ""}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveDetail(null)}
                      className="rounded-full p-1.5 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto p-6">
                  <LocalAiDetailBody kind={activeDetail.type} ctrl={localAi} />
                </div>
              </>
            )}

            {/* Modal Header & Body for External Plugins */}
            {activeDetail.type === "external" && detailItem && (() => {
              const dlTask = tasks.find((tk) => tk.key === `plugin:${detailItem.pluginId}`) ?? null;
              const isRunning = Boolean(detailItem.runtime?.running);
              const busy = busyPluginId === detailItem.pluginId;
              const shaValid = detailItem.artifact
                ? isValidNonZeroSha256(detailItem.artifact.sha256)
                : false;
              const perms = detailItem.artifact?.requiredPermissions ?? [];
              const verText = detailItem.installedVersion || detailItem.latestVersion;

              return (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] px-6 py-4">
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#172336] text-[#a8c7fa]">
                        {detailItem.kind === "recorder" ? (
                          <Video className="h-5 w-5" />
                        ) : (
                          <Puzzle className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold text-white">{detailItem.name}</h3>
                          <TrustBadge trust={detailItem.trustLevel} />
                          {verText && (
                            <span className="rounded-full border border-white/[0.1] bg-[#131314] px-2 py-0.5 font-mono text-[10px] text-[#c4c7c5]">
                              v{verText}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#9aa0a6]">
                          {detailItem.summary || detailItem.description}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {!detailItem.installed ? (
                        detailItem.artifact && detailItem.latestVersion ? (
                          <DownloadActionButton
                            variant="pill"
                            task={dlTask}
                            idleLabel={
                              shaValid
                                ? t(`安装 v${detailItem.latestVersion}`, `Install v${detailItem.latestVersion}`)
                                : t("暂无可用安装包", "No Verified Build")
                            }
                            disabled={!detailItem.compatible || !shaValid || offline}
                            onStart={() => handleInstallOrUpdate(detailItem)}
                          />
                        ) : null
                      ) : (
                        <>
                          {detailItem.pluginId === "pie-recorder" && onOpenRecorder && (
                            <button
                              type="button"
                              onClick={() => {
                                setActiveDetail(null);
                                onOpenRecorder();
                              }}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#a8c7fa] px-3.5 py-1.5 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
                            >
                              <Video className="h-3.5 w-3.5" />
                              {t("打开录制器", "Open Recorder")}
                            </button>
                          )}
                          {detailItem.hasUpdate && detailItem.artifact && detailItem.latestVersion && (
                            <DownloadActionButton
                              variant="pill"
                              task={dlTask}
                              idleLabel={t(`更新至 v${detailItem.latestVersion}`, `Update v${detailItem.latestVersion}`)}
                              disabled={!detailItem.compatible || !shaValid || offline}
                              onStart={() => handleInstallOrUpdate(detailItem)}
                            />
                          )}
                          {detailItem.localPath && isTauriRuntime() && (
                            <button
                              type="button"
                              onClick={() => void revealInExplorer(detailItem.localPath!)}
                              title={t("打开安装目录", "Open Install Folder")}
                              className="rounded-full border border-white/[0.1] bg-[#202226] p-1.5 text-[#c4c7c5] hover:text-white"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {isTauriRuntime() && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleUninstall(detailItem)}
                              title={t("卸载插件", "Uninstall")}
                              className="rounded-full border border-white/[0.1] bg-[#202226] p-1.5 text-[#9aa0a6] hover:border-[#f28b82]/40 hover:text-[#f28b82]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveDetail(null)}
                        className="rounded-full p-1.5 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  <div className="overflow-y-auto p-6 space-y-4">
                    {!detailItem.compatible && (
                      <div className="flex items-center gap-2 rounded-xl border border-[#fdd663]/30 bg-[#2b220d]/70 px-3.5 py-2.5 text-xs text-[#f7e7b4]">
                        <AlertTriangle className="h-4 w-4 shrink-0" />
                        <span>
                          {detailItem.minAppVersion
                            ? t(
                                `需要 Pie AICut v${detailItem.minAppVersion} 或更高版本（当前 v${hubRuntime.version}）`,
                                `Requires Pie AICut v${detailItem.minAppVersion}+ (current v${hubRuntime.version})`,
                              )
                            : t("暂不兼容当前客户端版本", "Incompatible with current app version")}
                        </span>
                      </div>
                    )}

                    {/* Detailed description */}
                    {detailItem.description && detailItem.description !== detailItem.summary && (
                      <p className="text-xs leading-relaxed text-[#c4c7c5]">{detailItem.description}</p>
                    )}

                    {/* Human-friendly capabilities */}
                    {detailItem.capabilities.length > 0 && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-medium text-[#9aa0a6]">
                          {t("核心能力", "Capabilities")}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {detailItem.capabilities.map((cap) => {
                            const pair = CAPABILITY_LABELS[cap];
                            return (
                              <span
                                key={cap}
                                className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#131314] px-2.5 py-1 text-[11px] text-[#d7dae0]"
                              >
                                <CheckCircle2 className="h-3 w-3 text-[#a8c7fa]" />
                                {pair ? t(pair[0], pair[1]) : cap}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Required OS permissions */}
                    {perms.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-[#131314] px-3.5 py-2.5 text-xs">
                        <Lock className="h-3.5 w-3.5 text-[#fdd663]" />
                        <span className="text-[#c4c7c5]">{t("需要系统权限：", "OS Permissions:")}</span>
                        {perms.map((p) => {
                          const pair = PERM_LABELS[p];
                          return (
                            <span
                              key={p}
                              className="rounded-full bg-[#2b220d] px-2.5 py-0.5 text-[11px] text-[#f7e7b4]"
                            >
                              {pair ? t(pair[0], pair[1]) : p}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {detailItem.agentTools.length > 0 && (
                      <div className="space-y-2 rounded-2xl border border-white/[0.08] bg-[#131416] p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#e3e3e3]">
                            <Terminal className="h-3.5 w-3.5 text-[#a8c7fa]" />
                            <span>
                              {t(
                                `暴露给 AI Agent 的 MCP 工具（${detailItem.agentTools.length} 项）`,
                                `MCP Tools Exposed to AI Agents (${detailItem.agentTools.length})`,
                              )}
                            </span>
                          </div>
                          <span className="text-[10px] text-[#8e918f]">
                            {t("AI 调用时若插件未启动将自动按需拉起", "Auto-starts plugin on demand when invoked")}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {detailItem.agentTools.map((tool) => {
                            const isCopied = copiedMcpName === tool.mcpName;
                            return (
                              <div
                                key={tool.mcpName}
                                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#1b1c1e]/80 px-3 py-2 text-xs"
                              >
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <code className="font-mono text-[11px] font-semibold text-[#a8c7fa]">
                                      {tool.mcpName}
                                    </code>
                                    <span className="rounded-full border border-white/[0.08] bg-[#131314] px-1.5 py-0.5 text-[10px] text-[#c4c7c5]">
                                      {tool.source === "live" ? t("实时探测", "Live") : t("清单声明", "Manifest")}
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#9aa0a6]">{tool.description}</p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleCopyMcpName(tool.mcpName)}
                                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-[#202226] px-2.5 py-1 text-[10px] text-[#c4c7c5] hover:text-white"
                                >
                                  {isCopied ? (
                                    <>
                                      <Check className="h-3 w-3 text-[#a8c7fa]" />
                                      <span>{t("已复制", "Copied")}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="h-3 w-3" />
                                      <span>{t("复制名", "Copy")}</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {detailItem.releaseNotes && (
                      <div className="rounded-2xl border border-white/[0.08] bg-[#131314] p-3.5 text-xs space-y-1">
                        <div className="font-medium text-[#e3e3e3]">{t("版本说明", "Release Notes")}</div>
                        <div className="whitespace-pre-wrap text-[#9aa0a6]">{detailItem.releaseNotes}</div>
                      </div>
                    )}

                    {/* Collapsible Companion Process & Diagnostics (Advanced) */}
                    <div className="rounded-2xl border border-white/[0.08] bg-[#131314]">
                      <button
                        type="button"
                        onClick={() => {
                          const next = !diagOpen;
                          setDiagOpen(next);
                          if (next && detailItem.runtime?.running && !healthProbe) {
                            void probeHealthFor(detailItem.pluginId);
                          }
                        }}
                        className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-medium text-[#c4c7c5] hover:text-white"
                      >
                        <span className="inline-flex items-center gap-2">
                          <Activity className="h-3.5 w-3.5 text-[#9aa0a6]" />
                          <span>{t("后台进程与诊断（高级）", "Companion Process & Diagnostics")}</span>
                          {isRunning && (
                            <span className="rounded-full bg-[#172336] px-2 py-0.5 font-mono text-[10px] text-[#a8c7fa]">
                              :{detailItem.runtime?.port}
                            </span>
                          )}
                        </span>
                        {diagOpen ? (
                          <ChevronDown className="h-4 w-4 text-[#9aa0a6]" />
                        ) : (
                          <ChevronRight className="h-4 w-4 text-[#9aa0a6]" />
                        )}
                      </button>

                      {diagOpen && (
                        <div className="space-y-3 border-t border-white/[0.06] px-4 py-3 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[#9aa0a6]">
                              {isRunning
                                ? `Running (PID ${detailItem.runtime?.pid ?? "?"} · :${detailItem.runtime?.port ?? "?"})`
                                : t("后台进程未运行（打开录制器时会自动唤醒）", "Stopped (auto-starts when needed)")}
                            </span>
                            {detailItem.installed && isTauriRuntime() && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void (isRunning ? handleStop(detailItem) : handleStart(detailItem))}
                                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] font-medium transition disabled:cursor-wait disabled:opacity-70 ${
                                  isRunning
                                    ? "border border-[#f28b82]/40 bg-[#311817]/80 text-[#f28b82] hover:bg-[#3e1e1c]"
                                    : "border border-white/[0.14] bg-[#202226] text-[#e3e3e3] hover:bg-[#2a2d33]"
                                }`}
                              >
                                {busy ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : isRunning ? (
                                  <Square className="h-3 w-3" />
                                ) : (
                                  <Play className="h-3 w-3" />
                                )}
                                {busy
                                  ? isRunning
                                    ? t("停止中...", "Stopping...")
                                    : t("启动中...", "Starting...")
                                  : isRunning
                                    ? t("停止后台进程", "Stop Process")
                                    : t("手动启动进程", "Start Process")}
                              </button>
                            )}
                          </div>

                          {probingHealth ? (
                            <div className="text-[#8e918f]">{t("正在探测 /api/health ...", "Probing /api/health...")}</div>
                          ) : healthProbe ? (
                            <pre className="max-h-40 overflow-auto rounded-xl bg-[#0e0f11] p-2.5 font-mono text-[11px] text-[#c4c7c5]">
                              {JSON.stringify(healthProbe, null, 2)}
                            </pre>
                          ) : null}

                          <div className="space-y-1 border-t border-white/[0.06] pt-2.5 font-mono text-[11px] text-[#8e918f]">
                            <div>ID: {detailItem.pluginId} · Author: {detailItem.author} · {detailItem.license}</div>
                            {detailItem.localPath && <div className="truncate">Path: {detailItem.localPath}</div>}
                            {detailItem.artifact?.sha256 && (
                              <div className="truncate">SHA-256: {detailItem.artifact.sha256}</div>
                            )}
                            {detailItem.artifact?.preferredUrl && (
                              <div className="truncate">URL: {detailItem.artifact.preferredUrl}</div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}

      {/* Floating Toast */}
      {toast && (
        <div
          className={`fixed right-6 bottom-6 z-50 max-w-md rounded-2xl border px-4 py-2.5 text-xs shadow-2xl backdrop-blur-md ${
            toast.kind === "ok"
              ? "border-white/[0.14] bg-[#1b2220]/95 text-[#d7ece0]"
              : "border-[#f28b82]/45 bg-[#311817]/95 text-[#f6d6d3]"
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}

function TrustBadge({ trust }: { trust: string }) {
  const { t } = useI18n();
  if (trust === "official") {
    return (
      <span className="shrink-0 rounded-full bg-[#172336] px-2 py-0.5 text-[10px] font-medium text-[#a8c7fa]">
        {t("官方", "Official")}
      </span>
    );
  }
  if (trust === "verified") {
    return (
      <span className="shrink-0 rounded-full border border-white/[0.1] bg-[#202226] px-2 py-0.5 text-[10px] font-medium text-[#c4c7c5]">
        {t("已验证", "Verified")}
      </span>
    );
  }
  return (
    <span className="shrink-0 rounded-full bg-[#282a2c] px-2 py-0.5 text-[10px] text-[#c4c7c5]">
      {t("社区", "Community")}
    </span>
  );
}
