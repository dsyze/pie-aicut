use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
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
    pub kind: String, // "voice" | "bgm"
    pub file: String,
    pub start_sec: f64,
    pub duration_sec: f64,
    #[serde(default = "default_gain")]
    pub gain: f64,
}

fn default_gain() -> f64 {
    1.0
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
pub fn inspect_write_scratch_base64(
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

#[tauri::command]
pub fn inspect_render_audio_clip(
    tracks: Vec<AudioSliceTrack>,
    start_sec: f64,
    end_sec: f64,
    sample_rate: Option<u32>,
) -> Result<InspectAudioClipResult, String> {
    let s0 = start_sec.max(0.0);
    let s1 = (end_sec.max(s0 + 0.25)).min(s0 + 30.0);
    let dur = ((s1 - s0) * 1000.0).round() / 1000.0;
    let sr = sample_rate.unwrap_or(24000).clamp(8000, 48000);

    let dir = inspect_scratch_dir()?;
    let out_path = dir.join(format!("audio-{}.wav", unique_stamp()));

    let overlapping: Vec<AudioSliceTrack> = tracks
        .into_iter()
        .filter(|t| {
            let te = t.start_sec + t.duration_sec.max(0.1);
            !t.file.trim().is_empty() && Path::new(&t.file).is_file() && te > s0 && t.start_sec < s1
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
        args.push("-i".into());
        args.push(tr.file.clone());
        let trim_start = (s0 - tr.start_sec).max(0.0);
        let delay_ms = ((tr.start_sec - s0).max(0.0) * 1000.0).round() as u64;
        let max_len = (s1 - tr.start_sec.max(s0)).max(0.05);
        let gain = tr.gain.clamp(0.0, 2.0);
        let label = format!("t{input_idx}");
        filter_parts.push(format!(
            "[{input_idx}:a]aformat=sample_rates={sr}:channel_layouts=mono,atrim=start={trim_start:.3}:duration={max_len:.3},asetpts=PTS-STARTPTS,volume={gain:.3},adelay={delay_ms}|{delay_ms}[{label}]"
        ));
        mix_inputs.push(format!("[{label}]"));
        active_tracks.push(tr.id.clone());
    }

    let mix_expr = format!(
        "{}amix=inputs={}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[out]",
        mix_inputs.join(""),
        mix_inputs.len()
    );
    filter_parts.push(mix_expr);

    args.extend([
        "-filter_complex".into(),
        filter_parts.join(";"),
        "-map".into(),
        "[out]".into(),
        "-t".into(),
        format!("{dur:.3}"),
        "-c:a".into(),
        "pcm_s16le".into(),
        out_path.to_string_lossy().to_string(),
    ]);

    let status = crate::ffmpeg::ffmpeg_command()?
        .args(&args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Failed to launch ffmpeg for audio slice: {e}"))?;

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
pub fn inspect_encode_preview_clip(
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
pub fn inspect_audio_tracks_qc(tracks: Vec<AudioSliceTrack>) -> Result<Vec<TrackAudioQcResult>, String> {
    let mut results = Vec::with_capacity(tracks.len());
    for tr in tracks {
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
}
