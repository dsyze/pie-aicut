import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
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
  Trash2,
  Video,
  WifiOff,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import { useDownloadManagerState } from "../editor/download-manager";
import type { HubPreferences } from "../editor/hub-client";
import {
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
  pluginsGetRootDir,
  pluginsImportArchive,
  pluginsIpcCall,
  pluginsListRegistries,
  pluginsSaveRegistries,
  pluginsStart,
  pluginsStop,
  pluginsUninstall,
  revealInExplorer,
  type HubRuntimeInfoDto,
  type PluginRegistryConfig,
} from "../tauri-bridge";
import { DownloadActionButton } from "./DownloadCenter";
import { LocalAiPluginPanel } from "./LocalAiPluginPanel";
import { matchesLocalAiCards } from "../editor/local-ai";

interface PluginsHubProps {
  hubPrefs: HubPreferences;
  hubRuntime: HubRuntimeInfoDto;
  onOpenRecorder?: () => void;
  onCatalogSynced?: (items: PluginCatalogItem[]) => void;
  onEnvironmentChanged?: () => void;
}

const KIND_TABS: Array<{ id: "all" | PluginKind; label: [string, string] }> = [
  { id: "all", label: ["全部类型", "All Kinds"] },
  { id: "recorder", label: ["采集录制", "Recorder"] },
  { id: "asr", label: ["语音识别", "ASR"] },
  { id: "vision", label: ["视觉增强", "Vision"] },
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

function formatBytesShort(bytes?: number | null): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function PluginsHub({
  hubPrefs,
  hubRuntime,
  onOpenRecorder,
  onCatalogSynced,
  onEnvironmentChanged,
}: PluginsHubProps) {
  const { locale, t } = useI18n();
  const { tasks } = useDownloadManagerState();
  const [items, setItems] = useState<PluginCatalogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [hubReachable, setHubReachable] = useState(true);
  const [rootDir, setRootDir] = useState("~/.pie-aicut/plugins");

  const [statusFilter, setStatusFilter] = useState<"all" | "installed" | "updatable">("all");
  const [kindFilter, setKindFilter] = useState<"all" | PluginKind>("all");
  const [query, setQuery] = useState("");
  const [localAiSummary, setLocalAiSummary] = useState({
    total: 2,
    installed: 0,
    visionInstalled: false,
    whisperInstalled: false,
  });
  const [toast, setToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Offline archive import modal
  const [importOpen, setImportOpen] = useState(false);
  const [importPath, setImportPath] = useState("");
  const [importing, setImporting] = useState(false);

  // Custom registries modal
  const [registriesOpen, setRegistriesOpen] = useState(false);
  const [registries, setRegistries] = useState<PluginRegistryConfig[]>([]);
  const [newRegName, setNewRegName] = useState("");
  const [newRegUrl, setNewRegUrl] = useState("");

  // Diagnostics / Detail modal
  const [detailPluginId, setDetailPluginId] = useState<string | null>(null);
  const [healthProbe, setHealthProbe] = useState<Record<string, unknown> | null>(null);
  const [probingHealth, setProbingHealth] = useState(false);
  const [busyPluginId, setBusyPluginId] = useState<string | null>(null);

  const showToast = useCallback((kind: "ok" | "err", text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [dir, res, regs] = await Promise.all([
        pluginsGetRootDir().catch(() => "~/.pie-aicut/plugins"),
        syncPluginCatalog({
          hubPrefs,
          offlineEnv: hubRuntime.offlineEnv,
          appVersion: hubRuntime.version,
          os: hubRuntime.os,
          arch: hubRuntime.arch,
          lang: locale === "zh" ? "zh-CN" : "en-US",
          apiBase: hubRuntime.apiBaseOverride,
        }),
        pluginsListRegistries().catch(() => [] as PluginRegistryConfig[]),
      ]);
      setRootDir(dir);
      setItems(res.items);
      setOffline(res.offline);
      setHubReachable(res.hubReachable);
      setRegistries(regs);
      onCatalogSynced?.(res.items);
    } catch (err) {
      showToast("err", err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [hubPrefs, hubRuntime, locale, onCatalogSynced, showToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    return subscribePluginsChanged(() => {
      void refresh();
    });
  }, [refresh]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter === "installed" && !item.installed) return false;
      if (statusFilter === "updatable" && !(item.installed && item.hasUpdate)) return false;
      if (kindFilter !== "all" && item.kind !== kindFilter) return false;
      if (q) {
        const haystack = [
          item.pluginId,
          item.name,
          item.nameEn,
          item.nameZh,
          item.summary,
          item.author,
          ...item.capabilities,
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [items, kindFilter, query, statusFilter]);

  const detailItem = useMemo(
    () => (detailPluginId ? items.find((i) => i.pluginId === detailPluginId) ?? null : null),
    [detailPluginId, items],
  );

  const updatableCount = useMemo(
    () => items.filter((i) => i.installed && i.hasUpdate).length,
    [items],
  );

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
      if (detailPluginId === item.pluginId) setDetailPluginId(null);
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

  const openDetail = async (item: PluginCatalogItem) => {
    setDetailPluginId(item.pluginId);
    setHealthProbe(null);
    if (item.runtime?.running) {
      setProbingHealth(true);
      try {
        const res = await pluginsIpcCall(item.pluginId, "GET", "/api/health");
        setHealthProbe(res);
      } catch {
        setHealthProbe(null);
      } finally {
        setProbingHealth(false);
      }
    }
  };

  return (
    <div
      data-testid="plugins-hub"
      className="flex flex-1 flex-col overflow-y-auto bg-[#131314] px-6 py-8 text-[#e3e3e3]"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-2xl font-semibold tracking-tight text-[#e3e3e3]">
                {t("插件市场与扩展", "Plugins Hub")}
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
            <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[#9aa0a6]">
              <span>
                {t(
                  "按需下载原生伴侣进程与重型运行时（不膨胀主包），全量强校验 SHA-256，进程崩溃与权限隔离在",
                  "On-demand native companions & runtimes verified by SHA-256, stored under",
                )}
              </span>
              <button
                type="button"
                onClick={() => void revealInExplorer(rootDir)}
                title={t("在文件管理器中打开插件目录", "Reveal plugins folder")}
                className="inline-flex items-center gap-1 rounded bg-[#1e1f20] px-2 py-0.5 font-mono text-[11px] text-[#c4c7c5] hover:bg-[#282a2c] hover:text-white"
              >
                <FolderOpen className="h-3 w-3" />
                {rootDir}
              </button>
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
              onClick={() => void refresh()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#1e1f20] px-3.5 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:border-white/[0.2] hover:bg-[#282a2c] disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              {t("刷新", "Refresh")}
            </button>
          </div>
        </div>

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

        {/* Custom Registries Drawer */}
        {registriesOpen && (
          <div className="rounded-2xl border border-white/[0.1] bg-[#1b1c1e] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {t("插件索引源管理", "Plugin Registries")}
                </h2>
                <p className="text-[11px] text-[#9aa0a6] mt-0.5">
                  {t(
                    "默认优先使用 Pie AICut 官方源（自动镜像择优），断网或未配置时自动降级到 GitHub 静态索引。",
                    "Pie AICut Official is primary with static GitHub registry fallback.",
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRegistriesOpen(false)}
                className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#131314] px-3.5 py-2.5 text-xs flex items-center justify-between">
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
        {(() => {
          const totalPluginCount = items.length + localAiSummary.total;
          const installedPluginCount =
            items.filter((i) => i.installed).length + localAiSummary.installed;
          return (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#1b1c1e] p-1 text-xs">
              {(
                [
                  ["all", t(`全部 (${totalPluginCount})`, `All (${totalPluginCount})`)],
                  ["installed", t(`已安装 (${installedPluginCount})`, `Installed (${installedPluginCount})`)],
                  ["updatable", t(`可更新 (${updatableCount})`, `Updates (${updatableCount})`)],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatusFilter(id)}
                  className={`rounded-full px-3 py-1 text-xs transition ${
                    statusFilter === id
                      ? "bg-[#a8c7fa] font-semibold text-[#062e6f]"
                      : "text-[#c4c7c5] hover:text-white"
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
          );
        })()}

        <LocalAiPluginPanel
          statusFilter={statusFilter}
          kindFilter={kindFilter}
          query={query}
          hubRuntime={hubRuntime}
          onEnvironmentChanged={onEnvironmentChanged}
          onSummaryChange={setLocalAiSummary}
        />

        {/* Plugin Cards */}
        {(() => {
          const localMatch = matchesLocalAiCards(kindFilter, query);
          const localVisible =
            (localMatch.showVision &&
              (statusFilter === "all" || (statusFilter === "installed" && localAiSummary.visionInstalled))) ||
            (localMatch.showWhisper &&
              (statusFilter === "all" || (statusFilter === "installed" && localAiSummary.whisperInstalled)));
          if (loading && items.length === 0) {
            return localVisible ? null : (
              <div className="rounded-2xl border border-white/[0.07] bg-[#1b1c1e] p-10 text-center text-xs text-[#9aa0a6]">
                {t("正在同步插件目录...", "Loading plugin catalog...")}
              </div>
            );
          }
          if (filteredItems.length === 0) {
            return localVisible ? null : (
              <div className="rounded-2xl border border-dashed border-white/[0.1] bg-[#1b1c1e]/60 p-10 text-center space-y-2">
                <Puzzle className="mx-auto h-7 w-7 text-[#5f6368]" />
                <div className="text-sm font-medium text-[#c4c7c5]">
                  {offline
                    ? t("离线模式下暂无已安装的插件", "No locally installed plugins in offline mode")
                    : t("暂无匹配的插件", "No plugins match the current filter")}
                </div>
                <p className="text-xs text-[#8e918f]">
                  {t(
                    "你可以通过「导入离线包」安装本地 .zip 或 .tar.gz 插件压缩包。",
                    "You can install a local .zip or .tar.gz plugin archive via Import Archive.",
                  )}
                </p>
              </div>
            );
          }
          return (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {filteredItems.map((item) => {
              const dlTask = tasks.find((tk) => tk.key === `plugin:${item.pluginId}`) ?? null;
              const isRunning = Boolean(item.runtime?.running);
              const sizeStr = formatBytesShort(item.artifact?.sizeBytes);
              const perms = item.artifact?.requiredPermissions ?? [];
              const shaValid = item.artifact ? isValidNonZeroSha256(item.artifact.sha256) : false;
              const busy = busyPluginId === item.pluginId;

              return (
                <div
                  key={item.pluginId}
                  data-testid={`plugin-card-${item.pluginId}`}
                  className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#1b1c1e] p-5 transition hover:border-white/[0.16]"
                >
                  <div className="space-y-3">
                    {/* Top Meta Row */}
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#172336] text-[#a8c7fa] ring-1 ring-[#a8c7fa]/20">
                          {item.kind === "recorder" ? <Video className="h-5 w-5" /> : <Puzzle className="h-5 w-5" />}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="truncate text-sm font-semibold text-[#f1f3f4]">{item.name}</h3>
                            <TrustBadge trust={item.trustLevel} />
                            {isRunning && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.08] bg-[#1e1f20] px-2 py-0.5 font-mono text-[10px] font-medium text-[#c4c7c5]">
                                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#a8c7fa]" />
                                :{item.runtime?.port}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-[#8e918f]">
                            <span>{item.pluginId}</span>
                            <span>·</span>
                            <span>{item.license}</span>
                            {sizeStr && (
                              <>
                                <span>·</span>
                                <span>{sizeStr}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {item.installed ? (
                          <span className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#131314] px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#c4c7c5]">
                            <CheckCircle2 className="h-3 w-3 text-[#9aa0a6]" />v{item.installedVersion}
                          </span>
                        ) : item.latestVersion ? (
                          <span className="rounded-full border border-white/[0.1] bg-[#131314] px-2.5 py-0.5 font-mono text-[10px] text-[#c4c7c5]">
                            v{item.latestVersion}
                          </span>
                        ) : (
                          <span className="rounded-full border border-white/[0.08] bg-[#131314] px-2.5 py-0.5 text-[10px] text-[#8e918f]">
                            {t("待发版", "Pending Release")}
                          </span>
                        )}
                        {item.installed && item.hasUpdate && item.latestVersion && (
                          <span className="font-mono text-[10px] text-[#a8c7fa]">
                            → v{item.latestVersion}
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs leading-relaxed text-[#b4b7bc]">{item.summary || item.description}</p>

                    {/* Capabilities */}
                    {item.capabilities.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {item.capabilities.slice(0, 5).map((cap) => (
                          <span
                            key={cap}
                            className="rounded-md border border-white/[0.06] bg-[#131314] px-2 py-0.5 font-mono text-[10px] text-[#9aa0a6]"
                          >
                            {cap}
                          </span>
                        ))}
                        {item.capabilities.length > 5 && (
                          <span className="rounded-md bg-[#131314] px-2 py-0.5 font-mono text-[10px] text-[#8e918f]">
                            +{item.capabilities.length - 5}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Required OS Permissions */}
                    {perms.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#9aa0a6]">
                        <Lock className="h-3 w-3 text-[#fdd663]" />
                        <span>{t("需系统授权：", "Permissions:")}</span>
                        {perms.map((p) => {
                          const pair = PERM_LABELS[p];
                          return (
                            <span key={p} className="rounded bg-[#2b220d]/80 px-1.5 py-0.5 text-[#f7e7b4]">
                              {pair ? t(pair[0], pair[1]) : p}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {!item.compatible && (
                      <div className="flex items-center gap-1.5 rounded-xl border border-[#fdd663]/30 bg-[#2b220d]/70 px-3 py-1.5 text-[11px] text-[#f7e7b4]">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {item.minAppVersion
                            ? t(
                                `需要 Pie AICut v${item.minAppVersion} 或更高版本（当前 v${hubRuntime.version}）`,
                                `Requires Pie AICut v${item.minAppVersion}+ (current v${hubRuntime.version})`,
                              )
                            : t("暂不兼容当前客户端版本", "Incompatible with current app version")}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Bottom Actions */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {!item.installed ? (
                        item.artifact && item.latestVersion ? (
                          <DownloadActionButton
                            variant="pill"
                            testId={`btn-install-plugin-${item.pluginId}`}
                            task={dlTask}
                            idleLabel={
                              shaValid
                                ? t(`安装 v${item.latestVersion}`, `Install v${item.latestVersion}`)
                                : t("暂无可用校验包", "No Verified Build")
                            }
                            disabled={!item.compatible || !shaValid || offline}
                            onStart={() => handleInstallOrUpdate(item)}
                          />
                        ) : (
                          <span className="text-[11px] text-[#8e918f]">
                            {t("当前平台暂无构建产物（可手动导入离线包）", "No remote build for this OS")}
                          </span>
                        )
                      ) : (
                        <>
                          {item.pluginId === "pie-recorder" && onOpenRecorder && (
                            <button
                              type="button"
                              data-testid="btn-open-recorder-from-plugin"
                              onClick={onOpenRecorder}
                              className="inline-flex items-center gap-1 rounded-full bg-[#a8c7fa] px-3 py-1 text-[11px] font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc]"
                            >
                              <Video className="h-3 w-3" />
                              {t("打开录制浮条", "Open Recorder")}
                            </button>
                          )}
                          {isTauriRuntime() && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void (isRunning ? handleStop(item) : handleStart(item))}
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
                                  ? t("停止进程", "Stop")
                                  : t("启动服务", "Start")}
                            </button>
                          )}
                          {item.hasUpdate && item.artifact && item.latestVersion && (
                            <DownloadActionButton
                              variant="pill"
                              testId={`btn-update-plugin-${item.pluginId}`}
                              task={dlTask}
                              idleLabel={t(`更新至 v${item.latestVersion}`, `Update v${item.latestVersion}`)}
                              disabled={!item.compatible || !shaValid || offline}
                              onStart={() => handleInstallOrUpdate(item)}
                            />
                          )}
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void openDetail(item)}
                        className="inline-flex items-center gap-1 rounded-full border border-white/[0.1] bg-[#131314] px-2.5 py-1 text-[11px] text-[#c4c7c5] transition hover:border-white/[0.2] hover:text-white"
                      >
                        <Activity className="h-3 w-3" />
                        {t("详情与诊断", "Details")}
                      </button>
                      {item.installed && isTauriRuntime() && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleUninstall(item)}
                          title={t("卸载插件", "Uninstall")}
                          className="rounded-full border border-white/[0.08] bg-[#131314] p-1.5 text-[#9aa0a6] transition hover:border-[#f28b82]/40 hover:text-[#f28b82]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          );
        })()}
      </div>

      {/* Offline Archive Import Modal */}
      {importOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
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
            <input
              value={importPath}
              onChange={(e) => setImportPath(e.target.value)}
              placeholder={
                hubRuntime.os === "windows"
                  ? "D:\\Downloads\\pie-recorder-windows-x64.zip"
                  : "/Users/name/Downloads/pie-recorder-macos-arm64.tar.gz"
              }
              required
              className="w-full rounded-xl border border-white/[0.12] bg-[#131314] px-3.5 py-2 text-xs font-mono text-white focus:border-[#a8c7fa]/60 focus:outline-none"
            />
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

      {/* Plugin Details & Diagnostics Modal */}
      {detailItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-white/[0.12] bg-[#1a1b1d] p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-semibold text-white">{detailItem.name}</h3>
                  <TrustBadge trust={detailItem.trustLevel} />
                </div>
                <div className="mt-1 font-mono text-xs text-[#8e918f]">
                  {detailItem.pluginId} · {detailItem.author} · {detailItem.license}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDetailPluginId(null)}
                className="rounded-full p-1 text-[#9aa0a6] hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[#c4c7c5]">{detailItem.description}</p>

            {detailItem.releaseNotes && (
              <div className="rounded-2xl border border-white/[0.08] bg-[#131314] p-3.5 text-xs space-y-1">
                <div className="font-medium text-[#e3e3e3]">{t("版本说明", "Release Notes")}</div>
                <div className="whitespace-pre-wrap text-[#9aa0a6]">{detailItem.releaseNotes}</div>
              </div>
            )}

            <div className="rounded-2xl border border-white/[0.08] bg-[#131314] p-3.5 text-xs space-y-1.5 font-mono">
              <div className="text-[11px] font-sans font-medium text-[#e3e3e3]">
                {t("安装与校验状态", "Installation & Integrity")}
              </div>
              <div className="text-[#9aa0a6]">
                {t("状态：", "Status: ")}{detailItem.installed ? `Installed v${detailItem.installedVersion}` : "Not installed"}
              </div>
              {detailItem.localPath && (
                <div className="truncate text-[#9aa0a6]">Path: {detailItem.localPath}</div>
              )}
              {detailItem.artifact?.sha256 && (
                <div className="truncate text-[#9aa0a6]">SHA-256: {detailItem.artifact.sha256}</div>
              )}
              {detailItem.artifact?.preferredUrl && (
                <div className="truncate text-[#9aa0a6]">URL: {detailItem.artifact.preferredUrl}</div>
              )}
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#131314] p-3.5 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#e3e3e3]">
                  {t("伴侣进程健康探活", "Companion Health Probe")}
                </span>
                <span className={detailItem.runtime?.running ? "text-[#81c995]" : "text-[#8e918f]"}>
                  {detailItem.runtime?.running
                    ? `Running (PID ${detailItem.runtime.pid} · :${detailItem.runtime.port})`
                    : t("未运行", "Stopped")}
                </span>
              </div>
              {probingHealth ? (
                <div className="text-[#8e918f]">{t("正在探测 /api/health ...", "Probing /api/health...")}</div>
              ) : healthProbe ? (
                <pre className="max-h-48 overflow-auto rounded-xl bg-[#0f1012] p-2.5 font-mono text-[11px] text-[#a8dab5]">
                  {JSON.stringify(healthProbe, null, 2)}
                </pre>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function TrustBadge({ trust }: { trust: string }) {
  const { t } = useI18n();
  if (trust === "official") {
    return (
      <span className="rounded-full bg-[#172336] px-2 py-0.5 text-[10px] font-medium text-[#a8c7fa]">
        {t("官方", "Official")}
      </span>
    );
  }
  if (trust === "verified") {
    return (
      <span className="rounded-full bg-[#202226] px-2 py-0.5 text-[10px] font-medium text-[#c4c7c5]">
        {t("认证", "Verified")}
      </span>
    );
  }
  return (
    <span className="rounded-full bg-[#282a2c] px-2 py-0.5 text-[10px] font-medium text-[#c4c7c5]">
      {t("社区", "Community")}
    </span>
  );
}
