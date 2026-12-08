use serde::Serialize;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{OnceLock, RwLock};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegCapabilities {
    pub available: bool,
    pub ffprobe_available: bool,
    pub preferred_encoder: String,
    pub available_encoders: Vec<String>,
    pub binary_path: Option<String>,
    pub ffprobe_path: Option<String>,
    pub install_hint: Option<String>,
    pub platform: String,
    pub candidate_dirs: Vec<String>,
}

const ENCODER_PRIORITY: &[&str] = &[
    "h264_nvenc",
    "h264_videotoolbox",
    "h264_amf",
    "h264_qsv",
    "libx264",
];

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn build_command(bin: &PathBuf) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(bin);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn is_executable_ffmpeg(candidate: &PathBuf) -> bool {
    build_command(candidate)
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

pub fn ffmpeg_binary_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "ffmpeg.exe"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "ffmpeg"
    }
}

/// App-managed binary directory scanned without requiring an app restart or PATH changes.
pub fn app_managed_bin_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
            let p = PathBuf::from(local_app);
            if !p.as_os_str().is_empty() {
                return p.join("pie-aicut").join("bin");
            }
        }
        if let Some(home) = std::env::var_os("USERPROFILE") {
            let p = PathBuf::from(home);
            if !p.as_os_str().is_empty() {
                return p.join(".pie-aicut").join("bin");
            }
        }
        std::env::temp_dir().join("pie-aicut").join("bin")
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = std::env::var_os("HOME") {
            let p = PathBuf::from(home);
            if !p.as_os_str().is_empty() {
                return p.join(".pie-aicut").join("bin");
            }
        }
        std::env::temp_dir().join("pie-aicut").join("bin")
    }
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

    // Bundled / adjacent binary next to the desktop executable (sidecar or portable drop-in)
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            #[cfg(target_os = "windows")]
            {
                candidates.push(dir.join("ffmpeg.exe"));
                candidates.push(dir.join("bin").join("ffmpeg.exe"));
            }
            #[cfg(not(target_os = "windows"))]
            {
                candidates.push(dir.join("ffmpeg"));
                candidates.push(dir.join("bin").join("ffmpeg"));
            }
        }
    }

    // App-managed binary cache (restart-free across all OSes)
    candidates.push(app_managed_bin_dir().join(ffmpeg_binary_name()));

    // Windows common package manager & manual install locations
    #[cfg(target_os = "windows")]
    {
        if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
            let la = PathBuf::from(&local_app);
            // winget shim link
            candidates.push(la.join("Microsoft").join("WinGet").join("Links").join("ffmpeg.exe"));
            // Direct winget package directory fallback (Gyan.FFmpeg / BtbN.FFmpeg)
            let pkg_root = la.join("Microsoft").join("WinGet").join("Packages");
            if let Ok(entries) = std::fs::read_dir(&pkg_root) {
                for entry in entries.flatten() {
                    let name = entry.file_name();
                    let name_lc = name.to_string_lossy().to_ascii_lowercase();
                    if !name_lc.contains("ffmpeg") {
                        continue;
                    }
                    let pkg_dir = entry.path();
                    candidates.push(pkg_dir.join("bin").join("ffmpeg.exe"));
                    if let Ok(sub_entries) = std::fs::read_dir(&pkg_dir) {
                        for sub in sub_entries.flatten() {
                            if sub.path().is_dir() {
                                candidates.push(sub.path().join("bin").join("ffmpeg.exe"));
                            }
                        }
                    }
                }
            }
        }
        if let Some(home) = std::env::var_os("USERPROFILE") {
            let h = PathBuf::from(home);
            candidates.push(h.join("scoop").join("shims").join("ffmpeg.exe"));
            candidates.push(h.join("ffmpeg").join("bin").join("ffmpeg.exe"));
        }
        candidates.push(PathBuf::from(r"C:\ProgramData\chocolatey\bin\ffmpeg.exe"));
        candidates.push(PathBuf::from(r"C:\ffmpeg\bin\ffmpeg.exe"));
        candidates.push(PathBuf::from(r"C:\Program Files\ffmpeg\bin\ffmpeg.exe"));
    }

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
    #[cfg(target_os = "windows")]
    {
        "未检测到 FFmpeg。请在终端运行 `winget install Gyan.FFmpeg` 安装，或将 ffmpeg.exe 加入系统 PATH / 设置 PIE_AICUT_FFMPEG 环境变量后重启应用。".to_string()
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        "未检测到 FFmpeg。请安装 FFmpeg 并将其加入系统 PATH，或设置 PIE_AICUT_FFMPEG 环境变量。".to_string()
    }
}

pub fn recommended_install_dirs() -> Vec<String> {
    let mut dirs: Vec<String> = Vec::new();

    #[cfg(target_os = "windows")]
    {
        if let Some(local_app) = std::env::var_os("LOCALAPPDATA") {
            let la = PathBuf::from(&local_app);
            dirs.push(
                la.join("pie-aicut")
                    .join("bin")
                    .to_string_lossy()
                    .to_string(),
            );
            dirs.push(
                la.join("Microsoft")
                    .join("WinGet")
                    .join("Links")
                    .to_string_lossy()
                    .to_string(),
            );
        } else {
            dirs.push(r"%LOCALAPPDATA%\pie-aicut\bin".to_string());
        }
        if let Some(home) = std::env::var_os("USERPROFILE") {
            dirs.push(
                PathBuf::from(home)
                    .join("scoop")
                    .join("shims")
                    .to_string_lossy()
                    .to_string(),
            );
        }
        dirs.push(r"C:\ffmpeg\bin".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        dirs.push(app_managed_bin_dir().to_string_lossy().to_string());
        dirs.push("/opt/homebrew/bin".to_string());
        dirs.push("/usr/local/bin".to_string());
        if let Some(home) = std::env::var_os("HOME") {
            dirs.push(
                PathBuf::from(home)
                    .join(".local")
                    .join("bin")
                    .to_string_lossy()
                    .to_string(),
            );
        }
    }

    #[cfg(target_os = "linux")]
    {
        dirs.push(app_managed_bin_dir().to_string_lossy().to_string());
        dirs.push("/usr/local/bin".to_string());
        dirs.push("/usr/bin".to_string());
        if let Some(home) = std::env::var_os("HOME") {
            dirs.push(
                PathBuf::from(home)
                    .join(".local")
                    .join("bin")
                    .to_string_lossy()
                    .to_string(),
            );
        }
    }

    dirs
}

fn ffmpeg_path_cache() -> &'static RwLock<Option<PathBuf>> {
    static CACHE: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(None))
}

fn ffprobe_path_cache() -> &'static RwLock<Option<PathBuf>> {
    static CACHE: OnceLock<RwLock<Option<PathBuf>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(None))
}

fn ffmpeg_caps_cache() -> &'static RwLock<Option<FfmpegCapabilities>> {
    static CACHE: OnceLock<RwLock<Option<FfmpegCapabilities>>> = OnceLock::new();
    CACHE.get_or_init(|| RwLock::new(None))
}

/// Clear all cached FFmpeg/FFprobe binary paths and capability snapshots so a
/// newly installed or upgraded binary can be discovered without restarting the app.
pub fn clear_ffmpeg_cache() {
    if let Ok(mut g) = ffmpeg_path_cache().write() {
        *g = None;
    }
    if let Ok(mut g) = ffprobe_path_cache().write() {
        *g = None;
    }
    if let Ok(mut g) = ffmpeg_caps_cache().write() {
        *g = None;
    }
}

/// Resolve an executable FFmpeg binary path, caching successful lookups.
pub fn resolve_ffmpeg_path() -> Option<PathBuf> {
    if let Ok(guard) = ffmpeg_path_cache().read() {
        if let Some(path) = guard.as_ref() {
            return Some(path.clone());
        }
    }

    for candidate in candidate_ffmpeg_paths() {
        if is_executable_ffmpeg(&candidate) {
            if let Ok(mut guard) = ffmpeg_path_cache().write() {
                *guard = Some(candidate.clone());
            }
            return Some(candidate);
        }
    }
    None
}

/// Create a `Command` bound to the resolved FFmpeg binary (with `CREATE_NO_WINDOW` on Windows),
/// or return a user-friendly install hint.
pub fn ffmpeg_command() -> Result<Command, String> {
    let bin = resolve_ffmpeg_path().ok_or_else(install_hint_message)?;
    Ok(build_command(&bin))
}

pub fn ffprobe_binary_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "ffprobe.exe"
    }
    #[cfg(not(target_os = "windows"))]
    {
        "ffprobe"
    }
}

/// Resolve an executable FFprobe binary path, caching successful lookups.
pub fn resolve_ffprobe_path() -> Option<PathBuf> {
    if let Ok(guard) = ffprobe_path_cache().read() {
        if let Some(path) = guard.as_ref() {
            return Some(path.clone());
        }
    }

    let mut candidates = Vec::new();
    if let Some(explicit) = std::env::var_os("PIE_AICUT_FFPROBE") {
        let p = PathBuf::from(explicit);
        if !p.as_os_str().is_empty() {
            candidates.push(p);
        }
    }
    if let Some(ffmpeg_bin) = resolve_ffmpeg_path() {
        if let Some(dir) = ffmpeg_bin.parent() {
            if !dir.as_os_str().is_empty() {
                candidates.push(dir.join(ffprobe_binary_name()));
            }
        }
    }
    candidates.push(PathBuf::from("ffprobe"));
    for c in candidate_ffmpeg_paths() {
        if let Some(name) = c.file_name().and_then(|n| n.to_str()) {
            if name.eq_ignore_ascii_case("ffmpeg.exe") {
                candidates.push(c.with_file_name("ffprobe.exe"));
            } else if name.eq_ignore_ascii_case("ffmpeg") {
                candidates.push(c.with_file_name("ffprobe"));
            }
        }
    }

    for candidate in candidates {
        if is_executable_ffmpeg(&candidate) {
            if let Ok(mut guard) = ffprobe_path_cache().write() {
                *guard = Some(candidate.clone());
            }
            return Some(candidate);
        }
    }
    None
}

/// Create a `Command` bound to the resolved FFprobe binary (with `CREATE_NO_WINDOW` on Windows).
pub fn ffprobe_command() -> Result<Command, String> {
    let bin = resolve_ffprobe_path().ok_or_else(|| {
        format!(
            "未检测到 FFprobe（通常随 FFmpeg 一同安装）。{}",
            install_hint_message()
        )
    })?;
    Ok(build_command(&bin))
}

fn is_hardware_encoder(enc: &str) -> bool {
    matches!(
        enc,
        "h264_nvenc" | "h264_videotoolbox" | "h264_amf" | "h264_qsv"
    )
}

/// Smoke-test a hardware encoder with a single 256x256 black frame so Windows builds
/// that compile in nvenc/amf/qsv do not falsely pick a GPU encoder absent on the host.
fn verify_encoder_runtime(bin: &PathBuf, encoder: &str) -> bool {
    if !is_hardware_encoder(encoder) {
        return true;
    }
    build_command(bin)
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=256x256:d=0.04",
            "-frames:v",
            "1",
            "-c:v",
            encoder,
            "-pix_fmt",
            "yuv420p",
            "-f",
            "null",
            "-",
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[tauri::command]
pub async fn probe_ffmpeg(refresh: Option<bool>) -> Result<FfmpegCapabilities, String> {
    tauri::async_runtime::spawn_blocking(move || probe_ffmpeg_sync(refresh))
        .await
        .map_err(|e| format!("probe_ffmpeg task failed: {e}"))
}

pub fn probe_ffmpeg_sync(refresh: Option<bool>) -> FfmpegCapabilities {
    let force_refresh = refresh.unwrap_or(false);
    if force_refresh {
        clear_ffmpeg_cache();
    } else if let Ok(guard) = ffmpeg_caps_cache().read() {
        if let Some(caps) = guard.as_ref() {
            return caps.clone();
        }
    }

    let platform = std::env::consts::OS.to_string();
    let candidate_dirs = recommended_install_dirs();

    let Some(bin) = resolve_ffmpeg_path() else {
        let ffprobe_bin = resolve_ffprobe_path();
        return FfmpegCapabilities {
            available: false,
            ffprobe_available: ffprobe_bin.is_some(),
            preferred_encoder: "unavailable".into(),
            available_encoders: vec![],
            binary_path: None,
            ffprobe_path: ffprobe_bin.map(|p| p.to_string_lossy().to_string()),
            install_hint: Some(install_hint_message()),
            platform,
            candidate_dirs,
        };
    };

    let ffprobe_bin = resolve_ffprobe_path();
    let ffprobe_available = ffprobe_bin.is_some();
    let ffprobe_path = ffprobe_bin.map(|p| p.to_string_lossy().to_string());

    let out = match build_command(&bin).args(["-hide_banner", "-encoders"]).output() {
        Ok(o) if o.status.success() => String::from_utf8_lossy(&o.stdout).to_string(),
        _ => {
            return FfmpegCapabilities {
                available: false,
                ffprobe_available,
                preferred_encoder: "unavailable".into(),
                available_encoders: vec![],
                binary_path: Some(bin.to_string_lossy().to_string()),
                ffprobe_path,
                install_hint: Some(install_hint_message()),
                platform,
                candidate_dirs,
            };
        }
    };

    let mut found = Vec::new();
    for enc in ENCODER_PRIORITY {
        if out.contains(enc) && verify_encoder_runtime(&bin, enc) {
            found.push((*enc).to_string());
        }
    }
    let preferred = found
        .first()
        .cloned()
        .unwrap_or_else(|| "libx264".to_string());

    let install_hint = if ffprobe_available {
        None
    } else {
        Some(format!(
            "已检测到 FFmpeg，但未检测到 FFprobe（实拍媒体探测与代理转码依赖 ffprobe）。{}",
            install_hint_message()
        ))
    };

    let caps = FfmpegCapabilities {
        available: true,
        ffprobe_available,
        preferred_encoder: preferred,
        available_encoders: found,
        binary_path: Some(bin.to_string_lossy().to_string()),
        ffprobe_path,
        install_hint,
        platform,
        candidate_dirs,
    };
    if caps.available && caps.ffprobe_available {
        if let Ok(mut guard) = ffmpeg_caps_cache().write() {
            *guard = Some(caps.clone());
        }
    }
    caps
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
        #[cfg(target_os = "windows")]
        {
            assert!(list
                .iter()
                .any(|p| p == &PathBuf::from(r"C:\ffmpeg\bin\ffmpeg.exe")));
            assert!(list
                .iter()
                .any(|p| p.to_string_lossy().to_ascii_lowercase().contains("winget")));
        }
    }

    #[test]
    fn probe_ffmpeg_returns_valid_preferred_encoder_when_installed() {
        let caps = probe_ffmpeg_sync(Some(true));
        assert!(!caps.platform.is_empty());
        assert!(!caps.candidate_dirs.is_empty());
        if caps.available {
            assert!(ENCODER_PRIORITY.contains(&caps.preferred_encoder.as_str()));
            assert!(caps.binary_path.is_some());
            assert_eq!(caps.ffprobe_available, resolve_ffprobe_path().is_some());
        } else {
            assert!(caps.install_hint.is_some());
        }
    }
}
