import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type HostPlatform = "windows" | "macos" | "linux";

export interface FfmpegCapabilities {
  available: boolean;
  ffprobeAvailable?: boolean;
  preferredEncoder: string;
  availableEncoders: string[];
  binaryPath?: string | null;
  ffprobePath?: string | null;
  installHint?: string | null;
  platform?: HostPlatform | string;
  candidateDirs?: string[];
}

export interface ExportSessionInfo {
  sessionId?: string;
  port: number;
  token: string;
  encoder: string;
  outPath: string;
}

export interface ExportResult {
  outPath: string;
  framesWritten: number;
  bytes: number;
  durationSec: number;
}

export interface LoadedProjectBundle {
  projectJson: string;
  territoriesGeojson: string | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

export function detectHostPlatform(): HostPlatform {
  if (typeof navigator === "undefined") return "windows";
  const ua = navigator.userAgent || "";
  const plat =
    (navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData?.platform ||
    navigator.platform ||
    "";
  if (/mac/i.test(plat) || /Macintosh|Mac OS X/i.test(ua)) return "macos";
  if (/win/i.test(plat) || /Windows/i.test(ua)) return "windows";
  return "linux";
}

export function isMacOS(): boolean {
  return detectHostPlatform() === "macos";
}

export interface HubRuntimeInfoDto {
  version: string;
  os: HostPlatform;
  arch: "x86_64" | "aarch64";
  offlineEnv: boolean;
  apiBaseOverride?: string | null;
}

export interface AppUpdateProgressEventDto {
  phase: "checking" | "downloading" | "verifying" | "installing" | "ready" | "up-to-date" | "error" | string;
  version?: string | null;
  downloadedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
  message?: string | null;
  usingFallback: boolean;
}

export interface UpdaterCheckResultDto {
  available: boolean;
  currentVersion: string;
  version?: string | null;
  notes?: string | null;
  downloadUrl?: string | null;
  pubDate?: string | null;
}

export interface UpdaterInstallResultDto {
  installed: boolean;
  currentVersion: string;
  targetVersion?: string | null;
  willRestart: boolean;
  usedFallback: boolean;
  message: string;
}

export async function checkNativeAppUpdate(options?: {
  channel?: string;
  lang?: string;
  bucket?: number;
  preferPrimary?: boolean;
}): Promise<UpdaterCheckResultDto> {
  if (!isTauriRuntime()) {
    throw new Error("应用内检查更新仅支持 Tauri 桌面端");
  }
  return invoke<UpdaterCheckResultDto>("updater_check", {
    channel: options?.channel ?? null,
    lang: options?.lang ?? null,
    bucket: options?.bucket ?? null,
    preferPrimary: options?.preferPrimary ?? null,
  });
}

export async function installNativeAppUpdate(options?: {
  channel?: string;
  lang?: string;
  bucket?: number;
  autoRestart?: boolean;
}): Promise<UpdaterInstallResultDto> {
  if (!isTauriRuntime()) {
    throw new Error("应用内一键升级仅支持 Tauri 桌面端");
  }
  return invoke<UpdaterInstallResultDto>("updater_install_and_restart", {
    channel: options?.channel ?? null,
    lang: options?.lang ?? null,
    bucket: options?.bucket ?? null,
    autoRestart: options?.autoRestart ?? true,
  });
}

export async function restartAppAfterUpdate(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("updater_restart");
}

export async function listenAppUpdateProgress(
  handler: (payload: AppUpdateProgressEventDto) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<AppUpdateProgressEventDto>("pie-aicut://app-update-progress", (e) => {
    if (e.payload) handler(e.payload);
  });
}

function normalizeHubOs(raw: string | undefined): HostPlatform {
  const low = (raw ?? "").toLowerCase();
  if (low === "macos" || low === "darwin" || low === "osx" || low === "mac") return "macos";
  if (low === "linux") return "linux";
  return "windows";
}

function normalizeHubArch(raw: string | undefined): "x86_64" | "aarch64" {
  const low = (raw ?? "").toLowerCase();
  if (low === "aarch64" || low === "arm64") return "aarch64";
  return "x86_64";
}

export async function getHubRuntimeInfo(): Promise<HubRuntimeInfoDto> {
  if (isTauriRuntime()) {
    try {
      const info = await invoke<{
        version: string;
        os: string;
        arch: string;
        offlineEnv: boolean;
        apiBaseOverride?: string | null;
      }>("get_hub_runtime_info");
      return {
        version: info.version || "1.0.12",
        os: normalizeHubOs(info.os),
        arch: normalizeHubArch(info.arch),
        offlineEnv: Boolean(info.offlineEnv),
        apiBaseOverride: info.apiBaseOverride ?? null,
      };
    } catch {
      // Fallback below
    }
  }
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const isArm = /arm64|aarch64/i.test(ua);
  return {
    version: "1.0.12",
    os: detectHostPlatform(),
    arch: isArm ? "aarch64" : "x86_64",
    offlineEnv: false,
    apiBaseOverride: null,
  };
}

export interface AsrCapabilities {
  available: boolean;
  preferredEngine: "whisper.cpp" | "faster-whisper" | "whisper-cli" | "none";
  pythonBin?: string | null;
  fasterWhisperAvailable: boolean;
  whisperCliAvailable: boolean;
  whisperCppAvailable?: boolean;
  whisperCppPath?: string | null;
  whisperCppModels?: string[];
  activeWhisperCppModel?: string | null;
}

export async function probeAsr(): Promise<AsrCapabilities> {
  if (isTauriRuntime()) {
    return invoke<AsrCapabilities>("probe_asr");
  }
  try {
    const resp = await fetch("/__bridge/probe-asr");
    if (resp.ok) {
      return (await resp.json()) as AsrCapabilities;
    }
  } catch {
    // Ignore probe errors in static/offline web preview
  }
  return {
    available: false,
    preferredEngine: "none",
    pythonBin: null,
    fasterWhisperAvailable: false,
    whisperCliAvailable: false,
    whisperCppAvailable: false,
    whisperCppPath: null,
    whisperCppModels: [],
    activeWhisperCppModel: null,
  };
}

export async function probeFfmpeg(refresh = false): Promise<FfmpegCapabilities> {
  if (!isTauriRuntime()) {
    return {
      available: false,
      ffprobeAvailable: false,
      preferredEncoder: "browser-preview",
      availableEncoders: [],
      platform: detectHostPlatform(),
      candidateDirs: [],
    };
  }
  return invoke<FfmpegCapabilities>("probe_ffmpeg", refresh ? { refresh: true } : {});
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
  outPath?: string;
  encoder?: string;
  quality?: "fast" | "balanced" | "high";
  audioPath?: string;
  fastPreview?: boolean;
}): Promise<ExportSessionInfo> {
  return invoke<ExportSessionInfo>("export_start", {
    config: {
      ...config,
      outPath: config.outPath ?? "",
    },
  });
}

export async function getDefaultExportOutputPath(
  projectId: string,
  projectFilePath?: string,
): Promise<string> {
  return invoke<string>("export_default_output_path", {
    projectId,
    projectFilePath: projectFilePath ?? null,
  });
}

export async function postExportFrame(
  session: ExportSessionInfo,
  rgba: Uint8Array,
): Promise<void> {
  let payload: ArrayBuffer;
  if (
    rgba.buffer instanceof ArrayBuffer &&
    rgba.byteOffset === 0 &&
    rgba.byteLength === rgba.buffer.byteLength
  ) {
    payload = rgba.buffer;
  } else {
    const copy = new Uint8Array(rgba.byteLength);
    copy.set(rgba);
    payload = copy.buffer;
  }
  const resp = await fetch(`http://127.0.0.1:${session.port}/frame`, {
    method: "POST",
    headers: {
      "X-Mappie-Token": session.token,
      "Content-Type": "application/octet-stream",
    },
    body: payload,
  });
  if (!resp.ok) {
    throw new Error(`Export frame upload failed (${resp.status})`);
  }
}

export async function postExportRepeat(
  session: ExportSessionInfo,
  count: number,
): Promise<void> {
  let remaining = Math.max(1, Math.round(count));
  while (remaining > 0) {
    const chunk = Math.min(600, remaining);
    const resp = await fetch(`http://127.0.0.1:${session.port}/repeat`, {
      method: "POST",
      headers: {
        "X-Mappie-Token": session.token,
        "X-Frame-Repeat": String(chunk),
      },
    });
    if (!resp.ok) {
      throw new Error(`Export frame repeat failed (${resp.status})`);
    }
    remaining -= chunk;
  }
}

export async function signalExportFinish(session: ExportSessionInfo): Promise<void> {
  try {
    await fetch(`http://127.0.0.1:${session.port}/finish`, {
      method: "POST",
      headers: {
        "X-Mappie-Token": session.token,
      },
    });
  } catch {
    // export_finish will also poke & close the listener safely
  }
}

export async function finishExportSession(sessionId?: string): Promise<ExportResult> {
  return invoke<ExportResult>("export_finish", {
    sessionId: sessionId ?? null,
  });
}

export interface VoiceClipSpec {
  file: string;
  startSec: number;
  durationSec: number;
  sourceOffsetSec?: number;
}

export interface BgmSpec {
  file: string;
  loopBgm?: boolean;
  duckGain?: number;
  openGain?: number;
  fadeSec?: number;
  sourceOffsetSec?: number;
}

export interface SfxClipSpec {
  file: string;
  startSec: number;
  gain?: number;
  pitch?: number;
}

export interface VideoAudioClipSpec {
  file: string;
  startSec: number;
  durationSec: number;
  sourceOffsetSec?: number;
  playbackRate?: number;
  speedSegments?: import("@mappie/schema").SpeedAudioSegment[];
  gain?: number;
  audioFadeSec?: number;
}

export interface AudioMixConfig {
  videoPath: string;
  outPath: string;
  outNoBgmPath?: string;
  totalDurationSec: number;
  voiceClips: VoiceClipSpec[];
  bgm?: BgmSpec;
  sfxClips?: SfxClipSpec[];
  videoAudioClips?: VideoAudioClipSpec[];
  targetLufs?: number;
  truePeakDb?: number;
  deleteSourceVideo?: boolean;
}

export interface AudioMixResult {
  outPath: string;
  outNoBgmPath: string | null;
  integratedLufs: number;
  truePeakDb: number;
  bytes: number;
}

export async function cancelExportSession(sessionId?: string): Promise<void> {
  return invoke<void>("export_cancel", {
    sessionId: sessionId ?? null,
  });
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

/**
 * Create a new project file on disk without altering the currently open project in Studio.
 * Fails if the file already exists unless `overwrite` is true.
 */
export async function createProjectFile(path: string, content: string, overwrite = false): Promise<string> {
  const trimmed = path.trim();
  if (!trimmed) throw new Error("目标工程路径不能为空");
  if (isTauriRuntime()) {
    return invoke<string>("create_project_file", { path: trimmed, content, overwrite });
  }
  const resp = await fetch("/__bridge/write-file", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: trimmed, content, overwrite }),
  });
  if (!resp.ok) {
    let message = await resp.text();
    try {
      const parsed = JSON.parse(message) as { error?: string };
      if (parsed.error) message = parsed.error;
    } catch {
      // keep raw text
    }
    throw new Error(message || `创建工程文件失败 (${resp.status})`);
  }
  const payload = (await resp.json()) as { path?: string };
  return payload.path || trimmed;
}

// `write_text_file` runs on a background blocking thread, so two writes to the same file could
// otherwise land out of order. Chain writes per path to keep "last call wins" semantics.
const pendingFileWrites = new Map<string, Promise<number>>();

/** Write a UTF-8 text file and resolve with its new mtime (ms since epoch, 0 outside Tauri). */
export async function writeTextFile(path: string, content: string): Promise<number> {
  if (!isTauriRuntime()) return 0;
  const prev = pendingFileWrites.get(path);
  const run = (prev ? prev.catch(() => 0) : Promise.resolve(0)).then(() =>
    invoke<number>("write_text_file", { path, content }),
  );
  pendingFileWrites.set(path, run);
  try {
    return await run;
  } finally {
    if (pendingFileWrites.get(path) === run) {
      pendingFileWrites.delete(path);
    }
  }
}

export async function getFileMtime(path: string): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("get_file_mtime", { path });
}

export interface MediaFileCheckItemDto {
  raw: string;
  resolvedPath?: string | null;
  exists: boolean;
  mtimeMs?: number | null;
  sizeBytes?: number | null;
}

export async function checkMediaFilesExist(paths: string[]): Promise<MediaFileCheckItemDto[]> {
  if (paths.length === 0) return [];
  if (isTauriRuntime()) {
    return invoke<MediaFileCheckItemDto[]>("check_media_files_exist", { paths });
  }
  try {
    const resp = await fetch("/__bridge/check-media-files", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paths }),
    });
    if (!resp.ok) return [];
    return (await resp.json()) as MediaFileCheckItemDto[];
  } catch {
    return [];
  }
}

export async function pickMediaFile(
  initialDir?: string | null,
  kind?: "video" | "audio" | "image" | string | null,
): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("pick_media_file", {
    initialDir: initialDir ?? null,
    kind: kind ?? null,
  });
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
  speechSegments?: SilenceSegment[];
  keptSpeechSec: number;
  trimRatio: number;
}

export interface ProxyResult {
  sourcePath: string;
  proxyPath: string;
  cached: boolean;
}

export interface TranscriptWordDto {
  startSec: number;
  endSec: number;
  text: string;
}

export interface TranscriptSegmentDto {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
  words?: TranscriptWordDto[];
  rawStartSec?: number;
  rawEndSec?: number;
  inSilenceStart?: boolean;
  inSilenceEnd?: boolean;
}

export interface TranscribeResultDto {
  ok: boolean;
  path: string;
  engine: string;
  cached: boolean;
  language: string;
  durationSec: number;
  segmentCount: number;
  segments: TranscriptSegmentDto[];
  compactScript: string;
  energySnapped?: boolean;
  silenceGaps?: Array<[number, number]>;
  cachePath?: string;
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
  if (isTauriRuntime()) {
    return invoke<SilenceReport>("detect_audio_silences", {
      path,
      thresholdDb: opts?.thresholdDb ?? null,
      minSilenceSec: opts?.minSilenceSec ?? null,
      keepPaddingSec: opts?.keepPaddingSec ?? null,
    });
  }
  const resp = await fetch("/__bridge/detect-silences", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path, ...opts }),
  });
  if (!resp.ok) throw new Error(`detect-silences failed: ${await resp.text()}`);
  return resp.json();
}

export interface MusicBeatReport {
  durationSec: number;
  bpm: number;
  beats: number[];
  downbeats: number[];
  beatStrengths: number[];
  confidence: number;
  beatsPerBar: number;
}

export async function analyzeMusicBeats(
  path: string,
  opts?: { minBpm?: number; maxBpm?: number },
): Promise<MusicBeatReport> {
  if (!isTauriRuntime()) {
    throw new Error("音乐节拍分析需在 Tauri 桌面端运行");
  }
  return invoke<MusicBeatReport>("analyze_music_beats", {
    path,
    minBpm: opts?.minBpm ?? null,
    maxBpm: opts?.maxBpm ?? null,
  });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke<void>("open_external_url", { url });
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function revealInExplorer(path: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  await invoke<void>("reveal_in_explorer", { path });
  return true;
}

export async function openLocalPath(path: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  await invoke<void>("open_local_path", { path });
  return true;
}

export async function ensureVideoProxy(sourcePath: string): Promise<ProxyResult> {
  if (isTauriRuntime()) {
    return invoke<ProxyResult>("ensure_video_proxy", { sourcePath });
  }
  const resp = await fetch("/__bridge/ensure-proxy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: sourcePath }),
  });
  if (!resp.ok) throw new Error(`ensure-proxy failed: ${await resp.text()}`);
  return resp.json();
}

export async function transcribeMedia(opts: {
  path: string;
  subtitlePath?: string;
  language?: string;
  model?: string;
  prompt?: string;
  hotwords?: string[];
  forceTranscribe?: boolean;
  snapToSilence?: boolean;
}): Promise<TranscribeResultDto> {
  if (isTauriRuntime()) {
    return invoke<TranscribeResultDto>("transcribe_media", {
      path: opts.path,
      subtitlePath: opts.subtitlePath ?? null,
      language: opts.language ?? null,
      model: opts.model ?? null,
      prompt: opts.prompt ?? null,
      hotwords: opts.hotwords ?? null,
      forceTranscribe: opts.forceTranscribe ?? null,
      snapToSilence: opts.snapToSilence ?? null,
    });
  }
  const resp = await fetch("/__bridge/transcribe-media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(opts),
  });
  if (!resp.ok) throw new Error(`transcribe-media failed: ${await resp.text()}`);
  return resp.json();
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
  if (isTauriRuntime()) {
    return invoke<InstalledDiskAssetDto[]>("assets_scan_installed");
  }
  try {
    const resp = await fetch("/__bridge/assets/scan");
    if (resp.ok) return (await resp.json()) as InstalledDiskAssetDto[];
  } catch {
    // Ignore when static server has no dev bridge
  }
  return [];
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
  files: Array<{ name: string; content: string; base64?: boolean }> = [],
): Promise<InstalledDiskAssetDto> {
  if (isTauriRuntime()) {
    return invoke<InstalledDiskAssetDto>("assets_create_local", { manifest, files });
  }
  const resp = await fetch("/__bridge/assets/create-local", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ manifest, files }),
  });
  if (!resp.ok) {
    throw new Error(await resp.text());
  }
  return (await resp.json()) as InstalledDiskAssetDto;
}

export async function tauriInstallRemoteAsset(payload: {
  source: "official" | "community";
  namespace?: string;
  manifest: Record<string, unknown>;
  downloadUrl?: string;
  expectedSha256?: string;
}): Promise<InstalledDiskAssetDto> {
  if (isTauriRuntime()) {
    return invoke<InstalledDiskAssetDto>("assets_install_remote", {
      source: payload.source,
      namespace: payload.namespace ?? null,
      manifest: payload.manifest,
      downloadUrl: payload.downloadUrl ?? null,
      expectedSha256: payload.expectedSha256 ?? null,
    });
  }
  const resp = await fetch("/__bridge/assets/install", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      source: payload.source,
      namespace: payload.namespace ?? null,
      manifest: payload.manifest,
      downloadUrl: payload.downloadUrl ?? null,
      expectedSha256: payload.expectedSha256 ?? null,
    }),
  });
  if (!resp.ok) {
    throw new Error(await resp.text());
  }
  return (await resp.json()) as InstalledDiskAssetDto;
}

export async function tauriDeleteInstalledAsset(
  source: "official" | "local" | "community",
  id: string,
  namespace?: string,
): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("assets_delete_installed", {
      source,
      id,
      namespace: namespace ?? null,
    });
  }
  try {
    await fetch("/__bridge/assets/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        source,
        id,
        namespace: namespace ?? null,
      }),
    });
  } catch {
    // Ignore when static server has no dev bridge
  }
}

export interface MotionAssetBundleDto {
  uri: string;
  source: string;
  id: string;
  namespace?: string | null;
  manifest: Record<string, unknown>;
  entryName: string;
  entryContent: string;
  entrySha256: string;
  trustLevel: string;
  codeApproved: boolean;
  trustStatus: "not-required" | "pending" | "approved" | "rejected" | "hash-mismatch" | string;
}

export interface TrustedCodeEntryDto {
  uri: string;
  sha256: string;
  status: "approved" | "rejected" | string;
  updatedAtMs: number;
  assetName?: string | null;
}

export async function assetsReadMotionBundle(uri: string): Promise<MotionAssetBundleDto> {
  if (isTauriRuntime()) {
    return invoke<MotionAssetBundleDto>("assets_read_motion_bundle", { uri });
  }
  const resp = await fetch("/__bridge/assets/motion-bundle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uri }),
  });
  if (!resp.ok) {
    throw new Error(await resp.text());
  }
  return (await resp.json()) as MotionAssetBundleDto;
}

export async function assetsListCodeTrust(): Promise<TrustedCodeEntryDto[]> {
  if (isTauriRuntime()) {
    return invoke<TrustedCodeEntryDto[]>("assets_list_code_trust");
  }
  const resp = await fetch("/__bridge/assets/code-trust");
  if (!resp.ok) {
    throw new Error(await resp.text());
  }
  return (await resp.json()) as TrustedCodeEntryDto[];
}

export async function assetsSetCodeTrust(
  uri: string,
  sha256: string,
  approved: boolean,
): Promise<TrustedCodeEntryDto> {
  if (isTauriRuntime()) {
    return invoke<TrustedCodeEntryDto>("assets_set_code_trust", { uri, sha256, approved });
  }
  const resp = await fetch("/__bridge/assets/code-trust", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uri, sha256, approved }),
  });
  if (!resp.ok) {
    throw new Error(await resp.text());
  }
  return (await resp.json()) as TrustedCodeEntryDto;
}

export interface AudioSliceTrackDto {
  id: string;
  kind: "voice" | "bgm" | "sfx" | "video";
  file: string;
  startSec: number;
  durationSec: number;
  gain?: number;
  sourceOffsetSec?: number;
  playbackRate?: number;
  speedSegments?: import("@mappie/schema").SpeedAudioSegment[];
  audioFadeSec?: number;
  bgm?: BgmSpec;
}

export interface MediaProbeResultDto {
  path: string;
  exists: boolean;
  bytes: number;
  formatName: string | null;
  durationSec: number | null;
  bitrateKbps: number | null;
  hasVideo: boolean;
  width: number | null;
  height: number | null;
  fps: number | null;
  nominalFps?: number | null;
  videoCodec: string | null;
  pixelFormat: string | null;
  rotationDeg: number;
  hasAudio: boolean;
  audioCodec: string | null;
  audioSampleRate: number | null;
  audioChannels: number | null;
}

export interface ScratchFileResultDto {
  filePath: string;
  bytes: number;
}

export interface InspectAudioClipResultDto {
  filePath: string;
  mimeType: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  sampleRate: number;
  hasSourceAudio: boolean;
  activeTracks: string[];
  bytes: number;
}

export interface InspectVideoClipResultDto {
  filePath: string;
  mimeType: string;
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  durationSec: number;
  hasAudio: boolean;
  bytes: number;
}

export interface TrackAudioQcResultDto {
  effective?: { durationSec: number; sampleRate: number; rmsDb: number; peakDb: number } | null;
  id: string;
  kind: string;
  file: string;
  exists: boolean;
  metrics: {
    durationSec: number;
    sampleRate: number;
    rmsDb: number;
    peakDb: number;
    clippingCount: number;
    silenceRatio: number;
  } | null;
  whistles: Array<{ startSec: number; endSec: number; peakHz: number; ratio: number }>;
  silences: Array<{ startSec: number; endSec: number; durationSec: number }>;
  warnings: string[];
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export async function inspectWriteScratchBase64(
  prefix: string,
  ext: string,
  base64: string,
): Promise<ScratchFileResultDto> {
  if (isTauriRuntime()) {
    return invoke<ScratchFileResultDto>("inspect_write_scratch_base64", {
      prefix,
      ext,
      base64Data: base64,
    });
  }
  const resp = await fetch("/__bridge/inspect-write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prefix, ext, base64 }),
  });
  if (!resp.ok) throw new Error(`inspect-write failed: ${await resp.text()}`);
  return resp.json();
}

export async function materializeSfxWav(
  cacheKey: string,
  base64: string,
): Promise<ScratchFileResultDto> {
  if (isTauriRuntime()) {
    return invoke<ScratchFileResultDto>("materialize_sfx_wav", {
      cacheKey,
      base64Data: base64,
    });
  }
  const resp = await fetch("/__bridge/sfx-cache-write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cacheKey, base64 }),
  });
  if (!resp.ok) throw new Error(`sfx-cache-write failed: ${await resp.text()}`);
  return resp.json();
}

export async function inspectRenderAudioClip(
  tracks: AudioSliceTrackDto[],
  startSec: number,
  endSec: number,
  sampleRate?: number,
): Promise<InspectAudioClipResultDto> {
  if (isTauriRuntime()) {
    return invoke<InspectAudioClipResultDto>("inspect_render_audio_clip", {
      tracks,
      startSec,
      endSec,
      sampleRate: sampleRate ?? null,
    });
  }
  const resp = await fetch("/__bridge/render-audio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tracks, startSec, endSec, sampleRate }),
  });
  if (!resp.ok) throw new Error(`render-audio failed: ${await resp.text()}`);
  return resp.json();
}

export async function inspectEncodePreviewClip(
  width: number,
  height: number,
  fps: number,
  framesRgba: Uint8Array[],
  audioWavPath?: string,
): Promise<InspectVideoClipResultDto> {
  if (isTauriRuntime()) {
    const framesBase64 = framesRgba.map((f) => uint8ToBase64(f));
    return invoke<InspectVideoClipResultDto>("inspect_encode_preview_clip", {
      width,
      height,
      fps,
      framesBase64,
      audioWavPath: audioWavPath ?? null,
    });
  }
  const totalBytes = framesRgba.reduce((acc, f) => acc + f.byteLength, 0);
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const f of framesRgba) {
    merged.set(f, offset);
    offset += f.byteLength;
  }
  const q = new URLSearchParams({
    width: String(width),
    height: String(height),
    fps: String(fps),
    ...(audioWavPath ? { audioPath: audioWavPath } : {}),
  });
  const resp = await fetch(`/__bridge/encode-clip?${q.toString()}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: merged,
  });
  if (!resp.ok) throw new Error(`encode-clip failed: ${await resp.text()}`);
  return resp.json();
}

export interface AudioBalanceRule {
  minBgmUnderVoiceDb: number;
  maxSfxOverVoiceDb: number;
}

export interface AudioMixReport {
  trackMetrics: TrackAudioQcResultDto[];
  balance: {
    voiceRmsDb: number | null;
    voicePeakDb: number | null;
    bgmRmsDb: number | null;
    sfxPeakDb: number | null;
    bgmUnderVoiceDb: number | null;
    pass: boolean | null;
    rule: AudioBalanceRule;
  };
  measurementError?: string;
}

export async function inspectAudioMixQc(
  config: AudioMixConfig, tracks: AudioSliceTrackDto[], thresholds: Partial<AudioBalanceRule>,
): Promise<AudioMixReport> {
  const rule = {
    minBgmUnderVoiceDb: thresholds.minBgmUnderVoiceDb ?? 12,
    maxSfxOverVoiceDb: thresholds.maxSfxOverVoiceDb ?? 0,
  };
  if (isTauriRuntime()) {
    return invoke<AudioMixReport>("inspect_audio_mix_qc", { config, tracks, ...rule });
  }
  const resp = await fetch("/__bridge/audio-qc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tracks, config, rule }),
  });
  if (!resp.ok) throw new Error(`audio-qc failed: ${await resp.text()}`);
  return resp.json();
}

export async function inspectAudioTracksQc(
  tracks: AudioSliceTrackDto[],
): Promise<TrackAudioQcResultDto[]> {
  if (isTauriRuntime()) {
    return invoke<TrackAudioQcResultDto[]>("inspect_audio_tracks_qc", { tracks });
  }
  const resp = await fetch("/__bridge/audio-qc", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tracks }),
  });
  if (!resp.ok) throw new Error(`audio-qc failed: ${await resp.text()}`);
  return resp.json();
}

export async function inspectProbeMedia(path: string): Promise<MediaProbeResultDto> {
  if (isTauriRuntime()) {
    return invoke<MediaProbeResultDto>("inspect_probe_media", { path });
  }
  const resp = await fetch("/__bridge/probe-media", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!resp.ok) throw new Error(`probe-media failed: ${await resp.text()}`);
  return resp.json();
}

export type DownloadKind =
  | "asset"
  | "plugin"
  | "app-update"
  | "runtime-binary"
  | "geopack"
  | "model"
  | "generic";

export type DownloadStatus =
  | "queued"
  | "downloading"
  | "verifying"
  | "extracting"
  | "completed"
  | "failed"
  | "cancelled";

export interface DownloadTaskDto {
  id: string;
  key: string;
  kind: DownloadKind;
  title: string;
  subtitle?: string | null;
  url: string;
  activeUrl: string;
  fallbackUrls: string[];
  status: DownloadStatus;
  downloadedBytes: number;
  totalBytes?: number | null;
  progress?: number | null;
  speedBps: number;
  etaSec?: number | null;
  resumable: boolean;
  attempt: number;
  maxAttempts: number;
  destPath?: string | null;
  openPath?: string | null;
  sha256?: string | null;
  error?: string | null;
  meta?: Record<string, unknown> | null;
  createdAtMs: number;
  updatedAtMs: number;
  completedAtMs?: number | null;
}

export interface DownloadsUpdatedPayload {
  tasks: DownloadTaskDto[];
  changedId?: string | null;
}

export async function tauriListDownloads(): Promise<DownloadTaskDto[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DownloadTaskDto[]>("downloads_list");
}

export async function tauriListenDownloads(
  handler: (payload: DownloadsUpdatedPayload) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<DownloadsUpdatedPayload>("pie-aicut://downloads-updated", (event) => {
    handler(event.payload);
  });
}

export async function tauriEnqueueAssetDownload(payload: {
  source: "official" | "community";
  namespace?: string;
  manifest: Record<string, unknown>;
  downloadUrl?: string;
  fallbackUrls?: string[];
  expectedSha256?: string;
  sizeHint?: number;
}): Promise<DownloadTaskDto> {
  return invoke<DownloadTaskDto>("downloads_enqueue_asset", {
    source: payload.source,
    namespace: payload.namespace ?? null,
    manifest: payload.manifest,
    downloadUrl: payload.downloadUrl ?? null,
    fallbackUrls: payload.fallbackUrls ?? null,
    expectedSha256: payload.expectedSha256 ?? null,
    sizeHint: payload.sizeHint ?? null,
  });
}

export async function tauriEnqueueAppUpdateDownload(payload: {
  version: string;
  title?: string;
  url: string;
  fallbackUrls?: string[];
  expectedSha256?: string;
  fileSize?: number;
  fileName?: string;
}): Promise<DownloadTaskDto> {
  return invoke<DownloadTaskDto>("downloads_enqueue_app_update", {
    version: payload.version,
    title: payload.title ?? null,
    url: payload.url,
    fallbackUrls: payload.fallbackUrls ?? null,
    expectedSha256: payload.expectedSha256 ?? null,
    fileSize: payload.fileSize ?? null,
    fileName: payload.fileName ?? null,
  });
}

export async function tauriEnqueueFfmpegDownload(payload?: {
  title?: string;
}): Promise<DownloadTaskDto> {
  return invoke<DownloadTaskDto>("downloads_enqueue_ffmpeg", {
    title: payload?.title ?? null,
  });
}

export async function tauriEnqueueFileDownload(payload: {
  key: string;
  kind?: DownloadKind;
  title: string;
  subtitle?: string;
  url: string;
  fallbackUrls?: string[];
  destDir?: string;
  fileName?: string;
  expectedSha256?: string;
  sizeHint?: number;
  extractZip?: boolean;
}): Promise<DownloadTaskDto> {
  return invoke<DownloadTaskDto>("downloads_enqueue_file", {
    key: payload.key,
    kind: payload.kind ?? null,
    title: payload.title,
    subtitle: payload.subtitle ?? null,
    url: payload.url,
    fallbackUrls: payload.fallbackUrls ?? null,
    destDir: payload.destDir ?? null,
    fileName: payload.fileName ?? null,
    expectedSha256: payload.expectedSha256 ?? null,
    sizeHint: payload.sizeHint ?? null,
    extractZip: payload.extractZip ?? null,
  });
}

export async function tauriCancelDownload(id: string): Promise<DownloadTaskDto | null> {
  if (!isTauriRuntime()) return null;
  return invoke<DownloadTaskDto | null>("downloads_cancel", { id });
}

export async function tauriRetryDownload(id: string): Promise<DownloadTaskDto | null> {
  if (!isTauriRuntime()) return null;
  return invoke<DownloadTaskDto | null>("downloads_retry", { id });
}

export async function tauriRemoveDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("downloads_remove", { id });
}

export async function tauriClearFinishedDownloads(
  includeFailed = false,
): Promise<DownloadTaskDto[]> {
  if (!isTauriRuntime()) return [];
  return invoke<DownloadTaskDto[]>("downloads_clear_finished", { includeFailed });
}

// ── Plugin Marketplace & Companion Runtime Bridge ─────────────────────────────

export interface PluginRegistryConfig {
  id: string;
  name: string;
  url: string;
  kind: "official" | "community";
  enabled: boolean;
}

export interface PluginAgentToolDto {
  pluginId: string;
  name: string;
  mcpName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  endpoint?: string | null;
  method: string;
  timeoutSecs: number;
  source: string;
  running: boolean;
}

export interface PluginRuntimeStatusDto {
  pluginId: string;
  running: boolean;
  pid?: number | null;
  port?: number | null;
  url?: string | null;
  state?: string | null;
  obsVersion?: string | null;
  startedAtMs?: number | null;
  lastError?: string | null;
  agentTools?: PluginAgentToolDto[];
}

export interface InstalledDiskPluginDto {
  pluginId: string;
  version: string;
  sha256: string;
  entrypoint: string;
  source: string;
  trustLevel: string;
  installedAtMs: number;
  localPath: string;
  entrypointPath: string;
  entrypointExists: boolean;
  manifest: Record<string, unknown>;
  runtime: PluginRuntimeStatusDto;
  agentTools?: PluginAgentToolDto[];
}

export interface RecorderStatusEventPayload {
  pluginId: string;
  status: {
    state?: string;
    bundleId?: string;
    elapsedSec?: number;
    micPeakDb?: number;
    sysPeakDb?: number;
    droppedFrames?: number;
    diskFreeBytes?: number;
    eventCount?: number;
  };
}

export interface RecordingReadyEventPayload {
  pluginId: string;
  bundle: {
    ok?: boolean;
    bundleId?: string;
    bundleDir?: string;
    bundlePath?: string;
    durationSec?: number;
    eventCount?: number;
  };
}

export async function tauriEnqueuePluginDownload(payload: {
  pluginId: string;
  version: string;
  title?: string;
  archiveFormat?: string;
  url: string;
  fallbackUrls?: string[];
  expectedSha256: string;
  sizeHint?: number;
  manifest: Record<string, unknown>;
  source?: string;
  trustLevel?: string;
}): Promise<DownloadTaskDto> {
  return invoke<DownloadTaskDto>("downloads_enqueue_plugin", {
    pluginId: payload.pluginId,
    version: payload.version,
    title: payload.title ?? null,
    archiveFormat: payload.archiveFormat ?? null,
    url: payload.url,
    fallbackUrls: payload.fallbackUrls ?? null,
    expectedSha256: payload.expectedSha256,
    sizeHint: payload.sizeHint ?? null,
    manifest: payload.manifest,
    source: payload.source ?? null,
    trustLevel: payload.trustLevel ?? null,
  });
}

export async function pluginsGetRootDir(): Promise<string> {
  if (!isTauriRuntime()) return "~/.pie-aicut/plugins";
  return invoke<string>("plugins_get_root_dir");
}

export async function pluginsDefaultRecordingDir(): Promise<string> {
  if (!isTauriRuntime()) return "~/Videos/Pie AICut Recordings";
  return invoke<string>("plugins_default_recording_dir");
}

export async function pluginsListInstalled(): Promise<InstalledDiskPluginDto[]> {
  if (!isTauriRuntime()) return [];
  return invoke<InstalledDiskPluginDto[]>("plugins_list_installed");
}

export async function pluginsListRegistries(): Promise<PluginRegistryConfig[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginRegistryConfig[]>("plugins_list_registries");
}

export async function pluginsSaveRegistries(
  registries: PluginRegistryConfig[],
): Promise<PluginRegistryConfig[]> {
  if (!isTauriRuntime()) return registries;
  return invoke<PluginRegistryConfig[]>("plugins_save_registries", { registries });
}

export async function pluginsFetchRegistry(url: string): Promise<Record<string, unknown>> {
  if (isTauriRuntime()) {
    return invoke<Record<string, unknown>>("plugins_fetch_registry", { url });
  }
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as Record<string, unknown>;
}

export async function pluginsImportArchive(archivePath: string): Promise<InstalledDiskPluginDto> {
  return invoke<InstalledDiskPluginDto>("plugins_import_archive", { archivePath });
}

export async function pluginsUninstall(pluginId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke<void>("plugins_uninstall", { pluginId });
}

export async function pluginsStart(pluginId: string): Promise<PluginRuntimeStatusDto> {
  return invoke<PluginRuntimeStatusDto>("plugins_start", { pluginId });
}

export async function pluginsStop(pluginId: string): Promise<PluginRuntimeStatusDto> {
  return invoke<PluginRuntimeStatusDto>("plugins_stop", { pluginId });
}

export async function pluginsRuntimeStatus(pluginId?: string): Promise<PluginRuntimeStatusDto[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginRuntimeStatusDto[]>("plugins_runtime_status", {
    pluginId: pluginId ?? null,
  });
}

export async function pluginsIpcCall<T = Record<string, unknown>>(
  pluginId: string,
  method: "GET" | "POST",
  path: string,
  body?: Record<string, unknown>,
): Promise<T> {
  return invoke<T>("plugins_ipc_call", {
    pluginId,
    method,
    path,
    body: body ?? null,
  });
}

export async function pluginsListAgentTools(): Promise<PluginAgentToolDto[]> {
  if (!isTauriRuntime()) return [];
  return invoke<PluginAgentToolDto[]>("plugins_list_agent_tools");
}

export async function listenRecorderStatus(
  handler: (payload: RecorderStatusEventPayload) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<RecorderStatusEventPayload>("pie-aicut://recorder-status", (e) => handler(e.payload));
}

export async function listenRecordingReady(
  handler: (payload: RecordingReadyEventPayload) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<RecordingReadyEventPayload>("pie-aicut://recording-ready", (e) => handler(e.payload));
}

export async function listenRecordingHandoff(
  handler: (payload: {
    bundleId?: string;
    bundleDir?: string;
    bundlePath?: string;
    durationSec?: number;
  }) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen("pie-aicut://recording-handoff", (e) =>
    handler((e.payload ?? {}) as { bundleId?: string; bundleDir?: string; bundlePath?: string; durationSec?: number }),
  );
}

// ── Independent Floating Recorder Bar Window ──────────────────────────────────

export type RecorderHotkeyAction = "toggle-record" | "toggle-pause" | "add-marker";

export async function recorderBarOpen(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("recorder_bar_open");
}

export async function recorderBarClose(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("recorder_bar_close");
}

export async function recorderBarResize(width: number, height: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("recorder_bar_resize", { width, height });
}

export async function recorderBarMinimizeMain(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("recorder_bar_minimize_main");
}

export async function recorderBarRestoreMain(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("recorder_bar_restore_main");
}

export async function recorderBarRequestImport(bundlePath: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("recorder_bar_request_import", { bundlePath });
}

export async function recorderBarOpenPlugins(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("recorder_bar_open_plugins");
}

export async function pickDirectory(initialDir?: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke<string | null>("pick_directory", { initialDir: initialDir ?? null });
}

export async function listenRecorderHotkey(
  handler: (action: RecorderHotkeyAction) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ action?: RecorderHotkeyAction }>("pie-aicut://recorder-hotkey", (e) => {
    if (e.payload?.action) handler(e.payload.action);
  });
}

export async function listenRecorderImportBundle(
  handler: (bundlePath: string) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ bundlePath?: string }>("pie-aicut://recorder-import-bundle", (e) => {
    if (e.payload?.bundlePath) handler(e.payload.bundlePath);
  });
}

export async function listenRecorderOpenPlugins(handler: () => void): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen("pie-aicut://recorder-open-plugins", () => handler());
}

// ── Local Media Intelligence (llama.cpp VLM + whisper.cpp ASR + Kokoro TTS) ─

export interface LocalAiConfig {
  backendMode: "builtin" | "custom" | string;
  customBaseUrl?: string | null;
  customModelName?: string | null;
  customApiKey?: string | null;
  activeVlmModelId: string;
  activeWhisperModelId: string;
  mirrorMode: "hf-mirror" | "huggingface" | string;
  idleUnloadSecs: number;
  gpuLayers: number;
  ttsBackendMode: "builtin" | "custom" | string;
  activeTtsModelId: string;
  activeTtsVoiceId: string;
  ttsSpeed: number;
  ttsCustomBaseUrl?: string | null;
  ttsCustomModelName?: string | null;
  ttsCustomVoiceName?: string | null;
  ttsCustomApiKey?: string | null;
}

export interface LocalAiConfigPatch {
  backendMode?: "builtin" | "custom" | string;
  customBaseUrl?: string | null;
  customModelName?: string | null;
  customApiKey?: string | null;
  activeVlmModelId?: string | null;
  activeWhisperModelId?: string | null;
  mirrorMode?: "hf-mirror" | "huggingface" | string;
  idleUnloadSecs?: number;
  gpuLayers?: number;
  ttsBackendMode?: "builtin" | "custom" | string;
  activeTtsModelId?: string | null;
  activeTtsVoiceId?: string | null;
  ttsSpeed?: number;
  ttsCustomBaseUrl?: string | null;
  ttsCustomModelName?: string | null;
  ttsCustomVoiceName?: string | null;
  ttsCustomApiKey?: string | null;
}

export interface LocalModelPresetDto {
  id: string;
  category: "vlm" | "whisper" | "tts" | string;
  name: string;
  description: string;
  repo: string;
  license: string;
  quantization: string;
  approxBytes: number;
  recommended: boolean;
  installed: boolean;
  active: boolean;
  localDir: string;
  actualBytes: number;
}

export interface TtsVoicePresetDto {
  id: string;
  sid: number;
  name: string;
  language: string;
  gender: string;
  style: string;
}

export interface HostHardwareInfoDto {
  os: string;
  arch: string;
  totalRamBytes: number;
  gpuName?: string | null;
  gpuVramBytes: number;
  unifiedMemory: boolean;
}

export interface LocalAiStatusDto {
  config: LocalAiConfig;
  hardware?: HostHardwareInfoDto;
  llamaServerAvailable: boolean;
  llamaServerPath?: string | null;
  vlmRunning: boolean;
  vlmPort?: number | null;
  vlmRunningModelId?: string | null;
  vlmReadyForScan: boolean;
  vlmModels: LocalModelPresetDto[];
  whisperRuntimeAvailable: boolean;
  whisperRuntimePath?: string | null;
  whisperReady: boolean;
  whisperModels: LocalModelPresetDto[];
  ttsRuntimeAvailable: boolean;
  ttsRuntimePath?: string | null;
  ttsReady: boolean;
  ttsModels: LocalModelPresetDto[];
  ttsVoices: TtsVoicePresetDto[];
  storageDir: string;
  diskUsageBytes: number;
}

export interface TtsVoicesListDto {
  ok: boolean;
  ttsBackendMode: string;
  ttsRuntimeAvailable: boolean;
  ttsReady: boolean;
  activeTtsModelId: string;
  activeTtsVoiceId: string;
  ttsSpeed: number;
  models: LocalModelPresetDto[];
  voices: TtsVoicePresetDto[];
}

export interface TtsSynthesizeOptions {
  text?: string;
  segments?: string[];
  outputPath?: string;
  voiceId?: string;
  speed?: number;
  modelId?: string;
  returnBase64?: boolean;
  returnCaptions?: boolean;
  captionMaxChars?: number;
  sentencePauseMs?: number;
  pronunciations?: Record<string, string>;
}

export interface TtsPronunciationConfigDto {
  entries: Record<string, string>;
}

export interface TtsCaptionCueDto {
  text: string;
  start: number;
  end: number;
}

export interface TtsSynthesizeResultDto {
  ok: boolean;
  path: string;
  durationSec: number;
  sampleRate: number;
  engine: string;
  modelId: string;
  voiceId: string;
  speed: number;
  chunkCount: number;
  captions?: TtsCaptionCueDto[];
  captionAlignment?: string;
  audioBase64?: string | null;
}

export interface MediaIndexProgressEventDto {
  path: string;
  stage: string;
  completedWindows: number;
  totalWindows: number;
  message: string;
}

export interface VisualWindowTagDto {
  orientationHint?: "rotate-90-ccw" | "rotate-90-cw" | "rotate-180";
  index: number;
  startSec: number;
  endSec: number;
  shotType: string;
  speakerState: string;
  keepHint: string;
  summary: string;
  ocrKeywords: string[];
  sampleTimesSec: number[];
}

export interface VisualIndexOptions {
  path: string;
  profile?: "talking-head" | "general" | string;
  windowSec?: number;
  maxWindows?: number;
  force?: boolean;
}

export interface VisualIndexResultDto {
  orientationHint?: "rotate-90-ccw" | "rotate-90-cw" | "rotate-180";
  ok: boolean;
  path: string;
  profile: string;
  engine: string;
  modelId: string;
  cached: boolean;
  durationSec: number;
  windowSec: number;
  windowCount: number;
  windows: VisualWindowTagDto[];
  compactVisualScript: string;
  cachePath?: string | null;
}

export interface TalkingHeadAnalysisOptions {
  path: string;
  subtitlePath?: string;
  language?: string;
  asrModel?: string;
  prompt?: string;
  hotwords?: string[];
  includeVisual?: boolean;
  windowSec?: number;
  maxWindows?: number;
  thresholdDb?: number;
  minSilenceSec?: number;
  force?: boolean;
}

export interface TalkingHeadAnalysisResultDto {
  ok: boolean;
  path: string;
  durationSec: number;
  asrAvailable: boolean;
  asrEngine?: string | null;
  asrError?: string | null;
  visualAvailable: boolean;
  visualEngine?: string | null;
  visualError?: string | null;
  silenceReport?: SilenceReport | null;
  transcript?: TranscribeResultDto | null;
  visualIndex?: VisualIndexResultDto | null;
  /** Review suggestions in source seconds. Never applied as automatic cuts. */
  repeatTakes?: Array<{
    phrase: string;
    takes: [number, number][];
    suggestedKeep: [number, number];
    estimated: boolean;
  }>;
  fusedCompactTimeline: string;
}

export async function localAiGetStatus(): Promise<LocalAiStatusDto | null> {
  if (!isTauriRuntime()) return null;
  return invoke<LocalAiStatusDto>("local_ai_status");
}

export async function localAiSaveConfig(patch: LocalAiConfigPatch): Promise<LocalAiStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error("本地 AI 插件配置需在 Tauri 桌面端保存");
  }
  return invoke<LocalAiStatusDto>("local_ai_save_config", { patch });
}

export async function localAiDownloadRuntime(
  runtimeId: "llama-cpp" | "whisper-cpp" | "sherpa-onnx",
  explicitUrl?: string | null,
): Promise<DownloadTaskDto> {
  if (!isTauriRuntime()) {
    throw new Error("本地 AI 运行时下载需在 Tauri 桌面端运行");
  }
  return invoke<DownloadTaskDto>("local_ai_download_runtime", {
    runtimeId,
    explicitUrl: explicitUrl ?? null,
  });
}

export async function localAiDownloadModel(modelId: string): Promise<DownloadTaskDto> {
  if (!isTauriRuntime()) {
    throw new Error("本地 AI 模型下载需在 Tauri 桌面端运行");
  }
  return invoke<DownloadTaskDto>("local_ai_download_model", { modelId });
}

export async function localAiDeleteModel(modelId: string): Promise<LocalAiStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error("本地 AI 模型管理需在 Tauri 桌面端运行");
  }
  return invoke<LocalAiStatusDto>("local_ai_delete_model", { modelId });
}

export async function localAiStartVlm(): Promise<LocalAiStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error("本地视觉引擎启动需在 Tauri 桌面端运行");
  }
  return invoke<LocalAiStatusDto>("local_ai_start_vlm");
}

export async function localAiStopVlm(): Promise<LocalAiStatusDto> {
  if (!isTauriRuntime()) {
    throw new Error("本地视觉引擎停止需在 Tauri 桌面端运行");
  }
  return invoke<LocalAiStatusDto>("local_ai_stop_vlm");
}

export async function mediaIndexVisual(
  options: VisualIndexOptions,
): Promise<VisualIndexResultDto> {
  if (isTauriRuntime()) {
    return invoke<VisualIndexResultDto>("media_index_visual", { options });
  }
  throw new Error("本地多模态视觉内容索引需在 Tauri 桌面端运行");
}

export async function mediaAnalyzeTalkingHead(
  options: TalkingHeadAnalysisOptions,
): Promise<TalkingHeadAnalysisResultDto> {
  if (isTauriRuntime()) {
    return invoke<TalkingHeadAnalysisResultDto>("media_analyze_talking_head", { options });
  }
  throw new Error("音视融合口播废片分析需在 Tauri 桌面端运行");
}

export async function localAiTtsListVoices(): Promise<TtsVoicesListDto> {
  if (isTauriRuntime()) {
    return invoke<TtsVoicesListDto>("local_ai_tts_list_voices");
  }
  throw new Error("本地配音音色查询需在 Tauri 桌面端运行");
}

export async function mediaSynthesizeVoice(
  options: TtsSynthesizeOptions,
): Promise<TtsSynthesizeResultDto> {
  if (isTauriRuntime()) {
    return invoke<TtsSynthesizeResultDto>("media_synthesize_voice", { options });
  }
  throw new Error("本地语音合成需在 Tauri 桌面端运行");
}

export async function localAiGetPronunciations(): Promise<TtsPronunciationConfigDto> {
  if (isTauriRuntime()) {
    return invoke<TtsPronunciationConfigDto>("local_ai_get_pronunciations");
  }
  const resp = await fetch("/__bridge/tts/pronunciations");
  if (!resp.ok) throw new Error(`读取 TTS 发音词典失败 (${resp.status})`);
  return (await resp.json()) as TtsPronunciationConfigDto;
}

export async function localAiSavePronunciations(
  config: TtsPronunciationConfigDto,
): Promise<TtsPronunciationConfigDto> {
  if (isTauriRuntime()) {
    return invoke<TtsPronunciationConfigDto>("local_ai_save_pronunciations", { config });
  }
  const resp = await fetch("/__bridge/tts/pronunciations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  if (!resp.ok) throw new Error(`保存 TTS 发音词典失败 (${resp.status})`);
  return (await resp.json()) as TtsPronunciationConfigDto;
}

export async function listenMediaIndexProgress(
  handler: (payload: MediaIndexProgressEventDto) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<MediaIndexProgressEventDto>("pie-aicut://media-index-progress", (e) => {
    if (e.payload) handler(e.payload);
  });
}

// ---------------- Background Task Center & Batch Export Queue ----------------

export type BackgroundTaskKind =
  | "export"
  | "transcribe"
  | "visual-index"
  | "talking-head"
  | "video-proxy"
  | "synthesize-voice";

export type BackgroundTaskStatus =
  | "queued"
  | "running"
  | "muxing"
  | "done"
  | "failed"
  | "cancelled";

export interface TasksConfigDto {
  maxConcurrentExports: number;
  maxConcurrentAi: number;
}

export interface BackgroundTaskDto {
  jobId: string;
  attempt?: number;
  cancelledBy?: "user" | "agent" | "system";
  cancelReason?: string;
  kind: BackgroundTaskKind;
  title: string;
  subtitle?: string | null;
  status: BackgroundTaskStatus;
  stage: string;
  percent: number;
  queuePosition?: number | null;
  workerId?: string | null;
  projectId?: string | null;
  projectTitle?: string | null;
  projectPath?: string | null;
  outputPath?: string | null;
  outNoBgmPath?: string | null;
  width?: number | null;
  height?: number | null;
  fps?: number | null;
  aspect?: "16:9" | "9:16" | string | null;
  startSec?: number | null;
  endSec?: number | null;
  durationSec?: number | null;
  totalFrames?: number | null;
  renderedFrames?: number | null;
  encoder?: string | null;
  bytes?: number | null;
  integratedLufs?: number | null;
  truePeakDb?: number | null;
  perf?: Record<string, unknown> | null;
  qc?: { checked: boolean; blackFrames: ("first" | "last")[]; warnings: string[] };
  message?: string | null;
  result?: unknown;
  error: string | null;
  createdAtMs: number;
  startedAtMs: number;
  updatedAtMs: number;
  completedAtMs?: number | null;
  elapsedSec: number;
  etaSec: number | null;
  priority: "normal" | "high" | string;
}

export interface TasksQueueSummaryDto {
  activeExportCount: number;
  queuedExportCount: number;
  activeAiCount: number;
  queuedAiCount: number;
  totalActiveCount: number;
  completedCount: number;
  failedCount: number;
  config: TasksConfigDto;
}

export interface TasksEventPayloadDto {
  tasks: BackgroundTaskDto[];
  summary: TasksQueueSummaryDto;
  changedId: string | null;
}

export interface ExportJobEnqueueRequestDto {
  projectSnapshot: unknown;
  territoriesGeojson?: unknown | null;
  projectFilePath?: string | null;
  mediaBaseUrl?: string | null;
  projectId: string;
  projectTitle: string;
  outputPath: string;
  width: number;
  height: number;
  fps: number;
  aspect: "16:9" | "9:16";
  startSec: number;
  endSec: number;
  durationSec: number;
  totalFrames: number;
  withAudio: boolean;
  alsoExportNoBgm: boolean;
  encoder?: string | null;
  quality?: "fast" | "balanced" | "high" | null;
  priority?: "normal" | "high" | null;
}

export interface ExportWorkerDispatchPayloadDto {
  jobId: string;
  attempt: number;
  workerId: string;
  request: ExportJobEnqueueRequestDto;
}

export interface RenderWorkerInspectRequestDto {
  requestId: string;
  workerId: string;
  command: string;
  payload: Record<string, unknown>;
}

export async function tauriListTasks(): Promise<TasksEventPayloadDto> {
  if (!isTauriRuntime()) {
    return {
      tasks: [],
      summary: {
        activeExportCount: 0,
        queuedExportCount: 0,
        activeAiCount: 0,
        queuedAiCount: 0,
        totalActiveCount: 0,
        completedCount: 0,
        failedCount: 0,
        config: { maxConcurrentExports: 1, maxConcurrentAi: 2 },
      },
      changedId: null,
    };
  }
  return invoke<TasksEventPayloadDto>("tasks_list");
}

export async function tauriGetTask(
  jobId?: string,
  exportOnly?: boolean,
): Promise<BackgroundTaskDto | null> {
  if (!isTauriRuntime()) return null;
  return invoke<BackgroundTaskDto | null>("tasks_get", {
    jobId: jobId ?? null,
    exportOnly: exportOnly ?? false,
  });
}

export async function tauriGetTasksConfig(): Promise<TasksConfigDto> {
  if (!isTauriRuntime()) return { maxConcurrentExports: 1, maxConcurrentAi: 2 };
  return invoke<TasksConfigDto>("tasks_get_config");
}

export async function tauriSetTasksConfig(opts: {
  maxConcurrentExports?: number;
  maxConcurrentAi?: number;
}): Promise<TasksConfigDto> {
  if (!isTauriRuntime()) {
    return {
      maxConcurrentExports: opts.maxConcurrentExports ?? 1,
      maxConcurrentAi: opts.maxConcurrentAi ?? 2,
    };
  }
  return invoke<TasksConfigDto>("tasks_set_config", {
    maxConcurrentExports: opts.maxConcurrentExports ?? null,
    maxConcurrentAi: opts.maxConcurrentAi ?? null,
  });
}

export async function tauriEnqueueExport(
  request: ExportJobEnqueueRequestDto,
): Promise<BackgroundTaskDto> {
  return invoke<BackgroundTaskDto>("tasks_enqueue_export", { request });
}

export async function tauriWaitForTask(
  jobId: string,
  timeoutSecs?: number,
): Promise<BackgroundTaskDto> {
  return invoke<BackgroundTaskDto>("tasks_wait_for", {
    jobId,
    timeoutSecs: timeoutSecs ?? null,
  });
}

export async function tauriReportExportProgress(report: {
  jobId: string;
  attempt: number;
  sessionId?: string;
  status?: BackgroundTaskStatus;
  stage?: string;
  renderedFrames?: number;
  totalFrames?: number;
  percent?: number;
  etaSec?: number | null;
  encoder?: string;
  message?: string;
}): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("tasks_report_export_progress", { report });
}

export async function tauriCompleteExport(report: {
  jobId: string;
  attempt: number;
  outputPath: string;
  outNoBgmPath?: string | null;
  bytes?: number | null;
  integratedLufs?: number | null;
  truePeakDb?: number | null;
  renderedFrames?: number | null;
  encoder?: string | null;
  perf?: Record<string, unknown> | null;
}): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("tasks_complete_export", { report });
}

export async function tauriFailExport(
  jobId: string,
  error: string,
  cancelled = false,
  attempt = 0,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("tasks_fail_export", { jobId, error, cancelled, attempt });
}

export async function tauriCancelTask(jobId: string, cancelledBy: "user" | "agent" = "user"): Promise<BackgroundTaskDto> {
  return invoke<BackgroundTaskDto>("tasks_cancel", { jobId, cancelledBy });
}

export async function tauriRetryTask(jobId: string): Promise<BackgroundTaskDto> {
  return invoke<BackgroundTaskDto>("tasks_retry", { jobId });
}

export async function tauriRemoveTask(jobId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("tasks_remove", { jobId });
}

export async function tauriClearFinishedTasks(): Promise<number> {
  if (!isTauriRuntime()) return 0;
  return invoke<number>("tasks_clear_finished");
}

export async function tauriEnqueueAiTask(request: {
  kind: string;
  params: Record<string, unknown>;
  title?: string;
  subtitle?: string;
  priority?: "normal" | "high";
}): Promise<BackgroundTaskDto> {
  return invoke<BackgroundTaskDto>("tasks_enqueue_ai", { request });
}

export async function tauriListenTasks(
  handler: (payload: TasksEventPayloadDto) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<TasksEventPayloadDto>("pie-aicut://tasks-updated", (e) => {
    if (e.payload) handler(e.payload);
  });
}

export async function tauriRenderWorkerReady(workerId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("render_worker_ready", { workerId });
}

export async function tauriRenderWorkerInspectRespond(payload: {
  requestId: string;
  ok: boolean;
  data: unknown;
  error?: string;
}): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke<void>("render_worker_inspect_respond", {
    payload: {
      requestId: payload.requestId,
      ok: payload.ok,
      data: payload.data ?? null,
      error: payload.error ?? null,
    },
  });
}

export async function tauriRenderWorkerDispatchInspect(
  command: string,
  payload: Record<string, unknown>,
): Promise<unknown> {
  return invoke<unknown>("render_worker_dispatch_inspect", { command, payload });
}

export async function tauriListenRenderWorkerExport(
  handler: (payload: ExportWorkerDispatchPayloadDto) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<ExportWorkerDispatchPayloadDto>("pie-aicut://render-worker-export", (e) => {
    if (e.payload) handler(e.payload);
  });
}

export async function tauriListenRenderWorkerCancel(
  handler: (payload: { jobId: string; workerId: string }) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ jobId: string; workerId: string }>("pie-aicut://render-worker-cancel", (e) => {
    if (e.payload) handler(e.payload);
  });
}

export async function tauriListenRenderWorkerInspect(
  handler: (payload: RenderWorkerInspectRequestDto) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) return () => {};
  return listen<RenderWorkerInspectRequestDto>("pie-aicut://render-worker-inspect", (e) => {
    if (e.payload) handler(e.payload);
  });
}
