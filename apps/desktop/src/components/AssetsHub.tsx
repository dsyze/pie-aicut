import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BUILTIN_OFFICIAL_ASSETS,
  DOWNLOADABLE_OFFICIAL_ASSETS,
  MAP_KIT_ASSETS,
  type AssetKind,
  type AssetRecord,
  type AssetSource,
  type RegistrySourceConfig,
} from "@mappie/schema";
import {
  Check,
  Copy,
  Eye,
  FolderPlus,
  Globe,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { AssetPreviewCanvas } from "./AssetPreviewCanvas";
import { AssetPreviewModal } from "./AssetPreviewModal";
import { DownloadActionButton } from "./DownloadCenter";
import { SfxBrowser } from "./SfxBrowser";
import { SvgIconsBrowser } from "./SvgIconsBrowser";
import { useI18n } from "../i18n";
import {
  addCommunityRegistry,
  createLocalAsset,
  fetchRemoteRegistryAssets,
  filterAssets,
  getAssetsRootDir,
  listInstalledAssets,
  loadRegistries,
  removeCommunityRegistry,
  startAssetDownload,
  subscribeAssetsChanged,
  uninstallAsset,
} from "../editor/asset-manager";
import {
  isDownloadActive,
  useDownloadManagerState,
  type DownloadTask,
} from "../editor/download-manager";

const KIND_TABS: Array<{ id: "all" | "icons" | "sfx" | "map-kit" | AssetKind; label: [string, string] }> = [
  { id: "all", label: ["全部通用", "All General"] },
  { id: "icons", label: ["SVG 图标", "SVG Icons"] },
  { id: "sfx", label: ["音效库", "SFX"] },
  { id: "transition", label: ["转场", "Transitions"] },
  { id: "effect", label: ["特效与调色", "Effects"] },
  { id: "motion", label: ["动效组件", "Motion"] },
  { id: "font", label: ["字体", "Fonts"] },
  { id: "textStyle", label: ["文字样式", "Text styles"] },
  { id: "template", label: ["模板", "Templates"] },
  { id: "media", label: ["公共素材", "Media"] },
  { id: "theme", label: ["主题", "Themes"] },
  { id: "map-kit", label: ["历史地图套件", "Historical Map Kit"] },
];

const SOURCE_TABS: Array<{ id: "all" | AssetSource; label: [string, string] }> = [
  { id: "all", label: ["全部来源", "All"] },
  { id: "official", label: ["官方", "Official"] },
  { id: "local", label: ["本地自建", "Local"] },
  { id: "community", label: ["社区", "Community"] },
];

const KIND_LABELS: Record<AssetKind, [string, string]> = {
  template: ["模板", "Template"],
  geopack: ["地理包", "Geopack"],
  motion: ["动效", "Motion"],
  transition: ["转场", "Transition"],
  effect: ["特效", "Effect"],
  media: ["公共素材", "Media"],
  theme: ["主题", "Theme"],
  font: ["字体", "Font"],
  textStyle: ["文字样式", "Text style"],
};

function formatAssetSize(bytes?: number): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatDurationBadge(sec?: number): string | null {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return null;
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

const SOURCE_LABELS: Record<AssetSource, [string, string]> = {
  official: ["官方", "Official"],
  local: ["自建", "Local"],
  community: ["社区", "Community"],
};

const DEFAULT_INITIAL_ASSETS: AssetRecord[] = [
  ...BUILTIN_OFFICIAL_ASSETS,
  ...DOWNLOADABLE_OFFICIAL_ASSETS,
];

let cachedInstalledAssets: AssetRecord[] = DEFAULT_INITIAL_ASSETS;
let cachedRemoteAssets: AssetRecord[] = [];
let cachedRegistries: RegistrySourceConfig[] = [];
let cachedRootDir = "~/.pie-aicut/assets";
let hasAutoSyncedOfficial = false;

export function AssetsHub() {
  const { t } = useI18n();
  const [installedAssets, setInstalledAssets] = useState<AssetRecord[]>(() => cachedInstalledAssets);
  const [remoteAssets, setRemoteAssets] = useState<AssetRecord[]>(() => cachedRemoteAssets);
  const [registries, setRegistries] = useState<RegistrySourceConfig[]>(() => cachedRegistries);
  const [rootDir, setRootDir] = useState(() => cachedRootDir);

  const [kindFilter, setKindFilter] = useState<"all" | "icons" | "sfx" | "map-kit" | AssetKind>("all");
  const [sourceFilter, setSourceFilter] = useState<"all" | AssetSource>("all");
  const [query, setQuery] = useState("");
  const [iconQuery, setIconQuery] = useState("");
  const [sfxQuery, setSfxQuery] = useState("");
  const [copiedUri, setCopiedUri] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [syncingRegId, setSyncingRegId] = useState<string | null>(null);
  const autoSyncedRef = useRef(hasAutoSyncedOfficial);
  const { tasks: downloadTasks } = useDownloadManagerState();

  const [panelMode, setPanelMode] = useState<"none" | "registry" | "create">("none");
  const [hoveredUri, setHoveredUri] = useState<string | null>(null);
  const [previewAssetUri, setPreviewAssetUri] = useState<string | null>(null);

  // Add community registry form
  const [regId, setRegId] = useState("");
  const [regName, setRegName] = useState("");
  const [regUrl, setRegUrl] = useState("");

  // Create local asset form
  const [newId, setNewId] = useState("");
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<AssetKind>("effect");
  const [newDesc, setNewDesc] = useState("");
  const [newLicense, setNewLicense] = useState("GPL-3.0-or-later");

  const refreshAll = useCallback(async () => {
    const [inst, regs, dir] = await Promise.all([
      listInstalledAssets(),
      loadRegistries(),
      getAssetsRootDir(),
    ]);
    cachedInstalledAssets = inst;
    cachedRegistries = regs;
    cachedRootDir = dir;
    setInstalledAssets(inst);
    setRegistries(regs);
    setRootDir(dir);
  }, []);

  useEffect(() => {
    let alive = true;
    void refreshAll().then(async () => {
      if (!alive || autoSyncedRef.current) return;
      autoSyncedRef.current = true;
      hasAutoSyncedOfficial = true;
      try {
        const regs = cachedRegistries ?? (await loadRegistries());
        const enabledOfficial = regs.filter((r) => r.enabled && r.kind === "official");
        const fetchedAll = (
          await Promise.all(enabledOfficial.map((reg) => fetchRemoteRegistryAssets(reg).catch(() => [])))
        ).flat();
        if (alive && fetchedAll.length > 0) {
          setRemoteAssets((prev) => {
            const byUri = new Map<string, AssetRecord>();
            for (const p of prev) byUri.set(p.uri, p);
            for (const f of fetchedAll) byUri.set(f.uri, f);
            const next = Array.from(byUri.values());
            cachedRemoteAssets = next;
            return next;
          });
        }
      } catch {
        // Offline graceful fallback to built-in downloadable catalog
      }
    });
    return () => {
      alive = false;
    };
  }, [refreshAll]);

  useEffect(() => {
    return subscribeAssetsChanged(() => {
      void refreshAll();
    });
  }, [refreshAll]);

  const downloadByUri = useMemo(() => {
    const map = new Map<string, DownloadTask>();
    for (const task of downloadTasks) {
      if (task.kind === "asset" && !map.has(task.key)) {
        map.set(task.key, task);
      }
    }
    return map;
  }, [downloadTasks]);

  const mergedAssets = useMemo(() => {
    const isMapKitItem = (a: AssetRecord): boolean =>
      a.registryId === "pie-map-kit" ||
      a.kind === "geopack" ||
      a.tags.includes("map-kit") ||
      a.id === "media-xinhai-audio-pack" ||
      a.id === "geopack-china-cycles-8k";

    // Dedicated isolated view for the Historical Map Presentation Kit (`pie-map-kit`)
    if (kindFilter === "map-kit") {
      const mapByUri = new Map<string, AssetRecord>();
      for (const mk of MAP_KIT_ASSETS) {
        mapByUri.set(mk.uri, mk);
      }
      for (const inst of installedAssets) {
        if (isMapKitItem(inst) || mapByUri.has(inst.uri)) {
          const base = mapByUri.get(inst.uri);
          mapByUri.set(inst.uri, base ? { ...base, ...inst } : inst);
        }
      }
      return filterAssets(Array.from(mapByUri.values()), {
        source: sourceFilter === "all" ? undefined : sourceFilter,
        query,
      });
    }

    // Preserve stable built-in/installed insertion order and keep general Assets Hub 100% free of map-kit items.
    const map = new Map<string, AssetRecord>();
    for (const inst of installedAssets) {
      if (isMapKitItem(inst)) continue;
      map.set(inst.uri, inst);
    }
    for (const r of remoteAssets) {
      if (isMapKitItem(r)) continue;
      const existing = map.get(r.uri);
      if (!existing) {
        map.set(r.uri, r);
      } else if (!existing.installed && !existing.builtin) {
        // Update downloadable catalog metadata in-place without changing Map order
        map.set(r.uri, { ...existing, ...r, installed: false, builtin: false });
      }
    }
    return filterAssets(Array.from(map.values()), {
      kind: kindFilter === "all" || kindFilter === "icons" || kindFilter === "sfx" ? undefined : kindFilter,
      source: sourceFilter === "all" ? undefined : sourceFilter,
      query,
    });
  }, [installedAssets, remoteAssets, kindFilter, sourceFilter, query]);

  const previewAsset = useMemo(
    () => (previewAssetUri ? mergedAssets.find((a) => a.uri === previewAssetUri) ?? null : null),
    [mergedAssets, previewAssetUri],
  );

  const flashStatus = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => setStatusMsg(null), 4000);
  };

  const handleCopyUri = async (uri: string) => {
    try {
      await navigator.clipboard.writeText(uri);
      setCopiedUri(uri);
      window.setTimeout(() => setCopiedUri(null), 1500);
    } catch {
      setCopiedUri(null);
    }
  };

  const handleAddRegistry = async () => {
    if (!regId.trim() || !regName.trim() || !regUrl.trim()) return;
    try {
      const next = await addCommunityRegistry({ id: regId, name: regName, url: regUrl });
      cachedRegistries = next;
      setRegistries(next);
      setRegId("");
      setRegName("");
      setRegUrl("");
      flashStatus("已添加社区源，点击刷新即可拉取资产目录");
    } catch (err) {
      flashStatus(`添加源失败: ${String(err)}`);
    }
  };

  const handleSyncRegistry = async (reg: RegistrySourceConfig) => {
    setSyncingRegId(reg.id);
    try {
      const fetched = await fetchRemoteRegistryAssets(reg);
      setRemoteAssets((prev) => {
        const others = prev.filter((item) => item.registryId !== reg.id);
        const next = [...fetched, ...others];
        cachedRemoteAssets = next;
        return next;
      });
      flashStatus(`已从「${reg.name}」同步 ${fetched.length} 项资产`);
    } catch (err) {
      flashStatus(`同步「${reg.name}」失败: ${String(err)}`);
    } finally {
      setSyncingRegId(null);
    }
  };

  const handleCreateLocal = async () => {
    if (!newId.trim() || !newName.trim()) return;
    try {
      const created = await createLocalAsset({
        id: newId.trim(),
        kind: newKind,
        name: newName.trim(),
        description: newDesc.trim() || "本地自建资产",
        author: "Local Author",
        license: newLicense.trim() || "GPL-3.0-or-later",
        tags: ["local", newKind],
      });
      setNewId("");
      setNewName("");
      setNewDesc("");
      setPanelMode("none");
      setSourceFilter("local");
      flashStatus(`已创建本地资产 ${created.uri}`);
    } catch (err) {
      flashStatus(`创建失败: ${String(err)}`);
    }
  };

  const handleInstallRemote = async (record: AssetRecord) => {
    try {
      await startAssetDownload(record);
    } catch (err) {
      flashStatus(`安装失败: ${String(err)}`);
    }
  };

  const handleUninstall = async (record: AssetRecord) => {
    try {
      await uninstallAsset(record);
      flashStatus(`已移除 ${record.uri}`);
    } catch (err) {
      flashStatus(`移除失败: ${String(err)}`);
    }
  };

  return (
    <div
      data-testid="assets-hub"
      className="flex flex-1 flex-col overflow-y-auto bg-[#131314] px-6 py-8 text-[#e3e3e3]"
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
        {/* Top Row: Title + Path + Actions */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 max-w-2xl flex-1">
            <h1 className="text-2xl font-semibold tracking-tight text-[#e3e3e3]">{t("资产库", "Assets Hub")}</h1>
            <p className="mt-1 text-xs leading-relaxed text-[#8e918f]">
              {t("仅存放跨项目复用的转场、特效、动效与地理包（", "Stores reusable transitions, effects, motion packs & geopacks (")}
              <code className="font-mono text-[#c4c7c5]">{rootDir}</code>
              {t("）· 单项目音视频素材留存在各自工作目录，零服务器静态社区源按需订阅", ") · Per-project media stays in your project folder; subscribe to zero-server static registries on demand")}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              data-testid="btn-toggle-registries"
              onClick={() => setPanelMode((m) => (m === "registry" ? "none" : "registry"))}
              className={`flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${
                panelMode === "registry"
                  ? "border-[#a8c7fa]/50 bg-[#004a77] text-[#c2e7ff]"
                  : "border-white/[0.08] bg-[#1e1f20] text-[#c4c7c5] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              }`}
            >
              <Globe className="h-3.5 w-3.5" /> {t("管理源", "Registries")} ({registries.length})
            </button>

            <button
              data-testid="btn-toggle-create-local"
              onClick={() => setPanelMode((m) => (m === "create" ? "none" : "create"))}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                panelMode === "create"
                  ? "bg-[#282a2c] text-[#e3e3e3]"
                  : "bg-[#a8c7fa] text-[#062e6f] hover:bg-[#c2d9fc]"
              }`}
            >
              <FolderPlus className="h-3.5 w-3.5" /> {t("新建本地资产", "New Local Asset")}
            </button>
          </div>
        </div>

        {statusMsg && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#1e1f20] px-4 py-2.5 text-xs text-[#c4c7c5]">
            {statusMsg}
          </div>
        )}

        {/* Inline Panel: Community Registries */}
        {panelMode === "registry" && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#1e1f20] p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#e3e3e3]">官方源与社区源订阅（registries.json）</span>
              <button
                onClick={() => setPanelMode("none")}
                className="rounded-full p-1 text-[#8e918f] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              {registries.map((reg) => (
                <div
                  key={reg.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#131314] px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[#e3e3e3]">{reg.name}</span>
                      <span className="rounded-full bg-[#282a2c] px-2 py-0.5 font-mono text-[10px] text-[#9aa0a6]">
                        {reg.kind === "official" ? "官方" : "社区"}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[#8e918f]">{reg.url}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      onClick={() => void handleSyncRegistry(reg)}
                      disabled={syncingRegId === reg.id}
                      className="flex items-center gap-1 rounded-full bg-[#282a2c] px-3 py-1 text-[11px] text-[#e3e3e3] hover:bg-[#333537] disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${syncingRegId === reg.id ? "animate-spin" : ""}`} />
                      拉取索引
                    </button>
                    {reg.kind !== "official" && (
                      <button
                        onClick={async () => {
                          const nextRegs = await removeCommunityRegistry(reg.id);
                          cachedRegistries = nextRegs;
                          setRegistries(nextRegs);
                          setRemoteAssets((prev) => {
                            const next = prev.filter((a) => a.registryId !== reg.id);
                            cachedRemoteAssets = next;
                            return next;
                          });
                        }}
                        className="rounded-full p-1.5 text-[#8e918f] hover:bg-[#311817] hover:text-[#f28b82]"
                        title="移除此社区源"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-12">
              <input
                value={regId}
                onChange={(e) => setRegId(e.target.value)}
                placeholder="源 ID（如 my-community）"
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-3"
              />
              <input
                value={regName}
                onChange={(e) => setRegName(e.target.value)}
                placeholder="显示名称"
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-3"
              />
              <input
                value={regUrl}
                onChange={(e) => setRegUrl(e.target.value)}
                placeholder="HTTPS registry.json 地址"
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 font-mono text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-4"
              />
              <button
                onClick={() => void handleAddRegistry()}
                disabled={!regId.trim() || !regName.trim() || !regUrl.trim()}
                className="flex items-center justify-center gap-1 rounded-full bg-[#a8c7fa] px-4 py-2 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-35 sm:col-span-2"
              >
                <Plus className="h-3.5 w-3.5" /> 订阅源
              </button>
            </div>
          </div>
        )}

        {/* Inline Panel: Author Local Asset */}
        {panelMode === "create" && (
          <div className="rounded-2xl border border-white/[0.08] bg-[#1e1f20] p-5">
            <div className="mb-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-[#e3e3e3]">新建本地自建资产（存入 local/ 目录，自动生成 asset.json）</span>
              <button
                onClick={() => setPanelMode("none")}
                className="rounded-full p-1 text-[#8e918f] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
              <input
                data-testid="input-local-asset-id"
                value={newId}
                onChange={(e) => setNewId(e.target.value)}
                placeholder="资产 ID（英文如 my-crt-transition）"
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 font-mono text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-4"
              />
              <input
                data-testid="input-local-asset-name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="显示名称（如 复古关机转场）"
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-4"
              />
              <select
                value={newKind}
                onChange={(e) => setNewKind(e.target.value as AssetKind)}
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] outline-none focus:border-[#a8c7fa] sm:col-span-2"
              >
                {KIND_TABS.filter((tab) => tab.id !== "all" && tab.id !== "icons" && tab.id !== "sfx" && tab.id !== "map-kit").map((tab) => (
                  <option key={tab.id} value={tab.id}>
                    {t(tab.label[0], tab.label[1])}
                  </option>
                ))}
              </select>
              <input
                value={newLicense}
                onChange={(e) => setNewLicense(e.target.value)}
                placeholder="协议如 GPL-3.0-or-later"
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 font-mono text-xs text-[#e3e3e3] outline-none focus:border-[#a8c7fa] sm:col-span-2"
              />
              <input
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="一句话描述资产用途（AI 检索资产时会读取此说明）"
                className="rounded-full border border-white/[0.08] bg-[#131314] px-3.5 py-2 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa] sm:col-span-9"
              />
              <button
                data-testid="btn-submit-local-asset"
                onClick={() => void handleCreateLocal()}
                disabled={!newId.trim() || !newName.trim()}
                className="rounded-full bg-[#a8c7fa] px-4 py-2 text-xs font-semibold text-[#062e6f] transition hover:bg-[#c2d9fc] disabled:opacity-35 sm:col-span-3"
              >
                创建本地资产
              </button>
            </div>
          </div>
        )}

        {/* Filter & Search Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {KIND_TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setKindFilter(tab.id)}
                className={`rounded-full px-3 py-1 text-xs transition ${
                  kindFilter === tab.id
                    ? "bg-[#004a77] font-medium text-[#c2e7ff]"
                    : "bg-[#1e1f20] text-[#9aa0a6] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                }`}
              >
                {t(tab.label[0], tab.label[1])}
              </button>
            ))}
          </div>

          {kindFilter !== "icons" && kindFilter !== "sfx" && (
            <div className="flex items-center gap-2">
              <div className="flex items-center rounded-full bg-[#1e1f20] p-0.5">
                {SOURCE_TABS.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => setSourceFilter(s.id)}
                    className={`rounded-full px-2.5 py-1 text-[11px] transition ${
                      sourceFilter === s.id
                        ? "bg-[#282a2c] font-medium text-[#e3e3e3]"
                        : "text-[#8e918f] hover:text-[#e3e3e3]"
                    }`}
                  >
                    {t(s.label[0], s.label[1])}
                  </button>
                ))}
              </div>

              <div className="relative">
                <Search className="pointer-events-none absolute top-2 left-3 h-3.5 w-3.5 text-[#8e918f]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t("搜索资产名称 / URI...", "Search assets / URI...")}
                  className="w-48 rounded-full border border-white/[0.08] bg-[#1e1f20] py-1.5 pr-3 pl-8 text-xs text-[#e3e3e3] placeholder-[#6e7275] outline-none focus:border-[#a8c7fa]"
                />
              </div>
            </div>
          )}
        </div>

        {/* SVG Vector Icons Browser, SFX Browser, or Assets Grid */}
        {kindFilter === "icons" ? (
          <SvgIconsBrowser query={iconQuery} onQueryChange={setIconQuery} />
        ) : kindFilter === "sfx" ? (
          <SfxBrowser query={sfxQuery} onQueryChange={setSfxQuery} />
        ) : mergedAssets.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.06] bg-[#1e1f20] p-10 text-center text-xs text-[#8e918f]">
            {t(
              "没有匹配的资产。可以点击右上角「新建本地资产」或「管理源」接入社区资产。",
              "No matching assets. Click 'New Local Asset' or 'Registries' above to add community packs.",
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {mergedAssets.map((item, idx) => {
              const isHovered = hoveredUri === item.uri;
              const dlTask = downloadByUri.get(item.uri) ?? null;
              const dlActive = dlTask ? isDownloadActive(dlTask.status) : false;
              return (
                <div
                  key={item.uri}
                  data-testid={`asset-card-${item.id}`}
                  onMouseEnter={() => setHoveredUri(item.uri)}
                  onMouseLeave={() => setHoveredUri((cur) => (cur === item.uri ? null : cur))}
                  className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-white/[0.06] bg-[#1e1f20] transition hover:border-white/[0.16]"
                >
                  {/* Live 16:9 Real-Engine Visual Preview */}
                  <button
                    type="button"
                    data-testid={`btn-preview-asset-${item.id}`}
                    onClick={() =>
                      item.id === "iconpack-builtin-svg"
                        ? setKindFilter("icons")
                        : item.id === "sfxpack-builtin-dsp"
                          ? setKindFilter("sfx")
                          : setPreviewAssetUri(item.uri)
                    }
                    title={
                      item.id === "iconpack-builtin-svg"
                        ? t("打开 SVG 图标浏览器", "Open SVG Icons Browser")
                        : item.id === "sfxpack-builtin-dsp"
                          ? t("打开音效库试听波形", "Open SFX Audition Browser")
                          : t("点击打开大图实时调参预览", "Click to open live parameter preview")
                    }
                    className="relative aspect-video w-full overflow-hidden border-b border-white/[0.06] bg-[#131314] text-left"
                  >
                    <AssetPreviewCanvas
                      asset={item}
                      playing={isHovered}
                      eager={idx < 9}
                      width={384}
                      height={216}
                    />
                    {dlActive && (
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 bg-white/[0.1]">
                        <div
                          className="h-full bg-[#a8c7fa] transition-[width] duration-150"
                          style={{
                            width: `${Math.max(8, Math.round((dlTask?.progress ?? 0.25) * 100))}%`,
                          }}
                        />
                      </div>
                    )}
                    <div className="pointer-events-none absolute top-2.5 left-2.5 flex items-center gap-1.5 text-[10px]">
                      <span className="rounded-full bg-[#131314]/85 px-2 py-0.5 font-medium text-[#e3e3e3] backdrop-blur-sm">
                        {t(KIND_LABELS[item.kind][0], KIND_LABELS[item.kind][1])}
                      </span>
                      <span className="rounded-full bg-[#131314]/75 px-2 py-0.5 text-[#c4c7c5] backdrop-blur-sm">
                        {t(SOURCE_LABELS[item.source][0], SOURCE_LABELS[item.source][1])}
                      </span>
                    </div>
                    <div className="pointer-events-none absolute right-2.5 bottom-2.5 flex items-center gap-1 rounded-full bg-[#131314]/85 px-2.5 py-1 text-[10px] font-medium text-[#e3e3e3] opacity-0 backdrop-blur-sm transition group-hover:opacity-100">
                      {isHovered && (item.kind === "transition" || item.kind === "motion") ? (
                        <Play className="h-2.5 w-2.5 fill-current text-[#a8c7fa]" />
                      ) : (
                        <Eye className="h-3 w-3 text-[#a8c7fa]" />
                      )}
                      <span>{t("调参预览", "Preview")}</span>
                    </div>
                  </button>

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <div className="truncate text-sm font-medium text-[#e3e3e3]">{item.name}</div>
                        <span className="shrink-0 font-mono text-[10px] text-[#6e7275]">v{item.version}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#9aa0a6]">
                        {item.description}
                      </p>
                    </div>

                    <div className="mt-3.5 space-y-2 border-t border-white/[0.06] pt-2.5">
                      <button
                        onClick={() => void handleCopyUri(item.uri)}
                        title={t("复制 asset:// URI", "Copy asset:// URI")}
                        className="flex w-full items-center justify-between gap-2 rounded-lg bg-[#131314] px-2.5 py-1.5 font-mono text-[10px] text-[#c4c7c5] transition hover:bg-[#282a2c]"
                      >
                        <span className="truncate">{item.uri}</span>
                        {copiedUri === item.uri ? (
                          <Check className="h-3 w-3 shrink-0 text-[#81c995]" />
                        ) : (
                          <Copy className="h-3 w-3 shrink-0 text-[#6e7275]" />
                        )}
                      </button>

                      <div className="flex items-center justify-between text-[10px] text-[#6e7275]">
                        <div className="flex min-w-0 items-center gap-1.5 truncate">
                          <span className="truncate">{item.license}</span>
                          {formatAssetSize(item.sizeBytes) && (
                            <span className="shrink-0 rounded bg-[#131314] px-1.5 py-0.5 font-mono text-[9px] text-[#9aa0a6]">
                              {formatAssetSize(item.sizeBytes)}
                            </span>
                          )}
                          {formatDurationBadge(item.durationSec) && (
                            <span className="shrink-0 rounded bg-[#131314] px-1.5 py-0.5 font-mono text-[9px] text-[#9aa0a6]">
                              {formatDurationBadge(item.durationSec)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() =>
                              item.id === "iconpack-builtin-svg"
                                ? setKindFilter("icons")
                                : item.id === "sfxpack-builtin-dsp"
                                  ? setKindFilter("sfx")
                                  : setPreviewAssetUri(item.uri)
                            }
                            className="rounded-full bg-[#131314] px-2.5 py-0.5 text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                          >
                            {item.id === "iconpack-builtin-svg"
                              ? t("浏览图标", "Browse Icons")
                              : item.id === "sfxpack-builtin-dsp"
                                ? t("试听音效", "Browse SFX")
                                : t("预览", "Preview")}
                          </button>
                          {item.builtin ? (
                            <span className="rounded-full bg-[#131314] px-2 py-0.5 text-[#8e918f]">
                              {t("核心内置", "Built-in")}
                            </span>
                          ) : item.installed ? (
                            <button
                              onClick={() => void handleUninstall(item)}
                              className="flex items-center gap-1 rounded-full px-2 py-0.5 text-[#9aa0a6] hover:bg-[#311817] hover:text-[#f28b82]"
                            >
                              <Trash2 className="h-3 w-3" /> {t("移除", "Remove")}
                            </button>
                          ) : (
                            <DownloadActionButton
                              variant="pill"
                              task={dlTask?.status === "completed" ? null : dlTask}
                              idleLabel={t("安装", "Install")}
                              onStart={() => handleInstallRemote(item)}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {previewAsset && (
        <AssetPreviewModal asset={previewAsset} onClose={() => setPreviewAssetUri(null)} />
      )}
    </div>
  );
}
