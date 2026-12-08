use rustfft::{num_complex::Complex, FftPlanner};
use serde::{Deserialize, Serialize};
use std::fs::File;
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::DecoderOptions;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WhistleHit {
    pub start_sec: f64,
    pub end_sec: f64,
    pub peak_hz: f64,
    pub ratio: f64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioQcReport {
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub whistles: Vec<WhistleHit>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SilenceSegment {
    pub start_sec: f64,
    pub end_sec: f64,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SilenceReport {
    pub duration_sec: f64,
    pub sample_rate: u32,
    pub silences: Vec<SilenceSegment>,
    pub speech_segments: Vec<SilenceSegment>,
    pub kept_speech_sec: f64,
    pub trim_ratio: f64,
}

/// Pure-Rust STFT whistle artifact detector (scans 1.2–2.2 kHz narrowband spikes).
pub fn detect_whistles_in_pcm(samples: &[f32], sample_rate: u32) -> Vec<WhistleHit> {
    let win = 1024usize;
    let hop = 512usize;
    if samples.len() < win || sample_rate < 4000 {
        return vec![];
    }

    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(win);
    let hann: Vec<f32> = (0..win)
        .map(|i| 0.5 * (1.0 - (2.0 * std::f32::consts::PI * i as f32 / (win as f32 - 1.0)).cos()))
        .collect();

    let hz_per_bin = sample_rate as f64 / win as f64;
    let bin_lo = ((1200.0 / hz_per_bin).ceil() as usize).max(1);
    let bin_hi = ((2200.0 / hz_per_bin).floor() as usize).min(win / 2 - 1);

    let mut hits: Vec<WhistleHit> = Vec::new();
    let mut buf = vec![Complex::new(0.0f32, 0.0); win];

    let mut pos = 0usize;
    while pos + win <= samples.len() {
        let mut energy_total = 0.0f64;
        for i in 0..win {
            let v = samples[pos + i] * hann[i];
            buf[i] = Complex::new(v, 0.0);
        }
        fft.process(&mut buf);

        let mut band_peak = 0.0f64;
        let mut band_peak_bin = bin_lo;
        for b in 1..(win / 2) {
            let pwr = (buf[b].norm_sqr()) as f64;
            energy_total += pwr;
            if b >= bin_lo && b <= bin_hi && pwr > band_peak {
                band_peak = pwr;
                band_peak_bin = b;
            }
        }

        if energy_total > 1e-3 {
            // Concentration in peak bin +/- 1 neighbor within 1.2-2.2 kHz
            let lo_n = band_peak_bin.saturating_sub(1).max(1);
            let hi_n = (band_peak_bin + 1).min(win / 2 - 1);
            let peak_cluster: f64 = (lo_n..=hi_n).map(|b| buf[b].norm_sqr() as f64).sum();
            let ratio = peak_cluster / energy_total;

            if ratio > 0.72 {
                let t0 = pos as f64 / sample_rate as f64;
                let t1 = (pos + win) as f64 / sample_rate as f64;
                let hz = band_peak_bin as f64 * hz_per_bin;
                if let Some(last) = hits.last_mut() {
                    if t0 <= last.end_sec + 0.08 {
                        last.end_sec = t1;
                        last.ratio = last.ratio.max(ratio);
                        pos += hop;
                        continue;
                    }
                }
                hits.push(WhistleHit {
                    start_sec: (t0 * 100.0).round() / 100.0,
                    end_sec: (t1 * 100.0).round() / 100.0,
                    peak_hz: hz.round(),
                    ratio: (ratio * 1000.0).round() / 1000.0,
                });
            }
        }
        pos += hop;
    }

    hits
}

/// Pure-Rust RMS energy silence/breath gap detector for rough-cut trimming.
pub fn detect_silences_in_pcm(
    samples: &[f32],
    sample_rate: u32,
    threshold_db: f64,
    min_silence_sec: f64,
    keep_padding_sec: f64,
) -> Vec<SilenceSegment> {
    if samples.is_empty() || sample_rate < 4000 {
        return vec![];
    }
    let frame_len = ((sample_rate as f64) * 0.02).round().max(1.0) as usize; // 20 ms frame
    let frame_sec = frame_len as f64 / sample_rate as f64;
    let total_dur = samples.len() as f64 / sample_rate as f64;
    let mut raw_runs: Vec<(f64, f64)> = Vec::new();
    let mut silent_start: Option<f64> = None;

    let mut pos = 0usize;
    while pos < samples.len() {
        let end = (pos + frame_len).min(samples.len());
        let slice = &samples[pos..end];
        let sum_sq: f64 = slice.iter().map(|&s| (s as f64) * (s as f64)).sum();
        let rms = (sum_sq / slice.len().max(1) as f64).sqrt();
        let db = if rms > 1e-10 { 20.0 * rms.log10() } else { -120.0 };
        let t0 = pos as f64 / sample_rate as f64;
        let t1 = (pos as f64 / sample_rate as f64 + frame_sec).min(total_dur);

        if db < threshold_db {
            if silent_start.is_none() {
                silent_start = Some(t0);
            }
        } else if let Some(s0) = silent_start.take() {
            if t0 - s0 >= min_silence_sec {
                raw_runs.push((s0, t0));
            }
        }
        let _ = t1;
        pos += frame_len;
    }

    if let Some(s0) = silent_start {
        if total_dur - s0 >= min_silence_sec {
            raw_runs.push((s0, total_dur));
        }
    }

    let pad = keep_padding_sec.max(0.0);
    let mut cuts: Vec<SilenceSegment> = Vec::new();
    for (s0, e0) in raw_runs {
        let cs = (s0 + pad).min(e0);
        let ce = (e0 - pad).max(cs);
        if ce - cs >= 0.05 {
            cuts.push(SilenceSegment {
                start_sec: (cs * 100.0).round() / 100.0,
                end_sec: (ce * 100.0).round() / 100.0,
                duration_sec: ((ce - cs) * 100.0).round() / 100.0,
            });
        }
    }
    cuts
}

pub fn compute_speech_segments(duration_sec: f64, silences: &[SilenceSegment]) -> Vec<SilenceSegment> {
    if duration_sec <= 0.01 {
        return vec![];
    }
    let mut speech = Vec::new();
    let mut cursor = 0.0f64;
    for s in silences {
        if s.start_sec > cursor + 0.05 {
            let dur = s.start_sec - cursor;
            speech.push(SilenceSegment {
                start_sec: (cursor * 100.0).round() / 100.0,
                end_sec: (s.start_sec * 100.0).round() / 100.0,
                duration_sec: (dur * 100.0).round() / 100.0,
            });
        }
        cursor = cursor.max(s.end_sec);
    }
    if duration_sec > cursor + 0.05 {
        let dur = duration_sec - cursor;
        speech.push(SilenceSegment {
            start_sec: (cursor * 100.0).round() / 100.0,
            end_sec: (duration_sec * 100.0).round() / 100.0,
            duration_sec: (dur * 100.0).round() / 100.0,
        });
    }
    speech
}

fn decode_via_ffmpeg_mono_16k(path: &str) -> Result<(Vec<f32>, u32), String> {
    let out = crate::ffmpeg::ffmpeg_command()?
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            path,
            "-vn",
            "-ac",
            "1",
            "-ar",
            "16000",
            "-f",
            "s16le",
            "pipe:1",
        ])
        .output()
        .map_err(|e| format!("FFmpeg audio decode failed: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("FFmpeg failed to extract audio from {path}: {}", stderr.trim()));
    }
    let bytes = &out.stdout;
    let mut mono = Vec::with_capacity(bytes.len() / 2);
    for chunk in bytes.chunks_exact(2) {
        let s = i16::from_le_bytes([chunk[0], chunk[1]]);
        mono.push(s as f32 / 32768.0);
    }
    if mono.is_empty() {
        return Err(format!("No audio samples extracted from {path}"));
    }
    Ok((mono, 16000))
}

pub(crate) fn decode_audio_to_mono_pcm(path: &str) -> Result<(Vec<f32>, u32), String> {
    let ext = std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    // Video containers & AAC/M4A decode fastest and most reliably via FFmpeg 16kHz mono pipe
    if matches!(ext.as_str(), "mp4" | "m4v" | "mov" | "mkv" | "webm" | "avi" | "m4a" | "aac") {
        return decode_via_ffmpeg_mono_16k(path);
    }

    let file = File::open(path).map_err(|e| format!("Failed to open audio {path}: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if !ext.is_empty() {
        hint.with_extension(&ext);
    }
    let probed = match symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
    {
        Ok(p) => p,
        Err(_) => return decode_via_ffmpeg_mono_16k(path),
    };

    let mut format = probed.format;
    let track = format
        .default_track()
        .ok_or("No audio track found")?
        .clone();
    let sample_rate = track.codec_params.sample_rate.unwrap_or(44100);
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("Audio decoder init failed: {e}"))?;

    let mut mono: Vec<f32> = Vec::new();
    let mut sample_buf: Option<SampleBuffer<f32>> = None;

    while let Ok(packet) = format.next_packet() {
        if packet.track_id() != track.id {
            continue;
        }
        if let Ok(decoded) = decoder.decode(&packet) {
            let spec = *decoded.spec();
            let ch = spec.channels.count().max(1);
            let sbuf = sample_buf
                .get_or_insert_with(|| SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
            sbuf.copy_interleaved_ref(decoded);
            let data = sbuf.samples();
            for frame in data.chunks(ch) {
                let sum: f32 = frame.iter().copied().sum();
                mono.push(sum / ch as f32);
            }
        }
    }

    Ok((mono, sample_rate))
}

#[tauri::command]
pub async fn analyze_audio_qc(path: String) -> Result<AudioQcReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (mono, sample_rate) = decode_audio_to_mono_pcm(&path)?;
        let duration_sec = mono.len() as f64 / sample_rate as f64;
        let whistles = detect_whistles_in_pcm(&mono, sample_rate);
        Ok(AudioQcReport {
            duration_sec,
            sample_rate,
            whistles,
        })
    })
    .await
    .map_err(|e| format!("analyze_audio_qc task failed: {e}"))?
}

pub fn detect_audio_silences_sync(
    path: String,
    threshold_db: Option<f64>,
    min_silence_sec: Option<f64>,
    keep_padding_sec: Option<f64>,
) -> Result<SilenceReport, String> {
    let (mono, sample_rate) = decode_audio_to_mono_pcm(&path)?;
    let duration_sec = mono.len() as f64 / sample_rate as f64;
    let silences = detect_silences_in_pcm(
        &mono,
        sample_rate,
        threshold_db.unwrap_or(-38.0),
        min_silence_sec.unwrap_or(0.45),
        keep_padding_sec.unwrap_or(0.10),
    );
    let speech_segments = compute_speech_segments(duration_sec, &silences);
    let cut_sum: f64 = silences.iter().map(|s| s.duration_sec).sum();
    let kept_speech_sec = (duration_sec - cut_sum).max(0.0);
    let trim_ratio = if duration_sec > 0.0 {
        cut_sum / duration_sec
    } else {
        0.0
    };
    Ok(SilenceReport {
        duration_sec: (duration_sec * 100.0).round() / 100.0,
        sample_rate,
        silences,
        speech_segments,
        kept_speech_sec: (kept_speech_sec * 100.0).round() / 100.0,
        trim_ratio: (trim_ratio * 1000.0).round() / 1000.0,
    })
}

#[tauri::command]
pub async fn detect_audio_silences(
    path: String,
    threshold_db: Option<f64>,
    min_silence_sec: Option<f64>,
    keep_padding_sec: Option<f64>,
) -> Result<SilenceReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        detect_audio_silences_sync(path, threshold_db, min_silence_sec, keep_padding_sec)
    })
    .await
    .map_err(|e| format!("detect_audio_silences task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_1800hz_whistle_spike_and_ignores_broadband_speech_like_signal() {
        let sr = 44100u32;
        let n = sr as usize * 2; // 2 seconds
        let mut samples = vec![0.0f32; n];
        // Broadband multi-harmonic segment for 0..1s
        for i in 0..(sr as usize) {
            let t = i as f32 / sr as f32;
            samples[i] = 0.15 * (2.0 * std::f32::consts::PI * 160.0 * t).sin()
                + 0.15 * (2.0 * std::f32::consts::PI * 480.0 * t).sin()
                + 0.15 * (2.0 * std::f32::consts::PI * 950.0 * t).sin()
                + 0.15 * (2.0 * std::f32::consts::PI * 3100.0 * t).sin();
        }
        // Pure 1800 Hz whistle artifact at 1.2..1.6s
        for i in (sr as usize + 8820)..(sr as usize + 26460) {
            let t = i as f32 / sr as f32;
            samples[i] = 0.6 * (2.0 * std::f32::consts::PI * 1800.0 * t).sin();
        }

        let hits = detect_whistles_in_pcm(&samples, sr);
        assert_eq!(hits.len(), 1);
        assert!(hits[0].start_sec >= 1.15 && hits[0].start_sec <= 1.25);
        assert!((hits[0].peak_hz - 1800.0).abs() < 60.0);
    }

    #[test]
    fn detects_middle_silence_gap_with_padding() {
        let sr = 16000u32;
        let mut samples = vec![0.0f32; sr as usize * 3];
        // Speech segment 0.0..0.8s
        for i in 0..(sr as usize * 8 / 10) {
            let t = i as f32 / sr as f32;
            samples[i] = 0.25 * (2.0 * std::f32::consts::PI * 220.0 * t).sin();
        }
        // Silent breath gap 0.8..2.0s (1.2s long)
        // Speech segment 2.0..3.0s
        for i in (sr as usize * 2)..(sr as usize * 3) {
            let t = i as f32 / sr as f32;
            samples[i] = 0.25 * (2.0 * std::f32::consts::PI * 220.0 * t).sin();
        }
        let cuts = detect_silences_in_pcm(&samples, sr, -38.0, 0.45, 0.10);
        assert_eq!(cuts.len(), 1);
        assert!(cuts[0].start_sec >= 0.85 && cuts[0].start_sec <= 0.95);
        assert!(cuts[0].end_sec >= 1.85 && cuts[0].end_sec <= 1.95);
        let speech = compute_speech_segments(3.0, &cuts);
        assert_eq!(speech.len(), 2);
        assert!(speech[0].start_sec == 0.0 && speech[0].end_sec >= 0.85);
        assert!(speech[1].start_sec >= 1.85 && speech[1].end_sec == 3.0);
    }
}
