use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::UNIX_EPOCH;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptWord {
    pub start_sec: f64,
    pub end_sec: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptSegment {
    pub id: usize,
    pub start_sec: f64,
    pub end_sec: f64,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<Vec<TranscriptWord>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeResult {
    pub ok: bool,
    pub path: String,
    pub engine: String,
    pub cached: bool,
    pub language: String,
    pub duration_sec: f64,
    pub segment_count: usize,
    pub segments: Vec<TranscriptSegment>,
    pub compact_script: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeOptions {
    pub path: String,
    pub subtitle_path: Option<String>,
    pub language: Option<String>,
    pub model: Option<String>,
    pub force_transcribe: Option<bool>,
}

fn round3(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    (v * 1000.0).round() / 1000.0
}

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in input.as_bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn transcript_cache_dir() -> PathBuf {
    std::env::temp_dir().join("pie-aicut-transcripts")
}

fn format_mmss(sec: f64) -> String {
    let s = sec.max(0.0);
    let m = (s / 60.0).floor() as u64;
    let rem = s - (m as f64) * 60.0;
    format!("{m:02}:{rem:05.2}")
}

pub fn format_compact_script(segments: &[TranscriptSegment]) -> String {
    let mut out = Vec::with_capacity(segments.len());
    for seg in segments {
        out.push(format!(
            "[#{:03} {}-{}] {}",
            seg.id,
            format_mmss(seg.start_sec),
            format_mmss(seg.end_sec),
            seg.text.trim()
        ));
    }
    out.join("\n")
}

fn parse_timestamp_token(raw: &str) -> Option<f64> {
    let cleaned = raw.trim().replace(',', ".");
    let parts: Vec<&str> = cleaned.split(':').collect();
    match parts.len() {
        3 => {
            let h: f64 = parts[0].trim().parse().ok()?;
            let m: f64 = parts[1].trim().parse().ok()?;
            let s: f64 = parts[2].trim().parse().ok()?;
            Some(h * 3600.0 + m * 60.0 + s)
        }
        2 => {
            let m: f64 = parts[0].trim().parse().ok()?;
            let s: f64 = parts[1].trim().parse().ok()?;
            Some(m * 60.0 + s)
        }
        _ => None,
    }
}

/// Pure-Rust parser for SRT and WebVTT sidecar subtitles.
pub fn parse_srt_or_vtt(content: &str) -> Vec<TranscriptSegment> {
    let normalized = content.replace("\r\n", "\n").replace('\r', "\n");
    let mut segments = Vec::new();
    for block in normalized.split("\n\n") {
        let lines: Vec<&str> = block
            .lines()
            .map(|l| l.trim())
            .filter(|l| !l.is_empty())
            .collect();
        if lines.is_empty() || lines[0].starts_with("WEBVTT") || lines[0].starts_with("NOTE") {
            continue;
        }
        let mut arrow_idx = None;
        for (idx, line) in lines.iter().enumerate() {
            if line.contains("-->") {
                arrow_idx = Some(idx);
                break;
            }
        }
        let Some(ai) = arrow_idx else {
            continue;
        };
        let timing = lines[ai];
        let Some((lhs, rhs_full)) = timing.split_once("-->") else {
            continue;
        };
        let rhs = rhs_full.split_whitespace().next().unwrap_or("");
        let (Some(start), Some(end)) = (parse_timestamp_token(lhs), parse_timestamp_token(rhs)) else {
            continue;
        };
        let text = lines[(ai + 1)..]
            .join(" ")
            .replace("<i>", "")
            .replace("</i>", "")
            .replace("<b>", "")
            .replace("</b>", "")
            .trim()
            .to_string();
        if text.is_empty() {
            continue;
        }
        segments.push(TranscriptSegment {
            id: segments.len() + 1,
            start_sec: round3(start),
            end_sec: round3(end.max(start + 0.05)),
            text,
            words: None,
        });
    }
    segments
}

/// Parse Whisper JSON output (compatible with OpenAI whisper, faster-whisper, whisper.cpp JSON).
pub fn parse_whisper_json(raw: &str) -> Result<(String, Vec<TranscriptSegment>), String> {
    let val: Value = serde_json::from_str(raw).map_err(|e| format!("Invalid transcript JSON: {e}"))?;
    let lang = val
        .get("language")
        .and_then(|v| v.as_str())
        .unwrap_or("zh")
        .to_string();

    let mut out = Vec::new();
    // Standard OpenAI / faster-whisper format: { segments: [{ start, end, text, words?: [{start,end,word}] }] }
    if let Some(arr) = val.get("segments").and_then(|v| v.as_array()) {
        for item in arr {
            let start = item
                .get("start")
                .or_else(|| item.get("startSec"))
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let end = item
                .get("end")
                .or_else(|| item.get("endSec"))
                .and_then(|v| v.as_f64())
                .unwrap_or(start + 0.1);
            let text = item
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if text.is_empty() {
                continue;
            }
            let words = item.get("words").and_then(|v| v.as_array()).map(|warr| {
                warr.iter()
                    .filter_map(|w| {
                        let ws = w.get("start").or_else(|| w.get("startSec")).and_then(|v| v.as_f64())?;
                        let we = w.get("end").or_else(|| w.get("endSec")).and_then(|v| v.as_f64())?;
                        let wt = w
                            .get("word")
                            .or_else(|| w.get("text"))
                            .and_then(|v| v.as_str())?
                            .trim()
                            .to_string();
                        if wt.is_empty() {
                            return None;
                        }
                        Some(TranscriptWord {
                            start_sec: round3(ws),
                            end_sec: round3(we.max(ws + 0.02)),
                            text: wt,
                        })
                    })
                    .collect::<Vec<_>>()
            });
            out.push(TranscriptSegment {
                id: out.len() + 1,
                start_sec: round3(start),
                end_sec: round3(end.max(start + 0.05)),
                text,
                words: words.filter(|w| !w.is_empty()),
            });
        }
        return Ok((lang, out));
    }

    // whisper.cpp JSON format: { transcription: [{ offsets: { from, to }, text }] }
    if let Some(arr) = val.get("transcription").and_then(|v| v.as_array()) {
        for item in arr {
            let from_ms = item
                .get("offsets")
                .and_then(|o| o.get("from"))
                .and_then(|v| v.as_f64())
                .unwrap_or(0.0);
            let to_ms = item
                .get("offsets")
                .and_then(|o| o.get("to"))
                .and_then(|v| v.as_f64())
                .unwrap_or(from_ms + 100.0);
            let text = item
                .get("text")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            if text.is_empty() {
                continue;
            }
            out.push(TranscriptSegment {
                id: out.len() + 1,
                start_sec: round3(from_ms / 1000.0),
                end_sec: round3((to_ms / 1000.0).max(from_ms / 1000.0 + 0.05)),
                text,
                words: None,
            });
        }
        return Ok((lang, out));
    }

    Err("Unrecognized transcript JSON structure (expected `segments` or `transcription`)".into())
}

fn find_sidecar_subtitle(media_path: &Path) -> Option<PathBuf> {
    let parent = media_path.parent()?;
    let stem = media_path.file_stem()?.to_str()?;
    for ext in ["whisper.json", "transcript.json", "srt", "vtt"] {
        let candidate = parent.join(format!("{stem}.{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn augmented_macos_path() -> String {
    let mut dirs: Vec<String> = Vec::new();
    if let Some(ff) = crate::ffmpeg::resolve_ffmpeg_path() {
        if let Some(parent) = ff.parent() {
            let p = parent.to_string_lossy().to_string();
            if !p.is_empty() {
                dirs.push(p);
            }
        }
    }
    dirs.push("/opt/homebrew/bin".to_string());
    dirs.push("/usr/local/bin".to_string());
    if let Some(home) = std::env::var_os("HOME") {
        let h = PathBuf::from(home);
        dirs.push(h.join(".local/bin").to_string_lossy().to_string());
        dirs.push(h.join(".pyenv/shims").to_string_lossy().to_string());
        dirs.push(h.join(".pie-aicut/venv/bin").to_string_lossy().to_string());
    }
    if let Ok(existing) = std::env::var("PATH") {
        for seg in existing.split(':') {
            if !seg.is_empty() && !dirs.iter().any(|d| d == seg) {
                dirs.push(seg.to_string());
            }
        }
    }
    dirs.join(":")
}

fn silent_cmd(program: &str) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(target_os = "macos")]
    {
        cmd.env("PATH", augmented_macos_path());
    }
    cmd
}

fn python_candidates() -> Vec<(String, &'static [&'static str])> {
    let mut list: Vec<(String, &'static [&'static str])> = Vec::new();
    if let Some(explicit) = std::env::var_os("PIE_AICUT_PYTHON") {
        let s = explicit.to_string_lossy().trim().to_string();
        if !s.is_empty() {
            list.push((s, &[]));
        }
    }
    if cfg!(target_os = "windows") {
        list.push(("python".to_string(), &[]));
        list.push(("py".to_string(), &["-3"]));
        list.push(("python3".to_string(), &[]));
    } else {
        list.push(("python3".to_string(), &[]));
        list.push(("python".to_string(), &[]));
        #[cfg(target_os = "macos")]
        {
            // macOS GUI apps launched via Finder do not inherit shell PATH
            list.push(("/opt/homebrew/bin/python3".to_string(), &[]));
            list.push(("/usr/local/bin/python3".to_string(), &[]));
            if let Some(home) = std::env::var_os("HOME") {
                let h = PathBuf::from(home);
                for rel in [
                    ".pie-aicut/venv/bin/python3",
                    ".pyenv/shims/python3",
                    ".local/bin/python3",
                    "miniforge3/bin/python3",
                    "miniconda3/bin/python3",
                    "anaconda3/bin/python3",
                ] {
                    list.push((h.join(rel).to_string_lossy().to_string(), &[]));
                }
            }
            list.push(("/opt/anaconda3/bin/python3".to_string(), &[]));
        }
    }
    list
}

fn whisper_cli_candidates() -> Vec<String> {
    let mut list = vec!["whisper".to_string()];
    #[cfg(target_os = "macos")]
    {
        list.push("/opt/homebrew/bin/whisper".to_string());
        list.push("/usr/local/bin/whisper".to_string());
        if let Some(home) = std::env::var_os("HOME") {
            let h = PathBuf::from(home);
            for rel in [
                ".pie-aicut/venv/bin/whisper",
                ".local/bin/whisper",
                ".pyenv/shims/whisper",
            ] {
                list.push(h.join(rel).to_string_lossy().to_string());
            }
        }
    }
    list
}

fn try_run_faster_whisper_python(
    media_path: &str,
    model: &str,
    language: Option<&str>,
) -> Result<(String, Vec<TranscriptSegment>), String> {
    let py_script = r#"
import json, sys
from faster_whisper import WhisperModel
path, model_name, lang = sys.argv[1], sys.argv[2], sys.argv[3]
try:
    import torch
    device = "cuda" if torch.cuda.is_available() else "cpu"
except Exception:
    device = "cpu"
compute = "float16" if device == "cuda" else "int8"
model = WhisperModel(model_name, device=device, compute_type=compute)
kwargs = {"beam_size": 5, "vad_filter": True, "word_timestamps": True}
if lang and lang != "auto":
    kwargs["language"] = lang
segs, info = model.transcribe(path, **kwargs)
out_segs = []
for s in segs:
    words = []
    if s.words:
        for w in s.words:
            words.append({"start": float(w.start), "end": float(w.end), "word": str(w.word)})
    out_segs.append({"start": float(s.start), "end": float(s.end), "text": str(s.text), "words": words})
print(json.dumps({"language": getattr(info, "language", lang or "zh"), "segments": out_segs}, ensure_ascii=False))
"#;

    let candidates = python_candidates();
    let lang_arg = language.unwrap_or("auto");

    let mut last_err = String::from("No Python interpreter with faster-whisper found");
    for (bin, prefix) in candidates {
        let mut cmd = silent_cmd(&bin);
        cmd.args(prefix);
        cmd.args(["-c", py_script, media_path, model, lang_arg]);
        match cmd.output() {
            Ok(out) if out.status.success() => {
                let stdout = String::from_utf8_lossy(&out.stdout);
                if let Some(json_start) = stdout.find('{') {
                    return parse_whisper_json(&stdout[json_start..]);
                }
                last_err = "faster-whisper returned empty stdout".into();
            }
            Ok(out) => {
                let stderr = String::from_utf8_lossy(&out.stderr);
                if !stderr.trim().is_empty() {
                    last_err = stderr.lines().last().unwrap_or("faster-whisper failed").to_string();
                }
            }
            Err(_) => {}
        }
    }
    Err(last_err)
}

fn try_run_openai_whisper_cli(
    media_path: &str,
    model: &str,
    language: Option<&str>,
) -> Result<(String, Vec<TranscriptSegment>), String> {
    let out_dir = transcript_cache_dir().join(format!("whisper-run-{}", std::process::id()));
    let _ = fs::create_dir_all(&out_dir);
    let mut last_err = String::from("whisper CLI not found");
    let mut ran = false;
    for bin in whisper_cli_candidates() {
        let mut cmd = silent_cmd(&bin);
        cmd.arg(media_path)
            .args(["--model", model, "--output_format", "json", "--word_timestamps", "True"])
            .arg("--output_dir")
            .arg(&out_dir);
        if let Some(lang) = language.filter(|l| !l.is_empty() && *l != "auto") {
            cmd.args(["--language", lang]);
        }
        match cmd.output() {
            Ok(out) if out.status.success() => {
                ran = true;
                break;
            }
            Ok(out) => {
                let stderr = String::from_utf8_lossy(&out.stderr);
                last_err = format!("whisper CLI failed: {}", stderr.trim());
            }
            Err(e) => {
                last_err = format!("whisper CLI not found: {e}");
            }
        }
    }
    if !ran {
        let _ = fs::remove_dir_all(&out_dir);
        return Err(last_err);
    }
    let stem = Path::new(media_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("audio");
    let json_file = out_dir.join(format!("{stem}.json"));
    let raw = fs::read_to_string(&json_file)
        .map_err(|e| format!("Failed to read whisper output JSON: {e}"))?;
    let _ = fs::remove_dir_all(&out_dir);
    parse_whisper_json(&raw)
}

pub fn transcribe_media_impl(opts: TranscribeOptions) -> Result<TranscribeResult, String> {
    let raw_path = opts.path.trim();
    if raw_path.is_empty() {
        return Err("Missing media path".into());
    }
    let media_path = Path::new(raw_path);
    if !media_path.is_file() {
        return Err(format!("Media file not found: {raw_path}"));
    }

    let force = opts.force_transcribe.unwrap_or(false);
    let model = opts.model.as_deref().unwrap_or("base").trim();
    let lang_opt = opts.language.as_deref().map(|s| s.trim()).filter(|s| !s.is_empty());

    // 1. Direct subtitlePath or sibling sidecar SRT/VTT/JSON (instant, 0 ASR cost)
    let explicit_sub = opts
        .subtitle_path
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from);
    let sidecar = explicit_sub.or_else(|| if force { None } else { find_sidecar_subtitle(media_path) });

    if let Some(sub_path) = sidecar {
        if !sub_path.is_file() {
            return Err(format!("Subtitle file not found: {}", sub_path.display()));
        }
        let raw = fs::read_to_string(&sub_path)
            .map_err(|e| format!("Failed to read subtitle file {}: {e}", sub_path.display()))?;
        let ext = sub_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let (language, segments, engine) = if ext == "json" {
            let (l, s) = parse_whisper_json(&raw)?;
            (l, s, "whisper-json".to_string())
        } else {
            let s = parse_srt_or_vtt(&raw);
            (lang_opt.unwrap_or("zh").to_string(), s, "srt-sidecar".to_string())
        };
        let duration_sec = segments.last().map(|s| s.end_sec).unwrap_or(0.0);
        let compact_script = format_compact_script(&segments);
        return Ok(TranscribeResult {
            ok: true,
            path: raw_path.to_string(),
            engine,
            cached: true,
            language,
            duration_sec,
            segment_count: segments.len(),
            segments,
            compact_script,
            cache_path: Some(sub_path.to_string_lossy().to_string()),
        });
    }

    // 2. Check deterministic disk cache
    let mtime_ms = fs::metadata(media_path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let cache_dir = transcript_cache_dir();
    let _ = fs::create_dir_all(&cache_dir);
    let cache_key = format!("{}|{}|{}|{}", raw_path, mtime_ms, model, lang_opt.unwrap_or("auto"));
    let cache_file = cache_dir.join(format!("{}.json", fnv1a_hex(&cache_key)));

    if !force && cache_file.is_file() {
        if let Ok(raw) = fs::read_to_string(&cache_file) {
            if let Ok(mut cached_res) = serde_json::from_str::<TranscribeResult>(&raw) {
                cached_res.cached = true;
                cached_res.cache_path = Some(cache_file.to_string_lossy().to_string());
                return Ok(cached_res);
            }
        }
    }

    // 3. Try local ASR backends: faster-whisper (Python) -> openai-whisper CLI
    let (engine, language, segments) = match try_run_faster_whisper_python(raw_path, model, lang_opt) {
        Ok((lang, segs)) => ("faster-whisper".to_string(), lang, segs),
        Err(fw_err) => match try_run_openai_whisper_cli(raw_path, model, lang_opt) {
            Ok((lang, segs)) => ("openai-whisper".to_string(), lang, segs),
            Err(ow_err) => {
                return Err(format!(
                    "No local ASR backend available (faster-whisper: {fw_err}; whisper CLI: {ow_err}). Install `pip install faster-whisper` for fast local transcription, or place a sibling `.srt`/`.vtt`/`.whisper.json` file next to the video (or pass `subtitlePath`)."
                ));
            }
        },
    };

    let duration_sec = segments.last().map(|s| s.end_sec).unwrap_or(0.0);
    let compact_script = format_compact_script(&segments);
    let result = TranscribeResult {
        ok: true,
        path: raw_path.to_string(),
        engine,
        cached: false,
        language,
        duration_sec,
        segment_count: segments.len(),
        segments,
        compact_script,
        cache_path: Some(cache_file.to_string_lossy().to_string()),
    };
    if let Ok(json_str) = serde_json::to_string_pretty(&result) {
        let _ = fs::write(&cache_file, json_str);
    }
    Ok(result)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AsrCapabilities {
    pub available: bool,
    pub preferred_engine: String,
    pub python_bin: Option<String>,
    pub faster_whisper_available: bool,
    pub whisper_cli_available: bool,
}

pub fn probe_asr_capabilities_impl() -> AsrCapabilities {
    let mut python_bin: Option<String> = None;
    let mut faster_whisper_available = false;

    for (bin, prefix) in python_candidates() {
        let mut cmd = silent_cmd(&bin);
        cmd.args(prefix)
            .args([
                "-c",
                "import importlib.util, sys; sys.exit(0 if importlib.util.find_spec('faster_whisper') else 1)",
            ])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if let Ok(status) = cmd.status() {
            if status.success() {
                faster_whisper_available = true;
                python_bin = Some(if prefix.is_empty() {
                    bin
                } else {
                    format!("{bin} {}", prefix.join(" "))
                });
                break;
            }
        }
    }

    let mut whisper_cli_available = false;
    for bin in whisper_cli_candidates() {
        let mut cmd = silent_cmd(&bin);
        cmd.arg("--help").stdout(Stdio::null()).stderr(Stdio::null());
        if let Ok(status) = cmd.status() {
            if status.success() {
                whisper_cli_available = true;
                break;
            }
        }
    }

    let preferred_engine = if faster_whisper_available {
        "faster-whisper"
    } else if whisper_cli_available {
        "whisper-cli"
    } else {
        "none"
    }
    .to_string();

    AsrCapabilities {
        available: faster_whisper_available || whisper_cli_available,
        preferred_engine,
        python_bin,
        faster_whisper_available,
        whisper_cli_available,
    }
}

#[tauri::command]
pub async fn probe_asr() -> Result<AsrCapabilities, String> {
    tauri::async_runtime::spawn_blocking(probe_asr_capabilities_impl)
        .await
        .map_err(|e| format!("probe_asr task failed: {e}"))
}

#[tauri::command]
pub async fn transcribe_media(
    path: String,
    subtitle_path: Option<String>,
    language: Option<String>,
    model: Option<String>,
    force_transcribe: Option<bool>,
) -> Result<TranscribeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        transcribe_media_impl(TranscribeOptions {
            path,
            subtitle_path,
            language,
            model,
            force_transcribe,
        })
    })
    .await
    .map_err(|e| format!("transcribe_media task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_srt_and_vtt_and_formats_compact_script() {
        let srt = "1\n00:00:01,250 --> 00:00:04,500\n大家好，今天聊聊口播剪辑\n\n2\n00:00:05,000 --> 00:00:09,120\n三十分钟废片如何三分钟出片\n";
        let segs = parse_srt_or_vtt(srt);
        assert_eq!(segs.len(), 2);
        assert!((segs[0].start_sec - 1.25).abs() < 0.001);
        assert!((segs[0].end_sec - 4.5).abs() < 0.001);
        assert_eq!(segs[1].text, "三十分钟废片如何三分钟出片");

        let compact = format_compact_script(&segs);
        assert!(compact.contains("[#001 00:01.25-00:04.50] 大家好，今天聊聊口播剪辑"));
        assert!(compact.contains("[#002 00:05.00-00:09.12] 三十分钟废片如何三分钟出片"));
    }

    #[test]
    fn parses_whisper_json_with_word_timestamps() {
        let raw = r#"{
            "language": "zh",
            "segments": [
                {
                    "start": 10.2,
                    "end": 13.8,
                    "text": "核心效率提升十倍",
                    "words": [
                        { "start": 10.2, "end": 11.1, "word": "核心效率" },
                        { "start": 11.1, "end": 13.8, "word": "提升十倍" }
                    ]
                }
            ]
        }"#;
        let (lang, segs) = parse_whisper_json(raw).unwrap();
        assert_eq!(lang, "zh");
        assert_eq!(segs.len(), 1);
        assert_eq!(segs[0].words.as_ref().unwrap().len(), 2);
        assert_eq!(segs[0].words.as_ref().unwrap()[0].text, "核心效率");
    }

    #[test]
    fn candidates_include_macos_gui_paths() {
        let py = python_candidates();
        assert!(py.iter().any(|(b, _)| b == "python3"));
        #[cfg(target_os = "macos")]
        {
            assert!(py.iter().any(|(b, _)| b == "/opt/homebrew/bin/python3"));
            let w = whisper_cli_candidates();
            assert!(w.iter().any(|b| b == "/opt/homebrew/bin/whisper"));
        }
    }
}
