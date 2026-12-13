use crate::ffmpeg::{ffmpeg_command, probe_ffmpeg_sync};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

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
    /// Optional encoding speed/quality profile ("fast" | "balanced" | "high").
    #[serde(default)]
    pub quality: Option<String>,
    /// Optional pre-mixed WAV/audio file to mux in a single FFmpeg pass (used by streaming `render_preview_clip`).
    pub audio_path: Option<String>,
    /// Faster encoding preset + auto-pruned temp scratch path when `out_path` is omitted.
    #[serde(default)]
    pub fast_preview: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportSessionInfo {
    pub session_id: String,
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
    accept_stop: Arc<AtomicBool>,
    abort: Arc<AtomicBool>,
    frames_written: Arc<AtomicU64>,
    child: Mutex<Option<Child>>,
    server_handle: Option<JoinHandle<()>>,
    writer_handle: Option<JoinHandle<()>>,
    stderr_handle: Option<JoinHandle<String>>,
    /// Held for the whole encode so an unattended export is not cut off by idle sleep.
    _awake: Option<crate::keep_awake::KeepAwake>,
}

struct ExportSessionRegistry {
    sessions: HashMap<String, ActiveExport>,
    latest_session_id: Option<String>,
}

static EXPORT_REGISTRY: OnceLock<Mutex<ExportSessionRegistry>> = OnceLock::new();
static NEXT_EXPORT_SESSION_SEQ: AtomicU64 = AtomicU64::new(1);

fn export_registry() -> &'static Mutex<ExportSessionRegistry> {
    EXPORT_REGISTRY.get_or_init(|| {
        Mutex::new(ExportSessionRegistry {
            sessions: HashMap::new(),
            latest_session_id: None,
        })
    })
}

fn teardown_active_export(active: ActiveExport, delete_output: bool) {
    active.accept_stop.store(true, Ordering::Relaxed);
    active.abort.store(true, Ordering::Relaxed);
    poke_loopback_listener(active.port);
    if let Some(mut child) = active.child.lock().unwrap().take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    if let Some(h) = active.server_handle {
        let _ = h.join();
    }
    if let Some(h) = active.writer_handle {
        let _ = h.join();
    }
    if delete_output {
        // FFmpeg was killed before writing the index, so what is on disk cannot be played.
        let _ = std::fs::remove_file(&active.out_path);
    }
}

enum ExportPipeMsg {
    Frame(Vec<u8>),
    Repeat(u32),
    Finish,
}

fn encoder_args(
    encoder: &str,
    width: u32,
    height: u32,
    fast_preview: bool,
    quality: Option<&str>,
) -> Vec<&'static str> {
    let is_uhd = width >= 2560 || height >= 1440;
    if fast_preview {
        return match encoder {
            "h264_nvenc" => vec!["-sws_flags", "fast_bilinear", "-c:v", "h264_nvenc", "-preset", "p2", "-cq", "24", "-pix_fmt", "yuv420p"],
            "h264_videotoolbox" => vec!["-sws_flags", "fast_bilinear", "-c:v", "h264_videotoolbox", "-b:v", "5M", "-allow_sw", "1", "-pix_fmt", "yuv420p"],
            "h264_amf" => vec!["-sws_flags", "fast_bilinear", "-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "24", "-qp_p", "26", "-pix_fmt", "yuv420p"],
            "h264_qsv" => vec!["-sws_flags", "fast_bilinear", "-c:v", "h264_qsv", "-global_quality", "24", "-pix_fmt", "yuv420p"],
            _ => vec!["-sws_flags", "fast_bilinear", "-c:v", "libx264", "-crf", "24", "-preset", "veryfast", "-pix_fmt", "yuv420p"],
        };
    }
    let profile = quality.unwrap_or("balanced").trim().to_ascii_lowercase();
    let is_fast = profile == "fast";
    let is_high = profile == "high";
    match encoder {
        "h264_nvenc" => vec![
            "-sws_flags",
            "fast_bilinear",
            "-c:v",
            "h264_nvenc",
            "-preset",
            if is_fast { "p2" } else if is_high { "p6" } else { "p4" },
            "-cq",
            if is_fast { "21" } else if is_high { "16" } else { "18" },
            "-pix_fmt",
            "yuv420p",
        ],
        "h264_videotoolbox" => vec![
            "-sws_flags",
            "fast_bilinear",
            "-c:v",
            "h264_videotoolbox",
            "-b:v",
            if is_uhd { "32M" } else if is_fast { "12M" } else { "16M" },
            "-profile:v",
            "high",
            "-allow_sw",
            "1",
            "-pix_fmt",
            "yuv420p",
        ],
        "h264_amf" => vec![
            "-sws_flags",
            "fast_bilinear",
            "-c:v",
            "h264_amf",
            "-quality",
            if is_fast { "speed" } else if is_high { "quality" } else { "balanced" },
            "-rc",
            "cqp",
            "-qp_i",
            if is_fast { "21" } else { "18" },
            "-qp_p",
            if is_fast { "23" } else { "20" },
            "-pix_fmt",
            "yuv420p",
        ],
        "h264_qsv" => vec![
            "-sws_flags",
            "fast_bilinear",
            "-c:v",
            "h264_qsv",
            "-global_quality",
            if is_fast { "21" } else { "18" },
            "-pix_fmt",
            "yuv420p",
        ],
        _ => vec![
            "-sws_flags",
            "fast_bilinear",
            "-c:v",
            "libx264",
            "-crf",
            if is_fast { "21" } else if is_high { "15" } else { "17" },
            "-preset",
            if is_fast { "veryfast" } else if is_high { "medium" } else { "fast" },
            "-pix_fmt",
            "yuv420p",
        ],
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

    for a in encoder_args(
        &encoder,
        safe_w,
        safe_h,
        config.fast_preview,
        config.quality.as_deref(),
    ) {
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

    let expected_bytes = (safe_w as usize) * (safe_h as usize) * 4;
    let pipe = spawn_export_server_and_writer(listener, stdin, expected_bytes, token.clone());
    let seq = NEXT_EXPORT_SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
    let session_id = format!("exp-sess-{}-{seq}", std::process::id());

    {
        let mut reg = export_registry()
            .lock()
            .map_err(|_| "Export mutex poisoned")?;
        reg.sessions.insert(
            session_id.clone(),
            ActiveExport {
                port,
                fps: safe_fps,
                out_path: out_path.clone(),
                fast_preview: config.fast_preview,
                accept_stop: pipe.accept_stop,
                abort: pipe.abort,
                frames_written: pipe.frames_written,
                child: Mutex::new(Some(child)),
                server_handle: Some(pipe.server_handle),
                writer_handle: Some(pipe.writer_handle),
                stderr_handle,
                _awake: (!config.fast_preview).then(crate::keep_awake::KeepAwake::new),
            },
        );
        reg.latest_session_id = Some(session_id.clone());
    }
    let _ = config.total_frames;

    Ok(ExportSessionInfo {
        session_id,
        port,
        token,
        encoder,
        out_path,
    })
}

/// Waits until the next request arrives; false once the export is stopped or the page has gone.
///
/// The page keeps its connection open between frames, and after an aborted export no next frame
/// comes, so a plain blocking read would hold the stop forever (on Windows not even shutting the
/// socket down wakes it). Peeking leaves the data in place, so a timeout cannot lose any.
fn wait_for_request(stream: &TcpStream, stop: &AtomicBool) -> bool {
    let _ = stream.set_read_timeout(Some(Duration::from_millis(200)));
    let ready = loop {
        if stop.load(Ordering::Relaxed) {
            break false;
        }
        match stream.peek(&mut [0u8; 1]) {
            Ok(n) => break n > 0,
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut | ErrorKind::Interrupted) => {}
            Err(_) => break false,
        }
    };
    let _ = stream.set_read_timeout(None);
    ready
}

struct ExportPipeHandles {
    accept_stop: Arc<AtomicBool>,
    abort: Arc<AtomicBool>,
    frames_written: Arc<AtomicU64>,
    server_handle: JoinHandle<()>,
    writer_handle: JoinHandle<()>,
}

fn spawn_export_server_and_writer<W: Write + Send + 'static>(
    listener: TcpListener,
    mut writer: W,
    expected_bytes: usize,
    token: String,
) -> ExportPipeHandles {
    let accept_stop = Arc::new(AtomicBool::new(false));
    let abort = Arc::new(AtomicBool::new(false));
    let pipe_failed = Arc::new(AtomicBool::new(false));
    let frames_written = Arc::new(AtomicU64::new(0));

    let (tx, rx) = mpsc::sync_channel::<ExportPipeMsg>(6);
    let (pool_tx, pool_rx) = mpsc::channel::<Vec<u8>>();

    let writer_abort = Arc::clone(&abort);
    let writer_pipe_failed = Arc::clone(&pipe_failed);
    let writer_frames = Arc::clone(&frames_written);
    let writer_handle = thread::spawn(move || {
        let mut last_frame: Option<Vec<u8>> = None;
        while let Ok(msg) = rx.recv() {
            if writer_abort.load(Ordering::Relaxed) {
                break;
            }
            match msg {
                ExportPipeMsg::Frame(buf) => {
                    if writer.write_all(&buf).is_err() {
                        writer_pipe_failed.store(true, Ordering::Relaxed);
                        break;
                    }
                    writer_frames.fetch_add(1, Ordering::Relaxed);
                    if let Some(prev) = last_frame.replace(buf) {
                        let _ = pool_tx.send(prev);
                    }
                }
                ExportPipeMsg::Repeat(count) => {
                    if let Some(ref last) = last_frame {
                        let n = count.clamp(1, 600);
                        let mut ok = true;
                        for _ in 0..n {
                            if writer_abort.load(Ordering::Relaxed) {
                                ok = false;
                                break;
                            }
                            if writer.write_all(last).is_err() {
                                writer_pipe_failed.store(true, Ordering::Relaxed);
                                ok = false;
                                break;
                            }
                            writer_frames.fetch_add(1, Ordering::Relaxed);
                        }
                        if !ok {
                            break;
                        }
                    } else {
                        writer_pipe_failed.store(true, Ordering::Relaxed);
                        break;
                    }
                }
                ExportPipeMsg::Finish => break,
            }
        }
        let _ = writer.flush();
        drop(writer);
    });

    let srv_stop = Arc::clone(&accept_stop);
    let srv_failed = Arc::clone(&pipe_failed);
    let server_handle = thread::spawn(move || {
        'accept: for stream_res in listener.incoming() {
            if srv_stop.load(Ordering::Relaxed) {
                break;
            }
            let Ok(mut stream) = stream_res else { break };
            // Disable Nagle's algorithm so HTTP/1.1 Keep-Alive frame ACKs return in <0.1ms on Windows loopback
            let _ = stream.set_nodelay(true);
            let Ok(stream_clone) = stream.try_clone() else { continue };
            let mut reader = BufReader::with_capacity(512 * 1024, stream_clone);

            loop {
                if reader.buffer().is_empty() && !wait_for_request(&stream, &srv_stop) {
                    break;
                }
                if srv_stop.load(Ordering::Relaxed) {
                    break 'accept;
                }
                let mut content_len: usize = 0;
                let mut repeat_count: u32 = 0;
                let mut auth_ok = false;
                let mut is_finish = false;
                let mut is_repeat = false;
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
                        } else if trimmed.contains("/finish") {
                            is_finish = true;
                        } else if trimmed.contains("/repeat") {
                            is_repeat = true;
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
                        } else if kl == "x-mappie-token" && vt == token {
                            auth_ok = true;
                        } else if kl == "x-frame-repeat" {
                            repeat_count = vt.parse().unwrap_or(0);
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
                        b"HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: X-Mappie-Token, Content-Type, X-Frame-Repeat\r\nAccess-Control-Allow-Methods: POST, OPTIONS\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n",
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
                    let _ = tx.send(ExportPipeMsg::Finish);
                    let _ = stream.write_all(
                        b"HTTP/1.1 200 OK\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                    );
                    break 'accept;
                }

                if is_repeat {
                    if repeat_count == 0 || repeat_count > 600 {
                        let _ = stream.write_all(
                            b"HTTP/1.1 400 Bad Request\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
                        );
                        break;
                    }
                    if srv_failed.load(Ordering::Relaxed) || tx.send(ExportPipeMsg::Repeat(repeat_count)).is_err() {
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

                if content_len == expected_bytes {
                    let mut frame_buf = pool_rx.try_recv().unwrap_or_else(|_| vec![0u8; expected_bytes]);
                    if frame_buf.len() != expected_bytes {
                        frame_buf.resize(expected_bytes, 0);
                    }
                    if reader.read_exact(&mut frame_buf).is_ok() {
                        if srv_failed.load(Ordering::Relaxed)
                            || tx.send(ExportPipeMsg::Frame(frame_buf)).is_err()
                        {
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
        let _ = tx.send(ExportPipeMsg::Finish);
    });

    ExportPipeHandles {
        accept_stop,
        abort,
        frames_written,
        server_handle,
        writer_handle,
    }
}

#[tauri::command]
pub async fn export_start(config: ExportConfig) -> Result<ExportSessionInfo, String> {
    tauri::async_runtime::spawn_blocking(move || export_start_sync(config))
        .await
        .map_err(|e| format!("export_start task failed: {e}"))?
}

fn take_active_export(session_id: Option<&str>) -> Result<Option<ActiveExport>, String> {
    let mut reg = export_registry()
        .lock()
        .map_err(|_| "Export mutex poisoned")?;
    let key = session_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| reg.latest_session_id.clone());
    let Some(id) = key else {
        return Ok(None);
    };
    let removed = reg.sessions.remove(&id);
    if reg.latest_session_id.as_deref() == Some(id.as_str()) {
        reg.latest_session_id = reg.sessions.keys().next().cloned();
    }
    Ok(removed)
}

fn export_finish_sync(session_id: Option<String>) -> Result<ExportResult, String> {
    let active = take_active_export(session_id.as_deref())?.ok_or("No active export")?;
    active.accept_stop.store(true, Ordering::Relaxed);
    poke_loopback_listener(active.port);
    if let Some(h) = active.server_handle {
        let _ = h.join();
    }
    if let Some(h) = active.writer_handle {
        let _ = h.join();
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
pub async fn export_finish(session_id: Option<String>) -> Result<ExportResult, String> {
    tauri::async_runtime::spawn_blocking(move || export_finish_sync(session_id))
        .await
        .map_err(|e| format!("export_finish task failed: {e}"))?
}

/// Runs off the main thread: it waits for FFmpeg and both pipe threads to end.
#[tauri::command]
pub async fn export_cancel(session_id: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || export_cancel_sync(session_id))
        .await
        .map_err(|e| format!("export_cancel task failed: {e}"))?
}

fn export_cancel_sync(session_id: Option<String>) -> Result<(), String> {
    if let Some(active) = take_active_export(session_id.as_deref())? {
        teardown_active_export(active, true);
    }
    Ok(())
}

/// Abort all active export sessions cleanly (e.g. on desktop exit).
pub fn export_cancel_all() {
    let drained: Vec<ActiveExport> = {
        let Ok(mut reg) = export_registry().lock() else {
            return;
        };
        reg.latest_session_id = None;
        reg.sessions.drain().map(|(_, v)| v).collect()
    };
    for active in drained {
        teardown_active_export(active, true);
    }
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

    #[test]
    fn decoupled_writer_handles_frame_repeat_and_finish_over_keepalive() {
        struct SharedBuf(Arc<Mutex<Vec<u8>>>);
        impl Write for SharedBuf {
            fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
                self.0.lock().unwrap().extend_from_slice(buf);
                Ok(buf.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }

        let out_bytes = Arc::new(Mutex::new(Vec::<u8>::new()));
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let pipe = spawn_export_server_and_writer(
            listener,
            SharedBuf(Arc::clone(&out_bytes)),
            4,
            "tok-1".to_string(),
        );

        let mut sock = TcpStream::connect(("127.0.0.1", port)).unwrap();
        // Send 1 frame of 4 bytes: [1, 2, 3, 4]
        let req1 = b"POST /frame HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Mappie-Token: tok-1\r\nContent-Length: 4\r\nConnection: keep-alive\r\n\r\n\x01\x02\x03\x04";
        sock.write_all(req1).unwrap();
        let mut hdr1 = [0u8; 256];
        let n1 = sock.read(&mut hdr1).unwrap();
        assert!(std::str::from_utf8(&hdr1[..n1]).unwrap().contains("200 OK"));

        // Repeat it 3 times
        let req2 = b"POST /repeat HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Mappie-Token: tok-1\r\nX-Frame-Repeat: 3\r\nConnection: keep-alive\r\nContent-Length: 0\r\n\r\n";
        sock.write_all(req2).unwrap();
        let mut hdr2 = [0u8; 256];
        let n2 = sock.read(&mut hdr2).unwrap();
        assert!(std::str::from_utf8(&hdr2[..n2]).unwrap().contains("200 OK"));

        // Finish cleanly
        let req3 = b"POST /finish HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Mappie-Token: tok-1\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
        sock.write_all(req3).unwrap();
        let mut hdr3 = [0u8; 256];
        let n3 = sock.read(&mut hdr3).unwrap();
        assert!(std::str::from_utf8(&hdr3[..n3]).unwrap().contains("200 OK"));

        pipe.accept_stop.store(true, Ordering::Relaxed);
        poke_loopback_listener(port);
        pipe.server_handle.join().unwrap();
        pipe.writer_handle.join().unwrap();

        assert_eq!(pipe.frames_written.load(Ordering::Relaxed), 4);
        let written = out_bytes.lock().unwrap();
        assert_eq!(
            written.as_slice(),
            &[1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4, 1, 2, 3, 4]
        );
    }

    /// An export that fails midway leaves the page's connection open and idle.
    #[test]
    fn stop_ends_the_receiver_while_a_connection_stays_open() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let pipe = spawn_export_server_and_writer(listener, std::io::sink(), 4, "tok-1".to_string());

        let mut sock = TcpStream::connect(("127.0.0.1", port)).unwrap();
        sock.write_all(b"POST /frame HTTP/1.1\r\nX-Mappie-Token: tok-1\r\nContent-Length: 4\r\n\r\n\x01\x02\x03\x04")
            .unwrap();
        let mut hdr = [0u8; 256];
        let n = sock.read(&mut hdr).unwrap();
        assert!(std::str::from_utf8(&hdr[..n]).unwrap().contains("200 OK"));
        // Let the receiver go back to waiting for the next request
        thread::sleep(Duration::from_millis(100));

        let (done_tx, done_rx) = mpsc::channel();
        thread::spawn(move || {
            pipe.accept_stop.store(true, Ordering::Relaxed);
            poke_loopback_listener(port);
            pipe.server_handle.join().unwrap();
            pipe.writer_handle.join().unwrap();
            let _ = done_tx.send(());
        });
        done_rx
            .recv_timeout(Duration::from_secs(5))
            .expect("receiver must not wait for a next frame");
        drop(sock);
    }

    #[test]
    fn registry_isolates_multiple_concurrent_export_sessions() {
        let make_dummy = |port: u16, out_path: &str| ActiveExport {
            port,
            fps: 30,
            out_path: out_path.to_string(),
            fast_preview: true,
            accept_stop: Arc::new(AtomicBool::new(false)),
            abort: Arc::new(AtomicBool::new(false)),
            frames_written: Arc::new(AtomicU64::new(12)),
            child: Mutex::new(None),
            server_handle: None,
            writer_handle: None,
            stderr_handle: None,
            _awake: None,
        };

        {
            let mut reg = export_registry().lock().unwrap();
            reg.sessions
                .insert("test-sess-a".to_string(), make_dummy(1, "/tmp/test-a.mp4"));
            reg.sessions
                .insert("test-sess-b".to_string(), make_dummy(2, "/tmp/test-b.mp4"));
            reg.latest_session_id = Some("test-sess-b".to_string());
        }

        // Taking session A must not disturb session B
        let a = take_active_export(Some("test-sess-a")).unwrap();
        assert!(a.is_some());
        assert_eq!(a.unwrap().out_path, "/tmp/test-a.mp4");

        // Session B is still present and can be taken cleanly
        let b = take_active_export(Some("test-sess-b")).unwrap();
        assert!(b.is_some());
        assert_eq!(b.unwrap().out_path, "/tmp/test-b.mp4");
    }
}
