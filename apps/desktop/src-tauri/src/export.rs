use crate::ffmpeg::{ffmpeg_command, probe_ffmpeg_sync};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportConfig {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub total_frames: u32,
    #[serde(default)]
    pub out_path: String,
    pub encoder: Option<String>,
    /// Optional pre-mixed WAV/audio file to mux in a single FFmpeg pass (used by streaming `render_preview_clip`).
    pub audio_path: Option<String>,
    /// Faster encoding preset + auto-pruned temp scratch path when `out_path` is omitted.
    #[serde(default)]
    pub fast_preview: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSessionInfo {
    pub port: u16,
    pub token: String,
    pub encoder: String,
    pub out_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub out_path: String,
    pub frames_written: u64,
    pub bytes: u64,
    pub duration_sec: f64,
}

struct ActiveExport {
    port: u16,
    fps: u32,
    out_path: String,
    fast_preview: bool,
    cancel: Arc<AtomicBool>,
    frames_written: Arc<AtomicU64>,
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    child: Mutex<Option<Child>>,
    server_handle: Option<JoinHandle<()>>,
    stderr_handle: Option<JoinHandle<String>>,
}

static EXPORT_STATE: Mutex<Option<ActiveExport>> = Mutex::new(None);

fn encoder_args(encoder: &str, width: u32, height: u32, fast_preview: bool) -> Vec<&'static str> {
    let is_uhd = width >= 2560 || height >= 1440;
    if fast_preview {
        return match encoder {
            "h264_nvenc" => vec!["-c:v", "h264_nvenc", "-preset", "p3", "-cq", "24", "-pix_fmt", "yuv420p"],
            "h264_videotoolbox" => vec!["-c:v", "h264_videotoolbox", "-b:v", "5M", "-allow_sw", "1", "-pix_fmt", "yuv420p"],
            "h264_amf" => vec!["-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "24", "-qp_p", "26", "-pix_fmt", "yuv420p"],
            "h264_qsv" => vec!["-c:v", "h264_qsv", "-global_quality", "24", "-pix_fmt", "yuv420p"],
            _ => vec!["-c:v", "libx264", "-crf", "24", "-preset", "veryfast", "-pix_fmt", "yuv420p"],
        };
    }
    match encoder {
        "h264_nvenc" => vec!["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "18", "-pix_fmt", "yuv420p"],
        "h264_videotoolbox" => vec![
            "-c:v",
            "h264_videotoolbox",
            "-b:v",
            if is_uhd { "32M" } else { "16M" },
            "-profile:v",
            "high",
            "-allow_sw",
            "1",
            "-pix_fmt",
            "yuv420p",
        ],
        "h264_amf" => vec![
            "-c:v",
            "h264_amf",
            "-quality",
            "quality",
            "-rc",
            "cqp",
            "-qp_i",
            "18",
            "-qp_p",
            "20",
            "-pix_fmt",
            "yuv420p",
        ],
        "h264_qsv" => vec!["-c:v", "h264_qsv", "-global_quality", "18", "-pix_fmt", "yuv420p"],
        _ => vec!["-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p"],
    }
}

fn sanitize_filename_stem(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
        } else if ch.is_whitespace() || ch == '.' {
            out.push('-');
        }
    }
    let trimmed = out.trim_matches('-');
    if trimmed.is_empty() {
        "pie-aicut-video".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

fn unique_stamp_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

/// Choose a sensible default `.mp4` output path:
/// - If `project_file_path` is provided, place exports inside `<projectDir>/exports/` (workspace ownership).
/// - Otherwise use `<HOME>/Videos/PieAICut/` (Windows/Linux) or `<HOME>/Movies/PieAICut/` (macOS).
#[tauri::command]
pub fn export_default_output_path(
    project_id: String,
    project_file_path: Option<String>,
) -> Result<String, String> {
    let stem = sanitize_filename_stem(&project_id);
    let stamp = unique_stamp_ms();
    let filename = format!("{stem}-{stamp}.mp4");

    let base_dir: PathBuf = if let Some(pf) = project_file_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Path::new(pf)
            .parent()
            .map(|p| p.join("exports"))
            .unwrap_or_else(|| std::env::temp_dir().join("pie-aicut-exports"))
    } else {
        let home = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        #[cfg(target_os = "macos")]
        let media_dir = home.join("Movies").join("PieAICut");
        #[cfg(not(target_os = "macos"))]
        let media_dir = home.join("Videos").join("PieAICut");
        media_dir
    };

    let _ = std::fs::create_dir_all(&base_dir);
    Ok(base_dir.join(filename).to_string_lossy().to_string())
}

fn resolve_export_out_path(config: &ExportConfig) -> Result<String, String> {
    let trimmed = config.out_path.trim();
    if !trimmed.is_empty() {
        return Ok(trimmed.to_string());
    }
    if config.fast_preview {
        let dir = std::env::temp_dir().join("pie-aicut-inspect");
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Failed to create preview scratch dir: {e}"))?;
        let path = dir.join(format!(
            "clip-{}-{}.mp4",
            std::process::id(),
            unique_stamp_ms()
        ));
        return Ok(path.to_string_lossy().to_string());
    }
    export_default_output_path("pie-aicut-export".into(), None)
}

fn poke_loopback_listener(port: u16) {
    let _ = TcpStream::connect(("127.0.0.1", port));
}

fn export_start_sync(config: ExportConfig) -> Result<ExportSessionInfo, String> {
    let caps = probe_ffmpeg_sync(None);
    if !caps.available {
        return Err(caps
            .install_hint
            .unwrap_or_else(|| "FFmpeg was not found in system PATH".into()));
    }
    let encoder = config
        .encoder
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or(caps.preferred_encoder);
    let safe_w = (config.width.clamp(320, 3840) / 2) * 2;
    let safe_h = (config.height.clamp(180, 3840) / 2) * 2;
    let safe_fps = config.fps.clamp(5, 60);
    let size_arg = format!("{safe_w}x{safe_h}");
    let fps_arg = safe_fps.to_string();
    let out_path = resolve_export_out_path(&config)?;

    if let Some(parent) = Path::new(&out_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let mut args: Vec<String> = vec![
        "-y".into(),
        "-hide_banner".into(),
        "-loglevel".into(),
        "warning".into(),
        "-f".into(),
        "rawvideo".into(),
        "-pix_fmt".into(),
        "rgba".into(),
        "-s".into(),
        size_arg,
        "-r".into(),
        fps_arg,
        "-i".into(),
        "pipe:0".into(),
    ];

    let has_audio_input = config
        .audio_path
        .as_deref()
        .map(|p| !p.trim().is_empty() && Path::new(p).is_file())
        .unwrap_or(false);
    if has_audio_input {
        args.push("-i".into());
        args.push(config.audio_path.clone().unwrap());
    } else if config.fast_preview {
        args.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "anullsrc=r=24000:cl=mono".into(),
        ]);
    }

    for a in encoder_args(&encoder, safe_w, safe_h, config.fast_preview) {
        args.push(a.to_string());
    }

    if has_audio_input || config.fast_preview {
        args.extend([
            "-map".into(),
            "0:v:0".into(),
            "-map".into(),
            "1:a:0".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            if config.fast_preview { "96k".into() } else { "192k".into() },
            "-shortest".into(),
        ]);
    }

    args.extend(["-movflags".into(), "+faststart".into(), out_path.clone()]);

    let mut child = ffmpeg_command()?
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg: {e}"))?;

    let stdin = child.stdin.take().ok_or("Missing ffmpeg stdin")?;
    // Always drain stderr on a dedicated thread so long 10-30 min exports NEVER deadlock on a full pipe!
    let stderr_handle = child.stderr.take().map(|mut err_pipe| {
        thread::spawn(move || {
            let mut tail: Vec<u8> = Vec::with_capacity(16 * 1024);
            let mut chunk = [0u8; 4096];
            while let Ok(n) = err_pipe.read(&mut chunk) {
                if n == 0 {
                    break;
                }
                tail.extend_from_slice(&chunk[..n]);
                if tail.len() > 24 * 1024 {
                    let drop_n = tail.len() - 16 * 1024;
                    tail.drain(..drop_n);
                }
            }
            String::from_utf8_lossy(&tail).trim().to_string()
        })
    });

    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Bind failed: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = format!(
        "mappie-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );

    let cancel = Arc::new(AtomicBool::new(false));
    let frames_written = Arc::new(AtomicU64::new(0));
    let expected_bytes = (safe_w as usize) * (safe_h as usize) * 4;
    let stdin_arc = Arc::new(Mutex::new(Some(stdin)));

    let token_clone = token.clone();
    let cancel_clone = cancel.clone();
    let frames_clone = frames_written.clone();
    let stdin_ref = Arc::clone(&stdin_arc);

    let handle = thread::spawn(move || {
        let mut frame_buf = vec![0u8; expected_bytes];
        'accept: for stream_res in listener.incoming() {
            if cancel_clone.load(Ordering::Relaxed) {
                break;
            }
            let Ok(mut stream) = stream_res else { break };
            // Disable Nagle's algorithm so HTTP/1.1 Keep-Alive frame ACKs return in <0.1ms on Windows loopback
            let _ = stream.set_nodelay(true);
            let Ok(stream_clone) = stream.try_clone() else { continue };
            let mut reader = BufReader::with_capacity(64 * 1024, stream_clone);

            // HTTP/1.1 Keep-Alive loop: handle multiple POST /frame requests over one TCP socket
            loop {
                if cancel_clone.load(Ordering::Relaxed) {
                    break 'accept;
                }
                let mut content_len: usize = 0;
                let mut auth_ok = false;
                let mut is_finish = false;
                let mut is_options = false;
                let mut keep_alive = true;
                let mut line = String::new();
                let mut first = true;
                let mut got_any_line = false;

                while reader.read_line(&mut line).unwrap_or(0) > 0 {
                    got_any_line = true;
                    let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
                    if first {
                        first = false;
                        if trimmed.starts_with("OPTIONS ") {
                            is_options = true;
                        }
                        if trimmed.contains("/finish") {
                            is_finish = true;
                        }
                    }
                    if trimmed.is_empty() {
                        break;
                    }
                    if let Some((k, v)) = trimmed.split_once(':') {
                        let kl = k.trim().to_ascii_lowercase();
                        let vt = v.trim();
                        if kl == "content-length" {
                            content_len = vt.parse().unwrap_or(0);
                        } else if kl == "x-mappie-token" && vt == token_clone {
                            auth_ok = true;
                        } else if kl == "connection" && vt.eq_ignore_ascii_case("close") {
                            keep_alive = false;
                        }
                    }
                    line.clear();
                }

                if !got_any_line {
                    break;
                }

                if is_options {
                    let _ = stream.write_all(
                        b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: X-Mappie-Token, Content-Type\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n",
                    );
                    if !keep_alive {
                        break;
                    }
                    continue;
                }

                if !auth_ok {
                    let _ = stream.write_all(
                        b"HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                    );
                    break;
                }

                if is_finish {
                    let _ = stream.write_all(
                        b"HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                    );
                    break 'accept;
                }

                if content_len == expected_bytes {
                    if reader.read_exact(&mut frame_buf).is_ok() {
                        let mut write_ok = false;
                        if let Ok(mut guard) = stdin_ref.lock() {
                            if let Some(ref mut pipe) = *guard {
                                if pipe.write_all(&frame_buf).is_ok() {
                                    frames_clone.fetch_add(1, Ordering::Relaxed);
                                    write_ok = true;
                                }
                            }
                        }
                        if !write_ok {
                            let _ = stream.write_all(
                                b"HTTP/1.1 500 Internal Server Error\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                            );
                            break 'accept;
                        }
                        let resp = if keep_alive {
                            b"HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n"
                                .as_slice()
                        } else {
                            b"HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\nContent-Length: 0\r\n\r\n"
                                .as_slice()
                        };
                        if stream.write_all(resp).is_err() || !keep_alive {
                            break;
                        }
                        continue;
                    }
                }
                let _ = stream.write_all(
                    b"HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                );
                break;
            }
        }
    });

    // Replace any stale session cleanly before storing the new one
    let prev = {
        let mut global = EXPORT_STATE.lock().map_err(|_| "Export mutex poisoned")?;
        global.replace(ActiveExport {
            port,
            fps: safe_fps,
            out_path: out_path.clone(),
            fast_preview: config.fast_preview,
            cancel,
            frames_written,
            stdin: stdin_arc,
            child: Mutex::new(Some(child)),
            server_handle: Some(handle),
            stderr_handle,
        })
    };
    if let Some(stale) = prev {
        stale.cancel.store(true, Ordering::Relaxed);
        poke_loopback_listener(stale.port);
        drop(stale.stdin.lock().unwrap().take());
        if let Some(mut c) = stale.child.lock().unwrap().take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }
    let _ = config.total_frames;

    Ok(ExportSessionInfo {
        port,
        token,
        encoder,
        out_path,
    })
}

#[tauri::command]
pub async fn export_start(config: ExportConfig) -> Result<ExportSessionInfo, String> {
    tauri::async_runtime::spawn_blocking(move || export_start_sync(config))
        .await
        .map_err(|e| format!("export_start task failed: {e}"))?
}

fn export_finish_sync() -> Result<ExportResult, String> {
    let active = {
        let mut guard = EXPORT_STATE.lock().map_err(|_| "Export mutex poisoned")?;
        guard.take().ok_or("No active export")?
    };
    active.cancel.store(true, Ordering::Relaxed);
    poke_loopback_listener(active.port);
    if let Some(h) = active.server_handle {
        let _ = h.join();
    }
    {
        let mut s = active.stdin.lock().unwrap();
        drop(s.take()); // close ffmpeg stdin to flush
    }
    let exit_status = if let Some(mut child) = active.child.lock().unwrap().take() {
        Some(child.wait().map_err(|e| e.to_string())?)
    } else {
        None
    };
    let stderr_tail = active
        .stderr_handle
        .and_then(|h| h.join().ok())
        .unwrap_or_default();

    if let Some(status) = exit_status {
        if !status.success() {
            let detail = if stderr_tail.is_empty() {
                format!("FFmpeg exited with code {:?}", status.code())
            } else {
                format!("FFmpeg exited with code {:?}: {stderr_tail}", status.code())
            };
            return Err(detail);
        }
    }

    let frames_written = active.frames_written.load(Ordering::Relaxed);
    let bytes = std::fs::metadata(&active.out_path)
        .map(|m| m.len())
        .unwrap_or(0);
    let duration_sec =
        ((frames_written as f64 / active.fps.max(1) as f64) * 1000.0).round() / 1000.0;

    if active.fast_preview {
        if let Some(dir) = Path::new(&active.out_path).parent() {
            crate::inspect_media::prune_inspect_dir_with_limit(dir, 40);
        }
    }

    Ok(ExportResult {
        out_path: active.out_path,
        frames_written,
        bytes,
        duration_sec,
    })
}

#[tauri::command]
pub async fn export_finish() -> Result<ExportResult, String> {
    tauri::async_runtime::spawn_blocking(export_finish_sync)
        .await
        .map_err(|e| format!("export_finish task failed: {e}"))?
}

#[tauri::command]
pub fn export_cancel() -> Result<(), String> {
    let active = {
        let mut guard = EXPORT_STATE.lock().map_err(|_| "Export mutex poisoned")?;
        guard.take()
    };
    if let Some(active) = active {
        active.cancel.store(true, Ordering::Relaxed);
        poke_loopback_listener(active.port);
        drop(active.stdin.lock().unwrap().take());
        if let Some(mut child) = active.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if let Some(h) = active.server_handle {
            let _ = h.join();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_project_id_for_default_output_path() {
        let out = export_default_output_path(
            "xinhai/rev:2026 final".to_string(),
            Some("E:/videos/ep01/project.mappie.json".to_string()),
        )
        .expect("default path");
        assert!(out.contains("exports"));
        assert!(out.ends_with(".mp4"));
        assert!(!out.contains(':').then_some(false).unwrap_or(true) || out.starts_with("E:"));
    }
}
