import {
  bucketFromInstallHash,
  fetchHubPlugins,
  getInstallHash,
  HUB_API_BASE,
  isHubOfflineEffective,
  type HubArch,
  type HubOs,
  type HubPluginArtifact,
  type HubPluginCatalogData,
  type HubPluginCatalogItem,
  type HubPreferences,
  type UpdatePolicy,
} from "./hub-client";
import { enqueuePluginDownload, onDownloadCompleted, type DownloadTask } from "./download-manager";
import {
  pluginsFetchRegistry,
  pluginsListInstalled,
  pluginsListRegistries,
  type InstalledDiskPluginDto,
  type PluginAgentToolDto,
  type PluginRegistryConfig,
  type PluginRuntimeStatusDto,
} from "../tauri-bridge";

export const OFFICIAL_PLUGIN_FALLBACK_REGISTRY_URL =
  "https://raw.githubusercontent.com/dsyze/pie-aicut-plugins/main/registry/plugins.index.json";

export type PluginKind = "recorder" | "asr" | "vision" | "codec" | "integration";
export type PluginTrustLevel = "official" | "verified" | "community";

export interface PluginArtifactView {
  target: string;
  entrypoint: string;
  archiveFormat: "zip" | "tar.gz";
  preferredUrl: string;
  primaryUrl: string;
  mirrorUrl?: string | null;
  fallbackUrls: string[];
  sha256: string;
  sizeBytes?: number | null;
  minOsVersion?: string | null;
  requiredPermissions: string[];
}

export interface PluginCatalogItem {
  pluginId: string;
  name: string;
  nameEn: string;
  nameZh: string;
  summary: string;
  description: string;
  kind: PluginKind;
  trustLevel: PluginTrustLevel;
  author: string;
  license: string;
  homepageUrl: string | null;
  repoUrl: string | null;
  capabilities: string[];
  protocol: Record<string, unknown>;
  featured: boolean;
  sortOrder: number;
  source: "hub" | "fallback-official" | "community" | "local";
  installed: boolean;
  installedVersion: string | null;
  localPath: string | null;
  entrypointPath: string | null;
  entrypointExists: boolean;
  latestVersion: string | null;
  latestChannel: string | null;
  releaseNotes: string | null;
  releasePageUrl: string | null;
  minAppVersion: string | null;
  maxAppVersion: string | null;
  compatible: boolean;
  hasUpdate: boolean;
  artifact: PluginArtifactView | null;
  runtime: PluginRuntimeStatusDto | null;
  agentTools: PluginAgentToolDto[];
  rawManifest: Record<string, unknown>;
}

export function extractManifestAgentTools(
  pluginId: string,
  manifest: Record<string, unknown>,
  running = false,
): PluginAgentToolDto[] {
  const rawList = Array.isArray(manifest.agentTools)
    ? manifest.agentTools
    : Array.isArray((manifest.agentTools as { tools?: unknown[] } | undefined)?.tools)
      ? (manifest.agentTools as { tools: unknown[] }).tools
      : [];
  const normId = pluginId.trim().toLowerCase().replace(/-/g, "_");
  const seen = new Set<string>();
  const out: PluginAgentToolDto[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const rawName = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(rawName)) continue;

    let endpoint: string | null = null;
    if (typeof rec.endpoint === "string" && rec.endpoint.trim()) {
      const ep = rec.endpoint.trim();
      if (!ep.startsWith("/api/") || ep.includes("..") || ep.includes("\\") || /\s/.test(ep)) {
        continue;
      }
      endpoint = ep;
    }

    const mcpName = `plugin__${normId}__${rawName}`;
    if (seen.has(mcpName)) continue;
    seen.add(mcpName);

    const method =
      typeof rec.method === "string" && rec.method.trim().toUpperCase() === "GET"
        ? "GET"
        : "POST";
    const timeoutSecs =
      typeof rec.timeoutSecs === "number" && Number.isFinite(rec.timeoutSecs)
        ? Math.max(5, Math.min(300, Math.round(rec.timeoutSecs)))
        : 60;
    const inputSchema =
      rec.inputSchema && typeof rec.inputSchema === "object" && !Array.isArray(rec.inputSchema)
        ? (rec.inputSchema as Record<string, unknown>)
        : { type: "object", properties: {} };

    out.push({
      pluginId,
      name: rawName,
      mcpName,
      description:
        typeof rec.description === "string" && rec.description.trim()
          ? rec.description.trim()
          : `Invoke ${rawName} on plugin ${pluginId}`,
      inputSchema,
      endpoint,
      method,
      timeoutSecs,
      source: "manifest",
      running,
    });
  }
  return out;
}

const ZERO_SHA256 = "0".repeat(64);
const SHA256_RE = /^[0-9a-f]{64}$/i;

export function isValidNonZeroSha256(sha?: string | null): boolean {
  if (!sha) return false;
  const norm = sha.trim().toLowerCase();
  return SHA256_RE.test(norm) && norm !== ZERO_SHA256;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  pre: string[];
}

function parseSemver(raw: string): ParsedSemver | null {
  const m = raw
    .trim()
    .match(/^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split(".") : [],
  };
}

/** Returns >0 if a > b, <0 if a < b, 0 if equal. */
export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return aRaw.localeCompare(bRaw);
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre.length === 0 && b.pre.length === 0) return 0;
  if (a.pre.length === 0) return 1;
  if (b.pre.length === 0) return -1;
  const len = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < len; i += 1) {
    const ap = a.pre[i]!;
    const bp = b.pre[i]!;
    const aNum = /^\d+$/.test(ap);
    const bNum = /^\d+$/.test(bp);
    if (aNum && bNum) {
      const diff = Number(ap) - Number(bp);
      if (diff !== 0) return diff;
    } else if (aNum !== bNum) {
      return aNum ? -1 : 1;
    } else if (ap !== bp) {
      return ap < bp ? -1 : 1;
    }
  }
  return a.pre.length - b.pre.length;
}

export function isPluginCompatibleWithApp(
  appVersion: string,
  minAppVersion?: string | null,
  maxAppVersion?: string | null,
): boolean {
  if (minAppVersion && minAppVersion.trim() && compareSemver(appVersion, minAppVersion) < 0) {
    return false;
  }
  if (maxAppVersion && maxAppVersion.trim() && compareSemver(appVersion, maxAppVersion) > 0) {
    return false;
  }
  return true;
}

export function hasPluginUpdate(
  installedVersion: string | null | undefined,
  latestVersion: string | null | undefined,
): boolean {
  if (!installedVersion || !latestVersion) return false;
  return compareSemver(latestVersion, installedVersion) > 0;
}

export function resolveTargetAliases(os: HubOs, arch: HubArch): string[] {
  if (os === "windows") {
    return arch === "aarch64"
      ? ["windows-aarch64", "windows-arm64", "windows-x86_64", "windows-x64"]
      : ["windows-x86_64", "windows-x64"];
  }
  if (os === "macos") {
    return arch === "aarch64"
      ? ["darwin-aarch64", "macos-arm64", "macos-aarch64"]
      : ["darwin-x86_64", "macos-x64", "macos-x86_64"];
  }
  return arch === "aarch64" ? ["linux-aarch64", "linux-arm64"] : ["linux-x86_64", "linux-x64"];
}

function normalizeKind(raw: unknown): PluginKind {
  const s = String(raw ?? "").toLowerCase();
  if (s === "recorder" || s === "asr" || s === "vision" || s === "codec" || s === "integration") {
    return s;
  }
  return "integration";
}

function normalizeTrust(raw: unknown, fallback: PluginTrustLevel): PluginTrustLevel {
  const s = String(raw ?? "").toLowerCase();
  if (s === "official" || s === "verified" || s === "community") return s;
  return fallback;
}

function hubArtifactToView(art: HubPluginArtifact): PluginArtifactView {
  const fallbacks: string[] = [];
  for (const cand of [art.primary_url, art.mirror_url]) {
    if (cand && cand.trim() && cand.trim() !== art.preferred_url && !fallbacks.includes(cand.trim())) {
      fallbacks.push(cand.trim());
    }
  }
  return {
    target: art.target,
    entrypoint: art.entrypoint,
    archiveFormat: art.archive_format === "tar.gz" ? "tar.gz" : "zip",
    preferredUrl: art.preferred_url || art.primary_url,
    primaryUrl: art.primary_url,
    mirrorUrl: art.mirror_url ?? null,
    fallbackUrls: fallbacks,
    sha256: (art.sha256 ?? "").trim().toLowerCase(),
    sizeBytes: art.file_size ?? null,
    minOsVersion: art.min_os_version ?? null,
    requiredPermissions: Array.isArray(art.required_permissions) ? art.required_permissions : [],
  };
}

function buildPluginManifestForDownload(
  item: {
    pluginId: string;
    nameEn: string;
    version: string;
    kind: PluginKind;
    trustLevel: PluginTrustLevel;
    license: string;
    minAppVersion: string | null;
    capabilities: string[];
    protocol: Record<string, unknown>;
  },
  artifact: PluginArtifactView,
  aliases: string[],
): Record<string, unknown> {
  const platforms: Record<string, unknown> = {};
  const entryObj = {
    entrypoint: artifact.entrypoint,
    archiveFormat: artifact.archiveFormat,
    archiveUrl: artifact.primaryUrl,
    mirrorUrl: artifact.mirrorUrl ?? undefined,
    sha256: artifact.sha256,
    sizeBytes: artifact.sizeBytes ?? 1,
    minOsVersion: artifact.minOsVersion ?? undefined,
    requiredPermissions: artifact.requiredPermissions,
  };
  for (const alias of aliases) {
    platforms[alias] = entryObj;
  }
  return {
    schemaVersion: 1,
    id: item.pluginId,
    name: item.nameEn,
    version: item.version,
    kind: item.kind,
    trustLevel: item.trustLevel,
    license: item.license,
    minPieAicutVersion: item.minAppVersion ?? "0.5.0",
    capabilities: item.capabilities,
    protocol: item.protocol,
    platforms,
  };
}

function pickManifestPlatformArtifact(
  manifest: Record<string, unknown>,
  aliases: string[],
): PluginArtifactView | null {
  const platforms = manifest.platforms;
  if (!platforms || typeof platforms !== "object" || Array.isArray(platforms)) return null;
  const platObj = platforms as Record<string, Record<string, unknown>>;

  let matchedKey: string | null = null;
  for (const alias of [...aliases, "any", "noarch"]) {
    if (platObj[alias]) {
      matchedKey = alias;
      break;
    }
  }
  if (!matchedKey) return null;
  const spec = platObj[matchedKey]!;
  const archiveUrl = String(spec.archiveUrl ?? "").trim();
  const mirrorUrl = typeof spec.mirrorUrl === "string" && spec.mirrorUrl.trim() ? spec.mirrorUrl.trim() : null;
  const entrypoint = String(spec.entrypoint ?? "").trim();
  if (!archiveUrl || !entrypoint) return null;

  const preferred = mirrorUrl || archiveUrl;
  const fallbacks: string[] = [];
  if (mirrorUrl && archiveUrl !== mirrorUrl) fallbacks.push(archiveUrl);
  if (Array.isArray(spec.fallbackUrls)) {
    for (const u of spec.fallbackUrls) {
      if (typeof u === "string" && u.trim() && u.trim() !== preferred && !fallbacks.includes(u.trim())) {
        fallbacks.push(u.trim());
      }
    }
  }
  const rawFmt = String(spec.archiveFormat ?? "").toLowerCase();
  const archiveFormat: "zip" | "tar.gz" =
    rawFmt === "tar.gz" || rawFmt === "tgz" || archiveUrl.toLowerCase().endsWith(".tar.gz")
      ? "tar.gz"
      : "zip";

  return {
    target: matchedKey,
    entrypoint,
    archiveFormat,
    preferredUrl: preferred,
    primaryUrl: archiveUrl,
    mirrorUrl,
    fallbackUrls: fallbacks,
    sha256: String(spec.sha256 ?? "").trim().toLowerCase(),
    sizeBytes: typeof spec.sizeBytes === "number" ? spec.sizeBytes : null,
    minOsVersion: typeof spec.minOsVersion === "string" ? spec.minOsVersion : null,
    requiredPermissions: Array.isArray(spec.requiredPermissions)
      ? spec.requiredPermissions.map((s) => String(s))
      : [],
  };
}

export function mergePluginCatalog(params: {
  installed: InstalledDiskPluginDto[];
  hubCatalog: HubPluginCatalogData | null;
  remoteRegistries: Array<{ source: "fallback-official" | "community"; doc: Record<string, unknown> }>;
  appVersion: string;
  os: HubOs;
  arch: HubArch;
}): PluginCatalogItem[] {
  const { installed, hubCatalog, remoteRegistries, appVersion, os, arch } = params;
  const aliases = resolveTargetAliases(os, arch);
  const installedById = new Map(installed.map((i) => [i.pluginId, i]));
  const merged = new Map<string, PluginCatalogItem>();

  // 1. DeskFamiliar Hub items (authoritative official channel)
  if (hubCatalog?.plugins) {
    for (const item of hubCatalog.plugins) {
      const inst = installedById.get(item.plugin_id);
      const rel = item.latest_release;
      let art: PluginArtifactView | null = null;
      if (rel?.artifact) {
        art = hubArtifactToView(rel.artifact);
      } else if (rel?.artifacts) {
        const hit = rel.artifacts.find((a) => aliases.includes(a.target));
        if (hit) art = hubArtifactToView(hit);
      }
      const compatible =
        rel != null
          ? rel.compatible ??
            isPluginCompatibleWithApp(appVersion, rel.min_app_version, rel.max_app_version)
          : true;
      const latestVersion = rel?.version ?? null;
      const rawManifest = art && latestVersion
        ? buildPluginManifestForDownload(
            {
              pluginId: item.plugin_id,
              nameEn: item.name_en || item.name,
              version: latestVersion,
              kind: normalizeKind(item.kind),
              trustLevel: normalizeTrust(item.trust_level, "official"),
              license: item.license || "GPL-3.0-or-later",
              minAppVersion: rel?.min_app_version ?? null,
              capabilities: item.capabilities ?? [],
              protocol: item.protocol ?? {},
            },
            art,
            aliases,
          )
        : (inst?.manifest ?? {});

      merged.set(item.plugin_id, {
        pluginId: item.plugin_id,
        name: item.name || item.name_zh || item.name_en,
        nameEn: item.name_en || item.name,
        nameZh: item.name_zh || item.name,
        summary: item.summary ?? "",
        description: item.description ?? item.summary ?? "",
        kind: normalizeKind(item.kind),
        trustLevel: normalizeTrust(item.trust_level, "official"),
        author: item.author ?? "Pie AICut Team",
        license: item.license || "GPL-3.0-or-later",
        homepageUrl: item.homepage_url ?? null,
        repoUrl: item.repo_url ?? null,
        capabilities: Array.isArray(item.capabilities) ? item.capabilities : [],
        protocol: item.protocol ?? {},
        featured: Boolean(item.featured),
        sortOrder: item.sort_order ?? 100,
        source: "hub",
        installed: Boolean(inst),
        installedVersion: inst?.version ?? null,
        localPath: inst?.localPath ?? null,
        entrypointPath: inst?.entrypointPath ?? null,
        entrypointExists: inst?.entrypointExists ?? false,
        latestVersion,
        latestChannel: rel?.channel ?? null,
        releaseNotes: rel?.notes ?? null,
        releasePageUrl: rel?.release_page_url ?? null,
        minAppVersion: rel?.min_app_version ?? null,
        maxAppVersion: rel?.max_app_version ?? null,
        compatible,
        hasUpdate: hasPluginUpdate(inst?.version, latestVersion),
        artifact: art,
        runtime: inst?.runtime ?? null,
        agentTools:
          inst?.agentTools && inst.agentTools.length > 0
            ? inst.agentTools
            : extractManifestAgentTools(item.plugin_id, rawManifest, Boolean(inst?.runtime?.running)),
        rawManifest,
      });
    }
  }

  // 2. Fallback static registry + community registries
  for (const reg of remoteRegistries) {
    const rawPlugins = Array.isArray(reg.doc.plugins)
      ? (reg.doc.plugins as Array<Record<string, unknown>>)
      : [];
    for (const raw of rawPlugins) {
      const id = String(raw.id ?? "").trim();
      if (!id || merged.has(id)) continue;
      const inst = installedById.get(id);
      const art = pickManifestPlatformArtifact(raw, aliases);
      const latestVersion = typeof raw.version === "string" ? raw.version : null;
      const minApp = typeof raw.minPieAicutVersion === "string" ? raw.minPieAicutVersion : null;
      const maxApp = typeof raw.maxPieAicutVersion === "string" ? raw.maxPieAicutVersion : null;
      const compatible = isPluginCompatibleWithApp(appVersion, minApp, maxApp);
      const trustDefault: PluginTrustLevel =
        reg.source === "fallback-official" ? "official" : "community";

      merged.set(id, {
        pluginId: id,
        name: String(raw.name ?? id),
        nameEn: String(raw.name ?? id),
        nameZh: String(raw.name ?? id),
        summary: String(raw.description ?? ""),
        description: String(raw.description ?? ""),
        kind: normalizeKind(raw.kind),
        trustLevel: normalizeTrust(raw.trustLevel, trustDefault),
        author: typeof raw.author === "string" ? raw.author : "Community",
        license: typeof raw.license === "string" ? raw.license : "GPL-3.0-or-later",
        homepageUrl: typeof raw.homepage === "string" ? raw.homepage : null,
        repoUrl: typeof raw.homepage === "string" ? raw.homepage : null,
        capabilities: Array.isArray(raw.capabilities) ? raw.capabilities.map(String) : [],
        protocol:
          raw.protocol && typeof raw.protocol === "object"
            ? (raw.protocol as Record<string, unknown>)
            : {},
        featured: false,
        sortOrder: 200,
        source: reg.source,
        installed: Boolean(inst),
        installedVersion: inst?.version ?? null,
        localPath: inst?.localPath ?? null,
        entrypointPath: inst?.entrypointPath ?? null,
        entrypointExists: inst?.entrypointExists ?? false,
        latestVersion,
        latestChannel: latestVersion?.includes("-") ? "beta" : "stable",
        releaseNotes:
          typeof raw.changelogZh === "string"
            ? raw.changelogZh
            : typeof raw.changelogEn === "string"
              ? raw.changelogEn
              : null,
        releasePageUrl: typeof raw.homepage === "string" ? raw.homepage : null,
        minAppVersion: minApp,
        maxAppVersion: maxApp,
        compatible,
        hasUpdate: hasPluginUpdate(inst?.version, latestVersion),
        artifact: art,
        runtime: inst?.runtime ?? null,
        agentTools:
          inst?.agentTools && inst.agentTools.length > 0
            ? inst.agentTools
            : extractManifestAgentTools(id, raw, Boolean(inst?.runtime?.running)),
        rawManifest: raw,
      });
    }
  }

  // 3. Any locally installed plugins not returned by Hub/remotes (offline mode or offline import)
  for (const inst of installed) {
    if (merged.has(inst.pluginId)) continue;
    const m = inst.manifest ?? {};
    merged.set(inst.pluginId, {
      pluginId: inst.pluginId,
      name: String(m.name ?? inst.pluginId),
      nameEn: String(m.name ?? inst.pluginId),
      nameZh: String(m.name ?? inst.pluginId),
      summary: String(m.description ?? ""),
      description: String(m.description ?? ""),
      kind: normalizeKind(m.kind),
      trustLevel: normalizeTrust(inst.trustLevel, "community"),
      author: typeof m.author === "string" ? m.author : "Local",
      license: typeof m.license === "string" ? m.license : "GPL-3.0-or-later",
      homepageUrl: typeof m.homepage === "string" ? m.homepage : null,
      repoUrl: typeof m.homepage === "string" ? m.homepage : null,
      capabilities: Array.isArray(m.capabilities) ? m.capabilities.map(String) : [],
      protocol:
        m.protocol && typeof m.protocol === "object"
          ? (m.protocol as Record<string, unknown>)
          : {},
      featured: false,
      sortOrder: 300,
      source: "local",
      installed: true,
      installedVersion: inst.version,
      localPath: inst.localPath,
      entrypointPath: inst.entrypointPath,
      entrypointExists: inst.entrypointExists,
      latestVersion: inst.version,
      latestChannel: inst.version.includes("-") ? "beta" : "stable",
      releaseNotes: null,
      releasePageUrl: null,
      minAppVersion: typeof m.minPieAicutVersion === "string" ? m.minPieAicutVersion : null,
      maxAppVersion: typeof m.maxPieAicutVersion === "string" ? m.maxPieAicutVersion : null,
      compatible: true,
      hasUpdate: false,
      artifact: null,
      runtime: inst.runtime ?? null,
      agentTools:
        inst.agentTools && inst.agentTools.length > 0
          ? inst.agentTools
          : extractManifestAgentTools(inst.pluginId, m, Boolean(inst.runtime?.running)),
      rawManifest: m,
    });
  }

  return Array.from(merged.values()).sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    return a.name.localeCompare(b.name);
  });
}

export interface CachedPluginCatalogSnapshot {
  items: PluginCatalogItem[];
  offline: boolean;
  hubReachable: boolean;
  registries: PluginRegistryConfig[];
}

let cachedPluginCatalog: CachedPluginCatalogSnapshot | null = null;

export function getCachedPluginCatalog(): CachedPluginCatalogSnapshot | null {
  return cachedPluginCatalog;
}

export async function syncPluginCatalog(params: {
  hubPrefs: HubPreferences;
  offlineEnv: boolean;
  appVersion: string;
  os: HubOs;
  arch: HubArch;
  lang: string;
  apiBase?: string | null;
}): Promise<{
  items: PluginCatalogItem[];
  offline: boolean;
  hubReachable: boolean;
  registries: PluginRegistryConfig[];
}> {
  const offline = isHubOfflineEffective(params.hubPrefs, params.offlineEnv);
  const installed = await pluginsListInstalled().catch(() => [] as InstalledDiskPluginDto[]);

  if (offline) {
    const items = mergePluginCatalog({
      installed,
      hubCatalog: null,
      remoteRegistries: [],
      appVersion: params.appVersion,
      os: params.os,
      arch: params.arch,
    });
    const result = { items, offline: true, hubReachable: false, registries: [] as PluginRegistryConfig[] };
    cachedPluginCatalog = result;
    return result;
  }

  let bucket: number | undefined;
  if (params.hubPrefs.telemetryEnabled) {
    try {
      bucket = bucketFromInstallHash(await getInstallHash());
    } catch {
      bucket = undefined;
    }
  }

  const policy: UpdatePolicy =
    params.hubPrefs.updateChannel === "off" ? "stable" : params.hubPrefs.updateChannel;

  const hubCatalog = await fetchHubPlugins({
    appVersion: params.appVersion,
    os: params.os,
    arch: params.arch,
    policy,
    lang: params.lang,
    bucket,
    baseUrl: params.apiBase || HUB_API_BASE,
  });

  const remoteRegistries: Array<{ source: "fallback-official" | "community"; doc: Record<string, unknown> }> = [];
  if (!hubCatalog) {
    try {
      const doc = await pluginsFetchRegistry(OFFICIAL_PLUGIN_FALLBACK_REGISTRY_URL);
      remoteRegistries.push({ source: "fallback-official", doc });
    } catch {
      // ignore offline/unreachable fallback
    }
  }

  const userRegs = await pluginsListRegistries().catch(() => [] as PluginRegistryConfig[]);
  const enabledCustom = userRegs.filter((r) => r.enabled && r.kind !== "official");
  const customDocs = await Promise.all(
    enabledCustom.map(async (r) => {
      try {
        const doc = await pluginsFetchRegistry(r.url);
        return { source: "community" as const, doc };
      } catch {
        return null;
      }
    }),
  );
  for (const d of customDocs) {
    if (d) remoteRegistries.push(d);
  }

  const items = mergePluginCatalog({
    installed,
    hubCatalog,
    remoteRegistries,
    appVersion: params.appVersion,
    os: params.os,
    arch: params.arch,
  });

  const result = {
    items,
    offline: false,
    hubReachable: hubCatalog != null,
    registries: userRegs,
  };
  cachedPluginCatalog = result;
  return result;
}

export async function installPluginFromCatalogItem(item: PluginCatalogItem): Promise<DownloadTask> {
  if (!item.compatible) {
    throw new Error(
      item.minAppVersion
        ? `当前 Pie AICut 版本过低，请先升级至 v${item.minAppVersion} 或更高版本`
        : "该插件暂不兼容当前主程序版本",
    );
  }
  if (!item.latestVersion || !item.artifact) {
    throw new Error("当前操作系统暂无可下载的插件构建产物");
  }
  if (!isValidNonZeroSha256(item.artifact.sha256)) {
    throw new Error("该插件版本尚未配置有效的 SHA-256 校验值，已拒绝下载安装");
  }

  return enqueuePluginDownload({
    pluginId: item.pluginId,
    version: item.latestVersion,
    title: item.name,
    archiveFormat: item.artifact.archiveFormat,
    url: item.artifact.preferredUrl,
    fallbackUrls: item.artifact.fallbackUrls,
    expectedSha256: item.artifact.sha256,
    sizeHint: item.artifact.sizeBytes ?? undefined,
    manifest: item.rawManifest,
    source: item.source,
    trustLevel: item.trustLevel,
  });
}

export function subscribePluginsChanged(listener: () => void): () => void {
  return onDownloadCompleted((task) => {
    if (task.kind === "plugin") {
      listener();
    }
  });
}

// Re-export for convenience in UI
export type { HubPluginCatalogItem };
