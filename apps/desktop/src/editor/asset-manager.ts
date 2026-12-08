import {
  AssetManifestSchema,
  BUILTIN_OFFICIAL_ASSETS,
  buildAssetUri,
  DOWNLOADABLE_OFFICIAL_ASSETS,
  RegistryIndexSchema,
  RegistrySourceConfigSchema,
  type AssetKind,
  type AssetRecord,
  type AssetSource,
  type RegistrySourceConfig,
} from "@mappie/schema";
import { ensureFontFaceLoaded, syncInstalledFontFaces } from "./font-loader";
import {
  enqueueAssetDownload,
  onDownloadCompleted,
  waitForDownloadTask,
  type DownloadTask,
} from "./download-manager";
import {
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

const DEFAULT_REGISTRIES: RegistrySourceConfig[] = [
  {
    id: "pie-official",
    name: "Pie AICut 官方源",
    url: "https://raw.githubusercontent.com/dsyze/pie-aicut-assets/main/registry/index.json",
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
          cfg.url.includes("dsyze/mappie-studio/main/registry/index.json")
        ) {
          migrated = true;
          return {
            ...cfg,
            url: "https://raw.githubusercontent.com/dsyze/pie-aicut-assets/main/registry/index.json",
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

export async function fetchRemoteRegistryAssets(reg: RegistrySourceConfig): Promise<AssetRecord[]> {
  const raw = await tauriFetchRegistry(reg.url);
  const idx = RegistryIndexSchema.parse(raw);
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

export async function listInstalledAssets(): Promise<AssetRecord[]> {
  ensureAssetCompletionHook();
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
  files: Array<{ name: string; content: string }> = [],
): Promise<AssetRecord> {
  const manifest = AssetManifestSchema.parse({
    schemaVersion: 1,
    trustLevel: "data",
    ...manifestInput,
  });

  if (isTauriRuntime()) {
    const created = await tauriCreateLocalAsset(manifest as unknown as Record<string, unknown>, files);
    const parsed = AssetManifestSchema.parse(created.manifest);
    return {
      ...parsed,
      source: "local",
      uri: created.uri,
      installed: true,
      builtin: false,
      localPath: created.localPath,
    };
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
  return record;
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
    expectedSha256: record.sha256,
    sizeHint: record.sizeBytes,
  });
}

export async function installAssetFromSource(input: {
  source?: "official" | "community";
  namespace?: string;
  manifest: Record<string, unknown>;
  downloadUrl?: string;
  sha256?: string;
}): Promise<AssetRecord> {
  ensureAssetCompletionHook();
  const source = input.source === "official" ? "official" : "community";
  const manifest = AssetManifestSchema.parse({
    schemaVersion: 1,
    ...input.manifest,
  });
  const resolvedUrl = input.downloadUrl ?? manifest.downloadUrl;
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
      notifyAssetsChanged();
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
  void listInstalledAssets();
}
