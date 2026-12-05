use serde::Serialize;
use std::process::Command;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegCapabilities {
    pub available: bool,
    pub preferred_encoder: String,
    pub available_encoders: Vec<String>,
}

const ENCODER_PRIORITY: &[&str] = &[
    "h264_nvenc",
    "h264_videotoolbox",
    "h264_amf",
    "h264_qsv",
    "libx264",
];

#[tauri::command]
pub fn probe_ffmpeg() -> FfmpegCapabilities {
    let out = match Command::new("ffmpeg").args(["-hide_banner", "-encoders"]).output() {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).to_string(),
        _ => {
            return FfmpegCapabilities {
                available: false,
                preferred_encoder: "unavailable".into(),
                available_encoders: vec![],
            };
        }
    };

    let mut found = Vec::new();
    for enc in ENCODER_PRIORITY {
        if out.contains(enc) {
            found.push((*enc).to_string());
        }
    }
    let preferred = found
        .first()
        .cloned()
        .unwrap_or_else(|| "libx264".to_string());

    FfmpegCapabilities {
        available: true,
        preferred_encoder: preferred,
        available_encoders: found,
    }
}
