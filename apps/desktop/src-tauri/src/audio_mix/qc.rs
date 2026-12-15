//! Non-destructive inspection of the export graph. Each astats instance has
//! an internal name (never a user-supplied id). No media files are written.
use super::*;
use crate::inspect_media::{inspect_audio_tracks_qc_sync, AudioSliceTrack, TrackAudioQcResult};
use std::collections::HashMap;

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Levels {
    sample_rate: u32,
    duration_sec: f64,
    rms_db: f64,
    peak_db: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Track {
    #[serde(flatten)]
    source: TrackAudioQcResult,
    effective: Option<Levels>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Rule {
    min_bgm_under_voice_db: f64,
    max_sfx_over_voice_db: f64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Balance {
    voice_rms_db: Option<f64>,
    voice_peak_db: Option<f64>,
    bgm_rms_db: Option<f64>,
    sfx_peak_db: Option<f64>,
    bgm_under_voice_db: Option<f64>,
    pass: Option<bool>,
    rule: Rule,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MixQcReport {
    track_metrics: Vec<Track>,
    balance: Balance,
    #[serde(skip_serializing_if = "Option::is_none")]
    measurement_error: Option<String>,
}

pub(super) fn meter(name: &str) -> String {
    format!("astats@{name}=measure_perchannel=none:measure_overall=RMS_level+Peak_level+Number_of_samples")
}

// Compare the voice and music over the same union of timeline slots so that
// long music-only intros cannot mask (or create) a ducking problem. The
// export graph schedules delays in milliseconds; use the same precision here.
fn voice_selection(voices: &[VoiceClipSpec], videos: &[VideoAudioClipSpec]) -> String {
    let mut spans: Vec<_> = voices
        .iter()
        .map(|v| (v.start_sec, v.duration_sec))
        .chain(videos.iter().map(|v| (v.start_sec, v.duration_sec)))
        .map(|(start, len)| {
            (
                (1000.0 * start).round() as u64,
                (1000.0 * (start + len)).round() as u64,
            )
        })
        .filter(|(s, e)| s < e)
        .collect();
    spans.sort_unstable();
    let mut merged: Vec<(u64, u64)> = Vec::new();
    for (start, end) in spans {
        if let Some(last) = merged.last_mut() {
            if start <= last.1 {
                last.1 = last.1.max(end);
                continue;
            }
        }
        merged.push((start, end));
    }
    if merged.is_empty() {
        return String::new();
    }
    let expr = merged
        .iter()
        .map(|(s, e)| format!("between(n,{s},{})", e - 1))
        .collect::<Vec<_>>()
        .join("+");
    format!(",asetnsamples=n=48:p=0,aselect='{expr}',asetpts=N/SR/TB")
}

pub(super) fn measure_buses(
    lines: &mut Vec<String>,
    voices: &[VoiceClipSpec],
    videos: &[VideoAudioClipSpec],
    music: bool,
    sfx: bool,
    dur: f64,
) {
    let selection = voice_selection(voices, videos);
    let voice = if videos.is_empty() {
        "[voice]"
    } else {
        "[voice][vid_audio]amix=inputs=2:normalize=0:duration=first,"
    };
    lines.push(format!(
        "{voice}atrim=duration={dur:.3}{selection},{}[qvoice]",
        meter("voice")
    ));
    if music {
        lines.push(format!(
            "[bgm]apad=whole_dur={dur:.3},atrim=duration={dur:.3}{selection},{}[qbgm]",
            meter("bgm")
        ));
    }
    if sfx {
        lines.push(format!(
            "[sfx]atrim=duration={dur:.3},{}[qsfx]",
            meter("sfx")
        ));
    }
}

fn parse_meters(stderr: &str) -> HashMap<String, Levels> {
    #[derive(Default)]
    struct Stats {
        rms: Option<f64>,
        peak: Option<f64>,
        count: Option<f64>,
    }
    let mut meters = HashMap::<String, Stats>::new();
    for line in stderr.lines() {
        let Some((_, tail)) = line.split_once("[astats@") else {
            continue;
        };
        let Some((name, tail)) = tail.split_once(" @ ") else {
            continue;
        };
        let Some((_, entry)) = tail.split_once("] ") else {
            continue;
        };
        let Some((label, raw)) = entry.split_once(": ") else {
            continue;
        };
        let Ok(value) = raw.trim().parse::<f64>() else {
            continue;
        };
        let stats = meters.entry(name.to_owned()).or_default();
        match label {
            "Peak level dB" => stats.peak = Some(value.max(-120.0)),
            "RMS level dB" => stats.rms = Some(value.max(-120.0)),
            "Number of samples" => stats.count = Some(value),
            _ => {}
        }
    }
    meters
        .into_iter()
        .filter_map(|(name, stats)| {
            let count = stats.count.filter(|&n| n > 0.0)?;
            Some((
                name,
                Levels {
                    sample_rate: 48000,
                    duration_sec: count / 48000.0,
                    rms_db: stats.rms?,
                    peak_db: stats.peak?,
                },
            ))
        })
        .collect()
}

fn measure(config: &AudioMixConfig) -> Result<HashMap<String, Levels>, String> {
    let music = config.bgm.as_ref();
    let voices = &config.voice_clips;
    let sfx = &config.sfx_clips;
    let videos = &config.video_audio_clips;
    let graph = build_mix_graph(
        voices,
        music,
        sfx,
        videos,
        config.total_duration_sec,
        0,
        None,
    );
    let mut args = vec!["-hide_banner".into(), "-nostats".into(), "-nostdin".into()];
    push_audio_inputs(&mut args, voices, music, sfx, videos);
    let mut ffmpeg = crate::ffmpeg::ffmpeg_command()?;
    let script = temp_script_path("qc");
    fs::write(&script, graph).map_err(|e| format!("Cannot write audio QC filter graph: {e}"))?;
    ffmpeg
        .env("AV_LOG_FORCE_NOCOLOR", "1")
        .args(args)
        .arg("-filter_complex_script")
        .arg(&script)
        .args(["-map", "[qvoice]"]);
    if music.is_some() {
        ffmpeg.args(["-map", "[qbgm]"]);
    }
    if !sfx.is_empty() {
        ffmpeg.args(["-map", "[qsfx]"]);
    }
    let out = ffmpeg.args(["-f", "null", "-"]).output();
    let _ = fs::remove_file(script);
    let out = out.map_err(|e| format!("Cannot run audio QC: {e}"))?;
    let log = String::from_utf8_lossy(&out.stderr);
    if !out.status.success() {
        return Err(format!(
            "FFmpeg audio QC failed: {}",
            log.lines()
                .rev()
                .take(8)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect::<Vec<_>>()
                .join("\n")
        ));
    }
    let levels = parse_meters(&log);
    if !levels.contains_key("voice")
        || (music.is_some() && !levels.contains_key("bgm"))
        || (!sfx.is_empty() && !levels.contains_key("sfx"))
    {
        return Err("FFmpeg did not return all audio bus meters".into());
    }
    Ok(levels)
}

fn balance(levels: &HashMap<String, Levels>, rule: Rule) -> Balance {
    let voice = levels.get("voice").filter(|v| v.rms_db > -120.0);
    let music = levels.get("bgm");
    let sfx = levels.get("sfx");
    let gap = voice.zip(music).map(|(v, b)| v.rms_db - b.rms_db);
    let pass = voice.map(|v| {
        gap.is_none_or(|db| db >= rule.min_bgm_under_voice_db)
            && sfx.is_none_or(|s| s.peak_db - v.peak_db <= rule.max_sfx_over_voice_db)
    });
    Balance {
        voice_rms_db: voice.map(|v| v.rms_db),
        voice_peak_db: voice.map(|v| v.peak_db),
        bgm_rms_db: music.map(|m| m.rms_db),
        sfx_peak_db: sfx.map(|s| s.peak_db),
        bgm_under_voice_db: gap,
        pass,
        rule,
    }
}

// The caller builds the raw and windowed lists in matching order per kind.
// Bind before dropping missing or silent inputs: the same media file may be
// used by several cuts with different offsets, gains and speed ramps.
fn prepare(config: &mut AudioMixConfig, tracks: &[Track]) -> Result<Vec<(usize, String)>, String> {
    let mut mapping = Vec::new();
    for kind in ["voice", "video", "bgm", "sfx"] {
        let mut rows = tracks
            .iter()
            .enumerate()
            .filter(|(_, t)| t.source.kind == kind);
        let mut kept = 0;
        let mut mismatch = false;
        let mut bind = |file: &mut String, audible: bool| {
            let Some((row, track)) = rows.next() else {
                mismatch = true;
                return false;
            };
            *file = resolve_audio_file_ref(file);
            if *file != track.source.file {
                mismatch = true;
                return false;
            }
            if !audible
                || !track.source.exists
                || (kind == "video" && !crate::inspect_media::file_has_audio_stream(file))
            {
                return false;
            }
            mapping.push((row, format!("{kind}_{kept}")));
            kept += 1;
            true
        };
        match kind {
            "voice" => config
                .voice_clips
                .retain_mut(|v| bind(&mut v.file, v.duration_sec > 0.0)),
            "video" => config
                .video_audio_clips
                .retain_mut(|v| bind(&mut v.file, v.duration_sec > 0.0 && v.gain > 0.0001)),
            "bgm" => {
                if config
                    .bgm
                    .as_mut()
                    .is_some_and(|v| !bind(&mut v.file, true))
                {
                    config.bgm = None;
                }
            }
            "sfx" => config
                .sfx_clips
                .retain_mut(|v| bind(&mut v.file, v.gain > 0.0001)),
            _ => unreachable!(),
        }
        if mismatch || rows.next().is_some() {
            return Err(format!(
                "Audio QC tracks and mix config disagree for {kind}"
            ));
        }
    }
    Ok(mapping)
}

fn inspect_sync(
    mut config: AudioMixConfig,
    tracks: Vec<AudioSliceTrack>,
    rule: Rule,
) -> Result<MixQcReport, String> {
    let mut track_metrics: Vec<_> = inspect_audio_tracks_qc_sync(tracks)?
        .into_iter()
        .map(|source| Track {
            source,
            effective: None,
        })
        .collect();
    let mapping = prepare(&mut config, &track_metrics)?;
    let mut measurement_error = None;
    let levels = if mapping.is_empty() {
        HashMap::new()
    } else {
        measure(&config).unwrap_or_else(|e| {
            measurement_error = Some(e);
            HashMap::new()
        })
    };
    let mut incomplete = track_metrics.iter().any(|t| !t.source.exists);
    for (row, key) in mapping {
        track_metrics[row].effective = levels.get(&key).copied();
        incomplete |= track_metrics[row].effective.is_none();
    }
    let mut balance = balance(&levels, rule);
    if incomplete {
        balance.pass = None;
        measurement_error
            .get_or_insert_with(|| "音频素材缺失或无法测量，音量平衡暂不可判定".into());
    }
    Ok(MixQcReport {
        track_metrics,
        balance,
        measurement_error,
    })
}

#[tauri::command]
pub async fn inspect_audio_mix_qc(
    config: AudioMixConfig,
    tracks: Vec<AudioSliceTrack>,
    min_bgm_under_voice_db: Option<f64>,
    max_sfx_over_voice_db: Option<f64>,
) -> Result<MixQcReport, String> {
    let rule = Rule {
        min_bgm_under_voice_db: min_bgm_under_voice_db.unwrap_or(12.0),
        max_sfx_over_voice_db: max_sfx_over_voice_db.unwrap_or(0.0),
    };
    tauri::async_runtime::spawn_blocking(move || inspect_sync(config, tracks, rule))
        .await
        .map_err(|e| format!("inspect_audio_mix_qc task failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Tone(String);
    impl Tone {
        fn new(db: f64) -> Self {
            let path = temp_script_path("tone").with_extension("wav");
            let amp = 10.0_f64.powf(db / 20.0) * 2.0_f64.sqrt();
            let signal = format!("{amp}*sin(2*PI*440*t)");
            let status = crate::ffmpeg::ffmpeg_command()
                .unwrap()
                .args([
                    "-v",
                    "error",
                    "-f",
                    "lavfi",
                    "-i",
                    &format!("aevalsrc={signal}|{signal}:d=1:s=48000"),
                    "-c:a",
                    "pcm_s16le",
                ])
                .arg(&path)
                .status()
                .unwrap();
            assert!(status.success());
            Self(path.to_string_lossy().into_owned())
        }
    }
    impl Drop for Tone {
        fn drop(&mut self) {
            let _ = fs::remove_file(&self.0);
        }
    }

    fn rule() -> Rule {
        Rule {
            min_bgm_under_voice_db: 12.0,
            max_sfx_over_voice_db: 0.0,
        }
    }

    #[test]
    fn compares_same_voice_windows_and_keeps_source_metrics() {
        let voice = Tone::new(-14.0);
        let bgm = Tone::new(-20.0);
        let tracks: Vec<AudioSliceTrack> = serde_json::from_value(json!([
            {"id":"bgm:main","file":bgm.0,"kind":"bgm","startSec":0,"durationSec":3},
            {"id":"voice:s","file":voice.0,"kind":"voice","startSec":1,"durationSec":1}
        ]))
        .unwrap();
        let mut config: AudioMixConfig = serde_json::from_value(json!({
            "videoPath":"","outPath":"","totalDurationSec":3,
            "voiceClips":[{"file":voice.0,"startSec":1,"durationSec":1}],
            "bgm":{"file":bgm.0,"loopBgm":true,"openGain":0.07,"duckGain":0.32}
        }))
        .unwrap();
        let result = inspect_sync(config.clone(), tracks, rule()).unwrap();
        assert_eq!(result.measurement_error, None);
        let bgm_track = &result.track_metrics[0];
        assert!((bgm_track.source.metrics.as_ref().unwrap().rms_db + 20.0).abs() < 0.05);
        let effective = bgm_track.effective.unwrap();
        assert!((effective.rms_db + 43.098).abs() < 0.05);
        assert!((effective.duration_sec - 3.0).abs() < 0.001);
        assert!((result.balance.bgm_under_voice_db.unwrap() - 29.098).abs() < 0.05);
        assert_eq!(result.balance.pass, Some(true));
        let spec = config.bgm.as_mut().unwrap();
        spec.open_gain = 1.0;
        let levels = measure(&config).unwrap();
        assert!((levels["bgm"].rms_db + 29.897).abs() < 0.1);
        assert!(levels["bgm_0"].rms_db > levels["bgm"].rms_db + 3.0);
        assert_eq!(balance(&levels, rule()).pass, Some(true));
        config.bgm.as_mut().unwrap().duck_gain = 1.0;
        let levels = measure(&config).unwrap();
        assert_eq!(balance(&levels, rule()).pass, Some(false));
        assert_eq!(
            balance(
                &levels,
                Rule {
                    min_bgm_under_voice_db: 5.0,
                    ..rule()
                }
            )
            .pass,
            Some(true)
        );
    }

    #[test]
    fn video_audio_speed_offset_gain_and_overlapping_sfx() {
        let tone = Tone::new(-14.0);
        let config: AudioMixConfig = serde_json::from_value(json!({
            "videoPath":"","outPath":"","totalDurationSec":1,
            "voiceClips":[],
            "videoAudioClips":[
                {"file":tone.0,"startSec":0.2,"durationSec":0.4,"sourceOffsetSec":0.1,
                 "gain":0.5,"audioFadeSec":0.0,"playbackRate":1.5}],
            "sfxClips":[
                {"file":tone.0,"startSec":0.5,"gain":0.4},
                {"file":tone.0,"startSec":0.5,"gain":0.4}]
        }))
        .unwrap();
        let tracks = serde_json::from_value(json!([
            {"id":"v","file":tone.0,"kind":"video","startSec":0.2,"durationSec":0.4},
            {"id":"s1","file":tone.0,"kind":"sfx","startSec":0.5,"durationSec":1},
            {"id":"s2","file":tone.0,"kind":"sfx","startSec":0.5,"durationSec":1}
        ]))
        .unwrap();
        let report = inspect_sync(config, tracks, rule()).unwrap();
        assert_eq!(report.measurement_error, None);
        assert!((report.track_metrics[0].effective.unwrap().rms_db + 20.02).abs() < 0.2);
        assert!((report.track_metrics[1].effective.unwrap().duration_sec - 0.5).abs() < 0.001);
        assert_eq!(report.track_metrics[2].source.id, "s2");
        assert!(
            (report.balance.sfx_peak_db.unwrap() - report.balance.voice_peak_db.unwrap() - 4.08)
                .abs()
                < 0.2
        );
        assert_eq!(report.balance.pass, Some(false));
        assert_eq!(balance(&HashMap::new(), rule()).pass, None);
    }

    #[test]
    fn missing_inputs_never_pass_and_ramped_cuts_keep_their_order() {
        let tone = Tone::new(-14.0);
        let config = serde_json::from_value(json!({
            "videoPath":"","outPath":"","totalDurationSec":1,
            "voiceClips":[],
            "videoAudioClips":[
                {"file":"missing.wav","startSec":0,"durationSec":1},
                {"file":tone.0,"startSec":0,"durationSec":0.4,"gain":0.5,"audioFadeSec":0.0,
                 "speedSegments":[
                    {"startSec":0,"durationSec":0.2,"sourceOffsetSec":0,"playbackRate":0.5},
                    {"startSec":0.2,"durationSec":0.2,"sourceOffsetSec":0.1,"playbackRate":2.0}]},
                {"file":tone.0,"startSec":0.4,"durationSec":0.6,"gain":1,"audioFadeSec":0.0}]
        }))
        .unwrap();
        let tracks = serde_json::from_value(json!([
            {"id":"x","file":"missing.wav","kind":"video","startSec":0,"durationSec":1},
            {"id":"v","file":tone.0,"kind":"video","startSec":0,"durationSec":0.4},
            {"id":"v2","file":tone.0,"kind":"video","startSec":0.4,"durationSec":0.6}
        ]))
        .unwrap();
        let report = inspect_sync(config, tracks, rule()).unwrap();
        assert!(report.measurement_error.is_some());
        assert_eq!(report.balance.pass, None);
        assert!(report.track_metrics[0].effective.is_none());
        let ramped = report.track_metrics[1].effective.unwrap();
        assert!((ramped.rms_db + 20.02).abs() < 0.2);
        assert!((ramped.duration_sec - 0.4).abs() < 0.001);
        assert!((report.track_metrics[2].effective.unwrap().rms_db + 14.0).abs() < 0.2);
    }

    #[test]
    fn preview_loops_music_and_ducks_during_video_audio() {
        let tone = Tone::new(-20.0);
        let quiet = Tone::new(-100.0);
        let tracks = serde_json::from_value(json!([
            {"id":"bgm","file":tone.0,"kind":"bgm","startSec":0,"durationSec":4,
             "gain":0.0,"bgm":{"file":tone.0,"loopBgm":true,"openGain":1.0,"duckGain":0.1,"fadeSec":0.05}},
            {"id":"video","file":quiet.0,"kind":"video","startSec":2.0,"durationSec":1}
        ])).unwrap();
        let preview =
            crate::inspect_media::inspect_render_audio_clip_sync(tracks, 1.5, 3.5, Some(24000))
                .unwrap();
        let (pcm, rate) = crate::audio_qc::decode_audio_to_mono_pcm(&preview.file_path).unwrap();
        let _ = fs::remove_file(preview.file_path);
        let db = |start: usize| {
            crate::inspect_media::analyze_pcm_metrics(&pcm[start..start + 4800], rate).rms_db
        };
        assert!(db(2400) > -25.0);
        assert!((db(2400) - db(22000) - 20.0).abs() < 0.2);
        assert!((db(2400) - db(41000)).abs() < 0.2);
    }
}
