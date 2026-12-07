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
  isTauriRuntime,
  tauriCreateLocalAsset,
  tauriDeleteInstalledAsset,
  tauriFetchRegistry,
  tauriGetAssetsRootDir,
  tauriInstallRemoteAsset,
  tauriListRegistries,
  tauriSaveRegistries,
  tauriScanInstalledAssets,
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

export async function installAssetFromSource(input: {
  source?: "official" | "community";
  namespace?: string;
  manifest: Record<string, unknown>;
  downloadUrl?: string;
  sha256?: string;
}): Promise<AssetRecord> {
  const source = input.source === "official" ? "official" : "community";
  const manifest = AssetManifestSchema.parse({
    schemaVersion: 1,
    ...input.manifest,
  });

  try {
    const installed = await tauriInstallRemoteAsset({
      source,
      namespace: input.namespace,
      manifest: manifest as unknown as Record<string, unknown>,
      downloadUrl: input.downloadUrl ?? manifest.downloadUrl,
      expectedSha256: input.sha256 ?? manifest.sha256,
    });
    const parsed = AssetManifestSchema.parse(installed.manifest);
    const record: AssetRecord = {
      ...parsed,
      source,
      uri: installed.uri,
      installed: true,
      builtin: false,
      localPath: installed.localPath,
    };
    if (record.kind === "font") {
      await ensureFontFaceLoaded(record);
    }
    return record;
  } catch (err) {
    if (isTauriRuntime()) {
      throw err;
    }
    const hasBridge = typeof window !== "undefined" && /^https?:/i.test(window.location?.protocol ?? "");
    if (hasBridge && (input.downloadUrl ?? manifest.downloadUrl)) {
      throw err;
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
  void listInstalledAssets();
}
