use crate::ffmpeg::probe_ffmpeg;
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportConfig {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub total_frames: u32,
    pub out_path: String,
    pub encoder: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSessionInfo {
    pub port: u16,
    pub token: String,
    pub encoder: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub out_path: String,
    pub frames_written: u64,
}

struct ActiveExport {
    out_path: String,
    cancel: Arc<AtomicBool>,
    frames_written: Arc<AtomicU64>,
    stdin: Mutex<Option<ChildStdin>>,
    child: Mutex<Option<Child>>,
    server_handle: Option<JoinHandle<()>>,
}

static EXPORT_STATE: Mutex<Option<ActiveExport>> = Mutex::new(None);

fn encoder_args(encoder: &str) -> Vec<&'static str> {
    match encoder {
        "h264_nvenc" => vec!["-c:v", "h264_nvenc", "-preset", "p5", "-cq", "18", "-pix_fmt", "yuv420p"],
        "h264_videotoolbox" => vec!["-c:v", "h264_videotoolbox", "-b:v", "16M", "-pix_fmt", "yuv420p"],
        "h264_amf" => vec!["-c:v", "h264_amf", "-quality", "quality", "-pix_fmt", "yuv420p"],
        "h264_qsv" => vec!["-c:v", "h264_qsv", "-global_quality", "18", "-pix_fmt", "yuv420p"],
        _ => vec!["-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p"],
    }
}

#[tauri::command]
pub fn export_start(config: ExportConfig) -> Result<ExportSessionInfo, String> {
    let caps = probe_ffmpeg();
    if !caps.available {
        return Err("FFmpeg was not found in system PATH".into());
    }
    let encoder = config.encoder.unwrap_or(caps.preferred_encoder);
    let size_arg = format!("{}x{}", config.width, config.height);
    let fps_arg = config.fps.to_string();

    if let Some(parent) = std::path::Path::new(&config.out_path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }

    let mut args = vec![
        "-y",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "rgba",
        "-s",
        &size_arg,
        "-r",
        &fps_arg,
        "-i",
        "pipe:0",
    ];
    args.extend(encoder_args(&encoder));
    args.extend(["-movflags", "+faststart", &config.out_path]);

    let mut child = Command::new("ffmpeg")
        .args(&args)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to spawn ffmpeg: {e}"))?;

    let stdin = child.stdin.take().ok_or("Missing ffmpeg stdin")?;
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Bind failed: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = format!(
        "mappie-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    );

    let cancel = Arc::new(AtomicBool::new(false));
    let frames_written = Arc::new(AtomicU64::new(0));
    let expected_bytes = (config.width as usize) * (config.height as usize) * 4;

    let state = Arc::new(ActiveExport {
        out_path: config.out_path,
        cancel: cancel.clone(),
        frames_written: frames_written.clone(),
        stdin: Mutex::new(Some(stdin)),
        child: Mutex::new(Some(child)),
        server_handle: None,
    });

    let token_clone = token.clone();
    let cancel_clone = cancel.clone();
    let frames_clone = frames_written.clone();
    let stdin_ref = Arc::clone(&state);

    let handle = thread::spawn(move || {
        for stream_res in listener.incoming() {
            if cancel_clone.load(Ordering::Relaxed) {
                break;
            }
            let Ok(mut stream) = stream_res else { break };
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut content_len: usize = 0;
            let mut auth_ok = false;
            let mut is_finish = false;
            let mut line = String::new();
            let mut first = true;
            while reader.read_line(&mut line).unwrap_or(0) > 0 {
                let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
                if first {
                    first = false;
                    if trimmed.contains("/finish") {
                        is_finish = true;
                    }
                }
                if trimmed.is_empty() {
                    break;
                }
                if let Some((k, v)) = trimmed.split_once(':') {
                    let kl = k.trim().to_ascii_lowercase();
                    if kl == "content-length" {
                        content_len = v.trim().parse().unwrap_or(0);
                    } else if kl == "x-mappie-token" && v.trim() == token_clone {
                        auth_ok = true;
                    }
                }
                line.clear();
            }

            if !auth_ok {
                let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n");
                continue;
            }
            if is_finish {
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
                break;
            }
            if content_len == expected_bytes {
                let mut buf = vec![0u8; content_len];
                if reader.read_exact(&mut buf).is_ok() {
                    if let Ok(mut guard) = stdin_ref.stdin.lock() {
                        if let Some(ref mut pipe) = *guard {
                            let _ = pipe.write_all(&buf);
                            frames_clone.fetch_add(1, Ordering::Relaxed);
                        }
                    }
                    let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nContent-Length: 0\r\n\r\n");
                    continue;
                }
            }
            let _ = stream.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\n\r\n");
        }
    });

    // Store active export (replace any stale one)
    let mut global = EXPORT_STATE.lock().map_err(|_| "Export mutex poisoned")?;
    *global = Some(ActiveExport {
        out_path: state.out_path.clone(),
        cancel,
        frames_written,
        stdin: Mutex::new(state.stdin.lock().unwrap().take()),
        child: Mutex::new(state.child.lock().unwrap().take()),
        server_handle: Some(handle),
    });
    let _ = config.total_frames;

    Ok(ExportSessionInfo { port, token, encoder })
}

#[tauri::command]
pub fn export_finish() -> Result<ExportResult, String> {
    let mut guard = EXPORT_STATE.lock().map_err(|_| "Export mutex poisoned")?;
    let active = guard.take().ok_or("No active export")?;
    active.cancel.store(true, Ordering::Relaxed);
    {
        let mut s = active.stdin.lock().unwrap();
        drop(s.take()); // close ffmpeg stdin to flush
    }
    if let Some(mut child) = active.child.lock().unwrap().take() {
        let status = child.wait().map_err(|e| e.to_string())?;
        if !status.success() {
            return Err(format!("FFmpeg exited with code {:?}", status.code()));
        }
    }
    if let Some(h) = active.server_handle {
        let _ = h.join();
    }
    Ok(ExportResult {
        out_path: active.out_path,
        frames_written: active.frames_written.load(Ordering::Relaxed),
    })
}

#[tauri::command]
pub fn export_cancel() -> Result<(), String> {
    let mut guard = EXPORT_STATE.lock().map_err(|_| "Export mutex poisoned")?;
    if let Some(active) = guard.take() {
        active.cancel.store(true, Ordering::Relaxed);
        drop(active.stdin.lock().unwrap().take());
        if let Some(mut child) = active.child.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    Ok(())
}
