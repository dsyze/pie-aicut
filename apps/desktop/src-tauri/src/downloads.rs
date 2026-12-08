use crate::assets::{
    assets_root_in, extract_zip_file_to_dir, is_safe_segment, pie_home_dir, sha256_file_hex,
    sha256_hex, InstalledDiskAsset,
};
use crate::ffmpeg;
use crate::plugins::{
    extract_tar_bz2_file_to_dir, extract_tar_gz_file_to_dir, extract_zip_archive_preserving_paths,
    install_plugin_archive_into_dir_in, is_valid_non_zero_sha256, plugins_root_in,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

pub const DOWNLOADS_UPDATED_EVENT: &str = "pie-aicut://downloads-updated";
const MAX_CONCURRENT_DOWNLOADS: usize = 3;
const MAX_DEFAULT_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;
const MAX_RUNTIME_DOWNLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_MODEL_DOWNLOAD_BYTES: u64 = 16 * 1024 * 1024 * 1024;
const EVENT_THROTTLE_MS: u64 = 100;

pub fn max_download_bytes_for_kind(kind: DownloadKind) -> u64 {
    match kind {
        DownloadKind::Model => MAX_MODEL_DOWNLOAD_BYTES,
        DownloadKind::Plugin | DownloadKind::Geopack | DownloadKind::RuntimeBinary => {
            MAX_RUNTIME_DOWNLOAD_BYTES
        }
        _ => MAX_DEFAULT_DOWNLOAD_BYTES,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DownloadKind {
    Asset,
    Plugin,
    AppUpdate,
    RuntimeBinary,
    Geopack,
    Model,
    Generic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DownloadStatus {
    Queued,
    Downloading,
    Verifying,
    Extracting,
    Completed,
    Failed,
    Cancelled,
}

impl DownloadStatus {
    pub fn is_active(self) -> bool {
        matches!(
            self,
            Self::Queued | Self::Downloading | Self::Verifying | Self::Extracting
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTaskSnapshot {
    pub id: String,
    pub key: String,
    pub kind: DownloadKind,
    pub title: String,
    pub subtitle: Option<String>,
    pub url: String,
    pub active_url: String,
    pub fallback_urls: Vec<String>,
    pub status: DownloadStatus,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub progress: Option<f64>,
    pub speed_bps: u64,
    pub eta_sec: Option<f64>,
    pub resumable: bool,
    pub attempt: u32,
    pub max_attempts: u32,
    pub dest_path: Option<String>,
    pub open_path: Option<String>,
    pub sha256: Option<String>,
    pub error: Option<String>,
    pub meta: Option<Value>,
    pub created_at_ms: u64,
    pub updated_at_ms: u64,
    pub completed_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadsEventPayload {
    pub tasks: Vec<DownloadTaskSnapshot>,
    pub changed_id: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ArchiveSourceSpec {
    pub label: String,
    pub url: String,
    pub fallback_urls: Vec<String>,
    pub only_filenames: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelFileSpec {
    pub label: String,
    pub file_name: String,
    pub url: String,
    pub fallback_urls: Vec<String>,
    pub expected_sha256: Option<String>,
    pub size_hint: Option<u64>,
}

#[derive(Debug, Clone)]
pub enum DownloadJobSpec {
    Asset {
        source: String,
        namespace: Option<String>,
        manifest: Value,
        download_url: Option<String>,
        fallback_urls: Vec<String>,
        expected_sha256: Option<String>,
    },
    AppUpdate {
        version: String,
        url: String,
        fallback_urls: Vec<String>,
        expected_sha256: Option<String>,
        file_name: String,
    },
    FfmpegRuntime {
        archives: Vec<ArchiveSourceSpec>,
        verify_with_probe: bool,
    },
    GenericFile {
        url: String,
        fallback_urls: Vec<String>,
        dest_dir: PathBuf,
        file_name: String,
        expected_sha256: Option<String>,
        extract_zip: bool,
    },
    Plugin {
        plugin_id: String,
        version: String,
        archive_format: String,
        url: String,
        fallback_urls: Vec<String>,
        expected_sha256: String,
        manifest: Value,
        source: String,
        trust_level: String,
    },
    ModelBundle {
        model_id: String,
        category: String,
        dest_dir: PathBuf,
        files: Vec<ModelFileSpec>,
        manifest_meta: Value,
    },
    LocalAiRuntime {
        runtime_id: String,
        github_repo: String,
        explicit_url: Option<String>,
        dest_dir: PathBuf,
        expected_binaries: Vec<String>,
    },
}

#[derive(Debug, Clone)]
pub struct DownloadManagerConfig {
    pub base_dir: PathBuf,
    pub updates_dir: PathBuf,
    pub bin_dir: PathBuf,
}

impl DownloadManagerConfig {
    fn parts_dir(&self) -> PathBuf {
        self.base_dir.join("downloads").join("parts")
    }

    fn staging_dir(&self, id: &str) -> PathBuf {
        self.base_dir.join("downloads").join("staging").join(id)
    }
}

struct TaskEntry {
    snapshot: DownloadTaskSnapshot,
    spec: DownloadJobSpec,
    cancel_flag: Arc<AtomicBool>,
    part_paths: Vec<PathBuf>,
    discard_part_on_retry: bool,
}

struct ManagerState {
    tasks: Vec<TaskEntry>,
    queue: VecDeque<String>,
    active_count: usize,
    last_emit_at: Option<Instant>,
}

type EventSink = Arc<dyn Fn(DownloadsEventPayload) + Send + Sync>;

pub struct DownloadManager {
    config: DownloadManagerConfig,
    state: Mutex<ManagerState>,
    sink: EventSink,
    seq: AtomicU64,
}

static GLOBAL_MANAGER: OnceLock<Arc<DownloadManager>> = OnceLock::new();

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn is_allowed_download_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.starts_with("https://")
        || trimmed.starts_with("http://127.0.0.1")
        || trimmed.starts_with("http://localhost")
}

fn sanitize_urls(primary: &str, fallbacks: &[String]) -> Result<(String, Vec<String>), String> {
    let main = primary.trim().to_string();
    if !is_allowed_download_url(&main) {
        return Err("仅允许从 HTTPS 或本地环回地址下载".to_string());
    }
    let mut out_fallbacks = Vec::new();
    for item in fallbacks {
        let trimmed = item.trim();
        if trimmed.is_empty() || trimmed == main {
            continue;
        }
        if is_allowed_download_url(trimmed) && !out_fallbacks.iter().any(|u| u == trimmed) {
            out_fallbacks.push(trimmed.to_string());
        }
    }
    Ok((main, out_fallbacks))
}

fn sanitize_filename(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches('.').trim_matches('_');
    if trimmed.is_empty() || trimmed.contains("..") || trimmed.len() > 140 {
        fallback.to_string()
    } else {
        trimmed.to_string()
    }
}

fn infer_filename_from_url(url: &str, fallback: &str) -> String {
    let no_frag = url.split('#').next().unwrap_or(url);
    let no_query = no_frag.split('?').next().unwrap_or(no_frag);
    let seg = no_query.rsplit('/').next().unwrap_or("");
    let decoded = seg.replace("%20", "_");
    sanitize_filename(&decoded, fallback)
}

fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let rhs = header_val.split('/').nth(1)?.trim();
    if rhs == "*" {
        return None;
    }
    rhs.parse::<u64>().ok()
}

fn parse_content_length(resp: &ureq::Response) -> Option<u64> {
    resp.header("Content-Length")
        .and_then(|v| v.trim().parse::<u64>().ok())
}

fn starts_with_zip_magic(path: &Path) -> bool {
    let Ok(mut f) = fs::File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 4];
    f.read_exact(&mut magic).is_ok() && magic == [0x50, 0x4b, 0x03, 0x04]
}

fn move_or_copy_file(src: &Path, dst: &Path) -> Result<(), String> {
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目标目录失败: {e}"))?;
    }
    if dst.exists() {
        let _ = fs::remove_file(dst);
    }
    match fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(_) => {
            fs::copy(src, dst).map_err(|e| format!("写入目标文件失败: {e}"))?;
            let _ = fs::remove_file(src);
            Ok(())
        }
    }
}

fn make_http_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(30))
        .build()
}

fn starts_with_gzip_magic(path: &Path) -> bool {
    let Ok(mut f) = fs::File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 2];
    f.read_exact(&mut magic).is_ok() && magic == [0x1f, 0x8b]
}

fn starts_with_bzip2_magic(path: &Path) -> bool {
    let Ok(mut f) = fs::File::open(path) else {
        return false;
    };
    let mut magic = [0u8; 3];
    f.read_exact(&mut magic).is_ok() && &magic == b"BZh"
}

fn find_single_file_recursive(root: &Path, candidate: &str, max_depth: usize) -> Option<PathBuf> {
    if !root.is_dir() {
        return None;
    }
    let Ok(entries) = fs::read_dir(root) else {
        return None;
    };
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_file() {
            if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                if name.eq_ignore_ascii_case(candidate) {
                    return Some(p);
                }
            }
        } else if p.is_dir() && max_depth > 0 {
            subdirs.push(p);
        }
    }
    for sub in subdirs {
        if let Some(found) = find_single_file_recursive(&sub, candidate, max_depth - 1) {
            return Some(found);
        }
    }
    None
}

fn find_file_recursive(root: &Path, candidate_names: &[String], max_depth: usize) -> Option<PathBuf> {
    // Respect `candidate_names` priority order across the entire tree so e.g.
    // `whisper-cli.exe` always wins over the deprecated `main.exe` stub even
    // when NTFS directory iteration visits `main.exe` first alphabetically.
    for candidate in candidate_names {
        if let Some(found) = find_single_file_recursive(root, candidate, max_depth) {
            return Some(found);
        }
    }
    None
}

pub fn pick_github_release_asset_for_target(
    assets: &[Value],
    runtime_id: &str,
    os: &str,
    arch: &str,
) -> Option<(String, String, Option<u64>)> {
    let mut items: Vec<(String, String, Option<u64>)> = Vec::new();
    for asset in assets {
        let Some(name) = asset.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some(url) = asset.get("browser_download_url").and_then(|v| v.as_str()) else {
            continue;
        };
        let size = asset.get("size").and_then(|v| v.as_u64());
        items.push((name.to_string(), url.to_string(), size));
    }

    let is_archive = |lc: &str| {
        lc.ends_with(".zip")
            || lc.ends_with(".tar.gz")
            || lc.ends_with(".tgz")
            || lc.ends_with(".tar.bz2")
    };

    let patterns: Vec<&str> = match (runtime_id, os, arch) {
        ("llama-cpp", "macos", "aarch64") => vec!["bin-macos-arm64", "macos-arm64"],
        ("llama-cpp", "macos", _) => vec!["bin-macos-x64", "macos-x64"],
        ("llama-cpp", "windows", "aarch64") => vec!["bin-win-cpu-arm64", "bin-win-arm64"],
        ("llama-cpp", "windows", _) => {
            vec!["bin-win-vulkan-x64", "bin-win-cpu-x64", "win-vulkan-x64", "win-avx2-x64"]
        }
        ("llama-cpp", "linux", "aarch64") => vec!["bin-ubuntu-arm64", "linux-arm64"],
        ("llama-cpp", _, _) => vec!["bin-ubuntu-vulkan-x64", "bin-ubuntu-x64", "ubuntu-x64"],
        ("whisper-cpp", "windows", "aarch64") => {
            vec!["whisper-bin-win-cpu-arm64", "whisper-bin-arm64", "win-arm64"]
        }
        ("whisper-cpp", "windows", _) => {
            vec!["whisper-bin-x64", "whisper-bin-win-x64", "whisper-bin-win32"]
        }
        ("whisper-cpp", "macos", "aarch64") => vec!["bin-macos-arm64", "macos-arm64"],
        ("whisper-cpp", "macos", _) => vec!["bin-macos-x64", "macos-x64"],
        ("whisper-cpp", _, _) => vec!["whisper-bin-ubuntu-x64", "ubuntu-x64", "linux-x64"],
        ("sherpa-onnx", "windows", "aarch64") => {
            vec![
                "win-arm64-shared-mt-release",
                "win-arm64-shared-md-release",
                "win-arm64-shared",
            ]
        }
        ("sherpa-onnx", "windows", _) => {
            vec![
                "win-x64-shared-mt-release",
                "win-x64-shared-md-release",
                "win-x64-shared-mt-minsizerel",
            ]
        }
        ("sherpa-onnx", "macos", "aarch64") => {
            vec!["osx-arm64-shared", "osx-universal2-shared"]
        }
        ("sherpa-onnx", "macos", _) => {
            vec!["osx-universal2-shared", "osx-x64-shared"]
        }
        ("sherpa-onnx", "linux", "aarch64") => {
            vec!["linux-aarch64-shared", "linux-arm64-shared"]
        }
        ("sherpa-onnx", _, _) => vec!["linux-x64-shared"],
        _ => Vec::new(),
    };

    for pat in patterns {
        if let Some(found) = items.iter().find(|(name, _, _)| {
            let lc = name.to_ascii_lowercase();
            let sherpa_excluded = runtime_id == "sherpa-onnx"
                && (lc.contains("-no-tts")
                    || lc.contains("-lib.")
                    || lc.contains("-jni")
                    || lc.contains("-debug"));
            is_archive(&lc)
                && !lc.contains("xcframework")
                && !lc.contains(".sha256")
                && !sherpa_excluded
                && lc.contains(pat)
        }) {
            return Some(found.clone());
        }
    }
    None
}

/// Scan recent GitHub releases (newest first) and return the first non-draft release
/// that actually carries a prebuilt binary archive for `(runtime_id, os, arch)`.
/// This guards against upstream repos (such as `ggml-org/llama.cpp` and `ggml-org/whisper.cpp`)
/// whose `/releases/latest` tag is occasionally a source-only or sub-package release without binaries.
pub fn pick_github_release_from_list(
    releases: &[Value],
    runtime_id: &str,
    os: &str,
    arch: &str,
) -> Option<(String, String, String, Option<u64>)> {
    for rel in releases {
        if rel.get("draft").and_then(|v| v.as_bool()).unwrap_or(false) {
            continue;
        }
        let Some(assets) = rel.get("assets").and_then(|v| v.as_array()) else {
            continue;
        };
        if assets.is_empty() {
            continue;
        }
        if let Some((name, url, sz)) =
            pick_github_release_asset_for_target(assets, runtime_id, os, arch)
        {
            let tag = rel
                .get("tag_name")
                .and_then(|v| v.as_str())
                .unwrap_or("latest")
                .to_string();
            return Some((tag, url, name, sz));
        }
    }
    None
}

#[derive(Debug)]
enum StreamAttemptError {
    Cancelled,
    HttpOrIo {
        message: String,
        keep_part: bool,
    },
}

struct StreamSegmentOutcome {
    used_url: String,
    bytes_on_disk: u64,
}

pub fn init_download_manager<R: tauri::Runtime>(app: AppHandle<R>) -> Arc<DownloadManager> {
    GLOBAL_MANAGER
        .get_or_init(|| {
            let base_dir = pie_home_dir();
            let updates_dir = app
                .path()
                .download_dir()
                .unwrap_or_else(|_| base_dir.join("downloads").join("updates"));
            let bin_dir = ffmpeg::app_managed_bin_dir();
            let app_clone = app.clone();
            let sink: EventSink = Arc::new(move |payload| {
                let _ = app_clone.emit(DOWNLOADS_UPDATED_EVENT, &payload);
            });
            Arc::new(DownloadManager::with_config(
                DownloadManagerConfig {
                    base_dir,
                    updates_dir,
                    bin_dir,
                },
                sink,
            ))
        })
        .clone()
}

pub fn global_download_manager() -> Arc<DownloadManager> {
    GLOBAL_MANAGER
        .get_or_init(|| {
            let base_dir = pie_home_dir();
            let updates_dir = base_dir.join("downloads").join("updates");
            let bin_dir = ffmpeg::app_managed_bin_dir();
            Arc::new(DownloadManager::with_config(
                DownloadManagerConfig {
                    base_dir,
                    updates_dir,
                    bin_dir,
                },
                Arc::new(|_| {}),
            ))
        })
        .clone()
}

impl DownloadManager {
    pub fn with_config(config: DownloadManagerConfig, sink: EventSink) -> Self {
        Self {
            config,
            state: Mutex::new(ManagerState {
                tasks: Vec::new(),
                queue: VecDeque::new(),
                active_count: 0,
                last_emit_at: None,
            }),
            sink,
            seq: AtomicU64::new(1),
        }
    }

    pub fn list_tasks(&self) -> Vec<DownloadTaskSnapshot> {
        let Ok(guard) = self.state.lock() else {
            return Vec::new();
        };
        guard.tasks.iter().map(|t| t.snapshot.clone()).collect()
    }

    fn emit_snapshot(&self, changed_id: Option<String>, force: bool) {
        let payload = {
            let Ok(mut guard) = self.state.lock() else {
                return;
            };
            let now = Instant::now();
            if !force {
                if let Some(last) = guard.last_emit_at {
                    if now.duration_since(last) < Duration::from_millis(EVENT_THROTTLE_MS) {
                        return;
                    }
                }
            }
            guard.last_emit_at = Some(now);
            DownloadsEventPayload {
                tasks: guard.tasks.iter().map(|t| t.snapshot.clone()).collect(),
                changed_id,
            }
        };
        (self.sink)(payload);
    }

    fn enqueue_or_dedup(
        self: &Arc<Self>,
        key: String,
        kind: DownloadKind,
        title: String,
        subtitle: Option<String>,
        url: String,
        fallback_urls: Vec<String>,
        total_bytes_hint: Option<u64>,
        sha256: Option<String>,
        resumable: bool,
        part_paths: Vec<PathBuf>,
        spec: DownloadJobSpec,
    ) -> DownloadTaskSnapshot {
        let created_id: String;
        let snapshot: DownloadTaskSnapshot;

        {
            let mut guard = self.state.lock().expect("download state lock poisoned");
            if let Some(existing) = guard
                .tasks
                .iter()
                .find(|t| t.snapshot.key == key && t.snapshot.status.is_active())
            {
                return existing.snapshot.clone();
            }

            // If re-enqueuing an existing key after a terminal state, preserve matching `.part`
            // only if the primary URL stayed the same and we didn't flag it for discard.
            if let Some(prev) = guard.tasks.iter().find(|t| t.snapshot.key == key) {
                if prev.snapshot.url != url || prev.discard_part_on_retry {
                    for p in &part_paths {
                        let _ = fs::remove_file(p);
                    }
                }
            }
            guard.tasks.retain(|t| t.snapshot.key != key);

            let num = self.seq.fetch_add(1, Ordering::Relaxed);
            let now = now_ms();
            created_id = format!("dl-{now}-{num}");

            // Check `.origin` sidecar when reusing deterministic part paths
            if resumable && part_paths.len() == 1 {
                let origin_file = PathBuf::from(format!("{}.origin", part_paths[0].display()));
                if let Ok(prev_origin) = fs::read_to_string(&origin_file) {
                    if prev_origin.trim() != url {
                        let _ = fs::remove_file(&part_paths[0]);
                    }
                }
                if let Some(parent) = origin_file.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                let _ = fs::write(&origin_file, &url);
            }

            let initial_downloaded = if resumable && part_paths.len() == 1 {
                fs::metadata(&part_paths[0]).map(|m| m.len()).unwrap_or(0)
            } else {
                0
            };
            let initial_progress = total_bytes_hint
                .filter(|&t| t > 0 && initial_downloaded > 0)
                .map(|t| (initial_downloaded as f64 / t as f64).clamp(0.0, 0.99));

            let max_attempts = (1 + fallback_urls.len()).max(1) as u32;
            snapshot = DownloadTaskSnapshot {
                id: created_id.clone(),
                key,
                kind,
                title,
                subtitle,
                url: url.clone(),
                active_url: url,
                fallback_urls,
                status: DownloadStatus::Queued,
                downloaded_bytes: initial_downloaded,
                total_bytes: total_bytes_hint,
                progress: initial_progress,
                speed_bps: 0,
                eta_sec: None,
                resumable,
                attempt: 1,
                max_attempts,
                dest_path: None,
                open_path: None,
                sha256,
                error: None,
                meta: None,
                created_at_ms: now,
                updated_at_ms: now,
                completed_at_ms: None,
            };

            guard.tasks.insert(
                0,
                TaskEntry {
                    snapshot: snapshot.clone(),
                    spec,
                    cancel_flag: Arc::new(AtomicBool::new(false)),
                    part_paths,
                    discard_part_on_retry: false,
                },
            );
            guard.queue.push_back(created_id.clone());
        }

        self.emit_snapshot(Some(created_id), true);
        self.schedule_next();
        snapshot
    }

    pub fn cancel(&self, id: &str) -> Option<DownloadTaskSnapshot> {
        let mut immediate_cancel = false;
        let out = {
            let mut guard = self.state.lock().ok()?;
            let state = &mut *guard;
            let entry = state.tasks.iter_mut().find(|t| t.snapshot.id == id)?;
            if !entry.snapshot.status.is_active() {
                return Some(entry.snapshot.clone());
            }
            entry.cancel_flag.store(true, Ordering::Relaxed);
            if entry.snapshot.status == DownloadStatus::Queued {
                immediate_cancel = true;
                entry.snapshot.status = DownloadStatus::Cancelled;
                entry.snapshot.speed_bps = 0;
                entry.snapshot.eta_sec = None;
                entry.snapshot.updated_at_ms = now_ms();
                let snap = entry.snapshot.clone();
                state.queue.retain(|q| q != id);
                snap
            } else {
                entry.snapshot.clone()
            }
        };
        if immediate_cancel {
            self.emit_snapshot(Some(id.to_string()), true);
        }
        Some(out)
    }

    pub fn retry(self: &Arc<Self>, id: &str) -> Result<Option<DownloadTaskSnapshot>, String> {
        let out = {
            let mut guard = self.state.lock().map_err(|_| "lock poisoned".to_string())?;
            let state = &mut *guard;
            let Some(entry) = state.tasks.iter_mut().find(|t| t.snapshot.id == id) else {
                return Ok(None);
            };
            if entry.snapshot.status.is_active() {
                return Ok(Some(entry.snapshot.clone()));
            }
            if entry.snapshot.status == DownloadStatus::Completed {
                return Ok(Some(entry.snapshot.clone()));
            }
            if entry.discard_part_on_retry || !entry.snapshot.resumable {
                for p in &entry.part_paths {
                    let _ = fs::remove_file(p);
                }
                entry.discard_part_on_retry = false;
                entry.snapshot.downloaded_bytes = 0;
                entry.snapshot.progress = None;
            }
            entry.cancel_flag.store(false, Ordering::Relaxed);
            entry.snapshot.status = DownloadStatus::Queued;
            entry.snapshot.error = None;
            entry.snapshot.speed_bps = 0;
            entry.snapshot.eta_sec = None;
            entry.snapshot.attempt = entry.snapshot.attempt.saturating_add(1);
            entry.snapshot.active_url = entry.snapshot.url.clone();
            entry.snapshot.updated_at_ms = now_ms();
            let snap = entry.snapshot.clone();
            if !state.queue.iter().any(|q| q == id) {
                state.queue.push_back(id.to_string());
            }
            snap
        };
        self.emit_snapshot(Some(id.to_string()), true);
        self.schedule_next();
        Ok(Some(out))
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let mut part_paths_to_clean = Vec::new();
        {
            let mut guard = self.state.lock().map_err(|_| "lock poisoned".to_string())?;
            if let Some(pos) = guard.tasks.iter().position(|t| t.snapshot.id == id) {
                if guard.tasks[pos].snapshot.status.is_active() {
                    guard.tasks[pos].cancel_flag.store(true, Ordering::Relaxed);
                    guard.queue.retain(|q| q != id);
                }
                part_paths_to_clean = guard.tasks[pos].part_paths.clone();
                guard.tasks.remove(pos);
            }
        }
        for p in &part_paths_to_clean {
            let _ = fs::remove_file(p);
            let origin = PathBuf::from(format!("{}.origin", p.display()));
            let _ = fs::remove_file(origin);
        }
        let _ = fs::remove_dir_all(self.config.staging_dir(id));
        self.emit_snapshot(Some(id.to_string()), true);
        Ok(())
    }

    pub fn clear_finished(&self, include_failed: bool) -> Vec<DownloadTaskSnapshot> {
        let mut part_paths_to_clean = Vec::new();
        let mut removed_ids = Vec::new();
        let remaining = {
            let mut guard = self.state.lock().expect("download state lock poisoned");
            guard.tasks.retain(|entry| {
                let remove_it = match entry.snapshot.status {
                    DownloadStatus::Completed => true,
                    DownloadStatus::Failed | DownloadStatus::Cancelled => include_failed,
                    _ => false,
                };
                if remove_it {
                    part_paths_to_clean.extend(entry.part_paths.clone());
                    removed_ids.push(entry.snapshot.id.clone());
                    false
                } else {
                    true
                }
            });
            guard.tasks.iter().map(|t| t.snapshot.clone()).collect::<Vec<_>>()
        };
        for p in &part_paths_to_clean {
            let _ = fs::remove_file(p);
            let origin = PathBuf::from(format!("{}.origin", p.display()));
            let _ = fs::remove_file(origin);
        }
        for id in &removed_ids {
            let _ = fs::remove_dir_all(self.config.staging_dir(id));
        }
        self.emit_snapshot(None, true);
        remaining
    }

    fn schedule_next(self: &Arc<Self>) {
        loop {
            let next_job: Option<(String, DownloadJobSpec, Arc<AtomicBool>, Vec<PathBuf>)> = {
                let mut guard = self.state.lock().expect("download state lock poisoned");
                let state = &mut *guard;
                if state.active_count >= MAX_CONCURRENT_DOWNLOADS {
                    None
                } else if let Some(next_id) = state.queue.pop_front() {
                    if let Some(entry) = state.tasks.iter_mut().find(|t| t.snapshot.id == next_id) {
                        if entry.cancel_flag.load(Ordering::Relaxed) {
                            entry.snapshot.status = DownloadStatus::Cancelled;
                            entry.snapshot.updated_at_ms = now_ms();
                            continue;
                        }
                        entry.snapshot.status = DownloadStatus::Downloading;
                        entry.snapshot.updated_at_ms = now_ms();
                        let job = (
                            next_id,
                            entry.spec.clone(),
                            Arc::clone(&entry.cancel_flag),
                            entry.part_paths.clone(),
                        );
                        state.active_count += 1;
                        Some(job)
                    } else {
                        continue;
                    }
                } else {
                    None
                }
            };

            let Some((id, spec, cancel_flag, part_paths)) = next_job else {
                break;
            };
            self.emit_snapshot(Some(id.clone()), true);
            let manager = Arc::clone(self);
            let _ = thread::Builder::new()
                .name(format!("pie-dl-{id}"))
                .spawn(move || {
                    manager.run_task(id, spec, cancel_flag, part_paths);
                });
        }
    }

    fn update_task<F>(&self, id: &str, force_emit: bool, mutator: F)
    where
        F: FnOnce(&mut DownloadTaskSnapshot),
    {
        {
            let Ok(mut guard) = self.state.lock() else {
                return;
            };
            let Some(entry) = guard.tasks.iter_mut().find(|t| t.snapshot.id == id) else {
                return;
            };
            mutator(&mut entry.snapshot);
            entry.snapshot.updated_at_ms = now_ms();
        }
        self.emit_snapshot(Some(id.to_string()), force_emit);
    }

    fn mark_failed(&self, id: &str, err_msg: String, discard_part: bool, part_paths: &[PathBuf]) {
        if discard_part {
            for p in part_paths {
                let _ = fs::remove_file(p);
            }
        }
        {
            let Ok(mut guard) = self.state.lock() else {
                return;
            };
            if let Some(entry) = guard.tasks.iter_mut().find(|t| t.snapshot.id == id) {
                entry.discard_part_on_retry = discard_part;
                entry.snapshot.status = DownloadStatus::Failed;
                entry.snapshot.speed_bps = 0;
                entry.snapshot.eta_sec = None;
                entry.snapshot.error = Some(err_msg);
                entry.snapshot.updated_at_ms = now_ms();
            }
        }
        self.emit_snapshot(Some(id.to_string()), true);
    }

    fn mark_cancelled(&self, id: &str) {
        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Cancelled;
            s.speed_bps = 0;
            s.eta_sec = None;
            s.error = None;
        });
    }

    fn run_task(
        self: &Arc<Self>,
        id: String,
        spec: DownloadJobSpec,
        cancel_flag: Arc<AtomicBool>,
        part_paths: Vec<PathBuf>,
    ) {
        let kind = {
            let Ok(guard) = self.state.lock() else {
                return;
            };
            guard
                .tasks
                .iter()
                .find(|t| t.snapshot.id == id)
                .map(|t| t.snapshot.kind)
                .unwrap_or(DownloadKind::Generic)
        };
        let max_bytes = max_download_bytes_for_kind(kind);

        match spec {
            DownloadJobSpec::Asset {
                source,
                namespace,
                manifest,
                download_url,
                fallback_urls,
                expected_sha256,
            } => self.execute_asset_task(
                &id,
                &cancel_flag,
                &part_paths,
                max_bytes,
                source,
                namespace,
                manifest,
                download_url,
                fallback_urls,
                expected_sha256,
            ),
            DownloadJobSpec::AppUpdate {
                version,
                url,
                fallback_urls,
                expected_sha256,
                file_name,
            } => self.execute_app_update_task(
                &id,
                &cancel_flag,
                &part_paths,
                max_bytes,
                version,
                url,
                fallback_urls,
                expected_sha256,
                file_name,
            ),
            DownloadJobSpec::FfmpegRuntime {
                archives,
                verify_with_probe,
            } => self.execute_ffmpeg_task(
                &id,
                &cancel_flag,
                &part_paths,
                max_bytes,
                archives,
                verify_with_probe,
            ),
            DownloadJobSpec::GenericFile {
                url,
                fallback_urls,
                dest_dir,
                file_name,
                expected_sha256,
                extract_zip,
            } => self.execute_generic_file_task(
                &id,
                &cancel_flag,
                &part_paths,
                max_bytes,
                url,
                fallback_urls,
                dest_dir,
                file_name,
                expected_sha256,
                extract_zip,
            ),
            DownloadJobSpec::Plugin {
                plugin_id,
                version,
                archive_format,
                url,
                fallback_urls,
                expected_sha256,
                manifest,
                source,
                trust_level,
            } => self.execute_plugin_task(
                &id,
                &cancel_flag,
                &part_paths,
                max_bytes,
                plugin_id,
                version,
                archive_format,
                url,
                fallback_urls,
                expected_sha256,
                manifest,
                source,
                trust_level,
            ),
            DownloadJobSpec::ModelBundle {
                model_id,
                category,
                dest_dir,
                files,
                manifest_meta,
            } => self.execute_model_bundle_task(
                &id,
                &cancel_flag,
                &part_paths,
                max_bytes,
                model_id,
                category,
                dest_dir,
                files,
                manifest_meta,
            ),
            DownloadJobSpec::LocalAiRuntime {
                runtime_id,
                github_repo,
                explicit_url,
                dest_dir,
                expected_binaries,
            } => self.execute_local_ai_runtime_task(
                &id,
                &cancel_flag,
                &part_paths,
                max_bytes,
                runtime_id,
                github_repo,
                explicit_url,
                dest_dir,
                expected_binaries,
            ),
        }

        {
            let Ok(mut guard) = self.state.lock() else {
                return;
            };
            guard.active_count = guard.active_count.saturating_sub(1);
        }
        self.schedule_next();
    }

    #[allow(clippy::too_many_arguments)]
    fn stream_urls_to_part(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_path: &Path,
        primary_url: &str,
        fallback_urls: &[String],
        allow_resume_initial: bool,
        segment_index: usize,
        segment_count: usize,
        prior_downloaded_bytes: u64,
        grand_total_hint: Option<u64>,
        max_bytes: u64,
        subtitle_override: Option<String>,
    ) -> Result<StreamSegmentOutcome, StreamAttemptError> {
        if let Some(parent) = part_path.parent() {
            fs::create_dir_all(parent).map_err(|e| StreamAttemptError::HttpOrIo {
                message: format!("创建下载缓存目录失败: {e}"),
                keep_part: false,
            })?;
        }

        let mut candidates = Vec::with_capacity(1 + fallback_urls.len());
        candidates.push(primary_url.to_string());
        for fb in fallback_urls {
            if !fb.is_empty() && !candidates.iter().any(|u| u == fb) {
                candidates.push(fb.clone());
            }
        }

        let agent = make_http_agent();
        let mut last_error = String::from("下载失败");

        for (idx, candidate_url) in candidates.iter().enumerate() {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err(StreamAttemptError::Cancelled);
            }
            // Never mix bytes from two different mirror URLs
            if idx > 0 {
                let _ = fs::remove_file(part_path);
            }

            let can_resume_this = idx == 0 && allow_resume_initial;
            self.update_task(id, true, |s| {
                s.status = DownloadStatus::Downloading;
                s.active_url = candidate_url.clone();
                if let Some(ref sub) = subtitle_override {
                    s.subtitle = Some(sub.clone());
                }
            });

            let mut use_resume = can_resume_this;
            let mut single_url_retries = 0;

            loop {
                if cancel_flag.load(Ordering::Relaxed) {
                    return Err(StreamAttemptError::Cancelled);
                }
                let resume_offset = if use_resume {
                    fs::metadata(part_path).map(|m| m.len()).unwrap_or(0)
                } else {
                    0
                };

                let mut req = agent.get(candidate_url);
                if resume_offset > 0 {
                    req = req.set("Range", &format!("bytes={resume_offset}-"));
                }

                match req.call() {
                    Ok(resp) => {
                        let status_code = resp.status();
                        let accept_ranges = resp
                            .header("Accept-Ranges")
                            .map(|v| v.to_ascii_lowercase().contains("bytes"))
                            .unwrap_or(false);

                        let (mut file, mut seg_downloaded, seg_total, seg_resumable) =
                            if status_code == 206 && resume_offset > 0 {
                                let total = resp
                                    .header("Content-Range")
                                    .and_then(parse_content_range_total)
                                    .or_else(|| {
                                        parse_content_length(&resp).map(|cl| resume_offset + cl)
                                    });
                                let f = OpenOptions::new()
                                    .create(true)
                                    .append(true)
                                    .open(part_path)
                                    .map_err(|e| StreamAttemptError::HttpOrIo {
                                        message: format!("打开断点续传文件失败: {e}"),
                                        keep_part: true,
                                    })?;
                                (f, resume_offset, total, true)
                            } else {
                                let total = parse_content_length(&resp);
                                let f = fs::File::create(part_path).map_err(|e| {
                                    StreamAttemptError::HttpOrIo {
                                        message: format!("创建下载缓存文件失败: {e}"),
                                        keep_part: false,
                                    }
                                })?;
                                (f, 0u64, total, accept_ranges)
                            };

                        self.update_task(id, true, |s| {
                            s.resumable = seg_resumable && allow_resume_initial;
                            if segment_count == 1 {
                                s.downloaded_bytes = seg_downloaded;
                                if let Some(t) = seg_total {
                                    s.total_bytes = Some(t);
                                }
                                s.progress = s
                                    .total_bytes
                                    .filter(|&t| t > 0)
                                    .map(|t| (seg_downloaded as f64 / t as f64).clamp(0.0, 1.0));
                            } else {
                                let total_now = prior_downloaded_bytes + seg_downloaded;
                                s.downloaded_bytes = total_now;
                                if let Some(gt) = grand_total_hint {
                                    s.total_bytes = Some(gt.max(total_now));
                                    s.progress = Some((total_now as f64 / gt.max(1) as f64).clamp(0.0, 1.0));
                                } else {
                                    s.total_bytes = seg_total.map(|t| prior_downloaded_bytes + t);
                                }
                            }
                        });

                        let mut reader = resp.into_reader();
                        let mut buf = [0u8; 32 * 1024];
                        let mut sample_at = Instant::now();
                        let mut bytes_since_sample = 0u64;
                        let mut smoothed_bps = 0.0f64;

                        let stream_res: Result<(), StreamAttemptError> = loop {
                            if cancel_flag.load(Ordering::Relaxed) {
                                break Err(StreamAttemptError::Cancelled);
                            }
                            let n = match reader.read(&mut buf) {
                                Ok(0) => break Ok(()),
                                Ok(n) => n,
                                Err(e) => {
                                    break Err(StreamAttemptError::HttpOrIo {
                                        message: format!("读取下载流失败: {e}"),
                                        keep_part: seg_resumable,
                                    });
                                }
                            };
                            if cancel_flag.load(Ordering::Relaxed) {
                                break Err(StreamAttemptError::Cancelled);
                            }
                            seg_downloaded = seg_downloaded.saturating_add(n as u64);
                            if seg_downloaded > max_bytes {
                                let limit_label = if max_bytes >= 1024 * 1024 * 1024 {
                                    format!("{} GB", max_bytes / (1024 * 1024 * 1024))
                                } else {
                                    format!("{} MB", max_bytes / (1024 * 1024))
                                };
                                break Err(StreamAttemptError::HttpOrIo {
                                    message: format!("下载文件体积超过 {limit_label} 安全上限"),
                                    keep_part: false,
                                });
                            }
                            if let Err(e) = file.write_all(&buf[..n]) {
                                break Err(StreamAttemptError::HttpOrIo {
                                    message: format!("写入下载缓存失败: {e}"),
                                    keep_part: seg_resumable,
                                });
                            }

                            bytes_since_sample += n as u64;
                            let elapsed = sample_at.elapsed().as_secs_f64();
                            if elapsed >= 0.25 {
                                let inst = bytes_since_sample as f64 / elapsed;
                                smoothed_bps = if smoothed_bps <= 0.0 {
                                    inst
                                } else {
                                    smoothed_bps * 0.65 + inst * 0.35
                                };
                                sample_at = Instant::now();
                                bytes_since_sample = 0;
                            }

                            let current_bps = if smoothed_bps > 0.0 {
                                smoothed_bps.round() as u64
                            } else if elapsed >= 0.05 {
                                (bytes_since_sample as f64 / elapsed).round() as u64
                            } else {
                                0
                            };

                            self.update_task(id, false, |s| {
                                s.speed_bps = current_bps;
                                if segment_count == 1 {
                                    s.downloaded_bytes = seg_downloaded;
                                    if let Some(t) = seg_total {
                                        s.total_bytes = Some(t);
                                    }
                                    let seg_p = s
                                        .total_bytes
                                        .filter(|&t| t > 0)
                                        .map(|t| (seg_downloaded as f64 / t as f64).clamp(0.0, 1.0));
                                    s.progress = seg_p;
                                    s.eta_sec = match (s.total_bytes, current_bps) {
                                        (Some(t), bps) if bps > 0 && t >= seg_downloaded => {
                                            Some((t - seg_downloaded) as f64 / bps as f64)
                                        }
                                        _ => None,
                                    };
                                } else {
                                    let total_now = prior_downloaded_bytes + seg_downloaded;
                                    s.downloaded_bytes = total_now;
                                    if let Some(gt) = grand_total_hint {
                                        let effective_total = gt.max(total_now);
                                        s.total_bytes = Some(effective_total);
                                        s.progress = Some(
                                            (total_now as f64 / effective_total.max(1) as f64)
                                                .clamp(0.0, 1.0),
                                        );
                                        s.eta_sec = if current_bps > 0 && effective_total >= total_now {
                                            Some((effective_total - total_now) as f64 / current_bps as f64)
                                        } else {
                                            None
                                        };
                                    } else {
                                        s.total_bytes = seg_total.map(|t| prior_downloaded_bytes + t);
                                        let seg_p = seg_total
                                            .filter(|&t| t > 0)
                                            .map(|t| (seg_downloaded as f64 / t as f64).clamp(0.0, 1.0))
                                            .unwrap_or(0.0);
                                        s.progress = Some(
                                            ((segment_index as f64) + seg_p) / (segment_count as f64),
                                        );
                                        s.eta_sec = match (seg_total, current_bps) {
                                            (Some(t), bps) if bps > 0 && t >= seg_downloaded => {
                                                Some((t - seg_downloaded) as f64 / bps as f64)
                                            }
                                            _ => None,
                                        };
                                    }
                                }
                            });
                        };

                        match stream_res {
                            Ok(()) => {
                                if let Err(e) = file.flush() {
                                    return Err(StreamAttemptError::HttpOrIo {
                                        message: format!("刷新下载文件失败: {e}"),
                                        keep_part: seg_resumable,
                                    });
                                }
                                return Ok(StreamSegmentOutcome {
                                    used_url: candidate_url.clone(),
                                    bytes_on_disk: seg_downloaded,
                                });
                            }
                            Err(StreamAttemptError::Cancelled) => {
                                return Err(StreamAttemptError::Cancelled);
                            }
                            Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                                last_error = message;
                                if !keep_part {
                                    let _ = fs::remove_file(part_path);
                                }
                                break;
                            }
                        }
                    }
                    Err(ureq::Error::Status(416, _)) if use_resume && single_url_retries == 0 => {
                        let _ = fs::remove_file(part_path);
                        use_resume = false;
                        single_url_retries += 1;
                        continue;
                    }
                    Err(ureq::Error::Status(code, _)) => {
                        last_error = format!("HTTP {code} 下载失败");
                        break;
                    }
                    Err(ureq::Error::Transport(t)) => {
                        last_error = format!("网络传输失败: {t}");
                        break;
                    }
                }
            }
        }

        Err(StreamAttemptError::HttpOrIo {
            message: last_error,
            keep_part: allow_resume_initial,
        })
    }

    fn execute_asset_task(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_paths: &[PathBuf],
        max_bytes: u64,
        source: String,
        namespace: Option<String>,
        mut manifest: Value,
        download_url: Option<String>,
        fallback_urls: Vec<String>,
        expected_sha256: Option<String>,
    ) {
        let asset_id = manifest
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let mut target_dir = assets_root_in(&self.config.base_dir).join(&source);
        if let Some(ref ns) = namespace {
            target_dir = target_dir.join(ns);
        }
        target_dir = target_dir.join(&asset_id);

        if let Some(url) = download_url.filter(|u| !u.trim().is_empty()) {
            let part_path = &part_paths[0];
            let outcome = match self.stream_urls_to_part(
                id,
                cancel_flag,
                part_path,
                &url,
                &fallback_urls,
                true,
                0,
                1,
                0,
                None,
                max_bytes,
                None,
            ) {
                Ok(out) => out,
                Err(StreamAttemptError::Cancelled) => {
                    self.mark_cancelled(id);
                    return;
                }
                Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                    self.mark_failed(id, message, !keep_part, part_paths);
                    return;
                }
            };

            self.update_task(id, true, |s| {
                s.status = DownloadStatus::Verifying;
                s.speed_bps = 0;
                s.eta_sec = None;
                s.downloaded_bytes = outcome.bytes_on_disk;
                s.total_bytes = Some(outcome.bytes_on_disk);
                s.progress = Some(1.0);
            });

            let actual_hash = match sha256_file_hex(part_path, cancel_flag) {
                Ok(h) => h,
                Err(err) if err == "DOWNLOAD_CANCELLED" => {
                    self.mark_cancelled(id);
                    return;
                }
                Err(err) => {
                    self.mark_failed(id, err, true, part_paths);
                    return;
                }
            };

            if let Some(expected) = expected_sha256.filter(|s| !s.trim().is_empty()) {
                if !actual_hash.eq_ignore_ascii_case(expected.trim()) {
                    self.mark_failed(
                        id,
                        format!("SHA-256 校验失败: 期望 {expected}, 实际 {actual_hash}"),
                        true,
                        part_paths,
                    );
                    return;
                }
            }

            if let Err(e) = fs::create_dir_all(&target_dir) {
                self.mark_failed(
                    id,
                    format!("创建资产安装目录失败: {e}"),
                    false,
                    part_paths,
                );
                return;
            }

            let url_no_q = outcome.used_url.split('?').next().unwrap_or("");
            let is_zip = url_no_q.to_ascii_lowercase().ends_with(".zip")
                || starts_with_zip_magic(part_path);

            if is_zip {
                self.update_task(id, true, |s| {
                    s.status = DownloadStatus::Extracting;
                });
                if let Err(err) = extract_zip_file_to_dir(
                    part_path,
                    &target_dir,
                    None,
                    256 * 1024 * 1024,
                    cancel_flag,
                ) {
                    if err == "DOWNLOAD_CANCELLED" {
                        self.mark_cancelled(id);
                    } else {
                        self.mark_failed(id, err, true, part_paths);
                    }
                    return;
                }
                let _ = fs::remove_file(part_path);
            } else {
                let entry_name = manifest
                    .get("entry")
                    .and_then(|v| v.as_str())
                    .filter(|s| is_safe_segment(s))
                    .unwrap_or("payload.bin");
                if let Err(err) = move_or_copy_file(part_path, &target_dir.join(entry_name)) {
                    self.mark_failed(id, err, false, part_paths);
                    return;
                }
            }

            let origin_file = PathBuf::from(format!("{}.origin", part_path.display()));
            let _ = fs::remove_file(origin_file);

            if let Some(obj) = manifest.as_object_mut() {
                obj.insert("sha256".to_string(), json!(actual_hash));
            }
        } else if let Err(e) = fs::create_dir_all(&target_dir) {
            self.mark_failed(
                id,
                format!("创建资产安装目录失败: {e}"),
                false,
                part_paths,
            );
            return;
        }

        let pretty = match serde_json::to_string_pretty(&manifest) {
            Ok(p) => p,
            Err(e) => {
                self.mark_failed(id, e.to_string(), false, part_paths);
                return;
            }
        };
        if let Err(e) = fs::write(target_dir.join("asset.json"), format!("{pretty}\n")) {
            self.mark_failed(id, format!("写入 asset.json 失败: {e}"), false, part_paths);
            return;
        }

        let uri = match &namespace {
            Some(ns) => format!("asset://{source}/{ns}/{asset_id}"),
            None => format!("asset://{source}/{asset_id}"),
        };
        let installed_asset = InstalledDiskAsset {
            source,
            namespace,
            uri: uri.clone(),
            local_path: target_dir.to_string_lossy().to_string(),
            manifest,
        };
        let installed_json = serde_json::to_value(&installed_asset).ok();

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.dest_path = Some(installed_asset.local_path.clone());
            s.completed_at_ms = Some(now_ms());
            s.meta = Some(json!({
                "assetUri": uri,
                "installedAsset": installed_json,
            }));
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn execute_app_update_task(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_paths: &[PathBuf],
        max_bytes: u64,
        version: String,
        url: String,
        fallback_urls: Vec<String>,
        expected_sha256: Option<String>,
        file_name: String,
    ) {
        let part_path = &part_paths[0];
        let outcome = match self.stream_urls_to_part(
            id,
            cancel_flag,
            part_path,
            &url,
            &fallback_urls,
            true,
            0,
            1,
            0,
            None,
            max_bytes,
            None,
        ) {
            Ok(out) => out,
            Err(StreamAttemptError::Cancelled) => {
                self.mark_cancelled(id);
                return;
            }
            Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                self.mark_failed(id, message, !keep_part, part_paths);
                return;
            }
        };

        let mut verified_sha = None;
        if let Some(expected) = expected_sha256.filter(|s| !s.trim().is_empty()) {
            self.update_task(id, true, |s| {
                s.status = DownloadStatus::Verifying;
                s.speed_bps = 0;
                s.eta_sec = None;
                s.downloaded_bytes = outcome.bytes_on_disk;
                s.total_bytes = Some(outcome.bytes_on_disk);
                s.progress = Some(1.0);
            });
            let actual = match sha256_file_hex(part_path, cancel_flag) {
                Ok(h) => h,
                Err(err) if err == "DOWNLOAD_CANCELLED" => {
                    self.mark_cancelled(id);
                    return;
                }
                Err(err) => {
                    self.mark_failed(id, err, true, part_paths);
                    return;
                }
            };
            if !actual.eq_ignore_ascii_case(expected.trim()) {
                self.mark_failed(
                    id,
                    format!("安装包 SHA-256 校验失败: 期望 {expected}, 实际 {actual}"),
                    true,
                    part_paths,
                );
                return;
            }
            verified_sha = Some(actual);
        }

        let dest_path = self.config.updates_dir.join(&file_name);
        if let Err(e) = move_or_copy_file(part_path, &dest_path) {
            self.mark_failed(id, e, false, part_paths);
            return;
        }
        let origin_file = PathBuf::from(format!("{}.origin", part_path.display()));
        let _ = fs::remove_file(origin_file);

        let dest_str = dest_path.to_string_lossy().to_string();
        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.downloaded_bytes = outcome.bytes_on_disk;
            s.total_bytes = Some(outcome.bytes_on_disk);
            s.dest_path = Some(dest_str.clone());
            s.open_path = Some(dest_str.clone());
            if let Some(sha) = verified_sha {
                s.sha256 = Some(sha);
            }
            s.completed_at_ms = Some(now_ms());
            s.meta = Some(json!({
                "version": version,
                "usedUrl": outcome.used_url,
            }));
        });
    }

    fn execute_ffmpeg_task(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_paths: &[PathBuf],
        max_bytes: u64,
        archives: Vec<ArchiveSourceSpec>,
        verify_with_probe: bool,
    ) {
        let count = archives.len().max(1);
        let mut prior_bytes = 0u64;
        let mut extracted_all = Vec::new();
        let mut used_urls = Vec::new();

        for (idx, archive) in archives.iter().enumerate() {
            if cancel_flag.load(Ordering::Relaxed) {
                self.mark_cancelled(id);
                return;
            }
            let part_path = &part_paths[idx];
            let subtitle = if count > 1 {
                Some(format!("{} ({}/{})", archive.label, idx + 1, count))
            } else {
                Some(archive.label.clone())
            };
            let outcome = match self.stream_urls_to_part(
                id,
                cancel_flag,
                part_path,
                &archive.url,
                &archive.fallback_urls,
                false,
                idx,
                count,
                prior_bytes,
                None,
                max_bytes,
                subtitle,
            ) {
                Ok(out) => out,
                Err(StreamAttemptError::Cancelled) => {
                    self.mark_cancelled(id);
                    return;
                }
                Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                    self.mark_failed(id, message, !keep_part, part_paths);
                    return;
                }
            };
            prior_bytes = prior_bytes.saturating_add(outcome.bytes_on_disk);
            used_urls.push(outcome.used_url);
        }

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Extracting;
            s.speed_bps = 0;
            s.eta_sec = None;
            s.downloaded_bytes = prior_bytes;
            s.total_bytes = Some(prior_bytes);
            s.progress = Some(0.95);
        });

        for (idx, archive) in archives.iter().enumerate() {
            let part_path = &part_paths[idx];
            let filter_refs: Option<Vec<&str>> = archive
                .only_filenames
                .as_ref()
                .map(|list| list.iter().map(|s| s.as_str()).collect());
            match extract_zip_file_to_dir(
                part_path,
                &self.config.bin_dir,
                filter_refs.as_deref(),
                350 * 1024 * 1024,
                cancel_flag,
            ) {
                Ok(paths) => extracted_all.extend(paths),
                Err(err) if err == "DOWNLOAD_CANCELLED" => {
                    self.mark_cancelled(id);
                    return;
                }
                Err(err) => {
                    self.mark_failed(id, err, true, part_paths);
                    return;
                }
            }
            let _ = fs::remove_file(part_path);
        }

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for p in &extracted_all {
                if let Ok(meta) = fs::metadata(p) {
                    let mut perms = meta.permissions();
                    perms.set_mode(0o755);
                    let _ = fs::set_permissions(p, perms);
                }
            }
        }

        let _ = fs::remove_dir_all(self.config.staging_dir(id));

        let mut meta_val = json!({
            "binDir": self.config.bin_dir.to_string_lossy().to_string(),
            "extractedFiles": extracted_all
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect::<Vec<_>>(),
            "usedUrls": used_urls,
        });

        if verify_with_probe {
            self.update_task(id, true, |s| {
                s.status = DownloadStatus::Verifying;
            });
            ffmpeg::clear_ffmpeg_cache();
            let caps = ffmpeg::probe_ffmpeg_sync(Some(true));
            if !caps.available {
                self.mark_failed(
                    id,
                    "FFmpeg 解压完成但未能通过可执行自检，请重试或改用手动命令安装".to_string(),
                    false,
                    part_paths,
                );
                return;
            }
            if let Some(obj) = meta_val.as_object_mut() {
                if let Ok(caps_json) = serde_json::to_value(&caps) {
                    obj.insert("ffmpeg".to_string(), caps_json);
                }
            }
        }

        let dest_str = self.config.bin_dir.to_string_lossy().to_string();
        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.dest_path = Some(dest_str);
            s.completed_at_ms = Some(now_ms());
            s.meta = Some(meta_val);
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn execute_generic_file_task(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_paths: &[PathBuf],
        max_bytes: u64,
        url: String,
        fallback_urls: Vec<String>,
        dest_dir: PathBuf,
        file_name: String,
        expected_sha256: Option<String>,
        extract_zip: bool,
    ) {
        let part_path = &part_paths[0];
        let outcome = match self.stream_urls_to_part(
            id,
            cancel_flag,
            part_path,
            &url,
            &fallback_urls,
            true,
            0,
            1,
            0,
            None,
            max_bytes,
            None,
        ) {
            Ok(out) => out,
            Err(StreamAttemptError::Cancelled) => {
                self.mark_cancelled(id);
                return;
            }
            Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                self.mark_failed(id, message, !keep_part, part_paths);
                return;
            }
        };

        let mut verified_sha = None;
        if let Some(expected) = expected_sha256.filter(|s| !s.trim().is_empty()) {
            self.update_task(id, true, |s| {
                s.status = DownloadStatus::Verifying;
                s.speed_bps = 0;
                s.eta_sec = None;
                s.downloaded_bytes = outcome.bytes_on_disk;
                s.total_bytes = Some(outcome.bytes_on_disk);
                s.progress = Some(1.0);
            });
            let actual = match sha256_file_hex(part_path, cancel_flag) {
                Ok(h) => h,
                Err(err) if err == "DOWNLOAD_CANCELLED" => {
                    self.mark_cancelled(id);
                    return;
                }
                Err(err) => {
                    self.mark_failed(id, err, true, part_paths);
                    return;
                }
            };
            if !actual.eq_ignore_ascii_case(expected.trim()) {
                self.mark_failed(
                    id,
                    format!("SHA-256 校验失败: 期望 {expected}, 实际 {actual}"),
                    true,
                    part_paths,
                );
                return;
            }
            verified_sha = Some(actual);
        }

        let (dest_str, open_str) = if extract_zip {
            self.update_task(id, true, |s| {
                s.status = DownloadStatus::Extracting;
            });
            if let Err(err) = extract_zip_file_to_dir(
                part_path,
                &dest_dir,
                None,
                256 * 1024 * 1024,
                cancel_flag,
            ) {
                if err == "DOWNLOAD_CANCELLED" {
                    self.mark_cancelled(id);
                } else {
                    self.mark_failed(id, err, true, part_paths);
                }
                return;
            }
            let _ = fs::remove_file(part_path);
            (dest_dir.to_string_lossy().to_string(), None)
        } else {
            let final_path = dest_dir.join(&file_name);
            if let Err(err) = move_or_copy_file(part_path, &final_path) {
                self.mark_failed(id, err, false, part_paths);
                return;
            }
            let p_str = final_path.to_string_lossy().to_string();
            (p_str.clone(), Some(p_str))
        };

        let origin_file = PathBuf::from(format!("{}.origin", part_path.display()));
        let _ = fs::remove_file(origin_file);

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.downloaded_bytes = outcome.bytes_on_disk;
            s.total_bytes = Some(outcome.bytes_on_disk);
            s.dest_path = Some(dest_str);
            s.open_path = open_str;
            if let Some(sha) = verified_sha {
                s.sha256 = Some(sha);
            }
            s.completed_at_ms = Some(now_ms());
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn execute_plugin_task(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_paths: &[PathBuf],
        max_bytes: u64,
        plugin_id: String,
        version: String,
        archive_format: String,
        url: String,
        fallback_urls: Vec<String>,
        expected_sha256: String,
        manifest: Value,
        source: String,
        trust_level: String,
    ) {
        let part_path = &part_paths[0];
        let outcome = match self.stream_urls_to_part(
            id,
            cancel_flag,
            part_path,
            &url,
            &fallback_urls,
            true,
            0,
            1,
            0,
            None,
            max_bytes,
            None,
        ) {
            Ok(out) => out,
            Err(StreamAttemptError::Cancelled) => {
                self.mark_cancelled(id);
                return;
            }
            Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                self.mark_failed(id, message, !keep_part, part_paths);
                return;
            }
        };

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Verifying;
            s.speed_bps = 0;
            s.eta_sec = None;
            s.downloaded_bytes = outcome.bytes_on_disk;
            s.total_bytes = Some(outcome.bytes_on_disk);
            s.progress = Some(1.0);
        });

        let actual_sha = match sha256_file_hex(part_path, cancel_flag) {
            Ok(h) => h,
            Err(err) if err == "DOWNLOAD_CANCELLED" => {
                self.mark_cancelled(id);
                return;
            }
            Err(err) => {
                self.mark_failed(id, err, true, part_paths);
                return;
            }
        };

        if !actual_sha.eq_ignore_ascii_case(expected_sha256.trim()) {
            self.mark_failed(
                id,
                format!(
                    "插件包 SHA-256 校验失败: 期望 {}, 实际 {}",
                    expected_sha256.trim(),
                    actual_sha
                ),
                true,
                part_paths,
            );
            return;
        }

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Extracting;
        });

        let installed = match install_plugin_archive_into_dir_in(
            &self.config.base_dir,
            &plugin_id,
            &version,
            part_path,
            &archive_format,
            &actual_sha,
            &manifest,
            &source,
            &trust_level,
            cancel_flag,
        ) {
            Ok(inst) => inst,
            Err(err) if err == "DOWNLOAD_CANCELLED" => {
                self.mark_cancelled(id);
                return;
            }
            Err(err) => {
                self.mark_failed(id, err, true, part_paths);
                return;
            }
        };

        let _ = fs::remove_file(part_path);
        let origin_file = PathBuf::from(format!("{}.origin", part_path.display()));
        let _ = fs::remove_file(origin_file);

        let dest_dir = plugins_root_in(&self.config.base_dir)
            .join(&plugin_id)
            .to_string_lossy()
            .to_string();

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.downloaded_bytes = outcome.bytes_on_disk;
            s.total_bytes = Some(outcome.bytes_on_disk);
            s.dest_path = Some(dest_dir);
            s.open_path = Some(installed.entrypoint_path.clone());
            s.sha256 = Some(actual_sha);
            s.meta = Some(json!({
                "pluginId": plugin_id,
                "version": version,
                "installed": installed,
            }));
            s.completed_at_ms = Some(now_ms());
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn execute_model_bundle_task(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_paths: &[PathBuf],
        max_bytes: u64,
        model_id: String,
        category: String,
        dest_dir: PathBuf,
        files: Vec<ModelFileSpec>,
        manifest_meta: Value,
    ) {
        let count = files.len().max(1);
        let grand_total_hint: Option<u64> = if files.iter().all(|f| f.size_hint.unwrap_or(0) > 0) {
            Some(files.iter().map(|f| f.size_hint.unwrap_or(0)).sum())
        } else {
            None
        };
        let mut prior_bytes = 0u64;
        let mut installed_records = Vec::new();

        if let Err(e) = fs::create_dir_all(&dest_dir) {
            self.mark_failed(
                id,
                format!("创建模型存储目录失败: {e}"),
                false,
                part_paths,
            );
            return;
        }

        for (idx, file) in files.iter().enumerate() {
            if cancel_flag.load(Ordering::Relaxed) {
                self.mark_cancelled(id);
                return;
            }

            let name_lc = file.file_name.to_ascii_lowercase();
            let is_tar_bz2 = name_lc.ends_with(".tar.bz2");
            let is_tar_gz = name_lc.ends_with(".tar.gz") || name_lc.ends_with(".tgz");
            let is_zip = name_lc.ends_with(".zip");
            let is_archive = is_tar_bz2 || is_tar_gz || is_zip;

            let final_path = dest_dir.join(&file.file_name);
            let mut already_valid = false;
            if is_archive {
                if dest_dir.join("model.json").is_file() {
                    already_valid = true;
                }
            } else if final_path.is_file() {
                if let Some(ref exp) = file.expected_sha256.as_deref().filter(|s| !s.trim().is_empty()) {
                    if let Ok(actual) = sha256_file_hex(&final_path, cancel_flag) {
                        if actual.eq_ignore_ascii_case(exp.trim()) {
                            already_valid = true;
                        } else {
                            let _ = fs::remove_file(&final_path);
                        }
                    }
                } else if let Ok(meta) = fs::metadata(&final_path) {
                    let len = meta.len();
                    if let Some(expected_sz) = file.size_hint.filter(|&s| s > 0) {
                        if len == expected_sz {
                            already_valid = true;
                        }
                    } else if len > 0 {
                        already_valid = true;
                    }
                }
            }

            if already_valid {
                let sz = if is_archive {
                    file.size_hint.unwrap_or(0)
                } else {
                    fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0)
                };
                prior_bytes = prior_bytes.saturating_add(sz);
                self.update_task(id, true, |s| {
                    s.downloaded_bytes = prior_bytes;
                    if let Some(gt) = grand_total_hint {
                        s.total_bytes = Some(gt.max(prior_bytes));
                        s.progress = Some((prior_bytes as f64 / gt.max(1) as f64).clamp(0.0, 1.0));
                    }
                });
                installed_records.push(json!({
                    "label": file.label,
                    "fileName": file.file_name,
                    "sizeBytes": sz,
                    "sha256": file.expected_sha256,
                }));
                continue;
            }

            let part_path = &part_paths[idx];
            let origin_file = PathBuf::from(format!("{}.origin", part_path.display()));
            if let Ok(prev_origin) = fs::read_to_string(&origin_file) {
                if prev_origin.trim() != file.url {
                    let _ = fs::remove_file(part_path);
                }
            }
            if let Some(parent) = origin_file.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::write(&origin_file, &file.url);

            let subtitle = if count > 1 {
                Some(format!("{} ({}/{})", file.label, idx + 1, count))
            } else {
                Some(file.label.clone())
            };

            let outcome = match self.stream_urls_to_part(
                id,
                cancel_flag,
                part_path,
                &file.url,
                &file.fallback_urls,
                true,
                idx,
                count,
                prior_bytes,
                grand_total_hint,
                max_bytes,
                subtitle,
            ) {
                Ok(out) => out,
                Err(StreamAttemptError::Cancelled) => {
                    self.mark_cancelled(id);
                    return;
                }
                Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                    self.mark_failed(id, message, !keep_part, &[part_path.clone()]);
                    return;
                }
            };

            let mut verified_sha = None;
            if let Some(expected) = file.expected_sha256.as_deref().filter(|s| !s.trim().is_empty())
            {
                self.update_task(id, true, |s| {
                    s.status = DownloadStatus::Verifying;
                    s.speed_bps = 0;
                    s.eta_sec = None;
                });
                let actual = match sha256_file_hex(part_path, cancel_flag) {
                    Ok(h) => h,
                    Err(err) if err == "DOWNLOAD_CANCELLED" => {
                        self.mark_cancelled(id);
                        return;
                    }
                    Err(err) => {
                        self.mark_failed(id, err, true, &[part_path.clone()]);
                        return;
                    }
                };
                if !actual.eq_ignore_ascii_case(expected.trim()) {
                    self.mark_failed(
                        id,
                        format!(
                            "模型文件 {} SHA-256 校验失败: 期望 {}, 实际 {}",
                            file.file_name, expected, actual
                        ),
                        true,
                        &[part_path.clone()],
                    );
                    return;
                }
                verified_sha = Some(actual);
            }

            if is_archive {
                self.update_task(id, true, |s| {
                    s.status = DownloadStatus::Extracting;
                    s.speed_bps = 0;
                    s.eta_sec = None;
                    s.progress = Some(0.95);
                });
                let extract_stage = dest_dir.with_extension("extracting");
                let _ = fs::remove_dir_all(&extract_stage);
                let extract_res = if is_tar_bz2 || starts_with_bzip2_magic(part_path) {
                    extract_tar_bz2_file_to_dir(
                        part_path,
                        &extract_stage,
                        2 * 1024 * 1024 * 1024,
                        cancel_flag,
                    )
                } else if is_tar_gz || starts_with_gzip_magic(part_path) {
                    extract_tar_gz_file_to_dir(
                        part_path,
                        &extract_stage,
                        2 * 1024 * 1024 * 1024,
                        cancel_flag,
                    )
                } else {
                    extract_zip_archive_preserving_paths(
                        part_path,
                        &extract_stage,
                        2 * 1024 * 1024 * 1024,
                        cancel_flag,
                    )
                };
                if let Err(err) = extract_res {
                    let _ = fs::remove_dir_all(&extract_stage);
                    if err == "DOWNLOAD_CANCELLED" {
                        self.mark_cancelled(id);
                    } else {
                        self.mark_failed(id, err, true, &[part_path.clone()]);
                    }
                    return;
                }
                let _ = fs::remove_dir_all(&dest_dir);
                if let Some(parent) = dest_dir.parent() {
                    let _ = fs::create_dir_all(parent);
                }
                if let Err(e) = fs::rename(&extract_stage, &dest_dir) {
                    let _ = fs::remove_dir_all(&extract_stage);
                    self.mark_failed(
                        id,
                        format!("部署模型归档目录失败: {e}"),
                        false,
                        &[part_path.clone()],
                    );
                    return;
                }
                let _ = fs::remove_file(part_path);
            } else if let Err(err) = move_or_copy_file(part_path, &final_path) {
                self.mark_failed(id, err, false, &[part_path.clone()]);
                return;
            }
            let _ = fs::remove_file(&origin_file);
            prior_bytes = prior_bytes.saturating_add(outcome.bytes_on_disk);

            installed_records.push(json!({
                "label": file.label,
                "fileName": file.file_name,
                "sizeBytes": outcome.bytes_on_disk,
                "sha256": verified_sha,
                "usedUrl": outcome.used_url,
            }));
        }

        let manifest_doc = json!({
            "modelId": model_id,
            "category": category,
            "installedAtMs": now_ms(),
            "files": installed_records,
            "meta": manifest_meta,
        });
        if let Ok(pretty) = serde_json::to_string_pretty(&manifest_doc) {
            if let Err(e) = fs::write(dest_dir.join("model.json"), format!("{pretty}\n")) {
                self.mark_failed(id, format!("写入 model.json 失败: {e}"), false, part_paths);
                return;
            }
        }

        let dest_str = dest_dir.to_string_lossy().to_string();
        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.downloaded_bytes = prior_bytes;
            s.total_bytes = Some(prior_bytes);
            s.dest_path = Some(dest_str);
            s.completed_at_ms = Some(now_ms());
            s.meta = Some(json!({
                "modelId": model_id,
                "category": category,
            }));
        });
    }

    #[allow(clippy::too_many_arguments)]
    fn execute_local_ai_runtime_task(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        part_paths: &[PathBuf],
        max_bytes: u64,
        runtime_id: String,
        github_repo: String,
        explicit_url: Option<String>,
        dest_dir: PathBuf,
        expected_binaries: Vec<String>,
    ) {
        if cancel_flag.load(Ordering::Relaxed) {
            self.mark_cancelled(id);
            return;
        }

        let (version_tag, download_url, asset_name, size_hint): (String, String, String, Option<u64>) =
            if let Some(url) = explicit_url.filter(|u| !u.trim().is_empty()) {
                let inferred = infer_filename_from_url(&url, "runtime.zip");
                ("custom".to_string(), url, inferred, None)
            } else {
                self.update_task(id, true, |s| {
                    s.subtitle = Some(format!("正在从 GitHub 检索 {runtime_id} 最新发行版..."));
                });
                let api_url =
                    format!("https://api.github.com/repos/{github_repo}/releases?per_page=15");
                let agent = ureq::AgentBuilder::new()
                    .timeout_connect(Duration::from_secs(15))
                    .timeout_read(Duration::from_secs(20))
                    .build();
                let resp_res = agent
                    .get(&api_url)
                    .set("User-Agent", "pie-aicut")
                    .set("Accept", "application/vnd.github+json")
                    .call();

                match resp_res {
                    Ok(resp) => {
                        let json_text = match resp.into_string() {
                            Ok(t) => t,
                            Err(e) => {
                                self.mark_failed(
                                    id,
                                    format!("读取 GitHub Release 响应失败: {e}"),
                                    false,
                                    part_paths,
                                );
                                return;
                            }
                        };
                        let json_val: Value = match serde_json::from_str(&json_text) {
                            Ok(v) => v,
                            Err(e) => {
                                self.mark_failed(
                                    id,
                                    format!("解析 GitHub Release 元数据失败: {e}"),
                                    false,
                                    part_paths,
                                );
                                return;
                            }
                        };
                        let releases_list: Vec<Value> = if let Some(arr) = json_val.as_array() {
                            arr.clone()
                        } else if json_val.is_object() {
                            vec![json_val]
                        } else {
                            Vec::new()
                        };
                        let latest_tag = releases_list
                            .first()
                            .and_then(|r| r.get("tag_name"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("latest")
                            .to_string();
                        match pick_github_release_from_list(
                            &releases_list,
                            &runtime_id,
                            std::env::consts::OS,
                            std::env::consts::ARCH,
                        ) {
                            Some((tag, url, name, sz)) => (tag, url, name, sz),
                            None if cfg!(target_os = "macos") && runtime_id == "whisper-cpp" => {
                                self.install_whisper_cpp_via_brew(
                                    id,
                                    cancel_flag,
                                    &dest_dir,
                                    part_paths,
                                );
                                return;
                            }
                            None => {
                                self.mark_failed(
                                    id,
                                    format!(
                                        "GitHub 最近发行版 ({latest_tag} 等) 中未找到适配当前系统 ({}-{}) 的 {runtime_id} 安装包",
                                        std::env::consts::OS,
                                        std::env::consts::ARCH
                                    ),
                                    false,
                                    part_paths,
                                );
                                return;
                            }
                        }
                    }
                    Err(e) if cfg!(target_os = "macos") && runtime_id == "whisper-cpp" => {
                        let _ = e;
                        self.install_whisper_cpp_via_brew(
                            id,
                            cancel_flag,
                            &dest_dir,
                            part_paths,
                        );
                        return;
                    }
                    Err(e) => {
                        self.mark_failed(
                            id,
                            format!("获取 {runtime_id} 版本信息失败: {e}"),
                            false,
                            part_paths,
                        );
                        return;
                    }
                }
            };

        let part_path = &part_paths[0];
        let origin_file = PathBuf::from(format!("{}.origin", part_path.display()));
        if let Ok(prev_origin) = fs::read_to_string(&origin_file) {
            if prev_origin.trim() != download_url {
                let _ = fs::remove_file(part_path);
            }
        }
        if let Some(parent) = origin_file.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(&origin_file, &download_url);

        self.update_task(id, true, |s| {
            s.url = download_url.clone();
            s.active_url = download_url.clone();
            s.subtitle = Some(format!("{version_tag} · {asset_name}"));
            if s.total_bytes.is_none() {
                s.total_bytes = size_hint;
            }
        });

        let outcome = match self.stream_urls_to_part(
            id,
            cancel_flag,
            part_path,
            &download_url,
            &[],
            true,
            0,
            1,
            0,
            size_hint,
            max_bytes,
            None,
        ) {
            Ok(out) => out,
            Err(StreamAttemptError::Cancelled) => {
                self.mark_cancelled(id);
                return;
            }
            Err(StreamAttemptError::HttpOrIo { message, keep_part }) => {
                self.mark_failed(id, message, !keep_part, part_paths);
                return;
            }
        };

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Extracting;
            s.speed_bps = 0;
            s.eta_sec = None;
            s.progress = Some(0.95);
        });

        let extract_stage = dest_dir.with_extension("extracting");
        let _ = fs::remove_dir_all(&extract_stage);
        let name_lc = asset_name.to_ascii_lowercase();
        let is_tar_bz2 = name_lc.ends_with(".tar.bz2") || starts_with_bzip2_magic(part_path);
        let is_tar_gz = name_lc.ends_with(".tar.gz")
            || name_lc.ends_with(".tgz")
            || starts_with_gzip_magic(part_path);

        let extract_res = if is_tar_bz2 {
            extract_tar_bz2_file_to_dir(
                part_path,
                &extract_stage,
                1024 * 1024 * 1024,
                cancel_flag,
            )
        } else if is_tar_gz {
            extract_tar_gz_file_to_dir(part_path, &extract_stage, 1024 * 1024 * 1024, cancel_flag)
        } else {
            extract_zip_archive_preserving_paths(
                part_path,
                &extract_stage,
                1024 * 1024 * 1024,
                cancel_flag,
            )
        };
        if let Err(err) = extract_res {
            let _ = fs::remove_dir_all(&extract_stage);
            if err == "DOWNLOAD_CANCELLED" {
                self.mark_cancelled(id);
            } else {
                self.mark_failed(id, err, true, part_paths);
            }
            return;
        }

        let _ = fs::remove_dir_all(&dest_dir);
        if let Some(parent) = dest_dir.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Err(e) = fs::rename(&extract_stage, &dest_dir) {
            let _ = fs::remove_dir_all(&extract_stage);
            self.mark_failed(id, format!("部署运行时目录失败: {e}"), false, part_paths);
            return;
        }

        let _ = fs::remove_file(part_path);
        let _ = fs::remove_file(&origin_file);

        #[cfg(target_os = "macos")]
        {
            let _ = Command::new("xattr")
                .args(["-rd", "com.apple.quarantine"])
                .arg(&dest_dir)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }

        let Some(binary_path) = find_file_recursive(&dest_dir, &expected_binaries, 4) else {
            self.mark_failed(
                id,
                format!("归档解压成功但未找到可执行文件 ({})", expected_binaries.join("/")),
                false,
                part_paths,
            );
            return;
        };

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = fs::metadata(&binary_path) {
                let mut perms = meta.permissions();
                perms.set_mode(0o755);
                let _ = fs::set_permissions(&binary_path, perms);
            }
        }

        let bin_str = binary_path.to_string_lossy().to_string();
        let dest_str = dest_dir.to_string_lossy().to_string();
        let runtime_meta = json!({
            "runtimeId": runtime_id,
            "version": version_tag,
            "binaryPath": bin_str,
            "installedAtMs": now_ms(),
        });
        if let Ok(pretty) = serde_json::to_string_pretty(&runtime_meta) {
            let _ = fs::write(dest_dir.join("runtime.json"), format!("{pretty}\n"));
        }

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.downloaded_bytes = outcome.bytes_on_disk;
            s.total_bytes = Some(outcome.bytes_on_disk);
            s.dest_path = Some(dest_str);
            s.open_path = Some(bin_str);
            s.completed_at_ms = Some(now_ms());
            s.meta = Some(runtime_meta);
        });
    }

    fn install_whisper_cpp_via_brew(
        &self,
        id: &str,
        cancel_flag: &AtomicBool,
        dest_dir: &Path,
        part_paths: &[PathBuf],
    ) {
        let brew_bin = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew", "brew"]
            .into_iter()
            .find(|cand| {
                if cand.contains('/') {
                    Path::new(cand).is_file()
                } else {
                    Command::new(cand)
                        .arg("--version")
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status()
                        .map(|s| s.success())
                        .unwrap_or(false)
                }
            });

        let Some(brew) = brew_bin else {
            self.mark_failed(
                id,
                "whisper.cpp 官方未提供 macOS 独立压缩包；请先安装 Homebrew，或在终端执行 `brew install whisper-cpp` 后刷新状态".to_string(),
                false,
                part_paths,
            );
            return;
        };

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Downloading;
            s.subtitle = Some("Homebrew: brew install whisper-cpp".to_string());
        });

        let mut child = match Command::new(brew)
            .args(["install", "whisper-cpp"])
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
        {
            Ok(c) => c,
            Err(e) => {
                self.mark_failed(id, format!("启动 brew install 失败: {e}"), false, part_paths);
                return;
            }
        };

        loop {
            if cancel_flag.load(Ordering::Relaxed) {
                let _ = child.kill();
                let _ = child.wait();
                self.mark_cancelled(id);
                return;
            }
            match child.try_wait() {
                Ok(Some(status)) => {
                    if !status.success() {
                        let mut err_txt = String::new();
                        if let Some(mut stderr) = child.stderr.take() {
                            let _ = stderr.read_to_string(&mut err_txt);
                        }
                        let brief = err_txt.lines().last().unwrap_or("brew install whisper-cpp 失败");
                        self.mark_failed(id, brief.to_string(), false, part_paths);
                        return;
                    }
                    break;
                }
                Ok(None) => thread::sleep(Duration::from_millis(250)),
                Err(e) => {
                    self.mark_failed(id, format!("等待 brew 进程失败: {e}"), false, part_paths);
                    return;
                }
            }
        }

        let mut found_bin: Option<PathBuf> = None;
        if let Ok(out) = Command::new(brew).args(["--prefix", "whisper-cpp"]).output() {
            if out.status.success() {
                let prefix = PathBuf::from(String::from_utf8_lossy(&out.stdout).trim());
                for name in ["whisper-cli", "whisper-cpp", "main"] {
                    let p = prefix.join("bin").join(name);
                    if p.is_file() {
                        found_bin = Some(p);
                        break;
                    }
                }
            }
        }
        if found_bin.is_none() {
            for cand in [
                "/opt/homebrew/bin/whisper-cli",
                "/usr/local/bin/whisper-cli",
                "/opt/homebrew/bin/whisper-cpp",
            ] {
                let p = PathBuf::from(cand);
                if p.is_file() {
                    found_bin = Some(p);
                    break;
                }
            }
        }

        let Some(bin_path) = found_bin else {
            self.mark_failed(
                id,
                "brew install whisper-cpp 完成，但未找到 whisper-cli 可执行文件".to_string(),
                false,
                part_paths,
            );
            return;
        };

        let _ = fs::create_dir_all(dest_dir);
        let bin_str = bin_path.to_string_lossy().to_string();
        let runtime_meta = json!({
            "runtimeId": "whisper-cpp",
            "version": "homebrew",
            "binaryPath": bin_str,
            "installedVia": "homebrew",
            "installedAtMs": now_ms(),
        });
        if let Ok(pretty) = serde_json::to_string_pretty(&runtime_meta) {
            let _ = fs::write(dest_dir.join("runtime.json"), format!("{pretty}\n"));
        }

        self.update_task(id, true, |s| {
            s.status = DownloadStatus::Completed;
            s.progress = Some(1.0);
            s.speed_bps = 0;
            s.eta_sec = None;
            s.dest_path = Some(dest_dir.to_string_lossy().to_string());
            s.open_path = Some(bin_str);
            s.completed_at_ms = Some(now_ms());
            s.meta = Some(runtime_meta);
        });
    }

    pub fn enqueue_asset(
        self: &Arc<Self>,
        source: String,
        namespace: Option<String>,
        manifest: Value,
        download_url: Option<String>,
        fallback_urls: Vec<String>,
        expected_sha256: Option<String>,
        size_hint: Option<u64>,
    ) -> Result<DownloadTaskSnapshot, String> {
        if source != "official" && source != "community" {
            return Err(format!(
                "安装目标来源仅支持 official 或 community，收到: {source}"
            ));
        }
        let id = manifest
            .get("id")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "manifest 缺少 id".to_string())?
            .to_string();
        if !is_safe_segment(&id) {
            return Err(format!("非法的资产 ID: {id}"));
        }
        if let Some(ref ns) = namespace {
            if !is_safe_segment(ns) {
                return Err(format!("非法的命名空间: {ns}"));
            }
        }

        let uri = match &namespace {
            Some(ns) => format!("asset://{source}/{ns}/{id}"),
            None => format!("asset://{source}/{id}"),
        };
        let title = manifest
            .get("name")
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(&id)
            .to_string();
        let subtitle = manifest
            .get("kind")
            .and_then(|v| v.as_str())
            .map(|k| format!("{k} · {uri}"));

        let (primary_url, clean_fallbacks) = match download_url.as_deref().map(str::trim) {
            Some(u) if !u.is_empty() => sanitize_urls(u, &fallback_urls)?,
            _ => (String::new(), Vec::new()),
        };

        let manifest_size = manifest.get("sizeBytes").and_then(|v| v.as_u64());
        let total_hint = size_hint.or(manifest_size).filter(|&s| s > 0);
        let manifest_sha = manifest
            .get("sha256")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let sha = expected_sha256
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or(manifest_sha);

        let key_hash = sha256_hex(uri.as_bytes());
        let part_path = self.config.parts_dir().join(format!("{key_hash}.part"));

        let has_remote = !primary_url.is_empty();
        let spec = DownloadJobSpec::Asset {
            source,
            namespace,
            manifest,
            download_url: if has_remote {
                Some(primary_url.clone())
            } else {
                None
            },
            fallback_urls: clean_fallbacks.clone(),
            expected_sha256: sha.clone(),
        };

        Ok(self.enqueue_or_dedup(
            uri,
            DownloadKind::Asset,
            title,
            subtitle,
            primary_url,
            clean_fallbacks,
            total_hint,
            sha,
            has_remote,
            vec![part_path],
            spec,
        ))
    }

    pub fn enqueue_app_update(
        self: &Arc<Self>,
        version: String,
        title: Option<String>,
        url: String,
        fallback_urls: Vec<String>,
        expected_sha256: Option<String>,
        file_size: Option<u64>,
        file_name: Option<String>,
    ) -> Result<DownloadTaskSnapshot, String> {
        let clean_ver = version.trim().to_string();
        if clean_ver.is_empty() {
            return Err("更新版本号不能为空".to_string());
        }
        let (primary_url, clean_fallbacks) = sanitize_urls(&url, &fallback_urls)?;
        let default_name = format!(
            "Pie-AICut-v{}-installer",
            sanitize_filename(&clean_ver, "latest")
        );
        let resolved_name = file_name
            .map(|n| sanitize_filename(&n, &default_name))
            .unwrap_or_else(|| infer_filename_from_url(&primary_url, &default_name));

        let key = format!("app-update:{clean_ver}");
        let key_hash = sha256_hex(key.as_bytes());
        let part_path = self.config.parts_dir().join(format!("{key_hash}.part"));

        let sha = expected_sha256
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        Ok(self.enqueue_or_dedup(
            key,
            DownloadKind::AppUpdate,
            title.unwrap_or_else(|| format!("Pie AICut v{clean_ver}")),
            Some(resolved_name.clone()),
            primary_url.clone(),
            clean_fallbacks.clone(),
            file_size.filter(|&s| s > 0),
            sha.clone(),
            true,
            vec![part_path],
            DownloadJobSpec::AppUpdate {
                version: clean_ver,
                url: primary_url,
                fallback_urls: clean_fallbacks,
                expected_sha256: sha,
                file_name: resolved_name,
            },
        ))
    }

    pub fn enqueue_ffmpeg(
        self: &Arc<Self>,
        title: Option<String>,
    ) -> Result<DownloadTaskSnapshot, String> {
        let archives = if let Some(custom_url) = std::env::var_os("PIE_AICUT_FFMPEG_URL") {
            let u = custom_url.to_string_lossy().trim().to_string();
            if !u.is_empty() {
                let (main, _) = sanitize_urls(&u, &[])?;
                vec![ArchiveSourceSpec {
                    label: "FFmpeg + FFprobe".to_string(),
                    url: main,
                    fallback_urls: Vec::new(),
                    only_filenames: Some(vec![
                        ffmpeg::ffmpeg_binary_name().to_string(),
                        ffmpeg::ffprobe_binary_name().to_string(),
                    ]),
                }]
            } else {
                default_ffmpeg_archives()
            }
        } else {
            default_ffmpeg_archives()
        };

        self.enqueue_ffmpeg_with_archives(title, archives, true)
    }

    pub fn enqueue_ffmpeg_with_archives(
        self: &Arc<Self>,
        title: Option<String>,
        archives: Vec<ArchiveSourceSpec>,
        verify_with_probe: bool,
    ) -> Result<DownloadTaskSnapshot, String> {
        if archives.is_empty() {
            return Err("未配置可用的 FFmpeg 下载源".to_string());
        }
        let primary_url = archives[0].url.clone();
        let fallback_urls = archives[0].fallback_urls.clone();
        let key = "runtime:ffmpeg".to_string();
        let staging = self.config.staging_dir("runtime-ffmpeg");
        let part_paths: Vec<PathBuf> = (0..archives.len())
            .map(|idx| staging.join(format!("part-{idx}.zip.part")))
            .collect();

        Ok(self.enqueue_or_dedup(
            key,
            DownloadKind::RuntimeBinary,
            title.unwrap_or_else(|| "FFmpeg + FFprobe 运行环境".to_string()),
            Some(self.config.bin_dir.to_string_lossy().to_string()),
            primary_url,
            fallback_urls,
            None,
            None,
            false,
            part_paths,
            DownloadJobSpec::FfmpegRuntime {
                archives,
                verify_with_probe,
            },
        ))
    }

    pub fn enqueue_file(
        self: &Arc<Self>,
        key: String,
        kind: DownloadKind,
        title: String,
        subtitle: Option<String>,
        url: String,
        fallback_urls: Vec<String>,
        dest_dir: PathBuf,
        file_name: Option<String>,
        expected_sha256: Option<String>,
        size_hint: Option<u64>,
        extract_zip: bool,
    ) -> Result<DownloadTaskSnapshot, String> {
        let clean_key = key.trim().to_string();
        if clean_key.is_empty() {
            return Err("下载任务 key 不能为空".to_string());
        }
        let (primary_url, clean_fallbacks) = sanitize_urls(&url, &fallback_urls)?;
        let resolved_name = file_name
            .map(|n| sanitize_filename(&n, "download.bin"))
            .unwrap_or_else(|| infer_filename_from_url(&primary_url, "download.bin"));
        let key_hash = sha256_hex(clean_key.as_bytes());
        let part_path = self.config.parts_dir().join(format!("{key_hash}.part"));
        let sha = expected_sha256
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        Ok(self.enqueue_or_dedup(
            clean_key,
            kind,
            title,
            subtitle,
            primary_url.clone(),
            clean_fallbacks.clone(),
            size_hint.filter(|&s| s > 0),
            sha.clone(),
            true,
            vec![part_path],
            DownloadJobSpec::GenericFile {
                url: primary_url,
                fallback_urls: clean_fallbacks,
                dest_dir,
                file_name: resolved_name,
                expected_sha256: sha,
                extract_zip,
            },
        ))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn enqueue_plugin(
        self: &Arc<Self>,
        plugin_id: String,
        version: String,
        title: Option<String>,
        archive_format: Option<String>,
        url: String,
        fallback_urls: Vec<String>,
        expected_sha256: String,
        size_hint: Option<u64>,
        manifest: Value,
        source: Option<String>,
        trust_level: Option<String>,
    ) -> Result<DownloadTaskSnapshot, String> {
        let clean_id = plugin_id.trim().to_string();
        if !is_safe_segment(&clean_id) {
            return Err(format!("非法的插件 ID: {clean_id}"));
        }
        let clean_ver = version.trim().to_string();
        if clean_ver.is_empty() {
            return Err("插件版本号不能为空".to_string());
        }
        let clean_sha = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_non_zero_sha256(&clean_sha) {
            return Err("安全校验要求插件提供有效的非全零 64 位 SHA-256 哈希".to_string());
        }
        let (primary_url, clean_fallbacks) = sanitize_urls(&url, &fallback_urls)?;
        let fmt = archive_format
            .map(|f| f.trim().to_ascii_lowercase())
            .filter(|f| !f.is_empty())
            .unwrap_or_else(|| {
                let low = primary_url.to_ascii_lowercase();
                if low.ends_with(".tar.gz") || low.ends_with(".tgz") {
                    "tar.gz".to_string()
                } else {
                    "zip".to_string()
                }
            });

        let key = format!("plugin:{clean_id}");
        let key_hash = sha256_hex(format!("{key}:{clean_ver}").as_bytes());
        let part_path = self.config.parts_dir().join(format!("{key_hash}.part"));
        let resolved_title = title
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("{clean_id} v{clean_ver}"));
        let subtitle = Some(format!("v{clean_ver} · {clean_id}"));

        Ok(self.enqueue_or_dedup(
            key,
            DownloadKind::Plugin,
            resolved_title,
            subtitle,
            primary_url.clone(),
            clean_fallbacks.clone(),
            size_hint.filter(|&s| s > 0),
            Some(clean_sha.clone()),
            true,
            vec![part_path],
            DownloadJobSpec::Plugin {
                plugin_id: clean_id,
                version: clean_ver,
                archive_format: fmt,
                url: primary_url,
                fallback_urls: clean_fallbacks,
                expected_sha256: clean_sha,
                manifest,
                source: source.unwrap_or_else(|| "hub".to_string()),
                trust_level: trust_level.unwrap_or_else(|| "official".to_string()),
            },
        ))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn enqueue_model_bundle(
        self: &Arc<Self>,
        model_id: String,
        category: String,
        title: String,
        subtitle: Option<String>,
        dest_dir: PathBuf,
        files: Vec<ModelFileSpec>,
        manifest_meta: Value,
    ) -> Result<DownloadTaskSnapshot, String> {
        let clean_id = model_id.trim().to_string();
        if !is_safe_segment(&clean_id) {
            return Err(format!("非法的模型 ID: {clean_id}"));
        }
        let clean_cat = category.trim().to_string();
        if !is_safe_segment(&clean_cat) {
            return Err(format!("非法的模型分类: {clean_cat}"));
        }
        if files.is_empty() {
            return Err("模型文件列表不能为空".to_string());
        }

        let mut sanitized_files = Vec::with_capacity(files.len());
        let key = format!("model:{clean_cat}:{clean_id}");
        let mut part_paths = Vec::with_capacity(files.len());

        for f in files {
            if !is_safe_segment(&f.file_name) {
                return Err(format!("非法的模型文件名: {}", f.file_name));
            }
            let (primary_url, clean_fallbacks) = sanitize_urls(&f.url, &f.fallback_urls)?;
            let part_hash = sha256_hex(format!("{key}:{}", f.file_name).as_bytes());
            part_paths.push(self.config.parts_dir().join(format!("{part_hash}.part")));
            sanitized_files.push(ModelFileSpec {
                label: f.label,
                file_name: f.file_name,
                url: primary_url,
                fallback_urls: clean_fallbacks,
                expected_sha256: f
                    .expected_sha256
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty()),
                size_hint: f.size_hint.filter(|&s| s > 0),
            });
        }

        let total_hint: Option<u64> = if sanitized_files.iter().all(|f| f.size_hint.is_some()) {
            Some(sanitized_files.iter().map(|f| f.size_hint.unwrap_or(0)).sum())
        } else {
            None
        };
        let first = &sanitized_files[0];

        Ok(self.enqueue_or_dedup(
            key,
            DownloadKind::Model,
            title,
            subtitle,
            first.url.clone(),
            first.fallback_urls.clone(),
            total_hint,
            first.expected_sha256.clone(),
            true,
            part_paths,
            DownloadJobSpec::ModelBundle {
                model_id: clean_id,
                category: clean_cat,
                dest_dir,
                files: sanitized_files,
                manifest_meta,
            },
        ))
    }

    pub fn enqueue_local_ai_runtime(
        self: &Arc<Self>,
        runtime_id: String,
        title: String,
        github_repo: String,
        explicit_url: Option<String>,
        dest_dir: PathBuf,
        expected_binaries: Vec<String>,
    ) -> Result<DownloadTaskSnapshot, String> {
        let clean_id = runtime_id.trim().to_string();
        if !is_safe_segment(&clean_id) {
            return Err(format!("非法的运行时 ID: {clean_id}"));
        }
        let clean_explicit = match explicit_url.as_deref().map(str::trim) {
            Some(u) if !u.is_empty() => {
                let (u_ok, _) = sanitize_urls(u, &[])?;
                Some(u_ok)
            }
            _ => None,
        };
        let key = format!("runtime:{clean_id}");
        let display_url = clean_explicit
            .clone()
            .unwrap_or_else(|| format!("https://github.com/{github_repo}/releases/latest"));
        let key_hash = sha256_hex(key.as_bytes());
        let part_path = self.config.parts_dir().join(format!("{key_hash}.part"));

        Ok(self.enqueue_or_dedup(
            key,
            DownloadKind::RuntimeBinary,
            title,
            Some(dest_dir.to_string_lossy().to_string()),
            display_url,
            Vec::new(),
            None,
            None,
            true,
            vec![part_path],
            DownloadJobSpec::LocalAiRuntime {
                runtime_id: clean_id,
                github_repo,
                explicit_url: clean_explicit,
                dest_dir,
                expected_binaries,
            },
        ))
    }
}

fn default_ffmpeg_archives() -> Vec<ArchiveSourceSpec> {
    #[cfg(target_os = "windows")]
    {
        vec![ArchiveSourceSpec {
            label: "FFmpeg + FFprobe (Windows x64)".to_string(),
            url: "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip".to_string(),
            fallback_urls: vec![
                "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"
                    .to_string(),
            ],
            only_filenames: Some(vec![
                "ffmpeg.exe".to_string(),
                "ffprobe.exe".to_string(),
            ]),
        }]
    }
    #[cfg(target_os = "macos")]
    {
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "amd64"
        };
        vec![
            ArchiveSourceSpec {
                label: "ffmpeg (macOS)".to_string(),
                url: format!("https://ffmpeg.martin-riedl.de/redirect/latest/macos/{arch}/release/ffmpeg.zip"),
                fallback_urls: vec!["https://evermeet.cx/ffmpeg/getrelease/zip".to_string()],
                only_filenames: Some(vec!["ffmpeg".to_string()]),
            },
            ArchiveSourceSpec {
                label: "ffprobe (macOS)".to_string(),
                url: format!("https://ffmpeg.martin-riedl.de/redirect/latest/macos/{arch}/release/ffprobe.zip"),
                fallback_urls: vec!["https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip".to_string()],
                only_filenames: Some(vec!["ffprobe".to_string()]),
            },
        ]
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let arch = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "amd64"
        };
        vec![
            ArchiveSourceSpec {
                label: "ffmpeg (Linux)".to_string(),
                url: format!("https://ffmpeg.martin-riedl.de/redirect/latest/linux/{arch}/release/ffmpeg.zip"),
                fallback_urls: Vec::new(),
                only_filenames: Some(vec!["ffmpeg".to_string()]),
            },
            ArchiveSourceSpec {
                label: "ffprobe (Linux)".to_string(),
                url: format!("https://ffmpeg.martin-riedl.de/redirect/latest/linux/{arch}/release/ffprobe.zip"),
                fallback_urls: Vec::new(),
                only_filenames: Some(vec!["ffprobe".to_string()]),
            },
        ]
    }
}

#[tauri::command]
pub fn downloads_list() -> Vec<DownloadTaskSnapshot> {
    global_download_manager().list_tasks()
}

#[tauri::command]
pub fn downloads_enqueue_asset(
    source: String,
    namespace: Option<String>,
    manifest: Value,
    download_url: Option<String>,
    fallback_urls: Option<Vec<String>>,
    expected_sha256: Option<String>,
    size_hint: Option<u64>,
) -> Result<DownloadTaskSnapshot, String> {
    global_download_manager().enqueue_asset(
        source,
        namespace,
        manifest,
        download_url,
        fallback_urls.unwrap_or_default(),
        expected_sha256,
        size_hint,
    )
}

#[tauri::command]
pub fn downloads_enqueue_app_update(
    version: String,
    title: Option<String>,
    url: String,
    fallback_urls: Option<Vec<String>>,
    expected_sha256: Option<String>,
    file_size: Option<u64>,
    file_name: Option<String>,
) -> Result<DownloadTaskSnapshot, String> {
    global_download_manager().enqueue_app_update(
        version,
        title,
        url,
        fallback_urls.unwrap_or_default(),
        expected_sha256,
        file_size,
        file_name,
    )
}

#[tauri::command]
pub fn downloads_enqueue_ffmpeg(title: Option<String>) -> Result<DownloadTaskSnapshot, String> {
    global_download_manager().enqueue_ffmpeg(title)
}

#[tauri::command]
pub fn downloads_enqueue_file(
    key: String,
    kind: Option<DownloadKind>,
    title: String,
    subtitle: Option<String>,
    url: String,
    fallback_urls: Option<Vec<String>>,
    dest_dir: Option<String>,
    file_name: Option<String>,
    expected_sha256: Option<String>,
    size_hint: Option<u64>,
    extract_zip: Option<bool>,
) -> Result<DownloadTaskSnapshot, String> {
    let resolved_dir = dest_dir
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| pie_home_dir().join("downloads").join("files"));
    global_download_manager().enqueue_file(
        key,
        kind.unwrap_or(DownloadKind::Generic),
        title,
        subtitle,
        url,
        fallback_urls.unwrap_or_default(),
        resolved_dir,
        file_name,
        expected_sha256,
        size_hint,
        extract_zip.unwrap_or(false),
    )
}

#[tauri::command]
pub fn downloads_cancel(id: String) -> Option<DownloadTaskSnapshot> {
    global_download_manager().cancel(&id)
}

#[tauri::command]
pub fn downloads_retry(id: String) -> Result<Option<DownloadTaskSnapshot>, String> {
    global_download_manager().retry(&id)
}

#[tauri::command]
pub fn downloads_remove(id: String) -> Result<(), String> {
    global_download_manager().remove(&id)
}

#[tauri::command]
pub fn downloads_clear_finished(include_failed: Option<bool>) -> Vec<DownloadTaskSnapshot> {
    global_download_manager().clear_finished(include_failed.unwrap_or(false))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn downloads_enqueue_plugin(
    plugin_id: String,
    version: String,
    title: Option<String>,
    archive_format: Option<String>,
    url: String,
    fallback_urls: Option<Vec<String>>,
    expected_sha256: String,
    size_hint: Option<u64>,
    manifest: Value,
    source: Option<String>,
    trust_level: Option<String>,
) -> Result<DownloadTaskSnapshot, String> {
    global_download_manager().enqueue_plugin(
        plugin_id,
        version,
        title,
        archive_format,
        url,
        fallback_urls.unwrap_or_default(),
        expected_sha256,
        size_hint,
        manifest,
        source,
        trust_level,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;

    fn create_test_manager(label: &str) -> (Arc<DownloadManager>, PathBuf, Arc<Mutex<Vec<DownloadsEventPayload>>>) {
        let tmp = std::env::temp_dir().join(format!(
            "pie-aicut-dl-test-{label}-{}-{}",
            std::process::id(),
            now_ms()
        ));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let events = Arc::new(Mutex::new(Vec::new()));
        let events_clone = Arc::clone(&events);
        let mgr = Arc::new(DownloadManager::with_config(
            DownloadManagerConfig {
                base_dir: tmp.join("home"),
                updates_dir: tmp.join("updates"),
                bin_dir: tmp.join("bin"),
            },
            Arc::new(move |payload| {
                events_clone.lock().unwrap().push(payload);
            }),
        ));
        (mgr, tmp, events)
    }

    fn wait_for_terminal(mgr: &DownloadManager, id: &str) -> DownloadTaskSnapshot {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(snap) = mgr.list_tasks().into_iter().find(|t| t.id == id) {
                if !snap.status.is_active() {
                    return snap;
                }
            }
            if Instant::now() > deadline {
                panic!("timed out waiting for download task {id}");
            }
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn build_zip(entries: &[(&str, &[u8])]) -> Vec<u8> {
        use flate2::write::DeflateEncoder;
        use flate2::Compression;

        let mut data = Vec::new();
        let mut cd = Vec::new();
        for (name, content) in entries {
            let lfh_offset = data.len() as u32;
            let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
            enc.write_all(content).unwrap();
            let payload = enc.finish().unwrap();
            let comp_size = payload.len() as u32;
            let uncomp_size = content.len() as u32;
            let name_bytes = name.as_bytes();
            let name_len = name_bytes.len() as u16;

            data.extend_from_slice(&[0x50, 0x4b, 0x03, 0x04]);
            data.extend_from_slice(&20u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&8u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u32.to_le_bytes());
            data.extend_from_slice(&comp_size.to_le_bytes());
            data.extend_from_slice(&uncomp_size.to_le_bytes());
            data.extend_from_slice(&name_len.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(name_bytes);
            data.extend_from_slice(&payload);

            cd.extend_from_slice(&[0x50, 0x4b, 0x01, 0x02]);
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&8u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&comp_size.to_le_bytes());
            cd.extend_from_slice(&uncomp_size.to_le_bytes());
            cd.extend_from_slice(&name_len.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&lfh_offset.to_le_bytes());
            cd.extend_from_slice(name_bytes);
        }
        let cd_offset = data.len() as u32;
        let cd_size = cd.len() as u32;
        data.extend_from_slice(&cd);
        data.extend_from_slice(&[0x50, 0x4b, 0x05, 0x06]);
        data.extend_from_slice(&0u16.to_le_bytes());
        data.extend_from_slice(&0u16.to_le_bytes());
        data.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        data.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        data.extend_from_slice(&cd_size.to_le_bytes());
        data.extend_from_slice(&cd_offset.to_le_bytes());
        data.extend_from_slice(&0u16.to_le_bytes());
        data
    }

    fn spawn_range_server(body: Arc<Vec<u8>>, max_requests: usize) -> (u16, thread::JoinHandle<Vec<Option<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = thread::spawn(move || {
            let mut seen_ranges = Vec::new();
            for _ in 0..max_requests {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut req_line = String::new();
                reader.read_line(&mut req_line).unwrap();
                let mut range_hdr = None;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        break;
                    }
                    if let Some((k, v)) = trimmed.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("Range") {
                            range_hdr = Some(v.trim().to_string());
                        }
                    }
                }
                seen_ranges.push(range_hdr.clone());

                let path = req_line.split_whitespace().nth(1).unwrap_or("/");
                if path == "/fail" {
                    let resp = "HTTP/1.1 500 Internal Server Error\r\nContent-Length: 4\r\nConnection: close\r\n\r\nfail";
                    stream.write_all(resp.as_bytes()).unwrap();
                    continue;
                }

                let total = body.len();
                if let Some(ref rh) = range_hdr {
                    if let Some(start_str) = rh.strip_prefix("bytes=").and_then(|s| s.strip_suffix('-')) {
                        if let Ok(start) = start_str.parse::<usize>() {
                            if start < total {
                                let slice = &body[start..];
                                let hdr = format!(
                                    "HTTP/1.1 206 Partial Content\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n",
                                    slice.len(),
                                    start,
                                    total - 1,
                                    total
                                );
                                stream.write_all(hdr.as_bytes()).unwrap();
                                stream.write_all(slice).unwrap();
                                continue;
                            }
                        }
                    }
                }
                let hdr = format!(
                    "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    total
                );
                stream.write_all(hdr.as_bytes()).unwrap();
                stream.write_all(&body).unwrap();
            }
            seen_ranges
        });
        (port, handle)
    }

    #[test]
    fn downloads_asset_zip_with_sha256_and_dedup() {
        let (mgr, tmp, events) = create_test_manager("asset-zip");
        let zip_bytes = Arc::new(build_zip(&[("shader.wgsl", b"fn main() {}")]));
        let expected_sha = sha256_hex(&zip_bytes);
        let (port, server) = spawn_range_server(Arc::clone(&zip_bytes), 1);

        let url = format!("http://127.0.0.1:{port}/shader-pack.zip");
        let manifest = json!({
            "id": "demo-pack",
            "kind": "effect",
            "name": "Demo Shader Pack",
            "version": "1.0.0",
            "entry": "shader.wgsl"
        });

        let task = mgr
            .enqueue_asset(
                "official".to_string(),
                None,
                manifest.clone(),
                Some(url.clone()),
                vec![],
                Some(expected_sha.clone()),
                Some(zip_bytes.len() as u64),
            )
            .unwrap();
        let dup = mgr
            .enqueue_asset(
                "official".to_string(),
                None,
                manifest,
                Some(url),
                vec![],
                Some(expected_sha.clone()),
                None,
            )
            .unwrap();
        assert_eq!(task.id, dup.id);

        let done = wait_for_terminal(&mgr, &task.id);
        server.join().unwrap();
        assert_eq!(done.status, DownloadStatus::Completed);
        assert_eq!(done.progress, Some(1.0));
        assert_eq!(done.downloaded_bytes, zip_bytes.len() as u64);

        let installed_file = tmp
            .join("home")
            .join("assets")
            .join("official")
            .join("demo-pack")
            .join("shader.wgsl");
        assert_eq!(fs::read(installed_file).unwrap(), b"fn main() {}");
        assert!(!events.lock().unwrap().is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn resumes_partial_download_and_handles_mirror_failover() {
        let (mgr, tmp, _) = create_test_manager("resume-mirror");
        let payload = Arc::new(vec![0x5Au8; 64 * 1024]);
        let expected_sha = sha256_hex(&payload);
        let (port, server) = spawn_range_server(Arc::clone(&payload), 3);

        // Pre-seed half `.part` and `.origin` for primary URL resume test
        let primary_url = format!("http://127.0.0.1:{port}/installer.exe");
        let key = "app-update:0.2.0";
        let key_hash = sha256_hex(key.as_bytes());
        let parts_dir = tmp.join("home").join("downloads").join("parts");
        fs::create_dir_all(&parts_dir).unwrap();
        let part_path = parts_dir.join(format!("{key_hash}.part"));
        fs::write(&part_path, &payload[..32 * 1024]).unwrap();
        fs::write(parts_dir.join(format!("{key_hash}.part.origin")), &primary_url).unwrap();

        let upd = mgr
            .enqueue_app_update(
                "0.2.0".to_string(),
                None,
                primary_url,
                vec![],
                Some(expected_sha.clone()),
                Some(payload.len() as u64),
                Some("Pie-AICut-Setup.exe".to_string()),
            )
            .unwrap();
        let done_upd = wait_for_terminal(&mgr, &upd.id);
        assert_eq!(done_upd.status, DownloadStatus::Completed);
        let out_file = PathBuf::from(done_upd.open_path.unwrap());
        assert_eq!(fs::read(out_file).unwrap(), *payload);

        // Mirror failover test: `/fail` -> fallback `/ok`
        let failover = mgr
            .enqueue_app_update(
                "0.3.0".to_string(),
                None,
                format!("http://127.0.0.1:{port}/fail"),
                vec![format!("http://127.0.0.1:{port}/ok")],
                Some(expected_sha),
                Some(payload.len() as u64),
                Some("Pie-AICut-0.3.0.exe".to_string()),
            )
            .unwrap();
        let done_failover = wait_for_terminal(&mgr, &failover.id);
        let ranges = server.join().unwrap();
        assert_eq!(done_failover.status, DownloadStatus::Completed);
        assert!(done_failover.active_url.ends_with("/ok"));
        assert_eq!(ranges[0].as_deref(), Some("bytes=32768-"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn cancels_mid_stream_and_retries_cleanly_after_sha_mismatch() {
        let (mgr, tmp, _) = create_test_manager("cancel-sha");

        // 1. Slow stream for cancellation test
        let listener_cancel = TcpListener::bind("127.0.0.1:0").unwrap();
        let cancel_port = listener_cancel.local_addr().unwrap().port();
        let cancel_srv = thread::spawn(move || {
            let (mut stream, _) = listener_cancel.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            while reader.read_line(&mut line).unwrap() > 0 {
                if line.trim().is_empty() {
                    break;
                }
                line.clear();
            }
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: 1000000\r\nConnection: close\r\n\r\n",
            );
            let chunk = [0x11u8; 4096];
            for _ in 0..40 {
                if stream.write_all(&chunk).is_err() {
                    break;
                }
                thread::sleep(Duration::from_millis(25));
            }
        });

        let cancel_task = mgr
            .enqueue_file(
                "slow:item".to_string(),
                DownloadKind::Generic,
                "Slow File".to_string(),
                None,
                format!("http://127.0.0.1:{cancel_port}/slow.bin"),
                vec![],
                tmp.join("out"),
                Some("slow.bin".to_string()),
                None,
                Some(1_000_000),
                false,
            )
            .unwrap();
        thread::sleep(Duration::from_millis(120));
        mgr.cancel(&cancel_task.id);
        let cancelled = wait_for_terminal(&mgr, &cancel_task.id);
        let _ = cancel_srv.join();
        assert_eq!(cancelled.status, DownloadStatus::Cancelled);

        // 2. SHA mismatch deletes `.part` and clean retry succeeds
        let good_payload = Arc::new(b"hello-verified-content".to_vec());
        let good_sha = sha256_hex(&good_payload);
        let bad_payload = Arc::new(b"corrupted-content-1234".to_vec());
        let listener_sha = TcpListener::bind("127.0.0.1:0").unwrap();
        let sha_port = listener_sha.local_addr().unwrap().port();
        let sha_srv = thread::spawn(move || {
            for idx in 0..2 {
                let (mut stream, _) = listener_sha.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap() > 0 {
                    if line.trim().is_empty() {
                        break;
                    }
                    line.clear();
                }
                let body = if idx == 0 { &bad_payload } else { &good_payload };
                let hdr = format!(
                    "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                stream.write_all(hdr.as_bytes()).unwrap();
                stream.write_all(body).unwrap();
            }
        });

        let sha_task = mgr
            .enqueue_file(
                "sha:retry".to_string(),
                DownloadKind::Generic,
                "Verify Retry".to_string(),
                None,
                format!("http://127.0.0.1:{sha_port}/file.bin"),
                vec![],
                tmp.join("out"),
                Some("verified.bin".to_string()),
                Some(good_sha),
                None,
                false,
            )
            .unwrap();
        let failed = wait_for_terminal(&mgr, &sha_task.id);
        assert_eq!(failed.status, DownloadStatus::Failed);
        assert!(failed.error.unwrap_or_default().contains("SHA-256"));

        mgr.retry(&sha_task.id).unwrap();
        let retried = wait_for_terminal(&mgr, &sha_task.id);
        sha_srv.join().unwrap();
        assert_eq!(retried.status, DownloadStatus::Completed);
        assert_eq!(
            fs::read(tmp.join("out").join("verified.bin")).unwrap(),
            b"hello-verified-content"
        );

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn downloads_and_extracts_ffmpeg_archive_into_managed_bin_dir() {
        let (mgr, tmp, _) = create_test_manager("ffmpeg");
        let zip_bytes = Arc::new(build_zip(&[
            ("ffmpeg-rel/bin/ffmpeg.exe", b"FAKE-FFMPEG"),
            ("ffmpeg-rel/bin/ffprobe.exe", b"FAKE-FFPROBE"),
            ("ffmpeg-rel/README.txt", b"ignored"),
        ]));
        let (port, server) = spawn_range_server(Arc::clone(&zip_bytes), 1);

        let task = mgr
            .enqueue_ffmpeg_with_archives(
                None,
                vec![ArchiveSourceSpec {
                    label: "FFmpeg Test".to_string(),
                    url: format!("http://127.0.0.1:{port}/ffmpeg.zip"),
                    fallback_urls: vec![],
                    only_filenames: Some(vec![
                        "ffmpeg.exe".to_string(),
                        "ffprobe.exe".to_string(),
                    ]),
                }],
                false,
            )
            .unwrap();
        let done = wait_for_terminal(&mgr, &task.id);
        server.join().unwrap();
        assert_eq!(done.status, DownloadStatus::Completed);
        assert_eq!(
            fs::read(tmp.join("bin").join("ffmpeg.exe")).unwrap(),
            b"FAKE-FFMPEG"
        );
        assert_eq!(
            fs::read(tmp.join("bin").join("ffprobe.exe")).unwrap(),
            b"FAKE-FFPROBE"
        );
        assert!(!tmp.join("bin").join("README.txt").exists());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn downloads_and_verifies_plugin_zip_with_sha256() {
        let (mgr, tmp, _) = create_test_manager("plugin-zip");
        let entry_rel = if cfg!(target_os = "windows") {
            "bin/test-plug.exe"
        } else {
            "bin/test-plug"
        };
        let manifest = json!({
            "schemaVersion": 1,
            "id": "test-plug",
            "name": "Test Plug",
            "version": "0.1.0",
            "kind": "recorder",
            "license": "GPL-3.0-or-later",
            "minPieAicutVersion": "0.5.0",
            "capabilities": ["test"],
            "protocol": { "transport": "http-jsonrpc+sse", "apiVersion": "1.0", "defaultPort": 17431 },
            "platforms": {
                "windows-x64": { "entrypoint": "bin/test-plug.exe", "archiveUrl": "https://example.com/p.zip", "sha256": "a".repeat(64), "sizeBytes": 100 },
                "macos-arm64": { "entrypoint": "bin/test-plug", "archiveUrl": "https://example.com/p.tar.gz", "sha256": "a".repeat(64), "sizeBytes": 100 },
                "macos-x64": { "entrypoint": "bin/test-plug", "archiveUrl": "https://example.com/p.tar.gz", "sha256": "a".repeat(64), "sizeBytes": 100 },
                "linux-x64": { "entrypoint": "bin/test-plug", "archiveUrl": "https://example.com/p.tar.gz", "sha256": "a".repeat(64), "sizeBytes": 100 }
            }
        });
        let zip_bytes = Arc::new(build_zip(&[
            (entry_rel, b"PLUGIN-BINARY-BYTES"),
            ("data/config.txt", b"hello"),
        ]));
        let good_sha = sha256_hex(&zip_bytes);

        // Zero SHA-256 MUST be rejected immediately
        let zero_err = mgr
            .enqueue_plugin(
                "test-plug".to_string(),
                "0.1.0".to_string(),
                None,
                Some("zip".to_string()),
                "https://example.com/p.zip".to_string(),
                vec![],
                "0".repeat(64),
                None,
                manifest.clone(),
                None,
                None,
            )
            .unwrap_err();
        assert!(zero_err.contains("SHA-256"));

        let (port, server) = spawn_range_server(Arc::clone(&zip_bytes), 1);
        let task = mgr
            .enqueue_plugin(
                "test-plug".to_string(),
                "0.1.0".to_string(),
                Some("Test Plug".to_string()),
                Some("zip".to_string()),
                format!("http://127.0.0.1:{port}/test-plug.zip"),
                vec![],
                good_sha.clone(),
                Some(zip_bytes.len() as u64),
                manifest,
                Some("hub".to_string()),
                Some("official".to_string()),
            )
            .unwrap();
        let done = wait_for_terminal(&mgr, &task.id);
        server.join().unwrap();
        assert_eq!(done.status, DownloadStatus::Completed);
        assert_eq!(done.sha256.as_deref(), Some(good_sha.as_str()));
        assert!(tmp.join("home/plugins/test-plug").join(entry_rel).is_file());
        assert!(tmp.join("home/plugins/test-plug/installed.json").is_file());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn picks_github_release_assets_and_enforces_kind_limits() {
        assert_eq!(max_download_bytes_for_kind(DownloadKind::Model), 16 * 1024 * 1024 * 1024);
        assert_eq!(max_download_bytes_for_kind(DownloadKind::Asset), 512 * 1024 * 1024);

        let llama_assets = vec![
            json!({ "name": "llama-b5000-bin-macos-arm64.tar.gz", "browser_download_url": "https://example.com/mac-arm64.tar.gz", "size": 30_000_000 }),
            json!({ "name": "llama-b5000-bin-win-cpu-x64.zip", "browser_download_url": "https://example.com/win-cpu.zip", "size": 25_000_000 }),
            json!({ "name": "llama-b5000-bin-win-vulkan-x64.zip", "browser_download_url": "https://example.com/win-vulkan.zip", "size": 40_000_000 }),
        ];
        let mac = pick_github_release_asset_for_target(&llama_assets, "llama-cpp", "macos", "aarch64").unwrap();
        assert!(mac.0.contains("bin-macos-arm64"));
        let win = pick_github_release_asset_for_target(&llama_assets, "llama-cpp", "windows", "x86_64").unwrap();
        assert!(win.0.contains("bin-win-vulkan-x64"));

        let whisper_assets = vec![
            json!({ "name": "whisper-b1.7.5-xcframework.zip", "browser_download_url": "https://example.com/xc.zip", "size": 50_000_000 }),
            json!({ "name": "whisper-bin-x64.zip", "browser_download_url": "https://example.com/w-win.zip", "size": 12_000_000 }),
        ];
        assert!(pick_github_release_asset_for_target(&whisper_assets, "whisper-cpp", "macos", "aarch64").is_none());
        let w_win = pick_github_release_asset_for_target(&whisper_assets, "whisper-cpp", "windows", "x86_64").unwrap();
        assert_eq!(w_win.0, "whisper-bin-x64.zip");

        let whisper_releases = vec![
            json!({ "tag_name": "v1.9.6", "draft": false, "assets": [] }),
            json!({
                "tag_name": "b5907",
                "draft": false,
                "assets": [
                    { "name": "whisper-bin-x64.zip", "browser_download_url": "https://example.com/b5907-win.zip", "size": 12_000_000 }
                ]
            }),
        ];
        let picked_w = pick_github_release_from_list(&whisper_releases, "whisper-cpp", "windows", "x86_64").unwrap();
        assert_eq!(picked_w.0, "b5907");
        assert_eq!(picked_w.2, "whisper-bin-x64.zip");

        let llama_releases = vec![
            json!({
                "tag_name": "v1.1.1",
                "draft": false,
                "assets": [
                    { "name": "source-only.tar.gz", "browser_download_url": "https://example.com/src.tar.gz", "size": 1_000 }
                ]
            }),
            json!({
                "tag_name": "b13070",
                "draft": false,
                "assets": [
                    { "name": "llama-b13070-bin-win-vulkan-x64.zip", "browser_download_url": "https://example.com/llama-vulkan.zip", "size": 45_000_000 }
                ]
            }),
        ];
        let picked_l = pick_github_release_from_list(&llama_releases, "llama-cpp", "windows", "x86_64").unwrap();
        assert_eq!(picked_l.0, "b13070");
        assert_eq!(picked_l.2, "llama-b13070-bin-win-vulkan-x64.zip");

        let sherpa_assets = vec![
            json!({ "name": "sherpa-onnx-v2.0.3-win-x64-shared-MT-Debug.tar.bz2", "browser_download_url": "https://example.com/s-dbg.tar.bz2", "size": 261_000_000 }),
            json!({ "name": "sherpa-onnx-v2.0.3-win-x64-shared-MT-Release-lib.tar.bz2", "browser_download_url": "https://example.com/s-lib.tar.bz2", "size": 8_500_000 }),
            json!({ "name": "sherpa-onnx-v2.0.3-win-x64-shared-no-tts.tar.bz2", "browser_download_url": "https://example.com/s-notts.tar.bz2", "size": 25_000_000 }),
            json!({ "name": "sherpa-onnx-v2.0.3-win-x64-shared-MT-Release.tar.bz2", "browser_download_url": "https://example.com/s-rel.tar.bz2", "size": 32_180_449 }),
            json!({ "name": "sherpa-onnx-v2.0.3-osx-arm64-shared-no-tts.tar.bz2", "browser_download_url": "https://example.com/mac-notts.tar.bz2", "size": 22_000_000 }),
            json!({ "name": "sherpa-onnx-v2.0.3-osx-arm64-shared.tar.bz2", "browser_download_url": "https://example.com/mac-rel.tar.bz2", "size": 30_000_000 }),
        ];
        let sh_win = pick_github_release_asset_for_target(&sherpa_assets, "sherpa-onnx", "windows", "x86_64").unwrap();
        assert_eq!(sh_win.0, "sherpa-onnx-v2.0.3-win-x64-shared-MT-Release.tar.bz2");
        let sh_mac = pick_github_release_asset_for_target(&sherpa_assets, "sherpa-onnx", "macos", "aarch64").unwrap();
        assert_eq!(sh_mac.0, "sherpa-onnx-v2.0.3-osx-arm64-shared.tar.bz2");
    }

    #[test]
    fn downloads_paired_model_bundle_and_writes_manifest() {
        let (mgr, tmp, _) = create_test_manager("model-bundle");
        let model_bytes = Arc::new(vec![0x42u8; 4096]);
        let mmproj_bytes = Arc::new(vec![0x99u8; 2048]);
        let model_sha = sha256_hex(&model_bytes);
        let mmproj_sha = sha256_hex(&mmproj_bytes);

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let m_clone = Arc::clone(&model_bytes);
        let p_clone = Arc::clone(&mmproj_bytes);
        let srv = thread::spawn(move || {
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut req_line = String::new();
                reader.read_line(&mut req_line).unwrap();
                let mut line = String::new();
                while reader.read_line(&mut line).unwrap() > 0 {
                    if line.trim().is_empty() {
                        break;
                    }
                    line.clear();
                }
                let path = req_line.split_whitespace().nth(1).unwrap_or("/");
                let body = if path.contains("mmproj") { &p_clone } else { &m_clone };
                let hdr = format!(
                    "HTTP/1.1 200 OK\r\nAccept-Ranges: bytes\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                stream.write_all(hdr.as_bytes()).unwrap();
                stream.write_all(body).unwrap();
            }
        });

        let dest = tmp.join("models").join("vlm").join("qwen2.5-vl-7b-q4");
        let task = mgr
            .enqueue_model_bundle(
                "qwen2.5-vl-7b-q4".to_string(),
                "vlm".to_string(),
                "Qwen2.5-VL-7B Q4".to_string(),
                None,
                dest.clone(),
                vec![
                    ModelFileSpec {
                        label: "主模型".to_string(),
                        file_name: "model.gguf".to_string(),
                        url: format!("http://127.0.0.1:{port}/model.gguf"),
                        fallback_urls: vec![],
                        expected_sha256: Some(model_sha),
                        size_hint: Some(model_bytes.len() as u64),
                    },
                    ModelFileSpec {
                        label: "视觉投影 mmproj".to_string(),
                        file_name: "mmproj.gguf".to_string(),
                        url: format!("http://127.0.0.1:{port}/mmproj.gguf"),
                        fallback_urls: vec![],
                        expected_sha256: Some(mmproj_sha),
                        size_hint: Some(mmproj_bytes.len() as u64),
                    },
                ],
                json!({ "name": "Qwen2.5-VL-7B" }),
            )
            .unwrap();

        let done = wait_for_terminal(&mgr, &task.id);
        srv.join().unwrap();
        assert_eq!(done.status, DownloadStatus::Completed);
        assert_eq!(done.downloaded_bytes, 6144);
        assert_eq!(fs::read(dest.join("model.gguf")).unwrap(), *model_bytes);
        assert_eq!(fs::read(dest.join("mmproj.gguf")).unwrap(), *mmproj_bytes);
        assert!(dest.join("model.json").is_file());

        let _ = fs::remove_dir_all(&tmp);
    }
}
