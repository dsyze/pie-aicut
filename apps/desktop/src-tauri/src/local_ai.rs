use crate::assets::pie_home_dir;
use crate::audio_qc::{detect_audio_silences_sync, SilenceReport, SilenceSegment};
use crate::downloads::{global_download_manager, DownloadTaskSnapshot, ModelFileSpec};
use crate::ffmpeg;
use crate::inspect_media::probe_media_path;
use crate::transcribe::{
    list_installed_whisper_cpp_models, resolve_whisper_cpp_path, transcribe_media_impl,
    TranscribeOptions, TranscribeResult, TranscriptSegment,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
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

fn default_tts_backend_mode() -> String {
    "builtin".to_string()
}

fn default_active_tts_model() -> String {
    "kokoro-v1.1-zh-int8".to_string()
}

fn default_active_tts_voice() -> String {
    "zf_001".to_string()
}

fn default_tts_speed() -> f64 {
    1.0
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
    #[serde(default = "default_tts_backend_mode")]
    pub tts_backend_mode: String, // "builtin" | "custom"
    #[serde(default = "default_active_tts_model")]
    pub active_tts_model_id: String,
    #[serde(default = "default_active_tts_voice")]
    pub active_tts_voice_id: String,
    #[serde(default = "default_tts_speed")]
    pub tts_speed: f64,
    #[serde(default)]
    pub tts_custom_base_url: Option<String>,
    #[serde(default)]
    pub tts_custom_model_name: Option<String>,
    #[serde(default)]
    pub tts_custom_voice_name: Option<String>,
    #[serde(default)]
    pub tts_custom_api_key: Option<String>,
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
            tts_backend_mode: default_tts_backend_mode(),
            active_tts_model_id: default_active_tts_model(),
            active_tts_voice_id: default_active_tts_voice(),
            tts_speed: default_tts_speed(),
            tts_custom_base_url: None,
            tts_custom_model_name: None,
            tts_custom_voice_name: None,
            tts_custom_api_key: None,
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
    pub tts_backend_mode: Option<String>,
    pub active_tts_model_id: Option<String>,
    pub active_tts_voice_id: Option<String>,
    pub tts_speed: Option<f64>,
    pub tts_custom_base_url: Option<String>,
    pub tts_custom_model_name: Option<String>,
    pub tts_custom_voice_name: Option<String>,
    pub tts_custom_api_key: Option<String>,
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
pub struct TtsVoicePresetDto {
    pub id: String,
    pub sid: usize,
    pub name: String,
    pub language: String,
    pub gender: String,
    pub style: String,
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
    pub tts_runtime_available: bool,
    pub tts_runtime_path: Option<String>,
    pub tts_ready: bool,
    pub tts_models: Vec<LocalModelPresetDto>,
    pub tts_voices: Vec<TtsVoicePresetDto>,
    pub storage_dir: String,
    pub disk_usage_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TtsCaptionCue {
    pub text: String,
    pub start: f64,
    pub end: f64,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TtsSynthesizeOptions {
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub segments: Option<Vec<String>>,
    pub output_path: Option<String>,
    pub voice_id: Option<String>,
    pub speed: Option<f64>,
    pub model_id: Option<String>,
    pub return_base64: Option<bool>,
    pub return_captions: Option<bool>,
    pub caption_max_chars: Option<usize>,
    pub sentence_pause_ms: Option<u32>,
    #[serde(default)]
    pub pronunciations: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TtsPronunciationConfig {
    #[serde(default)]
    pub entries: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TtsSynthesizeResult {
    pub ok: bool,
    pub path: String,
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub engine: String,
    pub model_id: String,
    pub voice_id: String,
    pub speed: f64,
    pub chunk_count: usize,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub captions: Vec<TtsCaptionCue>,
    pub caption_alignment: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub audio_base64: Option<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orientation_hint: Option<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orientation_hint: Option<String>,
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
    pub prompt: Option<String>,
    pub hotwords: Option<Vec<String>>,
    pub include_visual: Option<bool>,
    pub window_sec: Option<f64>,
    pub max_windows: Option<usize>,
    pub threshold_db: Option<f64>,
    pub min_silence_sec: Option<f64>,
    pub force: Option<bool>,
}

impl TalkingHeadAnalysisOptions {
    fn transcribe_options(&self) -> TranscribeOptions {
        TranscribeOptions {
            path: self.path.trim().to_string(),
            subtitle_path: self.subtitle_path.clone(),
            language: self.language.clone(),
            model: self.asr_model.clone(),
            prompt: self.prompt.clone(),
            hotwords: self.hotwords.clone(),
            force_transcribe: self.force,
            snap_to_silence: Some(true),
        }
    }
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
    #[serde(default)]
    pub repeat_takes: Vec<RepeatTake>,
    pub fused_compact_timeline: String,
}

/// Source-time ranges for review only. An intentional repetition may be worth keeping.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RepeatTake {
    pub phrase: String,
    pub takes: Vec<[f64; 2]>,
    pub suggested_keep: [f64; 2],
    pub estimated: bool,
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

const TTS_PRESETS: &[PresetSpec] = &[
    PresetSpec {
        id: "kokoro-v1.1-zh-int8",
        category: "tts",
        name: "Kokoro v1.1 中英多音色 (INT8 推荐)",
        description: "内置 103 种中英男女预置音色，免 Python、CPU 秒级出声，适合教程与知识科普配音",
        repo: "k2-fsa/sherpa-onnx",
        license: "Apache-2.0",
        quantization: "INT8",
        approx_bytes: 147_052_523,
        recommended: true,
        files: &[(
            "Kokoro v1.1 INT8 语音包",
            "kokoro-int8-multi-lang-v1_1.tar.bz2",
            147_052_523,
        )],
    },
    PresetSpec {
        id: "kokoro-v1.1-zh-fp32",
        category: "tts",
        name: "Kokoro v1.1 中英多音色 (FP32 高精版)",
        description: "全精度音质更饱满、齿音与气口停顿更细腻，适合正式成片配音（约 348 MB）",
        repo: "k2-fsa/sherpa-onnx",
        license: "Apache-2.0",
        quantization: "FP32",
        approx_bytes: 364_855_331,
        recommended: false,
        files: &[(
            "Kokoro v1.1 FP32 语音包",
            "kokoro-multi-lang-v1_1.tar.bz2",
            364_855_331,
        )],
    },
];

struct CuratedKokoroVoice {
    id: &'static str,
    fallback_sid: usize,
    name: &'static str,
    language: &'static str,
    gender: &'static str,
    style: &'static str,
}

const CURATED_KOKORO_VOICES: &[CuratedKokoroVoice] = &[
    CuratedKokoroVoice { id: "zf_001", fallback_sid: 3, name: "清澈女声 (zf_001)", language: "zh+en", gender: "female", style: "清晰自然 · 推荐" },
    CuratedKokoroVoice { id: "zf_002", fallback_sid: 4, name: "温柔女声 (zf_002)", language: "zh+en", gender: "female", style: "温和叙述" },
    CuratedKokoroVoice { id: "zf_003", fallback_sid: 5, name: "知性女声 (zf_003)", language: "zh+en", gender: "female", style: "科普/课程" },
    CuratedKokoroVoice { id: "zf_004", fallback_sid: 6, name: "活力女声 (zf_004)", language: "zh+en", gender: "female", style: "轻快解说" },
    CuratedKokoroVoice { id: "zf_005", fallback_sid: 7, name: "播音女声 (zf_005)", language: "zh+en", gender: "female", style: "标准资讯" },
    CuratedKokoroVoice { id: "zf_008", fallback_sid: 10, name: "故事女声 (zf_008)", language: "zh+en", gender: "female", style: "细腻口播" },
    CuratedKokoroVoice { id: "zm_009", fallback_sid: 59, name: "沉稳男声 (zm_009)", language: "zh+en", gender: "male", style: "中音稳定 · 推荐" },
    CuratedKokoroVoice { id: "zm_010", fallback_sid: 60, name: "磁性男声 (zm_010)", language: "zh+en", gender: "male", style: "低沉质感" },
    CuratedKokoroVoice { id: "zm_011", fallback_sid: 61, name: "青年男声 (zm_011)", language: "zh+en", gender: "male", style: "教程解说" },
    CuratedKokoroVoice { id: "zm_012", fallback_sid: 62, name: "纪录片男声 (zm_012)", language: "zh+en", gender: "male", style: "庄重叙事" },
    CuratedKokoroVoice { id: "zm_015", fallback_sid: 65, name: "温和男声 (zm_015)", language: "zh+en", gender: "male", style: "亲切口播" },
    CuratedKokoroVoice { id: "af_maple", fallback_sid: 0, name: "Maple 美式女声", language: "en", gender: "female", style: "English US" },
    CuratedKokoroVoice { id: "af_sol", fallback_sid: 1, name: "Sol 活力英文", language: "en", gender: "female", style: "English US" },
    CuratedKokoroVoice { id: "bf_vale", fallback_sid: 2, name: "Vale 英式女声", language: "en", gender: "female", style: "English UK" },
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

fn tts_preview_dir_in(base: &Path) -> PathBuf {
    local_ai_root_in(base).join("tts-preview")
}

pub fn pronunciations_file_in(base: &Path) -> PathBuf {
    base.join("tts-pronunciations.json")
}

pub fn sanitize_pronunciation_map(
    raw: impl IntoIterator<Item = (String, String)>,
) -> BTreeMap<String, String> {
    let mut cleaned = BTreeMap::new();
    for (k, v) in raw {
        let key = k.trim();
        let val = v.trim();
        if !key.is_empty() && !val.is_empty() {
            cleaned.insert(key.to_string(), val.to_string());
        }
    }
    cleaned
}

pub fn load_pronunciations_in(base: &Path) -> TtsPronunciationConfig {
    let p = pronunciations_file_in(base);
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(cfg) = serde_json::from_str::<TtsPronunciationConfig>(&raw) {
            return TtsPronunciationConfig {
                entries: sanitize_pronunciation_map(cfg.entries),
            };
        }
        if let Ok(flat) = serde_json::from_str::<BTreeMap<String, String>>(&raw) {
            return TtsPronunciationConfig {
                entries: sanitize_pronunciation_map(flat),
            };
        }
    }
    TtsPronunciationConfig::default()
}

pub fn save_pronunciations_in(
    base: &Path,
    cfg: &TtsPronunciationConfig,
) -> Result<TtsPronunciationConfig, String> {
    let p = pronunciations_file_in(base);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建 TTS 词典目录失败: {e}"))?;
    }
    let normalized = TtsPronunciationConfig {
        entries: sanitize_pronunciation_map(cfg.entries.clone()),
    };
    let text = serde_json::to_string_pretty(&normalized).map_err(|e| e.to_string())?;
    fs::write(&p, format!("{text}\n")).map_err(|e| format!("写入 TTS 发音词典失败: {e}"))?;
    Ok(normalized)
}

fn find_preset_by_id(model_id: &str) -> Option<&'static PresetSpec> {
    VLM_PRESETS
        .iter()
        .chain(WHISPER_PRESETS.iter())
        .chain(TTS_PRESETS.iter())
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
    let (all_present, actual_bytes) = if spec.category == "tts" {
        let ready = find_kokoro_model_files(&dir).is_some();
        let bytes = if ready { dir_size_bytes(&dir) } else { 0 };
        (ready, bytes)
    } else {
        let mut ok = !spec.files.is_empty();
        let mut bytes = 0u64;
        for (_, fname, _) in spec.files {
            let fp = dir.join(fname);
            if let Ok(meta) = fs::metadata(&fp) {
                if meta.is_file() && meta.len() > 0 {
                    bytes = bytes.saturating_add(meta.len());
                    continue;
                }
            }
            ok = false;
        }
        (ok, bytes)
    };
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

#[derive(Debug, Clone)]
struct KokoroModelFiles {
    model_onnx: PathBuf,
    voices_bin: PathBuf,
    tokens_txt: PathBuf,
    lexicons: Vec<PathBuf>,
    rule_fsts: Vec<PathBuf>,
}

fn find_kokoro_model_files(model_dir: &Path) -> Option<KokoroModelFiles> {
    if !model_dir.is_dir() {
        return None;
    }
    let model_onnx = find_bin_recursive(
        model_dir,
        &["model.int8.onnx", "model.onnx", "kokoro.int8.onnx", "kokoro.onnx"],
        3,
    )?;
    let root = model_onnx.parent().unwrap_or(model_dir);
    let voices_bin = find_bin_recursive(root, &["voices.bin"], 1)
        .or_else(|| find_bin_recursive(model_dir, &["voices.bin"], 3))?;
    let tokens_txt = find_bin_recursive(root, &["tokens.txt"], 1)
        .or_else(|| find_bin_recursive(model_dir, &["tokens.txt"], 3))?;

    let mut lexicons = Vec::new();
    for lex_name in ["lexicon-us-en.txt", "lexicon-zh.txt"] {
        if let Some(p) = find_bin_recursive(root, &[lex_name], 1)
            .or_else(|| find_bin_recursive(model_dir, &[lex_name], 3))
        {
            lexicons.push(p);
        }
    }

    let mut rule_fsts = Vec::new();
    for fst_name in ["date-zh.fst", "number-zh.fst", "phone-zh.fst"] {
        if let Some(p) = find_bin_recursive(root, &[fst_name], 1)
            .or_else(|| find_bin_recursive(model_dir, &[fst_name], 3))
        {
            rule_fsts.push(p);
        }
    }

    Some(KokoroModelFiles {
        model_onnx,
        voices_bin,
        tokens_txt,
        lexicons,
        rule_fsts,
    })
}

fn sherpa_tts_bin_names() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &["sherpa-onnx-offline-tts.exe"]
    } else {
        &["sherpa-onnx-offline-tts"]
    }
}

pub fn resolve_sherpa_tts_path_in(base: &Path) -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("PIE_AICUT_SHERPA_TTS") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }

    let rt_dir = runtime_dir_in(base, "sherpa-onnx");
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
    if let Some(found) = find_bin_recursive(&rt_dir, sherpa_tts_bin_names(), 4) {
        return Some(found);
    }

    let candidates: Vec<PathBuf> = if cfg!(target_os = "macos") {
        vec![
            PathBuf::from("/opt/homebrew/bin/sherpa-onnx-offline-tts"),
            PathBuf::from("/usr/local/bin/sherpa-onnx-offline-tts"),
            PathBuf::from("sherpa-onnx-offline-tts"),
        ]
    } else if cfg!(target_os = "windows") {
        vec![
            PathBuf::from("sherpa-onnx-offline-tts.exe"),
            PathBuf::from("sherpa-onnx-offline-tts"),
        ]
    } else {
        vec![
            PathBuf::from("/usr/local/bin/sherpa-onnx-offline-tts"),
            PathBuf::from("/usr/bin/sherpa-onnx-offline-tts"),
            PathBuf::from("sherpa-onnx-offline-tts"),
        ]
    };

    for cand in candidates {
        if cand.components().count() > 1 && !cand.is_file() {
            continue;
        }
        let mut cmd = Command::new(&cand);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.arg("--help").stdout(Stdio::null()).stderr(Stdio::null());
        if cmd.output().is_ok() {
            return Some(cand);
        }
    }
    None
}

fn resolve_active_kokoro_model_in(
    base: &Path,
    preferred_id: &str,
) -> Option<(String, KokoroModelFiles)> {
    let mut order: Vec<&PresetSpec> = Vec::new();
    if let Some(pref) = TTS_PRESETS.iter().find(|p| p.id == preferred_id) {
        order.push(pref);
    }
    for p in TTS_PRESETS {
        if p.id != preferred_id {
            order.push(p);
        }
    }
    for spec in order {
        let dir = models_dir_in(base, "tts").join(spec.id);
        if let Some(files) = find_kokoro_model_files(&dir) {
            return Some((spec.id.to_string(), files));
        }
    }
    None
}

fn parse_kokoro_speaker_names_from_slice(text: &str) -> Option<Vec<String>> {
    let idx = text.find("af_maple,af_sol,bf_vale,")?;
    let tail = &text[idx..];
    let end = tail
        .bytes()
        .position(|b| !(b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b','))
        .unwrap_or(tail.len());
    let list: Vec<String> = tail[..end]
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect();
    if list.len() >= 10 {
        Some(list)
    } else {
        None
    }
}

fn extract_kokoro_speaker_names_from_onnx(onnx_path: &Path) -> Option<Vec<String>> {
    let mut f = File::open(onnx_path).ok()?;
    let len = f.metadata().ok()?.len();
    let tail_len = len.min(256 * 1024);
    let _ = f.seek(SeekFrom::End(-(tail_len as i64))).ok()?;
    let mut buf = Vec::with_capacity(tail_len as usize);
    f.read_to_end(&mut buf).ok()?;
    let lossy = String::from_utf8_lossy(&buf);
    if let Some(found) = parse_kokoro_speaker_names_from_slice(&lossy) {
        return Some(found);
    }
    // Check head as fallback in case metadata sits near file beginning
    let _ = f.seek(SeekFrom::Start(0)).ok()?;
    let head_len = len.min(128 * 1024);
    let mut head = vec![0u8; head_len as usize];
    let n = f.read(&mut head).ok()?;
    parse_kokoro_speaker_names_from_slice(&String::from_utf8_lossy(&head[..n]))
}

pub fn resolve_kokoro_sid(voice_id: &str, speaker_names: Option<&[String]>) -> usize {
    let clean = voice_id.trim();
    if let Ok(num) = clean.parse::<usize>() {
        return num;
    }
    if let Some(names) = speaker_names {
        if let Some(pos) = names.iter().position(|s| s.eq_ignore_ascii_case(clean)) {
            return pos;
        }
    }
    if let Some(cur) = CURATED_KOKORO_VOICES.iter().find(|v| v.id.eq_ignore_ascii_case(clean)) {
        return cur.fallback_sid;
    }
    CURATED_KOKORO_VOICES[0].fallback_sid
}

pub fn build_kokoro_voice_presets(speaker_names: Option<&[String]>) -> Vec<TtsVoicePresetDto> {
    let mut voices: Vec<TtsVoicePresetDto> = CURATED_KOKORO_VOICES
        .iter()
        .map(|cur| TtsVoicePresetDto {
            id: cur.id.to_string(),
            sid: resolve_kokoro_sid(cur.id, speaker_names),
            name: cur.name.to_string(),
            language: cur.language.to_string(),
            gender: cur.gender.to_string(),
            style: cur.style.to_string(),
        })
        .collect();

    if let Some(names) = speaker_names {
        for (idx, raw_id) in names.iter().enumerate() {
            if voices.iter().any(|v| v.id == *raw_id) {
                continue;
            }
            let (language, gender, style) = if raw_id.starts_with("zf_") {
                ("zh+en", "female", "中文女声")
            } else if raw_id.starts_with("zm_") {
                ("zh+en", "male", "中文男声")
            } else if raw_id.starts_with("af_") || raw_id.starts_with("bf_") {
                ("en", "female", "English")
            } else {
                ("en", "male", "English")
            };
            voices.push(TtsVoicePresetDto {
                id: raw_id.clone(),
                sid: idx,
                name: raw_id.clone(),
                language: language.to_string(),
                gender: gender.to_string(),
                style: style.to_string(),
            });
        }
    }
    voices
}

#[allow(dead_code)]
pub fn split_tts_sentences(text: &str, max_chars: usize) -> Vec<String> {
    let max_len = max_chars.max(24);
    let normalized = text
        .replace("\r\n", "\n")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if normalized.is_empty() {
        return Vec::new();
    }

    let mut raw_pieces = Vec::new();
    let mut current = String::new();
    for ch in normalized.chars() {
        current.push(ch);
        if matches!(ch, '。' | '！' | '？' | '!' | '?' | '；' | ';' | '\n') {
            let trimmed = current.trim();
            if !trimmed.is_empty() {
                raw_pieces.push(trimmed.to_string());
            }
            current.clear();
        }
    }
    if !current.trim().is_empty() {
        raw_pieces.push(current.trim().to_string());
    }

    // Split overly long pieces at secondary pauses before merging
    let mut clauses = Vec::new();
    for piece in raw_pieces {
        if piece.chars().count() <= max_len {
            clauses.push(piece);
            continue;
        }
        let mut sub = String::new();
        for ch in piece.chars() {
            sub.push(ch);
            if matches!(ch, '，' | ',' | '、' | '：' | ':') && sub.chars().count() >= max_len / 2
            {
                let trimmed = sub.trim();
                if !trimmed.is_empty() {
                    clauses.push(trimmed.to_string());
                }
                sub.clear();
            } else if sub.chars().count() >= max_len {
                let trimmed = sub.trim();
                if !trimmed.is_empty() {
                    clauses.push(trimmed.to_string());
                }
                sub.clear();
            }
        }
        if !sub.trim().is_empty() {
            clauses.push(sub.trim().to_string());
        }
    }

    // Merge consecutive short clauses up to max_len
    let mut merged: Vec<String> = Vec::new();
    for clause in clauses {
        if let Some(last) = merged.last_mut() {
            let combined_len = last.chars().count() + 1 + clause.chars().count();
            if combined_len <= max_len {
                last.push(' ');
                last.push_str(&clause);
                continue;
            }
        }
        merged.push(clause);
    }
    merged
}

struct ParsedPcm16Wav {
    channels: u16,
    sample_rate: u32,
    pcm_data: Vec<u8>,
}

fn parse_pcm16_wav_bytes(bytes: &[u8]) -> Result<ParsedPcm16Wav, String> {
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("无效的 WAV 音频头".to_string());
    }
    let mut pos = 12usize;
    let mut audio_format = 1u16;
    let mut channels = 1u16;
    let mut sample_rate = 24000u32;
    let mut bits_per_sample = 16u16;
    let mut found_fmt = false;
    let mut pcm_data: Option<Vec<u8>> = None;

    while pos + 8 <= bytes.len() {
        let chunk_id = &bytes[pos..pos + 4];
        let chunk_len =
            u32::from_le_bytes([bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]])
                as usize;
        pos += 8;
        let avail_len = chunk_len.min(bytes.len().saturating_sub(pos));
        if chunk_id == b"fmt " && avail_len >= 16 {
            audio_format = u16::from_le_bytes([bytes[pos], bytes[pos + 1]]);
            channels = u16::from_le_bytes([bytes[pos + 2], bytes[pos + 3]]).max(1);
            sample_rate = u32::from_le_bytes([
                bytes[pos + 4],
                bytes[pos + 5],
                bytes[pos + 6],
                bytes[pos + 7],
            ])
            .max(8000);
            bits_per_sample = u16::from_le_bytes([bytes[pos + 14], bytes[pos + 15]]);
            found_fmt = true;
        } else if chunk_id == b"data" {
            pcm_data = Some(bytes[pos..pos + avail_len].to_vec());
            break;
        }
        pos = pos.saturating_add(chunk_len + (chunk_len % 2));
    }

    if !found_fmt {
        return Err("WAV 缺少 fmt chunk".to_string());
    }
    if audio_format != 1 || bits_per_sample != 16 {
        return Err(format!(
            "仅支持 16-bit PCM WAV（收到 format={audio_format}, bits={bits_per_sample}）"
        ));
    }
    Ok(ParsedPcm16Wav {
        channels,
        sample_rate,
        pcm_data: pcm_data.unwrap_or_default(),
    })
}

pub fn read_wav_info(path: &Path) -> Option<(f64, u32)> {
    let bytes = fs::read(path).ok()?;
    let parsed = parse_pcm16_wav_bytes(&bytes).ok()?;
    let bytes_per_sample_frame = (parsed.channels as usize).saturating_mul(2).max(2);
    let total_frames = parsed.pcm_data.len() / bytes_per_sample_frame;
    let duration_sec = total_frames as f64 / parsed.sample_rate.max(1) as f64;
    Some(((duration_sec * 1000.0).round() / 1000.0, parsed.sample_rate))
}

pub fn concat_pcm16_wavs_with_timings(
    wav_paths: &[PathBuf],
    gap_ms: u32,
    out_path: &Path,
) -> Result<(f64, u32, Vec<(f64, f64)>), String> {
    if wav_paths.is_empty() {
        return Err("没有可拼接的 WAV 分段".to_string());
    }
    let mut ref_channels = 1u16;
    let mut ref_rate = 24000u32;
    let mut combined_pcm: Vec<u8> = Vec::new();
    let mut gap_bytes_len = 0usize;
    let mut gap_frames_len = 0usize;
    let mut bytes_per_frame = 2usize;
    let mut cursor_frames = 0usize;
    let mut timings: Vec<(f64, f64)> = Vec::with_capacity(wav_paths.len());

    for (idx, p) in wav_paths.iter().enumerate() {
        let raw = fs::read(p).map_err(|e| format!("读取 WAV 分段失败: {e}"))?;
        let parsed = parse_pcm16_wav_bytes(&raw)?;
        if idx == 0 {
            ref_channels = parsed.channels;
            ref_rate = parsed.sample_rate;
            bytes_per_frame = (ref_channels as usize).saturating_mul(2).max(2);
            gap_frames_len = ((ref_rate as u64 * gap_ms as u64) / 1000) as usize;
            gap_bytes_len = gap_frames_len * bytes_per_frame;
        } else if parsed.channels != ref_channels || parsed.sample_rate != ref_rate {
            return Err("WAV 分段采样率或声道数不一致".to_string());
        } else if gap_bytes_len > 0 {
            combined_pcm.resize(combined_pcm.len() + gap_bytes_len, 0);
            cursor_frames += gap_frames_len;
        }
        let start_sec = round_ms(cursor_frames as f64 / ref_rate.max(1) as f64);
        let chunk_frames = parsed.pcm_data.len() / bytes_per_frame;
        cursor_frames += chunk_frames;
        let end_sec = round_ms(cursor_frames as f64 / ref_rate.max(1) as f64);
        timings.push((start_sec, end_sec.max(start_sec + 0.001)));
        combined_pcm.extend_from_slice(&parsed.pcm_data);
    }

    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建输出目录失败: {e}"))?;
    }

    let data_bytes = combined_pcm.len() as u32;
    let byte_rate = ref_rate * (ref_channels as u32) * 2;
    let block_align = ref_channels * 2;
    let riff_size = 36u32.saturating_add(data_bytes);

    let mut header = Vec::with_capacity(44 + combined_pcm.len());
    header.extend_from_slice(b"RIFF");
    header.extend_from_slice(&riff_size.to_le_bytes());
    header.extend_from_slice(b"WAVE");
    header.extend_from_slice(b"fmt ");
    header.extend_from_slice(&16u32.to_le_bytes());
    header.extend_from_slice(&1u16.to_le_bytes()); // PCM
    header.extend_from_slice(&ref_channels.to_le_bytes());
    header.extend_from_slice(&ref_rate.to_le_bytes());
    header.extend_from_slice(&byte_rate.to_le_bytes());
    header.extend_from_slice(&block_align.to_le_bytes());
    header.extend_from_slice(&16u16.to_le_bytes());
    header.extend_from_slice(b"data");
    header.extend_from_slice(&data_bytes.to_le_bytes());
    header.extend_from_slice(&combined_pcm);

    fs::write(out_path, &header).map_err(|e| format!("写入拼接 WAV 失败: {e}"))?;
    let frames = combined_pcm.len() / bytes_per_frame;
    let dur = round_ms(frames as f64 / ref_rate.max(1) as f64);
    Ok((dur, ref_rate, timings))
}

#[allow(dead_code)]
pub fn concat_pcm16_wavs(
    wav_paths: &[PathBuf],
    gap_ms: u32,
    out_path: &Path,
) -> Result<(f64, u32), String> {
    let (dur, sr, _) = concat_pcm16_wavs_with_timings(wav_paths, gap_ms, out_path)?;
    Ok((dur, sr))
}

fn round_ms(sec: f64) -> f64 {
    (sec * 1000.0).round() / 1000.0
}

fn is_cjk_char(ch: char) -> bool {
    matches!(
        ch as u32,
        0x2E80..=0x9FFF | 0xF900..=0xFAFF | 0xFF00..=0xFFEF
    )
}

fn cue_speech_weight(text: &str) -> f64 {
    let mut w = 0.0f64;
    for ch in text.chars() {
        if matches!(ch, '。' | '！' | '？' | '!' | '?' | '；' | ';') {
            w += 2.6;
        } else if matches!(ch, '，' | ',' | '、' | '：' | ':') {
            w += 2.0;
        } else if ch.is_whitespace() {
            w += 0.15;
        } else if is_cjk_char(ch) {
            w += 1.0;
        } else if ch.is_ascii_alphanumeric() {
            w += 0.45;
        } else {
            w += 0.8;
        }
    }
    w.max(1.0)
}

pub fn split_caption_cues(text: &str, max_chars: usize) -> Vec<String> {
    let max_len = max_chars.clamp(12, 80);
    let normalized = text
        .replace("\r\n", "\n")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if normalized.is_empty() {
        return Vec::new();
    }

    let mut sentences = Vec::new();
    let mut cur = String::new();
    for ch in normalized.chars() {
        cur.push(ch);
        if matches!(ch, '。' | '！' | '？' | '!' | '?' | '；' | ';' | '\n') {
            let trimmed = cur.trim();
            if !trimmed.is_empty() {
                sentences.push(trimmed.to_string());
            }
            cur.clear();
        }
    }
    if !cur.trim().is_empty() {
        sentences.push(cur.trim().to_string());
    }

    let mut cues: Vec<String> = Vec::new();
    for sentence in sentences {
        if sentence.chars().count() <= max_len {
            cues.push(sentence);
            continue;
        }
        // Split on clause punctuation first, preserving punctuation with preceding clause
        let mut clause_parts = Vec::new();
        let mut sub = String::new();
        for ch in sentence.chars() {
            sub.push(ch);
            if matches!(ch, '，' | ',' | '、' | '：' | ':') {
                let t = sub.trim();
                if !t.is_empty() {
                    clause_parts.push(t.to_string());
                }
                sub.clear();
            }
        }
        if !sub.trim().is_empty() {
            clause_parts.push(sub.trim().to_string());
        }

        // Merge short adjacent clauses up to max_len, and hard-wrap any still-overlong clause
        let mut packed: Vec<String> = Vec::new();
        for part in clause_parts {
            if let Some(last) = packed.last_mut() {
                let sep = if last.chars().last().is_some_and(|c| c.is_ascii_alphanumeric())
                    && part.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
                {
                    " "
                } else {
                    ""
                };
                if last.chars().count() + sep.len() + part.chars().count() <= max_len {
                    last.push_str(sep);
                    last.push_str(&part);
                    continue;
                }
            }
            if part.chars().count() <= max_len {
                packed.push(part);
            } else {
                // Hard-wrap respecting ASCII words when possible
                let mut line = String::new();
                for tok in part.split_inclusive(|c: char| c.is_whitespace() || is_cjk_char(c)) {
                    if line.chars().count() + tok.chars().count() > max_len && !line.trim().is_empty()
                    {
                        packed.push(line.trim().to_string());
                        line.clear();
                    }
                    if tok.chars().count() > max_len {
                        for ch in tok.chars() {
                            line.push(ch);
                            if line.chars().count() >= max_len {
                                packed.push(line.trim().to_string());
                                line.clear();
                            }
                        }
                    } else {
                        line.push_str(tok);
                    }
                }
                if !line.trim().is_empty() {
                    packed.push(line.trim().to_string());
                }
            }
        }

        // Avoid orphan 1-4 char trailing fragment inside the same sentence when possible
        if packed.len() >= 2 {
            let last_len = packed.last().map(|s| s.chars().count()).unwrap_or(0);
            if last_len <= 4 {
                if let Some(last_item) = packed.pop() {
                    if let Some(prev) = packed.last_mut() {
                        if prev.chars().count() + last_len <= max_len + 4 {
                            prev.push_str(&last_item);
                        } else {
                            packed.push(last_item);
                        }
                    }
                }
            }
        }
        cues.extend(packed);
    }
    cues
}

#[allow(dead_code)]
pub fn group_sentences_for_tts(
    text: &str,
    caption_max_chars: usize,
    synth_max_chars: usize,
) -> Vec<(String, Vec<String>)> {
    let synth_limit = synth_max_chars.max(24);
    let raw_units = split_caption_cues(text, synth_limit);
    let mut sentence_units: Vec<String> = Vec::new();
    // Re-group consecutive short cues that belong to the same sentence (didn't end with terminal punctuation)
    for unit in raw_units {
        let should_attach_to_prev = sentence_units.last().is_some_and(|prev| {
            let prev_ended = prev
                .chars()
                .last()
                .is_some_and(|c| matches!(c, '。' | '！' | '？' | '!' | '?' | '；' | ';'));
            !prev_ended && prev.chars().count() + 1 + unit.chars().count() <= synth_limit
        });
        if should_attach_to_prev {
            if let Some(prev) = sentence_units.last_mut() {
                if prev.chars().last().is_some_and(|c| c.is_ascii_alphanumeric())
                    && unit.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
                {
                    prev.push(' ');
                }
                prev.push_str(&unit);
            }
        } else {
            sentence_units.push(unit);
        }
    }

    // Merge tiny <4 char fragments (e.g. "1." or "A.") into neighbor so TTS doesn't synthesize stubs
    let mut merged: Vec<String> = Vec::new();
    for u in sentence_units {
        let non_punct = u
            .chars()
            .filter(|c| !c.is_whitespace() && !c.is_ascii_punctuation() && !matches!(c, '。' | '，' | '！' | '？' | '；' | '：' | '、'))
            .count();
        if non_punct <= 1 {
            if let Some(prev) = merged.last_mut() {
                prev.push(' ');
                prev.push_str(&u);
                continue;
            }
        }
        merged.push(u);
    }

    merged
        .into_iter()
        .map(|synth_text| {
            let sub = split_caption_cues(&synth_text, caption_max_chars);
            let final_sub = if sub.is_empty() {
                vec![synth_text.clone()]
            } else {
                sub
            };
            (synth_text, final_sub)
        })
        .collect()
}

pub fn align_sub_cues_with_pcm16(
    cues: &[String],
    chunk_start: f64,
    chunk_end: f64,
    pcm16: Option<(&[u8], u16, u32)>,
) -> (Vec<TtsCaptionCue>, &'static str) {
    if cues.is_empty() {
        return (Vec::new(), "exact-segment");
    }
    let end_clamped = chunk_end.max(chunk_start + 0.01);
    if cues.len() == 1 {
        return (
            vec![TtsCaptionCue {
                text: cues[0].clone(),
                start: round_ms(chunk_start),
                end: round_ms(end_clamped),
            }],
            "exact-segment",
        );
    }

    let weights: Vec<f64> = cues.iter().map(|c| cue_speech_weight(c)).collect();
    let total_w: f64 = weights.iter().sum::<f64>().max(1.0);
    let total_dur = end_clamped - chunk_start;
    let mut cum_w = 0.0f64;
    let mut targets: Vec<f64> = Vec::with_capacity(cues.len() - 1);
    for w in weights.iter().take(cues.len() - 1) {
        cum_w += *w;
        targets.push(chunk_start + total_dur * (cum_w / total_w));
    }

    // Compute 20ms-frame RMS energy when raw PCM16 samples are available
    let frame_sec = 0.02f64;
    let rms_frames: Option<Vec<f64>> = pcm16.and_then(|(bytes, channels, sample_rate)| {
        if total_dur < 0.4 || bytes.len() < 4 || sample_rate == 0 {
            return None;
        }
        let ch = (channels as usize).max(1);
        let frame_samples = ((sample_rate as usize) / 50).max(1) * ch;
        let frame_bytes = frame_samples * 2;
        let mut rms = Vec::with_capacity(bytes.len() / frame_bytes + 1);
        for frame in bytes.chunks(frame_bytes) {
            if frame.len() < 2 {
                continue;
            }
            let mut sum_sq = 0.0f64;
            let mut cnt = 0usize;
            for pair in frame.chunks_exact(2) {
                let s = i16::from_le_bytes([pair[0], pair[1]]) as f64 / 32768.0;
                sum_sq += s * s;
                cnt += 1;
            }
            rms.push(if cnt > 0 { (sum_sq / cnt as f64).sqrt() } else { 0.0 });
        }
        if rms.len() >= 4 {
            Some(rms)
        } else {
            None
        }
    });

    let mut boundaries: Vec<f64> = Vec::with_capacity(cues.len() + 1);
    boundaries.push(round_ms(chunk_start));
    let used_energy = rms_frames.is_some();

    for (i, &t_target) in targets.iter().enumerate() {
        let prev_t = *boundaries.last().unwrap_or(&chunk_start);
        let next_t = if i + 1 < targets.len() {
            targets[i + 1]
        } else {
            end_clamped
        };
        let remaining = (cues.len() - 1 - i) as f64;
        let min_bound = prev_t + 0.12;
        let max_bound = (end_clamped - 0.12 * remaining).max(min_bound);

        let chosen = if let Some(ref rms) = rms_frames {
            let win_lo = (t_target - (t_target - prev_t) * 0.25).max(min_bound);
            let win_hi = (t_target + (next_t - t_target) * 0.25).min(max_bound);
            if win_hi > win_lo {
                let idx_lo = (((win_lo - chunk_start) / frame_sec).floor() as isize)
                    .clamp(0, (rms.len() - 1) as isize) as usize;
                let idx_hi = (((win_hi - chunk_start) / frame_sec).ceil() as isize)
                    .clamp(idx_lo as isize, (rms.len() - 1) as isize) as usize;
                let slice = &rms[idx_lo..=idx_hi];
                let mean_rms = slice.iter().sum::<f64>() / slice.len().max(1) as f64;
                let (min_rel, &min_rms) = slice
                    .iter()
                    .enumerate()
                    .min_by(|a, b| a.1.total_cmp(b.1))
                    .unwrap_or((0, &mean_rms));
                if mean_rms > 1e-6 && min_rms < mean_rms * 0.55 {
                    let snapped = chunk_start + ((idx_lo + min_rel) as f64 + 0.5) * frame_sec;
                    snapped.clamp(min_bound, max_bound)
                } else {
                    t_target.clamp(min_bound, max_bound)
                }
            } else {
                t_target.clamp(min_bound, max_bound)
            }
        } else {
            t_target.clamp(min_bound, max_bound)
        };
        boundaries.push(round_ms(chosen));
    }
    boundaries.push(round_ms(end_clamped));

    let out = cues
        .iter()
        .enumerate()
        .map(|(i, text)| TtsCaptionCue {
            text: text.clone(),
            start: boundaries[i],
            end: boundaries[i + 1].max(boundaries[i] + 0.01),
        })
        .collect();
    (
        out,
        if used_energy {
            "chunk-energy"
        } else {
            "proportional"
        },
    )
}

fn prune_old_tts_previews(dir: &Path, keep_max: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(SystemTime, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("wav") {
                let m = fs::metadata(&p)
                    .and_then(|md| md.modified())
                    .unwrap_or(UNIX_EPOCH);
                Some((m, p))
            } else {
                None
            }
        })
        .collect();
    if files.len() <= keep_max {
        return;
    }
    files.sort_by_key(|(t, _)| *t);
    for (_, p) in files.iter().take(files.len() - keep_max) {
        let _ = fs::remove_file(p);
    }
}

fn call_openai_tts_wav(
    endpoint: &str,
    api_key: Option<&str>,
    model_name: &str,
    voice_name: &str,
    speed: f64,
    text: &str,
) -> Result<Vec<u8>, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout_read(Duration::from_secs(120))
        .build();
    let mut req = agent
        .post(endpoint)
        .set("Content-Type", "application/json");
    if let Some(key) = api_key.map(str::trim).filter(|s| !s.is_empty()) {
        req = req.set("Authorization", &format!("Bearer {key}"));
    }
    let payload = json!({
        "model": model_name,
        "input": text,
        "voice": voice_name,
        "speed": speed,
        "response_format": "wav",
    });
    let resp = req
        .send_string(&payload.to_string())
        .map_err(|e| format!("调用自定义 OpenAI TTS 接口失败: {e}"))?;
    let mut wav_bytes = Vec::new();
    resp.into_reader()
        .take(64 * 1024 * 1024)
        .read_to_end(&mut wav_bytes)
        .map_err(|e| format!("读取自定义 TTS 音频响应失败: {e}"))?;
    if wav_bytes.is_empty() {
        return Err("自定义 TTS 服务返回空音频".to_string());
    }
    Ok(wav_bytes)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TtsRewrittenText {
    pub display_text: String,
    pub spoken_text: String,
    pub inline_lexicons: Vec<(String, String)>,
}

fn is_lexicon_directive(val: &str) -> Option<&str> {
    let trimmed = val.trim();
    let prefix = trimmed.get(..4)?;
    if prefix.eq_ignore_ascii_case("ipa:") || prefix.eq_ignore_ascii_case("lex:") {
        return trimmed.get(4..).map(str::trim);
    }
    None
}

fn normalize_term_key(term: &str) -> String {
    let trimmed = term.trim();
    if trimmed.is_ascii() {
        trimmed.to_ascii_lowercase()
    } else {
        trimmed.to_string()
    }
}

pub fn merge_pronunciation_entries(
    global: &BTreeMap<String, String>,
    call: Option<&HashMap<String, String>>,
) -> (Vec<(String, String)>, Vec<(String, String)>) {
    let mut merged: HashMap<String, (String, String)> = HashMap::new();
    for (k, v) in global {
        let kt = k.trim();
        let vt = v.trim();
        if !kt.is_empty() && !vt.is_empty() {
            merged.insert(normalize_term_key(kt), (kt.to_string(), vt.to_string()));
        }
    }
    if let Some(extras) = call {
        for (k, v) in extras {
            let kt = k.trim();
            let vt = v.trim();
            if !kt.is_empty() && !vt.is_empty() {
                merged.insert(normalize_term_key(kt), (kt.to_string(), vt.to_string()));
            }
        }
    }

    let mut text_rules: Vec<(String, String)> = Vec::new();
    let mut lexicon_rules: Vec<(String, String)> = Vec::new();
    for (_, (orig_key, val)) in merged {
        if is_lexicon_directive(&val).is_some() {
            lexicon_rules.push((orig_key, val));
        } else {
            text_rules.push((orig_key, val));
        }
    }
    text_rules.sort_by(|a, b| {
        b.0.chars()
            .count()
            .cmp(&a.0.chars().count())
            .then_with(|| a.0.cmp(&b.0))
    });
    lexicon_rules.sort_by(|a, b| normalize_term_key(&a.0).cmp(&normalize_term_key(&b.0)));
    (text_rules, lexicon_rules)
}

pub fn apply_text_pronunciations(text: &str, text_rules: &[(String, String)]) -> String {
    if text_rules.is_empty() || text.is_empty() {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut i = 0usize;
    while i < text.len() {
        let mut matched: Option<(usize, &str)> = None;
        for (term, spoken) in text_rules {
            let Some(first_ch) = term.chars().next() else {
                continue;
            };
            let Some(last_ch) = term.chars().next_back() else {
                continue;
            };
            if first_ch.is_ascii_alphanumeric() {
                if let Some(prev) = text[..i].chars().next_back() {
                    if prev.is_ascii_alphanumeric() {
                        continue;
                    }
                }
            }
            let end_idx = if term.is_ascii() {
                let candidate_end = i + term.len();
                if candidate_end <= text.len()
                    && text.is_char_boundary(candidate_end)
                    && text[i..candidate_end].eq_ignore_ascii_case(term)
                {
                    Some(candidate_end)
                } else {
                    None
                }
            } else if text[i..].starts_with(term) {
                Some(i + term.len())
            } else {
                None
            };
            let Some(end_pos) = end_idx else {
                continue;
            };
            if last_ch.is_ascii_alphanumeric() {
                if let Some(next) = text[end_pos..].chars().next() {
                    if next.is_ascii_alphanumeric() {
                        continue;
                    }
                }
            }
            matched = Some((end_pos, spoken.as_str()));
            break;
        }
        if let Some((end_pos, spoken)) = matched {
            out.push_str(spoken);
            i = end_pos;
        } else if let Some(ch) = text[i..].chars().next() {
            out.push(ch);
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    out
}

pub fn rewrite_text_for_tts(raw: &str, text_rules: &[(String, String)]) -> TtsRewrittenText {
    let mut display_text = String::with_capacity(raw.len());
    let mut spoken_text = String::with_capacity(raw.len());
    let mut inline_lexicons: Vec<(String, String)> = Vec::new();
    let mut plain_start = 0usize;
    let mut i = 0usize;

    while i < raw.len() {
        if raw[i..].starts_with("{{") {
            if let Some(end_rel) = raw[i + 2..].find("}}") {
                let inner = &raw[i + 2..i + 2 + end_rel];
                if let Some((raw_disp, raw_spk)) = inner.split_once('|') {
                    if plain_start < i {
                        let plain = &raw[plain_start..i];
                        display_text.push_str(plain);
                        spoken_text.push_str(&apply_text_pronunciations(plain, text_rules));
                    }
                    let disp = raw_disp.trim();
                    let disp_clean = if disp.is_empty() { raw_disp } else { disp };
                    let spk = raw_spk.trim();
                    display_text.push_str(disp_clean);
                    if is_lexicon_directive(spk).is_some() {
                        if !disp_clean.is_empty() {
                            inline_lexicons.push((disp_clean.to_string(), spk.to_string()));
                        }
                        spoken_text.push_str(disp_clean);
                    } else if !spk.is_empty() {
                        spoken_text.push_str(spk);
                    } else {
                        spoken_text.push_str(disp_clean);
                    }
                    i = i + 2 + end_rel + 2;
                    plain_start = i;
                    continue;
                }
            }
        }
        if let Some(ch) = raw[i..].chars().next() {
            i += ch.len_utf8();
        } else {
            break;
        }
    }

    if plain_start < raw.len() {
        let plain = &raw[plain_start..];
        display_text.push_str(plain);
        spoken_text.push_str(&apply_text_pronunciations(plain, text_rules));
    }

    TtsRewrittenText {
        display_text,
        spoken_text,
        inline_lexicons,
    }
}

fn split_raw_preserving_inline(raw: &str, delimiters: &[char]) -> Vec<String> {
    let mut parts = Vec::new();
    let mut cur = String::new();
    let mut i = 0usize;
    while i < raw.len() {
        if raw[i..].starts_with("{{") {
            if let Some(end_rel) = raw[i + 2..].find("}}") {
                let span_end = i + 2 + end_rel + 2;
                cur.push_str(&raw[i..span_end]);
                i = span_end;
                continue;
            }
        }
        if let Some(ch) = raw[i..].chars().next() {
            cur.push(ch);
            if delimiters.contains(&ch) {
                let trimmed = cur.trim();
                if !trimmed.is_empty() {
                    parts.push(trimmed.to_string());
                }
                cur.clear();
            }
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    if !cur.trim().is_empty() {
        parts.push(cur.trim().to_string());
    }
    parts
}

fn display_char_count(raw: &str) -> usize {
    rewrite_text_for_tts(raw, &[])
        .display_text
        .chars()
        .count()
}

fn split_overlong_raw_clause(raw: &str, max_len: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut tokens: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut i = 0usize;
    while i < raw.len() {
        if raw[i..].starts_with("{{") {
            if let Some(end_rel) = raw[i + 2..].find("}}") {
                if !cur.is_empty() {
                    tokens.push(cur.clone());
                    cur.clear();
                }
                let span_end = i + 2 + end_rel + 2;
                tokens.push(raw[i..span_end].to_string());
                i = span_end;
                continue;
            }
        }
        if let Some(ch) = raw[i..].chars().next() {
            cur.push(ch);
            if ch.is_whitespace() || is_cjk_char(ch) {
                tokens.push(cur.clone());
                cur.clear();
            }
            i += ch.len_utf8();
        } else {
            break;
        }
    }
    if !cur.is_empty() {
        tokens.push(cur);
    }

    let mut line = String::new();
    let mut line_disp_len = 0usize;
    for tok in tokens {
        let tok_disp_len = display_char_count(&tok);
        if line_disp_len + tok_disp_len > max_len && !line.trim().is_empty() {
            out.push(line.trim().to_string());
            line.clear();
            line_disp_len = 0;
        }
        line.push_str(&tok);
        line_disp_len += tok_disp_len;
    }
    if !line.trim().is_empty() {
        out.push(line.trim().to_string());
    }
    out
}

pub fn group_raw_sentences_for_tts(
    raw_text: &str,
    text_rules: &[(String, String)],
    caption_max_chars: usize,
    synth_max_chars: usize,
) -> (Vec<(String, Vec<String>)>, Vec<(String, String)>) {
    let synth_limit = synth_max_chars.max(24);
    let normalized = raw_text
        .replace("\r\n", "\n")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if normalized.is_empty() {
        return (Vec::new(), Vec::new());
    }

    let raw_sentences = split_raw_preserving_inline(
        &normalized,
        &['。', '！', '？', '!', '?', '；', ';', '\n'],
    );
    let mut raw_units: Vec<String> = Vec::new();
    for sentence in raw_sentences {
        if display_char_count(&sentence) <= synth_limit {
            raw_units.push(sentence);
            continue;
        }
        let clauses = split_raw_preserving_inline(&sentence, &['，', ',', '、', '：', ':']);
        let mut packed: Vec<String> = Vec::new();
        for clause in clauses {
            if let Some(last) = packed.last_mut() {
                let last_disp = rewrite_text_for_tts(last, &[]).display_text;
                let clause_disp = rewrite_text_for_tts(&clause, &[]).display_text;
                let sep = if last_disp.chars().last().is_some_and(|c| c.is_ascii_alphanumeric())
                    && clause_disp.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
                {
                    " "
                } else {
                    ""
                };
                if last_disp.chars().count() + sep.len() + clause_disp.chars().count() <= synth_limit
                {
                    last.push_str(sep);
                    last.push_str(&clause);
                    continue;
                }
            }
            if display_char_count(&clause) <= synth_limit {
                packed.push(clause);
            } else {
                packed.extend(split_overlong_raw_clause(&clause, synth_limit));
            }
        }
        raw_units.extend(packed);
    }

    let mut sentence_units: Vec<String> = Vec::new();
    for unit in raw_units {
        let should_attach = sentence_units.last().is_some_and(|prev| {
            let prev_disp = rewrite_text_for_tts(prev, &[]).display_text;
            let unit_disp_len = display_char_count(&unit);
            let prev_ended = prev_disp
                .chars()
                .last()
                .is_some_and(|c| matches!(c, '。' | '！' | '？' | '!' | '?' | '；' | ';'));
            !prev_ended && prev_disp.chars().count() + 1 + unit_disp_len <= synth_limit
        });
        if should_attach {
            if let Some(prev) = sentence_units.last_mut() {
                let prev_disp = rewrite_text_for_tts(prev, &[]).display_text;
                let unit_disp = rewrite_text_for_tts(&unit, &[]).display_text;
                if prev_disp.chars().last().is_some_and(|c| c.is_ascii_alphanumeric())
                    && unit_disp.chars().next().is_some_and(|c| c.is_ascii_alphanumeric())
                {
                    prev.push(' ');
                }
                prev.push_str(&unit);
            }
        } else {
            sentence_units.push(unit);
        }
    }

    let mut merged: Vec<String> = Vec::new();
    for u in sentence_units {
        let disp = rewrite_text_for_tts(&u, &[]).display_text;
        let non_punct = disp
            .chars()
            .filter(|c| {
                !c.is_whitespace()
                    && !c.is_ascii_punctuation()
                    && !matches!(c, '。' | '，' | '！' | '？' | '；' | '：' | '、')
            })
            .count();
        if non_punct <= 1 {
            if let Some(prev) = merged.last_mut() {
                prev.push(' ');
                prev.push_str(&u);
                continue;
            }
        }
        merged.push(u);
    }

    let mut units = Vec::with_capacity(merged.len());
    let mut inline_lexicons = Vec::new();
    for raw_chunk in merged {
        let rw = rewrite_text_for_tts(&raw_chunk, text_rules);
        inline_lexicons.extend(rw.inline_lexicons);
        let sub = split_caption_cues(&rw.display_text, caption_max_chars);
        let final_sub = if sub.is_empty() {
            vec![rw.display_text]
        } else {
            sub
        };
        units.push((rw.spoken_text, final_sub));
    }
    (units, inline_lexicons)
}

fn load_kokoro_valid_tokens(tokens_txt: &Path) -> Result<HashSet<String>, String> {
    let raw = fs::read_to_string(tokens_txt)
        .map_err(|e| format!("读取 Kokoro tokens.txt 失败: {e}"))?;
    let mut valid = HashSet::new();
    for line in raw.lines() {
        let clean = line.trim_end_matches(['\r', '\n']);
        if clean.is_empty() {
            continue;
        }
        if let Some((tok, id_str)) = clean.rsplit_once(|c: char| c == ' ' || c == '\t') {
            if !tok.is_empty() && id_str.trim().parse::<usize>().is_ok() {
                valid.insert(tok.to_string());
            }
        }
    }
    Ok(valid)
}

fn prepare_kokoro_merged_lexicon(
    base: &Path,
    kokoro: &KokoroModelFiles,
    lexicon_rules: &[(String, String)],
) -> Result<Vec<PathBuf>, String> {
    if lexicon_rules.is_empty() {
        return Ok(kokoro.lexicons.clone());
    }

    let valid_tokens = load_kokoro_valid_tokens(&kokoro.tokens_txt)?;
    let mut custom_map: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (raw_key, raw_val) in lexicon_rules {
        let key = raw_key.trim();
        if key.is_empty() {
            continue;
        }
        if key.chars().any(char::is_whitespace) {
            return Err(format!(
                "词条 \"{key}\" 含空格，ipa:/lex: 音素覆盖仅支持单个英文单词或连续中文词条；多词短语请改用谐音/拼写映射或按单词分别配置"
            ));
        }
        let body = is_lexicon_directive(raw_val).unwrap_or(raw_val).trim();
        let phonemes: Vec<String> = body.split_whitespace().map(|s| s.to_string()).collect();
        if phonemes.is_empty() {
            return Err(format!("词条 \"{key}\" 的 IPA/音素序列不能为空"));
        }
        for tok in &phonemes {
            if !valid_tokens.contains(tok) {
                return Err(format!(
                    "词条 \"{key}\" 的音素 \"{tok}\" 不在当前 Kokoro tokens.txt 词表中，请改用模型支持的音素符号或使用中文谐音/英文拼写"
                ));
            }
        }
        custom_map.insert(normalize_term_key(key), phonemes);
    }
    if custom_map.is_empty() {
        return Ok(kokoro.lexicons.clone());
    }

    let mut hasher = Sha256::new();
    for (k, phonemes) in &custom_map {
        hasher.update(k.as_bytes());
        hasher.update(b"\t");
        hasher.update(phonemes.join(" ").as_bytes());
        hasher.update(b"\n");
    }
    for lex_path in &kokoro.lexicons {
        hasher.update(lex_path.to_string_lossy().as_bytes());
        if let Ok(meta) = fs::metadata(lex_path) {
            hasher.update(meta.len().to_le_bytes());
            if let Ok(modified) = meta.modified() {
                if let Ok(d) = modified.duration_since(UNIX_EPOCH) {
                    hasher.update(d.as_nanos().to_le_bytes());
                }
            }
        }
    }
    let digest: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let cache_dir = local_ai_root_in(base).join("cache").join("tts-lexicons");
    fs::create_dir_all(&cache_dir).map_err(|e| format!("创建 Kokoro 词典缓存目录失败: {e}"))?;
    let merged_path = cache_dir.join(format!("merged-{}.txt", &digest[..24]));
    if fs::metadata(&merged_path).is_ok_and(|m| m.len() > 0) {
        return Ok(vec![merged_path]);
    }

    let mut out = String::new();
    let mut seen: HashSet<String> = HashSet::new();
    for (k, phonemes) in &custom_map {
        out.push_str(k);
        out.push(' ');
        out.push_str(&phonemes.join(" "));
        out.push('\n');
        seen.insert(k.clone());
    }
    for lex_path in &kokoro.lexicons {
        let Ok(content) = fs::read_to_string(lex_path) else {
            continue;
        };
        for line in content.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let Some(word) = trimmed.split_whitespace().next() else {
                continue;
            };
            if seen.insert(normalize_term_key(word)) {
                out.push_str(trimmed);
                out.push('\n');
            }
        }
    }

    let tmp_path = cache_dir.join(format!("merged-{}-{}.tmp", &digest[..16], std::process::id()));
    fs::write(&tmp_path, out.as_bytes()).map_err(|e| format!("写入合并词典失败: {e}"))?;
    if fs::rename(&tmp_path, &merged_path).is_err() {
        fs::write(&merged_path, out.as_bytes()).map_err(|e| format!("保存合并词典失败: {e}"))?;
        let _ = fs::remove_file(&tmp_path);
    }
    Ok(vec![merged_path])
}

pub fn media_synthesize_voice_impl_in(
    base: &Path,
    options: TtsSynthesizeOptions,
) -> Result<TtsSynthesizeResult, String> {
    let explicit_segments: Vec<String> = options
        .segments
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    let clean_text = options.text.trim();
    if clean_text.is_empty() && explicit_segments.is_empty() {
        return Err("待合成文案 text 或 segments 不能为空".to_string());
    }

    let global_pronunciations = load_pronunciations_in(base);
    let (text_rules, mut lexicon_rules) = merge_pronunciation_entries(
        &global_pronunciations.entries,
        options.pronunciations.as_ref(),
    );

    let mut display_segments: Vec<String> = Vec::with_capacity(explicit_segments.len());
    let mut spoken_segments: Vec<String> = Vec::with_capacity(explicit_segments.len());
    for seg in &explicit_segments {
        let rw = rewrite_text_for_tts(seg, &text_rules);
        lexicon_rules.extend(rw.inline_lexicons);
        display_segments.push(rw.display_text);
        spoken_segments.push(rw.spoken_text);
    }

    let raw_joined_text = if !clean_text.is_empty() {
        clean_text.to_string()
    } else {
        explicit_segments.join(" ")
    };
    let joined_rw = rewrite_text_for_tts(&raw_joined_text, &text_rules);
    if clean_text.is_empty() {
        // Explicit segment mode already captured inline lexicons above.
    } else {
        lexicon_rules.extend(joined_rw.inline_lexicons);
    }
    let display_joined = if !explicit_segments.is_empty() && clean_text.is_empty() {
        display_segments.join(" ")
    } else {
        joined_rw.display_text
    };
    let spoken_joined = if !explicit_segments.is_empty() && clean_text.is_empty() {
        spoken_segments.join(" ")
    } else {
        joined_rw.spoken_text
    };

    let want_captions = options.return_captions.unwrap_or(true);
    let cap_max = options.caption_max_chars.unwrap_or(26).clamp(12, 80);
    let pause_ms = options.sentence_pause_ms.unwrap_or(220).min(1000);

    let cfg = load_config_in(base);
    let speed = options.speed.unwrap_or(cfg.tts_speed).clamp(0.5, 2.0);
    let preview_dir = tts_preview_dir_in(base);
    fs::create_dir_all(&preview_dir).map_err(|e| format!("创建 TTS 缓存目录失败: {e}"))?;
    prune_old_tts_previews(&preview_dir, 20);

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let final_output_path = if let Some(explicit) = options.output_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(explicit);
        if let Some(parent) = p.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建输出目录失败: {e}"))?;
        }
        p
    } else {
        preview_dir.join(format!("preview-{now_ms}.wav"))
    };

    let (
        engine_label,
        model_id_used,
        voice_used,
        chunk_count,
        duration_sec,
        sample_rate,
        captions,
        caption_alignment,
    ) = if cfg.tts_backend_mode.eq_ignore_ascii_case("custom") {
        let raw_base = cfg
            .tts_custom_base_url
            .as_deref()
            .map(str::trim)
            .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
            .ok_or_else(|| "自定义 TTS 服务地址无效（需以 http:// 或 https:// 开头）".to_string())?
            .trim_end_matches('/');
        let endpoint = if raw_base.ends_with("/audio/speech") {
            raw_base.to_string()
        } else if raw_base.ends_with("/v1") {
            format!("{raw_base}/audio/speech")
        } else {
            format!("{raw_base}/v1/audio/speech")
        };
        let model_name = cfg
            .tts_custom_model_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("kokoro")
            .to_string();
        let voice_name = options
            .voice_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                cfg.tts_custom_voice_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| cfg.active_tts_voice_id.clone());

        let api_key = cfg.tts_custom_api_key.as_deref();

        // When explicit segments (>1) are supplied and the custom endpoint yields PCM16 WAVs,
        // concatenate per segment so each caption gets sample-exact boundaries.
        let mut seg_concat_done = None;
        if spoken_segments.len() > 1 {
            let mut seg_paths = Vec::with_capacity(spoken_segments.len());
            let mut all_pcm16_wav = true;
            for (idx, seg_text) in spoken_segments.iter().enumerate() {
                let bytes = call_openai_tts_wav(
                    &endpoint,
                    api_key,
                    &model_name,
                    &voice_name,
                    speed,
                    seg_text,
                )?;
                if parse_pcm16_wav_bytes(&bytes).is_err() {
                    all_pcm16_wav = false;
                    break;
                }
                let seg_wav = preview_dir.join(format!("custom-seg-{now_ms}-{idx}.wav"));
                fs::write(&seg_wav, &bytes)
                    .map_err(|e| format!("写入自定义 TTS 分段失败: {e}"))?;
                seg_paths.push(seg_wav);
            }
            if all_pcm16_wav {
                let concat_res = concat_pcm16_wavs_with_timings(&seg_paths, pause_ms, &final_output_path);
                for p in &seg_paths {
                    let _ = fs::remove_file(p);
                }
                if let Ok((dur, sr, timings)) = concat_res {
                    let caps = if want_captions {
                        display_segments
                            .iter()
                            .zip(timings.iter())
                            .map(|(text, (start, end))| TtsCaptionCue {
                                text: text.clone(),
                                start: *start,
                                end: *end,
                            })
                            .collect()
                    } else {
                        Vec::new()
                    };
                    let align_kind = if want_captions { "exact-segment" } else { "none" }.to_string();
                    seg_concat_done = Some((
                        format!("custom-openai:{model_name}"),
                        model_name.clone(),
                        voice_name.clone(),
                        display_segments.len(),
                        dur,
                        sr,
                        caps,
                        align_kind,
                    ));
                }
            } else {
                for p in &seg_paths {
                    let _ = fs::remove_file(p);
                }
            }
        }

        if let Some(done) = seg_concat_done {
            done
        } else {
            let wav_bytes = call_openai_tts_wav(
                &endpoint,
                api_key,
                &model_name,
                &voice_name,
                speed,
                &spoken_joined,
            )?;
            fs::write(&final_output_path, &wav_bytes)
                .map_err(|e| format!("写入配音文件失败: {e}"))?;

            let (dur, sr) = read_wav_info(&final_output_path).unwrap_or_else(|| {
                if let Ok(pr) = probe_media_path(&final_output_path.to_string_lossy()) {
                    (
                        pr.duration_sec.unwrap_or(0.0),
                        pr.audio_sample_rate.unwrap_or(24000) as u32,
                    )
                } else {
                    (0.0, 24000)
                }
            });

            let (caps, align_kind) = if !want_captions || dur <= 0.0 {
                (Vec::new(), "none".to_string())
            } else {
                let cues = if !display_segments.is_empty() {
                    display_segments.clone()
                } else {
                    split_caption_cues(&display_joined, cap_max)
                };
                let parsed_pcm = parse_pcm16_wav_bytes(&wav_bytes).ok();
                let (aligned, mode) = align_sub_cues_with_pcm16(
                    &cues,
                    0.0,
                    dur,
                    parsed_pcm
                        .as_ref()
                        .map(|p| (p.pcm_data.as_slice(), p.channels, p.sample_rate)),
                );
                (aligned, mode.to_string())
            };

            (
                format!("custom-openai:{model_name}"),
                model_name,
                voice_name,
                1usize,
                dur,
                sr,
                caps,
                align_kind,
            )
        }
    } else {
        let bin = resolve_sherpa_tts_path_in(base).ok_or_else(|| {
            "未安装本地配音引擎 (sherpa-onnx)。请先在「插件中心 -> 本地配音合成」安装引擎。".to_string()
        })?;
        let preferred_model = options
            .model_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&cfg.active_tts_model_id);
        let (model_id_used, kokoro) =
            resolve_active_kokoro_model_in(base, preferred_model).ok_or_else(|| {
                "未安装 Kokoro 本地语音包。请先在「插件中心 -> 本地配音合成」下载模型。".to_string()
            })?;

        let speaker_names = extract_kokoro_speaker_names_from_onnx(&kokoro.model_onnx);
        let voice_used = options
            .voice_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&cfg.active_tts_voice_id)
            .to_string();
        let sid = resolve_kokoro_sid(&voice_used, speaker_names.as_deref());

        let synth_units: Vec<(String, Vec<String>)> = if !explicit_segments.is_empty() {
            spoken_segments
                .iter()
                .zip(display_segments.iter())
                .map(|(spk, disp)| (spk.clone(), vec![disp.clone()]))
                .collect()
        } else {
            let (units, inline_lex) =
                group_raw_sentences_for_tts(clean_text, &text_rules, cap_max, 80);
            lexicon_rules.extend(inline_lex);
            units
        };
        if synth_units.is_empty() {
            return Err("待合成文本为空".to_string());
        }

        let effective_lexicons =
            prepare_kokoro_merged_lexicon(base, &kokoro, &lexicon_rules)?;
        let bin_dir = bin.parent().unwrap_or(base);
        let lexicon_arg = effective_lexicons
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join(",");
        let fsts_arg = kokoro
            .rule_fsts
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect::<Vec<_>>()
            .join(",");

        let mut chunk_wavs = Vec::with_capacity(synth_units.len());
        for (idx, (chunk_text, _)) in synth_units.iter().enumerate() {
            let chunk_wav = preview_dir.join(format!("chunk-{now_ms}-{idx}.wav"));
            let mut cmd = Command::new(&bin);
            cmd.current_dir(bin_dir);
            #[cfg(target_os = "windows")]
            cmd.creation_flags(CREATE_NO_WINDOW);
            #[cfg(target_os = "macos")]
            if let Some(lib_dir) = bin_dir.parent().map(|p| p.join("lib")).filter(|p| p.is_dir()) {
                cmd.env("DYLD_LIBRARY_PATH", lib_dir);
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            if let Some(lib_dir) = bin_dir.parent().map(|p| p.join("lib")).filter(|p| p.is_dir()) {
                cmd.env("LD_LIBRARY_PATH", lib_dir);
            }

            cmd.arg(format!("--kokoro-model={}", kokoro.model_onnx.to_string_lossy()))
                .arg(format!("--kokoro-voices={}", kokoro.voices_bin.to_string_lossy()))
                .arg(format!("--kokoro-tokens={}", kokoro.tokens_txt.to_string_lossy()))
                .arg("--num-threads=4")
                .arg(format!("--sid={sid}"))
                .arg(format!("--speed={speed:.2}"))
                .arg(format!("--output-filename={}", chunk_wav.to_string_lossy()));
            if !lexicon_arg.is_empty() {
                cmd.arg(format!("--kokoro-lexicon={lexicon_arg}"));
            }
            if !fsts_arg.is_empty() {
                cmd.arg(format!("--tts-rule-fsts={fsts_arg}"));
            }
            cmd.arg(chunk_text);

            let out = cmd
                .output()
                .map_err(|e| format!("启动 sherpa-onnx-offline-tts 失败: {e}"))?;
            if !out.status.success() || !chunk_wav.is_file() {
                for p in &chunk_wavs {
                    let _ = fs::remove_file(p);
                }
                let _ = fs::remove_file(&chunk_wav);
                let err_msg = String::from_utf8_lossy(&out.stderr);
                return Err(format!(
                    "语音合成失败 ({}): {}",
                    out.status,
                    err_msg.lines().last().unwrap_or("unknown error")
                ));
            }
            chunk_wavs.push(chunk_wav);
        }

        // Read sub-cue PCM16 buffers only when needed for energy alignment before cleanup
        let mut chunk_pcm_cache: Vec<Option<ParsedPcm16Wav>> = Vec::with_capacity(chunk_wavs.len());
        for (idx, p) in chunk_wavs.iter().enumerate() {
            if want_captions && synth_units[idx].1.len() > 1 {
                let parsed = fs::read(p)
                    .ok()
                    .and_then(|bytes| parse_pcm16_wav_bytes(&bytes).ok());
                chunk_pcm_cache.push(parsed);
            } else {
                chunk_pcm_cache.push(None);
            }
        }

        let (dur, sr, chunk_timings) = if chunk_wavs.len() == 1 {
            fs::copy(&chunk_wavs[0], &final_output_path)
                .map_err(|e| format!("复制合成 WAV 失败: {e}"))?;
            let _ = fs::remove_file(&chunk_wavs[0]);
            let (d, r) = read_wav_info(&final_output_path).unwrap_or((0.0, 24000));
            (d, r, vec![(0.0, d)])
        } else {
            let res = concat_pcm16_wavs_with_timings(&chunk_wavs, pause_ms, &final_output_path);
            for p in &chunk_wavs {
                let _ = fs::remove_file(p);
            }
            res?
        };

        let (caps, align_kind) = if !want_captions {
            (Vec::new(), "none".to_string())
        } else {
            let mut all_cues = Vec::new();
            let mut used_energy = false;
            let mut used_prop = false;
            for ((_, sub_cues), (&(c_start, c_end), pcm_opt)) in synth_units
                .iter()
                .zip(chunk_timings.iter().zip(chunk_pcm_cache.iter()))
            {
                let (aligned, mode) = align_sub_cues_with_pcm16(
                    sub_cues,
                    c_start,
                    c_end,
                    pcm_opt
                        .as_ref()
                        .map(|p| (p.pcm_data.as_slice(), p.channels, p.sample_rate)),
                );
                if mode == "chunk-energy" {
                    used_energy = true;
                } else if mode == "proportional" {
                    used_prop = true;
                }
                all_cues.extend(aligned);
            }
            let overall_mode = if used_energy {
                "chunk-energy"
            } else if used_prop {
                "proportional"
            } else {
                "exact-segment"
            };
            (all_cues, overall_mode.to_string())
        };

        (
            "sherpa-onnx:kokoro".to_string(),
            model_id_used,
            voice_used,
            synth_units.len(),
            dur,
            sr,
            caps,
            align_kind,
        )
    };

    let audio_base64 = if options.return_base64 == Some(true) {
        fs::metadata(&final_output_path)
            .ok()
            .filter(|m| m.len() <= 8 * 1024 * 1024)
            .and_then(|_| fs::read(&final_output_path).ok())
            .map(|b| encode_base64(&b))
    } else {
        None
    };

    Ok(TtsSynthesizeResult {
        ok: true,
        path: final_output_path.to_string_lossy().to_string(),
        duration_sec,
        sample_rate,
        engine: engine_label,
        model_id: model_id_used,
        voice_id: voice_used,
        speed,
        chunk_count,
        captions,
        caption_alignment,
        audio_base64,
    })
}

pub fn tts_list_voices_impl_in(base: &Path) -> Value {
    let status = build_status_in(base);
    json!({
        "ok": true,
        "ttsBackendMode": status.config.tts_backend_mode,
        "ttsRuntimeAvailable": status.tts_runtime_available,
        "ttsReady": status.tts_ready,
        "activeTtsModelId": status.config.active_tts_model_id,
        "activeTtsVoiceId": status.config.active_tts_voice_id,
        "ttsSpeed": status.config.tts_speed,
        "models": status.tts_models,
        "voices": status.tts_voices,
    })
}

fn find_single_bin_recursive(root: &Path, target: &str, depth: usize) -> Option<PathBuf> {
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
                if n.eq_ignore_ascii_case(target) {
                    return Some(p);
                }
            }
        } else if p.is_dir() && depth > 0 {
            subdirs.push(p);
        }
    }
    for sub in subdirs {
        if let Some(found) = find_single_bin_recursive(&sub, target, depth - 1) {
            return Some(found);
        }
    }
    None
}

fn find_bin_recursive(root: &Path, names: &[&str], depth: usize) -> Option<PathBuf> {
    for &target in names {
        if let Some(found) = find_single_bin_recursive(root, target, depth) {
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
    pub orientation_hint: Option<String>,
}

// Only surface a whole-source suggestion if a strict majority agrees and no window contradicts it.
fn orientation_consensus<'a>(hints: impl Iterator<Item = Option<&'a str>>) -> Option<String> {
    let mut direction = None;
    let mut total = 0;
    let mut votes = 0;
    for hint in hints {
        total += 1;
        if let Some(value) = hint {
            if direction.is_some() && direction != Some(value) {
                return None;
            }
            direction = Some(value);
            votes += 1;
        }
    }
    direction.filter(|_| votes * 2 > total).map(str::to_owned)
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

fn normalize_keep_hint(hint: &mut String) {
    if hint.trim().eq_ignore_ascii_case("likely-ng") {
        *hint = "ng-cut".to_string();
    }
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
            let mut keep_hint = get_str(&["keepHint", "keep_hint"], "keep");
            normalize_keep_hint(&mut keep_hint);
            return ParsedVisualTag {
                shot_type: get_str(&["shotType", "shot_type"], "talking-head"),
                speaker_state: get_str(&["speakerState", "speaker_state"], "unknown"),
                keep_hint,
                summary: get_str(&["summary", "description"], "画面正常"),
                ocr_keywords,
                orientation_hint: match get_str(&["orientationHint", "orientation_hint"], "").as_str() {
                    value @ ("rotate-90-ccw" | "rotate-90-cw" | "rotate-180") => Some(value.to_owned()),
                    _ => None,
                },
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
        orientation_hint: None,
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
        "orientation-v1|{}|{}|{}|{}|{}|{}",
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
                for w in &mut cached_res.windows {
                    normalize_keep_hint(&mut w.keep_hint);
                }
                cached_res.compact_visual_script = format_compact_visual_script(&cached_res.windows);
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
                "这是视频 {}-{} 区间按顺序拼成的2x2四格缩略图（左上是开始、右下是结束）。请严格返回单个 JSON 对象（不要输出多余文字）：{{\"shotType\":\"talking-head|screen-demo|b-roll|slides|product-closeup|mixed\",\"speakerState\":\"on-camera-confident|reading-script|hesitating-ng|silent-demonstration|off-camera|unknown\",\"keepHint\":\"keep|ng-cut|silent-demo-keep|cut-candidate|broll-candidate\",\"summary\":\"不超过25字中文画面描述\",\"ocrKeywords\":[\"屏幕关键文字\"]}}",
                format_mmss(w.start_sec),
                format_mmss(w.end_sec)
            )
        } else {
            format!(
                "这是口播视频 {}-{} 区间按时间顺序的2x2四格图。请重点判断人物状态（是否自信看镜头、低头看稿、卡顿重录NG、或正在无声演示产品/切录屏）与屏幕文字。只返回单个 JSON：{{\"shotType\":\"talking-head|screen-demo|product-closeup|slides|b-roll|mixed\",\"speakerState\":\"on-camera-confident|reading-script|hesitating-ng|silent-demonstration|off-camera|unknown\",\"keepHint\":\"keep|ng-cut|silent-demo-keep|cut-candidate|broll-candidate\",\"summary\":\"不超过25字中文总结\",\"ocrKeywords\":[\"关键标题\"]}}",
                format_mmss(w.start_sec),
                format_mmss(w.end_sec)
            )
        };

        let prompt = format!("{prompt} 若文字、人物与背景共同表明整幅画面方向错误，额外输出 orientationHint，值为纠正画面所需的旋转方向 rotate-90-ccw（逆时针90度）、rotate-90-cw（顺时针90度）或 rotate-180。人物躺卧、歪头、方向不确定或正常时省略。");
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
            orientation_hint: parsed.orientation_hint,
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
        orientation_hint: orientation_consensus(windows.iter().map(|w| w.orientation_hint.as_deref())),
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

struct SpeechChar {
    ch: char,
    start: f64,
    end: f64,
    exact_start: bool,
    exact_end: bool,
    boundary: bool,
}

// Prefer word offsets. Interpolate only when a take splits a token or we have
// segment-only text (e.g. SRT). Never change the transcript or cut list.
fn repeat_speech_chars(segments: &[TranscriptSegment]) -> Vec<SpeechChar> {
    let mut chars = Vec::new();
    for seg in segments {
        let base = chars.len();
        let mut prev_ascii = false;
        for ch in seg.text.chars() {
            if ch.is_alphanumeric() {
                chars.push(SpeechChar {
                    ch, start: 0.0, end: 0.0, exact_start: false, exact_end: false,
                    boundary: !prev_ascii || !ch.is_ascii_alphanumeric(),
                });
            }
            prev_ascii = ch.is_ascii_alphanumeric();
        }
        let span = &mut chars[base..];
        let mut pos = 0;
        for word in seg.words.iter().flatten() {
            let spoken = word.text.chars().filter(|ch| ch.is_alphanumeric());
            let n = spoken.clone().count();
            if n == 0 { continue; }
            if pos + n > span.len() || word.end_sec <= word.start_sec
                || (pos > 0 && word.start_sec < span[pos - 1].end)
                || !spoken.eq(span[pos..pos + n].iter().map(|c| c.ch)) {
                pos = 0;
                break;
            }
            let step = (word.end_sec - word.start_sec) / n as f64;
            for (i, c) in span[pos..pos + n].iter_mut().enumerate() {
                c.exact_start = i == 0;
                c.exact_end = i + 1 == n;
                c.start = word.start_sec + step * i as f64;
                c.end = if c.exact_end { word.end_sec } else { c.start + step };
            }
            pos += n;
        }
        if pos != span.len() {
            let step = (seg.end_sec - seg.start_sec) / span.len() as f64;
            for (i, c) in span.iter_mut().enumerate() {
                c.start = seg.start_sec + step * i as f64;
                c.end = c.start + step;
                c.exact_start = false;
                c.exact_end = false;
            }
        }
    }
    chars
}

fn detect_repeat_takes(segments: &[TranscriptSegment]) -> Vec<RepeatTake> {
    let chars = repeat_speech_chars(segments);
    let mut candidates = Vec::new();
    let mut start = 0;
    // Short, adjacent exact matches only. Bound the search even for very long
    // untimed captions and avoid matching fragments inside Latin words.
    while start + 6 <= chars.len() {
        let mut next = start + 1;
        if chars[start].boundary {
            for n in 3..=48.min((chars.len() - start) / 2) {
                let phrase = &chars[start..start + n];
                if !chars[start + n].boundary
                    || phrase.iter().all(|c| c.ch == phrase[0].ch)
                    || (n % 2 == 0 && phrase.iter().enumerate().all(|(i, c)| c.ch == phrase[i % 2].ch)) {
                    continue;
                }
                let mut takes = Vec::new();
                let mut estimated = false;
                let mut at = start;
                while at + n <= chars.len() {
                    let block = &chars[at..at + n];
                    let first = &block[0];
                    let last = &block[n - 1];
                    if last.end - chars[start].start > 5.0 + 1e-6
                        || last.end <= first.start
                        || (at > start && first.start + 1e-6 < chars[at - 1].end)
                        || chars.get(at + n).is_some_and(|c| !c.boundary)
                        || !phrase.iter().zip(block).all(|(a, b)| a.ch.eq_ignore_ascii_case(&b.ch)) {
                        break;
                    }
                    estimated |= !first.exact_start || !last.exact_end;
                    takes.push([round2(first.start), round2(last.end)]);
                    at += n;
                }
                if takes.len() >= 2 {
                    candidates.push(RepeatTake {
                        phrase: phrase.iter().map(|c| c.ch).collect(),
                        suggested_keep: takes[takes.len() - 1],
                        takes,
                        estimated,
                    });
                    next = at;
                    break;
                }
            }
        }
        start = next;
    }
    candidates
}

pub fn build_fused_talking_head_timeline(
    duration_sec: f64,
    silence_report: Option<&SilenceReport>,
    transcript: Option<&TranscribeResult>,
    visual: Option<&VisualIndexResult>,
    repeat_takes: &[RepeatTake],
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

    if !repeat_takes.is_empty() {
        lines.push(String::new());
        lines.push("### 疑似重说，请复听确认是否刻意强调，不要自动删片".to_string());
        for candidate in repeat_takes {
            let ranges = candidate.takes.iter()
                .map(|[s, e]| format!("[{s:.2}, {e:.2}]"))
                .collect::<Vec<_>>().join("、");
            let timing = if candidate.estimated { "（估时）" } else { "" };
            lines.push(format!(
                "- [repeat-take] 「{}」{} {} 秒，若确认重说，建议保留最后一遍",
                candidate.phrase, timing, ranges
            ));
        }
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
        match transcribe_media_impl(opts.transcribe_options()) {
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

    let repeat_takes = transcript.as_ref()
        .map(|tr| detect_repeat_takes(&tr.segments))
        .unwrap_or_default();
    let fused = build_fused_talking_head_timeline(
        duration_sec,
        silence_report.as_ref(),
        transcript.as_ref(),
        visual_index.as_ref(),
        &repeat_takes,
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
        repeat_takes,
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

#[cfg(not(target_os = "macos"))]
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

    let tts_bin = resolve_sherpa_tts_path_in(base);
    let tts_models: Vec<LocalModelPresetDto> = TTS_PRESETS
        .iter()
        .map(|s| inspect_preset_installed(base, s, &config.active_tts_model_id))
        .collect();
    let active_kokoro = resolve_active_kokoro_model_in(base, &config.active_tts_model_id);
    let tts_ready = if config.tts_backend_mode.eq_ignore_ascii_case("custom") {
        config
            .tts_custom_base_url
            .as_deref()
            .map(|u| u.starts_with("http://") || u.starts_with("https://"))
            .unwrap_or(false)
    } else {
        tts_bin.is_some() && active_kokoro.is_some()
    };
    let speaker_names = active_kokoro
        .as_ref()
        .and_then(|(_, files)| extract_kokoro_speaker_names_from_onnx(&files.model_onnx));
    let tts_voices = build_kokoro_voice_presets(speaker_names.as_deref());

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
        tts_runtime_available: tts_bin.is_some(),
        tts_runtime_path: tts_bin.map(|p| p.to_string_lossy().to_string()),
        tts_ready,
        tts_models,
        tts_voices,
        storage_dir: root_dir.to_string_lossy().to_string(),
        disk_usage_bytes,
    }
}

// The status/config/delete/stop commands below walk the local-AI directory tree (dir sizes,
// runtime binary discovery, Kokoro ONNX metadata), may spawn `nvidia-smi` on first use, or delete
// multi-GB model folders. Sync Tauri commands run on the main thread and would freeze every window
// meanwhile, so they all hop onto the blocking pool like `local_ai_start_vlm` does.
#[tauri::command]
pub async fn local_ai_status() -> Result<LocalAiStatusDto, String> {
    tauri::async_runtime::spawn_blocking(|| build_status_in(&pie_home_dir()))
        .await
        .map_err(|e| format!("local_ai_status task failed: {e}"))
}

#[tauri::command]
pub async fn local_ai_save_config(patch: LocalAiConfigPatch) -> Result<LocalAiStatusDto, String> {
    tauri::async_runtime::spawn_blocking(move || local_ai_save_config_blocking(patch))
        .await
        .map_err(|e| format!("local_ai_save_config task failed: {e}"))?
}

fn local_ai_save_config_blocking(patch: LocalAiConfigPatch) -> Result<LocalAiStatusDto, String> {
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
    if let Some(tm) = patch.tts_backend_mode {
        if tm == "builtin" || tm == "custom" {
            cfg.tts_backend_mode = tm;
        }
    }
    if let Some(tm_id) = patch.active_tts_model_id {
        if !tm_id.trim().is_empty() {
            cfg.active_tts_model_id = tm_id.trim().to_string();
        }
    }
    if let Some(tv_id) = patch.active_tts_voice_id {
        if !tv_id.trim().is_empty() {
            cfg.active_tts_voice_id = tv_id.trim().to_string();
        }
    }
    if let Some(sp) = patch.tts_speed {
        if sp.is_finite() {
            cfg.tts_speed = sp.clamp(0.5, 2.0);
        }
    }
    if let Some(u) = patch.tts_custom_base_url {
        let trimmed = u.trim().to_string();
        cfg.tts_custom_base_url = if trimmed.is_empty() { None } else { Some(trimmed) };
    }
    if let Some(n) = patch.tts_custom_model_name {
        let trimmed = n.trim().to_string();
        cfg.tts_custom_model_name = if trimmed.is_empty() { None } else { Some(trimmed) };
    }
    if let Some(vn) = patch.tts_custom_voice_name {
        let trimmed = vn.trim().to_string();
        cfg.tts_custom_voice_name = if trimmed.is_empty() { None } else { Some(trimmed) };
    }
    if let Some(k) = patch.tts_custom_api_key {
        let trimmed = k.trim().to_string();
        cfg.tts_custom_api_key = if trimmed.is_empty() { None } else { Some(trimmed) };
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
        "sherpa-onnx" => {
            let expected = if cfg!(target_os = "windows") {
                vec!["sherpa-onnx-offline-tts.exe".to_string()]
            } else {
                vec!["sherpa-onnx-offline-tts".to_string()]
            };
            mgr.enqueue_local_ai_runtime(
                "sherpa-onnx".to_string(),
                "sherpa-onnx 本地配音引擎".to_string(),
                "k2-fsa/sherpa-onnx".to_string(),
                explicit_url,
                runtime_dir_in(&base, "sherpa-onnx"),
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
            let (url, fallbacks) = if spec.category == "tts" {
                (
                    format!("https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/{fname}"),
                    Vec::new(),
                )
            } else {
                build_hf_urls(spec.repo, fname, &cfg.mirror_mode)
            };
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
pub async fn local_ai_delete_model(model_id: String) -> Result<LocalAiStatusDto, String> {
    tauri::async_runtime::spawn_blocking(move || local_ai_delete_model_blocking(model_id))
        .await
        .map_err(|e| format!("local_ai_delete_model task failed: {e}"))?
}

fn local_ai_delete_model_blocking(model_id: String) -> Result<LocalAiStatusDto, String> {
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
pub async fn local_ai_stop_vlm() -> Result<LocalAiStatusDto, String> {
    tauri::async_runtime::spawn_blocking(|| {
        stop_vlm_server();
        build_status_in(&pie_home_dir())
    })
    .await
    .map_err(|e| format!("local_ai_stop_vlm task failed: {e}"))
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

#[tauri::command]
pub async fn local_ai_tts_list_voices() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| tts_list_voices_impl_in(&pie_home_dir()))
        .await
        .map_err(|e| format!("local_ai_tts_list_voices task failed: {e}"))
}

#[tauri::command]
pub async fn media_synthesize_voice(
    options: TtsSynthesizeOptions,
) -> Result<TtsSynthesizeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        media_synthesize_voice_impl_in(&pie_home_dir(), options)
    })
    .await
    .map_err(|e| format!("media_synthesize_voice task failed: {e}"))?
}

#[tauri::command]
pub async fn local_ai_get_pronunciations() -> Result<TtsPronunciationConfig, String> {
    Ok(load_pronunciations_in(&pie_home_dir()))
}

#[tauri::command]
pub async fn local_ai_save_pronunciations(
    config: TtsPronunciationConfig,
) -> Result<TtsPronunciationConfig, String> {
    tauri::async_runtime::spawn_blocking(move || save_pronunciations_in(&pie_home_dir(), &config))
        .await
        .map_err(|e| format!("local_ai_save_pronunciations task failed: {e}"))?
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
    fn only_explicit_agreeing_orientation_hints_apply() {
        let ccw = parse_vlm_window_json(r#"{"orientationHint":"rotate-90-ccw"}"#);
        let hint = ccw.orientation_hint.as_deref();
        assert_eq!(hint, Some("rotate-90-ccw"));
        assert!(parse_vlm_window_json(r#"{"summary":"人物横躺","orientationHint":"unknown"}"#).orientation_hint.is_none());
        assert_eq!(orientation_consensus([hint, None, hint].into_iter()).as_deref(), hint);
        assert_eq!(orientation_consensus([hint, None].into_iter()), None);
        assert_eq!(orientation_consensus([hint, hint, Some("rotate-180")].into_iter()), None);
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
        assert_eq!(parse_vlm_window_json(r#"{"keepHint":"likely-ng"}"#).keep_hint, "ng-cut");
        assert_eq!(parse_vlm_window_json(r#"{"keepHint":"cut-candidate"}"#).keep_hint, "cut-candidate");
    }

    #[test]
    fn asr_task_options_keep_prompt_and_hotwords_during_fusion() {
        let args = serde_json::json!({
            "path": "test.wav", "async": true, "prompt": "简体中文", "hotwords": ["口播", "剪辑"],
            "asrModel": "small", "force": true, "subtitlePath": "test.srt"
        });
        let direct: TranscribeOptions = serde_json::from_value(args.clone()).unwrap();
        let fused: TalkingHeadAnalysisOptions = serde_json::from_value(args).unwrap();
        let opts = fused.transcribe_options();
        assert_eq!(opts.prompt.as_deref(), Some("简体中文"));
        assert_eq!(opts.hotwords, Some(vec!["口播".into(), "剪辑".into()]));
        assert_eq!(direct.prompt, opts.prompt);
        assert_eq!(direct.hotwords, opts.hotwords);
        assert_eq!(opts.force_transcribe, Some(true));
        assert_eq!(opts.model.as_deref(), Some("small"));
        assert_eq!(opts.subtitle_path.as_deref(), Some("test.srt"));
    }

    #[test]
    fn repeat_takes_span_segments_keep_the_last_and_leave_following_words_alone() {
        let (_, segs) = crate::transcribe::parse_whisper_json(r#"{"segments":[
            {"start":0,"end":1,"text":"适度水解，","words":[
                {"start":0,"end":1,"word":"适度水解"}]},
            {"start":1.2,"end":4,"text":"适度水解，适度水解奶粉","words":[
                {"start":1.2,"end":2,"word":"适度水解"},
                {"start":2,"end":2.1,"word":"，"},
                {"start":2.2,"end":3,"word":"适度"},
                {"start":3,"end":3.5,"word":"水解"},
                {"start":3.5,"end":4,"word":"奶粉"}]}
        ]}"#).unwrap();
        let repeats = detect_repeat_takes(&segs);
        assert_eq!(repeats.len(), 1);
        assert_eq!(repeats[0].phrase, "适度水解");
        assert_eq!(repeats[0].takes, vec![[0., 1.], [1.2, 2.], [2.2, 3.5]]);
        assert_eq!(repeats[0].suggested_keep, [2.2, 3.5]);
        assert!(!repeats[0].estimated);
        let timeline = build_fused_talking_head_timeline(4., None, None, None, &repeats);
        assert!(timeline.contains("repeat-take"));
        assert!(timeline.contains("不要自动删片"));
        assert!(timeline.contains("保留最后一遍"));
    }

    #[test]
    fn repeat_takes_mark_interpolation_and_filter_distant_or_ambiguous_matches() {
        let (_, segs) = crate::transcribe::parse_whisper_json(r#"{"segments":[
            {"start":0,"end":2,"text":"看这里看这里","words":[{"start":0,"end":2,"word":"看这里看这里"}]}
        ]}"#).unwrap();
        let inside_word = detect_repeat_takes(&segs);
        assert_eq!(inside_word[0].takes, vec![[0., 1.], [1., 2.]]);
        assert!(inside_word[0].estimated);
        let subtitles = crate::transcribe::parse_srt_or_vtt(
            "1\n00:00:00,000 --> 00:00:01,000\n大家好\n\n2\n00:00:05,000 --> 00:00:06,000\n大家好\n"
        );
        assert!(detect_repeat_takes(&subtitles).is_empty());
        for text in ["哈哈哈哈哈哈", "非常非常非常非常", "大家好欢迎大家好", "abcabc"] {
            let mut seg = subtitles[0].clone();
            seg.text = text.to_string();
            assert!(detect_repeat_takes(&[seg]).is_empty(), "{text}");
        }
        let mut seg = subtitles[0].clone();
        seg.text = "Hello, hello!".to_string();
        assert!(detect_repeat_takes(&[seg])[0].estimated);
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
            orientation_hint: None,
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
                    orientation_hint: None,
                    sample_times_sec: vec![2.0, 5.5, 10.0, 13.0],
                },
                VisualWindowTag {
                    index: 2,
                    start_sec: 15.0,
                    end_sec: 30.0,
                    shot_type: "talking-head".to_string(),
                    speaker_state: "hesitating-ng".to_string(),
                    keep_hint: "ng-cut".to_string(),
                    summary: "卡壳停顿后准备重说".to_string(),
                    ocr_keywords: vec![],
                    orientation_hint: None,
                    sample_times_sec: vec![17.0, 21.0, 25.0, 28.0],
                },
            ],
            compact_visual_script: "[V001 00:00.00-00:15.00] [product-closeup | silent-demonstration | silent-demo-keep] 双手举起麦克风展示接口".to_string(),
            cache_path: None,
        };

        let timeline = build_fused_talking_head_timeline(30.0, Some(&sr), None, Some(&vi), &[]);
        assert!(timeline.contains("疑似无声演示，请勿直接砍掉"));
        assert!(timeline.contains("product-closeup"));
        assert!(timeline.contains("ng-cut"));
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

    fn make_pcm16_wav_bytes(sample_rate: u32, num_samples: usize, sample_val: i16) -> Vec<u8> {
        let data_bytes = (num_samples * 2) as u32;
        let riff_size = 36u32 + data_bytes;
        let mut buf = Vec::with_capacity(44 + data_bytes as usize);
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&riff_size.to_le_bytes());
        buf.extend_from_slice(b"WAVE");
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&16u32.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes());
        buf.extend_from_slice(&sample_rate.to_le_bytes());
        buf.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        buf.extend_from_slice(&2u16.to_le_bytes());
        buf.extend_from_slice(&16u16.to_le_bytes());
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&data_bytes.to_le_bytes());
        for _ in 0..num_samples {
            buf.extend_from_slice(&sample_val.to_le_bytes());
        }
        buf
    }

    #[test]
    fn splits_sentences_and_concatenates_pcm16_wavs() {
        let chunks = split_tts_sentences(
            "第一句欢迎使用 Pie AICut。第二句支持中英文混读！第三句非常简短。",
            28,
        );
        assert!(chunks.len() >= 2);

        let tmp = std::env::temp_dir().join(format!("pie-tts-wav-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let w1 = tmp.join("w1.wav");
        let w2 = tmp.join("w2.wav");
        let merged = tmp.join("merged.wav");
        fs::write(&w1, make_pcm16_wav_bytes(24000, 12000, 1200)).unwrap(); // 0.5s
        fs::write(&w2, make_pcm16_wav_bytes(24000, 12000, -1200)).unwrap(); // 0.5s

        let (dur, sr, timings) = concat_pcm16_wavs_with_timings(&[w1, w2], 250, &merged).unwrap();
        assert_eq!(sr, 24000);
        assert!((dur - 1.25).abs() < 0.01);
        assert_eq!(timings.len(), 2);
        assert!((timings[0].0 - 0.0).abs() < 0.005);
        assert!((timings[0].1 - 0.5).abs() < 0.005);
        assert!((timings[1].0 - 0.75).abs() < 0.005);
        assert!((timings[1].1 - 1.25).abs() < 0.005);
        let (read_dur, read_sr) = read_wav_info(&merged).unwrap();
        assert_eq!(read_sr, 24000);
        assert!((read_dur - 1.25).abs() < 0.01);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn aligns_sub_cues_to_pcm16_energy_valley() {
        // Construct 1.0s mono 24kHz PCM16: loud during [0..0.60s], silent valley [0.60..0.72s], loud [0.72..1.00s]
        let sr = 24000usize;
        let mut pcm = Vec::with_capacity(sr * 2);
        for i in 0..sr {
            let val: i16 = if i >= (0.60 * sr as f64) as usize && i < (0.72 * sr as f64) as usize {
                0
            } else if i % 2 == 0 {
                6000
            } else {
                -6000
            };
            pcm.extend_from_slice(&val.to_le_bytes());
        }
        // Two cues of equal weight -> naive midpoint is 0.50s, but ±25% search covers [0.375..0.625] -> snaps into valley >=0.60s!
        let cues = vec![
            "第一句稍微长一点的描述，".to_string(),
            "第二句紧接在停顿之后。".to_string(),
        ];
        let (aligned, mode) = align_sub_cues_with_pcm16(&cues, 0.0, 1.0, Some((&pcm, 1, 24000)));
        assert_eq!(mode, "chunk-energy");
        assert_eq!(aligned.len(), 2);
        assert_eq!(aligned[0].start, 0.0);
        assert!(aligned[0].end >= 0.58 && aligned[0].end <= 0.65, "boundary={}", aligned[0].end);
        assert_eq!(aligned[1].start, aligned[0].end);
        assert_eq!(aligned[1].end, 1.0);
    }

    #[test]
    fn resolves_kokoro_speaker_sid_from_onnx_metadata_or_curated_fallback() {
        assert_eq!(resolve_kokoro_sid("af_maple", None), 0);
        assert_eq!(resolve_kokoro_sid("zf_001", None), 3);
        assert_eq!(resolve_kokoro_sid("zm_009", None), 59);
        assert_eq!(resolve_kokoro_sid("18", None), 18);

        let fake_meta = vec![
            "af_maple".to_string(),
            "af_sol".to_string(),
            "bf_vale".to_string(),
            "zf_001".to_string(),
            "zm_009".to_string(),
        ];
        assert_eq!(resolve_kokoro_sid("zm_009", Some(&fake_meta)), 4);
    }

    #[test]
    fn synthesizes_voice_against_mock_openai_tts_server() {
        let tmp = std::env::temp_dir().join(format!("pie-tts-http-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let wav_bytes = make_pcm16_wav_bytes(24000, 24000, 800); // 1.0s
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let wav_clone = wav_bytes.clone();
        let srv = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut req_line = String::new();
            reader.read_line(&mut req_line).unwrap();
            assert!(req_line.contains("/v1/audio/speech"));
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
            let hdr = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                wav_clone.len()
            );
            stream.write_all(hdr.as_bytes()).unwrap();
            stream.write_all(&wav_clone).unwrap();
        });

        let home = tmp.join("home");
        save_config_in(
            &home,
            &LocalAiConfig {
                tts_backend_mode: "custom".to_string(),
                tts_custom_base_url: Some(format!("http://127.0.0.1:{port}")),
                tts_custom_model_name: Some("kokoro-test".to_string()),
                ..LocalAiConfig::default()
            },
        )
        .unwrap();

        let out_wav = tmp.join("project").join("voice.wav");
        let res = media_synthesize_voice_impl_in(
            &home,
            TtsSynthesizeOptions {
                text: "测试配音生成".to_string(),
                output_path: Some(out_wav.to_string_lossy().to_string()),
                voice_id: Some("zf_001".to_string()),
                speed: Some(1.05),
                return_base64: Some(true),
                ..TtsSynthesizeOptions::default()
            },
        )
        .unwrap();
        srv.join().unwrap();

        assert!(res.ok);
        assert!(out_wav.is_file());
        assert_eq!(res.sample_rate, 24000);
        assert!((res.duration_sec - 1.0).abs() < 0.01);
        assert!(res.audio_base64.is_some());
        assert_eq!(res.captions.len(), 1);
        assert_eq!(res.captions[0].text, "测试配音生成");
        assert_eq!(res.caption_alignment, "exact-segment");

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn synthesizes_segments_with_exact_caption_timings_on_mock_openai_server() {
        let tmp = std::env::temp_dir().join(format!("pie-tts-segs-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let wav1 = make_pcm16_wav_bytes(24000, 12000, 700); // 0.5s
        let wav2 = make_pcm16_wav_bytes(24000, 24000, -700); // 1.0s
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let srv = thread::spawn(move || {
            for wav in [wav1, wav2] {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(stream.try_clone().unwrap());
                let mut req_line = String::new();
                reader.read_line(&mut req_line).unwrap();
                let mut content_len = 0usize;
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    if line.trim().is_empty() {
                        break;
                    }
                    if let Some((k, v)) = line.trim().split_once(':') {
                        if k.trim().eq_ignore_ascii_case("Content-Length") {
                            content_len = v.trim().parse().unwrap_or(0);
                        }
                    }
                }
                if content_len > 0 {
                    let mut body_buf = vec![0u8; content_len];
                    reader.read_exact(&mut body_buf).unwrap();
                }
                let hdr = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    wav.len()
                );
                stream.write_all(hdr.as_bytes()).unwrap();
                stream.write_all(&wav).unwrap();
            }
        });

        let home = tmp.join("home");
        save_config_in(
            &home,
            &LocalAiConfig {
                tts_backend_mode: "custom".to_string(),
                tts_custom_base_url: Some(format!("http://127.0.0.1:{port}")),
                tts_custom_model_name: Some("kokoro-test".to_string()),
                ..LocalAiConfig::default()
            },
        )
        .unwrap();

        let out_wav = tmp.join("project").join("voice-segs.wav");
        let res = media_synthesize_voice_impl_in(
            &home,
            TtsSynthesizeOptions {
                segments: Some(vec!["第一句旁白。".to_string(), "第二句稍长一些。".to_string()]),
                output_path: Some(out_wav.to_string_lossy().to_string()),
                sentence_pause_ms: Some(250),
                ..TtsSynthesizeOptions::default()
            },
        )
        .unwrap();
        srv.join().unwrap();

        assert!(res.ok);
        assert_eq!(res.chunk_count, 2);
        assert!((res.duration_sec - 1.75).abs() < 0.01);
        assert_eq!(res.caption_alignment, "exact-segment");
        assert_eq!(res.captions.len(), 2);
        assert_eq!(res.captions[0].text, "第一句旁白。");
        assert!((res.captions[0].start - 0.0).abs() < 0.005);
        assert!((res.captions[0].end - 0.5).abs() < 0.005);
        assert_eq!(res.captions[1].text, "第二句稍长一些。");
        assert!((res.captions[1].start - 0.75).abs() < 0.005);
        assert!((res.captions[1].end - 1.75).abs() < 0.005);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rewrites_inline_and_word_boundary_pronunciations_without_corrupting_captions() {
        let mut global = BTreeMap::new();
        global.insert("Claude".to_string(), "克劳德".to_string());
        global.insert("AI".to_string(), "爱哎".to_string());
        global.insert("OS".to_string(), "操作系统".to_string());
        global.insert("Claude Code".to_string(), "克劳德 扣德".to_string());

        let mut call = HashMap::new();
        call.insert("Anthropic".to_string(), "ipa:æ n θ ɹ ɑ p ɪ k".to_string());

        let (text_rules, lex_rules) = merge_pronunciation_entries(&global, Some(&call));
        assert_eq!(lex_rules.len(), 1);
        assert_eq!(lex_rules[0].0, "Anthropic");

        // Longest match + ASCII word boundaries + inline override never double-substituted
        let raw = "在macOS上用 {{Claude|克洛德}} 和 Claude Code，said 里有 AI 但不应替换 Anthropic。";
        let rw = rewrite_text_for_tts(raw, &text_rules);
        assert_eq!(
            rw.display_text,
            "在macOS上用 Claude 和 Claude Code，said 里有 AI 但不应替换 Anthropic。"
        );
        assert_eq!(
            rw.spoken_text,
            "在macOS上用 克洛德 和 克劳德 扣德，said 里有 爱哎 但不应替换 Anthropic。"
        );
        assert!(rw.inline_lexicons.is_empty());

        // CJK adjacency still triggers word-boundary match
        let cjk_adj = rewrite_text_for_tts("用Claude测试AI功能", &text_rules);
        assert_eq!(cjk_adj.display_text, "用Claude测试AI功能");
        assert_eq!(cjk_adj.spoken_text, "用克劳德测试爱哎功能");

        // Freeform raw sentence grouping strips inline syntax only in captions
        let (units, inline_lex) = group_raw_sentences_for_tts(
            "第一句用 {{Claude|克劳德}}。第二句讲 Claude Code 和 {{Qwen|ipa:t ɕ ɥ ɛ n}}！",
            &text_rules,
            26,
            80,
        );
        assert_eq!(units.len(), 2);
        assert_eq!(units[0].0, "第一句用 克劳德。");
        assert_eq!(units[0].1, vec!["第一句用 Claude。".to_string()]);
        assert_eq!(units[1].0, "第二句讲 克劳德 扣德 和 Qwen！");
        assert_eq!(units[1].1, vec!["第二句讲 克劳德 扣德 和 Qwen！".to_string()].into_iter().map(|_| "第二句讲 Claude Code 和 Qwen！".to_string()).collect::<Vec<_>>());
        assert_eq!(inline_lex, vec![("Qwen".to_string(), "ipa:t ɕ ɥ ɛ n".to_string())]);
    }

    #[test]
    fn builds_and_validates_kokoro_merged_lexicon_and_saves_pronunciations() {
        let tmp = std::env::temp_dir().join(format!("pie-tts-lex-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let home = tmp.join("home");
        let model_dir = tmp.join("kokoro");
        fs::create_dir_all(&model_dir).unwrap();

        let tokens_txt = model_dir.join("tokens.txt");
        let en_lex = model_dir.join("lexicon-us-en.txt");
        let zh_lex = model_dir.join("lexicon-zh.txt");
        fs::write(&tokens_txt, "k 1\nl 2\nɔ 3\nd 4\n").unwrap();
        fs::write(&en_lex, "claude k d\nhello k l\n").unwrap();
        fs::write(&zh_lex, "好 d 3\n").unwrap();

        let kokoro = KokoroModelFiles {
            model_onnx: model_dir.join("model.onnx"),
            voices_bin: model_dir.join("voices.bin"),
            tokens_txt: tokens_txt.clone(),
            lexicons: vec![en_lex.clone(), zh_lex.clone()],
            rule_fsts: Vec::new(),
        };

        // Invalid token must return helpful error
        let bad = prepare_kokoro_merged_lexicon(
            &home,
            &kokoro,
            &[("Claude".to_string(), "ipa:k BAD_TOK".to_string())],
        );
        assert!(bad.is_err());
        assert!(bad.unwrap_err().contains("BAD_TOK"));

        // Space in key must fail with clear message
        let space_key = prepare_kokoro_merged_lexicon(
            &home,
            &kokoro,
            &[("Claude Code".to_string(), "ipa:k l".to_string())],
        );
        assert!(space_key.is_err());

        // Valid token produces deduplicated merged lexicon placing custom entry once
        let merged = prepare_kokoro_merged_lexicon(
            &home,
            &kokoro,
            &[("Claude".to_string(), "ipa:k l ɔ d".to_string())],
        )
        .unwrap();
        assert_eq!(merged.len(), 1);
        let merged_content = fs::read_to_string(&merged[0]).unwrap();
        let claude_lines: Vec<&str> = merged_content
            .lines()
            .filter(|l| l.starts_with("claude "))
            .collect();
        assert_eq!(claude_lines, vec!["claude k l ɔ d"]);
        assert!(merged_content.contains("hello k l"));
        assert!(merged_content.contains("好 d 3"));

        // Persistent store roundtrip
        let mut entries = BTreeMap::new();
        entries.insert(" Claude ".to_string(), " 克劳德 ".to_string());
        entries.insert("".to_string(), "ignored".to_string());
        let saved = save_pronunciations_in(&home, &TtsPronunciationConfig { entries }).unwrap();
        assert_eq!(saved.entries.get("Claude").map(String::as_str), Some("克劳德"));
        assert!(!saved.entries.contains_key(""));
        let loaded = load_pronunciations_in(&home);
        assert_eq!(loaded, saved);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn mock_openai_tts_receives_spoken_text_while_captions_preserve_display_text() {
        let tmp = std::env::temp_dir().join(format!("pie-tts-pron-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let wav = make_pcm16_wav_bytes(24000, 12000, 500);
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = std::sync::mpsc::channel::<String>();
        let srv = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut req_line = String::new();
            reader.read_line(&mut req_line).unwrap();
            let mut content_len = 0usize;
            loop {
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                if line.trim().is_empty() {
                    break;
                }
                if let Some((k, v)) = line.trim().split_once(':') {
                    if k.trim().eq_ignore_ascii_case("Content-Length") {
                        content_len = v.trim().parse().unwrap_or(0);
                    }
                }
            }
            let mut body_buf = vec![0u8; content_len];
            if content_len > 0 {
                reader.read_exact(&mut body_buf).unwrap();
            }
            tx.send(String::from_utf8_lossy(&body_buf).to_string()).unwrap();
            let hdr = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: audio/wav\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                wav.len()
            );
            stream.write_all(hdr.as_bytes()).unwrap();
            stream.write_all(&wav).unwrap();
        });

        let home = tmp.join("home");
        save_config_in(
            &home,
            &LocalAiConfig {
                tts_backend_mode: "custom".to_string(),
                tts_custom_base_url: Some(format!("http://127.0.0.1:{port}")),
                tts_custom_model_name: Some("kokoro-test".to_string()),
                ..LocalAiConfig::default()
            },
        )
        .unwrap();
        let mut global = BTreeMap::new();
        global.insert("Claude".to_string(), "克劳德".to_string());
        save_pronunciations_in(&home, &TtsPronunciationConfig { entries: global }).unwrap();

        let out_wav = tmp.join("project").join("voice-pron.wav");
        let res = media_synthesize_voice_impl_in(
            &home,
            TtsSynthesizeOptions {
                segments: Some(vec!["用 {{Cursor|科索}} 和 Claude 测试。".to_string()]),
                output_path: Some(out_wav.to_string_lossy().to_string()),
                ..TtsSynthesizeOptions::default()
            },
        )
        .unwrap();
        srv.join().unwrap();

        let sent_json: Value = serde_json::from_str(&rx.recv().unwrap()).unwrap();
        assert_eq!(sent_json["input"], "用 科索 和 克劳德 测试。");
        assert_eq!(res.captions.len(), 1);
        assert_eq!(res.captions[0].text, "用 Cursor 和 Claude 测试。");

        let _ = fs::remove_dir_all(&tmp);
    }
}
