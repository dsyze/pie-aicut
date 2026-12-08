use crate::assets::pie_home_dir;
use crate::audio_qc::{detect_audio_silences_sync, SilenceReport, SilenceSegment};
use crate::downloads::{global_download_manager, DownloadTaskSnapshot, ModelFileSpec};
use crate::ffmpeg;
use crate::inspect_media::probe_media_path;
use crate::transcribe::{
    list_installed_whisper_cpp_models, resolve_whisper_cpp_path, transcribe_media_impl,
    TranscribeOptions, TranscribeResult,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub const MEDIA_INDEX_PROGRESS_EVENT: &str = "pie-aicut://media-index-progress";

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn default_backend_mode() -> String {
    "builtin".to_string()
}

fn default_active_vlm() -> String {
    "qwen2.5-vl-7b-q4".to_string()
}

fn default_active_whisper() -> String {
    "whisper-large-v3-turbo-q5".to_string()
}

fn default_mirror_mode() -> String {
    "hf-mirror".to_string()
}

fn default_idle_unload_secs() -> u64 {
    240
}

fn default_gpu_layers() -> i32 {
    99
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiConfig {
    #[serde(default = "default_backend_mode")]
    pub backend_mode: String, // "builtin" | "custom"
    pub custom_base_url: Option<String>,
    pub custom_model_name: Option<String>,
    pub custom_api_key: Option<String>,
    #[serde(default = "default_active_vlm")]
    pub active_vlm_model_id: String,
    #[serde(default = "default_active_whisper")]
    pub active_whisper_model_id: String,
    #[serde(default = "default_mirror_mode")]
    pub mirror_mode: String, // "hf-mirror" | "huggingface"
    #[serde(default = "default_idle_unload_secs")]
    pub idle_unload_secs: u64,
    #[serde(default = "default_gpu_layers")]
    pub gpu_layers: i32,
}

impl Default for LocalAiConfig {
    fn default() -> Self {
        Self {
            backend_mode: default_backend_mode(),
            custom_base_url: None,
            custom_model_name: None,
            custom_api_key: None,
            active_vlm_model_id: default_active_vlm(),
            active_whisper_model_id: default_active_whisper(),
            mirror_mode: default_mirror_mode(),
            idle_unload_secs: default_idle_unload_secs(),
            gpu_layers: default_gpu_layers(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiConfigPatch {
    pub backend_mode: Option<String>,
    pub custom_base_url: Option<String>,
    pub custom_model_name: Option<String>,
    pub custom_api_key: Option<String>,
    pub active_vlm_model_id: Option<String>,
    pub active_whisper_model_id: Option<String>,
    pub mirror_mode: Option<String>,
    pub idle_unload_secs: Option<u64>,
    pub gpu_layers: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelPresetDto {
    pub id: String,
    pub category: String, // "vlm" | "whisper"
    pub name: String,
    pub description: String,
    pub repo: String,
    pub license: String,
    pub quantization: String,
    pub approx_bytes: u64,
    pub recommended: bool,
    pub installed: bool,
    pub active: bool,
    pub local_dir: String,
    pub actual_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostHardwareInfo {
    pub os: String,
    pub arch: String,
    pub total_ram_bytes: u64,
    pub gpu_name: Option<String>,
    pub gpu_vram_bytes: u64,
    pub unified_memory: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiStatusDto {
    pub config: LocalAiConfig,
    pub hardware: HostHardwareInfo,
    pub llama_server_available: bool,
    pub llama_server_path: Option<String>,
    pub vlm_running: bool,
    pub vlm_port: Option<u16>,
    pub vlm_running_model_id: Option<String>,
    pub vlm_ready_for_scan: bool,
    pub vlm_models: Vec<LocalModelPresetDto>,
    pub whisper_runtime_available: bool,
    pub whisper_runtime_path: Option<String>,
    pub whisper_ready: bool,
    pub whisper_models: Vec<LocalModelPresetDto>,
    pub storage_dir: String,
    pub disk_usage_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaIndexProgressEvent {
    pub path: String,
    pub stage: String,
    pub completed_windows: usize,
    pub total_windows: usize,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualWindowTag {
    pub index: usize,
    pub start_sec: f64,
    pub end_sec: f64,
    pub shot_type: String,
    pub speaker_state: String,
    pub keep_hint: String,
    pub summary: String,
    pub ocr_keywords: Vec<String>,
    pub sample_times_sec: Vec<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisualIndexResult {
    pub ok: bool,
    pub path: String,
    pub profile: String,
    pub engine: String,
    pub model_id: String,
    pub cached: bool,
    pub duration_sec: f64,
    pub window_sec: f64,
    pub window_count: usize,
    pub windows: Vec<VisualWindowTag>,
    pub compact_visual_script: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VisualIndexOptions {
    pub path: String,
    pub profile: Option<String>, // "talking-head" | "general"
    pub window_sec: Option<f64>,
    pub max_windows: Option<usize>,
    pub force: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TalkingHeadAnalysisOptions {
    pub path: String,
    pub subtitle_path: Option<String>,
    pub language: Option<String>,
    pub asr_model: Option<String>,
    pub include_visual: Option<bool>,
    pub window_sec: Option<f64>,
    pub max_windows: Option<usize>,
    pub threshold_db: Option<f64>,
    pub min_silence_sec: Option<f64>,
    pub force: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TalkingHeadAnalysisResult {
    pub ok: bool,
    pub path: String,
    pub duration_sec: f64,
    pub asr_available: bool,
    pub asr_engine: Option<String>,
    pub asr_error: Option<String>,
    pub visual_available: bool,
    pub visual_engine: Option<String>,
    pub visual_error: Option<String>,
    pub silence_report: Option<SilenceReport>,
    pub transcript: Option<TranscribeResult>,
    pub visual_index: Option<VisualIndexResult>,
    pub fused_compact_timeline: String,
}

struct PresetSpec {
    id: &'static str,
    category: &'static str,
    name: &'static str,
    description: &'static str,
    repo: &'static str,
    license: &'static str,
    quantization: &'static str,
    approx_bytes: u64,
    recommended: bool,
    files: &'static [(&'static str, &'static str, u64)], // (label, fileName, approxSize)
}

const VLM_PRESETS: &[PresetSpec] = &[
    PresetSpec {
        id: "qwen2.5-vl-7b-q4",
        category: "vlm",
        name: "Qwen2.5-VL-7B (Q4_K_M + mmproj)",
        description: "主流 8GB+ 显存 / 16–24GB 统一内存甜点位：中文口播神态/看稿/NG、录屏 OCR 与分镜打标最稳均衡",
        repo: "ggml-org/Qwen2.5-VL-7B-Instruct-GGUF",
        license: "Apache-2.0",
        quantization: "Q4_K_M",
        approx_bytes: 5_581_073_024,
        recommended: true,
        files: &[
            ("视觉语言主模型", "Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf", 4_683_073_024),
            ("多模态视觉编码 mmproj", "mmproj-Qwen2.5-VL-7B-Instruct-Q8_0.gguf", 898_000_000),
        ],
    },
    PresetSpec {
        id: "qwen2.5-vl-7b-q8",
        category: "vlm",
        name: "Qwen2.5-VL-7B (Q8_0 高精版)",
        description: "几乎无损精度与 F16 视觉编码器，适合录屏代码/细小文字高精 OCR，需约 9 GB 内存",
        repo: "ggml-org/Qwen2.5-VL-7B-Instruct-GGUF",
        license: "Apache-2.0",
        quantization: "Q8_0",
        approx_bytes: 8_898_000_000,
        recommended: false,
        files: &[
            ("视觉语言主模型 (Q8_0)", "Qwen2.5-VL-7B-Instruct-Q8_0.gguf", 7_545_000_000),
            ("多模态视觉编码 (F16)", "mmproj-Qwen2.5-VL-7B-Instruct-f16.gguf", 1_353_000_000),
        ],
    },
    PresetSpec {
        id: "qwen2.5-vl-3b-q4",
        category: "vlm",
        name: "Qwen2.5-VL-3B (Q4_K_M 极速版)",
        description: "轻量极速扫片（约 2.6 GB），适合超长素材粗分类与快速景别切分",
        repo: "ggml-org/Qwen2.5-VL-3B-Instruct-GGUF",
        license: "Apache-2.0",
        quantization: "Q4_K_M",
        approx_bytes: 2_630_000_000,
        recommended: false,
        files: &[
            ("视觉语言主模型 (3B)", "Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf", 1_930_000_000),
            ("多模态视觉编码 mmproj", "mmproj-Qwen2.5-VL-3B-Instruct-Q8_0.gguf", 700_000_000),
        ],
    },
];

const WHISPER_PRESETS: &[PresetSpec] = &[
    PresetSpec {
        id: "whisper-large-v3-turbo-q5",
        category: "whisper",
        name: "Whisper Large-v3 Turbo (Q5_0)",
        description: "中英文口播准确率与速度最佳平衡，GPU / Metal 加速跑长口播仅需数十秒",
        repo: "ggerganov/whisper.cpp",
        license: "MIT",
        quantization: "Q5_0",
        approx_bytes: 574_041_195,
        recommended: true,
        files: &[("Whisper GGML 权重", "ggml-large-v3-turbo-q5_0.bin", 574_041_195)],
    },
    PresetSpec {
        id: "whisper-medium-q5",
        category: "whisper",
        name: "Whisper Medium (Q5_0)",
        description: "均衡型中英文口播语音识别模型（约 539 MB）",
        repo: "ggerganov/whisper.cpp",
        license: "MIT",
        quantization: "Q5_0",
        approx_bytes: 539_212_467,
        recommended: false,
        files: &[("Whisper GGML 权重", "ggml-medium-q5_0.bin", 539_212_467)],
    },
    PresetSpec {
        id: "whisper-small-q5",
        category: "whisper",
        name: "Whisper Small (Q5_1)",
        description: "轻量高速转写模型（约 190 MB），适合快速打样或低配设备",
        repo: "ggerganov/whisper.cpp",
        license: "MIT",
        quantization: "Q5_1",
        approx_bytes: 190_085_487,
        recommended: false,
        files: &[("Whisper GGML 权重", "ggml-small-q5_1.bin", 190_085_487)],
    },
];

pub fn local_ai_root_in(base: &Path) -> PathBuf {
    base.join("local-ai")
}

fn config_file_in(base: &Path) -> PathBuf {
    local_ai_root_in(base).join("config.json")
}

fn runtime_dir_in(base: &Path, runtime_id: &str) -> PathBuf {
    local_ai_root_in(base).join("runtime").join(runtime_id)
}

fn models_dir_in(base: &Path, category: &str) -> PathBuf {
    local_ai_root_in(base).join("models").join(category)
}

fn visual_cache_dir_in(base: &Path) -> PathBuf {
    local_ai_root_in(base).join("cache").join("visual-index")
}

pub fn load_config_in(base: &Path) -> LocalAiConfig {
    let p = config_file_in(base);
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(cfg) = serde_json::from_str::<LocalAiConfig>(&raw) {
            return cfg;
        }
    }
    LocalAiConfig::default()
}

pub fn save_config_in(base: &Path, cfg: &LocalAiConfig) -> Result<(), String> {
    let p = config_file_in(base);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建本地 AI 配置目录失败: {e}"))?;
    }
    let text = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(&p, format!("{text}\n")).map_err(|e| format!("写入本地 AI 配置失败: {e}"))
}

pub fn build_hf_urls(repo: &str, filename: &str, mirror_mode: &str) -> (String, Vec<String>) {
    let hf = format!("https://huggingface.co/{repo}/resolve/main/{filename}");
    let mirror = format!("https://hf-mirror.com/{repo}/resolve/main/{filename}");
    if mirror_mode.eq_ignore_ascii_case("huggingface") {
        (hf, vec![mirror])
    } else {
        (mirror, vec![hf])
    }
}

fn find_preset_by_id(model_id: &str) -> Option<&'static PresetSpec> {
    VLM_PRESETS
        .iter()
        .chain(WHISPER_PRESETS.iter())
        .find(|p| p.id == model_id)
}

fn dir_size_bytes(path: &Path) -> u64 {
    let Ok(meta) = fs::metadata(path) else {
        return 0;
    };
    if meta.is_file() {
        return meta.len();
    }
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|e| dir_size_bytes(&e.path()))
        .sum()
}

fn inspect_preset_installed(base: &Path, spec: &PresetSpec, active_id: &str) -> LocalModelPresetDto {
    let dir = models_dir_in(base, spec.category).join(spec.id);
    let mut all_present = !spec.files.is_empty();
    let mut actual_bytes = 0u64;
    for (_, fname, _) in spec.files {
        let fp = dir.join(fname);
        if let Ok(meta) = fs::metadata(&fp) {
            if meta.is_file() && meta.len() > 0 {
                actual_bytes = actual_bytes.saturating_add(meta.len());
                continue;
            }
        }
        all_present = false;
    }
    LocalModelPresetDto {
        id: spec.id.to_string(),
        category: spec.category.to_string(),
        name: spec.name.to_string(),
        description: spec.description.to_string(),
        repo: spec.repo.to_string(),
        license: spec.license.to_string(),
        quantization: spec.quantization.to_string(),
        approx_bytes: spec.approx_bytes,
        recommended: spec.recommended,
        installed: all_present,
        active: spec.id == active_id,
        local_dir: dir.to_string_lossy().to_string(),
        actual_bytes,
    }
}

fn find_bin_recursive(root: &Path, names: &[&str], depth: usize) -> Option<PathBuf> {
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
            if let Some(n) = p.file_name().and_then(|s| s.to_str()) {
                if names.iter().any(|c| n.eq_ignore_ascii_case(c)) {
                    return Some(p);
                }
            }
        } else if p.is_dir() && depth > 0 {
            subdirs.push(p);
        }
    }
    for sub in subdirs {
        if let Some(found) = find_bin_recursive(&sub, names, depth - 1) {
            return Some(found);
        }
    }
    None
}

fn llama_server_bin_names() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &["llama-server.exe"]
    } else {
        &["llama-server"]
    }
}

pub fn resolve_llama_server_path_in(base: &Path) -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("PIE_AICUT_LLAMA_SERVER") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }

    let rt_dir = runtime_dir_in(base, "llama-cpp");
    if let Ok(raw) = fs::read_to_string(rt_dir.join("runtime.json")) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            if let Some(bp) = val.get("binaryPath").and_then(|v| v.as_str()) {
                let p = PathBuf::from(bp);
                if p.is_file() {
                    return Some(p);
                }
            }
        }
    }
    if let Some(found) = find_bin_recursive(&rt_dir, llama_server_bin_names(), 4) {
        return Some(found);
    }

    let candidates: Vec<PathBuf> = if cfg!(target_os = "macos") {
        vec![
            PathBuf::from("/opt/homebrew/bin/llama-server"),
            PathBuf::from("/usr/local/bin/llama-server"),
            PathBuf::from("llama-server"),
        ]
    } else if cfg!(target_os = "windows") {
        vec![PathBuf::from("llama-server.exe"), PathBuf::from("llama-server")]
    } else {
        vec![
            PathBuf::from("/usr/local/bin/llama-server"),
            PathBuf::from("/usr/bin/llama-server"),
            PathBuf::from("llama-server"),
        ]
    };

    for cand in candidates {
        if cand.components().count() > 1 && !cand.is_file() {
            continue;
        }
        let mut cmd = Command::new(&cand);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.arg("--version").stdout(Stdio::null()).stderr(Stdio::null());
        if let Ok(status) = cmd.status() {
            if status.success() {
                return Some(cand);
            }
        }
    }
    None
}

fn resolve_vlm_model_pair_in(base: &Path, preferred_id: &str) -> Option<(String, PathBuf, PathBuf)> {
    let mut order: Vec<&PresetSpec> = Vec::new();
    if let Some(pref) = VLM_PRESETS.iter().find(|p| p.id == preferred_id) {
        order.push(pref);
    }
    for p in VLM_PRESETS {
        if p.id != preferred_id {
            order.push(p);
        }
    }
    for spec in order {
        let dir = models_dir_in(base, "vlm").join(spec.id);
        let m_path = dir.join(spec.files[0].1);
        let mm_path = dir.join(spec.files[1].1);
        if m_path.is_file() && mm_path.is_file() {
            return Some((spec.id.to_string(), m_path, mm_path));
        }
    }
    None
}

struct VlmServerState {
    child: Child,
    port: u16,
    model_id: String,
    last_used_at: Instant,
    idle_unload_secs: u64,
    generation: u64,
}

static VLM_SERVER: OnceLock<Mutex<Option<VlmServerState>>> = OnceLock::new();
static VLM_GEN_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

fn vlm_server_slot() -> &'static Mutex<Option<VlmServerState>> {
    VLM_SERVER.get_or_init(|| Mutex::new(None))
}

fn check_llama_health(port: u16) -> bool {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(1))
        .timeout_read(Duration::from_secs(2))
        .build();
    agent
        .get(&format!("http://127.0.0.1:{port}/health"))
        .call()
        .map(|r| r.status() == 200)
        .unwrap_or(false)
}

pub fn stop_vlm_server() -> bool {
    let Ok(mut guard) = vlm_server_slot().lock() else {
        return false;
    };
    if let Some(mut state) = guard.take() {
        let _ = state.child.kill();
        let _ = state.child.wait();
        return true;
    }
    false
}

fn touch_vlm_last_used() {
    if let Ok(mut guard) = vlm_server_slot().lock() {
        if let Some(ref mut state) = *guard {
            state.last_used_at = Instant::now();
        }
    }
}

pub fn current_vlm_runtime_info() -> (bool, Option<u16>, Option<String>) {
    let Ok(mut guard) = vlm_server_slot().lock() else {
        return (false, None, None);
    };
    if let Some(ref mut state) = *guard {
        if matches!(state.child.try_wait(), Ok(None)) {
            return (true, Some(state.port), Some(state.model_id.clone()));
        }
        *guard = None;
    }
    (false, None, None)
}

fn spawn_idle_reaper(generation: u64, idle_secs: u64) {
    if idle_secs == 0 {
        return;
    }
    let _ = thread::Builder::new()
        .name(format!("pie-vlm-reaper-{generation}"))
        .spawn(move || loop {
            thread::sleep(Duration::from_secs(15));
            let Ok(mut guard) = vlm_server_slot().lock() else {
                break;
            };
            let Some(ref mut state) = *guard else {
                break;
            };
            if state.generation != generation {
                break;
            }
            if !matches!(state.child.try_wait(), Ok(None)) {
                *guard = None;
                break;
            }
            if state.idle_unload_secs > 0
                && state.last_used_at.elapsed() >= Duration::from_secs(state.idle_unload_secs)
            {
                let mut dead = guard.take().unwrap();
                let _ = dead.child.kill();
                let _ = dead.child.wait();
                break;
            }
        });
}

fn ensure_vlm_server_ready_in(
    base: &Path,
    cfg: &LocalAiConfig,
) -> Result<(String, String, Option<String>, String), String> {
    if cfg.backend_mode.eq_ignore_ascii_case("custom") {
        let url = cfg
            .custom_base_url
            .as_deref()
            .map(str::trim)
            .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
            .ok_or_else(|| "自定义视觉服务地址无效（需以 http:// 或 https:// 开头）".to_string())?
            .trim_end_matches('/')
            .to_string();
        let model = cfg
            .custom_model_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("qwen2.5-vl")
            .to_string();
        let key = cfg
            .custom_api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        return Ok((url, model.clone(), key, format!("custom-openai:{model}")));
    }

    let bin = resolve_llama_server_path_in(base).ok_or_else(|| {
        "未安装本地视觉运行时 (llama-server)。请先在「插件市场」点击一键安装 llama.cpp 运行时。".to_string()
    })?;
    let (model_id, model_path, mmproj_path) =
        resolve_vlm_model_pair_in(base, &cfg.active_vlm_model_id).ok_or_else(|| {
            "未安装本地视觉模型 (Qwen2.5-VL GGUF + mmproj)。请先在「插件市场」下载模型。".to_string()
        })?;

    // Check if already running with same model
    let existing_port = {
        let mut guard = vlm_server_slot().lock().map_err(|_| "lock poisoned".to_string())?;
        if let Some(ref mut state) = *guard {
            if state.model_id == model_id && matches!(state.child.try_wait(), Ok(None)) {
                state.last_used_at = Instant::now();
                state.idle_unload_secs = cfg.idle_unload_secs;
                Some(state.port)
            } else {
                None
            }
        } else {
            None
        }
    };
    if let Some(port) = existing_port {
        if check_llama_health(port) {
            return Ok((
                format!("http://127.0.0.1:{port}"),
                model_id,
                None,
                "llama.cpp".to_string(),
            ));
        }
    }
    stop_vlm_server();

    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("无法为 llama-server 分配本地端口: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("读取分配端口失败: {e}"))?
        .port();
    drop(listener);

    let mut cmd = Command::new(&bin);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    #[cfg(unix)]
    if let Some(parent) = bin.parent().filter(|p| !p.as_os_str().is_empty()) {
        #[cfg(target_os = "macos")]
        let env_key = "DYLD_LIBRARY_PATH";
        #[cfg(not(target_os = "macos"))]
        let env_key = "LD_LIBRARY_PATH";
        let prev = std::env::var(env_key).unwrap_or_default();
        let next = if prev.is_empty() {
            parent.to_string_lossy().to_string()
        } else {
            format!("{}:{prev}", parent.to_string_lossy())
        };
        cmd.env(env_key, next);
    }

    cmd.arg("-m")
        .arg(&model_path)
        .arg("--mmproj")
        .arg(&mmproj_path)
        .args([
            "--host",
            "127.0.0.1",
            "--port",
            &port.to_string(),
            "--n-gpu-layers",
            &cfg.gpu_layers.to_string(),
            "--ctx-size",
            "8192",
            "--parallel",
            "1",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 llama-server 失败: {e}"))?;

    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!(
                "llama-server 启动后意外退出 (exit {status})，请检查模型文件是否完整或内存是否充足"
            ));
        }
        if check_llama_health(port) {
            break;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err("llama-server 启动超时（60s 内未就绪）".to_string());
        }
        thread::sleep(Duration::from_millis(250));
    }

    let gen = VLM_GEN_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    {
        let mut guard = vlm_server_slot().lock().map_err(|_| "lock poisoned".to_string())?;
        *guard = Some(VlmServerState {
            child,
            port,
            model_id: model_id.clone(),
            last_used_at: Instant::now(),
            idle_unload_secs: cfg.idle_unload_secs,
            generation: gen,
        });
    }
    spawn_idle_reaper(gen, cfg.idle_unload_secs);

    Ok((
        format!("http://127.0.0.1:{port}"),
        model_id,
        None,
        "llama.cpp".to_string(),
    ))
}

#[derive(Debug, Clone)]
pub struct PlannedVisualWindow {
    pub index: usize,
    pub start_sec: f64,
    pub end_sec: f64,
    pub sample_times_sec: Vec<f64>,
}

fn round2(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    (v * 100.0).round() / 100.0
}

pub fn plan_visual_sample_windows(
    duration_sec: f64,
    silences: &[SilenceSegment],
    profile: &str,
    requested_window_sec: Option<f64>,
    max_windows: usize,
) -> Vec<PlannedVisualWindow> {
    if duration_sec <= 0.05 {
        return Vec::new();
    }
    let cap = max_windows.clamp(1, 240);
    let default_win = if profile.eq_ignore_ascii_case("general") {
        20.0
    } else {
        24.0
    };
    let mut win_sec = requested_window_sec.unwrap_or(default_win).clamp(4.0, 120.0);
    if (duration_sec / win_sec).ceil() as usize > cap {
        win_sec = (duration_sec / cap as f64).ceil().max(win_sec);
    }

    let safe_max_t = (duration_sec - 0.35).max(0.0);
    let mut windows = Vec::new();
    let mut t = 0.0;
    let mut idx = 1usize;

    while t < duration_sec - 0.05 && windows.len() < cap {
        let start = t;
        let end = (t + win_sec).min(duration_sec);
        let span = (end - start).max(0.1);

        let mut samples = Vec::with_capacity(4);
        for frac in [0.12, 0.38, 0.64, 0.88] {
            let ts = (start + span * frac).min(safe_max_t).max(0.0);
            samples.push(round2(ts));
        }

        // Prioritize midpoints of long silences (>= 1.5s) falling inside this window
        // so silent product demonstrations or screen-shares never get missed.
        let mut long_mids: Vec<f64> = silences
            .iter()
            .filter(|s| s.duration_sec >= 1.5 && s.end_sec > start && s.start_sec < end)
            .map(|s| ((s.start_sec.max(start) + s.end_sec.min(end)) * 0.5).min(safe_max_t))
            .collect();
        if let Some(mid) = long_mids.pop() {
            samples[2] = round2(mid.max(0.0));
            samples.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        }

        windows.push(PlannedVisualWindow {
            index: idx,
            start_sec: round2(start),
            end_sec: round2(end),
            sample_times_sec: samples,
        });
        idx += 1;
        t = end;
    }

    windows
}

fn encode_base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((bytes.len() + 2) / 3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = if chunk.len() > 1 { chunk[1] as usize } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as usize } else { 0 };
        out.push(TABLE[(b0 >> 2) & 0x3f] as char);
        out.push(TABLE[((b0 & 0x03) << 4) | ((b1 >> 4) & 0x0f)] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((b1 & 0x0f) << 2) | ((b2 >> 6) & 0x03)] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[b2 & 0x3f] as char);
        } else {
            out.push('=');
        }
    }
    out
}

fn extract_window_contact_sheet_jpeg(
    media_path: &str,
    sample_times: &[f64],
    out_jpeg: &Path,
) -> Result<Vec<u8>, String> {
    if sample_times.is_empty() {
        return Err("sample_times cannot be empty".to_string());
    }
    let mut ts = Vec::with_capacity(4);
    for i in 0..4 {
        let val = sample_times.get(i).copied().unwrap_or_else(|| *sample_times.last().unwrap());
        ts.push(format!("{val:.2}"));
    }

    let mut cmd = ffmpeg::ffmpeg_command()?;
    for t in &ts {
        cmd.arg("-ss").arg(t).arg("-i").arg(media_path);
    }
    let filter = "\
[0:v]scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2[v0];\
[1:v]scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2[v1];\
[2:v]scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2[v2];\
[3:v]scale=480:270:force_original_aspect_ratio=decrease,pad=480:270:(ow-iw)/2:(oh-ih)/2[v3];\
[v0][v1][v2][v3]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[out]";

    let out = cmd
        .args(["-hide_banner", "-loglevel", "error", "-filter_complex", filter])
        .args(["-map", "[out]", "-frames:v", "1", "-q:v", "5", "-y"])
        .arg(out_jpeg)
        .output()
        .map_err(|e| format!("FFmpeg 抽帧拼图启动失败: {e}"))?;

    if !out.status.success() || !out_jpeg.is_file() {
        return Err(format!(
            "FFmpeg 抽帧拼图失败: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    fs::read(out_jpeg).map_err(|e| format!("读取拼图 JPEG 失败: {e}"))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedVisualTag {
    pub shot_type: String,
    pub speaker_state: String,
    pub keep_hint: String,
    pub summary: String,
    pub ocr_keywords: Vec<String>,
}

fn strip_think_blocks(raw: &str) -> String {
    let mut text = raw.to_string();
    while let (Some(s), Some(e)) = (text.find("<think>"), text.find("</think>")) {
        if e > s {
            text.replace_range(s..e + "</think>".len(), "");
        } else {
            break;
        }
    }
    text
}

fn extract_first_json_object(raw: &str) -> Option<&str> {
    let start = raw.find('{')?;
    let mut depth = 0i32;
    let mut in_str = false;
    let mut escaped = false;
    for (offset, ch) in raw[start..].char_indices() {
        if in_str {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_str = false;
            }
            continue;
        }
        match ch {
            '"' => in_str = true,
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(&raw[start..=start + offset]);
                }
            }
            _ => {}
        }
    }
    None
}

pub fn parse_vlm_window_json(raw: &str) -> ParsedVisualTag {
    let cleaned = strip_think_blocks(raw);
    let trimmed = cleaned
        .trim()
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();

    if let Some(json_slice) = extract_first_json_object(trimmed) {
        if let Ok(val) = serde_json::from_str::<Value>(json_slice) {
            let get_str = |keys: &[&str], default: &str| -> String {
                for k in keys {
                    if let Some(s) = val.get(*k).and_then(|v| v.as_str()) {
                        let t = s.trim();
                        if !t.is_empty() {
                            return t.to_string();
                        }
                    }
                }
                default.to_string()
            };
            let ocr_keywords = val
                .get("ocrKeywords")
                .or_else(|| val.get("ocr_keywords"))
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| !s.is_empty())
                        .take(5)
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            return ParsedVisualTag {
                shot_type: get_str(&["shotType", "shot_type"], "talking-head"),
                speaker_state: get_str(&["speakerState", "speaker_state"], "unknown"),
                keep_hint: get_str(&["keepHint", "keep_hint"], "keep"),
                summary: get_str(&["summary", "description"], "画面正常"),
                ocr_keywords,
            };
        }
    }

    let brief: String = trimmed.chars().take(80).collect();
    ParsedVisualTag {
        shot_type: "unknown".to_string(),
        speaker_state: "unknown".to_string(),
        keep_hint: "keep".to_string(),
        summary: if brief.is_empty() {
            "未返回有效画面描述".to_string()
        } else {
            brief
        },
        ocr_keywords: Vec::new(),
    }
}

fn call_vlm_chat_completion(
    base_url: &str,
    model_name: &str,
    api_key: Option<&str>,
    jpeg_bytes: &[u8],
    prompt: &str,
) -> Result<String, String> {
    let endpoint = format!("{}/v1/chat/completions", base_url.trim_end_matches('/'));
    let data_url = format!("data:image/jpeg;base64,{}", encode_base64(jpeg_bytes));
    let payload = json!({
        "model": model_name,
        "temperature": 0.1,
        "max_tokens": 240,
        "messages": [
            {
                "role": "user",
                "content": [
                    { "type": "image_url", "image_url": { "url": data_url } },
                    { "type": "text", "text": prompt }
                ]
            }
        ]
    });

    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(120))
        .build();
    let mut req = agent.post(&endpoint).set("Content-Type", "application/json");
    if let Some(key) = api_key.filter(|k| !k.is_empty()) {
        req = req.set("Authorization", &format!("Bearer {key}"));
    }

    let payload_str = serde_json::to_string(&payload)
        .map_err(|e| format!("序列化视觉推理请求失败: {e}"))?;
    let resp = req
        .send_string(&payload_str)
        .map_err(|e| format!("视觉模型推理请求失败: {e}"))?;
    let resp_text = resp
        .into_string()
        .map_err(|e| format!("读取视觉模型响应失败: {e}"))?;
    let val: Value = serde_json::from_str(&resp_text)
        .map_err(|e| format!("解析视觉模型响应失败: {e}"))?;
    let content = val
        .get("choices")
        .and_then(|c| c.get(0))
        .and_then(|c| c.get("message"))
        .and_then(|m| m.get("content"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Ok(content)
}

fn format_mmss(sec: f64) -> String {
    let s = sec.max(0.0);
    let m = (s / 60.0).floor() as u64;
    let rem = s - (m as f64) * 60.0;
    format!("{m:02}:{rem:05.2}")
}

pub fn format_compact_visual_script(windows: &[VisualWindowTag]) -> String {
    let mut lines = Vec::with_capacity(windows.len());
    for w in windows {
        let ocr = if w.ocr_keywords.is_empty() {
            String::new()
        } else {
            format!(" | OCR: {}", w.ocr_keywords.join(", "))
        };
        lines.push(format!(
            "[V{:03} {}-{}] [{} | {} | {}] {}{}",
            w.index,
            format_mmss(w.start_sec),
            format_mmss(w.end_sec),
            w.shot_type,
            w.speaker_state,
            w.keep_hint,
            w.summary,
            ocr
        ));
    }
    lines.join("\n")
}

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in input.as_bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub fn media_index_visual_impl_in(
    base: &Path,
    opts: VisualIndexOptions,
    silences_hint: Option<&[SilenceSegment]>,
    progress_cb: Option<&dyn Fn(MediaIndexProgressEvent)>,
) -> Result<VisualIndexResult, String> {
    let raw_path = opts.path.trim();
    if raw_path.is_empty() {
        return Err("缺少视频路径 path".to_string());
    }
    let media_path = Path::new(raw_path);
    if !media_path.is_file() {
        return Err(format!("视频文件不存在: {raw_path}"));
    }

    let profile = opts
        .profile
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("talking-head")
        .to_string();
    let force = opts.force.unwrap_or(false);
    let max_windows = opts.max_windows.unwrap_or(120).clamp(1, 240);

    let probe = probe_media_path(raw_path)?;
    let duration_sec = probe
        .duration_sec
        .filter(|&d| d > 0.05)
        .ok_or_else(|| "无法探测视频时长".to_string())?;
    if !probe.has_video {
        return Err("输入文件不包含视频画面轨".to_string());
    }

    let cfg = load_config_in(base);
    let active_model_key = if cfg.backend_mode.eq_ignore_ascii_case("custom") {
        format!(
            "custom:{}",
            cfg.custom_model_name.as_deref().unwrap_or("default")
        )
    } else {
        cfg.active_vlm_model_id.clone()
    };

    let mtime_ms = fs::metadata(media_path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let cache_dir = visual_cache_dir_in(base);
    let _ = fs::create_dir_all(&cache_dir);
    let cache_key = format!(
        "{}|{}|{}|{}|{}|{}",
        raw_path,
        mtime_ms,
        profile,
        opts.window_sec.unwrap_or(0.0),
        max_windows,
        active_model_key
    );
    let cache_file = cache_dir.join(format!("{}.json", fnv1a_hex(&cache_key)));

    if !force && cache_file.is_file() {
        if let Ok(raw) = fs::read_to_string(&cache_file) {
            if let Ok(mut cached_res) = serde_json::from_str::<VisualIndexResult>(&raw) {
                cached_res.cached = true;
                cached_res.cache_path = Some(cache_file.to_string_lossy().to_string());
                if let Some(cb) = progress_cb {
                    cb(MediaIndexProgressEvent {
                        path: raw_path.to_string(),
                        stage: "completed".to_string(),
                        completed_windows: cached_res.window_count,
                        total_windows: cached_res.window_count,
                        message: "命中本地视觉索引缓存".to_string(),
                    });
                }
                return Ok(cached_res);
            }
        }
    }

    let owned_silences = if silences_hint.is_none() && probe.has_audio {
        detect_audio_silences_sync(raw_path.to_string(), Some(-38.0), Some(0.8), Some(0.1))
            .map(|r| r.silences)
            .unwrap_or_default()
    } else {
        Vec::new()
    };
    let silences = silences_hint.unwrap_or(&owned_silences);

    let planned = plan_visual_sample_windows(
        duration_sec,
        silences,
        &profile,
        opts.window_sec,
        max_windows,
    );
    if planned.is_empty() {
        return Err("未能生成有效的视觉采样窗口".to_string());
    }
    let effective_window_sec = planned
        .first()
        .map(|w| (w.end_sec - w.start_sec).max(0.1))
        .unwrap_or(24.0);

    if let Some(cb) = progress_cb {
        cb(MediaIndexProgressEvent {
            path: raw_path.to_string(),
            stage: "starting-vlm".to_string(),
            completed_windows: 0,
            total_windows: planned.len(),
            message: "正在拉起本地 Qwen2.5-VL 视觉引擎...".to_string(),
        });
    }

    let (base_url, model_name, api_key, engine_name) = ensure_vlm_server_ready_in(base, &cfg)?;

    let scratch_dir = local_ai_root_in(base)
        .join("cache")
        .join(format!("sheets-{}", std::process::id()));
    fs::create_dir_all(&scratch_dir).map_err(|e| format!("创建临时拼图目录失败: {e}"))?;

    let mut windows = Vec::with_capacity(planned.len());
    for (i, w) in planned.iter().enumerate() {
        if let Some(cb) = progress_cb {
            cb(MediaIndexProgressEvent {
                path: raw_path.to_string(),
                stage: "scanning".to_string(),
                completed_windows: i,
                total_windows: planned.len(),
                message: format!(
                    "正在分析第 {}/{} 段 ({}-{})...",
                    i + 1,
                    planned.len(),
                    format_mmss(w.start_sec),
                    format_mmss(w.end_sec)
                ),
            });
        }

        let sheet_path = scratch_dir.join(format!("sheet_{}.jpg", w.index));
        let jpeg_bytes =
            extract_window_contact_sheet_jpeg(raw_path, &w.sample_times_sec, &sheet_path)?;
        let _ = fs::remove_file(&sheet_path);

        let prompt = if profile.eq_ignore_ascii_case("general") {
            format!(
                "这是视频 {}-{} 区间按顺序拼成的2x2四格缩略图（左上是开始、右下是结束）。请严格返回单个 JSON 对象（不要输出多余文字）：{{\"shotType\":\"talking-head|screen-demo|b-roll|slides|product-closeup|mixed\",\"speakerState\":\"on-camera-confident|reading-script|hesitating-ng|silent-demonstration|off-camera|unknown\",\"keepHint\":\"keep|likely-ng|silent-demo-keep|cut-candidate\",\"summary\":\"不超过25字中文画面描述\",\"ocrKeywords\":[\"屏幕关键文字\"]}}",
                format_mmss(w.start_sec),
                format_mmss(w.end_sec)
            )
        } else {
            format!(
                "这是口播视频 {}-{} 区间按时间顺序的2x2四格图。请重点判断人物状态（是否自信看镜头、低头看稿、卡顿重录NG、或正在无声演示产品/切录屏）与屏幕文字。只返回单个 JSON：{{\"shotType\":\"talking-head|screen-demo|product-closeup|slides|b-roll|mixed\",\"speakerState\":\"on-camera-confident|reading-script|hesitating-ng|silent-demonstration|off-camera|unknown\",\"keepHint\":\"keep|likely-ng|silent-demo-keep|cut-candidate\",\"summary\":\"不超过25字中文总结\",\"ocrKeywords\":[\"关键标题\"]}}",
                format_mmss(w.start_sec),
                format_mmss(w.end_sec)
            )
        };

        let raw_reply = call_vlm_chat_completion(
            &base_url,
            &model_name,
            api_key.as_deref(),
            &jpeg_bytes,
            &prompt,
        )?;
        touch_vlm_last_used();
        let parsed = parse_vlm_window_json(&raw_reply);
        windows.push(VisualWindowTag {
            index: w.index,
            start_sec: w.start_sec,
            end_sec: w.end_sec,
            shot_type: parsed.shot_type,
            speaker_state: parsed.speaker_state,
            keep_hint: parsed.keep_hint,
            summary: parsed.summary,
            ocr_keywords: parsed.ocr_keywords,
            sample_times_sec: w.sample_times_sec.clone(),
        });
    }

    let _ = fs::remove_dir_all(&scratch_dir);
    let compact_visual_script = format_compact_visual_script(&windows);

    let result = VisualIndexResult {
        ok: true,
        path: raw_path.to_string(),
        profile,
        engine: engine_name,
        model_id: model_name,
        cached: false,
        duration_sec: round2(duration_sec),
        window_sec: round2(effective_window_sec),
        window_count: windows.len(),
        windows,
        compact_visual_script,
        cache_path: Some(cache_file.to_string_lossy().to_string()),
    };

    if let Ok(text) = serde_json::to_string_pretty(&result) {
        let _ = fs::write(&cache_file, text);
    }

    if let Some(cb) = progress_cb {
        cb(MediaIndexProgressEvent {
            path: raw_path.to_string(),
            stage: "completed".to_string(),
            completed_windows: result.window_count,
            total_windows: result.window_count,
            message: format!("视觉分镜索引完成（{} 段）", result.window_count),
        });
    }

    Ok(result)
}

pub fn build_fused_talking_head_timeline(
    duration_sec: f64,
    silence_report: Option<&SilenceReport>,
    transcript: Option<&TranscribeResult>,
    visual: Option<&VisualIndexResult>,
) -> String {
    let mut lines = Vec::new();
    lines.push(format!("## 素材融合索引（总时长 {}）", format_mmss(duration_sec)));

    if let Some(sr) = silence_report {
        let long_silences: Vec<&SilenceSegment> = sr
            .silences
            .iter()
            .filter(|s| s.duration_sec >= 1.2)
            .collect();
        lines.push(format!(
            "- 音频：{} 段人声（可保留 {:.1}s），{} 处停顿（其中 {} 处 >=1.2s）",
            sr.speech_segments.len(),
            sr.kept_speech_sec,
            sr.silences.len(),
            long_silences.len()
        ));

        if !long_silences.is_empty() {
            lines.push(String::new());
            lines.push("### 长静音与演示保护提示".to_string());
            for s in long_silences {
                let mid = (s.start_sec + s.end_sec) * 0.5;
                let visual_hit = visual.and_then(|vi| {
                    vi.windows
                        .iter()
                        .find(|w| mid >= w.start_sec && mid <= w.end_sec)
                });
                let advice = match visual_hit {
                    Some(w)
                        if w.keep_hint == "silent-demo-keep"
                            || w.shot_type == "screen-demo"
                            || w.shot_type == "product-closeup"
                            || w.speaker_state == "silent-demonstration" =>
                    {
                        format!("⚠️ 疑似无声演示，请勿直接砍掉（{} · {}）", w.shot_type, w.summary)
                    }
                    Some(w) => format!("可裁静音（{} · {}）", w.keep_hint, w.summary),
                    None => "可裁静音（无视觉标签）".to_string(),
                };
                lines.push(format!(
                    "- [{}-{}] ({:.2}s) {}",
                    format_mmss(s.start_sec),
                    format_mmss(s.end_sec),
                    s.duration_sec,
                    advice
                ));
            }
        }
    }

    if let Some(vi) = visual {
        lines.push(String::new());
        lines.push(format!(
            "### 视觉分镜与 NG 状态（{} / {}）",
            vi.engine, vi.model_id
        ));
        lines.push(vi.compact_visual_script.clone());
    }

    if let Some(tr) = transcript {
        lines.push(String::new());
        lines.push(format!(
            "### 语音转写逐句脚本（{} · {} 句）",
            tr.engine, tr.segment_count
        ));
        lines.push(tr.compact_script.clone());
    }

    lines.join("\n")
}

pub fn media_analyze_talking_head_impl_in(
    base: &Path,
    opts: TalkingHeadAnalysisOptions,
    progress_cb: Option<&dyn Fn(MediaIndexProgressEvent)>,
) -> Result<TalkingHeadAnalysisResult, String> {
    let raw_path = opts.path.trim();
    if raw_path.is_empty() {
        return Err("缺少视频路径 path".to_string());
    }
    let probe = probe_media_path(raw_path)?;
    if !probe.exists {
        return Err(format!("文件不存在: {raw_path}"));
    }
    let duration_sec = probe.duration_sec.unwrap_or(0.0);

    let silence_report = if probe.has_audio {
        detect_audio_silences_sync(
            raw_path.to_string(),
            opts.threshold_db,
            opts.min_silence_sec,
            Some(0.10),
        )
        .ok()
    } else {
        None
    };

    let mut asr_error = None;
    let transcript = if probe.has_audio {
        match transcribe_media_impl(TranscribeOptions {
            path: raw_path.to_string(),
            subtitle_path: opts.subtitle_path.clone(),
            language: opts.language.clone(),
            model: opts.asr_model.clone(),
            force_transcribe: opts.force,
        }) {
            Ok(tr) => Some(tr),
            Err(err) => {
                asr_error = Some(err);
                None
            }
        }
    } else {
        asr_error = Some("素材不含音频轨".to_string());
        None
    };

    let want_visual = opts.include_visual.unwrap_or(true);
    let mut visual_error = None;
    let visual_index = if want_visual && probe.has_video {
        let sil_slice = silence_report.as_ref().map(|r| r.silences.as_slice());
        match media_index_visual_impl_in(
            base,
            VisualIndexOptions {
                path: raw_path.to_string(),
                profile: Some("talking-head".to_string()),
                window_sec: opts.window_sec,
                max_windows: opts.max_windows,
                force: opts.force,
            },
            sil_slice,
            progress_cb,
        ) {
            Ok(vi) => Some(vi),
            Err(err) => {
                visual_error = Some(err);
                None
            }
        }
    } else {
        if !want_visual {
            visual_error = Some("已跳过视觉分析".to_string());
        } else {
            visual_error = Some("素材不含视频画面轨".to_string());
        }
        None
    };

    let fused = build_fused_talking_head_timeline(
        duration_sec,
        silence_report.as_ref(),
        transcript.as_ref(),
        visual_index.as_ref(),
    );

    Ok(TalkingHeadAnalysisResult {
        ok: true,
        path: raw_path.to_string(),
        duration_sec: round2(duration_sec),
        asr_available: transcript.is_some(),
        asr_engine: transcript.as_ref().map(|t| t.engine.clone()),
        asr_error,
        visual_available: visual_index.is_some(),
        visual_engine: visual_index.as_ref().map(|v| v.engine.clone()),
        visual_error,
        silence_report,
        transcript,
        visual_index,
        fused_compact_timeline: fused,
    })
}

#[cfg(target_os = "windows")]
fn probe_total_ram_bytes() -> u64 {
    #[repr(C)]
    struct MemoryStatusEx {
        dw_length: u32,
        dw_memory_load: u32,
        ull_total_phys: u64,
        ull_avail_phys: u64,
        ull_total_page_file: u64,
        ull_avail_page_file: u64,
        ull_total_virtual: u64,
        ull_avail_virtual: u64,
        ull_avail_extended_virtual: u64,
    }
    extern "system" {
        fn GlobalMemoryStatusEx(lp_buffer: *mut MemoryStatusEx) -> i32;
    }
    let mut ms = MemoryStatusEx {
        dw_length: std::mem::size_of::<MemoryStatusEx>() as u32,
        dw_memory_load: 0,
        ull_total_phys: 0,
        ull_avail_phys: 0,
        ull_total_page_file: 0,
        ull_avail_page_file: 0,
        ull_total_virtual: 0,
        ull_avail_virtual: 0,
        ull_avail_extended_virtual: 0,
    };
    let ok = unsafe { GlobalMemoryStatusEx(&mut ms) };
    if ok != 0 {
        ms.ull_total_phys
    } else {
        0
    }
}

#[cfg(target_os = "macos")]
fn probe_total_ram_bytes() -> u64 {
    Command::new("sysctl")
        .args(["-n", "hw.memsize"])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| String::from_utf8_lossy(&o.stdout).trim().parse::<u64>().ok())
        .unwrap_or(0)
}

#[cfg(target_os = "linux")]
fn probe_total_ram_bytes() -> u64 {
    let Ok(text) = fs::read_to_string("/proc/meminfo") else {
        return 0;
    };
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            let kb = rest
                .split_whitespace()
                .next()
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(0);
            return kb.saturating_mul(1024);
        }
    }
    0
}

#[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
fn probe_total_ram_bytes() -> u64 {
    0
}

fn probe_nvidia_smi() -> Option<(String, u64)> {
    let mut cmd = Command::new("nvidia-smi");
    cmd.args([
        "--query-gpu=name,memory.total",
        "--format=csv,noheader,nounits",
    ]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let mut best: Option<(String, u64)> = None;
    for line in text.lines() {
        let mut parts = line.splitn(2, ',');
        let name = parts.next()?.trim().to_string();
        let mib = parts.next()?.trim().parse::<u64>().ok()?;
        let bytes = mib.saturating_mul(1024 * 1024);
        if best.as_ref().map(|(_, b)| bytes > *b).unwrap_or(true) {
            best = Some((name, bytes));
        }
    }
    best
}

#[cfg(target_os = "windows")]
fn probe_windows_registry_gpu() -> Option<(String, u64)> {
    let script = r#"
$bestName = ''; $bestMem = 0;
Get-ItemProperty -Path 'HKLM:\SYSTEM\ControlSet001\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}\0*' -ErrorAction SilentlyContinue | ForEach-Object {
  $m = $_.'HardwareInformation.qwMemorySize'
  if ($m -is [uint64] -or $m -is [int64] -or $m -is [int]) {
    $mv = [uint64]$m
    if ($mv -gt $bestMem -and $_.DriverDesc) {
      $bestMem = $mv
      $bestName = [string]$_.DriverDesc
    }
  }
}
if ($bestMem -gt 0) { Write-Output "$bestName|$bestMem" }
"#;
    let mut cmd = Command::new("powershell");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let line = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let (name, bytes_str) = line.split_once('|')?;
    let bytes = bytes_str.trim().parse::<u64>().ok()?;
    if bytes > 0 && !name.trim().is_empty() {
        Some((name.trim().to_string(), bytes))
    } else {
        None
    }
}

pub fn detect_host_hardware() -> HostHardwareInfo {
    static CACHE: OnceLock<HostHardwareInfo> = OnceLock::new();
    CACHE
        .get_or_init(|| {
            let os = std::env::consts::OS.to_string();
            let arch = std::env::consts::ARCH.to_string();
            let total_ram_bytes = probe_total_ram_bytes();

            #[cfg(target_os = "macos")]
            {
                let unified_memory = arch == "aarch64";
                let gpu_name = Command::new("sysctl")
                    .args(["-n", "machdep.cpu.brand_string"])
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                    .filter(|s| !s.is_empty());
                let gpu_vram_bytes = if unified_memory { total_ram_bytes } else { 0 };
                HostHardwareInfo {
                    os,
                    arch,
                    total_ram_bytes,
                    gpu_name,
                    gpu_vram_bytes,
                    unified_memory,
                }
            }

            #[cfg(target_os = "windows")]
            {
                let gpu = probe_nvidia_smi().or_else(probe_windows_registry_gpu);
                let (gpu_name, gpu_vram_bytes) = match gpu {
                    Some((n, b)) => (Some(n), b),
                    None => (None, 0),
                };
                HostHardwareInfo {
                    os,
                    arch,
                    total_ram_bytes,
                    gpu_name,
                    gpu_vram_bytes,
                    unified_memory: false,
                }
            }

            #[cfg(not(any(target_os = "macos", target_os = "windows")))]
            {
                let (gpu_name, gpu_vram_bytes) = match probe_nvidia_smi() {
                    Some((n, b)) => (Some(n), b),
                    None => (None, 0),
                };
                HostHardwareInfo {
                    os,
                    arch,
                    total_ram_bytes,
                    gpu_name,
                    gpu_vram_bytes,
                    unified_memory: false,
                }
            }
        })
        .clone()
}

pub fn build_status_in(base: &Path) -> LocalAiStatusDto {
    let config = load_config_in(base);
    let llama_bin = resolve_llama_server_path_in(base);
    let (vlm_running, vlm_port, vlm_running_model_id) = current_vlm_runtime_info();
    let vlm_models: Vec<LocalModelPresetDto> = VLM_PRESETS
        .iter()
        .map(|s| inspect_preset_installed(base, s, &config.active_vlm_model_id))
        .collect();
    let has_installed_vlm = vlm_models.iter().any(|m| m.installed);
    let vlm_ready_for_scan = if config.backend_mode.eq_ignore_ascii_case("custom") {
        config
            .custom_base_url
            .as_deref()
            .map(|u| u.starts_with("http://") || u.starts_with("https://"))
            .unwrap_or(false)
    } else {
        llama_bin.is_some() && has_installed_vlm
    };

    let whisper_bin = resolve_whisper_cpp_path();
    let whisper_models: Vec<LocalModelPresetDto> = WHISPER_PRESETS
        .iter()
        .map(|s| inspect_preset_installed(base, s, &config.active_whisper_model_id))
        .collect();
    let has_installed_whisper =
        whisper_models.iter().any(|m| m.installed) || !list_installed_whisper_cpp_models().is_empty();
    let whisper_ready = whisper_bin.is_some() && has_installed_whisper;

    let root_dir = local_ai_root_in(base);
    let disk_usage_bytes = dir_size_bytes(&root_dir);
    let hardware = detect_host_hardware();

    LocalAiStatusDto {
        config,
        hardware,
        llama_server_available: llama_bin.is_some(),
        llama_server_path: llama_bin.map(|p| p.to_string_lossy().to_string()),
        vlm_running,
        vlm_port,
        vlm_running_model_id,
        vlm_ready_for_scan,
        vlm_models,
        whisper_runtime_available: whisper_bin.is_some(),
        whisper_runtime_path: whisper_bin.map(|p| p.to_string_lossy().to_string()),
        whisper_ready,
        whisper_models,
        storage_dir: root_dir.to_string_lossy().to_string(),
        disk_usage_bytes,
    }
}

#[tauri::command]
pub fn local_ai_status() -> LocalAiStatusDto {
    build_status_in(&pie_home_dir())
}

#[tauri::command]
pub fn local_ai_save_config(patch: LocalAiConfigPatch) -> Result<LocalAiStatusDto, String> {
    let base = pie_home_dir();
    let mut cfg = load_config_in(&base);
    let prev_vlm = cfg.active_vlm_model_id.clone();
    let prev_gpu = cfg.gpu_layers;

    if let Some(m) = patch.backend_mode {
        if m == "builtin" || m == "custom" {
            cfg.backend_mode = m;
        }
    }
    if let Some(u) = patch.custom_base_url {
        let trimmed = u.trim().to_string();
        cfg.custom_base_url = if trimmed.is_empty() { None } else { Some(trimmed) };
    }
    if let Some(n) = patch.custom_model_name {
        let trimmed = n.trim().to_string();
        cfg.custom_model_name = if trimmed.is_empty() { None } else { Some(trimmed) };
    }
    if let Some(k) = patch.custom_api_key {
        let trimmed = k.trim().to_string();
        cfg.custom_api_key = if trimmed.is_empty() { None } else { Some(trimmed) };
    }
    if let Some(v) = patch.active_vlm_model_id {
        if !v.trim().is_empty() {
            cfg.active_vlm_model_id = v.trim().to_string();
        }
    }
    if let Some(w) = patch.active_whisper_model_id {
        if !w.trim().is_empty() {
            cfg.active_whisper_model_id = w.trim().to_string();
        }
    }
    if let Some(mm) = patch.mirror_mode {
        if mm == "hf-mirror" || mm == "huggingface" {
            cfg.mirror_mode = mm;
        }
    }
    if let Some(idle) = patch.idle_unload_secs {
        cfg.idle_unload_secs = idle.min(7200);
    }
    if let Some(gl) = patch.gpu_layers {
        cfg.gpu_layers = gl.clamp(0, 999);
    }

    save_config_in(&base, &cfg)?;
    if cfg.active_vlm_model_id != prev_vlm || cfg.gpu_layers != prev_gpu {
        stop_vlm_server();
    }
    Ok(build_status_in(&base))
}

#[tauri::command]
pub fn local_ai_download_runtime(
    runtime_id: String,
    explicit_url: Option<String>,
) -> Result<DownloadTaskSnapshot, String> {
    let base = pie_home_dir();
    let mgr = global_download_manager();
    match runtime_id.trim() {
        "llama-cpp" => {
            let expected = if cfg!(target_os = "windows") {
                vec!["llama-server.exe".to_string()]
            } else {
                vec!["llama-server".to_string()]
            };
            mgr.enqueue_local_ai_runtime(
                "llama-cpp".to_string(),
                "llama.cpp 视觉推理引擎 (llama-server)".to_string(),
                "ggml-org/llama.cpp".to_string(),
                explicit_url,
                runtime_dir_in(&base, "llama-cpp"),
                expected,
            )
        }
        "whisper-cpp" => {
            let expected = if cfg!(target_os = "windows") {
                vec!["whisper-cli.exe".to_string(), "main.exe".to_string()]
            } else {
                vec![
                    "whisper-cli".to_string(),
                    "whisper-cpp".to_string(),
                    "main".to_string(),
                ]
            };
            mgr.enqueue_local_ai_runtime(
                "whisper-cpp".to_string(),
                "whisper.cpp 原生高速转写引擎".to_string(),
                "ggml-org/whisper.cpp".to_string(),
                explicit_url,
                runtime_dir_in(&base, "whisper-cpp"),
                expected,
            )
        }
        other => Err(format!("不支持的本地 AI 运行时: {other}")),
    }
}

#[tauri::command]
pub fn local_ai_download_model(model_id: String) -> Result<DownloadTaskSnapshot, String> {
    let spec = find_preset_by_id(model_id.trim())
        .ok_or_else(|| format!("未找到内置模型预设: {model_id}"))?;
    let base = pie_home_dir();
    let cfg = load_config_in(&base);
    let dest_dir = models_dir_in(&base, spec.category).join(spec.id);

    let files: Vec<ModelFileSpec> = spec
        .files
        .iter()
        .map(|(label, fname, approx)| {
            let (url, fallbacks) = build_hf_urls(spec.repo, fname, &cfg.mirror_mode);
            ModelFileSpec {
                label: (*label).to_string(),
                file_name: (*fname).to_string(),
                url,
                fallback_urls: fallbacks,
                expected_sha256: None,
                size_hint: Some(*approx),
            }
        })
        .collect();

    global_download_manager().enqueue_model_bundle(
        spec.id.to_string(),
        spec.category.to_string(),
        spec.name.to_string(),
        Some(format!("{} · {}", spec.quantization, spec.repo)),
        dest_dir,
        files,
        json!({
            "repo": spec.repo,
            "license": spec.license,
            "quantization": spec.quantization,
        }),
    )
}

#[tauri::command]
pub fn local_ai_delete_model(model_id: String) -> Result<LocalAiStatusDto, String> {
    let spec = find_preset_by_id(model_id.trim())
        .ok_or_else(|| format!("未找到内置模型预设: {model_id}"))?;
    let base = pie_home_dir();
    let (_, _, running_id) = current_vlm_runtime_info();
    if running_id.as_deref() == Some(spec.id) {
        stop_vlm_server();
    }
    let dir = models_dir_in(&base, spec.category).join(spec.id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除模型目录失败: {e}"))?;
    }
    Ok(build_status_in(&base))
}

#[tauri::command]
pub async fn local_ai_start_vlm() -> Result<LocalAiStatusDto, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let base = pie_home_dir();
        let cfg = load_config_in(&base);
        ensure_vlm_server_ready_in(&base, &cfg)?;
        Ok(build_status_in(&base))
    })
    .await
    .map_err(|e| format!("local_ai_start_vlm task failed: {e}"))?
}

#[tauri::command]
pub fn local_ai_stop_vlm() -> LocalAiStatusDto {
    stop_vlm_server();
    build_status_in(&pie_home_dir())
}

#[tauri::command]
pub async fn media_index_visual<R: tauri::Runtime>(
    app: AppHandle<R>,
    options: VisualIndexOptions,
) -> Result<VisualIndexResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = pie_home_dir();
        media_index_visual_impl_in(&base, options, None, Some(&|ev| {
            let _ = app.emit(MEDIA_INDEX_PROGRESS_EVENT, &ev);
        }))
    })
    .await
    .map_err(|e| format!("media_index_visual task failed: {e}"))?
}

#[tauri::command]
pub async fn media_analyze_talking_head<R: tauri::Runtime>(
    app: AppHandle<R>,
    options: TalkingHeadAnalysisOptions,
) -> Result<TalkingHeadAnalysisResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let base = pie_home_dir();
        media_analyze_talking_head_impl_in(&base, options, Some(&|ev| {
            let _ = app.emit(MEDIA_INDEX_PROGRESS_EVENT, &ev);
        }))
    })
    .await
    .map_err(|e| format!("media_analyze_talking_head task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Read, Write};

    #[test]
    fn plans_visual_windows_with_silence_midpoints_and_cap() {
        let silences = vec![SilenceSegment {
            start_sec: 10.0,
            end_sec: 16.0,
            duration_sec: 6.0,
        }];
        let windows = plan_visual_sample_windows(48.0, &silences, "talking-head", Some(24.0), 120);
        assert_eq!(windows.len(), 2);
        assert_eq!(windows[0].sample_times_sec.len(), 4);
        assert!(windows[0].sample_times_sec.contains(&13.0));

        // Capped max_windows expands window step cleanly
        let capped = plan_visual_sample_windows(3600.0, &[], "talking-head", Some(24.0), 60);
        assert!(capped.len() <= 60);
        assert!(capped.last().unwrap().end_sec >= 3599.0);
    }

    #[test]
    fn parses_vlm_json_fenced_and_prose_fallback() {
        let fenced = r#"<think>thinking</think>
```json
{
  "shotType": "screen-demo",
  "speakerState": "silent-demonstration",
  "keepHint": "silent-demo-keep",
  "summary": "展示 Pie AICut 时间轴剪辑界面",
  "ocrKeywords": ["Pie AICut", "WebGPU"]
}
```"#;
        let parsed = parse_vlm_window_json(fenced);
        assert_eq!(parsed.shot_type, "screen-demo");
        assert_eq!(parsed.speaker_state, "silent-demonstration");
        assert_eq!(parsed.keep_hint, "silent-demo-keep");
        assert_eq!(parsed.ocr_keywords, vec!["Pie AICut", "WebGPU"]);

        let plain = parse_vlm_window_json("主讲人正在低头翻看提词器讲稿");
        assert_eq!(plain.shot_type, "unknown");
        assert!(plain.summary.contains("主讲人正在低头翻看提词器讲稿"));
    }

    #[test]
    fn builds_fused_talking_head_timeline_preserving_silent_demos() {
        let sr = SilenceReport {
            duration_sec: 30.0,
            sample_rate: 16000,
            silences: vec![
                SilenceSegment {
                    start_sec: 4.0,
                    end_sec: 7.0,
                    duration_sec: 3.0,
                },
                SilenceSegment {
                    start_sec: 20.0,
                    end_sec: 22.0,
                    duration_sec: 2.0,
                },
            ],
            speech_segments: vec![SilenceSegment {
                start_sec: 0.0,
                end_sec: 4.0,
                duration_sec: 4.0,
            }],
            kept_speech_sec: 25.0,
            trim_ratio: 0.167,
        };
        let vi = VisualIndexResult {
            ok: true,
            path: "demo.mp4".to_string(),
            profile: "talking-head".to_string(),
            engine: "llama.cpp".to_string(),
            model_id: "qwen2.5-vl-7b-q4".to_string(),
            cached: false,
            duration_sec: 30.0,
            window_sec: 15.0,
            window_count: 2,
            windows: vec![
                VisualWindowTag {
                    index: 1,
                    start_sec: 0.0,
                    end_sec: 15.0,
                    shot_type: "product-closeup".to_string(),
                    speaker_state: "silent-demonstration".to_string(),
                    keep_hint: "silent-demo-keep".to_string(),
                    summary: "双手举起麦克风展示接口".to_string(),
                    ocr_keywords: vec![],
                    sample_times_sec: vec![2.0, 5.5, 10.0, 13.0],
                },
                VisualWindowTag {
                    index: 2,
                    start_sec: 15.0,
                    end_sec: 30.0,
                    shot_type: "talking-head".to_string(),
                    speaker_state: "hesitating-ng".to_string(),
                    keep_hint: "likely-ng".to_string(),
                    summary: "卡壳停顿后准备重说".to_string(),
                    ocr_keywords: vec![],
                    sample_times_sec: vec![17.0, 21.0, 25.0, 28.0],
                },
            ],
            compact_visual_script: "[V001 00:00.00-00:15.00] [product-closeup | silent-demonstration | silent-demo-keep] 双手举起麦克风展示接口".to_string(),
            cache_path: None,
        };

        let timeline = build_fused_talking_head_timeline(30.0, Some(&sr), None, Some(&vi));
        assert!(timeline.contains("疑似无声演示，请勿直接砍掉"));
        assert!(timeline.contains("product-closeup"));
        assert!(timeline.contains("likely-ng"));
    }

    #[test]
    fn indexes_visual_windows_against_mock_openai_server_and_caches() {
        let caps = ffmpeg::probe_ffmpeg_sync(Some(false));
        if !caps.available || !caps.ffprobe_available {
            return;
        }

        let tmp = std::env::temp_dir().join(format!(
            "pie-aicut-local-ai-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let video_path = tmp.join("sample.mp4");
        let gen = ffmpeg::ffmpeg_command()
            .unwrap()
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "testsrc=size=320x180:rate=10:duration=4",
                "-c:v",
                "libx264",
                "-pix_fmt",
                "yuv420p",
            ])
            .arg(&video_path)
            .output()
            .unwrap();
        assert!(gen.status.success(), "synthetic mp4 failed");

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let srv = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut content_len = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                let trimmed = line.trim();
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("Content-Length") {
                        content_len = v.trim().parse().unwrap_or(0);
                    }
                }
            }
            let mut body_buf = vec![0u8; content_len];
            if content_len > 0 {
                reader.read_exact(&mut body_buf).unwrap();
            }
            let resp_body = r#"{"choices":[{"message":{"content":"{\"shotType\":\"talking-head\",\"speakerState\":\"on-camera-confident\",\"keepHint\":\"keep\",\"summary\":\"主讲人正对镜头讲解\",\"ocrKeywords\":[\"测试\"]}"}}]}"#;
            let hdr = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                resp_body.len()
            );
            stream.write_all(hdr.as_bytes()).unwrap();
            stream.write_all(resp_body.as_bytes()).unwrap();
        });

        let home = tmp.join("home");
        save_config_in(
            &home,
            &LocalAiConfig {
                backend_mode: "custom".to_string(),
                custom_base_url: Some(format!("http://127.0.0.1:{port}")),
                custom_model_name: Some("mock-qwen2.5-vl".to_string()),
                ..LocalAiConfig::default()
            },
        )
        .unwrap();

        let res1 = media_index_visual_impl_in(
            &home,
            VisualIndexOptions {
                path: video_path.to_string_lossy().to_string(),
                profile: Some("talking-head".to_string()),
                window_sec: Some(24.0),
                max_windows: Some(10),
                force: Some(false),
            },
            None,
            None,
        )
        .unwrap();
        srv.join().unwrap();

        assert!(!res1.cached);
        assert_eq!(res1.window_count, 1);
        assert_eq!(res1.windows[0].shot_type, "talking-head");
        assert_eq!(res1.windows[0].keep_hint, "keep");

        // Second call must hit disk cache without touching mock server
        let res2 = media_index_visual_impl_in(
            &home,
            VisualIndexOptions {
                path: video_path.to_string_lossy().to_string(),
                profile: Some("talking-head".to_string()),
                window_sec: Some(24.0),
                max_windows: Some(10),
                force: Some(false),
            },
            None,
            None,
        )
        .unwrap();
        assert!(res2.cached);
        assert_eq!(res2.window_count, 1);

        let _ = fs::remove_dir_all(&tmp);
    }
}
