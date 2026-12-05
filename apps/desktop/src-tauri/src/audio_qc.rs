use rustfft::{num_complex::Complex, FftPlanner};
use serde::Serialize;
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

#[tauri::command]
pub fn analyze_audio_qc(path: String) -> Result<AudioQcReport, String> {
    let file = File::open(&path).map_err(|e| format!("Failed to open audio {path}: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = std::path::Path::new(&path).extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(&hint, mss, &FormatOptions::default(), &MetadataOptions::default())
        .map_err(|e| format!("Audio probe failed: {e}"))?;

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
            let sbuf = sample_buf.get_or_insert_with(|| SampleBuffer::<f32>::new(decoded.capacity() as u64, spec));
            sbuf.copy_interleaved_ref(decoded);
            let data = sbuf.samples();
            for frame in data.chunks(ch) {
                let sum: f32 = frame.iter().copied().sum();
                mono.push(sum / ch as f32);
            }
        }
    }

    let duration_sec = mono.len() as f64 / sample_rate as f64;
    let whistles = detect_whistles_in_pcm(&mono, sample_rate);
    Ok(AudioQcReport {
        duration_sec,
        sample_rate,
        whistles,
    })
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
}
