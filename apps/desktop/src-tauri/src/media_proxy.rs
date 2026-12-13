use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyResult {
    pub source_path: String,
    pub proxy_path: String,
    pub cached: bool,
}

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in input.as_bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

/// Deterministic cached 720p short-GOP AV proxy filename keyed by source path + file mtime.
pub fn proxy_filename_for(source_path: &str, mtime_ms: u64) -> String {
    let key = format!("{source_path}|{mtime_ms}");
    format!("{}_720p_av.mp4", fnv1a_hex(&key))
}

fn proxy_cache_dir() -> PathBuf {
    let candidates = [
        PathBuf::from(".cache/proxy"),
        PathBuf::from("../../.cache/proxy"),
        PathBuf::from("../../../.cache/proxy"),
    ];
    for c in &candidates {
        if let Some(parent) = c.parent() {
            if parent.exists() {
                return c.clone();
            }
        }
    }
    std::env::temp_dir().join("mappie-proxy")
}

/// Generate (or reuse cached) 720p keyframe-dense (`-g 15`) proxy MP4 for smooth timeline scrubbing.
#[tauri::command]
pub async fn ensure_video_proxy(source_path: String) -> Result<ProxyResult, String> {
    tauri::async_runtime::spawn_blocking(move || ensure_video_proxy_sync(source_path))
        .await
        .map_err(|e| format!("ensure_video_proxy task failed: {e}"))?
}

pub fn ensure_video_proxy_sync(source_path: String) -> Result<ProxyResult, String> {
    let src = Path::new(&source_path);
    if !src.is_file() {
        return Err(format!("Video file not found: {source_path}"));
    }
    let mtime_ms = fs::metadata(src)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    let dir = proxy_cache_dir();
    let _ = fs::create_dir_all(&dir);
    let proxy_path = dir.join(proxy_filename_for(&source_path, mtime_ms));
    let proxy_str = proxy_path.to_string_lossy().to_string();

    if proxy_path.is_file() && fs::metadata(&proxy_path).map(|m| m.len() > 0).unwrap_or(false) {
        return Ok(ProxyResult {
            source_path,
            proxy_path: proxy_str,
            cached: true,
        });
    }

    let status = crate::ffmpeg::ffmpeg_command()?
        .args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            &source_path,
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-vf",
            "scale=1280:-2",
            "-c:v",
            "libx264",
            "-preset",
            "ultrafast",
            "-g",
            "15",
            "-crf",
            "24",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-ac",
            "2",
            "-movflags",
            "+faststart",
            &proxy_str,
        ])
        .status()
        .map_err(|e| format!("Failed to spawn ffmpeg for video proxy: {e}"))?;

    if !status.success() {
        return Err(format!("FFmpeg proxy encode failed with status {:?}", status.code()));
    }

    Ok(ProxyResult {
        source_path,
        proxy_path: proxy_str,
        cached: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_deterministic_proxy_filenames() {
        let a = proxy_filename_for("E:/clips/gpu.mp4", 1700000);
        let b = proxy_filename_for("E:/clips/gpu.mp4", 1700000);
        let c = proxy_filename_for("E:/clips/gpu.mp4", 1700001);
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert!(a.ends_with("_720p_av.mp4"));
    }
}
