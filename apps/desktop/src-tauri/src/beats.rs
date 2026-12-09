//! Music beat analysis for fast-cut / keynote edits (`media_analyze_beats`).
//!
//! Pipeline (all local, deterministic, no extra crates beyond `rustfft`):
//!   1. decode → mono → box-filter downsample to ~11 kHz
//!   2. centred STFT (512 / hop 128 ≈ 86 fps) → log-magnitude spectral flux onset envelope
//!   3. tempo = autocorrelation peak of the onset envelope weighted by a log-normal prior around 120 BPM
//!   4. beats = Ellis (2007) dynamic-programming beat tracker on the onset envelope
//!   5. 4/4 downbeat phase = beat-position group with the strongest mean onset
//!
//! Beat times are in seconds from the start of the analysed file.

use crate::audio_qc::decode_audio_to_mono_pcm;
use rustfft::{num_complex::Complex, FftPlanner};
use serde::Serialize;

const TARGET_SR: f64 = 11025.0;
const N_FFT: usize = 512;
const HOP: usize = 128;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BeatReport {
    pub duration_sec: f64,
    pub bpm: f64,
    pub beats: Vec<f64>,
    pub downbeats: Vec<f64>,
    /// Normalised onset strength at every beat (0..1).
    pub beat_strengths: Vec<f64>,
    /// Autocorrelation peak prominence (higher = steadier pulse; < 1.3 means weak / rubato).
    pub confidence: f64,
    pub beats_per_bar: u32,
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// Box-filter decimation to roughly `TARGET_SR`.
fn downsample(samples: &[f32], sr: u32) -> (Vec<f32>, f64) {
    let factor = ((sr as f64 / TARGET_SR).round() as usize).max(1);
    if factor == 1 {
        return (samples.to_vec(), sr as f64);
    }
    let out: Vec<f32> = samples
        .chunks(factor)
        .map(|c| c.iter().copied().sum::<f32>() / c.len() as f32)
        .collect();
    (out, sr as f64 / factor as f64)
}

/// Spectral-flux onset envelope (one value per hop), detrended and normalised to unit std.
pub fn onset_envelope(samples: &[f32], sr: u32) -> (Vec<f64>, f64) {
    let (y, sr2) = downsample(samples, sr);
    let fps = sr2 / HOP as f64;
    if y.len() < N_FFT {
        return (Vec::new(), fps);
    }
    let pad = N_FFT / 2;
    let mut padded = vec![0.0f32; pad];
    padded.extend_from_slice(&y);
    padded.extend(std::iter::repeat(0.0f32).take(pad));
    let frames = (padded.len() - N_FFT) / HOP + 1;
    let window: Vec<f32> = (0..N_FFT)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / N_FFT as f32).cos())
        .collect();
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(N_FFT);
    let bins = N_FFT / 2 + 1;
    let mut prev = vec![0.0f32; bins];
    let mut env = Vec::with_capacity(frames);
    let mut buf = vec![Complex::new(0.0f32, 0.0f32); N_FFT];
    for f in 0..frames {
        let start = f * HOP;
        for i in 0..N_FFT {
            buf[i] = Complex::new(padded[start + i] * window[i], 0.0);
        }
        fft.process(&mut buf);
        let mut flux = 0.0f64;
        for b in 1..bins {
            let mag = (1.0 + 1000.0 * buf[b].norm()).ln();
            let d = mag - prev[b];
            if d > 0.0 && f > 0 {
                flux += d as f64;
            }
            prev[b] = mag;
        }
        env.push(flux);
    }
    // Detrend with a ~0.5 s moving average and half-wave rectify.
    let half = ((fps * 0.25).round() as usize).max(1);
    let mut prefix = vec![0.0f64; env.len() + 1];
    for (i, v) in env.iter().enumerate() {
        prefix[i + 1] = prefix[i] + v;
    }
    let mut out: Vec<f64> = (0..env.len())
        .map(|i| {
            let a = i.saturating_sub(half);
            let b = (i + half + 1).min(env.len());
            let mean = (prefix[b] - prefix[a]) / (b - a) as f64;
            (env[i] - mean).max(0.0)
        })
        .collect();
    let n = out.len().max(1) as f64;
    let mean = out.iter().sum::<f64>() / n;
    let var = out.iter().map(|v| (v - mean) * (v - mean)).sum::<f64>() / n;
    let std = var.sqrt().max(1e-9);
    for v in out.iter_mut() {
        *v /= std;
    }
    (out, fps)
}

/// Estimate the beat period (in frames, fractional) and a confidence score.
pub fn estimate_period(env: &[f64], fps: f64, min_bpm: f64, max_bpm: f64) -> (f64, f64) {
    let min_lag = ((60.0 * fps / max_bpm).floor() as usize).max(1);
    let max_lag = ((60.0 * fps / min_bpm).ceil() as usize).min(env.len().saturating_sub(1)).max(min_lag + 1);
    // Use up to ~90 s for the autocorrelation (plenty for a steady tempo, keeps it fast).
    let n = env.len().min((fps * 90.0) as usize).max(max_lag + 1).min(env.len());
    let ac = |lag: usize| -> f64 {
        if lag >= n {
            return 0.0;
        }
        let mut s = 0.0;
        for i in lag..n {
            s += env[i] * env[i - lag];
        }
        s / (n - lag) as f64
    };
    let mut raw = vec![0.0f64; max_lag + 2];
    for (lag, slot) in raw.iter_mut().enumerate().take(max_lag + 2).skip(1) {
        *slot = ac(lag);
    }
    let mut best_lag = min_lag;
    let mut best = f64::MIN;
    let mut sum = 0.0;
    let mut cnt = 0.0;
    for lag in min_lag..=max_lag {
        let bpm = 60.0 * fps / lag as f64;
        // Log-normal tempo prior around 120 BPM (σ = 1 octave) + reward the double-period harmonic.
        let prior = (-0.5 * ((bpm / 120.0).log2() / 1.0).powi(2)).exp();
        let harmonic = if 2 * lag <= max_lag + 1 { 0.5 * raw[(2 * lag).min(raw.len() - 1)] } else { 0.0 };
        let score = (raw[lag] + harmonic) * prior;
        sum += raw[lag];
        cnt += 1.0;
        if score > best {
            best = score;
            best_lag = lag;
        }
    }
    // Parabolic refinement on the raw autocorrelation.
    let mut lag_f = best_lag as f64;
    if best_lag > 1 && best_lag + 1 < raw.len() {
        let (a, b, c) = (raw[best_lag - 1], raw[best_lag], raw[best_lag + 1]);
        let denom = a - 2.0 * b + c;
        if denom.abs() > 1e-12 {
            let shift = 0.5 * (a - c) / denom;
            if shift.abs() < 1.0 {
                lag_f += shift;
            }
        }
    }
    let mean = if cnt > 0.0 { sum / cnt } else { 0.0 };
    let confidence = if mean > 1e-9 { raw[best_lag] / mean } else { 0.0 };
    (lag_f, confidence)
}

/// Ellis (2007) dynamic-programming beat tracker. Returns beat frame indices.
pub fn track_beats(env: &[f64], period: f64, tightness: f64) -> Vec<usize> {
    let n = env.len();
    if n == 0 || period < 1.0 {
        return Vec::new();
    }
    let mut score = vec![0.0f64; n];
    let mut back = vec![usize::MAX; n];
    let lo = (period * 0.5).round() as usize;
    let hi = (period * 2.0).round() as usize;
    for t in 0..n {
        let mut best = 0.0f64;
        let mut arg = usize::MAX;
        if t >= lo.max(1) {
            let start = t.saturating_sub(hi);
            for tau in start..=(t - lo.max(1)) {
                let d = (t - tau) as f64;
                let pen = -tightness * (d / period).ln().powi(2);
                let v = score[tau] + pen;
                if arg == usize::MAX || v > best {
                    best = v;
                    arg = tau;
                }
            }
        }
        score[t] = env[t] + if arg == usize::MAX { 0.0 } else { best.max(0.0) };
        back[t] = if arg != usize::MAX && best > 0.0 { arg } else { usize::MAX };
    }
    // Start from the best-scoring frame inside the last period.
    let tail_start = n.saturating_sub(period.ceil() as usize + 1);
    let mut t = (tail_start..n)
        .max_by(|&a, &b| score[a].partial_cmp(&score[b]).unwrap_or(std::cmp::Ordering::Equal))
        .unwrap_or(n - 1);
    let mut beats = vec![t];
    while back[t] != usize::MAX {
        t = back[t];
        beats.push(t);
    }
    beats.reverse();
    beats
}

pub fn analyze_beats_in_pcm(samples: &[f32], sample_rate: u32, min_bpm: f64, max_bpm: f64) -> BeatReport {
    let duration_sec = samples.len() as f64 / sample_rate.max(1) as f64;
    let (env, fps) = onset_envelope(samples, sample_rate);
    if env.len() < 16 {
        return BeatReport {
            duration_sec: round3(duration_sec),
            bpm: 0.0,
            beats: Vec::new(),
            downbeats: Vec::new(),
            beat_strengths: Vec::new(),
            confidence: 0.0,
            beats_per_bar: 4,
        };
    }
    let (period, confidence) = estimate_period(&env, fps, min_bpm.max(30.0), max_bpm.min(300.0).max(min_bpm + 1.0));
    let mut frames = track_beats(&env, period, 100.0);

    // Trim weak leading / trailing beats (silence or fade-out).
    let rms = (env.iter().map(|v| v * v).sum::<f64>() / env.len() as f64).sqrt();
    let local = |f: usize| -> f64 {
        let a = f.saturating_sub(2);
        let b = (f + 3).min(env.len());
        env[a..b].iter().copied().fold(0.0, f64::max)
    };
    while frames.len() > 2 && local(frames[0]) < 0.5 * rms {
        frames.remove(0);
    }
    while frames.len() > 2 && local(*frames.last().unwrap()) < 0.5 * rms {
        frames.pop();
    }

    let peak = frames.iter().map(|&f| local(f)).fold(1e-9, f64::max);
    let strengths: Vec<f64> = frames.iter().map(|&f| round3((local(f) / peak).min(1.0))).collect();
    // Sub-frame refinement: snap to the local onset peak (±2 frames) + parabolic interpolation.
    let beats: Vec<f64> = frames
        .iter()
        .map(|&f| {
            let a = f.saturating_sub(2);
            let b = (f + 2).min(env.len() - 1);
            let mut m = f;
            for i in a..=b {
                if env[i] > env[m] {
                    m = i;
                }
            }
            let mut pos = m as f64;
            if m > 0 && m + 1 < env.len() {
                let (l, c, r) = (env[m - 1], env[m], env[m + 1]);
                let denom = l - 2.0 * c + r;
                if denom.abs() > 1e-12 {
                    let shift = 0.5 * (l - r) / denom;
                    if shift.abs() < 1.0 {
                        pos += shift;
                    }
                }
            }
            round3(pos.max(0.0) / fps)
        })
        .collect();

    // 4/4 downbeat phase: strongest mean onset among the four beat positions.
    let bpb = 4usize;
    let mut best_phase = 0usize;
    let mut best_mean = f64::MIN;
    for phase in 0..bpb.min(beats.len().max(1)) {
        let vals: Vec<f64> = strengths.iter().skip(phase).step_by(bpb).copied().collect();
        if vals.is_empty() {
            continue;
        }
        let m = vals.iter().sum::<f64>() / vals.len() as f64;
        if m > best_mean {
            best_mean = m;
            best_phase = phase;
        }
    }
    let downbeats: Vec<f64> = beats.iter().skip(best_phase).step_by(bpb).copied().collect();

    // BPM from the median inter-beat interval (robust to tracker jitter).
    let mut ibis: Vec<f64> = beats.windows(2).map(|w| w[1] - w[0]).filter(|d| *d > 0.0).collect();
    ibis.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let bpm = if ibis.is_empty() {
        60.0 * fps / period
    } else {
        60.0 / ibis[ibis.len() / 2]
    };

    BeatReport {
        duration_sec: round3(duration_sec),
        bpm: (bpm * 10.0).round() / 10.0,
        beats,
        downbeats,
        beat_strengths: strengths,
        confidence: (confidence * 100.0).round() / 100.0,
        beats_per_bar: bpb as u32,
    }
}

pub fn analyze_music_beats_sync(path: &str, min_bpm: Option<f64>, max_bpm: Option<f64>) -> Result<BeatReport, String> {
    // Accept `asset://official/bgm-.../file.mp3` URIs of installed BGM assets.
    let resolved = if path.trim().to_ascii_lowercase().starts_with("asset://") {
        crate::assets::resolve_asset_uri_to_disk_path(path)
            .ok_or_else(|| format!("Asset not installed or not found: {path}"))?
            .to_string_lossy()
            .to_string()
    } else {
        path.to_string()
    };
    let (mono, sr) = decode_audio_to_mono_pcm(&resolved)?;
    Ok(analyze_beats_in_pcm(&mono, sr, min_bpm.unwrap_or(70.0), max_bpm.unwrap_or(190.0)))
}

#[tauri::command]
pub async fn analyze_music_beats(path: String, min_bpm: Option<f64>, max_bpm: Option<f64>) -> Result<BeatReport, String> {
    tauri::async_runtime::spawn_blocking(move || analyze_music_beats_sync(&path, min_bpm, max_bpm))
        .await
        .map_err(|e| format!("analyze_music_beats task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Synthetic kick-drum click track at `bpm` starting at `offset` seconds.
    fn click_track(bpm: f64, offset: f64, secs: f64, sr: u32) -> Vec<f32> {
        let n = (secs * sr as f64) as usize;
        let mut out = vec![0.0f32; n];
        let period = 60.0 / bpm;
        let mut t = offset;
        let mut k = 0usize;
        while t < secs {
            let start = (t * sr as f64) as usize;
            let accent = if k % 4 == 0 { 1.0 } else { 0.6 };
            for i in 0..(sr as usize / 20) {
                if start + i >= n {
                    break;
                }
                let tt = i as f32 / sr as f32;
                let env = (-tt * 40.0).exp();
                out[start + i] += accent * env * ((2.0 * std::f32::consts::PI * 80.0 * tt).sin() + 0.4 * ((i * 7919) % 97) as f32 / 97.0);
            }
            t += period;
            k += 1;
        }
        out
    }

    #[test]
    fn detects_tempo_and_beat_phase_of_click_track() {
        let sr = 22050;
        let audio = click_track(120.0, 0.25, 20.0, sr);
        let rep = analyze_beats_in_pcm(&audio, sr, 70.0, 190.0);
        assert!((rep.bpm - 120.0).abs() < 2.5, "bpm = {}", rep.bpm);
        assert!(rep.beats.len() >= 30, "beats = {}", rep.beats.len());
        // Every detected beat sits on the click grid (0.25 + k*0.5) within ~35 ms.
        for b in &rep.beats {
            let k = ((b - 0.25) / 0.5).round();
            let err = (b - (0.25 + k * 0.5)).abs();
            assert!(err < 0.03, "beat {b} off grid by {err}");
        }
        // Accented every 4th click → downbeats on the accent phase.
        assert!(!rep.downbeats.is_empty());
        let k0 = ((rep.downbeats[0] - 0.25) / 0.5).round() as i64;
        assert_eq!(k0 % 4, 0, "downbeat phase {:?}", &rep.downbeats[..3.min(rep.downbeats.len())]);
    }

    #[test]
    fn handles_faster_tempo_and_silence() {
        let sr = 16000;
        let audio = click_track(150.0, 0.1, 16.0, sr);
        let rep = analyze_beats_in_pcm(&audio, sr, 70.0, 190.0);
        assert!((rep.bpm - 150.0).abs() < 3.5, "bpm = {}", rep.bpm);
        let silent = vec![0.0f32; 8000];
        let rep2 = analyze_beats_in_pcm(&silent, sr, 70.0, 190.0);
        assert!(rep2.beats.len() <= 2);
    }
}

#[cfg(test)]
mod probe_real_files {
    /// Manual probe: `BEAT_PROBE=path cargo test --lib probe_beat_file -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn probe_beat_file() {
        let Ok(path) = std::env::var("BEAT_PROBE") else { return };
        for p in path.split(';') {
            let rep = super::analyze_music_beats_sync(p, None, None).expect("analyze");
            println!(
                "{p}\n  bpm={} conf={} beats={} first={:?} down0={:?} dur={}",
                rep.bpm,
                rep.confidence,
                rep.beats.len(),
                &rep.beats[..rep.beats.len().min(8)],
                rep.downbeats.first(),
                rep.duration_sec
            );
            if std::env::var("BEAT_JSON").is_ok() {
                println!("JSON {}", serde_json::to_string(&rep).unwrap());
            }
        }
    }
}
