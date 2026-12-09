import {
  sanitizeCustomMotionSvg,
  sharedSfxPlayer,
  validateCustomCodeModuleSource,
} from "@mappie/engine";
import {
  AssetManifestSchema,
  BUILTIN_OFFICIAL_ASSETS,
  buildAssetUri,
  DOWNLOADABLE_OFFICIAL_ASSETS,
  extractLocalSfxRecords,
  HUB_MAP_KIT_REGISTRY_URL,
  MAP_KIT_REGISTRY_URL,
  parseDeclarativeMotionSpecStrict,
  RegistryIndexSchema,
  RegistrySourceConfigSchema,
  type AssetKind,
  type AssetRecord,
  type AssetSource,
  type CustomSfxRecord,
  type RegistrySourceConfig,
  type SfxCategory,
} from "@mappie/schema";
import { ensureFontFaceLoaded, resolveAssetStoreUrl, syncInstalledFontFaces } from "./font-loader";
import {
  enqueueAssetDownload,
  onDownloadCompleted,
  waitForDownloadTask,
  type DownloadTask,
} from "./download-manager";
import {
  getHubRuntimeInfo,
  isTauriRuntime,
  tauriCreateLocalAsset,
  tauriDeleteInstalledAsset,
  tauriFetchRegistry,
  tauriGetAssetsRootDir,
  tauriListRegistries,
  tauriSaveRegistries,
  tauriScanInstalledAssets,
  type InstalledDiskAssetDto,
} from "../tauri-bridge";

const BROWSER_ASSETS_KEY = "pie-aicut:assets:installed:v1";
const BROWSER_REGISTRIES_KEY = "pie-aicut:assets:registries:v1";

export const HUB_OFFICIAL_ASSET_REGISTRY_URL =
  "https://api.deskfamiliar.com/v1/apps/pie-aicut/assets/registries/pie-official.json";
export const GITHUB_OFFICIAL_ASSET_REGISTRY_FALLBACK_URL =
  "https://raw.githubusercontent.com/dsyze/pie-aicut-assets/main/registry/index.json";

const DEFAULT_REGISTRIES: RegistrySourceConfig[] = [
  {
    id: "pie-official",
    name: "Pie AICut 官方源",
    url: HUB_OFFICIAL_ASSET_REGISTRY_URL,
    kind: "official",
    enabled: true,
  },
];

function loadBrowserInstalledAssets(): AssetRecord[] {
  try {
    const raw = localStorage.getItem(BROWSER_ASSETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed as AssetRecord[];
  } catch {
    return [];
  }
}

function saveBrowserInstalledAssets(records: AssetRecord[]): void {
  try {
    localStorage.setItem(BROWSER_ASSETS_KEY, JSON.stringify(records));
  } catch {
    // Ignore quota errors
  }
}

export async function getAssetsRootDir(): Promise<string> {
  return tauriGetAssetsRootDir();
}

export async function loadRegistries(): Promise<RegistrySourceConfig[]> {
  if (isTauriRuntime()) {
    const list = await tauriListRegistries();
    return list.length > 0 ? list : DEFAULT_REGISTRIES;
  }
  try {
    const raw = localStorage.getItem(BROWSER_REGISTRIES_KEY);
    if (!raw) return DEFAULT_REGISTRIES;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      let migrated = false;
      const list = parsed.map((r) => {
        const cfg = RegistrySourceConfigSchema.parse(r);
        if (
          cfg.id === "pie-official" &&
          (cfg.url.includes("dsyze/mappie-studio/main/registry/index.json") ||
            cfg.url.includes("dsyze/pie-aicut-assets/main/registry/index.json"))
        ) {
          migrated = true;
          return {
            ...cfg,
            url: HUB_OFFICIAL_ASSET_REGISTRY_URL,
          };
        }
        return cfg;
      });
      if (migrated) {
        localStorage.setItem(BROWSER_REGISTRIES_KEY, JSON.stringify(list));
      }
      return list;
    }
  } catch {
    // Fallback to default
  }
  return DEFAULT_REGISTRIES;
}

export async function saveRegistries(list: RegistrySourceConfig[]): Promise<RegistrySourceConfig[]> {
  const validated = list.map((r) => RegistrySourceConfigSchema.parse(r));
  if (isTauriRuntime()) {
    return tauriSaveRegistries(validated);
  }
  try {
    localStorage.setItem(BROWSER_REGISTRIES_KEY, JSON.stringify(validated));
  } catch {
    // Ignore storage errors
  }
  return validated;
}

export async function addCommunityRegistry(input: {
  id: string;
  name: string;
  url: string;
}): Promise<RegistrySourceConfig[]> {
  const entry = RegistrySourceConfigSchema.parse({
    id: input.id.trim(),
    name: input.name.trim(),
    url: input.url.trim(),
    kind: "community",
    enabled: true,
  });
  const current = await loadRegistries();
  const next = [...current.filter((r) => r.id !== entry.id), entry];
  return saveRegistries(next);
}

export async function removeCommunityRegistry(id: string): Promise<RegistrySourceConfig[]> {
  const current = await loadRegistries();
  const next = current.filter((r) => r.id !== id || r.kind === "official");
  return saveRegistries(next);
}

function rewriteHubAssetUrl(rawUrl: string, apiBaseOverride?: string | null): string {
  const cleanOverride = apiBaseOverride?.trim().replace(/\/+$/, "");
  if (!cleanOverride) return rawUrl;
  const prodPrefix = "https://api.deskfamiliar.com";
  if (rawUrl.startsWith(prodPrefix)) {
    return `${cleanOverride}${rawUrl.slice(prodPrefix.length)}`;
  }
  return rawUrl;
}

function resolveStaticAssetFallbackUrl(reg: RegistrySourceConfig): string | null {
  if (reg.id === "pie-official" || reg.url === HUB_OFFICIAL_ASSET_REGISTRY_URL) {
    return reg.url === GITHUB_OFFICIAL_ASSET_REGISTRY_FALLBACK_URL
      ? null
      : GITHUB_OFFICIAL_ASSET_REGISTRY_FALLBACK_URL;
  }
  if (reg.id === "pie-map-kit" || reg.url === HUB_MAP_KIT_REGISTRY_URL) {
    return reg.url === MAP_KIT_REGISTRY_URL ? null : MAP_KIT_REGISTRY_URL;
  }
  return null;
}

export async function fetchRemoteRegistryAssets(
  reg: RegistrySourceConfig,
  opts?: {
    fetchFn?: (url: string) => Promise<unknown>;
    hubBaseOverride?: string | null;
  },
): Promise<AssetRecord[]> {
  const fetchFn = opts?.fetchFn ?? tauriFetchRegistry;
  let hubBaseOverride = opts?.hubBaseOverride;
  if (hubBaseOverride === undefined && reg.url.startsWith("https://api.deskfamiliar.com/")) {
    try {
      const runtime = await getHubRuntimeInfo();
      hubBaseOverride = runtime.apiBaseOverride;
    } catch {
      hubBaseOverride = null;
    }
  }

  const primaryUrl = rewriteHubAssetUrl(reg.url, hubBaseOverride);
  let idx;
  try {
    const raw = await fetchFn(primaryUrl);
    idx = RegistryIndexSchema.parse(raw);
    if (idx.assets.length === 0) {
      const fallbackUrl = resolveStaticAssetFallbackUrl(reg);
      if (fallbackUrl) {
        const fbRaw = await fetchFn(fallbackUrl);
        const fbIdx = RegistryIndexSchema.parse(fbRaw);
        if (fbIdx.assets.length > 0) idx = fbIdx;
      }
    }
  } catch (err) {
    const fallbackUrl = resolveStaticAssetFallbackUrl(reg);
    if (!fallbackUrl) throw err;
    const fbRaw = await fetchFn(fallbackUrl);
    idx = RegistryIndexSchema.parse(fbRaw);
  }

  const src: AssetSource = reg.kind === "official" ? "official" : "community";
  const ns = src === "community" ? idx.registryId : undefined;
  return idx.assets.map((m) => ({
    ...m,
    source: src,
    uri: buildAssetUri(src, m.id, ns),
    installed: false,
    builtin: false,
    registryId: reg.id,
  }));
}

let inflightListAssetsPromise: Promise<AssetRecord[]> | null = null;

export async function listInstalledAssets(): Promise<AssetRecord[]> {
  ensureAssetCompletionHook();
  if (inflightListAssetsPromise) {
    return inflightListAssetsPromise;
  }
  const run = (async (): Promise<AssetRecord[]> => {
    const byUri = new Map<string, AssetRecord>();
    for (const item of BUILTIN_OFFICIAL_ASSETS) {
      byUri.set(item.uri, item);
    }
    for (const item of DOWNLOADABLE_OFFICIAL_ASSETS) {
      byUri.set(item.uri, item);
    }

    const disk = await tauriScanInstalledAssets();
    for (const d of disk) {
      const parsed = AssetManifestSchema.safeParse(d.manifest);
      if (!parsed.success) continue;
      byUri.set(d.uri, {
        ...parsed.data,
        source: d.source,
        uri: d.uri,
        installed: true,
        builtin: false,
        localPath: d.localPath,
      });
    }
    if (!isTauriRuntime()) {
      for (const rec of loadBrowserInstalledAssets()) {
        const existing = byUri.get(rec.uri);
        if (!existing?.installed) {
          byUri.set(rec.uri, { ...rec, installed: true });
        }
      }
    }

    const all = Array.from(byUri.values());
    void syncInstalledFontFaces(all);
    return all;
  })();
  inflightListAssetsPromise = run;
  try {
    return await run;
  } finally {
    if (inflightListAssetsPromise === run) {
      inflightListAssetsPromise = null;
    }
  }
}

export function filterAssets(
  assets: readonly AssetRecord[],
  opts?: { kind?: AssetKind; source?: AssetSource; query?: string },
): AssetRecord[] {
  const q = opts?.query?.trim().toLowerCase() ?? "";
  return assets.filter((a) => {
    if (opts?.kind && a.kind !== opts.kind) return false;
    if (opts?.source && a.source !== opts.source) return false;
    if (q) {
      const hay = `${a.id} ${a.name} ${a.description} ${a.uri} ${a.tags.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export async function createLocalAsset(
  manifestInput: Record<string, unknown>,
  files: Array<{ name: string; content: string; base64?: boolean }> = [],
): Promise<AssetRecord> {
  const manifest = AssetManifestSchema.parse({
    schemaVersion: 1,
    trustLevel: "data",
    ...manifestInput,
  });

  if (manifest.kind === "motion" && files.length > 0) {
    const declaredEntry = manifest.entry?.trim();
    const entryFile =
      (declaredEntry
        ? files.find((f) => f.name.toLowerCase() === declaredEntry.toLowerCase())
        : undefined) ?? files.find((f) => /\.(?:json|svg|mjs|js)$/i.test(f.name));
    if (entryFile && !entryFile.base64) {
      const low = entryFile.name.toLowerCase();
      if (manifest.trustLevel === "community-code") {
        const res = validateCustomCodeModuleSource(entryFile.content);
        if (!res.ok) {
          throw new Error(`自定义代码卡片校验未通过 (${entryFile.name}): ${res.errors.join("; ")}`);
        }
      } else if (low.endsWith(".json")) {
        parseDeclarativeMotionSpecStrict(entryFile.content);
      } else if (low.endsWith(".svg")) {
        sanitizeCustomMotionSvg(entryFile.content);
      } else if (low.endsWith(".js") || low.endsWith(".mjs")) {
        throw new Error(`脚本入口 ${entryFile.name} 必须设置 trustLevel: "community-code"`);
      }
    }
  }

  const hasHttpOrigin =
    typeof window !== "undefined" && /^https?:/i.test(window.location?.protocol ?? "");

  if (isTauriRuntime() || hasHttpOrigin) {
    try {
      const created = await tauriCreateLocalAsset(
        manifest as unknown as Record<string, unknown>,
        files,
      );
      const parsed = AssetManifestSchema.parse(created.manifest);
      const record: AssetRecord = {
        ...parsed,
        source: "local",
        uri: created.uri,
        installed: true,
        builtin: false,
        localPath: created.localPath,
      };
      notifyAssetsChanged();
      return record;
    } catch (err) {
      if (isTauriRuntime() || files.some((f) => f.base64)) {
        throw err;
      }
    }
  }

  const record: AssetRecord = {
    ...manifest,
    source: "local",
    uri: buildAssetUri("local", manifest.id),
    installed: true,
    builtin: false,
    localPath: `~/.pie-aicut/assets/local/${manifest.id}`,
  };
  const existing = loadBrowserInstalledAssets().filter((r) => r.uri !== record.uri);
  saveBrowserInstalledAssets([record, ...existing]);
  notifyAssetsChanged();
  return record;
}

export const ALLOWED_LOCAL_SFX_EXTS = [".wav", ".mp3", ".ogg", ".m4a", ".flac", ".webm"] as const;
const MAX_LOCAL_SFX_BYTES = 20 * 1024 * 1024;

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function buildSafeLocalSfxId(rawId: string | undefined, fileName: string): string {
  const stem = fileName.replace(/\.[^/.]+$/, "");
  const source = (rawId?.trim() || stem)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (source && /^[a-z0-9]/.test(source)) {
    return source.startsWith("sfx-") ? source : `sfx-local-${source}`;
  }
  let h = 2166136261 >>> 0;
  for (let i = 0; i < stem.length; i++) {
    h ^= stem.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const suffix = ((h >>> 0).toString(36) + Date.now().toString(36).slice(-4)).slice(0, 8);
  return `sfx-local-${suffix}`;
}

async function probeAudioBufferDuration(ab: ArrayBuffer): Promise<number> {
  if (typeof window === "undefined") return 1.0;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return 1.0;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(ab.slice(0));
    return decoded.duration > 0.02 ? decoded.duration : 1.0;
  } catch {
    return 1.0;
  } finally {
    try {
      await ctx.close();
    } catch {
      // Ignore context close errors
    }
  }
}

export async function listLocalSfxRecords(): Promise<CustomSfxRecord[]> {
  const all = await listInstalledAssets();
  return extractLocalSfxRecords(all);
}

export async function importLocalSfxFile(
  file: File,
  opts: {
    id?: string;
    name: string;
    category: SfxCategory;
    description?: string;
    tags?: string[];
    defaultVolume?: number;
  },
): Promise<{ asset: AssetRecord; sfx: CustomSfxRecord }> {
  const extMatch = file.name.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : "";
  if (!(ALLOWED_LOCAL_SFX_EXTS as readonly string[]).includes(ext)) {
    throw new Error(`不支持的音频格式「${ext || file.name}」，支持 ${ALLOWED_LOCAL_SFX_EXTS.join(" / ")}`);
  }
  if (file.size <= 0) {
    throw new Error(`音频文件为空: ${file.name}`);
  }
  if (file.size > MAX_LOCAL_SFX_BYTES) {
    throw new Error(`音频文件「${file.name}」超过 20 MB 单文件上限`);
  }

  const ab = await file.arrayBuffer();
  const durationSec = await probeAudioBufferDuration(ab);
  const base64 = uint8ToBase64(new Uint8Array(ab));
  const id = buildSafeLocalSfxId(opts.id, file.name);
  const entry = `audio${ext}`;
  const stem = file.name.replace(/\.[^/.]+$/, "");
  const displayName = opts.name.trim() || stem || id;
  const extraTags = (opts.tags ?? []).map((t) => t.trim()).filter(Boolean);
  const tags = Array.from(new Set(["sfx", "local-sfx", opts.category, displayName, stem, ...extraTags]));

  const asset = await createLocalAsset(
    {
      id,
      kind: "media",
      name: displayName,
      version: "1.0.0",
      description: opts.description?.trim() || `本地导入音频音效 (${file.name})`,
      author: "Local User",
      license: "User Local",
      entry,
      tags,
      sfxCategory: opts.category,
      defaultVolume: opts.defaultVolume ?? 0.65,
      durationSec: Number(durationSec.toFixed(3)),
      sizeBytes: file.size,
    },
    [{ name: entry, content: base64, base64: true }],
  );

  sharedSfxPlayer.invalidateExternalUrl(resolveAssetStoreUrl(asset.uri));
  sharedSfxPlayer.invalidateExternalUrl(resolveAssetStoreUrl(`${asset.uri}/${entry}`));

  const sfx = extractLocalSfxRecords([asset])[0];
  if (!sfx) {
    throw new Error("解析已导入本地音效元数据失败");
  }
  return { asset, sfx };
}

export async function removeLocalSfx(assetId: string): Promise<void> {
  const all = await listInstalledAssets();
  const target = all.find((a) => a.source === "local" && a.id === assetId);
  if (!target) return;
  sharedSfxPlayer.invalidateExternalUrl(resolveAssetStoreUrl(target.uri));
  if (target.entry) {
    sharedSfxPlayer.invalidateExternalUrl(resolveAssetStoreUrl(`${target.uri}/${target.entry}`));
  }
  await uninstallAsset(target);
}

const assetsChangedListeners = new Set<() => void>();
let assetCompletionHookAttached = false;

export function subscribeAssetsChanged(listener: () => void): () => void {
  assetsChangedListeners.add(listener);
  return () => {
    assetsChangedListeners.delete(listener);
  };
}

function notifyAssetsChanged(): void {
  for (const listener of assetsChangedListeners) {
    try {
      listener();
    } catch {
      // Isolate subscriber errors
    }
  }
}

function recordFromDiskAsset(
  disk: InstalledDiskAssetDto,
  fallbackSource: "official" | "community",
): AssetRecord {
  const parsed = AssetManifestSchema.parse(disk.manifest);
  return {
    ...parsed,
    source:
      disk.source === "official" || disk.source === "community" ? disk.source : fallbackSource,
    uri: disk.uri,
    installed: true,
    builtin: false,
    localPath: disk.localPath,
  };
}

function ensureAssetCompletionHook(): void {
  if (assetCompletionHookAttached) return;
  assetCompletionHookAttached = true;
  onDownloadCompleted((task) => {
    if (task.kind !== "asset") return;
    const disk = task.meta?.installedAsset as InstalledDiskAssetDto | undefined;
    if (disk && disk.manifest) {
      try {
        const fallbackSource = disk.source === "official" ? "official" : "community";
        const record = recordFromDiskAsset(disk, fallbackSource);
        if (record.kind === "font") {
          void ensureFontFaceLoaded(record);
        }
      } catch {
        // Ignore malformed metadata
      }
    }
    notifyAssetsChanged();
  });
}

export async function startAssetDownload(record: AssetRecord): Promise<DownloadTask> {
  ensureAssetCompletionHook();
  const source = record.source === "official" ? "official" : "community";
  const parts = record.uri.replace(/^asset:\/\/(official|community)\//i, "").split("/");
  const namespace = source === "community" && parts.length >= 2 ? parts[0] : undefined;
  const manifest = AssetManifestSchema.parse({
    ...record,
    schemaVersion: record.schemaVersion ?? 1,
  });
  return enqueueAssetDownload({
    source,
    namespace,
    manifest: manifest as unknown as Record<string, unknown>,
    downloadUrl: record.downloadUrl,
    fallbackUrls: record.fallbackUrls,
    expectedSha256: record.sha256,
    sizeHint: record.sizeBytes,
  });
}

export async function installAssetFromSource(input: {
  source?: "official" | "community";
  namespace?: string;
  manifest: Record<string, unknown>;
  downloadUrl?: string;
  fallbackUrls?: string[];
  sha256?: string;
}): Promise<AssetRecord> {
  ensureAssetCompletionHook();
  const source = input.source === "official" ? "official" : "community";
  const manifest = AssetManifestSchema.parse({
    schemaVersion: 1,
    ...input.manifest,
  });
  const resolvedUrl = input.downloadUrl ?? manifest.downloadUrl;
  const resolvedFallbacks = input.fallbackUrls ?? manifest.fallbackUrls;
  const resolvedSha = input.sha256 ?? manifest.sha256;
  const hasHttpOrigin =
    typeof window !== "undefined" && /^https?:/i.test(window.location?.protocol ?? "");

  if (isTauriRuntime() || hasHttpOrigin) {
    try {
      const task = await enqueueAssetDownload({
        source,
        namespace: input.namespace,
        manifest: manifest as unknown as Record<string, unknown>,
        downloadUrl: resolvedUrl,
        fallbackUrls: resolvedFallbacks,
        expectedSha256: resolvedSha,
        sizeHint: manifest.sizeBytes,
      });
      const done = await waitForDownloadTask(task.id);
      const disk = done.meta?.installedAsset as InstalledDiskAssetDto | undefined;
      const record: AssetRecord = disk
        ? recordFromDiskAsset(disk, source)
        : {
            ...manifest,
            source,
            uri: buildAssetUri(
              source,
              manifest.id,
              source === "community" ? input.namespace : undefined,
            ),
            installed: true,
            builtin: false,
            localPath: done.destPath ?? undefined,
          };
      if (record.kind === "font") {
        await ensureFontFaceLoaded(record);
      }
      return record;
    } catch (err) {
      if (isTauriRuntime() || (hasHttpOrigin && resolvedUrl)) {
        throw err;
      }
    }
  }

  const uri = buildAssetUri(source, manifest.id, source === "community" ? input.namespace : undefined);
  const record: AssetRecord = {
    ...manifest,
    source,
    uri,
    installed: true,
    builtin: false,
    localPath: `~/.pie-aicut/assets/${source}/${input.namespace ? `${input.namespace}/` : ""}${manifest.id}`,
  };
  const existing = loadBrowserInstalledAssets().filter((r) => r.uri !== record.uri);
  saveBrowserInstalledAssets([record, ...existing]);
  if (record.kind === "font") {
    await syncInstalledFontFaces([record]);
  }
  notifyAssetsChanged();
  return record;
}

export async function uninstallAsset(record: AssetRecord): Promise<void> {
  if (record.builtin) {
    throw new Error("内置官方基础资产不可卸载");
  }
  const parts = record.uri.replace(/^asset:\/\/(official|local|community)\//i, "").split("/");
  const ns = record.source === "community" && parts.length >= 2 ? parts[0] : undefined;

  await tauriDeleteInstalledAsset(record.source, record.id, ns);
  if (!isTauriRuntime()) {
    const next = loadBrowserInstalledAssets().filter((r) => r.uri !== record.uri);
    saveBrowserInstalledAssets(next);
  }
  notifyAssetsChanged();
}
