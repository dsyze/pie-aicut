use serde::Serialize;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegCapabilities {
    pub available: bool,
    pub preferred_encoder: String,
    pub available_encoders: Vec<String>,
    pub binary_path: Option<String>,
    pub install_hint: Option<String>,
}

const ENCODER_PRIORITY: &[&str] = &[
    "h264_nvenc",
    "h264_videotoolbox",
    "h264_amf",
    "h264_qsv",
    "libx264",
];

fn is_executable_ffmpeg(candidate: &PathBuf) -> bool {
    Command::new(candidate)
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

fn candidate_ffmpeg_paths() -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    if let Some(explicit) = std::env::var_os("PIE_AICUT_FFMPEG") {
        let p = PathBuf::from(explicit);
        if !p.as_os_str().is_empty() {
            candidates.push(p);
        }
    }

    // Standard PATH lookup first
    candidates.push(PathBuf::from("ffmpeg"));

    // macOS GUI apps launched from Finder/Spotlight do not inherit shell PATH
    // (e.g. Homebrew on Apple Silicon / Intel or user-local installs).
    #[cfg(target_os = "macos")]
    {
        candidates.push(PathBuf::from("/opt/homebrew/bin/ffmpeg"));
        candidates.push(PathBuf::from("/usr/local/bin/ffmpeg"));
        if let Some(home) = std::env::var_os("HOME") {
            let h = PathBuf::from(home);
            candidates.push(h.join(".local/bin/ffmpeg"));
            candidates.push(h.join("bin/ffmpeg"));
        }
        candidates.push(PathBuf::from("/opt/local/bin/ffmpeg"));
    }

    #[cfg(target_os = "linux")]
    {
        candidates.push(PathBuf::from("/usr/bin/ffmpeg"));
        candidates.push(PathBuf::from("/usr/local/bin/ffmpeg"));
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(PathBuf::from(home).join(".local/bin/ffmpeg"));
        }
    }

    candidates
}

pub fn install_hint_message() -> String {
    #[cfg(target_os = "macos")]
    {
        "未检测到 FFmpeg。请在终端运行 `brew install ffmpeg` 安装，或在环境变量 PIE_AICUT_FFMPEG 中指定路径后重启应用。".to_string()
    }
    #[cfg(not(target_os = "macos"))]
    {
        "未检测到 FFmpeg。请安装 FFmpeg 并将其加入系统 PATH，或设置 PIE_AICUT_FFMPEG 环境变量。".to_string()
    }
}

/// Resolve an executable FFmpeg binary path, caching successful lookups.
pub fn resolve_ffmpeg_path() -> Option<PathBuf> {
    static CACHED: OnceLock<PathBuf> = OnceLock::new();
    if let Some(path) = CACHED.get() {
        return Some(path.clone());
    }

    for candidate in candidate_ffmpeg_paths() {
        if is_executable_ffmpeg(&candidate) {
            let _ = CACHED.set(candidate.clone());
            return Some(candidate);
        }
    }
    None
}

/// Create a `Command` bound to the resolved FFmpeg binary, or return a user-friendly install hint.
pub fn ffmpeg_command() -> Result<Command, String> {
    let bin = resolve_ffmpeg_path().ok_or_else(install_hint_message)?;
    Ok(Command::new(bin))
}

#[tauri::command]
pub fn probe_ffmpeg() -> FfmpegCapabilities {
    let Some(bin) = resolve_ffmpeg_path() else {
        return FfmpegCapabilities {
            available: false,
            preferred_encoder: "unavailable".into(),
            available_encoders: vec![],
            binary_path: None,
            install_hint: Some(install_hint_message()),
        };
    };

    let out = match Command::new(&bin).args(["-hide_banner", "-encoders"]).output() {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).to_string(),
        _ => {
            return FfmpegCapabilities {
                available: false,
                preferred_encoder: "unavailable".into(),
                available_encoders: vec![],
                binary_path: Some(bin.to_string_lossy().to_string()),
                install_hint: Some(install_hint_message()),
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
        binary_path: Some(bin.to_string_lossy().to_string()),
        install_hint: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn candidates_include_standard_ffmpeg() {
        let list = candidate_ffmpeg_paths();
        assert!(list.iter().any(|p| p == &PathBuf::from("ffmpeg")));
        #[cfg(target_os = "macos")]
        assert!(list.iter().any(|p| p == &PathBuf::from("/opt/homebrew/bin/ffmpeg")));
    }
}
