export const HUB_API_BASE = "https://api.deskfamiliar.com";
export const HUB_APP_ID = "pie-aicut";

export type HubOs = "windows" | "macos" | "linux";
export type HubArch = "x86_64" | "aarch64";
export type UpdatePolicy = "stable" | "patch" | "beta" | "auto";
export type UpdateChannelSetting = UpdatePolicy | "off";
export type NetworkMode = "online" | "offline";
export type UpdateLevel = "none" | "optional" | "recommended" | "required";
export type RendererKind = "webgpu" | "webgl2" | "software" | "unknown";
export type EncoderKind =
  | "h264_nvenc"
  | "h264_videotoolbox"
  | "h264_amf"
  | "h264_qsv"
  | "libx264"
  | "none"
  | "unknown";

export interface HubEnvelope<T> {
  success: boolean;
  code: string;
  message: string | null;
  data: T;
  request_id?: string;
}

export interface HubArtifact {
  target: string;
  preferred_url: string;
  primary_url: string;
  mirror_url?: string | null;
  sha256?: string | null;
  file_size?: number | null;
  updater_ready: boolean;
}

export interface HubLatestRelease {
  version: string;
  channel: string;
  published_at: string | null;
  notes: string | null;
  release_page_url: string | null;
  artifact?: HubArtifact;
}

export interface HubNoticeItem {
  id: number;
  level: "info" | "warn" | "critical";
  title: string;
  body: string;
  cta_label: string | null;
  cta_url: string | null;
  dismissible: boolean;
}

export interface BootstrapData {
  app_id: string;
  current_version: string;
  policy: UpdatePolicy;
  has_update: boolean;
  update_level: UpdateLevel;
  min_supported_version: string | null;
  latest_release: HubLatestRelease | null;
  notices: HubNoticeItem[];
  telemetry_enabled: boolean;
}

export interface TelemetryPingPayload {
  install_hash: string;
  app_version: string;
  channel?: "stable" | "beta" | "nightly";
  os: HubOs;
  os_version?: string;
  arch: HubArch;
  locale?: string;
  renderer?: RendererKind;
  metrics?: {
    has_ffmpeg?: boolean;
    encoder?: EncoderKind;
    mcp_bridge_used?: boolean;
    export_ok?: number;
    export_err?: number;
    installed_plugins?: string[];
  };
}

export interface HubPluginArtifact {
  target: string;
  platform_alias?: string;
  entrypoint: string;
  archive_format: "zip" | "tar.gz";
  preferred_url: string;
  primary_url: string;
  mirror_url?: string | null;
  sha256?: string | null;
  signature?: string | null;
  file_size?: number | null;
  min_os_version?: string | null;
  required_permissions?: string[];
}

export interface HubPluginReleaseItem {
  version: string;
  channel: string;
  published_at: string | null;
  min_app_version: string | null;
  max_app_version: string | null;
  compatible?: boolean;
  notes: string | null;
  notes_en?: string | null;
  notes_zh?: string | null;
  release_page_url: string | null;
  artifact?: HubPluginArtifact;
  artifacts?: HubPluginArtifact[];
}

export interface HubPluginCatalogItem {
  plugin_id: string;
  app_id: string;
  name: string;
  name_en: string;
  name_zh: string;
  summary: string | null;
  description: string | null;
  kind: "recorder" | "asr" | "vision" | "codec" | "integration";
  trust_level: "official" | "verified" | "community";
  author: string | null;
  license: string;
  homepage_url: string | null;
  repo_url: string | null;
  icon_url: string | null;
  capabilities: string[];
  protocol: Record<string, unknown>;
  featured: boolean;
  sort_order: number;
  compatible: boolean;
  latest_release: HubPluginReleaseItem | null;
}

export interface HubPluginCatalogData {
  app_id: string;
  target: string | null;
  platform_alias: string | null;
  policy: string;
  plugins: HubPluginCatalogItem[];
}

export interface HubPreferences {
  networkMode: NetworkMode;
  updateChannel: UpdateChannelSetting;
  telemetryEnabled: boolean;
}

export const DEFAULT_HUB_PREFS: HubPreferences = {
  networkMode: "online",
  updateChannel: "stable",
  telemetryEnabled: true,
};

const HUB_PREFS_STORAGE_KEY = "pie-aicut:hub-prefs:v1";
const INSTALL_UUID_STORAGE_KEY = "pie-aicut:install-uuid:v1";
const DISMISSED_NOTICES_STORAGE_KEY = "pie-aicut:hub-dismissed-notices:v1";
const LAST_TELEMETRY_DATE_KEY = "pie-aicut:hub-telemetry-last-date:v1";

const VALID_CHANNELS = new Set<UpdateChannelSetting>(["stable", "patch", "beta", "auto", "off"]);
const VALID_ENCODERS = new Set<EncoderKind>([
  "h264_nvenc",
  "h264_videotoolbox",
  "h264_amf",
  "h264_qsv",
  "libx264",
  "none",
  "unknown",
]);

function safeGetStorage(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

export function loadHubPrefs(): HubPreferences {
  const raw = safeGetStorage(HUB_PREFS_STORAGE_KEY);
  if (!raw) return { ...DEFAULT_HUB_PREFS };
  try {
    const parsed = JSON.parse(raw) as Partial<HubPreferences>;
    const networkMode: NetworkMode = parsed.networkMode === "offline" ? "offline" : "online";
    const updateChannel: UpdateChannelSetting =
      typeof parsed.updateChannel === "string" &&
      VALID_CHANNELS.has(parsed.updateChannel as UpdateChannelSetting)
        ? (parsed.updateChannel as UpdateChannelSetting)
        : DEFAULT_HUB_PREFS.updateChannel;
    const telemetryEnabled =
      typeof parsed.telemetryEnabled === "boolean"
        ? parsed.telemetryEnabled
        : DEFAULT_HUB_PREFS.telemetryEnabled;
    return { networkMode, updateChannel, telemetryEnabled };
  } catch {
    return { ...DEFAULT_HUB_PREFS };
  }
}

export function saveHubPrefs(prefs: HubPreferences): HubPreferences {
  const normalized: HubPreferences = {
    networkMode: prefs.networkMode === "offline" ? "offline" : "online",
    updateChannel: VALID_CHANNELS.has(prefs.updateChannel) ? prefs.updateChannel : "stable",
    telemetryEnabled: Boolean(prefs.telemetryEnabled),
  };
  safeSetStorage(HUB_PREFS_STORAGE_KEY, JSON.stringify(normalized));
  return normalized;
}

export function isHubOfflineEffective(prefs: HubPreferences, offlineEnv: boolean): boolean {
  return offlineEnv || prefs.networkMode === "offline";
}

export function loadDismissedNoticeIds(): number[] {
  const raw = safeGetStorage(DISMISSED_NOTICES_STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is number => typeof id === "number" && Number.isInteger(id));
  } catch {
    return [];
  }
}

export function dismissNoticeId(noticeId: number): number[] {
  const current = loadDismissedNoticeIds();
  if (current.includes(noticeId)) return current;
  const next = [...current.slice(-99), noticeId];
  safeSetStorage(DISMISSED_NOTICES_STORAGE_KEY, JSON.stringify(next));
  return next;
}

export function normalizeEncoderKind(raw: string | null | undefined, hasFfmpeg: boolean): EncoderKind {
  if (!hasFfmpeg) return "none";
  const cleaned = (raw ?? "").trim().toLowerCase();
  if (VALID_ENCODERS.has(cleaned as EncoderKind)) {
    return cleaned as EncoderKind;
  }
  if (cleaned.includes("nvenc")) return "h264_nvenc";
  if (cleaned.includes("videotoolbox")) return "h264_videotoolbox";
  if (cleaned.includes("amf")) return "h264_amf";
  if (cleaned.includes("qsv")) return "h264_qsv";
  if (cleaned.includes("libx264") || cleaned.includes("x264")) return "libx264";
  return "unknown";
}

export function mapPolicyToTelemetryChannel(policy: UpdateChannelSetting): "stable" | "beta" {
  return policy === "beta" ? "beta" : "stable";
}

function generateLocalRandomUuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Return (or lazily create) a random local UUID.
 * Strictly random — never derived from hardware/MAC/motherboard identifiers.
 */
export function getOrCreateInstallUuid(): string {
  const existing = safeGetStorage(INSTALL_UUID_STORAGE_KEY);
  if (existing && existing.length >= 16) return existing;
  const created = generateLocalRandomUuid();
  safeSetStorage(INSTALL_UUID_STORAGE_KEY, created);
  return created;
}

/** Generate 64-char lowercase hex SHA-256 hash of a string. */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Deterministic rollout bucket (0..99) derived from install_hash. */
export function bucketFromInstallHash(installHash: string): number {
  const parsed = Number.parseInt(installHash.slice(0, 8), 16);
  if (!Number.isFinite(parsed)) return 0;
  return ((parsed % 100) + 100) % 100;
}

export async function getInstallHash(): Promise<string> {
  return sha256Hex(getOrCreateInstallUuid());
}

export function buildTelemetryPayload(params: {
  installHash: string;
  appVersion: string;
  channel?: "stable" | "beta" | "nightly";
  os: HubOs;
  osVersion?: string;
  arch: HubArch;
  locale: string;
  renderer: RendererKind;
  hasFfmpeg: boolean;
  encoder: EncoderKind;
  mcpBridgeUsed: boolean;
  exportOk?: number;
  exportErr?: number;
  installedPlugins?: string[];
}): TelemetryPingPayload {
  const payload: TelemetryPingPayload = {
    install_hash: params.installHash,
    app_version: params.appVersion,
    channel: params.channel ?? "stable",
    os: params.os,
    arch: params.arch,
    locale: params.locale.slice(0, 24),
    renderer: params.renderer,
    metrics: {
      has_ffmpeg: params.hasFfmpeg,
      encoder: params.encoder,
      mcp_bridge_used: params.mcpBridgeUsed,
      export_ok: Math.max(0, Math.floor(params.exportOk ?? 0)),
      export_err: Math.max(0, Math.floor(params.exportErr ?? 0)),
      ...(params.installedPlugins && params.installedPlugins.length > 0
        ? { installed_plugins: params.installedPlugins.slice(0, 20) }
        : {}),
    },
  };
  if (params.osVersion && params.osVersion.trim()) {
    payload.os_version = params.osVersion.trim().slice(0, 32);
  }
  return payload;
}

export function getTodayUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function hasSentTelemetryToday(now = new Date()): boolean {
  return safeGetStorage(LAST_TELEMETRY_DATE_KEY) === getTodayUtcDateKey(now);
}

export function markTelemetrySentToday(now = new Date()): void {
  safeSetStorage(LAST_TELEMETRY_DATE_KEY, getTodayUtcDateKey(now));
}

export async function fetchBootstrap(params: {
  appId?: string;
  version: string;
  os: HubOs;
  arch: HubArch;
  policy?: UpdatePolicy;
  lang?: string;
  bucket?: number;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<BootstrapData | null> {
  const {
    appId = HUB_APP_ID,
    version,
    os,
    arch,
    policy = "stable",
    lang = "zh-CN",
    bucket,
    baseUrl = HUB_API_BASE,
    timeoutMs = 5000,
    fetchImpl = fetch,
  } = params;

  const qs = new URLSearchParams({ version, os, arch, policy, lang });
  if (typeof bucket === "number" && Number.isInteger(bucket)) {
    qs.set("bucket", String(((bucket % 100) + 100) % 100));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const cleanBase = baseUrl.replace(/\/+$/, "");
    const res = await fetchImpl(
      `${cleanBase}/v1/apps/${encodeURIComponent(appId)}/bootstrap?${qs.toString()}`,
      {
        method: "GET",
        signal: controller.signal,
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as HubEnvelope<BootstrapData>;
    return json.success ? json.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchHubPlugins(params: {
  appId?: string;
  appVersion: string;
  os: HubOs;
  arch: HubArch;
  policy?: UpdatePolicy;
  lang?: string;
  bucket?: number;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<HubPluginCatalogData | null> {
  const {
    appId = HUB_APP_ID,
    appVersion,
    os,
    arch,
    policy = "stable",
    lang = "zh-CN",
    bucket,
    baseUrl = HUB_API_BASE,
    timeoutMs = 5000,
    fetchImpl = fetch,
  } = params;

  const qs = new URLSearchParams({
    app_version: appVersion,
    os,
    arch,
    policy,
    lang,
  });
  if (typeof bucket === "number" && Number.isInteger(bucket)) {
    qs.set("bucket", String(((bucket % 100) + 100) % 100));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const cleanBase = baseUrl.replace(/\/+$/, "");
    const res = await fetchImpl(
      `${cleanBase}/v1/apps/${encodeURIComponent(appId)}/plugins?${qs.toString()}`,
      {
        method: "GET",
        signal: controller.signal,
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as HubEnvelope<HubPluginCatalogData>;
    return json.success ? json.data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function sendTelemetryPing(params: {
  appId?: string;
  payload: TelemetryPingPayload;
  baseUrl?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const {
    appId = HUB_APP_ID,
    payload,
    baseUrl = HUB_API_BASE,
    timeoutMs = 5000,
    fetchImpl = fetch,
  } = params;

  const body = JSON.stringify(payload);
  // Hard contract limit: <= 4096 bytes
  if (new TextEncoder().encode(body).byteLength > 4096) {
    return false;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const cleanBase = baseUrl.replace(/\/+$/, "");
    const res = await fetchImpl(
      `${cleanBase}/v1/apps/${encodeURIComponent(appId)}/telemetry/ping`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
        signal: controller.signal,
      },
    );
    if (!res.ok) return false;
    const json = (await res.json()) as HubEnvelope<{ accepted: boolean }>;
    return Boolean(json.success && json.data?.accepted);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
