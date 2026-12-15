use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::agent_bridge::decode_base64;
use crate::audio_qc::{
    decode_audio_to_mono_pcm, detect_silences_in_pcm, detect_whistles_in_pcm, SilenceSegment,
    WhistleHit,
};

const MAX_INSPECT_FILES: usize = 24;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSliceTrack {
    pub id: String,
    pub kind: String, // "voice" | "bgm" | "sfx" | "video"
    pub file: String,
    pub start_sec: f64,
    pub duration_sec: f64,
    #[serde(default = "default_gain")]
    pub gain: f64,
    #[serde(default)]
    pub source_offset_sec: f64,
    #[serde(default = "default_playback_rate")]
    pub playback_rate: f64,
    #[serde(default)]
    pub speed_segments: Vec<SpeedAudioSegment>,
    #[serde(default)]
    pub audio_fade_sec: Option<f64>,
    #[serde(default)]
    pub bgm: Option<crate::audio_mix::BgmSpec>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeedAudioSegment {
    pub start_sec: f64,
    pub duration_sec: f64,
    pub source_offset_sec: f64,
    pub playback_rate: f64,
}

fn default_gain() -> f64 {
    1.0
}

fn default_playback_rate() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaProbeResult {
    pub path: String,
    pub exists: bool,
    pub bytes: u64,
    pub format_name: Option<String>,
    pub duration_sec: Option<f64>,
    pub bitrate_kbps: Option<u64>,
    pub has_video: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub fps: Option<f64>,
    pub nominal_fps: Option<f64>,
    pub video_codec: Option<String>,
    pub pixel_format: Option<String>,
    pub rotation_deg: i32,
    pub has_audio: bool,
    pub audio_codec: Option<String>,
    pub audio_sample_rate: Option<u32>,
    pub audio_channels: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScratchFileResult {
    pub file_path: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectAudioClipResult {
    pub file_path: String,
    pub mime_type: String,
    pub start_sec: f64,
    pub end_sec: f64,
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub has_source_audio: bool,
    pub active_tracks: Vec<String>,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectVideoClipResult {
    pub file_path: String,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub frame_count: usize,
    pub duration_sec: f64,
    pub has_audio: bool,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PcmMetrics {
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub rms_db: f64,
    pub peak_db: f64,
    pub clipping_count: usize,
    pub silence_ratio: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackAudioQcResult {
    pub id: String,
    pub kind: String,
    pub file: String,
    pub exists: bool,
    pub metrics: Option<PcmMetrics>,
    pub whistles: Vec<WhistleHit>,
    pub silences: Vec<SilenceSegment>,
    pub warnings: Vec<String>,
}

pub fn inspect_scratch_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("pie-aicut-inspect");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create inspect scratch dir: {e}"))?;
    Ok(dir)
}

/// Dedicated persistent cache directory for synthesized builtin DSP SFX WAVs.
/// Kept completely separate from `pie-aicut-inspect/` so `MAX_INSPECT_FILES` LRU pruning
/// never deletes materialized SFX files needed by `inspect_render_audio_clip` or `mix_audio_and_mux`.
pub fn sfx_cache_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("pie-aicut-sfx-cache");
    fs::create_dir_all(&dir).map_err(|e| format!("Failed to create SFX cache dir: {e}"))?;
    Ok(dir)
}

fn fnv1a_64_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in input.as_bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

pub fn prune_inspect_dir_with_limit(dir: &Path, max_files: usize) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<(PathBuf, u128)> = rd
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if !p.is_file() {
                return None;
            }
            let modified = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            Some((p, modified))
        })
        .collect();
    if entries.len() <= max_files {
        return;
    }
    entries.sort_by_key(|(_, ts)| *ts);
    let remove_count = entries.len().saturating_sub(max_files);
    for (p, _) in entries.into_iter().take(remove_count) {
        let _ = fs::remove_file(p);
    }
}

fn sanitize_token(raw: &str, fallback: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(32)
        .collect();
    if clean.is_empty() {
        fallback.to_string()
    } else {
        clean
    }
}

fn unique_stamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros())
        .unwrap_or(0)
}

/// Pure-Rust RMS, peak dBFS, clipping and silence ratio analyzer.
pub fn analyze_pcm_metrics(samples: &[f32], sample_rate: u32) -> PcmMetrics {
    if samples.is_empty() || sample_rate == 0 {
        return PcmMetrics {
            duration_sec: 0.0,
            sample_rate,
            rms_db: -120.0,
            peak_db: -120.0,
            clipping_count: 0,
            silence_ratio: 1.0,
        };
    }
    let mut sum_sq = 0.0f64;
    let mut peak = 0.0f64;
    let mut clipping_count = 0usize;
    for &s in samples {
        let a = (s as f64).abs();
        sum_sq += a * a;
        if a > peak {
            peak = a;
        }
        if a >= 0.995 {
            clipping_count += 1;
        }
    }
    let rms = (sum_sq / samples.len() as f64).sqrt();
    let rms_db = if rms > 1e-10 {
        (20.0 * rms.log10() * 100.0).round() / 100.0
    } else {
        -120.0
    };
    let peak_db = if peak > 1e-10 {
        (20.0 * peak.log10() * 100.0).round() / 100.0
    } else {
        -120.0
    };
    let duration_sec = ((samples.len() as f64 / sample_rate as f64) * 1000.0).round() / 1000.0;
    let silences = detect_silences_in_pcm(samples, sample_rate, -38.0, 0.3, 0.0);
    let silent_sec: f64 = silences.iter().map(|s| s.duration_sec).sum();
    let silence_ratio = if duration_sec > 0.0 {
        ((silent_sec / duration_sec).clamp(0.0, 1.0) * 1000.0).round() / 1000.0
    } else {
        1.0
    };
    PcmMetrics {
        duration_sec,
        sample_rate,
        rms_db,
        peak_db,
        clipping_count,
        silence_ratio,
    }
}

/// Write a valid mono 16-bit PCM silent WAV file directly in pure Rust (zero external tool dependency).
pub fn write_silent_wav(path: &Path, duration_sec: f64, sample_rate: u32) -> Result<u64, String> {
    let sr = sample_rate.clamp(8000, 48000);
    let num_samples = ((duration_sec.clamp(0.1, 30.0)) * sr as f64).round() as u32;
    let data_bytes = num_samples * 2; // 16-bit mono
    let riff_size = 36 + data_bytes;

    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&riff_size.to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes()); // PCM chunk size
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM format
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
    buf.extend_from_slice(&sr.to_le_bytes());
    buf.extend_from_slice(&(sr * 2).to_le_bytes()); // byte rate
    buf.extend_from_slice(&2u16.to_le_bytes()); // block align
    buf.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    buf.resize(44 + data_bytes as usize, 0u8);

    fs::write(path, &buf).map_err(|e| format!("Failed to write silent WAV: {e}"))?;
    Ok(buf.len() as u64)
}

#[tauri::command]
pub async fn inspect_write_scratch_base64(
    prefix: String,
    ext: String,
    base64_data: String,
) -> Result<ScratchFileResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        inspect_write_scratch_base64_sync(prefix, ext, base64_data)
    })
    .await
    .map_err(|e| format!("inspect_write_scratch_base64 task failed: {e}"))?
}

fn inspect_write_scratch_base64_sync(
    prefix: String,
    ext: String,
    base64_data: String,
) -> Result<ScratchFileResult, String> {
    let dir = inspect_scratch_dir()?;
    let safe_prefix = sanitize_token(&prefix, "inspect");
    let safe_ext = sanitize_token(&ext, "bin");
    let bytes = decode_base64(&base64_data)?;
    let file_path = dir.join(format!("{safe_prefix}-{}.{safe_ext}", unique_stamp()));
    fs::write(&file_path, &bytes).map_err(|e| format!("Failed to write scratch file: {e}"))?;
    prune_inspect_dir_with_limit(&dir, MAX_INSPECT_FILES);
    Ok(ScratchFileResult {
        file_path: file_path.to_string_lossy().to_string(),
        bytes: bytes.len() as u64,
    })
}

/// Deterministically materialize a synthesized builtin SFX WAV in `pie-aicut-sfx-cache/`.
/// Reuses existing valid WAV on disk (>44 bytes) and is never pruned by `MAX_INSPECT_FILES`.
#[tauri::command]
pub async fn materialize_sfx_wav(
    cache_key: String,
    base64_data: String,
) -> Result<ScratchFileResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        materialize_sfx_wav_sync(&cache_key, &base64_data)
    })
    .await
    .map_err(|e| format!("materialize_sfx_wav task failed: {e}"))?
}

fn materialize_sfx_wav_sync(
    cache_key: &str,
    base64_data: &str,
) -> Result<ScratchFileResult, String> {
    let dir = sfx_cache_dir()?;
    materialize_sfx_wav_in(&dir, cache_key, base64_data)
}

fn materialize_sfx_wav_in(
    dir: &Path,
    cache_key: &str,
    base64_data: &str,
) -> Result<ScratchFileResult, String> {
    fs::create_dir_all(dir).map_err(|e| format!("Failed to create SFX cache dir: {e}"))?;
    let hash = fnv1a_64_hex(cache_key.trim());
    let file_path = dir.join(format!("sfx-{hash}.wav"));
    if let Ok(meta) = fs::metadata(&file_path) {
        if meta.is_file() && meta.len() > 44 {
            return Ok(ScratchFileResult {
                file_path: file_path.to_string_lossy().to_string(),
                bytes: meta.len(),
            });
        }
    }
    let bytes = decode_base64(base64_data)?;
    let tmp_path = dir.join(format!("sfx-{hash}-{}.tmp", unique_stamp()));
    fs::write(&tmp_path, &bytes).map_err(|e| format!("Failed to write SFX cache wav: {e}"))?;
    if fs::rename(&tmp_path, &file_path).is_err() {
        fs::write(&file_path, &bytes).map_err(|e| format!("Failed to write SFX cache wav: {e}"))?;
        let _ = fs::remove_file(&tmp_path);
    }
    Ok(ScratchFileResult {
        file_path: file_path.to_string_lossy().to_string(),
        bytes: bytes.len() as u64,
    })
}

pub fn build_atempo_filters(rate: f64) -> Vec<String> {
    let mut r = if rate.is_finite() {
        rate.clamp(0.05, 16.0)
    } else {
        1.0
    };
    if (r - 1.0).abs() <= 0.001 {
        return Vec::new();
    }
    let mut filters = Vec::new();
    while r > 2.0 + 1e-6 {
        filters.push("atempo=2.0".to_string());
        r /= 2.0;
    }
    while r < 0.5 - 1e-6 {
        filters.push("atempo=0.5".to_string());
        r /= 0.5;
    }
    if (r - 1.0).abs() > 0.001 {
        filters.push(format!("atempo={r:.4}"));
    }
    filters
}

/// Retimes one decoded input and joins the segments before the clip edge fades.
pub fn push_speed_audio_filters(
    filters: &mut Vec<String>,
    input: &str,
    label: &str,
    sample_rate: u32,
    segments: &[SpeedAudioSegment],
    from_sec: f64,
    to_sec: f64,
) {
    let mut chains = Vec::new();
    for segment in segments {
        let start = from_sec.max(segment.start_sec);
        let end = to_sec.min(segment.start_sec + segment.duration_sec);
        if end <= start {
            continue;
        }
        let rate = segment.playback_rate.clamp(0.05, 16.0);
        let source_start = segment.source_offset_sec + (start - segment.start_sec) * rate;
        let duration = end - start;
        let source_end = source_start + duration * rate;
        let adjusted_rate = (sample_rate as f64 * rate).round() as u32;
        chains.push(format!(
            "atrim=start={source_start:.8}:end={source_end:.8},asetpts=PTS-STARTPTS,asetrate={adjusted_rate},aresample={sample_rate},apad=whole_dur={duration:.8},atrim=duration={duration:.8},asetpts=PTS-STARTPTS"
        ));
    }
    if chains.is_empty() {
        filters.push(format!("{input},atrim=duration=0[{label}]"));
    } else if chains.len() == 1 {
        filters.push(format!("{input},{}[{label}]", chains[0]));
    } else {
        let inputs: String = (0..chains.len()).map(|i| format!("[{label}in{i}]")).collect();
        filters.push(format!("{input},asplit={}{inputs}", chains.len()));
        let outputs: String = (0..chains.len()).map(|i| format!("[{label}out{i}]")).collect();
        for (i, chain) in chains.iter().enumerate() {
            filters.push(format!("[{label}in{i}]{chain}[{label}out{i}]"));
        }
        filters.push(format!("{outputs}concat=n={}:v=0:a=1[{label}]", chains.len()));
    }
}

fn parse_ffprobe_f64(val: Option<&Value>) -> Option<f64> {
    let v = val?;
    if let Some(n) = v.as_f64() {
        return if n.is_finite() { Some(n) } else { None };
    }
    let s = v.as_str()?.trim();
    if s.is_empty() || s.eq_ignore_ascii_case("N/A") {
        return None;
    }
    s.parse::<f64>().ok().filter(|n| n.is_finite())
}

fn parse_ffprobe_u64(val: Option<&Value>) -> Option<u64> {
    let v = val?;
    if let Some(n) = v.as_u64() {
        return Some(n);
    }
    v.as_str()?.trim().parse::<u64>().ok()
}

fn parse_ffprobe_ratio(raw: Option<&str>) -> Option<f64> {
    let s = raw?.trim();
    if s.is_empty() || s == "0/0" {
        return None;
    }
    let ratio = if let Some((a, b)) = s.split_once('/') {
        let num = a.trim().parse::<f64>().ok()?;
        let den = b.trim().parse::<f64>().ok()?;
        if den <= 0.0 {
            return None;
        }
        num / den
    } else {
        s.parse::<f64>().ok()?
    };
    if ratio.is_finite() && ratio > 0.0 {
        Some(ratio)
    } else {
        None
    }
}

fn parse_stream_rotation(stream: &Value) -> i32 {
    if let Some(rot) = parse_ffprobe_f64(stream.get("tags").and_then(|t| t.get("rotate"))) {
        return rot.round() as i32;
    }
    if let Some(side_data) = stream.get("side_data_list").and_then(|v| v.as_array()) {
        for item in side_data {
            if let Some(rot) = parse_ffprobe_f64(item.get("rotation")) {
                return rot.round() as i32;
            }
        }
    }
    0
}

pub fn probe_media_path(path: &str) -> Result<MediaProbeResult, String> {
    let p = Path::new(path);
    if !p.is_file() {
        return Ok(MediaProbeResult {
            path: path.to_string(),
            exists: false,
            bytes: 0,
            format_name: None,
            duration_sec: None,
            bitrate_kbps: None,
            has_video: false,
            width: None,
            height: None,
            fps: None,
            nominal_fps: None,
            video_codec: None,
            pixel_format: None,
            rotation_deg: 0,
            has_audio: false,
            audio_codec: None,
            audio_sample_rate: None,
            audio_channels: None,
        });
    }

    let bytes = fs::metadata(p).map(|m| m.len()).unwrap_or(0);
    let output = crate::ffmpeg::ffprobe_command()?
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
            path,
        ])
        .output()
        .map_err(|e| format!("Failed to run ffprobe: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffprobe failed: {}", stderr.trim()));
    }

    let parsed: Value = serde_json::from_slice(&output.stdout)
        .map_err(|e| format!("Failed to parse ffprobe JSON: {e}"))?;
    let format = parsed.get("format");
    let format_name = format
        .and_then(|f| f.get("format_name"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let mut duration_sec =
        parse_ffprobe_f64(format.and_then(|f| f.get("duration"))).map(|d| (d * 1000.0).round() / 1000.0);
    let bitrate_kbps =
        parse_ffprobe_u64(format.and_then(|f| f.get("bit_rate"))).map(|b| b / 1000);

    let streams = parsed
        .get("streams")
        .and_then(|v| v.as_array())
        .map(|v| v.as_slice())
        .unwrap_or(&[]);

    let video_stream = streams
        .iter()
        .find(|s| {
            s.get("codec_type").and_then(|v| v.as_str()) == Some("video")
                && s.get("disposition")
                    .and_then(|d| d.get("attached_pic"))
                    .and_then(|v| v.as_i64())
                    != Some(1)
        })
        .or_else(|| {
            streams
                .iter()
                .find(|s| s.get("codec_type").and_then(|v| v.as_str()) == Some("video"))
        });

    let mut has_video = false;
    let mut width = None;
    let mut height = None;
    let mut fps = None;
    let mut nominal_fps = None;
    let mut video_codec = None;
    let mut pixel_format = None;
    let mut rotation_deg = 0;

    if let Some(vs) = video_stream {
        has_video = true;
        let coded_w = parse_ffprobe_u64(vs.get("width")).map(|n| n as u32);
        let coded_h = parse_ffprobe_u64(vs.get("height")).map(|n| n as u32);
        rotation_deg = parse_stream_rotation(vs);
        if rotation_deg.abs() % 180 == 90 {
            width = coded_h;
            height = coded_w;
        } else {
            width = coded_w;
            height = coded_h;
        }
        nominal_fps = parse_ffprobe_ratio(vs.get("r_frame_rate").and_then(|v| v.as_str()));
        fps = parse_ffprobe_ratio(vs.get("avg_frame_rate").and_then(|v| v.as_str())).or(nominal_fps);
        video_codec = vs
            .get("codec_name")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        pixel_format = vs
            .get("pix_fmt")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        if duration_sec.is_none() {
            duration_sec =
                parse_ffprobe_f64(vs.get("duration")).map(|d| (d * 1000.0).round() / 1000.0);
        }
    }

    let audio_stream = streams
        .iter()
        .find(|s| s.get("codec_type").and_then(|v| v.as_str()) == Some("audio"));
    let mut has_audio = false;
    let mut audio_codec = None;
    let mut audio_sample_rate = None;
    let mut audio_channels = None;

    if let Some(aus) = audio_stream {
        has_audio = true;
        audio_codec = aus
            .get("codec_name")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        audio_sample_rate = parse_ffprobe_u64(aus.get("sample_rate")).map(|n| n as u32);
        audio_channels = parse_ffprobe_u64(aus.get("channels")).map(|n| n as u32);
        if duration_sec.is_none() {
            duration_sec =
                parse_ffprobe_f64(aus.get("duration")).map(|d| (d * 1000.0).round() / 1000.0);
        }
    }

    Ok(MediaProbeResult {
        path: path.to_string(),
        exists: true,
        bytes,
        format_name,
        duration_sec,
        bitrate_kbps,
        has_video,
        width,
        height,
        fps,
        nominal_fps,
        video_codec,
        pixel_format,
        rotation_deg,
        has_audio,
        audio_codec,
        audio_sample_rate,
        audio_channels,
    })
}

pub fn file_has_audio_stream(path: &str) -> bool {
    let p = Path::new(path);
    if !p.is_file() {
        return false;
    }
    let meta = fs::metadata(p).ok();
    let bytes = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let mtime_ms = meta
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let cache_key = format!("{path}|{mtime_ms}|{bytes}");

    static HAS_AUDIO_CACHE: OnceLock<Mutex<HashMap<String, bool>>> = OnceLock::new();
    let cache = HAS_AUDIO_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock() {
        if let Some(&cached) = guard.get(&cache_key) {
            return cached;
        }
    }

    match probe_media_path(path) {
        Ok(res) => {
            if let Ok(mut guard) = cache.lock() {
                if guard.len() > 256 {
                    guard.clear();
                }
                guard.insert(cache_key, res.has_audio);
            }
            res.has_audio
        }
        Err(_) => {
            let ext = p
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            matches!(
                ext.as_str(),
                "mp3" | "wav" | "m4a" | "aac" | "flac" | "ogg" | "opus"
            )
        }
    }
}

fn resolve_inspect_file_ref(raw: &str) -> String {
    if let Some(p) = crate::assets::resolve_asset_uri_to_disk_path(raw) {
        return p.to_string_lossy().to_string();
    }
    raw.to_string()
}

#[tauri::command]
pub async fn inspect_probe_media(path: String) -> Result<MediaProbeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let resolved = resolve_inspect_file_ref(&path);
        probe_media_path(&resolved)
    })
    .await
    .map_err(|e| format!("inspect_probe_media task failed: {e}"))?
}

#[tauri::command]
pub async fn inspect_render_audio_clip(
    tracks: Vec<AudioSliceTrack>,
    start_sec: f64,
    end_sec: f64,
    sample_rate: Option<u32>,
) -> Result<InspectAudioClipResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        inspect_render_audio_clip_sync(tracks, start_sec, end_sec, sample_rate)
    })
    .await
    .map_err(|e| format!("inspect_render_audio_clip task failed: {e}"))?
}

pub(crate) fn inspect_render_audio_clip_sync(
    mut tracks: Vec<AudioSliceTrack>,
    start_sec: f64,
    end_sec: f64,
    sample_rate: Option<u32>,
) -> Result<InspectAudioClipResult, String> {
    for tr in &mut tracks {
        tr.file = resolve_inspect_file_ref(&tr.file);
    }
    let s0 = start_sec.max(0.0);
    let s1 = (end_sec.max(s0 + 0.25)).min(s0 + 30.0);
    let dur = ((s1 - s0) * 1000.0).round() / 1000.0;
    let sr = sample_rate.unwrap_or(24000).clamp(8000, 48000);

    let dir = inspect_scratch_dir()?;
    let out_path = dir.join(format!("audio-{}.wav", unique_stamp()));

    // A voice starting just beyond the preview range can already affect
    // the music during its fade. Keep the full timeline for this envelope.
    let fade = tracks.iter().filter_map(|t| t.bgm.as_ref())
        .map(|b| b.fade_sec.max(0.01)).fold(0.0, f64::max);
    let duck_windows: Vec<_> = tracks.iter()
        .filter(|t| fade > 0.0 && (t.kind == "voice" || (t.kind == "video" && t.gain >= 0.35))
            && t.start_sec < s1 + fade && t.start_sec + t.duration_sec > s0 - fade
            && t.gain > 0.0001 && file_has_audio_stream(&t.file))
        .map(|t| crate::audio_mix::VoiceClipSpec {
            file: t.file.clone(),
            start_sec: t.start_sec,
            duration_sec: t.duration_sec,
            source_offset_sec: 0.0,
        }).collect();

    let overlapping: Vec<AudioSliceTrack> = tracks
        .into_iter()
        .filter(|t| {
            let te = t.start_sec + if t.speed_segments.is_empty() { t.duration_sec.max(0.05) } else { t.duration_sec };
            !t.file.trim().is_empty()
                && t.bgm.as_ref().map_or(t.gain, |b| b.open_gain) > 0.0001
                && Path::new(&t.file).is_file()
                && te > s0
                && t.start_sec < s1
                && file_has_audio_stream(&t.file)
        })
        .collect();

    if overlapping.is_empty() {
        let bytes = write_silent_wav(&out_path, dur, sr)?;
        prune_inspect_dir_with_limit(&dir, MAX_INSPECT_FILES);
        return Ok(InspectAudioClipResult {
            file_path: out_path.to_string_lossy().to_string(),
            mime_type: "audio/wav".to_string(),
            start_sec: s0,
            end_sec: s1,
            duration_sec: dur,
            sample_rate: sr,
            has_source_audio: false,
            active_tracks: vec![],
            bytes,
        });
    }

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-f".into(),
        "lavfi".into(),
        "-i".into(),
        format!("anullsrc=r={sr}:cl=mono:d={dur:.3}"),
    ];
    let mut filter_parts: Vec<String> = vec!["[0:a]atrim=0:".to_string() + &format!("{dur:.3}[base]")];
    let mut mix_inputs: Vec<String> = vec!["[base]".into()];
    let mut active_tracks: Vec<String> = Vec::new();

    for (idx, tr) in overlapping.iter().enumerate() {
        let input_idx = idx + 1;
        let win_start = s0.max(tr.start_sec);
        let retimed = !tr.speed_segments.is_empty();
        let win_end = s1.min(tr.start_sec + if retimed { tr.duration_sec } else { tr.duration_sec.max(0.05) });
        let out_len = if retimed { win_end - win_start } else { (win_end - win_start).max(0.05) };
        let rate = if tr.playback_rate.is_finite() {
            tr.playback_rate.clamp(0.05, 16.0)
        } else {
            1.0
        };
        let src_start = tr.bgm.as_ref().map_or(tr.source_offset_sec, |b| b.source_offset_sec).max(0.0)
            + if retimed { 0.0 } else { (win_start - tr.start_sec).max(0.0) * rate };
        let src_len = (out_len * rate).max(0.05);
        let delay_ms = ((win_start - s0).max(0.0) * 1000.0).round() as u64;
        let gain = tr.gain.clamp(0.0, 2.0);
        let label = format!("t{input_idx}");

        if tr.bgm.as_ref().is_some_and(|b| b.loop_bgm) {
            args.extend(["-stream_loop".into(), "-1".into()]);
        }
        if src_start > 0.0 {
            args.push("-ss".into());
            args.push(format!("{src_start:.8}"));
        }
        args.push("-i".into());
        args.push(tr.file.clone());

        let input = format!("[{input_idx}:a]aformat=sample_rates={sr}:channel_layouts=mono");
        let mut chain = if retimed {
            let retime_label = format!("speed{input_idx}");
            push_speed_audio_filters(&mut filter_parts, &input, &retime_label, sr, &tr.speed_segments,
                win_start - tr.start_sec, win_end - tr.start_sec);
            vec![format!("[{retime_label}]anull")]
        } else {
            let mut chain = vec![input, format!("atrim=duration={src_len:.3}"), "asetpts=PTS-STARTPTS".to_string()];
            chain.extend(build_atempo_filters(rate));
            chain.push(format!("atrim=duration={out_len:.3}"));
            chain.push("asetpts=PTS-STARTPTS".to_string());
            chain
        };
        if tr.kind == "video" && out_len > 0.08 {
            let requested = tr.audio_fade_sec.unwrap_or(0.03).clamp(0.0, 0.5);
            let fade = requested.min(out_len * 0.45);
            if fade >= 0.005 {
                let out_st = (out_len - fade).max(0.0);
                chain.push(format!("afade=t=in:st=0:d={fade:.3}"));
                chain.push(format!("afade=t=out:st={out_st:.3}:d={fade:.3}"));
            }
        }
        if let Some(bgm) = &tr.bgm {
            let expr = crate::audio_mix::build_bgm_ducking_expr(
                &duck_windows, bgm.duck_gain, bgm.open_gain, bgm.fade_sec);
            chain.push(format!("asetpts=PTS+{win_start:.3}/TB,volume='{expr}':eval=frame,asetpts=PTS-STARTPTS"));
        } else {
            chain.push(format!("volume={gain:.3}"));
        }
        chain.push(format!("adelay={delay_ms}|{delay_ms}"));
        filter_parts.push(format!("{}[{label}]", chain.join(",")));

        mix_inputs.push(format!("[{label}]"));
        active_tracks.push(tr.id.clone());
    }

    let mix_expr = format!(
        "{}amix=inputs={}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[out]",
        mix_inputs.join(""),
        mix_inputs.len()
    );
    filter_parts.push(mix_expr);

    let mut ffmpeg = crate::ffmpeg::ffmpeg_command()?;
    let graph_path = out_path.with_extension("filters");
    fs::write(&graph_path, filter_parts.join(";")).map_err(|e| e.to_string())?;
    args.extend([
        "-filter_complex_script".into(),
        graph_path.to_string_lossy().to_string(),
        "-map".into(),
        "[out]".into(),
        "-t".into(),
        format!("{dur:.3}"),
        "-c:a".into(),
        "pcm_s16le".into(),
        out_path.to_string_lossy().to_string(),
    ]);

    let status = ffmpeg
        .args(&args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output();
    let _ = fs::remove_file(graph_path);
    let status = status.map_err(|e| format!("Failed to launch ffmpeg for audio slice: {e}"))?;

    if !status.status.success() {
        let stderr = String::from_utf8_lossy(&status.stderr);
        return Err(format!("ffmpeg audio slice failed: {}", stderr.trim()));
    }

    let bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    prune_inspect_dir_with_limit(&dir, MAX_INSPECT_FILES);

    Ok(InspectAudioClipResult {
        file_path: out_path.to_string_lossy().to_string(),
        mime_type: "audio/wav".to_string(),
        start_sec: s0,
        end_sec: s1,
        duration_sec: dur,
        sample_rate: sr,
        has_source_audio: true,
        active_tracks,
        bytes,
    })
}

#[tauri::command]
pub async fn inspect_encode_preview_clip(
    width: u32,
    height: u32,
    fps: u32,
    frames_base64: Vec<String>,
    audio_wav_path: Option<String>,
) -> Result<InspectVideoClipResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        inspect_encode_preview_clip_sync(width, height, fps, frames_base64, audio_wav_path)
    })
    .await
    .map_err(|e| format!("inspect_encode_preview_clip task failed: {e}"))?
}

fn inspect_encode_preview_clip_sync(
    width: u32,
    height: u32,
    fps: u32,
    frames_base64: Vec<String>,
    audio_wav_path: Option<String>,
) -> Result<InspectVideoClipResult, String> {
    if frames_base64.is_empty() {
        return Err("frames_base64 不能为空".into());
    }
    let w = (width.clamp(320, 1280) / 2) * 2;
    let h = (height.clamp(180, 1280) / 2) * 2;
    let safe_fps = fps.clamp(5, 30);
    let expected_frame_len = (w as usize) * (h as usize) * 4;
    let frame_count = frames_base64.len();
    let dur = ((frame_count as f64 / safe_fps as f64) * 1000.0).round() / 1000.0;

    let dir = inspect_scratch_dir()?;
    let out_path = dir.join(format!("clip-{}.mp4", unique_stamp()));

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-f".into(),
        "rawvideo".into(),
        "-pix_fmt".into(),
        "rgba".into(),
        "-s".into(),
        format!("{w}x{h}"),
        "-r".into(),
        safe_fps.to_string(),
        "-i".into(),
        "pipe:0".into(),
    ];

    let has_real_audio = audio_wav_path
        .as_deref()
        .map(|p| !p.trim().is_empty() && Path::new(p).is_file())
        .unwrap_or(false);

    if has_real_audio {
        args.push("-i".into());
        args.push(audio_wav_path.unwrap());
    } else {
        args.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            format!("anullsrc=r=44100:cl=mono:d={dur:.3}"),
        ]);
    }

    args.extend([
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "ultrafast".into(),
        "-crf".into(),
        "24".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "96k".into(),
        "-shortest".into(),
        "-movflags".into(),
        "+faststart".into(),
        out_path.to_string_lossy().to_string(),
    ]);

    let mut child = crate::ffmpeg::ffmpeg_command()?
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg for preview clip: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        for b64 in &frames_base64 {
            let raw = decode_base64(b64)?;
            if raw.len() != expected_frame_len {
                let _ = child.kill();
                return Err(format!(
                    "RGBA frame byte length mismatch: expected {}, got {}",
                    expected_frame_len,
                    raw.len()
                ));
            }
            stdin
                .write_all(&raw)
                .map_err(|e| format!("Failed writing frame to ffmpeg stdin: {e}"))?;
        }
    }

    let output = child
        .wait_with_output()
        .map_err(|e| format!("ffmpeg wait failed: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("ffmpeg preview clip failed: {}", stderr.trim()));
    }

    let bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
    prune_inspect_dir_with_limit(&dir, MAX_INSPECT_FILES);

    Ok(InspectVideoClipResult {
        file_path: out_path.to_string_lossy().to_string(),
        mime_type: "video/mp4".to_string(),
        width: w,
        height: h,
        fps: safe_fps,
        frame_count,
        duration_sec: dur,
        has_audio: true,
        bytes,
    })
}

#[tauri::command]
pub async fn inspect_audio_tracks_qc(tracks: Vec<AudioSliceTrack>) -> Result<Vec<TrackAudioQcResult>, String> {
    tauri::async_runtime::spawn_blocking(move || inspect_audio_tracks_qc_sync(tracks))
        .await
        .map_err(|e| format!("inspect_audio_tracks_qc task failed: {e}"))?
}

pub(crate) fn inspect_audio_tracks_qc_sync(mut tracks: Vec<AudioSliceTrack>) -> Result<Vec<TrackAudioQcResult>, String> {
    for tr in &mut tracks {
        tr.file = resolve_inspect_file_ref(&tr.file);
    }
    let mut results: Vec<TrackAudioQcResult> = Vec::with_capacity(tracks.len());
    // A talking-head cut can reuse one long recording dozens of times.
    // Only raw inspections are shared; effective levels are per clip.
    let mut inspected = HashMap::<(String, bool), usize>::new();
    for tr in tracks {
        let key = (tr.file.clone(), tr.kind == "video");
        if let Some(&previous) = inspected.get(&key) {
            results.push(TrackAudioQcResult {
                id: tr.id,
                kind: tr.kind,
                ..results[previous].clone()
            });
            continue;
        }
        inspected.insert(key, results.len());
        let p = Path::new(&tr.file);
        if tr.file.trim().is_empty() || !p.is_file() {
            results.push(TrackAudioQcResult {
                id: tr.id,
                kind: tr.kind,
                file: tr.file.clone(),
                exists: false,
                metrics: None,
                whistles: vec![],
                silences: vec![],
                warnings: vec![format!("未找到磁盘音频文件: {}", tr.file)],
            });
            continue;
        }
        if tr.kind == "video" && !file_has_audio_stream(&tr.file) {
            results.push(TrackAudioQcResult {
                id: tr.id,
                kind: tr.kind,
                file: tr.file,
                exists: true,
                metrics: None,
                whistles: vec![],
                silences: vec![],
                warnings: vec!["视频片段不含音轨（静音素材）".into()],
            });
            continue;
        }
        match decode_audio_to_mono_pcm(&tr.file) {
            Ok((mono, sr)) => {
                let metrics = analyze_pcm_metrics(&mono, sr);
                let whistles = detect_whistles_in_pcm(&mono, sr);
                let silences = detect_silences_in_pcm(&mono, sr, -38.0, 0.5, 0.1);
                let mut warnings = Vec::new();
                if metrics.clipping_count > 10 {
                    warnings.push(format!(
                        "检测到 {} 个削波爆音采样点 (peak={} dBFS)",
                        metrics.clipping_count, metrics.peak_db
                    ));
                }
                if metrics.rms_db < -34.0 {
                    warnings.push(format!("整体音量偏小 (RMS={} dBFS)", metrics.rms_db));
                }
                if !whistles.is_empty() {
                    warnings.push(format!("检测到 {} 处 1.2–2.2kHz 窄带哨音尖峰", whistles.len()));
                }
                if silences.len() >= 3 {
                    warnings.push(format!("检测到 {} 处长静音空洞，建议粗剪收紧节奏", silences.len()));
                }
                results.push(TrackAudioQcResult {
                    id: tr.id,
                    kind: tr.kind,
                    file: tr.file,
                    exists: true,
                    metrics: Some(metrics),
                    whistles,
                    silences,
                    warnings,
                });
            }
            Err(err) => {
                results.push(TrackAudioQcResult {
                    id: tr.id,
                    kind: tr.kind,
                    file: tr.file,
                    exists: true,
                    metrics: None,
                    whistles: vec![],
                    silences: vec![],
                    warnings: vec![format!("音频解码失败: {err}")],
                });
            }
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pcm_metrics_detects_clipping_and_rms() {
        let sr = 16000u32;
        let mut samples = vec![0.25f32; sr as usize];
        for s in samples.iter_mut().take(32) {
            *s = 1.0;
        }
        let m = analyze_pcm_metrics(&samples, sr);
        assert_eq!(m.clipping_count, 32);
        assert!(m.peak_db >= -0.05);
        assert!(m.rms_db > -13.0 && m.rms_db < -11.0);
    }

    #[test]
    fn writes_valid_silent_wav_header() {
        let tmp = std::env::temp_dir().join(format!("pie-silent-wav-test-{}.wav", unique_stamp()));
        let bytes = write_silent_wav(&tmp, 0.5, 16000).unwrap();
        let raw = fs::read(&tmp).unwrap();
        let _ = fs::remove_file(&tmp);
        assert_eq!(bytes as usize, raw.len());
        assert_eq!(&raw[0..4], b"RIFF");
        assert_eq!(&raw[8..12], b"WAVE");
        assert_eq!(raw.len(), 44 + 16000);
    }

    #[test]
    fn prunes_oldest_files_above_cap() {
        let dir = std::env::temp_dir().join(format!("pie-prune-test-{}", unique_stamp()));
        fs::create_dir_all(&dir).unwrap();
        for i in 0..6 {
            let p = dir.join(format!("f-{i}.tmp"));
            fs::write(&p, format!("{i}")).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        prune_inspect_dir_with_limit(&dir, 3);
        let remaining = fs::read_dir(&dir).unwrap().flatten().count();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(remaining, 3);
    }

    #[test]
    fn builds_chained_atempo_filters() {
        assert!(build_atempo_filters(1.0).is_empty());
        assert_eq!(build_atempo_filters(1.5), vec!["atempo=1.5000"]);
        assert_eq!(
            build_atempo_filters(4.0),
            vec!["atempo=2.0", "atempo=2.0000"]
        );
        assert_eq!(
            build_atempo_filters(0.25),
            vec!["atempo=0.5", "atempo=0.5000"]
        );
    }

    #[test]
    fn probes_synthetic_mp4_and_slices_video_audio_safely() {
        let dir = std::env::temp_dir().join(format!("pie-mp4-probe-test-{}", unique_stamp()));
        fs::create_dir_all(&dir).unwrap();
        let av_mp4 = dir.join("av.mp4");
        let silent_mp4 = dir.join("silent.mp4");

        let mk_av = crate::ffmpeg::ffmpeg_command()
            .unwrap()
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=red:s=320x180:r=30:d=2.0",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:sample_rate=48000:duration=2.0",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-c:a",
                "aac",
                av_mp4.to_string_lossy().as_ref(),
            ])
            .output()
            .unwrap();
        assert!(mk_av.status.success(), "ffmpeg av.mp4 failed");

        let mk_silent = crate::ffmpeg::ffmpeg_command()
            .unwrap()
            .args([
                "-y",
                "-f",
                "lavfi",
                "-i",
                "color=c=blue:s=320x180:r=30:d=1.0",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-pix_fmt",
                "yuv420p",
                "-an",
                silent_mp4.to_string_lossy().as_ref(),
            ])
            .output()
            .unwrap();
        assert!(mk_silent.status.success(), "ffmpeg silent.mp4 failed");

        let missing = probe_media_path(dir.join("missing.mp4").to_string_lossy().as_ref()).unwrap();
        assert!(!missing.exists);

        let probed = probe_media_path(av_mp4.to_string_lossy().as_ref()).unwrap();
        assert!(probed.exists);
        assert!(probed.has_video);
        assert!(probed.has_audio);
        assert_eq!(probed.width, Some(320));
        assert_eq!(probed.height, Some(180));
        assert!(probed.duration_sec.unwrap_or(0.0) >= 1.8);

        let probed_silent = probe_media_path(silent_mp4.to_string_lossy().as_ref()).unwrap();
        assert!(probed_silent.has_video);
        assert!(!probed_silent.has_audio);

        let sliced = inspect_render_audio_clip_sync(
            vec![
                AudioSliceTrack {
                    id: "video:S01:vc_silent".into(),
                    kind: "video".into(),
                    file: silent_mp4.to_string_lossy().to_string(),
                    start_sec: 0.0,
                    duration_sec: 1.0,
                    gain: 1.0,
                    source_offset_sec: 0.0,
                    playback_rate: 1.0,
                    speed_segments: vec![],
                    audio_fade_sec: None,
                    bgm: None,
                },
                AudioSliceTrack {
                    id: "video:S01:vc_av".into(),
                    kind: "video".into(),
                    file: av_mp4.to_string_lossy().to_string(),
                    start_sec: 0.2,
                    duration_sec: 1.0,
                    gain: 0.8,
                    source_offset_sec: 0.5,
                    playback_rate: 1.5,
                    speed_segments: vec![],
                    audio_fade_sec: Some(0.03),
                    bgm: None,
                },
            ],
            0.0,
            1.5,
            Some(24000),
        )
        .unwrap();
        assert!(sliced.has_source_audio);
        assert_eq!(sliced.active_tracks, vec!["video:S01:vc_av"]);
        assert!(sliced.bytes > 44);

        let retimed = inspect_render_audio_clip_sync(
            vec![AudioSliceTrack {
                id: "video:retimed".into(),
                kind: "video".into(),
                file: av_mp4.to_string_lossy().to_string(),
                start_sec: 0.0,
                duration_sec: 0.6,
                gain: 1.0,
                source_offset_sec: 0.5,
                playback_rate: 1.0,
                speed_segments: vec![
                    SpeedAudioSegment { start_sec: 0.0, duration_sec: 0.3, source_offset_sec: 0.0, playback_rate: 0.5 },
                    SpeedAudioSegment { start_sec: 0.3, duration_sec: 0.3, source_offset_sec: 0.15, playback_rate: 2.0 },
                ],
                audio_fade_sec: Some(0.0),
                bgm: None,
            }],
            0.1,
            0.5,
            Some(24000),
        )
        .unwrap();
        let decoded = crate::ffmpeg::ffmpeg_command().unwrap()
            .args(["-v", "error", "-i", &retimed.file_path, "-f", "s16le", "pipe:1"])
            .output().unwrap();
        assert!(decoded.status.success());
        let samples: Vec<i16> = decoded.stdout.chunks_exact(2)
            .map(|pair| i16::from_le_bytes([pair[0], pair[1]])).collect();
        assert_eq!(samples.len(), 9600);
        let rising_edges = |a, b| samples[a..b].windows(2).filter(|p| p[0] <= 0 && p[1] > 0).count();
        assert!((21..=23).contains(&rising_edges(1200, 3600)));
        assert!((87..=89).contains(&rising_edges(6000, 8400)));

        let _ = fs::remove_file(&sliced.file_path);
        let _ = fs::remove_file(&retimed.file_path);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn materialize_sfx_wav_is_isolated_from_inspect_pruning_and_persists_many_cues() {
        let base = std::env::temp_dir().join(format!("pie-sfx-cache-test-{}", unique_stamp()));
        let sfx_dir = base.join("sfx-cache");
        let inspect_dir = base.join("inspect");
        fs::create_dir_all(&inspect_dir).unwrap();

        // Build a valid minimal WAV (>44 bytes) and base64-encode it
        let sample_wav_path = base.join("seed.wav");
        write_silent_wav(&sample_wav_path, 0.1, 8000).unwrap();
        let raw_wav = fs::read(&sample_wav_path).unwrap();
        // Simple RFC 4648 base64 encoder for test fixture
        const TBL: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut b64 = String::new();
        for chunk in raw_wav.chunks(3) {
            let b0 = chunk[0] as u32;
            let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
            let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
            let n = (b0 << 16) | (b1 << 8) | b2;
            b64.push(TBL[((n >> 18) & 63) as usize] as char);
            b64.push(TBL[((n >> 12) & 63) as usize] as char);
            b64.push(if chunk.len() > 1 { TBL[((n >> 6) & 63) as usize] as char } else { '=' });
            b64.push(if chunk.len() > 2 { TBL[(n & 63) as usize] as char } else { '=' });
        }

        // Write 32 distinct SFX cues (> MAX_INSPECT_FILES = 24)
        let mut paths = Vec::new();
        for i in 0..32 {
            let res = materialize_sfx_wav_in(&sfx_dir, &format!("whoosh-{i}|1.000|0.400|v0"), &b64).unwrap();
            assert!(res.bytes > 44);
            paths.push(PathBuf::from(res.file_path));
        }

        // Prune inspect dir aggressively; SFX cache must remain completely intact
        for i in 0..30 {
            let p = inspect_dir.join(format!("frame-{i}.png"));
            fs::write(&p, b"png").unwrap();
        }
        prune_inspect_dir_with_limit(&inspect_dir, MAX_INSPECT_FILES);

        for p in &paths {
            assert!(p.is_file(), "SFX wav should survive inspect pruning: {}", p.display());
        }

        // Re-materializing an existing cache key reuses the same path without error
        let again = materialize_sfx_wav_in(&sfx_dir, "whoosh-0|1.000|0.400|v0", &b64).unwrap();
        assert_eq!(PathBuf::from(again.file_path), paths[0]);

        let _ = fs::remove_dir_all(&base);
    }
}
