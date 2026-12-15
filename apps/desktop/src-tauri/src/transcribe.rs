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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_start_sec: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub raw_end_sec: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_silence_start: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub in_silence_end: Option<bool>,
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
    #[serde(default)]
    pub energy_snapped: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub silence_gaps: Option<Vec<[f64; 2]>>,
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
    pub prompt: Option<String>,
    pub hotwords: Option<Vec<String>>,
    pub force_transcribe: Option<bool>,
    pub snap_to_silence: Option<bool>,
}

impl TranscribeOptions {
    fn initial_prompt(&self, native: bool) -> Option<String> {
        // Only whisper.cpp used an implicit prompt for explicitly selected Chinese.
        let zh = self.language.as_deref().is_some_and(|s| s.trim().eq_ignore_ascii_case("zh"));
        let base = self.prompt.as_deref().map(str::trim).filter(|s| !s.is_empty())
            .or_else(|| (native && zh).then_some("以下是简体中文口播内容。"));
        let words = self.hotwords.iter().flatten()
            .map(|word| word.trim()).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(", ");
        match (base, words.is_empty()) {
            (Some(text), false) => Some(format!("{text} {words}")),
            (None, false) => Some(words),
            (prompt, true) => prompt.map(str::to_owned),
        }
    }
}

fn transcript_cache_id(
    media_key: &str,
    native_model_id: Option<&str>,
    native_prompt: Option<&str>,
    fallback_prompt: Option<&str>,
) -> String {
    let key = serde_json::json!([media_key, native_model_id, native_prompt, fallback_prompt]);
    fnv1a_hex(&key.to_string())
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
            raw_start_sec: None,
            raw_end_sec: None,
            in_silence_start: None,
            in_silence_end: None,
        });
    }
    segments
}

/// Parse Whisper JSON output (compatible with OpenAI whisper, faster-whisper, whisper.cpp JSON).
pub fn parse_whisper_json(raw: &str) -> Result<(String, Vec<TranscriptSegment>), String> {
    let val: Value = serde_json::from_str(raw).map_err(|e| format!("Invalid transcript JSON: {e}"))?;
    parse_whisper_value(val)
}

/// Some -ojf producers put raw fragments of a UTF-8 character in separate
/// token strings. Only relax UTF-8 for those strings, never the segment text.
fn parse_whisper_bytes(raw: &[u8]) -> Result<(String, Vec<TranscriptSegment>), String> {
    if let Ok(text) = std::str::from_utf8(raw) {
        return parse_whisper_json(text);
    }
    #[derive(Deserialize)]
    struct Token<'a> {
        #[serde(borrow)]
        text: std::borrow::Cow<'a, [u8]>,
        #[serde(default)]
        offsets: Value,
    }
    #[derive(Deserialize)]
    struct Segment<'a> {
        text: String,
        offsets: Value,
        #[serde(borrow, default)]
        tokens: Vec<Token<'a>>,
    }
    #[derive(Deserialize)]
    struct Output<'a> {
        result: Option<Value>,
        language: Option<String>,
        #[serde(borrow)]
        transcription: Vec<Segment<'a>>,
    }
    let output: Output<'_> = serde_json::from_slice(raw)
        .map_err(|e| format!("Invalid whisper.cpp JSON: {e}"))?;
    let mut joined = false;
    let mut segments = Vec::new();
    for seg in output.transcription {
        let mut pending = Vec::new();
        let mut offsets = Value::Null;
        let mut tokens = Vec::new();
        for token in seg.tokens {
            if pending.is_empty() {
                offsets = token.offsets;
            } else {
                joined = true;
                if !offsets["from"].is_number() || !token.offsets["to"].is_number() {
                    return Err("Missing time range on split whisper.cpp token".into());
                }
                offsets["to"] = token.offsets["to"].clone();
            }
            pending.extend_from_slice(&token.text);
            match std::str::from_utf8(&pending) {
                Ok(text) => {
                    tokens.push(serde_json::json!({"text": text, "offsets": offsets}));
                    pending.clear();
                }
                Err(e) if e.error_len().is_none() => continue, // incomplete trailing character
                Err(_) => return Err("Invalid UTF-8 in whisper.cpp token".into()),
            }
        }
        if !pending.is_empty() {
            return Err("Incomplete UTF-8 at end of whisper.cpp segment".into());
        }
        segments.push(serde_json::json!({"text":seg.text, "offsets":seg.offsets, "tokens":tokens}));
    }
    if !joined {
        return Err("Invalid UTF-8 outside whisper.cpp token boundaries".into());
    }
    let (language, transcript) = parse_whisper_value(serde_json::json!({
        "language": output.language, "result": output.result, "transcription": segments
    }))?;
    for seg in &transcript {
        let words = seg.words.iter().flatten().flat_map(|w| w.text.chars()).filter(|c| !c.is_whitespace());
        if !words.eq(seg.text.chars().filter(|c| !c.is_whitespace())) {
            return Err("Recovered whisper.cpp tokens differ from segment text".into());
        }
    }
    Ok((language, transcript))
}

fn parse_whisper_value(val: Value) -> Result<(String, Vec<TranscriptSegment>), String> {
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
                raw_start_sec: None,
                raw_end_sec: None,
                in_silence_start: None,
                in_silence_end: None,
            });
        }
        return Ok((lang, out));
    }

    // whisper.cpp JSON format: { result?: { language }, transcription: [{ offsets: { from, to }, text, tokens?: [...] }] }
    if let Some(arr) = val.get("transcription").and_then(|v| v.as_array()) {
        let cpp_lang = val
            .get("result")
            .and_then(|r| r.get("language"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.to_string())
            .unwrap_or(lang);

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
            let words = item.get("tokens").and_then(|v| v.as_array()).map(|tarr| {
                tarr.iter()
                    .filter_map(|tok| {
                        let raw_tok = tok.get("text").and_then(|v| v.as_str())?;
                        let trimmed = raw_tok.trim();
                        if trimmed.is_empty()
                            || (trimmed.starts_with("[_") && trimmed.ends_with(']'))
                            || trimmed == "[BLANK_AUDIO]"
                        {
                            return None;
                        }
                        let ws_ms = tok
                            .get("offsets")
                            .and_then(|o| o.get("from"))
                            .and_then(|v| v.as_f64())?;
                        let we_ms = tok
                            .get("offsets")
                            .and_then(|o| o.get("to"))
                            .and_then(|v| v.as_f64())
                            .unwrap_or(ws_ms + 20.0);
                        Some(TranscriptWord {
                            start_sec: round3(ws_ms / 1000.0),
                            end_sec: round3((we_ms / 1000.0).max(ws_ms / 1000.0 + 0.02)),
                            text: trimmed.to_string(),
                        })
                    })
                    .collect::<Vec<_>>()
            });
            out.push(TranscriptSegment {
                id: out.len() + 1,
                start_sec: round3(from_ms / 1000.0),
                end_sec: round3((to_ms / 1000.0).max(from_ms / 1000.0 + 0.05)),
                text,
                words: words.filter(|w| !w.is_empty()),
                raw_start_sec: None,
                raw_end_sec: None,
                in_silence_start: None,
                in_silence_end: None,
            });
        }
        return Ok((cpp_lang, out));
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
    #[allow(unused_mut)]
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
    // Search in priority order so `whisper-cli.exe` always wins over deprecated `main.exe`.
    for &target in names {
        if let Some(found) = find_single_bin_recursive(root, target, depth) {
            return Some(found);
        }
    }
    None
}

fn whisper_cpp_bin_names() -> &'static [&'static str] {
    if cfg!(target_os = "windows") {
        &["whisper-cli.exe", "main.exe"]
    } else {
        &["whisper-cli", "whisper-cpp", "main"]
    }
}

pub fn resolve_whisper_cpp_path() -> Option<PathBuf> {
    if let Some(explicit) = std::env::var_os("PIE_AICUT_WHISPER_CPP") {
        let p = PathBuf::from(explicit);
        if p.is_file() {
            return Some(p);
        }
    }

    let runtime_dir = crate::assets::pie_home_dir()
        .join("local-ai")
        .join("runtime")
        .join("whisper-cpp");
    if let Ok(raw) = fs::read_to_string(runtime_dir.join("runtime.json")) {
        if let Ok(val) = serde_json::from_str::<Value>(&raw) {
            if let Some(bp) = val.get("binaryPath").and_then(|v| v.as_str()) {
                let p = PathBuf::from(bp);
                if p.is_file() {
                    // Auto-heal legacy installs where `runtime.json` recorded the
                    // deprecated `main.exe` / `main` stub instead of `whisper-cli`.
                    let is_deprecated_main = p
                        .file_name()
                        .and_then(|n| n.to_str())
                        .map(|n| n.eq_ignore_ascii_case("main.exe") || n.eq_ignore_ascii_case("main"))
                        .unwrap_or(false);
                    if is_deprecated_main {
                        let preferred = if cfg!(target_os = "windows") {
                            "whisper-cli.exe"
                        } else {
                            "whisper-cli"
                        };
                        if let Some(sibling) = p.parent().map(|d| d.join(preferred)).filter(|s| s.is_file()) {
                            return Some(sibling);
                        }
                        if let Some(found) = find_bin_recursive(&runtime_dir, whisper_cpp_bin_names(), 3) {
                            return Some(found);
                        }
                    }
                    return Some(p);
                }
            }
        }
    }
    if let Some(found) = find_bin_recursive(&runtime_dir, whisper_cpp_bin_names(), 3) {
        return Some(found);
    }

    let candidates: Vec<PathBuf> = if cfg!(target_os = "macos") {
        vec![
            PathBuf::from("/opt/homebrew/bin/whisper-cli"),
            PathBuf::from("/usr/local/bin/whisper-cli"),
            PathBuf::from("/opt/homebrew/bin/whisper-cpp"),
            PathBuf::from("whisper-cli"),
        ]
    } else if cfg!(target_os = "windows") {
        vec![PathBuf::from("whisper-cli.exe"), PathBuf::from("whisper-cli")]
    } else {
        vec![
            PathBuf::from("/usr/local/bin/whisper-cli"),
            PathBuf::from("/usr/bin/whisper-cli"),
            PathBuf::from("whisper-cli"),
        ]
    };

    for cand in candidates {
        if cand.components().count() > 1 && !cand.is_file() {
            continue;
        }
        let mut cmd = silent_cmd(&cand.to_string_lossy());
        cmd.arg("--help").stdout(Stdio::null()).stderr(Stdio::null());
        if let Ok(status) = cmd.status() {
            if status.success() {
                return Some(cand);
            }
        }
    }
    None
}

pub fn list_installed_whisper_cpp_models() -> Vec<(String, PathBuf)> {
    let models_dir = crate::assets::pie_home_dir()
        .join("local-ai")
        .join("models")
        .join("whisper");
    let Ok(entries) = fs::read_dir(&models_dir) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            let id = entry.file_name().to_string_lossy().to_string();
            if let Ok(sub_entries) = fs::read_dir(&p) {
                for sub in sub_entries.flatten() {
                    let sp = sub.path();
                    if sp.is_file()
                        && sp
                            .extension()
                            .and_then(|e| e.to_str())
                            .map(|e| e.eq_ignore_ascii_case("bin"))
                            .unwrap_or(false)
                    {
                        found.push((id, sp));
                        break;
                    }
                }
            }
        } else if p.is_file()
            && p.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("bin"))
                .unwrap_or(false)
        {
            let stem = p
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("whisper")
                .to_string();
            found.push((stem, p));
        }
    }
    found.sort_by(|a, b| a.0.cmp(&b.0));
    found
}

fn read_configured_active_whisper_id() -> Option<String> {
    let cfg_path = crate::assets::pie_home_dir()
        .join("local-ai")
        .join("config.json");
    let raw = fs::read_to_string(cfg_path).ok()?;
    let val = serde_json::from_str::<Value>(&raw).ok()?;
    val.get("activeWhisperModelId")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

pub fn resolve_whisper_cpp_model(preferred: Option<&str>) -> Option<(String, PathBuf)> {
    let installed = list_installed_whisper_cpp_models();
    if installed.is_empty() {
        return None;
    }
    if let Some(pref) = preferred.map(str::trim).filter(|s| !s.is_empty()) {
        let pref_lc = pref.to_ascii_lowercase();
        if let Some(exact) = installed
            .iter()
            .find(|(id, _)| id.eq_ignore_ascii_case(&pref_lc))
        {
            return Some(exact.clone());
        }
        if let Some(matched) = installed.iter().find(|(id, path)| {
            id.to_ascii_lowercase().contains(&pref_lc)
                || path
                    .file_name()
                    .and_then(|n| n.to_str())
                    .map(|n| n.to_ascii_lowercase().contains(&pref_lc))
                    .unwrap_or(false)
        }) {
            return Some(matched.clone());
        }
    }
    if let Some(active_id) = read_configured_active_whisper_id() {
        if let Some(hit) = installed
            .iter()
            .find(|(id, _)| id.eq_ignore_ascii_case(&active_id))
        {
            return Some(hit.clone());
        }
    }
    installed.into_iter().next()
}

fn try_run_whisper_cpp(
    media_path: &str,
    model_path: Option<&Path>,
    language: Option<&str>,
    prompt: Option<&str>,
) -> Result<(String, Vec<TranscriptSegment>), String> {
    let Some(bin) = resolve_whisper_cpp_path() else {
        return Err("whisper-cli binary not found".to_string());
    };
    let Some(model_path) = model_path else {
        return Err("no whisper.cpp .bin model installed".to_string());
    };

    let nonce = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let work_dir = transcript_cache_dir().join(format!("wcpp-{}-{nonce}", std::process::id()));
    fs::create_dir_all(&work_dir).map_err(|e| format!("create whisper.cpp temp dir failed: {e}"))?;
    let wav_path = work_dir.join("audio_16k.wav");
    let out_prefix = work_dir.join("result");

    let mut ff = crate::ffmpeg::ffmpeg_command()?;
    let ff_out = ff
        .arg("-y")
        .args(["-loglevel", "error", "-i", media_path, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le"])
        .arg(&wav_path)
        .output()
        .map_err(|e| format!("ffmpeg audio extraction failed: {e}"))?;
    if !ff_out.status.success() || !wav_path.is_file() {
        let _ = fs::remove_dir_all(&work_dir);
        return Err(format!(
            "ffmpeg audio extraction failed: {}",
            String::from_utf8_lossy(&ff_out.stderr).trim()
        ));
    }

    let mut cmd = silent_cmd(&bin.to_string_lossy());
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
        .arg(model_path)
        .arg("-f")
        .arg(&wav_path)
        .arg("-ojf")
        .arg("-of")
        .arg(&out_prefix);

    let clean_lang = language.filter(|l| !l.is_empty() && *l != "auto");
    if let Some(lang) = clean_lang {
        cmd.args(["-l", lang]);
    } else {
        cmd.args(["-l", "auto"]);
    }
    if let Some(prompt) = prompt {
        cmd.args(["--prompt", prompt]);
    }

    let out = cmd.output();
    let json_path = work_dir.join("result.json");
    let res = match out {
        Ok(o) if o.status.success() && json_path.is_file() => fs::read(&json_path)
            .map_err(|e| format!("Failed to read whisper.cpp JSON: {e}"))
            .and_then(|raw| parse_whisper_bytes(&raw)),
        Ok(o) => {
            let stderr = String::from_utf8_lossy(&o.stderr);
            let stdout = String::from_utf8_lossy(&o.stdout);
            let detail = if !stderr.trim().is_empty() {
                stderr.trim().to_string()
            } else if !stdout.trim().is_empty() {
                stdout.trim().to_string()
            } else {
                format!("exit status {:?}, json exists={}", o.status.code(), json_path.is_file())
            };
            Err(format!("whisper-cli failed ({}): {detail}", bin.display()))
        }
        Err(e) => Err(format!("whisper-cli exec failed: {e}")),
    };
    let _ = fs::remove_dir_all(&work_dir);
    res
}

fn try_run_faster_whisper_python(
    media_path: &str,
    model: &str,
    language: Option<&str>,
    prompt: Option<&str>,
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
if sys.argv[4]:
    kwargs["initial_prompt"] = sys.argv[4]
segs, info = model.transcribe(path, **kwargs)
out_segs = []
for s in segs:
    words = []
    if s.words:
        for w in s.words:
            words.append({"start": float(w.start), "end": float(w.end), "word": str(w.word)})
    out_segs.append({"start": float(s.start), "end": float(s.end), "text": str(s.text), "words": words})
print(json.dumps({"language": getattr(info, "language", lang or "zh"), "segments": out_segs}, ensure_ascii=True))
"#;

    let candidates = python_candidates();
    let lang_arg = language.unwrap_or("auto");

    let mut last_err = String::from("No Python interpreter with faster-whisper found");
    for (bin, prefix) in candidates {
        let mut cmd = silent_cmd(&bin);
        cmd.args(prefix);
        cmd.args(["-c", py_script, media_path, model, lang_arg, prompt.unwrap_or_default()]);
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
    prompt: Option<&str>,
) -> Result<(String, Vec<TranscriptSegment>), String> {
    // Parallel jobs can transcribe the same input with different prompts.
    let nonce = std::time::SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    let out_dir = transcript_cache_dir().join(format!("whisper-run-{}-{nonce}", std::process::id()));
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
        if let Some(prompt) = prompt {
            cmd.arg(format!("--initial_prompt={prompt}"));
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

/// Compute short-time RMS energy envelope in dBFS using `hop_ms` stride and `win_ms` window.
pub fn compute_rms_db_envelope(
    pcm: &[f32],
    sample_rate: u32,
    hop_ms: usize,
    win_ms: usize,
) -> Vec<f32> {
    if pcm.is_empty() || sample_rate == 0 {
        return Vec::new();
    }
    let hop = ((sample_rate as usize) * hop_ms / 1000).max(1);
    let win = ((sample_rate as usize) * win_ms / 1000).max(hop);
    let n_frames = pcm.len() / hop;
    let mut out = Vec::with_capacity(n_frames);
    for idx in 0..n_frames {
        let start = idx * hop;
        let end = (start + win).min(pcm.len());
        let mut sum_sq = 0.0f64;
        for &s in &pcm[start..end] {
            let v = s as f64;
            sum_sq += v * v;
        }
        let rms = (sum_sq / (end - start).max(1) as f64).sqrt();
        let db = 20.0 * rms.max(1e-6).log10();
        out.push(db as f32);
    }
    out
}

/// Detect true acoustic silence valleys from an RMS dBFS envelope using an adaptive noise floor.
pub fn detect_energy_silence_gaps(envelope_db: &[f32], hop_sec: f64) -> Vec<(f64, f64)> {
    if envelope_db.len() < 10 || hop_sec <= 0.0 {
        return Vec::new();
    }
    let mut sorted = envelope_db.to_vec();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p15 = sorted[(sorted.len() * 15) / 100];
    let p85 = sorted[(sorted.len() * 85) / 100];
    if p85 - p15 < 6.0 {
        return Vec::new();
    }
    let upper_cap = (p85 - 8.0).clamp(-52.0, -24.0);
    let threshold_db = (p15 + 8.0).clamp(-52.0, upper_cap);

    let mut raw_runs: Vec<(usize, usize)> = Vec::new();
    let mut in_run: Option<usize> = None;
    for (i, &db) in envelope_db.iter().enumerate() {
        if db <= threshold_db {
            if in_run.is_none() {
                in_run = Some(i);
            }
        } else if let Some(start) = in_run.take() {
            raw_runs.push((start, i));
        }
    }
    if let Some(start) = in_run {
        raw_runs.push((start, envelope_db.len()));
    }

    // Merge silence runs separated by tiny <40ms clicks/breaths
    let max_bridge = (0.040 / hop_sec).round().max(1.0) as usize;
    let mut merged: Vec<(usize, usize)> = Vec::new();
    for (s, e) in raw_runs {
        if let Some(last) = merged.last_mut() {
            if s.saturating_sub(last.1) <= max_bridge {
                last.1 = e;
                continue;
            }
        }
        merged.push((s, e));
    }

    let min_frames = (0.060 / hop_sec).round().max(2.0) as usize;
    merged
        .into_iter()
        .filter(|(s, e)| e.saturating_sub(*s) >= min_frames)
        .map(|(s, e)| (round3(s as f64 * hop_sec), round3(e as f64 * hop_sec)))
        .collect()
}

/// Snap drifted ASR segment boundaries onto nearby true silence valleys (within ±1.5s,
/// never crossing timed words or collapsing segments below 0.12s).
pub fn snap_segments_to_silence(
    segments: &mut [TranscriptSegment],
    gaps: &[(f64, f64)],
    audio_dur_sec: f64,
) -> bool {
    if segments.is_empty() || gaps.is_empty() {
        return false;
    }
    let raw_starts: Vec<f64> = segments.iter().map(|s| s.start_sec).collect();
    let raw_ends: Vec<f64> = segments.iter().map(|s| s.end_sec).collect();
    let max_search_sec = 1.5;
    let pre_roll_sec = 0.035;
    let post_roll_sec = 0.050;
    let min_seg_sec = 0.12;
    let mut snapped_any = false;

    for i in 0..segments.len() {
        let raw_s = raw_starts[i];
        let raw_e = raw_ends[i];
        segments[i].raw_start_sec = Some(raw_s);
        segments[i].raw_end_sec = Some(raw_e);

        let prev_limit = if i > 0 {
            segments[i - 1].end_sec.min(raw_s)
        } else {
            0.0
        };
        let next_limit = if i + 1 < segments.len() {
            raw_starts[i + 1].max(raw_e)
        } else {
            audio_dur_sec.max(raw_e)
        };

        // Snapping adjusts the proposed cut, not the ASR word times. Only accept
        // silence boundaries that keep all timed words inside the segment.
        let words = segments[i].words.as_deref().unwrap_or_default();
        let first_word = words.iter().map(|w| w.start_sec).fold(f64::INFINITY, f64::min);
        let last_word = words.iter().map(|w| w.end_sec).fold(f64::NEG_INFINITY, f64::max);
        let start_lo = (raw_s - max_search_sec).max(prev_limit);
        let start_hi = (raw_s + max_search_sec).min(raw_e - min_seg_sec).min(first_word);

        let mut best_start: Option<(f64, f64)> = None;
        for &(gs, ge) in gaps {
            // Optimal cut before speech onset: ~35ms before the silence ends
            let cut = (ge - pre_roll_sec).clamp(gs, ge);
            if cut >= start_lo - 1e-6 && cut <= start_hi + 1e-6 {
                let dist = (cut - raw_s).abs();
                if best_start.map(|(bd, _)| dist < bd).unwrap_or(true) {
                    best_start = Some((dist, cut));
                }
            }
        }
        if let Some((_, cut)) = best_start {
            let clamped = round3(cut.max(if i > 0 { segments[i - 1].end_sec } else { 0.0 }));
            if clamped < raw_e - min_seg_sec {
                segments[i].start_sec = clamped;
                segments[i].in_silence_start = Some(true);
                snapped_any = true;
            } else {
                segments[i].in_silence_start = Some(false);
            }
        } else {
            segments[i].in_silence_start = Some(false);
        }

        let cur_start = segments[i].start_sec;
        let end_lo = (raw_e - max_search_sec).max(cur_start + min_seg_sec).max(last_word);
        let end_hi = (raw_e + max_search_sec).min(next_limit);

        let mut best_end: Option<(f64, f64)> = None;
        for &(gs, ge) in gaps {
            // Optimal cut after speech tail: ~50ms into the trailing silence
            let cut = (gs + post_roll_sec).clamp(gs, ge);
            if cut >= end_lo - 1e-6 && cut <= end_hi + 1e-6 {
                let dist = (cut - raw_e).abs();
                if best_end.map(|(bd, _)| dist < bd).unwrap_or(true) {
                    best_end = Some((dist, cut));
                }
            }
        }
        if let Some((_, cut)) = best_end {
            let clamped = round3(cut.max(cur_start + min_seg_sec));
            segments[i].end_sec = clamped;
            segments[i].in_silence_end = Some(true);
            snapped_any = true;
        } else {
            segments[i].in_silence_end = Some(false);
        }
    }
    snapped_any
}

fn try_snap_transcript_with_audio(
    media_path: &str,
    segments: &mut [TranscriptSegment],
) -> (bool, Option<Vec<[f64; 2]>>) {
    if segments.is_empty() {
        return (false, None);
    }
    let Ok((pcm, sr)) = crate::audio_qc::decode_audio_to_mono_pcm(media_path) else {
        return (false, None);
    };
    if pcm.is_empty() || sr == 0 {
        return (false, None);
    }
    let hop_ms = 10usize;
    let win_ms = 20usize;
    let hop_sec = (hop_ms as f64) / 1000.0;
    let audio_dur_sec = (pcm.len() as f64) / (sr as f64);
    let env_db = compute_rms_db_envelope(&pcm, sr, hop_ms, win_ms);
    let gaps = detect_energy_silence_gaps(&env_db, hop_sec);
    let snapped = snap_segments_to_silence(segments, &gaps, audio_dur_sec);
    let gap_pairs: Vec<[f64; 2]> = gaps.into_iter().map(|(s, e)| [s, e]).collect();
    (snapped, if gap_pairs.is_empty() { None } else { Some(gap_pairs) })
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
    let snap_to_silence = opts.snap_to_silence.unwrap_or(true);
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
        let raw = fs::read(&sub_path)
            .map_err(|e| format!("Failed to read subtitle file {}: {e}", sub_path.display()))?;
        let ext = sub_path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let (language, mut segments, engine) = if ext == "json" {
            let (l, s) = parse_whisper_bytes(&raw)?;
            (l, s, "whisper-json".to_string())
        } else {
            let text = std::str::from_utf8(&raw).map_err(|e| format!("Invalid subtitle UTF-8: {e}"))?;
            let s = parse_srt_or_vtt(text);
            (lang_opt.unwrap_or("zh").to_string(), s, "srt-sidecar".to_string())
        };
        let (energy_snapped, silence_gaps) = if snap_to_silence {
            try_snap_transcript_with_audio(raw_path, &mut segments)
        } else {
            (false, None)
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
            energy_snapped,
            silence_gaps,
            cache_path: Some(sub_path.to_string_lossy().to_string()),
        });
    }

    // 2. Check deterministic disk cache
    let meta = fs::metadata(media_path).ok();
    let mtime_ms = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let file_size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
    let cache_dir = transcript_cache_dir();
    let _ = fs::create_dir_all(&cache_dir);
    let cache_key = format!(
        "v3-word-safe-snap|{}|{}|{}|{}|{}|snap={}",
        raw_path,
        mtime_ms,
        file_size,
        model,
        lang_opt.unwrap_or("auto"),
        snap_to_silence
    );
    let native_model = resolve_whisper_cpp_model(opts.model.as_deref());
    let native_prompt = opts.initial_prompt(true);
    let fallback_prompt = opts.initial_prompt(false);
    let cache_id = transcript_cache_id(
        &cache_key,
        native_model.as_ref().map(|(id, _)| id.as_str()),
        native_prompt.as_deref(),
        fallback_prompt.as_deref(),
    );
    let cache_file = cache_dir.join(format!("{cache_id}.json"));

    if !force && cache_file.is_file() {
        if let Ok(raw) = fs::read_to_string(&cache_file) {
            if let Ok(mut cached_res) = serde_json::from_str::<TranscribeResult>(&raw) {
                cached_res.cached = true;
                cached_res.cache_path = Some(cache_file.to_string_lossy().to_string());
                return Ok(cached_res);
            }
        }
    }

    // 3. Try local ASR backends: native whisper.cpp -> faster-whisper (Python) -> openai-whisper CLI
    let model_path = native_model.as_ref().map(|(_, path)| path.as_path());
    let (engine, language, mut segments) = match try_run_whisper_cpp(raw_path, model_path, lang_opt, native_prompt.as_deref()) {
        Ok((lang, segs)) => ("whisper.cpp".to_string(), lang, segs),
        Err(cpp_err) => match try_run_faster_whisper_python(raw_path, model, lang_opt, fallback_prompt.as_deref()) {
            Ok((lang, segs)) => ("faster-whisper".to_string(), lang, segs),
            Err(fw_err) => match try_run_openai_whisper_cli(raw_path, model, lang_opt, fallback_prompt.as_deref()) {
                Ok((lang, segs)) => ("openai-whisper".to_string(), lang, segs),
                Err(ow_err) => {
                    return Err(format!(
                        "No local ASR backend available (whisper.cpp: {cpp_err}; faster-whisper: {fw_err}; whisper CLI: {ow_err}). Install native whisper.cpp + model in Plugins Hub (zero Python), or `pip install faster-whisper`, or place a sibling `.srt`/`.vtt`/`.whisper.json` next to the video."
                    ));
                }
            },
        },
    };

    let (energy_snapped, silence_gaps) = if snap_to_silence {
        try_snap_transcript_with_audio(raw_path, &mut segments)
    } else {
        (false, None)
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
        energy_snapped,
        silence_gaps,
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
    pub whisper_cpp_available: bool,
    pub whisper_cpp_path: Option<String>,
    pub whisper_cpp_models: Vec<String>,
    pub active_whisper_cpp_model: Option<String>,
}

pub fn probe_asr_capabilities_impl() -> AsrCapabilities {
    let whisper_cpp_bin = resolve_whisper_cpp_path();
    let installed_cpp_models = list_installed_whisper_cpp_models();
    let active_cpp_model = resolve_whisper_cpp_model(None).map(|(id, _)| id);
    let whisper_cpp_available = whisper_cpp_bin.is_some() && !installed_cpp_models.is_empty();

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

    let preferred_engine = if whisper_cpp_available {
        "whisper.cpp"
    } else if faster_whisper_available {
        "faster-whisper"
    } else if whisper_cli_available {
        "whisper-cli"
    } else {
        "none"
    }
    .to_string();

    AsrCapabilities {
        available: whisper_cpp_available || faster_whisper_available || whisper_cli_available,
        preferred_engine,
        python_bin,
        faster_whisper_available,
        whisper_cli_available,
        whisper_cpp_available,
        whisper_cpp_path: whisper_cpp_bin.map(|p| p.to_string_lossy().to_string()),
        whisper_cpp_models: installed_cpp_models.into_iter().map(|(id, _)| id).collect(),
        active_whisper_cpp_model: active_cpp_model,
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
    prompt: Option<String>,
    hotwords: Option<Vec<String>>,
    force_transcribe: Option<bool>,
    snap_to_silence: Option<bool>,
) -> Result<TranscribeResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        transcribe_media_impl(TranscribeOptions {
            path,
            subtitle_path,
            language,
            model,
            prompt,
            hotwords,
            force_transcribe,
            snap_to_silence,
        })
    })
    .await
    .map_err(|e| format!("transcribe_media task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asr_prompts_preserve_defaults_and_invalidate_cache_only_on_changes() {
        let mut opts = TranscribeOptions::default();
        assert_eq!(opts.initial_prompt(true), None);
        opts.language = Some("zh".into());
        let id = |args: &TranscribeOptions, model: &str| {
            transcript_cache_id("file", Some(model), args.initial_prompt(true).as_deref(), args.initial_prompt(false).as_deref())
        };
        let plain = id(&opts, "small");
        assert_eq!(opts.initial_prompt(true).as_deref(), Some("以下是简体中文口播内容。"));
        assert_eq!(opts.initial_prompt(false), None);
        opts.prompt = Some("  ".into());
        opts.hotwords = Some(vec![" ".into()]);
        assert_eq!(plain, id(&opts, "small"));
        opts.hotwords = Some(vec![" 敏宝 ".into(), "".into(), "自护力".into()]);
        assert_eq!(opts.initial_prompt(true).as_deref(), Some("以下是简体中文口播内容。 敏宝, 自护力"));
        assert_eq!(opts.initial_prompt(false).as_deref(), Some("敏宝, 自护力"));
        let terms = id(&opts, "small");
        assert_ne!(plain, terms);
        opts.prompt = Some(" 术语表 ".into());
        for native in [true, false] {
            assert_eq!(opts.initial_prompt(native).as_deref(), Some("术语表 敏宝, 自护力"));
        }
        assert_ne!(id(&opts, "small"), terms);
        assert_ne!(id(&opts, "small"), id(&opts, "large"));
    }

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

    #[test]
    fn parses_whisper_cpp_ojf_json_with_tokens_and_filters_special_tokens() {
        let raw = r#"{
            "result": { "language": "zh" },
            "transcription": [
                {
                    "offsets": { "from": 500, "to": 3200 },
                    "text": " 大家好，这期视频聊聊剪辑 ",
                    "tokens": [
                        { "text": "[_BEG_]", "offsets": { "from": 500, "to": 500 } },
                        { "text": " 大家好", "offsets": { "from": 520, "to": 1200 } },
                        { "text": "，这期视频", "offsets": { "from": 1200, "to": 2400 } },
                        { "text": "[_TT_120]", "offsets": { "from": 2400, "to": 2400 } },
                        { "text": "聊聊剪辑", "offsets": { "from": 2450, "to": 3180 } }
                    ]
                }
            ]
        }"#;
        let (lang, segs) = parse_whisper_json(raw).unwrap();
        assert_eq!(lang, "zh");
        assert_eq!(segs.len(), 1);
        assert!((segs[0].start_sec - 0.5).abs() < 0.001);
        assert!((segs[0].end_sec - 3.2).abs() < 0.001);
        assert_eq!(segs[0].text, "大家好，这期视频聊聊剪辑");
        let words = segs[0].words.as_ref().unwrap();
        assert_eq!(words.len(), 3);
        assert_eq!(words[0].text, "大家好");
        assert_eq!(words[2].text, "聊聊剪辑");
    }

    #[test]
    fn recovers_split_utf8_in_ojf_only_when_complete_and_confirmed_by_the_segment() {
        // Raw bytes, not Unicode replacement characters. 说 = e8 af b4, 庭 = e5 ba ad.
        let raw = br#"{"result":{"language":"zh"},"transcription":[{
            "offsets":{"from":0,"to":600},"text":"\u8bf4\u5ead",
            "tokens":[
                {"text":"[_TT_0]"},
                {"text":"A","offsets":{"from":20,"to":110}},
                {"text":"B","offsets":{"from":110,"to":220}},
                {"text":"C","offsets":{"from":230,"to":340}},
                {"text":"D","offsets":{"from":340,"to":430}},
                {"text":"E","offsets":{"from":430,"to":560}}
            ]}]}"#;
        let mut bytes = Vec::new();
        for &b in raw {
            match b {
                b'A' => bytes.extend_from_slice(&[0xe8, 0xaf]),
                b'B' => bytes.push(0xb4),
                b'C' => bytes.push(0xe5),
                b'D' => bytes.push(0xba),
                b'E' => bytes.push(0xad),
                _ => bytes.push(b),
            }
        }
        assert!(std::str::from_utf8(&bytes).is_err());
        let (lang, segs) = parse_whisper_bytes(&bytes).unwrap();
        assert_eq!(lang, "zh");
        let words = segs[0].words.as_ref().unwrap();
        assert_eq!(words.len(), 2);
        assert_eq!((&*words[0].text, words[0].start_sec, words[0].end_sec), ("说", 0.02, 0.22));
        assert_eq!((&*words[1].text, words[1].start_sec, words[1].end_sec), ("庭", 0.23, 0.56));
        assert!(words[0].end_sec <= words[1].start_sec);
        let last = bytes.iter().position(|&b| b == 0xad).unwrap();
        bytes[last] = 0xae; // valid code point, wrong text
        assert!(parse_whisper_bytes(&bytes).is_err());
        bytes.remove(last); // truncated character
        assert!(parse_whisper_bytes(&bytes).is_err());
    }

    #[test]
    fn silence_snap_protects_words_and_preserves_raw_boundaries() {
        let raw = r#"{
            "transcription": [{
                "offsets": {"from": 1000, "to": 3000}, "text": "甲乙",
                "tokens": [
                    {"text": "甲", "offsets": {"from": 1100, "to": 1600}},
                    {"text": "乙", "offsets": {"from": 2400, "to": 2800}}
                ]
            }]
        }"#;
        let (_, mut segs) = parse_whisper_json(raw).unwrap();
        let original = segs[0].words.clone();
        // Both candidate cuts land inside timed words.
        let gaps = [(0.8, 1.25), (2.6, 3.1)];
        assert!(!snap_segments_to_silence(&mut segs, &gaps, 4.0));
        assert_eq!((segs[0].start_sec, segs[0].end_sec), (1.0, 3.0));
        assert_eq!(segs[0].in_silence_start, Some(false));
        assert_eq!(segs[0].in_silence_end, Some(false));

        // Safe cuts still move inward without retiming any word.
        assert!(snap_segments_to_silence(&mut segs, &[(0.8, 1.1), (2.8, 3.1)], 4.0));
        assert_eq!((segs[0].start_sec, segs[0].end_sec), (1.065, 2.85));
        assert_eq!(segs[0].raw_start_sec, Some(1.0));
        assert_eq!(segs[0].raw_end_sec, Some(3.0));
        assert_eq!(segs[0].words, original);
    }

    #[test]
    fn snaps_drifted_asr_timestamps_into_true_energy_silence_valleys() {
        // Synthesize 6.0s of 8kHz mono PCM:
        //   [0.0, 1.0): silence
        //   [1.0, 2.4): speech burst 1 (440 Hz tone at 0.25 amp)
        //   [2.4, 3.2): silence valley
        //   [3.2, 4.8): speech burst 2
        //   [4.8, 6.0): silence
        let sr = 8000u32;
        let total = (6.0 * sr as f64) as usize;
        let mut pcm = vec![0.0f32; total];
        for i in 0..total {
            let t = i as f64 / sr as f64;
            if (t >= 1.0 && t < 2.4) || (t >= 3.2 && t < 4.8) {
                pcm[i] = (0.25 * (2.0 * std::f64::consts::PI * 440.0 * t).sin()) as f32;
            }
        }
        let env = compute_rms_db_envelope(&pcm, sr, 10, 20);
        let gaps = detect_energy_silence_gaps(&env, 0.01);
        assert!(gaps.len() >= 3, "expected 3 silence valleys, got {:?}", gaps);

        // Simulate drifted ASR timestamps (0.4s-0.8s off into speech)
        let mut segs = vec![
            TranscriptSegment {
                id: 1,
                start_sec: 1.45,
                end_sec: 2.05,
                text: "第一句".into(),
                words: None,
                raw_start_sec: None,
                raw_end_sec: None,
                in_silence_start: None,
                in_silence_end: None,
            },
            TranscriptSegment {
                id: 2,
                start_sec: 3.60,
                end_sec: 4.30,
                text: "第二句".into(),
                words: None,
                raw_start_sec: None,
                raw_end_sec: None,
                in_silence_start: None,
                in_silence_end: None,
            },
        ];

        let snapped = snap_segments_to_silence(&mut segs, &gaps, 6.0);
        assert!(snapped);
        assert_eq!(segs[0].in_silence_start, Some(true));
        assert_eq!(segs[0].in_silence_end, Some(true));
        // Segment 1 start should snap near 1.0 - 0.035 = 0.965 (in [0.85, 1.02])
        assert!(segs[0].start_sec >= 0.85 && segs[0].start_sec <= 1.02, "s0 start={}", segs[0].start_sec);
        // Segment 1 end should snap near 2.4 + 0.05 = 2.45 (in [2.38, 2.55])
        assert!(segs[0].end_sec >= 2.38 && segs[0].end_sec <= 2.55, "s0 end={}", segs[0].end_sec);
        // Segment 2 start should snap near 3.2 - 0.035 = 3.165 (in [3.05, 3.22])
        assert!(segs[1].start_sec >= 3.05 && segs[1].start_sec <= 3.22, "s1 start={}", segs[1].start_sec);
        // Segment 2 end should snap near 4.8 + 0.05 = 4.85 (in [4.78, 4.95])
        assert!(segs[1].end_sec >= 4.78 && segs[1].end_sec <= 4.95, "s1 end={}", segs[1].end_sec);
        assert_eq!(segs[0].raw_start_sec, Some(1.45));
    }
}
