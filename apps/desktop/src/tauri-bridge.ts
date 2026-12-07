import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface FfmpegCapabilities {
  available: boolean;
  preferredEncoder: string;
  availableEncoders: string[];
}

export interface ExportSessionInfo {
  port: number;
  token: string;
  encoder: string;
}

export interface ExportResult {
  outPath: string;
  framesWritten: number;
}

export interface LoadedProjectBundle {
  projectJson: string;
  territoriesGeojson: string | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

export async function probeFfmpeg(): Promise<FfmpegCapabilities> {
  if (!isTauriRuntime()) {
    return { available: false, preferredEncoder: "browser-preview", availableEncoders: [] };
  }
  return invoke<FfmpegCapabilities>("probe_ffmpeg");
}

export async function loadXinhaiFromHost(): Promise<LoadedProjectBundle> {
  if (isTauriRuntime()) {
    return invoke<LoadedProjectBundle>("load_xinhai_sample");
  }
  const pResp = await fetch("/examples/xinhai-imported/project.mappie.json");
  if (!pResp.ok) {
    throw new Error("未找到导入的《辛亥革命》工程，请先运行 pnpm import:xinhai");
  }
  const projectJson = await pResp.text();
  let territoriesGeojson: string | null = null;
  try {
    const gResp = await fetch("/examples/xinhai-imported/geo/territories.geojson");
    if (gResp.ok) territoriesGeojson = await gResp.text();
  } catch {
    territoriesGeojson = null;
  }
  return { projectJson, territoriesGeojson };
}

export async function startExportSession(config: {
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  outPath: string;
}): Promise<ExportSessionInfo> {
  return invoke<ExportSessionInfo>("export_start", { config });
}

export async function finishExportSession(): Promise<ExportResult> {
  return invoke<ExportResult>("export_finish");
}

export interface VoiceClipSpec {
  file: string;
  startSec: number;
  durationSec: number;
}

export interface BgmSpec {
  file: string;
  loopBgm?: boolean;
  duckGain?: number;
  openGain?: number;
  fadeSec?: number;
}

export interface AudioMixConfig {
  videoPath: string;
  outPath: string;
  outNoBgmPath?: string;
  totalDurationSec: number;
  voiceClips: VoiceClipSpec[];
  bgm?: BgmSpec;
  targetLufs?: number;
  truePeakDb?: number;
}

export interface AudioMixResult {
  outPath: string;
  outNoBgmPath: string | null;
  integratedLufs: number;
  truePeakDb: number;
}

export async function cancelExportSession(): Promise<void> {
  return invoke<void>("export_cancel");
}

export interface WhistleHit {
  startSec: number;
  endSec: number;
  peakHz: number;
  ratio: number;
}

export interface AudioQcReport {
  durationSec: number;
  sampleRate: number;
  whistles: WhistleHit[];
}

export async function mixAudioAndMux(config: AudioMixConfig): Promise<AudioMixResult> {
  return invoke<AudioMixResult>("mix_audio_and_mux", { config });
}

export interface WorkspaceSyncPaths {
  projectPath: string;
  notesPath: string;
}

export async function readTextFile(path: string): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("readTextFile requires Tauri runtime");
  }
  return invoke<string>("read_text_file", { path });
}

export async function writeTextFile(path: string, content: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("write_text_file", { path, content });
}

export async function getFileMtime(path: string): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("get_file_mtime", { path });
}

export async function resolveWorkspaceReviewPaths(projectId: string): Promise<WorkspaceSyncPaths | null> {
  if (!isTauriRuntime()) return null;
  return invoke<WorkspaceSyncPaths>("resolve_workspace_review_paths", { projectId });
}

export interface BridgeInfo {
  running: boolean;
  port: number;
  url: string;
  mcpUrl: string;
  discoveryPath: string;
  contractUrl: string;
}

export interface BridgeRequestPayload {
  requestId: string;
  command: string;
  params: Record<string, unknown>;
}

export async function getBridgeInfo(): Promise<BridgeInfo | null> {
  if (!isTauriRuntime()) return null;
  return invoke<BridgeInfo | null>("get_bridge_info");
}

export async function respondToBridgeRequest(payload: {
  requestId: string;
  ok: boolean;
  data: unknown;
  error?: string;
}): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("agent_bridge_respond", {
    requestId: payload.requestId,
    ok: payload.ok,
    data: payload.data ?? null,
    error: payload.error ?? null,
  });
}

export async function listenBridgeRequests(
  handler: (req: BridgeRequestPayload) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<BridgeRequestPayload>("mappie://bridge-request", (event) => {
    handler(event.payload);
  });
}

export interface SilenceSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface SilenceReport {
  durationSec: number;
  sampleRate: number;
  silences: SilenceSegment[];
  keptSpeechSec: number;
  trimRatio: number;
}

export interface ProxyResult {
  sourcePath: string;
  proxyPath: string;
  cached: boolean;
}

export async function analyzeAudioQc(path: string): Promise<AudioQcReport> {
  if (!isTauriRuntime()) {
    throw new Error("Rust STFT 音频哨音检测需在 Tauri 桌面端运行");
  }
  return invoke<AudioQcReport>("analyze_audio_qc", { path });
}

export async function detectAudioSilences(
  path: string,
  opts?: { thresholdDb?: number; minSilenceSec?: number; keepPaddingSec?: number },
): Promise<SilenceReport> {
  if (!isTauriRuntime()) {
    throw new Error("Rust 音频静音气口检测需在 Tauri 桌面端运行");
  }
  return invoke<SilenceReport>("detect_audio_silences", {
    path,
    thresholdDb: opts?.thresholdDb ?? null,
    minSilenceSec: opts?.minSilenceSec ?? null,
    keepPaddingSec: opts?.keepPaddingSec ?? null,
  });
}

export async function ensureVideoProxy(sourcePath: string): Promise<ProxyResult> {
  if (!isTauriRuntime()) {
    throw new Error("FFmpeg 代理转码需在 Tauri 桌面端运行");
  }
  return invoke<ProxyResult>("ensure_video_proxy", { sourcePath });
}

export interface InstalledDiskAssetDto {
  source: "official" | "local" | "community";
  namespace?: string | null;
  uri: string;
  localPath: string;
  manifest: Record<string, unknown>;
}

export interface RegistrySourceDto {
  id: string;
  name: string;
  url: string;
  kind: "official" | "community";
  enabled: boolean;
}

export async function tauriScanInstalledAssets(): Promise<InstalledDiskAssetDto[]> {
  if (!isTauriRuntime()) return [];
  return invoke<InstalledDiskAssetDto[]>("assets_scan_installed");
}

export async function tauriGetAssetsRootDir(): Promise<string> {
  if (!isTauriRuntime()) return "~/.pie-aicut/assets";
  return invoke<string>("assets_get_root_dir");
}

export async function tauriListRegistries(): Promise<RegistrySourceDto[]> {
  if (!isTauriRuntime()) return [];
  return invoke<RegistrySourceDto[]>("assets_list_registries");
}

export async function tauriSaveRegistries(registries: RegistrySourceDto[]): Promise<RegistrySourceDto[]> {
  if (!isTauriRuntime()) return registries;
  return invoke<RegistrySourceDto[]>("assets_save_registries", { registries });
}

export async function tauriFetchRegistry(url: string): Promise<unknown> {
  if (!isTauriRuntime()) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return resp.json();
  }
  return invoke<unknown>("assets_fetch_registry", { url });
}

export async function tauriCreateLocalAsset(
  manifest: Record<string, unknown>,
  files: Array<{ name: string; content: string }> = [],
): Promise<InstalledDiskAssetDto> {
  return invoke<InstalledDiskAssetDto>("assets_create_local", { manifest, files });
}

export async function tauriInstallRemoteAsset(payload: {
  source: "official" | "community";
  namespace?: string;
  manifest: Record<string, unknown>;
  downloadUrl?: string;
  expectedSha256?: string;
}): Promise<InstalledDiskAssetDto> {
  return invoke<InstalledDiskAssetDto>("assets_install_remote", {
    source: payload.source,
    namespace: payload.namespace ?? null,
    manifest: payload.manifest,
    downloadUrl: payload.downloadUrl ?? null,
    expectedSha256: payload.expectedSha256 ?? null,
  });
}

export async function tauriDeleteInstalledAsset(
  source: "official" | "local" | "community",
  id: string,
  namespace?: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("assets_delete_installed", {
    source,
    id,
    namespace: namespace ?? null,
  });
}
