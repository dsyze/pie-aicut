use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

pub mod qc;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceClipSpec {
    pub file: String,
    pub start_sec: f64,
    pub duration_sec: f64,
    #[serde(default)]
    pub source_offset_sec: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BgmSpec {
    pub file: String,
    #[serde(default = "default_true")]
    pub loop_bgm: bool,
    #[serde(default = "default_duck_gain")]
    pub duck_gain: f64,
    #[serde(default = "default_open_gain")]
    pub open_gain: f64,
    #[serde(default = "default_fade_sec")]
    pub fade_sec: f64,
    #[serde(default)]
    pub source_offset_sec: f64,
}

fn default_true() -> bool {
    true
}
fn default_duck_gain() -> f64 {
    0.18
}
fn default_open_gain() -> f64 {
    0.55
}
fn default_fade_sec() -> f64 {
    0.35
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SfxClipSpec {
    pub file: String,
    pub start_sec: f64,
    #[serde(default = "default_sfx_gain")]
    pub gain: f64,
    #[serde(default = "default_sfx_pitch")]
    pub pitch: f64,
}

fn default_sfx_gain() -> f64 {
    0.55
}
fn default_sfx_pitch() -> f64 {
    1.0
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoAudioClipSpec {
    pub file: String,
    pub start_sec: f64,
    pub duration_sec: f64,
    #[serde(default)]
    pub source_offset_sec: f64,
    #[serde(default = "default_video_playback_rate")]
    pub playback_rate: f64,
    #[serde(default)]
    pub speed_segments: Vec<crate::inspect_media::SpeedAudioSegment>,
    #[serde(default = "default_video_gain")]
    pub gain: f64,
    #[serde(default = "default_video_audio_fade")]
    pub audio_fade_sec: f64,
}

fn default_video_audio_fade() -> f64 {
    0.03
}

fn default_video_playback_rate() -> f64 {
    1.0
}

fn default_video_gain() -> f64 {
    1.0
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioMixConfig {
    pub video_path: String,
    pub out_path: String,
    pub out_no_bgm_path: Option<String>,
    pub total_duration_sec: f64,
    pub voice_clips: Vec<VoiceClipSpec>,
    pub bgm: Option<BgmSpec>,
    #[serde(default)]
    pub sfx_clips: Vec<SfxClipSpec>,
    #[serde(default)]
    pub video_audio_clips: Vec<VideoAudioClipSpec>,
    pub target_lufs: Option<f64>,
    pub true_peak_db: Option<f64>,
    #[serde(default)]
    pub delete_source_video: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioMixResult {
    pub out_path: String,
    pub out_no_bgm_path: Option<String>,
    pub integrated_lufs: f64,
    pub true_peak_db: f64,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct LoudnormMeasured {
    pub input_i: f64,
    pub input_tp: f64,
    pub input_lra: f64,
    pub input_thresh: f64,
    pub target_offset: f64,
    pub output_i: Option<f64>,
    pub output_tp: Option<f64>,
}

/// Build an FFmpeg `volume=eval=frame` expression that smoothly ducks BGM
/// from `open_gain` down to `duck_gain` during every voice clip window.
pub fn build_bgm_ducking_expr(
    clips: &[VoiceClipSpec],
    duck_gain: f64,
    open_gain: f64,
    fade_sec: f64,
) -> String {
    let open = open_gain.clamp(0.0, 2.0);
    let duck = duck_gain.clamp(0.0, open);
    if clips.is_empty() || (open - duck).abs() < 1e-6 {
        return format!("{open:.4}");
    }
    let fade = fade_sec.max(0.01);
    let mut terms = Vec::with_capacity(clips.len());
    for clip in clips {
        if clip.duration_sec <= 0.0 {
            continue;
        }
        let s0 = (clip.start_sec - fade).max(0.0);
        let e1 = clip.start_sec + clip.duration_sec + fade;
        terms.push(format!(
            "between(t,{s0:.3},{e1:.3})*min(1,min((t-{s0:.3})/{fade:.3},({e1:.3}-t)/{fade:.3}))"
        ));
    }
    if terms.is_empty() {
        return format!("{open:.4}");
    }
    let diff = open - duck;
    let speech = if terms.len() == 1 {
        terms[0].clone()
    } else {
        format!("min(1,{})", terms.join("+"))
    };
    format!("{open:.4}-{diff:.4}*{speech}")
}

/// Build the FFmpeg `-filter_complex_script` graph for multi-clip voice assembly,
/// optional BGM envelope ducking (triggered by voice and loud video clips, never SFX),
/// optional independent SFX bus, optional real-shot video audio bus, and the requested loudnorm stage.
pub fn build_mix_filter_complex(
    voice_clips: &[VoiceClipSpec],
    bgm: Option<&BgmSpec>,
    sfx_clips: &[SfxClipSpec],
    video_audio_clips: &[VideoAudioClipSpec],
    total_duration_sec: f64,
    audio_input_offset: usize,
    loudnorm_stage: &str,
) -> String {
    build_mix_graph(voice_clips, bgm, sfx_clips, video_audio_clips, total_duration_sec,
        audio_input_offset, Some(loudnorm_stage))
}

// A missing master stage selects the QC outputs. Measure the same 48 kHz stereo
// streams used by export before timeline padding, bus mixing and loudnorm.
fn build_mix_graph(
    voice_clips: &[VoiceClipSpec],
    bgm: Option<&BgmSpec>,
    sfx_clips: &[SfxClipSpec],
    video_audio_clips: &[VideoAudioClipSpec],
    total_duration_sec: f64,
    audio_input_offset: usize,
    master: Option<&str>,
) -> String {
    let dur = total_duration_sec.max(0.1);
    let meter = |kind: &str, idx: usize, start: f64| {
        if master.is_some() {
            String::new()
        } else {
            format!(",atrim=duration={:.3},{}", (dur - start).max(0.001),
                qc::meter(&format!("{kind}_{idx}")))
        }
    };
    let mut lines: Vec<String> = Vec::new();

    if voice_clips.is_empty() {
        lines.push(format!(
            "anullsrc=r=48000:cl=stereo,atrim=duration={dur:.3}[voice]"
        ));
    } else {
        for (idx, clip) in voice_clips.iter().enumerate() {
            let in_idx = audio_input_offset + idx;
            let delay_ms = (clip.start_sec.max(0.0) * 1000.0).round() as u64;
            let trim_part = if clip.duration_sec > 0.01 {
                format!(",atrim=duration={:.3},asetpts=PTS-STARTPTS", clip.duration_sec)
            } else {
                String::new()
            };
            let tap = meter("voice", idx, clip.start_sec);
            lines.push(format!(
                "[{in_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo{trim_part}{tap},adelay={delay_ms}|{delay_ms},apad=whole_dur={dur:.3}[v{idx}]"
            ));
        }
        if voice_clips.len() == 1 {
            lines.push("[v0]anull[voice]".to_string());
        } else {
            let inputs: String = (0..voice_clips.len()).map(|i| format!("[v{i}]")).collect();
            lines.push(format!(
                "{inputs}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[voice]",
                voice_clips.len()
            ));
        }
    }

    let mut mix_buses: Vec<&str> = vec!["[voice]"];
    let mut next_input_idx = audio_input_offset + voice_clips.len();

    if let Some(bgm_spec) = bgm {
        let bgm_idx = next_input_idx;
        next_input_idx += 1;
        let mut duck_windows: Vec<VoiceClipSpec> = voice_clips.to_vec();
        for vc in video_audio_clips {
            if vc.gain >= 0.35 && vc.duration_sec > 0.0 {
                duck_windows.push(VoiceClipSpec {
                    file: vc.file.clone(),
                    start_sec: vc.start_sec,
                    duration_sec: vc.duration_sec,
                    source_offset_sec: 0.0,
                });
            }
        }
        let duck_expr = build_bgm_ducking_expr(
            &duck_windows,
            bgm_spec.duck_gain,
            bgm_spec.open_gain,
            bgm_spec.fade_sec,
        );
        let tap = meter("bgm", 0, 0.0);
        lines.push(format!(
            "[{bgm_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,atrim=duration={dur:.3},asetpts=PTS-STARTPTS,volume='{duck_expr}':eval=frame{tap}[bgm]"
        ));
        mix_buses.push("[bgm]");
    }

    if !sfx_clips.is_empty() {
        for (idx, sfx) in sfx_clips.iter().enumerate() {
            let in_idx = next_input_idx + idx;
            let delay_ms = (sfx.start_sec.max(0.0) * 1000.0).round() as u64;
            let gain = sfx.gain.clamp(0.0, 2.0);
            let pitch = if sfx.pitch.is_finite() {
                sfx.pitch.clamp(0.5, 2.0)
            } else {
                1.0
            };
            let pitch_stage = if (pitch - 1.0).abs() > 0.005 {
                format!(",asetrate={:.2},aresample=48000", 48000.0 * pitch)
            } else {
                String::new()
            };
            let tap = meter("sfx", idx, sfx.start_sec);
            lines.push(format!(
                "[{in_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo{pitch_stage},volume={gain:.4}{tap},adelay={delay_ms}|{delay_ms},apad=whole_dur={dur:.3}[sfx{idx}]"
            ));
        }
        next_input_idx += sfx_clips.len();
        if sfx_clips.len() == 1 {
            lines.push("[sfx0]anull[sfx]".to_string());
        } else {
            let inputs: String = (0..sfx_clips.len()).map(|i| format!("[sfx{i}]")).collect();
            lines.push(format!(
                "{inputs}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[sfx]",
                sfx_clips.len()
            ));
        }
        mix_buses.push("[sfx]");
    }

    if !video_audio_clips.is_empty() {
        for (idx, vc) in video_audio_clips.iter().enumerate() {
            let in_idx = next_input_idx + idx;
            let delay_ms = (vc.start_sec.max(0.0) * 1000.0).round() as u64;
            let retimed = !vc.speed_segments.is_empty();
            let out_len = if retimed { vc.duration_sec } else { vc.duration_sec.max(0.05) };
            let rate = if vc.playback_rate.is_finite() {
                vc.playback_rate.clamp(0.05, 16.0)
            } else {
                1.0
            };
            let src_len = (out_len * rate).max(0.05);
            let gain = vc.gain.clamp(0.0, 2.0);
            let input = format!("[{in_idx}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo");
            let mut chain = if retimed {
                let label = format!("va_speed{idx}");
                crate::inspect_media::push_speed_audio_filters(&mut lines, &input, &label,
                    48000, &vc.speed_segments, 0.0, out_len);
                vec![format!("[{label}]anull")]
            } else {
                let mut chain = vec![input, format!("atrim=duration={src_len:.3}"), "asetpts=PTS-STARTPTS".to_string()];
                chain.extend(crate::inspect_media::build_atempo_filters(rate));
                chain.push(format!("atrim=duration={out_len:.3}"));
                chain.push("asetpts=PTS-STARTPTS".to_string());
                chain
            };
            // Anti-click micro-fade on jump-cut edges
            let edge_fade = vc.audio_fade_sec.clamp(0.0, (out_len * 0.4).min(0.5));
            if edge_fade > 0.002 {
                let out_st = (out_len - edge_fade).max(0.0);
                chain.push(format!("afade=t=in:st=0:d={edge_fade:.3}"));
                chain.push(format!("afade=t=out:st={out_st:.3}:d={edge_fade:.3}"));
            }
            chain.push(format!("volume={gain:.4}{}", meter("video", idx, vc.start_sec)));
            chain.push(format!("adelay={delay_ms}|{delay_ms}"));
            chain.push(format!("apad=whole_dur={dur:.3}"));
            lines.push(format!("{}[va{idx}]", chain.join(",")));
        }
        if video_audio_clips.len() == 1 {
            lines.push("[va0]anull[vid_audio]".to_string());
        } else {
            let inputs: String = (0..video_audio_clips.len()).map(|i| format!("[va{i}]")).collect();
            lines.push(format!(
                "{inputs}amix=inputs={}:duration=longest:dropout_transition=0:normalize=0[vid_audio]",
                video_audio_clips.len()
            ));
        }
        mix_buses.push("[vid_audio]");
    }

    let Some(loudnorm_stage) = master else {
        qc::measure_buses(&mut lines, voice_clips, video_audio_clips, bgm.is_some(),
            !sfx_clips.is_empty(), dur);
        return lines.join(";\n");
    };
    if mix_buses.len() == 1 {
        lines.push(format!(
            "[voice]atrim=duration={dur:.3},{loudnorm_stage}[aout]"
        ));
    } else {
        let buses: String = mix_buses.iter().copied().collect();
        lines.push(format!(
            "{buses}amix=inputs={}:duration=first:dropout_transition=0:normalize=0,atrim=duration={dur:.3},{loudnorm_stage}[aout]",
            mix_buses.len()
        ));
    }

    lines.join(";\n")
}

/// Extract the JSON block printed by FFmpeg `loudnorm=print_format=json`.
pub fn parse_loudnorm_json(stderr: &str) -> Result<LoudnormMeasured, String> {
    let mut best_block: Option<&str> = None;
    let bytes = stderr.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'{' {
            let mut depth = 0i32;
            let mut j = i;
            while j < bytes.len() {
                if bytes[j] == b'{' {
                    depth += 1;
                } else if bytes[j] == b'}' {
                    depth -= 1;
                    if depth == 0 {
                        let slice = &stderr[i..=j];
                        if slice.contains("\"input_i\"") && slice.contains("\"input_tp\"") {
                            best_block = Some(slice);
                        }
                        i = j;
                        break;
                    }
                }
                j += 1;
            }
        }
        i += 1;
    }

    let block = best_block.ok_or_else(|| "FFmpeg loudnorm JSON output not found in stderr".to_string())?;
    let val: serde_json::Value =
        serde_json::from_str(block).map_err(|e| format!("Failed to parse loudnorm JSON: {e}"))?;

    let parse_num = |key: &str| -> Result<f64, String> {
        let v = val
            .get(key)
            .ok_or_else(|| format!("Missing loudnorm field `{key}`"))?;
        if let Some(n) = v.as_f64() {
            return Ok(n);
        }
        if let Some(s) = v.as_str() {
            return s
                .trim()
                .parse::<f64>()
                .map_err(|e| format!("Invalid numeric string for `{key}` ({s}): {e}"));
        }
        Err(format!("Unexpected JSON type for `{key}`"))
    };

    let parse_opt = |key: &str| -> Option<f64> {
        let v = val.get(key)?;
        v.as_f64().or_else(|| v.as_str()?.trim().parse::<f64>().ok())
    };

    Ok(LoudnormMeasured {
        input_i: parse_num("input_i")?,
        input_tp: parse_num("input_tp")?,
        input_lra: parse_num("input_lra")?,
        input_thresh: parse_num("input_thresh")?,
        target_offset: parse_num("target_offset")?,
        output_i: parse_opt("output_i"),
        output_tp: parse_opt("output_tp"),
    })
}

fn temp_script_path(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    std::env::temp_dir().join(format!(
        "mappie-audio-{tag}-{}-{nanos}.ffmpeg.txt",
        std::process::id()
    ))
}

fn push_audio_inputs(
    args: &mut Vec<String>,
    voice_clips: &[VoiceClipSpec],
    bgm: Option<&BgmSpec>,
    sfx_clips: &[SfxClipSpec],
    video_audio_clips: &[VideoAudioClipSpec],
) {
    for clip in voice_clips {
        if clip.source_offset_sec > 0.001 {
            args.push("-ss".to_string());
            args.push(format!("{:.3}", clip.source_offset_sec));
        }
        args.push("-i".to_string());
        args.push(clip.file.clone());
    }
    if let Some(bgm_spec) = bgm {
        if bgm_spec.loop_bgm {
            args.push("-stream_loop".to_string());
            args.push("-1".to_string());
        }
        if bgm_spec.source_offset_sec > 0.001 {
            args.push("-ss".to_string());
            args.push(format!("{:.3}", bgm_spec.source_offset_sec));
        }
        args.push("-i".to_string());
        args.push(bgm_spec.file.clone());
    }
    for sfx in sfx_clips {
        args.push("-i".to_string());
        args.push(sfx.file.clone());
    }
    for vc in video_audio_clips {
        let ss = vc.source_offset_sec.max(0.0);
        if ss > 0.0 {
            args.push("-ss".to_string());
            args.push(format!("{ss:.8}"));
        }
        args.push("-i".to_string());
        args.push(vc.file.clone());
    }
}

fn run_two_pass_mix(
    video_path: &str,
    out_path: &str,
    total_duration_sec: f64,
    voice_clips: &[VoiceClipSpec],
    bgm: Option<&BgmSpec>,
    sfx_clips: &[SfxClipSpec],
    video_audio_clips: &[VideoAudioClipSpec],
    target_lufs: f64,
    true_peak_db: f64,
) -> Result<(f64, f64), String> {
    if let Some(parent) = std::path::Path::new(out_path).parent() {
        let _ = fs::create_dir_all(parent);
    }

    // Pass 1: Measure loudness across the full mixed track
    let pass1_stage = format!("loudnorm=I={target_lufs:.2}:TP={true_peak_db:.2}:LRA=11:print_format=json");
    let pass1_graph = build_mix_filter_complex(
        voice_clips,
        bgm,
        sfx_clips,
        video_audio_clips,
        total_duration_sec,
        0,
        &pass1_stage,
    );
    let pass1_script = temp_script_path("pass1");
    fs::write(&pass1_script, &pass1_graph)
        .map_err(|e| format!("Failed to write pass1 filter script: {e}"))?;

    let mut args1: Vec<String> = vec!["-hide_banner".to_string(), "-nostats".to_string()];
    push_audio_inputs(&mut args1, voice_clips, bgm, sfx_clips, video_audio_clips);
    args1.extend([
        "-filter_complex_script".to_string(),
        pass1_script.to_string_lossy().to_string(),
        "-map".to_string(),
        "[aout]".to_string(),
        "-f".to_string(),
        "null".to_string(),
        "-".to_string(),
    ]);

    let out1 = crate::ffmpeg::ffmpeg_command()?
        .args(&args1)
        .output()
        .map_err(|e| format!("Failed to run ffmpeg pass1: {e}"))?;
    let _ = fs::remove_file(&pass1_script);

    let stderr1 = String::from_utf8_lossy(&out1.stderr);
    if !out1.status.success() {
        return Err(format!("FFmpeg loudnorm pass1 failed: {stderr1}"));
    }
    let measured = parse_loudnorm_json(&stderr1)?;

    // Pass 2: Apply linear two-pass loudnorm and mux with the video track
    let pass2_stage = format!(
        "loudnorm=I={target_lufs:.2}:TP={true_peak_db:.2}:LRA=11:measured_I={:.2}:measured_TP={:.2}:measured_LRA={:.2}:measured_thresh={:.2}:offset={:.2}:linear=true:print_format=json",
        measured.input_i,
        measured.input_tp,
        measured.input_lra,
        measured.input_thresh,
        measured.target_offset
    );
    let pass2_graph = build_mix_filter_complex(
        voice_clips,
        bgm,
        sfx_clips,
        video_audio_clips,
        total_duration_sec,
        1,
        &pass2_stage,
    );
    let pass2_script = temp_script_path("pass2");
    fs::write(&pass2_script, &pass2_graph)
        .map_err(|e| format!("Failed to write pass2 filter script: {e}"))?;

    let mut args2: Vec<String> = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-nostats".to_string(),
        "-i".to_string(),
        video_path.to_string(),
    ];
    push_audio_inputs(&mut args2, voice_clips, bgm, sfx_clips, video_audio_clips);
    args2.extend([
        "-filter_complex_script".to_string(),
        pass2_script.to_string_lossy().to_string(),
        "-map".to_string(),
        "0:v:0".to_string(),
        "-map".to_string(),
        "[aout]".to_string(),
        "-c:v".to_string(),
        "copy".to_string(),
        "-c:a".to_string(),
        "aac".to_string(),
        "-b:a".to_string(),
        "320k".to_string(),
        "-ar".to_string(),
        "48000".to_string(),
        "-shortest".to_string(),
        "-movflags".to_string(),
        "+faststart".to_string(),
        out_path.to_string(),
    ]);

    let out2 = crate::ffmpeg::ffmpeg_command()?
        .args(&args2)
        .output()
        .map_err(|e| format!("Failed to run ffmpeg pass2: {e}"))?;
    let _ = fs::remove_file(&pass2_script);

    let stderr2 = String::from_utf8_lossy(&out2.stderr);
    if !out2.status.success() {
        return Err(format!("FFmpeg loudnorm pass2 mux failed: {stderr2}"));
    }

    let final_stats = parse_loudnorm_json(&stderr2).ok();
    let final_lufs = final_stats
        .as_ref()
        .and_then(|s| s.output_i)
        .unwrap_or(target_lufs);
    let final_tp = final_stats
        .as_ref()
        .and_then(|s| s.output_tp)
        .unwrap_or(true_peak_db);

    Ok((final_lufs, final_tp))
}

fn resolve_audio_file_ref(raw: &str) -> String {
    if let Some(p) = crate::assets::resolve_asset_uri_to_disk_path(raw) {
        return p.to_string_lossy().to_string();
    }
    raw.to_string()
}

#[tauri::command]
pub async fn mix_audio_and_mux(config: AudioMixConfig) -> Result<AudioMixResult, String> {
    tauri::async_runtime::spawn_blocking(move || mix_audio_and_mux_sync(config))
        .await
        .map_err(|e| format!("mix_audio_and_mux task failed: {e}"))?
}

fn mix_audio_and_mux_sync(mut config: AudioMixConfig) -> Result<AudioMixResult, String> {
    let _awake = crate::keep_awake::KeepAwake::new();
    if !std::path::Path::new(&config.video_path).exists() {
        return Err(format!("Video file not found: {}", config.video_path));
    }
    if config.total_duration_sec <= 0.0 {
        return Err("totalDurationSec must be positive".to_string());
    }
    for vc in &mut config.voice_clips {
        vc.file = resolve_audio_file_ref(&vc.file);
    }
    if let Some(ref mut bgm) = config.bgm {
        bgm.file = resolve_audio_file_ref(&bgm.file);
    }
    for sfx in &mut config.sfx_clips {
        sfx.file = resolve_audio_file_ref(&sfx.file);
    }
    for va in &mut config.video_audio_clips {
        va.file = resolve_audio_file_ref(&va.file);
    }
    let target_lufs = config.target_lufs.unwrap_or(-14.0);
    let true_peak_db = config.true_peak_db.unwrap_or(-1.5);

    let audible_voice_clips: Vec<VoiceClipSpec> = config
        .voice_clips
        .iter()
        .filter(|vc| {
            !vc.file.trim().is_empty()
                && vc.duration_sec > 0.0
                && std::path::Path::new(&vc.file).is_file()
        })
        .cloned()
        .collect();

    let audible_bgm: Option<BgmSpec> = config
        .bgm
        .as_ref()
        .filter(|b| !b.file.trim().is_empty() && std::path::Path::new(&b.file).is_file())
        .cloned();

    let audible_sfx_clips: Vec<SfxClipSpec> = config
        .sfx_clips
        .iter()
        .filter(|s| {
            !s.file.trim().is_empty()
                && s.gain > 0.0001
                && std::path::Path::new(&s.file).is_file()
        })
        .cloned()
        .collect();

    let audible_video_clips: Vec<VideoAudioClipSpec> = config
        .video_audio_clips
        .iter()
        .filter(|vc| {
            !vc.file.trim().is_empty()
                && vc.gain > 0.0001
                && vc.duration_sec > 0.0
                && std::path::Path::new(&vc.file).is_file()
                && crate::inspect_media::file_has_audio_stream(&vc.file)
        })
        .cloned()
        .collect();

    if audible_voice_clips.is_empty()
        && audible_bgm.is_none()
        && audible_sfx_clips.is_empty()
        && audible_video_clips.is_empty()
    {
        if config.video_path != config.out_path {
            if let Some(parent) = std::path::Path::new(&config.out_path).parent() {
                let _ = fs::create_dir_all(parent);
            }
            if config.delete_source_video {
                if fs::rename(&config.video_path, &config.out_path).is_err() {
                    fs::copy(&config.video_path, &config.out_path)
                        .map_err(|e| format!("Failed to finalize silent video: {e}"))?;
                    let _ = fs::remove_file(&config.video_path);
                }
            } else {
                fs::copy(&config.video_path, &config.out_path)
                    .map_err(|e| format!("Failed to copy silent video: {e}"))?;
            }
        }
        let bytes = fs::metadata(&config.out_path).map(|m| m.len()).unwrap_or(0);
        return Ok(AudioMixResult {
            out_path: config.out_path,
            out_no_bgm_path: None,
            integrated_lufs: target_lufs,
            true_peak_db,
            bytes,
        });
    }

    let (integrated_lufs, true_peak_db_out) = run_two_pass_mix(
        &config.video_path,
        &config.out_path,
        config.total_duration_sec,
        &audible_voice_clips,
        audible_bgm.as_ref(),
        &audible_sfx_clips,
        &audible_video_clips,
        target_lufs,
        true_peak_db,
    )?;

    let out_no_bgm_path = if let Some(ref no_bgm_path) = config.out_no_bgm_path {
        run_two_pass_mix(
            &config.video_path,
            no_bgm_path,
            config.total_duration_sec,
            &audible_voice_clips,
            None,
            &audible_sfx_clips,
            &audible_video_clips,
            target_lufs,
            true_peak_db,
        )?;
        Some(no_bgm_path.clone())
    } else {
        None
    };

    if config.delete_source_video && config.video_path != config.out_path {
        let _ = fs::remove_file(&config.video_path);
    }

    let bytes = fs::metadata(&config.out_path).map(|m| m.len()).unwrap_or(0);

    Ok(AudioMixResult {
        out_path: config.out_path,
        out_no_bgm_path,
        integrated_lufs,
        true_peak_db: true_peak_db_out,
        bytes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_ducking_expr_for_multiple_voice_clips() {
        let clips = vec![
            VoiceClipSpec {
                file: "S01.mp3".into(),
                start_sec: 0.5,
                duration_sec: 4.0,
                source_offset_sec: 0.0,
            },
            VoiceClipSpec {
                file: "S02.mp3".into(),
                start_sec: 6.0,
                duration_sec: 3.5,
                source_offset_sec: 0.0,
            },
        ];
        let expr = build_bgm_ducking_expr(&clips, 0.18, 0.55, 0.35);
        assert!(expr.starts_with("0.5500-0.3700*min(1,"));
        assert!(expr.contains("between(t,0.150,4.850)"));
        assert!(expr.contains("between(t,5.650,9.850)"));
    }

    #[test]
    fn builds_mix_filter_complex_with_offset_and_bgm() {
        let clips = vec![
            VoiceClipSpec {
                file: "S01.mp3".into(),
                start_sec: 0.0,
                duration_sec: 5.0,
                source_offset_sec: 0.0,
            },
            VoiceClipSpec {
                file: "S02.mp3".into(),
                start_sec: 5.25,
                duration_sec: 4.0,
                source_offset_sec: 0.0,
            },
        ];
        let bgm = BgmSpec {
            file: "bgm.mp3".into(),
            loop_bgm: true,
            duck_gain: 0.18,
            open_gain: 0.55,
            fade_sec: 0.35,
            source_offset_sec: 0.0,
        };
        let graph = build_mix_filter_complex(
            &clips,
            Some(&bgm),
            &[],
            &[],
            10.0,
            1,
            "loudnorm=I=-14.00:TP=-1.50:LRA=11:print_format=json",
        );
        assert!(graph.contains("[1:a]"));
        assert!(graph.contains("[2:a]"));
        assert!(graph.contains("adelay=5250|5250"));
        assert!(graph.contains("[3:a]"));
        assert!(graph.contains("amix=inputs=2:duration=first"));
        assert!(graph.contains("[aout]"));

        // Verify 3-bus graph with independent SFX bus (does not duck BGM) & pitch support
        let sfx = vec![SfxClipSpec {
            file: "pop.wav".into(),
            start_sec: 2.0,
            gain: 0.6,
            pitch: 1.25,
        }];
        let graph3 = build_mix_filter_complex(
            &clips,
            Some(&bgm),
            &sfx,
            &[],
            10.0,
            1,
            "loudnorm=I=-14.00:TP=-1.50:LRA=11:print_format=json",
        );
        assert!(graph3.contains("[4:a]"));
        assert!(graph3.contains("asetrate=60000.00,aresample=48000"));
        assert!(graph3.contains("[sfx]"));
        assert!(graph3.contains("[voice][bgm][sfx]amix=inputs=3:duration=first"));

        // Verify 4-bus graph with real-shot video audio (trim + atempo + BGM ducking)
        let vid_audio = vec![VideoAudioClipSpec {
            file: "interview.mp4".into(),
            start_sec: 1.5,
            duration_sec: 3.0,
            source_offset_sec: 12.0,
            playback_rate: 1.5,
            speed_segments: vec![],
            gain: 0.9,
            audio_fade_sec: 0.03,
        }];
        let graph4 = build_mix_filter_complex(
            &clips,
            Some(&bgm),
            &sfx,
            &vid_audio,
            10.0,
            1,
            "loudnorm=I=-14.00:TP=-1.50:LRA=11:print_format=json",
        );
        assert!(graph4.contains("[5:a]"));
        assert!(graph4.contains("atrim=duration=4.500"));
        assert!(graph4.contains("atempo=1.5000"));
        assert!(graph4.contains("adelay=1500|1500"));
        assert!(graph4.contains("[vid_audio]"));
        assert!(graph4.contains("[voice][bgm][sfx][vid_audio]amix=inputs=4:duration=first"));
    }

    #[test]
    fn parses_ffmpeg_loudnorm_json_block() {
        let sample_stderr = r#"
[Parsed_loudnorm_4 @ 000001]
{
	"input_i" : "-18.42",
	"input_tp" : "-2.15",
	"input_lra" : "6.30",
	"input_thresh" : "-28.90",
	"output_i" : "-14.02",
	"output_tp" : "-1.50",
	"output_lra" : "5.80",
	"output_thresh" : "-24.40",
	"normalization_type" : "linear",
	"target_offset" : "0.02"
}
"#;
        let parsed = parse_loudnorm_json(sample_stderr).expect("should parse loudnorm JSON");
        assert!((parsed.input_i - -18.42).abs() < 1e-6);
        assert!((parsed.input_tp - -2.15).abs() < 1e-6);
        assert!((parsed.input_lra - 6.30).abs() < 1e-6);
        assert!((parsed.input_thresh - -28.90).abs() < 1e-6);
        assert!((parsed.target_offset - 0.02).abs() < 1e-6);
        assert!((parsed.output_i.unwrap() - -14.02).abs() < 1e-6);
        assert!((parsed.output_tp.unwrap() - -1.50).abs() < 1e-6);
    }
}
