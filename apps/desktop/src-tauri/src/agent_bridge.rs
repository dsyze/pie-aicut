use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, ErrorKind, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

mod mcp_output;

pub const API_CONTRACT_MD: &str = include_str!("../../../../docs/AGENT_API_CONTRACT.md");
const AGENT_RANGES_MD: &str = include_str!("../../../../docs/AGENT_NUMERIC_RANGES.md");

fn contract_section(name: &str) -> Option<String> {
    match name {
        "" => Some(API_CONTRACT_MD.to_owned()),
        "ranges" => Some(AGENT_RANGES_MD.to_owned()),
        _ => {
            let blocks: Vec<_> = API_CONTRACT_MD
                .split("<!-- section:")
                .skip(1)
                .filter_map(|block| block.split_once(" -->"))
                .filter_map(|(key, text)| (key == name).then_some(text.trim()))
                .collect();
            (!blocks.is_empty()).then(|| blocks.join("\n\n") + "\n")
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeInfo {
    pub running: bool,
    pub port: u16,
    pub url: String,
    pub mcp_url: String,
    pub discovery_path: String,
    pub contract_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeRequestEvent {
    pub request_id: String,
    pub command: String,
    pub params: Value,
}

#[derive(Debug, Clone)]
pub struct BridgeReply {
    pub ok: bool,
    pub data: Value,
    pub error: Option<String>,
}

pub struct HttpOut {
    pub status_code: u16,
    pub status_text: &'static str,
    pub content_type: &'static str,
    pub body: Vec<u8>,
}

static BRIDGE_INFO: Mutex<Option<BridgeInfo>> = Mutex::new(None);
static NEXT_REQ_ID: AtomicU64 = AtomicU64::new(1);

fn pending_map() -> &'static Mutex<HashMap<String, mpsc::Sender<BridgeReply>>> {
    static MAP: OnceLock<Mutex<HashMap<String, mpsc::Sender<BridgeReply>>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

fn bridge_home_dir() -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    home.join(".pie-aicut")
}

fn discovery_file_path() -> PathBuf {
    bridge_home_dir().join("bridge.json")
}

/// Start the embedded local HTTP + MCP bridge on 127.0.0.1:17420 (or fallback free port).
pub fn start_agent_bridge<R: tauri::Runtime>(app: AppHandle<R>) {
    if let Ok(guard) = BRIDGE_INFO.lock() {
        if guard.is_some() {
            return;
        }
    }

    let listener = TcpListener::bind("127.0.0.1:17420")
        .or_else(|_| TcpListener::bind("127.0.0.1:0"));
    let Ok(listener) = listener else {
        eprintln!("[agent_bridge] Failed to bind local loopback port");
        return;
    };

    let port = listener.local_addr().map(|a| a.port()).unwrap_or(17420);
    let url = format!("http://127.0.0.1:{port}");
    let mcp_url = format!("{url}/mcp");
    let contract_url = format!("{url}/api/contract");
    let disc_path = discovery_file_path();

    let info = BridgeInfo {
        running: true,
        port,
        url: url.clone(),
        mcp_url: mcp_url.clone(),
        discovery_path: disc_path.to_string_lossy().to_string(),
        contract_url: contract_url.clone(),
    };

    if let Some(parent) = disc_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let disc_payload = json!({
        "running": true,
        "port": port,
        "url": url,
        "mcpUrl": mcp_url,
        "contractUrl": contract_url,
        "restEndpoints": [
            "GET /api/contract",
            "GET /api/health",
            "POST /api/project/create",
            "POST /api/project/open",
            "GET /api/review/notes?status=open",
            "GET /api/project/context?t=241.6",
            "GET /api/frame?t=241.6&noteId=r-001&format=png",
            "GET /api/strip?start=235&end=255&count=4&format=png",
            "POST /api/project/patch",
            "POST /api/review/notes/{id}/resolve",
            "GET /api/qc",
            "GET /api/project/v2",
            "GET /api/assets?kind=&source=&q=",
            "GET /api/assets/trust",
            "POST /api/assets/install",
            "POST /api/assets/local",
            "GET /api/icons?q=&category=&style=&limit=15",
            "GET /api/sfx?q=&category=&limit=15",
            "GET /api/media/probe?path=",
            "GET /api/media/silences?path=",
            "POST /api/media/transcribe",
            "POST /api/media/proxy",
            "POST /api/media/visual-index",
            "POST /api/media/analyze-talking-head",
            "GET /api/tts/voices",
            "GET /api/tts/pronunciations?scope=merged|global|project",
            "POST /api/tts/pronunciations",
            "POST /api/media/synthesize",
            "GET /api/media/file?path=",
            "POST /api/export/video",
            "GET /api/export/status?jobId=",
            "POST /api/export/cancel",
            "GET /api/export/jobs",
            "POST /api/export/retry",
            "GET /api/tasks",
            "GET /api/tasks/status?jobId=",
            "POST /api/tasks/cancel",
            "POST /api/tasks/retry",
            "GET /api/tasks/config",
            "POST /api/tasks/config",
            "POST /api/recordings/handoff",
            "POST /api/recordings/import",
            "GET /api/plugins/tools",
            "POST /api/plugins/:pluginId/tools/:toolName",
            "POST /mcp"
        ],
        "pid": std::process::id()
    });
    let _ = fs::write(
        &disc_path,
        serde_json::to_string_pretty(&disc_payload).unwrap_or_default(),
    );

    if let Ok(mut guard) = BRIDGE_INFO.lock() {
        *guard = Some(info);
    }

    thread::spawn(move || {
        for stream_res in listener.incoming() {
            let Ok(stream) = stream_res else { break };
            let app_clone = app.clone();
            let app_for_plugins = app.clone();
            thread::spawn(move || {
                serve_connection_with_plugins(
                    stream,
                    move |command, params| dispatch_to_frontend(&app_clone, command, params),
                    || crate::plugins::list_exposed_agent_tools_in(&crate::assets::pie_home_dir()),
                    move |target, explicit_tool, args| {
                        crate::plugins::invoke_plugin_agent_tool_in(
                            Some(app_for_plugins.clone()),
                            &crate::assets::pie_home_dir(),
                            target,
                            explicit_tool,
                            args,
                        )
                    },
                );
            });
        }
    });
}

fn dispatch_to_frontend<R: tauri::Runtime>(
    app: &AppHandle<R>,
    command: &str,
    params: Value,
) -> BridgeReply {
    let seq = NEXT_REQ_ID.fetch_add(1, Ordering::Relaxed);
    let req_id = format!("bridge-{}-{seq}", std::process::id());
    let (tx, rx) = mpsc::channel::<BridgeReply>();

    if let Ok(mut map) = pending_map().lock() {
        map.insert(req_id.clone(), tx);
    } else {
        return BridgeReply {
            ok: false,
            data: Value::Null,
            error: Some("Pending bridge mutex poisoned".into()),
        };
    }

    let evt = BridgeRequestEvent {
        request_id: req_id.clone(),
        command: command.to_string(),
        params,
    };

    if let Err(err) = app.emit("mappie://bridge-request", evt) {
        if let Ok(mut map) = pending_map().lock() {
            map.remove(&req_id);
        }
        return BridgeReply {
            ok: false,
            data: Value::Null,
            error: Some(format!("Failed to emit bridge event to UI: {err}")),
        };
    }

    let timeout_secs = match command {
        "project_export_video" => 900,
        "media_index_visual" | "media_analyze_talking_head" => 600,
        "media_transcribe" | "media_synthesize_voice" => 300,
        "media_ensure_proxy" => 180,
        "render_preview_clip" => 120,
        "media_detect_silences" | "media_analyze_beats" => 60,
        "render_strip"
        | "render_frame_at"
        | "layout_dump"
        | "project_apply_patch"
        | "project_create"
        | "project_open_file"
        | "render_audio_clip"
        | "tts_list_voices" => 45,
        _ => 15,
    };

    match rx.recv_timeout(Duration::from_secs(timeout_secs)) {
        Ok(reply) => reply,
        Err(_) => {
            if let Ok(mut map) = pending_map().lock() {
                map.remove(&req_id);
            }
            BridgeReply {
                ok: false,
                data: Value::Null,
                error: Some("Timed out waiting for Studio frontend response".into()),
            }
        }
    }
}

#[tauri::command]
pub fn get_bridge_info() -> Option<BridgeInfo> {
    BRIDGE_INFO.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub fn agent_bridge_respond(
    request_id: String,
    ok: bool,
    data: Value,
    error: Option<String>,
) -> Result<(), String> {
    let sender = {
        let mut map = pending_map()
            .lock()
            .map_err(|_| "Pending bridge mutex poisoned".to_string())?;
        map.remove(&request_id)
    };
    if let Some(tx) = sender {
        let _ = tx.send(BridgeReply { ok, data, error });
    }
    Ok(())
}

#[allow(dead_code)]
pub fn serve_connection<F>(stream: TcpStream, dispatch: F)
where
    F: Fn(&str, Value) -> BridgeReply,
{
    serve_connection_with_plugins(
        stream,
        dispatch,
        Vec::new,
        |_, _, _| Err("Plugin dynamic tools unavailable in standalone test mode".into()),
    );
}

pub fn serve_connection_with_plugins<F, L, I>(
    mut stream: TcpStream,
    dispatch: F,
    list_plugin_tools: L,
    invoke_plugin_tool: I,
) where
    F: Fn(&str, Value) -> BridgeReply,
    L: Fn() -> Vec<crate::plugins::PluginAgentTool>,
    I: Fn(&str, Option<&str>, Value) -> Result<Value, String>,
{
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let Ok(cloned) = stream.try_clone() else { return };
    let mut reader = BufReader::new(cloned);

    let mut request_line = String::new();
    if reader.read_line(&mut request_line).unwrap_or(0) == 0 {
        return;
    }
    let req_trimmed = request_line.trim_end_matches(&['\r', '\n'][..]);
    let mut parts = req_trimmed.split_whitespace();
    let method = parts.next().unwrap_or("GET");
    let path_and_query = parts.next().unwrap_or("/");

    let mut content_len: usize = 0;
    let mut range_header: Option<String> = None;
    let mut structured_mcp = true;
    let mut line = String::new();
    while reader.read_line(&mut line).unwrap_or(0) > 0 {
        let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.trim().eq_ignore_ascii_case("content-length") {
                content_len = v.trim().parse().unwrap_or(0);
            } else if k.trim().eq_ignore_ascii_case("range") {
                range_header = Some(v.trim().to_string());
            } else if k.trim().eq_ignore_ascii_case("mcp-protocol-version") {
                structured_mcp = !matches!(v.trim(), "2024-11-05" | "2025-03-26");
            }
        }
        line.clear();
    }

    let (req_path, req_query) = path_and_query
        .split_once('?')
        .unwrap_or((path_and_query, ""));
    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("HEAD"))
        && req_path == "/api/media/file"
    {
        serve_media_file(&mut stream, method, req_query, range_header.as_deref());
        let _ = stream.shutdown(std::net::Shutdown::Write);
        return;
    }

    let mut body = vec![0u8; content_len.min(16 * 1024 * 1024)];
    if !body.is_empty() && reader.read_exact(&mut body).is_err() {
        let _ = write_http_response(
            &mut stream,
            json_out(400, "Bad Request", json!({ "ok": false, "error": "Incomplete body" })),
        );
        let _ = stream.shutdown(std::net::Shutdown::Write);
        return;
    }

    let out = handle_http_request_with_plugins(
        method,
        path_and_query,
        &body,
        &dispatch,
        &list_plugin_tools,
        &invoke_plugin_tool,
        structured_mcp,
    );
    let _ = write_http_response(&mut stream, out);
    let _ = stream.shutdown(std::net::Shutdown::Write);
}

fn write_http_response(stream: &mut TcpStream, out: HttpOut) -> std::io::Result<()> {
    let header = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type, Authorization, MCP-Protocol-Version\r\nConnection: close\r\n\r\n",
        out.status_code,
        out.status_text,
        out.content_type,
        out.body.len()
    );
    stream.write_all(header.as_bytes())?;
    stream.write_all(&out.body)?;
    stream.flush()
}

fn json_out(status_code: u16, status_text: &'static str, value: Value) -> HttpOut {
    HttpOut {
        status_code,
        status_text,
        content_type: "application/json; charset=utf-8",
        body: serde_json::to_vec(&value).unwrap_or_else(|_| b"{}".to_vec()),
    }
}

fn media_mime_for_path(path: &Path) -> Option<&'static str> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())?
        .to_ascii_lowercase();
    match ext.as_str() {
        "mp4" | "m4v" => Some("video/mp4"),
        "mov" => Some("video/quicktime"),
        "webm" => Some("video/webm"),
        "mkv" => Some("video/x-matroska"),
        "avi" => Some("video/x-msvideo"),
        "mp3" => Some("audio/mpeg"),
        "wav" => Some("audio/wav"),
        "m4a" | "aac" => Some("audio/mp4"),
        "flac" => Some("audio/flac"),
        "ogg" => Some("audio/ogg"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        "avif" => Some("image/avif"),
        "glb" => Some("model/gltf-binary"),
        "gltf" => Some("model/gltf+json"),
        "bin" | "hdr" => Some("application/octet-stream"),
        "mjs" | "js" => Some("application/javascript; charset=utf-8"),
        "jsonl" => Some("application/x-ndjson; charset=utf-8"),
        _ => None,
    }
}

fn parse_byte_range(header: &str, total_len: u64) -> Result<(u64, u64), ()> {
    if total_len == 0 {
        return Err(());
    }
    let trimmed = header.trim();
    if trimmed.len() < 6 || !trimmed[..6].eq_ignore_ascii_case("bytes=") {
        return Err(());
    }
    let spec = trimmed[6..].split(',').next().unwrap_or("").trim();
    let (start_s, end_s) = spec.split_once('-').ok_or(())?;
    let start_t = start_s.trim();
    let end_t = end_s.trim();
    if start_t.is_empty() {
        if end_t.is_empty() {
            return Err(());
        }
        let suffix: u64 = end_t.parse().map_err(|_| ())?;
        if suffix == 0 {
            return Err(());
        }
        let start = total_len.saturating_sub(suffix);
        return Ok((start, total_len - 1));
    }
    let start: u64 = start_t.parse().map_err(|_| ())?;
    if start >= total_len {
        return Err(());
    }
    let end = if end_t.is_empty() {
        total_len - 1
    } else {
        end_t.parse::<u64>().map_err(|_| ())?.min(total_len - 1)
    };
    if end < start {
        return Err(());
    }
    Ok((start, end))
}

fn is_benign_stream_err(err: &std::io::Error) -> bool {
    matches!(
        err.kind(),
        ErrorKind::BrokenPipe | ErrorKind::ConnectionReset | ErrorKind::ConnectionAborted
    )
}

fn serve_media_file(
    stream: &mut TcpStream,
    method: &str,
    query_str: &str,
    range_header: Option<&str>,
) {
    let q = parse_query(query_str);
    let raw_path = q.get("path").map(|s| s.trim()).unwrap_or("");
    if raw_path.is_empty() {
        let _ = write_http_response(
            stream,
            json_out(400, "Bad Request", json!({ "ok": false, "error": "Missing path parameter" })),
        );
        return;
    }

    let resolved_owned = crate::assets::resolve_asset_uri_to_disk_path(raw_path)
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| raw_path.to_string());
    let file_path = Path::new(&resolved_owned);
    let Some(mime) = media_mime_for_path(file_path) else {
        let _ = write_http_response(
            stream,
            json_out(
                403,
                "Forbidden",
                json!({ "ok": false, "error": "Only media file extensions are allowed on /api/media/file" }),
            ),
        );
        return;
    };

    if !file_path.is_file() {
        let _ = write_http_response(
            stream,
            json_out(
                404,
                "Not Found",
                json!({ "ok": false, "error": format!("Media file not found: {raw_path}") }),
            ),
        );
        return;
    }

    let mut file = match File::open(file_path) {
        Ok(f) => f,
        Err(err) => {
            let _ = write_http_response(
                stream,
                json_out(500, "Internal Server Error", json!({ "ok": false, "error": err.to_string() })),
            );
            return;
        }
    };
    let total_len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let is_head = method.eq_ignore_ascii_case("HEAD");

    if let Some(rh) = range_header {
        match parse_byte_range(rh, total_len) {
            Ok((start, end)) => {
                let len = end - start + 1;
                let header = format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Type: {mime}\r\nContent-Length: {len}\r\nContent-Range: bytes {start}-{end}/{total_len}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
                );
                if stream.write_all(header.as_bytes()).is_err() {
                    return;
                }
                if !is_head {
                    if file.seek(SeekFrom::Start(start)).is_ok() {
                        let mut limited = file.take(len);
                        if let Err(e) = std::io::copy(&mut limited, stream) {
                            if !is_benign_stream_err(&e) {
                                eprintln!("[agent_bridge] media range stream error: {e}");
                            }
                        }
                    }
                }
                let _ = stream.flush();
                return;
            }
            Err(()) => {
                let header = format!(
                    "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{total_len}\r\nContent-Length: 0\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length\r\nConnection: close\r\n\r\n"
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.flush();
                return;
            }
        }
    }

    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {total_len}\r\nAccept-Ranges: bytes\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Expose-Headers: Content-Range, Accept-Ranges, Content-Length\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(header.as_bytes()).is_err() {
        return;
    }
    if !is_head {
        if let Err(e) = std::io::copy(&mut file, stream) {
            if !is_benign_stream_err(&e) {
                eprintln!("[agent_bridge] media stream error: {e}");
            }
        }
    }
    let _ = stream.flush();
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(percent_decode(k), percent_decode(v));
    }
    map
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() * 3) / 4);
    let mut val: u32 = 0;
    let mut valb: i32 = -8;
    for &b in input.as_bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            break;
        }
        let d = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(format!("Invalid base64 byte: {b}")),
        };
        val = (val << 6) | d;
        valb += 6;
        if valb >= 0 {
            out.push(((val >> valb) & 0xFF) as u8);
            valb -= 8;
        }
    }
    Ok(out)
}

pub fn mcp_tools_schema() -> Value {
    let mut tools = json!([
        {
            "name": "studio_health",
            "description": "Inspect Pie AICut live state, active project, aspect ratio, open review note count, label collision count, and runtime environment diagnostics (FFmpeg/FFprobe paths, encoders, render backend, and built-in localAi readiness for Qwen2.5-VL visual indexing, whisper.cpp ASR, and Kokoro TTS with recommended MCP tools). Pass refresh=true after installing FFmpeg to re-probe without restarting Pie AICut.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "refresh": {
                        "type": "boolean",
                        "description": "Force a fresh environment re-probe (clears cached FFmpeg/FFprobe paths and refreshes UI encoder status)."
                    }
                }
            }
        },
        {
            "name": "review_list_notes",
            "description": "List director review notes written on the timeline, including timestamps, caption context, normalized canvas regionBox, and status. Optionally pass projectPath to inspect an external .mappie.json without switching Studio.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": { "type": "string", "enum": ["open", "resolved", "approved", "all"], "default": "open" },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path to inspect without switching the active Studio project." }
                }
            }
        },
        {
            "name": "project_get_context",
            "description": "Get compact JSON context (scene config, camera keyframes, visible places, active routes, factions) around a given timeSec or sceneId. Optionally pass projectPath to inspect an external .mappie.json in parallel.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "timeSec": { "type": "number" },
                    "sceneId": { "type": "string" },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path to inspect without switching the active Studio project." }
                }
            }
        },
        {
            "name": "render_frame_at",
            "description": "L1 single-frame visual inspection: render the real WebGPU frame at timeSec as PNG. Supports output='inline' (MCP image block) or output='path', and optional projectPath (rendered off-screen in a dedicated worker without switching Studio or blocking exports).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "timeSec": { "type": "number" },
                    "noteId": { "type": "string" },
                    "aspect": { "type": "string", "enum": ["16:9", "9:16"] },
                    "width": { "type": "integer", "default": 1280 },
                    "output": { "type": "string", "enum": ["inline", "path"], "default": "inline" },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path to render off-screen in parallel." }
                },
                "required": ["timeSec"]
            }
        },
        {
            "name": "render_strip",
            "description": "L2 multi-frame temporal contact sheet PNG across [startSec, endSec] (up to 12 frames) for image-only Agents to inspect pacing and transitions. Supports output='inline' or output='path', and optional projectPath for parallel off-screen inspection.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "startSec": { "type": "number" },
                    "endSec": { "type": "number" },
                    "count": { "type": "integer", "default": 4 },
                    "aspect": { "type": "string", "enum": ["16:9", "9:16"] },
                    "output": { "type": "string", "enum": ["inline", "path"], "default": "inline" },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path to render off-screen in parallel." }
                },
                "required": ["startSec", "endSec"]
            }
        },
        {
            "name": "project_apply_patch",
            "description": "Apply atomic edits to the active project (or any external projectPath without switching Studio) and add live edits to the Undo stack. Use upsert_video_clip with clip.speedRamp to set speed keys, or speed_ramp_beats with sceneId and clipId to generate keys from audio.beatGrid. Set dryRun=true to validate without committing.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "ops": { "type": "array", "items": { "type": "object", "properties": {
                        "op": { "type": "string", "examples": ["upsert_video_clip", "split_video_clip", "speed_ramp_beats", "upsert_scene3d_clip", "delete_scene3d_clip", "set_portrait_layout"] },
                        "layout": { "type": ["object", "null"], "description": "For set_portrait_layout, replace portraitLayout. Use {} to embed the shared landscape frame in portrait, null to remove. Optional fields include title, label, sceneLabels, captionSize, captionY, contentY and background." }
                    }, "required": ["op"] } },
                    "summary": { "type": "string" },
                    "dryRun": { "type": "boolean", "description": "When true, validate and simulate ops without mutating or committing the live project." },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path to patch atomically in parallel without switching the open Studio project." }
                },
                "required": ["ops"]
            }
        },
        {
            "name": "review_mark_resolved",
            "description": "Mark a director review note as resolved (green flag waiting for human approval) and attach agentReply.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "noteId": { "type": "string" },
                    "reply": { "type": "string" },
                    "status": { "type": "string", "enum": ["open", "resolved", "approved"], "default": "resolved" },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path." }
                },
                "required": ["noteId", "reply"]
            }
        },
        {
            "name": "qc_check",
            "description": "Run deterministic collision detection and historical narration polyphone pre-flight scan.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "timeSec": { "type": "number" },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path." }
                }
            }
        },
        {
            "name": "project_export_v2",
            "description": "Upcast the live project (or external projectPath) to multi-track Schema v2 and resolve all DAG semantic timing anchors (afterClip / captionKeyword).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path." }
                }
            }
        },
        {
            "name": "assets_list",
            "description": "List installed and available official, local, and community assets (transitions, effects, motion packs, geopacks, templates, media, themes, fonts) with their asset:// URIs and paramsSchema.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": { "type": "string", "enum": ["template", "geopack", "motion", "transition", "effect", "media", "theme", "font", "textStyle", "bgm", "sfx"] },
                    "source": { "type": "string", "enum": ["official", "local", "community"] },
                    "query": { "type": "string" },
                    "q": { "type": "string", "description": "Alias of query" }
                }
            }
        },
        {
            "name": "assets_install",
            "description": "Install an official or community asset into the local Pie AICut asset store (~/.pie-aicut/assets/) with optional SHA-256 verification.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "source": { "type": "string", "enum": ["official", "community"], "default": "community" },
                    "namespace": { "type": "string" },
                    "manifest": { "type": "object" },
                    "downloadUrl": { "type": "string" },
                    "sha256": { "type": "string" }
                },
                "required": ["manifest"]
            }
        },
        {
            "name": "assets_create_local",
            "description": "Create or update a reusable local authored asset in ~/.pie-aicut/assets/local/<id>/ so it can be referenced via asset://local/<id> (supports kind='motion' with entry 'motion-spec.json' [Track A1 declarative], 'template.svg' [Track A2 frame-driven SVG], or 'card.mjs' [Track B trustLevel='community-code', requires Studio user SHA-256 approval]).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "manifest": { "type": "object" },
                    "files": { "type": "array", "items": { "type": "object" } }
                },
                "required": ["manifest"]
            }
        },
        {
            "name": "icons_search",
            "description": "Search the built-in 1,641-icon SVG vector catalog (Lucide stroke ISC + CC0 solid badges) by English or Chinese keywords, category, and style. Always search here before using an icon ID in motion cards (`icon`) or standalone `iconStickers` instead of hand-writing SVG paths.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "q": { "type": "string", "description": "English or Chinese keywords (e.g. 'cpu', '芯片', 'trending', '战争', 'arrow')" },
                    "category": { "type": "string", "enum": ["tech", "finance", "science", "history", "media", "people", "arrows", "shapes", "general"] },
                    "style": { "type": "string", "enum": ["all", "stroke", "fill"], "default": "all" },
                    "limit": { "type": "number", "minimum": 1, "maximum": 50, "default": 15 }
                }
            }
        },
        {
            "name": "sfx_search",
            "description": "Search both the built-in 85 deterministic DSP sound effects (CC0-1.0) and user-imported local custom SFX (`asset://local/...`) by English or Chinese keywords, category, and source. Use the returned SFX ID on motion cards (`sfx`), icon stickers (`sfx`), transitions (`transitionOut.sfx`), or timeline `upsert_sfx_event` (supports caption keyword alignment!). Built-in SFX are loudness-normalized (-12 LUFS short-term) and auto-rotate 3 variants on repeated use; pin one with event `variant` (1..3).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "q": { "type": "string", "description": "English or Chinese keywords (e.g. '转场', '弹出', '故障', '敲黑板', '拔剑', '掌声', 'whoosh', 'glitch', 'drum')" },
                    "category": { "type": "string", "enum": ["transition", "ui", "accent", "documentary", "data", "glitch", "comedy", "foley"] },
                    "source": { "type": "string", "enum": ["all", "builtin-dsp", "local-file"], "description": "Filter by built-in DSP presets or user-imported local audio SFX (default 'all')" },
                    "limit": { "type": "number", "minimum": 1, "maximum": 200, "default": 15 }
                }
            }
        },
        {
            "name": "media_probe",
            "description": "Probe a local MP4/MOV/audio/image file via ffprobe to inspect durationSec, display width/height, fps, codecs, rotation, and whether an audio stream is present before cutting or inserting `videoClips`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Absolute path or path relative to the active project directory" }
                },
                "required": ["path"]
            }
        },
        {
            "name": "media_detect_silences",
            "description": "Fast silence/breath-gap scanner for long talking-head MP4/MOV/audio recordings. Returns both `silences` and ready-to-keep `speechSegments` plus trimRatio.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local MP4/MOV/audio path" },
                    "thresholdDb": { "type": "number", "default": -38.0 },
                    "minSilenceSec": { "type": "number", "default": 0.45 },
                    "keepPaddingSec": { "type": "number", "default": 0.10 }
                },
                "required": ["path"]
            }
        },
        {
            "name": "media_analyze_beats",
            "description": "Detect the music beat grid (BPM, beat & 4/4 downbeat timestamps, per-beat strength) of a local BGM/audio/video file or installed `asset://official/bgm-...` track with a local spectral-flux + dynamic-programming beat tracker. Pass `apply=true` to store it as `project.audio.beatGrid` (looped to the project length when the BGM loops) so cards, SFX, effects and kinetic-type words can use `{ \"beat\": n }` time anchors; then use the `kinetic_sequence` patch op to lay out a beat-synced fast-cut word sequence.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local audio/video path or asset:// URI. Omit to analyse the project BGM (`audio.bgm.file`)." },
                    "minBpm": { "type": "number", "default": 70 },
                    "maxBpm": { "type": "number", "default": 190 },
                    "apply": { "type": "boolean", "default": false, "description": "Write the grid into project.audio.beatGrid (undoable)" },
                    "offsetSec": { "type": "number", "default": 0, "description": "Timeline position where the analysed audio starts (BGM = 0)" },
                    "loop": { "type": "boolean", "description": "Repeat the grid every track duration up to the project length (default: project BGM loop flag)" }
                }
            }
        },
        {
            "name": "media_transcribe",
            "description": "Transcribe a long talking-head MP4/audio (or parse a sibling/explicit .srt/.vtt/.whisper.json) with disk caching and built-in acoustic energy-curve silence snapping (corrects 0.3-2s ASR boundary drift so NG cuts land in true silence).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local MP4/MOV/audio path" },
                    "subtitlePath": { "type": "string", "description": "Optional explicit .srt/.vtt/.json transcript path" },
                    "language": { "type": "string", "description": "Language code e.g. 'zh', 'en', or 'auto'" },
                    "model": { "type": "string", "description": "Local Whisper model size e.g. 'base', 'small', 'medium', 'large-v3'", "default": "base" },
                    "prompt": { "type": "string", "description": "Initial ASR context. Overrides the default whisper.cpp Chinese prompt. Does not modify sidecar subtitles." },
                    "hotwords": { "type": "array", "items": { "type": "string" }, "description": "Domain terms appended to the ASR prompt in order." },
                    "forceTranscribe": { "type": "boolean", "default": false },
                    "snapToSilence": { "type": "boolean", "default": true, "description": "Snap drifted segment boundaries onto nearby true acoustic silence valleys using the audio RMS energy curve." },
                    "async": { "type": "boolean", "default": false, "description": "If true, enqueue into the background task queue and return { jobId, status } immediately; poll result via tasks_status." }
                },
                "required": ["path"]
            }
        },
        {
            "name": "media_index_visual",
            "description": "Scan a local raw MP4/MOV using smart 2x2 contact sheets (prioritizing long-silence midpoints so silent demos are never missed) and the built-in local Qwen2.5-VL llama-server (or custom OpenAI VLM) with disk cache, returning structured visual window tags and compactVisualScript.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local MP4/MOV video file path" },
                    "profile": {
                        "type": "string",
                        "enum": ["talking-head", "general"],
                        "default": "talking-head"
                    },
                    "windowSec": { "type": "number", "default": 24 },
                    "maxWindows": { "type": "integer", "default": 90 },
                    "force": { "type": "boolean", "default": false },
                    "async": { "type": "boolean", "default": false, "description": "If true, run in background task queue and return jobId immediately; poll progress/result via tasks_status." }
                },
                "required": ["path"]
            }
        },
        {
            "name": "media_analyze_talking_head",
            "description": "One-shot talking-head fusion pipeline: runs FFmpeg silence detection + local ASR transcript (whisper.cpp Metal -> faster-whisper -> sidecar) + local Qwen2.5-VL visual window index, outputting `fusedCompactTimeline` so an Agent can distinguish NG retakes (`ng-cut`) from silent screen/product demos (`silent-demo-keep`).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local MP4/MOV talking-head video path" },
                    "subtitlePath": { "type": "string", "description": "Optional explicit .srt/.vtt/.json transcript path" },
                    "language": { "type": "string", "description": "Language code e.g. 'zh', 'en', or 'auto'" },
                    "asrModel": { "type": "string", "description": "Optional whisper.cpp preset id or model size" },
                    "prompt": { "type": "string", "description": "Initial ASR context. Overrides the default whisper.cpp Chinese prompt. Does not modify sidecar subtitles." },
                    "hotwords": { "type": "array", "items": { "type": "string" }, "description": "Domain terms appended to the ASR prompt in order." },
                    "includeVisual": { "type": "boolean", "default": true },
                    "windowSec": { "type": "number", "default": 24 },
                    "maxWindows": { "type": "integer", "default": 90 },
                    "thresholdDb": { "type": "number", "default": -38 },
                    "minSilenceSec": { "type": "number", "default": 0.45 },
                    "force": { "type": "boolean", "default": false },
                    "async": { "type": "boolean", "default": false, "description": "If true, enqueue into the background task queue and return jobId immediately; poll via tasks_status." }
                },
                "required": ["path"]
            }
        },
        {
            "name": "tts_list_voices",
            "description": "List built-in Kokoro TTS voice presets (including speaker names parsed from installed model metadata), installed voiceover models, runtime readiness, and active voice configuration.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "media_synthesize_voice",
            "description": "Synthesize narration/voiceover WAV using built-in zero-Python Kokoro TTS (sherpa-onnx) or custom OpenAI /v1/audio/speech endpoint. Supports inline `{{display|spoken}}` pronunciation overrides and per-call `pronunciations` dictionary (auto-merged with project/global lexicons; values starting with `ipa:`/`lex:` compile into Kokoro tokens while captions keep the original display text). Returns { ok, path, durationSec, sampleRate, engine, modelId, voiceId, speed, chunkCount, captions, captionAlignment }.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "text": { "type": "string", "description": "Narration script to synthesize (required unless `segments` is provided; supports inline `{{display|spoken}}`)" },
                    "segments": { "type": "array", "items": { "type": "string" }, "description": "Optional pre-split subtitle sentences; each element is synthesized separately with `sentencePauseMs` gaps and yields sample-exact display `captions[]` timestamps" },
                    "outputPath": { "type": "string", "description": "Optional target WAV path (defaults to cached file inside ~/.pie-aicut/local-ai/tts-cache/)" },
                    "voiceId": { "type": "string", "description": "Voice preset id or speaker name e.g. 'zf_001', 'zm_010', 'af_maple'" },
                    "speed": { "type": "number", "description": "Speech speed multiplier (0.5 - 2.0, default: configured speed or 1.0)", "default": 1.0 },
                    "modelId": { "type": "string", "description": "Optional Kokoro model preset id e.g. 'kokoro-v1.1-zh-int8'" },
                    "returnBase64": { "type": "boolean", "default": false },
                    "returnCaptions": { "type": "boolean", "default": true, "description": "Whether to return aligned `captions[]` for `scene.voice.captions`" },
                    "captionMaxChars": { "type": "integer", "default": 26, "description": "Max characters per auto-split subtitle cue when using `text` (12..80)" },
                    "sentencePauseMs": { "type": "integer", "default": 220, "description": "Silence gap inserted between synthesized segments in milliseconds (0..1000)" },
                    "pronunciations": { "type": "object", "additionalProperties": { "type": "string" }, "description": "Optional term->spoken pronunciation map for this call (e.g. { \"Claude\": \"克劳德\" } or { \"Claude\": \"ipa:k l ˈ ɔ d\" })" },
                    "async": { "type": "boolean", "default": false, "description": "If true, run in background task queue and return jobId immediately; poll via tasks_status." }
                }
            }
        },
        {
            "name": "tts_pronunciations",
            "description": "Read or update TTS pronunciation dictionaries (`global` = ~/.pie-aicut/tts-pronunciations.json, `project` = project.audio.pronunciations, `merged` = read-only combined view). Values can be Chinese/English respellings ('克劳德') or Kokoro IPA phonemes prefixed with `ipa:` / `lex:`. Defaults to reading `merged` on action='get' and writing `global` on mutations unless scope='project' is passed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "action": { "type": "string", "enum": ["get", "set", "merge", "delete"], "default": "get" },
                    "scope": { "type": "string", "enum": ["global", "project", "merged"] },
                    "entries": { "type": "object", "additionalProperties": { "type": "string" } },
                    "keys": { "type": "array", "items": { "type": "string" } }
                }
            }
        },
        {
            "name": "media_ensure_proxy",
            "description": "Generate or reuse a cached 720p short-GOP (-g 15) preview proxy MP4 with audio so long 30-min footage scrubs smoothly across dozens of jump cuts while export still uses the master file.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Local master MP4/MOV path" },
                    "async": { "type": "boolean", "default": false, "description": "If true, enqueue proxy generation into the background task queue and return jobId immediately." }
                },
                "required": ["path"]
            }
        },
        {
            "name": "project_open_file",
            "description": "Open an external Agent-managed .mappie.json project file directly by disk path without copying project media into Pie AICut.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string" }
                },
                "required": ["path"]
            }
        },
        {
            "name": "project_create",
            "description": "Create a new valid .mappie.json project file on disk from an official template without overwriting the project currently open in Studio (unless openInStudio=true).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Target .mappie.json disk path inside the Agent working directory" },
                    "template": { "type": "string", "description": "Official template ID (default 'template-blank-studio')", "default": "template-blank-studio" },
                    "title": { "type": "string", "description": "Optional project title override" },
                    "locale": { "type": "string", "enum": ["zh", "en"], "description": "Language of the template copy (titles, cards, captions, narration). Defaults to the Studio UI language. template-history-documentary is Chinese-only." },
                    "id": { "type": "string", "description": "Optional project meta.id override" },
                    "aspect": { "type": "string", "enum": ["16:9", "9:16", "4:3", "3:4"] },
                    "fps": { "type": "integer", "description": "Optional frame rate (15..120)" },
                    "theme": { "type": "string", "description": "Optional theme ID or asset:// URI" },
                    "themeOverrides": { "type": "object", "description": "Optional ThemeTokens overrides (e.g. { cardScale: 1.2, accent: '#0071e3' })" },
                    "overwrite": { "type": "boolean", "default": false },
                    "openInStudio": { "type": "boolean", "default": false }
                },
                "required": ["path"]
            }
        },
        {
            "name": "layout_dump",
            "description": "L0 vision-free spatial layout inspection: returns exact pixel and normalized [0..1] bounding boxes of all motion cards, video layers, captions, and map labels, plus overlap IoU, edge-clipping warnings, and canvas occupancy ratio. Supports optional projectPath for parallel off-screen inspection.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "timeSec": { "type": "number" },
                    "aspect": { "type": "string", "enum": ["16:9", "9:16"] },
                    "width": { "type": "integer", "default": 1920 },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path to inspect off-screen in parallel." }
                },
                "required": ["timeSec"]
            }
        },
        {
            "name": "render_preview_clip",
            "description": "L3 native 4D video+audio inspection: renders a short lightweight H.264+AAC MP4 clip across [startSec, endSec] into an auto-pruned temp directory so video-native AI models can inspect motion pacing, transitions, and A/V sync. Runs in parallel with background exports and supports optional projectPath.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "startSec": { "type": "number" },
                    "endSec": { "type": "number" },
                    "fps": { "type": "integer", "default": 15 },
                    "width": { "type": "integer", "default": 960 },
                    "aspect": { "type": "string", "enum": ["16:9", "9:16"] },
                    "withAudio": { "type": "boolean", "default": true },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path to render off-screen in parallel." }
                },
                "required": ["startSec", "endSec"]
            }
        },
        {
            "name": "render_audio_clip",
            "description": "Native audio modality inspection: slices and mixes project voice & BGM tracks over [startSec, endSec] into an auto-pruned temp WAV file so audio-capable Agents can directly listen to pacing, pronunciation, and mix balance. Supports optional projectPath.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "startSec": { "type": "number" },
                    "endSec": { "type": "number" },
                    "sampleRate": { "type": "integer", "default": 24000 },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path." }
                },
                "required": ["startSec", "endSec"]
            }
        },
        {
            "name": "audio_qc_check",
            "description": "Source diagnostics and effective export mix balance before loudness normalization: analyzes voice/BGM tracks for RMS/peak dBFS, clipping, 1800Hz whistles, long silence gaps, caption-vs-voice sync drift, missing disk audio files, and polyphones. Supports optional projectPath.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "minBgmUnderVoiceDb": { "type": "number", "minimum": 0, "default": 12 },
                    "maxSfxOverVoiceDb": { "type": "number", "default": 0 },
                    "startSec": { "type": "number" },
                    "endSec": { "type": "number" },
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json path." }
                }
            }
        },
        {
            "name": "project_export_video",
            "description": "Queue a snapshot of the active or external project without switching Studio. Returns jobId, status and queuePosition for a single export or {jobs, errors} for dualAspect. Check each jobId with export_status or export_list_jobs. Set wait=true to wait for all requested jobs.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "projectPath": { "type": "string", "description": "Optional external .mappie.json disk path to export directly in the background without switching the open Studio project." },
                    "outputPath": { "type": "string", "description": "Optional absolute .mp4 output path. Defaults to <projectDir>/exports/<projectId>-<ts>.mp4 or ~/Videos/PieAICut/." },
                    "dualAspect": { "type": "boolean", "default": false, "description": "Export both aspects from one snapshot. Ignores aspect. Width and height describe the landscape output and are swapped for portrait. Output filenames use the outputPath stem plus -16x9.mp4 and -9x16.mp4." },
                    "aspect": { "type": "string", "enum": ["16:9", "9:16"] },
                    "width": { "type": "integer", "description": "Output width in pixels (320..3840, defaults to 1920 for 16:9 or 1080 for 9:16)." },
                    "height": { "type": "integer", "description": "Optional output height in pixels (derived from width and aspect if omitted)." },
                    "fps": { "type": "integer", "description": "Frames per second (10..60, defaults to project fps / 30)." },
                    "startSec": { "type": "number", "description": "Optional start timestamp in seconds (defaults to 0)." },
                    "endSec": { "type": "number", "description": "Optional end timestamp in seconds (defaults to full project duration)." },
                    "withAudio": { "type": "boolean", "default": true, "description": "Mix voice, ducked BGM, DSP SFX, and video audio with EBU R128 loudnorm." },
                    "alsoExportNoBgm": { "type": "boolean", "default": false, "description": "Also write a sibling -nobgm.mp4 track without BGM." },
                    "encoder": { "type": "string", "description": "Optional FFmpeg H.264 encoder override (e.g. h264_nvenc, libx264)." },
                    "quality": { "type": "string", "enum": ["fast", "balanced", "high"], "default": "balanced", "description": "Encoding speed/quality trade-off preset." },
                    "priority": { "type": "string", "enum": ["normal", "high"], "default": "normal", "description": "Queue priority ('high' jumps to front of queued exports)." },
                    "wait": { "type": "boolean", "default": false, "description": "If true (for short exports <= 60s), wait until this queued export finishes before returning." }
                }
            }
        },
        {
            "name": "export_status",
            "description": "Check live progress (status, queuePosition, renderedFrames/totalFrames, percent, etaSec, outputPath, bytes, integratedLufs, error) of an active, queued, or recent export job, or pass cancel=true to cancel it cleanly.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string", "description": "Job ID returned by project_export_video. Omit to query the latest export job." },
                    "cancel": { "type": "boolean", "default": false, "description": "Set true to cancel the queued or active export job." }
                }
            }
        },
        {
            "name": "export_list_jobs",
            "description": "List all export jobs in the background batch export queue (running, queued, done, failed, cancelled) along with queue summary and concurrency settings.",
            "inputSchema": {
                "type": "object",
                "properties": {}
            }
        },
        {
            "name": "export_retry_job",
            "description": "Re-enqueue a failed or cancelled export job by jobId.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string" }
                },
                "required": ["jobId"]
            }
        },
        {
            "name": "tasks_list",
            "description": "List all unified background tasks (batch video exports + async local AI/media jobs such as transcription, visual indexing, talking-head analysis, proxy transcoding, and voice synthesis) with live progress and concurrency config.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "kind": { "type": "string", "enum": ["all", "export", "transcribe", "visual-index", "talking-head", "video-proxy", "synthesize-voice"], "default": "all" }
                }
            }
        },
        {
            "name": "tasks_status",
            "description": "Query live progress or final structured result of any background task (export or async AI/media job) by jobId.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string", "description": "Task jobId returned by project_export_video or any async media_* call." }
                },
                "required": ["jobId"]
            }
        },
        {
            "name": "tasks_cancel",
            "description": "Cancel any queued or running background task (export or async AI/media job) by jobId.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string" }
                },
                "required": ["jobId"]
            }
        },
        {
            "name": "tasks_retry",
            "description": "Retry a failed or cancelled background task (export or async AI/media job) by jobId.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "jobId": { "type": "string" }
                },
                "required": ["jobId"]
            }
        },
        {
            "name": "tasks_config",
            "description": "Read or update background task concurrency limits (maxConcurrentExports: 1..3, maxConcurrentAi: 1..4). Raising concurrency immediately starts queued jobs.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "maxConcurrentExports": { "type": "integer", "minimum": 1, "maximum": 3 },
                    "maxConcurrentAi": { "type": "integer", "minimum": 1, "maximum": 4 }
                }
            }
        },
        {
            "name": "recording_import_bundle",
            "description": "Import a multi-track recording bundle produced by pie-recorder (bundle.json + events.jsonl + screen.mp4/camera.mp4/mic.m4a) into a zero-copy draft project with auto focus-zoom windows, keystroke badges, and review markers, returning structured telemetry summary for AI rough-cutting.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "bundlePath": { "type": "string", "description": "Path to bundle.json or its containing recording directory." },
                    "openInStudio": { "type": "boolean", "default": true, "description": "Open the generated draft project directly in Pie AICut Studio." },
                    "autoZoom": { "type": "boolean", "default": true, "description": "Auto-generate effect-focus-zoom intervals from mouse click clusters." },
                    "autoKeystrokeBadges": { "type": "boolean", "default": true, "description": "Auto-generate keystroke-badge cards from recorded hotkeys." },
                    "aspect": { "type": "string", "enum": ["16:9", "9:16"], "default": "16:9" }
                },
                "required": ["bundlePath"]
            }
        }
    ]);
    for tool in tools.as_array_mut().unwrap() {
        let schema = mcp_output::schema(tool["name"].as_str().unwrap());
        tool["outputSchema"] = schema;
    }
    tools
}

/// Handle unified background task / queue management tools & `async: true` AI jobs
/// directly in Rust without waiting on the Studio UI thread.
fn try_handle_backend_task_tool(tool_name: &str, args: &Value) -> Option<BridgeReply> {
    let mgr = crate::tasks::global_task_manager();
    match tool_name {
        "tasks_list" => {
            let payload = mgr.list_payload();
            let kind_filter = args
                .get("kind")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_ascii_lowercase())
                .unwrap_or_else(|| "all".to_string());
            let tasks: Vec<_> = if kind_filter == "all" || kind_filter.is_empty() {
                payload.tasks
            } else {
                payload
                    .tasks
                    .into_iter()
                    .filter(|t| {
                        let k = serde_json::to_value(t.kind)
                            .ok()
                            .and_then(|v| v.as_str().map(|s| s.to_string()))
                            .unwrap_or_default();
                        k == kind_filter
                    })
                    .collect()
            };
            Some(BridgeReply {
                ok: true,
                data: json!({
                    "tasks": tasks,
                    "summary": payload.summary,
                }),
                error: None,
            })
        }
        "export_list_jobs" => {
            let payload = mgr.list_payload();
            let jobs: Vec<_> = payload
                .tasks
                .into_iter()
                .filter(|t| t.kind == crate::tasks::TaskKind::Export)
                .collect();
            Some(BridgeReply {
                ok: true,
                data: json!({
                    "jobs": jobs,
                    "summary": payload.summary,
                    "config": payload.summary.config,
                }),
                error: None,
            })
        }
        "tasks_status" => {
            let job_id = args.get("jobId").and_then(|v| v.as_str());
            match mgr.get_task(job_id, false) {
                Some(snap) => {
                    let summary = mgr.list_payload().summary;
                    let mut val = serde_json::to_value(snap).unwrap_or_else(|_| json!({}));
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("queueSummary".to_string(), json!(summary));
                    }
                    Some(BridgeReply {
                        ok: true,
                        data: val,
                        error: None,
                    })
                }
                None => Some(BridgeReply {
                    ok: false,
                    data: Value::Null,
                    error: Some(format!(
                        "未找到后台任务: {}",
                        job_id.unwrap_or("(latest)")
                    )),
                }),
            }
        }
        "tasks_cancel" => {
            let Some(job_id) = args
                .get("jobId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return Some(BridgeReply {
                    ok: false,
                    data: Value::Null,
                    error: Some("tasks_cancel 需要必填参数 jobId".to_string()),
                });
            };
            match mgr.cancel_task(job_id, crate::tasks::CancelledBy::Agent) {
                Ok(snap) => Some(BridgeReply {
                    ok: true,
                    data: serde_json::to_value(snap).unwrap_or_else(|_| json!({})),
                    error: None,
                }),
                Err(e) => Some(BridgeReply {
                    ok: false,
                    data: Value::Null,
                    error: Some(e),
                }),
            }
        }
        "tasks_retry" | "export_retry_job" => {
            let Some(job_id) = args
                .get("jobId")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                return Some(BridgeReply {
                    ok: false,
                    data: Value::Null,
                    error: Some(format!("{tool_name} 需要必填参数 jobId")),
                });
            };
            match mgr.retry_task(job_id) {
                Ok(snap) => Some(BridgeReply {
                    ok: true,
                    data: serde_json::to_value(snap).unwrap_or_else(|_| json!({})),
                    error: None,
                }),
                Err(e) => Some(BridgeReply {
                    ok: false,
                    data: Value::Null,
                    error: Some(e),
                }),
            }
        }
        "tasks_config" => {
            let max_exp = args
                .get("maxConcurrentExports")
                .and_then(|v| v.as_u64())
                .map(|v| v as usize);
            let max_ai = args
                .get("maxConcurrentAi")
                .and_then(|v| v.as_u64())
                .map(|v| v as usize);
            let cfg = if max_exp.is_some() || max_ai.is_some() {
                mgr.set_config(max_exp, max_ai)
            } else {
                mgr.get_config()
            };
            Some(BridgeReply {
                ok: true,
                data: serde_json::to_value(cfg).unwrap_or_else(|_| json!({})),
                error: None,
            })
        }
        "media_transcribe"
        | "media_index_visual"
        | "media_analyze_talking_head"
        | "media_ensure_proxy"
        | "media_synthesize_voice" => {
            let is_async = args
                .get("async")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            if !is_async {
                return None;
            }
            let priority = args
                .get("priority")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string());
            match crate::tasks::enqueue_ai_task_from_json(crate::tasks::EnqueueAiTaskRequest {
                kind: tool_name.to_string(),
                params: args.clone(),
                title: None,
                subtitle: None,
                priority,
            }) {
                Ok(snap) => {
                    let mut val = serde_json::to_value(snap).unwrap_or_else(|_| json!({}));
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("async".to_string(), json!(true));
                    }
                    Some(BridgeReply {
                        ok: true,
                        data: val,
                        error: None,
                    })
                }
                Err(e) => Some(BridgeReply {
                    ok: false,
                    data: Value::Null,
                    error: Some(e),
                }),
            }
        }
        _ => None,
    }
}

#[allow(dead_code)]
pub fn handle_http_request<F>(
    method: &str,
    path_and_query: &str,
    body: &[u8],
    dispatch: &F,
) -> HttpOut
where
    F: Fn(&str, Value) -> BridgeReply,
{
    handle_http_request_with_plugins(
        method,
        path_and_query,
        body,
        dispatch,
        &Vec::new,
        &|_, _, _| Err("Plugin dynamic tools unavailable".into()),
        true,
    )
}

pub fn handle_http_request_with_plugins<F, L, I>(
    method: &str,
    path_and_query: &str,
    body: &[u8],
    dispatch: &F,
    list_plugin_tools: &L,
    invoke_plugin_tool: &I,
    structured_mcp: bool,
) -> HttpOut
where
    F: Fn(&str, Value) -> BridgeReply,
    L: Fn() -> Vec<crate::plugins::PluginAgentTool>,
    I: Fn(&str, Option<&str>, Value) -> Result<Value, String>,
{
    if method.eq_ignore_ascii_case("OPTIONS") {
        return HttpOut {
            status_code: 204,
            status_text: "No Content",
            content_type: "text/plain",
            body: Vec::new(),
        };
    }

    let (path, query_str) = path_and_query.split_once('?').unwrap_or((path_and_query, ""));
    let q = parse_query(query_str);

    // 0. Self-describing API contract document (Markdown)
    if method.eq_ignore_ascii_case("GET")
        && (path == "/" || path == "/api/contract" || path == "/llms.txt")
    {
        let section = q.get("section").map(String::as_str).unwrap_or_default();
        let Some(markdown) = contract_section(section) else {
            return json_out(400, "Bad Request", json!({ "error": "Unknown contract section" }));
        };
        return HttpOut {
            status_code: 200,
            status_text: "OK",
            content_type: "text/markdown; charset=utf-8",
            body: markdown.into_bytes(),
        };
    }

    // 1. Standard MCP JSON-RPC 2.0 endpoint
    if method.eq_ignore_ascii_case("POST") && path == "/mcp" {
        let text = match std::str::from_utf8(body) {
            Ok(t) => t.trim_start_matches('\u{feff}'),
            Err(e) => {
                return json_out(
                    400,
                    "Bad Request",
                    json!({
                        "jsonrpc": "2.0",
                        "id": Value::Null,
                        "error": {
                            "code": -32700,
                            "message": format!(
                                "Invalid UTF-8 body (byte offset {}): {}。Windows Git Bash / PowerShell 下直接用 curl 传中文路径可能以 GBK 发送，请改用 UTF-8 文件 (--data-binary @payload.json)、chcp 65001 或 Python/Node 发送 JSON。",
                                e.valid_up_to(),
                                e
                            )
                        }
                    }),
                );
            }
        };
        let rpc = match serde_json::from_str::<Value>(text) {
            Ok(v) => v,
            Err(e) => {
                return json_out(
                    400,
                    "Bad Request",
                    json!({
                        "jsonrpc": "2.0",
                        "id": Value::Null,
                        "error": {
                            "code": -32700,
                            "message": format!("Invalid JSON: {}（若含 Windows 路径请使用双反斜杠 \\\\ 或正斜杠 /）", e)
                        }
                    }),
                );
            }
        };
        let rpc_id = rpc.get("id").cloned().unwrap_or(Value::Null);
        let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
        let rpc_params = rpc.get("params").cloned().unwrap_or_else(|| json!({}));

        if rpc_method == "notifications/initialized" {
            return HttpOut {
                status_code: 202,
                status_text: "Accepted",
                content_type: "application/json",
                body: Vec::new(),
            };
        }
        if rpc_method == "initialize" {
            return json_out(
                200,
                "OK",
                json!({
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": {
                        "protocolVersion": mcp_output::negotiate(rpc_params["protocolVersion"].as_str()),
                        "capabilities": { "tools": {} },
                        "serverInfo": { "name": "pie-aicut", "version": "1.0.0" }
                    }
                }),
            );
        }
        if rpc_method == "tools/list" {
            let mut tools = mcp_tools_schema()
                .as_array()
                .cloned()
                .unwrap_or_default();
            for pt in list_plugin_tools() {
                tools.push(json!({
                    "name": pt.mcp_name,
                    "description": format!("[Plugin: {}] {}", pt.plugin_id, pt.description),
                    "inputSchema": pt.input_schema,
                    "outputSchema": mcp_output::schema(&pt.mcp_name),
                }));
            }
            if !structured_mcp {
                for tool in &mut tools {
                    tool.as_object_mut().unwrap().remove("outputSchema");
                }
            }
            return json_out(
                200,
                "OK",
                json!({
                    "jsonrpc": "2.0",
                    "id": rpc_id,
                    "result": { "tools": tools }
                }),
            );
        }
        if rpc_method == "tools/call" {
            let tool_name = rpc_params.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let args = rpc_params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let response = if tool_name.starts_with("plugin__") {
                invoke_plugin_tool(tool_name, None, args)
            } else {
                let reply = try_handle_backend_task_tool(tool_name, &args)
                    .unwrap_or_else(|| dispatch(tool_name, args));
                if reply.ok {
                    Ok(reply.data)
                } else {
                    Err(reply.error.unwrap_or_else(|| "Bridge error".into()))
                }
            };
            let result = match response {
                Ok(data) => mcp_output::result(tool_name, data, structured_mcp),
                Err(message) => json!({
                    "isError": true,
                    "content": [{ "type": "text", "text": message }]
                }),
            };
            return json_out(
                200,
                "OK",
                json!({ "jsonrpc": "2.0", "id": rpc_id, "result": result }),
            );
        }

        return json_out(
            200,
            "OK",
            json!({
                "jsonrpc": "2.0",
                "id": rpc_id,
                "error": { "code": -32601, "message": format!("Method not found: {rpc_method}") }
            }),
        );
    }

    // 2. Concise REST endpoints for direct curl / script Agents
    if method.eq_ignore_ascii_case("GET") && path == "/api/health" {
        let refresh = q
            .get("refresh")
            .map(|v| matches!(v.as_str(), "1" | "true" | "TRUE" | "yes"))
            .unwrap_or(false);
        let params = if refresh {
            json!({ "refresh": true })
        } else {
            json!({})
        };
        let reply = dispatch("studio_health", params);
        if reply.ok {
            return json_out(200, "OK", reply.data);
        }
        return json_out(
            200,
            "OK",
            json!({
                "ok": true,
                "bridgeReady": true,
                "frontendReady": false,
                "note": reply.error,
                "environment": {
                    "ffmpeg": crate::ffmpeg::probe_ffmpeg_sync(Some(refresh)),
                    "localAi": summarize_local_ai_for_health(&crate::local_ai::build_status_in(&crate::assets::pie_home_dir()))
                }
            }),
        );
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/review/notes" {
        let mut p = serde_json::Map::new();
        p.insert(
            "status".to_string(),
            json!(q.get("status").cloned().unwrap_or_else(|| "open".to_string())),
        );
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            p.insert("projectPath".to_string(), json!(pp));
        }
        return rest_reply(dispatch("review_list_notes", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/project/context" {
        let mut p = serde_json::Map::new();
        if let Some(t) = q.get("t").and_then(|s| s.parse::<f64>().ok()) {
            p.insert("timeSec".to_string(), json!(t));
        }
        if let Some(sid) = q.get("sceneId") {
            p.insert("sceneId".to_string(), json!(sid));
        }
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            p.insert("projectPath".to_string(), json!(pp));
        }
        return rest_reply(dispatch("project_get_context", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/frame" {
        let mut p = serde_json::Map::new();
        if let Some(t) = q.get("t").and_then(|s| s.parse::<f64>().ok()) {
            p.insert("timeSec".to_string(), json!(t));
        }
        if let Some(nid) = q.get("noteId") {
            p.insert("noteId".to_string(), json!(nid));
        }
        if let Some(asp) = q.get("aspect") {
            p.insert("aspect".to_string(), json!(asp));
        }
        if let Some(w) = q.get("width").and_then(|s| s.parse::<u64>().ok()) {
            p.insert("width".to_string(), json!(w));
        }
        if let Some(out_mode) = q.get("output") {
            p.insert("output".to_string(), json!(out_mode));
        }
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            p.insert("projectPath".to_string(), json!(pp));
        }
        let reply = dispatch("render_frame_at", Value::Object(p));
        let want_png = q.get("format").map(|f| f == "png").unwrap_or(false);
        if want_png && reply.ok {
            if let Some(b64) = reply.data.get("base64").and_then(|v| v.as_str()) {
                if let Ok(png_bytes) = decode_base64(b64) {
                    return HttpOut {
                        status_code: 200,
                        status_text: "OK",
                        content_type: "image/png",
                        body: png_bytes,
                    };
                }
            }
        }
        return rest_reply(reply);
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/strip" {
        let start = q.get("start").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
        let end = q.get("end").and_then(|s| s.parse::<f64>().ok()).unwrap_or(start + 10.0);
        let count = q.get("count").and_then(|s| s.parse::<u64>().ok()).unwrap_or(4);
        let mut p = json!({ "startSec": start, "endSec": end, "count": count });
        if let Some(asp) = q.get("aspect") {
            if let Some(obj) = p.as_object_mut() {
                obj.insert("aspect".to_string(), json!(asp));
            }
        }
        if let Some(out_mode) = q.get("output") {
            if let Some(obj) = p.as_object_mut() {
                obj.insert("output".to_string(), json!(out_mode));
            }
        }
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            if let Some(obj) = p.as_object_mut() {
                obj.insert("projectPath".to_string(), json!(pp));
            }
        }
        let reply = dispatch("render_strip", p);
        let want_png = q.get("format").map(|f| f == "png").unwrap_or(false);
        if want_png && reply.ok {
            if let Some(b64) = reply.data.get("base64").and_then(|v| v.as_str()) {
                if let Ok(png_bytes) = decode_base64(b64) {
                    return HttpOut {
                        status_code: 200,
                        status_text: "OK",
                        content_type: "image/png",
                        body: png_bytes,
                    };
                }
            }
        }
        return rest_reply(reply);
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/project/patch" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("project_apply_patch", params));
    }

    if method.eq_ignore_ascii_case("POST")
        && path.starts_with("/api/review/notes/")
        && path.ends_with("/resolve")
    {
        let note_id = path
            .trim_start_matches("/api/review/notes/")
            .trim_end_matches("/resolve")
            .trim_matches('/');
        let mut params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        if let Some(obj) = params.as_object_mut() {
            obj.insert("noteId".to_string(), json!(note_id));
        }
        return rest_reply(dispatch("review_mark_resolved", params));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/qc" {
        let mut p = serde_json::Map::new();
        if let Some(t) = q.get("t").and_then(|s| s.parse::<f64>().ok()) {
            p.insert("timeSec".to_string(), json!(t));
        }
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            p.insert("projectPath".to_string(), json!(pp));
        }
        return rest_reply(dispatch("qc_check", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/project/v2" {
        let mut p = serde_json::Map::new();
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            p.insert("projectPath".to_string(), json!(pp));
        }
        return rest_reply(dispatch("project_export_v2", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/assets" {
        let mut p = serde_json::Map::new();
        if let Some(kind) = q.get("kind").filter(|s| !s.is_empty()) {
            p.insert("kind".to_string(), json!(kind));
        }
        if let Some(source) = q.get("source").filter(|s| !s.is_empty()) {
            p.insert("source".to_string(), json!(source));
        }
        if let Some(query) = q.get("q").or_else(|| q.get("query")).filter(|s| !s.is_empty()) {
            p.insert("query".to_string(), json!(query));
        }
        return rest_reply(dispatch("assets_list", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/assets/install" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("assets_install", params));
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/assets/local" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("assets_create_local", params));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/icons" {
        let mut p = serde_json::Map::new();
        if let Some(query) = q.get("q").or_else(|| q.get("query")).filter(|s| !s.is_empty()) {
            p.insert("q".to_string(), json!(query));
        }
        if let Some(cat) = q.get("category").filter(|s| !s.is_empty()) {
            p.insert("category".to_string(), json!(cat));
        }
        if let Some(style) = q.get("style").filter(|s| !s.is_empty()) {
            p.insert("style".to_string(), json!(style));
        }
        if let Some(limit) = q.get("limit").and_then(|s| s.parse::<u64>().ok()) {
            p.insert("limit".to_string(), json!(limit));
        }
        return rest_reply(dispatch("icons_search", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/sfx" {
        let mut p = serde_json::Map::new();
        if let Some(query) = q.get("q").or_else(|| q.get("query")).filter(|s| !s.is_empty()) {
            p.insert("q".to_string(), json!(query));
        }
        if let Some(cat) = q.get("category").filter(|s| !s.is_empty()) {
            p.insert("category".to_string(), json!(cat));
        }
        if let Some(limit) = q.get("limit").and_then(|s| s.parse::<u64>().ok()) {
            p.insert("limit".to_string(), json!(limit));
        }
        return rest_reply(dispatch("sfx_search", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/project/open" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("project_open_file", params));
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/project/create" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("project_create", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/probe"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            if let Some(p) = q.get("path").filter(|s| !s.is_empty()) {
                m.insert("path".to_string(), json!(p));
            }
            Value::Object(m)
        };
        return rest_reply(dispatch("media_probe", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/silences"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            if let Some(p) = q.get("path").filter(|s| !s.is_empty()) {
                m.insert("path".to_string(), json!(p));
            }
            if let Some(v) = q.get("thresholdDb").and_then(|s| s.parse::<f64>().ok()) {
                m.insert("thresholdDb".to_string(), json!(v));
            }
            if let Some(v) = q.get("minSilenceSec").and_then(|s| s.parse::<f64>().ok()) {
                m.insert("minSilenceSec".to_string(), json!(v));
            }
            if let Some(v) = q.get("keepPaddingSec").and_then(|s| s.parse::<f64>().ok()) {
                m.insert("keepPaddingSec".to_string(), json!(v));
            }
            Value::Object(m)
        };
        return rest_reply(dispatch("media_detect_silences", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/beats"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            if let Some(v) = q.get("path").filter(|s| !s.is_empty()) {
                m.insert("path".to_string(), json!(v));
            }
            for key in ["minBpm", "maxBpm", "offsetSec"] {
                if let Some(v) = q.get(key).and_then(|s| s.parse::<f64>().ok()) {
                    m.insert(key.to_string(), json!(v));
                }
            }
            for key in ["apply", "loop"] {
                if let Some(v) = q.get(key) {
                    m.insert(key.to_string(), json!(v == "true"));
                }
            }
            Value::Object(m)
        };
        return rest_reply(dispatch("media_analyze_beats", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/transcribe"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            for key in ["path", "subtitlePath", "language", "model", "prompt"] {
                if let Some(v) = q.get(key).filter(|s| !s.is_empty()) {
                    m.insert(key.to_string(), json!(v));
                }
            }
            if let Some(terms) = q.get("hotwords") {
                m.insert("hotwords".to_string(), json!(terms.split(',').collect::<Vec<_>>()));
            }
            if q.get("forceTranscribe").map(|s| s == "true").unwrap_or(false) {
                m.insert("forceTranscribe".to_string(), json!(true));
            }
            if let Some(snap) = q.get("snapToSilence") {
                if snap == "false" || snap == "0" {
                    m.insert("snapToSilence".to_string(), json!(false));
                } else if snap == "true" || snap == "1" {
                    m.insert("snapToSilence".to_string(), json!(true));
                }
            }
            if q.get("async").map(|s| s == "true" || s == "1").unwrap_or(false) {
                m.insert("async".to_string(), json!(true));
            }
            Value::Object(m)
        };
        if let Some(reply) = try_handle_backend_task_tool("media_transcribe", &params) {
            return rest_reply(reply);
        }
        return rest_reply(dispatch("media_transcribe", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/visual-index"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            for key in ["path", "profile"] {
                if let Some(v) = q.get(key).filter(|s| !s.is_empty()) {
                    m.insert(key.to_string(), json!(v));
                }
            }
            if let Some(v) = q.get("windowSec").and_then(|s| s.parse::<f64>().ok()) {
                m.insert("windowSec".to_string(), json!(v));
            }
            if let Some(v) = q.get("maxWindows").and_then(|s| s.parse::<usize>().ok()) {
                m.insert("maxWindows".to_string(), json!(v));
            }
            if q.get("force").map(|s| s == "true").unwrap_or(false) {
                m.insert("force".to_string(), json!(true));
            }
            if q.get("async").map(|s| s == "true" || s == "1").unwrap_or(false) {
                m.insert("async".to_string(), json!(true));
            }
            Value::Object(m)
        };
        if let Some(reply) = try_handle_backend_task_tool("media_index_visual", &params) {
            return rest_reply(reply);
        }
        return rest_reply(dispatch("media_index_visual", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/analyze-talking-head"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            for key in ["path", "subtitlePath", "language", "asrModel", "prompt"] {
                if let Some(v) = q.get(key).filter(|s| !s.is_empty()) {
                    m.insert(key.to_string(), json!(v));
                }
            }
            if let Some(terms) = q.get("hotwords") {
                m.insert("hotwords".to_string(), json!(terms.split(',').collect::<Vec<_>>()));
            }
            if let Some(v) = q.get("includeVisual") {
                if v == "false" {
                    m.insert("includeVisual".to_string(), json!(false));
                } else if v == "true" {
                    m.insert("includeVisual".to_string(), json!(true));
                }
            }
            for key in ["windowSec", "thresholdDb", "minSilenceSec"] {
                if let Some(v) = q.get(key).and_then(|s| s.parse::<f64>().ok()) {
                    m.insert(key.to_string(), json!(v));
                }
            }
            if let Some(v) = q.get("maxWindows").and_then(|s| s.parse::<usize>().ok()) {
                m.insert("maxWindows".to_string(), json!(v));
            }
            if q.get("force").map(|s| s == "true").unwrap_or(false) {
                m.insert("force".to_string(), json!(true));
            }
            if q.get("async").map(|s| s == "true" || s == "1").unwrap_or(false) {
                m.insert("async".to_string(), json!(true));
            }
            Value::Object(m)
        };
        if let Some(reply) = try_handle_backend_task_tool("media_analyze_talking_head", &params) {
            return rest_reply(reply);
        }
        return rest_reply(dispatch("media_analyze_talking_head", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/proxy"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            if let Some(p) = q.get("path").filter(|s| !s.is_empty()) {
                m.insert("path".to_string(), json!(p));
            }
            if q.get("async").map(|s| s == "true" || s == "1").unwrap_or(false) {
                m.insert("async".to_string(), json!(true));
            }
            Value::Object(m)
        };
        if let Some(reply) = try_handle_backend_task_tool("media_ensure_proxy", &params) {
            return rest_reply(reply);
        }
        return rest_reply(dispatch("media_ensure_proxy", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/tts/voices"
    {
        return rest_reply(dispatch("tts_list_voices", json!({})));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/tts/pronunciations"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            let mut val = match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            };
            if let Some(obj) = val.as_object_mut() {
                if !obj.contains_key("action") {
                    obj.insert("action".to_string(), json!("merge"));
                }
            }
            val
        } else {
            let mut m = serde_json::Map::new();
            m.insert("action".to_string(), json!("get"));
            if let Some(scope) = q.get("scope").filter(|s| !s.is_empty()) {
                m.insert("scope".to_string(), json!(scope));
            }
            Value::Object(m)
        };
        return rest_reply(dispatch("tts_pronunciations", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/media/synthesize"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            if let Some(t) = q.get("text").filter(|s| !s.is_empty()) {
                m.insert("text".to_string(), json!(t));
            }
            if let Some(o) = q.get("outputPath").filter(|s| !s.is_empty()) {
                m.insert("outputPath".to_string(), json!(o));
            }
            if let Some(v) = q.get("voiceId").filter(|s| !s.is_empty()) {
                m.insert("voiceId".to_string(), json!(v));
            }
            if let Some(s) = q.get("speed").and_then(|s| s.parse::<f64>().ok()) {
                m.insert("speed".to_string(), json!(s));
            }
            if let Some(id) = q.get("modelId").filter(|s| !s.is_empty()) {
                m.insert("modelId".to_string(), json!(id));
            }
            if q.get("returnBase64").map(|s| s == "true").unwrap_or(false) {
                m.insert("returnBase64".to_string(), json!(true));
            }
            if let Some(rc) = q.get("returnCaptions").map(|s| s == "true" || s == "1") {
                m.insert("returnCaptions".to_string(), json!(rc));
            }
            if let Some(mc) = q.get("captionMaxChars").and_then(|s| s.parse::<u64>().ok()) {
                m.insert("captionMaxChars".to_string(), json!(mc));
            }
            if let Some(sp) = q.get("sentencePauseMs").and_then(|s| s.parse::<u64>().ok()) {
                m.insert("sentencePauseMs".to_string(), json!(sp));
            }
            if q.get("async").map(|s| s == "true" || s == "1").unwrap_or(false) {
                m.insert("async".to_string(), json!(true));
            }
            Value::Object(m)
        };
        if let Some(reply) = try_handle_backend_task_tool("media_synthesize_voice", &params) {
            return rest_reply(reply);
        }
        return rest_reply(dispatch("media_synthesize_voice", params));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/layout" {
        let mut p = serde_json::Map::new();
        if let Some(t) = q.get("t").and_then(|s| s.parse::<f64>().ok()) {
            p.insert("timeSec".to_string(), json!(t));
        }
        if let Some(asp) = q.get("aspect") {
            p.insert("aspect".to_string(), json!(asp));
        }
        if let Some(w) = q.get("width").and_then(|s| s.parse::<u64>().ok()) {
            p.insert("width".to_string(), json!(w));
        }
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            p.insert("projectPath".to_string(), json!(pp));
        }
        return rest_reply(dispatch("layout_dump", Value::Object(p)));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/preview/clip"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let start = q.get("start").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
            let end = q.get("end").and_then(|s| s.parse::<f64>().ok()).unwrap_or(start + 3.0);
            let mut m = serde_json::Map::new();
            m.insert("startSec".to_string(), json!(start));
            m.insert("endSec".to_string(), json!(end));
            if let Some(fps) = q.get("fps").and_then(|s| s.parse::<u64>().ok()) {
                m.insert("fps".to_string(), json!(fps));
            }
            if let Some(w) = q.get("width").and_then(|s| s.parse::<u64>().ok()) {
                m.insert("width".to_string(), json!(w));
            }
            if let Some(asp) = q.get("aspect") {
                m.insert("aspect".to_string(), json!(asp));
            }
            if let Some(wa) = q.get("withAudio") {
                m.insert("withAudio".to_string(), json!(wa != "false" && wa != "0"));
            }
            if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
                m.insert("projectPath".to_string(), json!(pp));
            }
            Value::Object(m)
        };
        let reply = dispatch("render_preview_clip", params);
        let want_mp4 = q.get("format").map(|f| f == "mp4").unwrap_or(false);
        if want_mp4 && reply.ok {
            if let Some(fp) = reply.data.get("filePath").and_then(|v| v.as_str()) {
                if let Ok(bytes) = fs::read(fp) {
                    return HttpOut {
                        status_code: 200,
                        status_text: "OK",
                        content_type: "video/mp4",
                        body: bytes,
                    };
                }
            }
        }
        return rest_reply(reply);
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/preview/audio"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let start = q.get("start").and_then(|s| s.parse::<f64>().ok()).unwrap_or(0.0);
            let end = q.get("end").and_then(|s| s.parse::<f64>().ok()).unwrap_or(start + 5.0);
            let mut m = serde_json::Map::new();
            m.insert("startSec".to_string(), json!(start));
            m.insert("endSec".to_string(), json!(end));
            if let Some(sr) = q.get("sampleRate").and_then(|s| s.parse::<u64>().ok()) {
                m.insert("sampleRate".to_string(), json!(sr));
            }
            if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
                m.insert("projectPath".to_string(), json!(pp));
            }
            Value::Object(m)
        };
        let reply = dispatch("render_audio_clip", params);
        let want_wav = q.get("format").map(|f| f == "wav").unwrap_or(false);
        if want_wav && reply.ok {
            if let Some(fp) = reply.data.get("filePath").and_then(|v| v.as_str()) {
                if let Ok(bytes) = fs::read(fp) {
                    return HttpOut {
                        status_code: 200,
                        status_text: "OK",
                        content_type: "audio/wav",
                        body: bytes,
                    };
                }
            }
        }
        return rest_reply(reply);
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/qc/audio" {
        let mut p = serde_json::Map::new();
        if let Some(s) = q.get("start").and_then(|s| s.parse::<f64>().ok()) {
            p.insert("startSec".to_string(), json!(s));
        }
        if let Some(e) = q.get("end").and_then(|s| s.parse::<f64>().ok()) {
            p.insert("endSec".to_string(), json!(e));
        }
        if let Some(pp) = q.get("projectPath").filter(|s| !s.is_empty()) {
            p.insert("projectPath".to_string(), json!(pp));
        }
        for key in ["minBgmUnderVoiceDb", "maxSfxOverVoiceDb"] {
            if let Some(value) = q.get(key) {
                let Ok(db) = value.parse::<f64>() else {
                    return json_out(400, "Bad Request", json!({ "error": format!("Invalid {key}") }));
                };
                p.insert(key.into(), json!(db));
            }
        }
        return rest_reply(dispatch("audio_qc_check", Value::Object(p)));
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/export/video" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("project_export_video", params));
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/export/status"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            let mut m = serde_json::Map::new();
            if let Some(id) = q.get("jobId").filter(|s| !s.is_empty()) {
                m.insert("jobId".to_string(), json!(id));
            }
            if q.get("cancel").map(|v| matches!(v.as_str(), "1" | "true")).unwrap_or(false) {
                m.insert("cancel".to_string(), json!(true));
            }
            Value::Object(m)
        };
        return rest_reply(dispatch("export_status", params));
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/export/cancel" {
        let mut params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        if let Some(obj) = params.as_object_mut() {
            obj.insert("cancel".to_string(), json!(true));
        }
        return rest_reply(dispatch("export_status", params));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/export/jobs" {
        if let Some(reply) = try_handle_backend_task_tool("export_list_jobs", &json!({})) {
            return rest_reply(reply);
        }
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/export/retry" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        if let Some(reply) = try_handle_backend_task_tool("export_retry_job", &params) {
            return rest_reply(reply);
        }
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/tasks" {
        let mut p = serde_json::Map::new();
        if let Some(k) = q.get("kind").filter(|s| !s.is_empty()) {
            p.insert("kind".to_string(), json!(k));
        }
        if let Some(reply) = try_handle_backend_task_tool("tasks_list", &Value::Object(p)) {
            return rest_reply(reply);
        }
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/tasks/status" {
        let mut p = serde_json::Map::new();
        if let Some(id) = q.get("jobId").filter(|s| !s.is_empty()) {
            p.insert("jobId".to_string(), json!(id));
        }
        if let Some(reply) = try_handle_backend_task_tool("tasks_status", &Value::Object(p)) {
            return rest_reply(reply);
        }
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/tasks/cancel" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        if let Some(reply) = try_handle_backend_task_tool("tasks_cancel", &params) {
            return rest_reply(reply);
        }
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/tasks/retry" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        if let Some(reply) = try_handle_backend_task_tool("tasks_retry", &params) {
            return rest_reply(reply);
        }
    }

    if (method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("POST"))
        && path == "/api/tasks/config"
    {
        let params = if method.eq_ignore_ascii_case("POST") {
            match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            }
        } else {
            json!({})
        };
        if let Some(reply) = try_handle_backend_task_tool("tasks_config", &params) {
            return rest_reply(reply);
        }
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/assets/trust" {
        return json_out(
            200,
            "OK",
            crate::assets::assets_summarize_code_trust_in(&crate::assets::pie_home_dir()),
        );
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/recordings/handoff" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("recording_handoff", params));
    }

    if method.eq_ignore_ascii_case("POST") && path == "/api/recordings/import" {
        let params = match parse_json_body(body) {
            Ok(v) => v,
            Err(resp) => return resp,
        };
        return rest_reply(dispatch("recording_import_bundle", params));
    }

    if method.eq_ignore_ascii_case("GET") && path == "/api/plugins/tools" {
        let tools = list_plugin_tools();
        return json_out(
            200,
            "OK",
            json!({
                "ok": true,
                "count": tools.len(),
                "tools": tools
            }),
        );
    }

    if method.eq_ignore_ascii_case("POST") && path.starts_with("/api/plugins/") {
        let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
        if parts.len() == 5
            && parts[0] == "api"
            && parts[1] == "plugins"
            && parts[3] == "tools"
            && crate::assets::is_safe_segment(parts[2])
            && !parts[4].is_empty()
            && !parts[4].contains("..")
        {
            let params = match parse_json_body(body) {
                Ok(v) => v,
                Err(resp) => return resp,
            };
            return match invoke_plugin_tool(parts[2], Some(parts[4]), params) {
                Ok(val) => json_out(200, "OK", val),
                Err(err_msg) => json_out(
                    400,
                    "Bad Request",
                    json!({ "ok": false, "error": err_msg }),
                ),
            };
        }
    }

    json_out(404, "Not Found", json!({ "ok": false, "error": format!("Unknown route: {method} {path}") }))
}

fn parse_json_body(body: &[u8]) -> Result<Value, HttpOut> {
    if body.is_empty() || body.iter().all(|b| b.is_ascii_whitespace()) {
        return Ok(json!({}));
    }
    let text = match std::str::from_utf8(body) {
        Ok(s) => s.trim_start_matches('\u{feff}'),
        Err(e) => {
            return Err(json_out(
                400,
                "Bad Request",
                json!({
                    "ok": false,
                    "errorCode": "INVALID_UTF8_BODY",
                    "error": format!(
                        "请求体不是合法的 UTF-8 编码 (byte offset {}): {}。Windows Git Bash / PowerShell 下直接用 curl 传中文路径可能以 GBK 发送，请改用 UTF-8 文件 (--data-binary @payload.json)、chcp 65001 或 Python/Node 发送 JSON。",
                        e.valid_up_to(),
                        e
                    )
                }),
            ));
        }
    };
    serde_json::from_str::<Value>(text).map_err(|e| {
        json_out(
            400,
            "Bad Request",
            json!({
                "ok": false,
                "errorCode": "INVALID_JSON_BODY",
                "error": format!(
                    "请求体 JSON 解析失败: {}。若含 Windows 路径请使用双反斜杠 \\\\ 或正斜杠 /。",
                    e
                )
            }),
        )
    })
}

fn rest_reply(reply: BridgeReply) -> HttpOut {
    if reply.ok {
        json_out(200, "OK", reply.data)
    } else {
        json_out(
            400,
            "Bad Request",
            json!({ "ok": false, "error": reply.error.unwrap_or_else(|| "Bridge error".into()) }),
        )
    }
}

fn summarize_local_ai_for_health(status: &crate::local_ai::LocalAiStatusDto) -> Value {
    let vlm_installed: Vec<&str> = status
        .vlm_models
        .iter()
        .filter(|m| m.installed)
        .map(|m| m.id.as_str())
        .collect();
    let whisper_installed: Vec<&str> = status
        .whisper_models
        .iter()
        .filter(|m| m.installed)
        .map(|m| m.id.as_str())
        .collect();
    let tts_installed: Vec<&str> = status
        .tts_models
        .iter()
        .filter(|m| m.installed)
        .map(|m| m.id.as_str())
        .collect();
    json!({
        "vlm": {
            "ready": status.vlm_ready_for_scan,
            "running": status.vlm_running,
            "port": status.vlm_port,
            "backendMode": status.config.backend_mode,
            "activeModelId": status.config.active_vlm_model_id,
            "runningModelId": status.vlm_running_model_id,
            "installedModels": vlm_installed,
            "recommendedTools": ["media_index_visual", "media_analyze_talking_head"]
        },
        "whisper": {
            "ready": status.whisper_ready,
            "runtimeAvailable": status.whisper_runtime_available,
            "activeModelId": status.config.active_whisper_model_id,
            "installedModels": whisper_installed,
            "recommendedTools": ["media_transcribe", "media_analyze_talking_head"]
        },
        "tts": {
            "ready": status.tts_ready,
            "runtimeAvailable": status.tts_runtime_available,
            "backendMode": status.config.tts_backend_mode,
            "activeModelId": status.config.active_tts_model_id,
            "activeVoiceId": status.config.active_tts_voice_id,
            "installedModels": tts_installed,
            "recommendedTools": ["tts_list_voices", "media_synthesize_voice"]
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_base64_png_signature() {
        let raw = decode_base64("iVBORw0KGgo=").expect("valid base64");
        assert_eq!(&raw[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]);
    }

    #[test]
    fn serves_markdown_api_contract() {
        let noop = |_cmd: &str, _p: Value| BridgeReply {
            ok: true,
            data: json!({ "ok": true }),
            error: None,
        };
        for section in ["core", "map", "motion", "assets", "export", "patch", "ranges", "talking-head"] {
            let path = format!("/api/contract?section={section}");
            let out = handle_http_request("GET", &path, b"", &noop);
            assert_eq!(out.status_code, 200);
            let text = std::str::from_utf8(&out.body).unwrap();
            assert!(text.len() > 100);
            if section == "talking-head" {
                assert!(text.contains("captionTimeBase"));
                assert!(!text.contains("project.factions"));
            }
            if section == "ranges" {
                assert!(text.contains("blurPx"));
            }
        }
        let bad = handle_http_request("GET", "/llms.txt?section=bad", b"", &noop);
        assert_eq!(bad.status_code, 400);
        for route in ["/", "/api/contract", "/llms.txt"] {
            let out = handle_http_request("GET", route, b"", &noop);
            assert_eq!(out.status_code, 200);
            assert!(out.content_type.contains("text/markdown"));
            let text = std::str::from_utf8(&out.body).expect("utf-8 markdown");
            assert!(text.contains("review_list_notes"));
            assert!(text.contains("project_apply_patch"));
        }
    }

    #[test]
    fn mcp_initialize_and_tools_list_cover_all_core_tools() {
        let noop = |_cmd: &str, _p: Value| BridgeReply {
            ok: true,
            data: json!({ "ok": true }),
            error: None,
        };
        let init_out = handle_http_request(
            "POST",
            "/mcp",
            br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#,
            &noop,
        );
        assert_eq!(init_out.status_code, 200);
        let init_val: Value = serde_json::from_slice(&init_out.body).unwrap();
        assert_eq!(init_val["result"]["serverInfo"]["name"], "pie-aicut");

        let list_out = handle_http_request(
            "POST",
            "/mcp",
            br#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
            &noop,
        );
        let list_val: Value = serde_json::from_slice(&list_out.body).unwrap();
        let tools = list_val["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 40);
        for tool in tools {
            let schema = &tool["outputSchema"];
            assert_eq!(schema["type"], "object");
            assert!(!schema["properties"].as_object().unwrap().is_empty(), "{}", tool["name"]);
        }
        assert!(tools.iter().any(|t| t["name"] == "media_analyze_beats"));
        assert!(tools.iter().any(|t| t["name"] == "project_create"));
        assert!(tools.iter().any(|t| t["name"] == "sfx_search"));
        assert!(tools.iter().any(|t| t["name"] == "media_probe"));
        assert!(tools.iter().any(|t| t["name"] == "media_detect_silences"));
        assert!(tools.iter().any(|t| t["name"] == "media_transcribe"));
        assert!(tools.iter().any(|t| t["name"] == "media_index_visual"));
        assert!(tools.iter().any(|t| t["name"] == "media_analyze_talking_head"));
        assert!(tools.iter().any(|t| t["name"] == "tts_list_voices"));
        assert!(tools.iter().any(|t| t["name"] == "media_synthesize_voice"));
        assert!(tools.iter().any(|t| t["name"] == "tts_pronunciations"));
        assert!(tools.iter().any(|t| t["name"] == "media_ensure_proxy"));
        assert!(tools.iter().any(|t| t["name"] == "project_export_video"));
        assert!(tools.iter().any(|t| t["name"] == "export_status"));
        assert!(tools.iter().any(|t| t["name"] == "recording_import_bundle"));
    }

    #[test]
    fn dispatches_tts_routes() {
        let voices = handle_http_request("GET", "/api/tts/voices", &[], &|cmd, params| {
            assert_eq!(cmd, "tts_list_voices");
            assert_eq!(params, json!({}));
            BridgeReply {
                ok: true,
                data: json!({"ok": true, "voices": [{"id": "zf_001", "sid": 3}]}),
                error: None,
            }
        });
        assert_eq!(voices.status_code, 200);

        let synth = handle_http_request(
            "POST",
            "/api/media/synthesize",
            r#"{"text":"你好世界","voiceId":"zf_001","speed":1.05}"#.as_bytes(),
            &|cmd, params| {
                assert_eq!(cmd, "media_synthesize_voice");
                assert_eq!(params["text"], "你好世界");
                assert_eq!(params["voiceId"], "zf_001");
                assert_eq!(params["speed"], 1.05);
                BridgeReply {
                    ok: true,
                    data: json!({"ok": true, "durationSec": 1.2}),
                    error: None,
                }
            },
        );
        assert_eq!(synth.status_code, 200);

        let get_pron = handle_http_request(
            "GET",
            "/api/tts/pronunciations?scope=project",
            &[],
            &|cmd, params| {
                assert_eq!(cmd, "tts_pronunciations");
                assert_eq!(params["action"], "get");
                assert_eq!(params["scope"], "project");
                BridgeReply {
                    ok: true,
                    data: json!({"ok": true, "scope": "project", "entries": {"Claude": "克劳德"}}),
                    error: None,
                }
            },
        );
        assert_eq!(get_pron.status_code, 200);

        let set_pron = handle_http_request(
            "POST",
            "/api/tts/pronunciations",
            r#"{"scope":"project","entries":{"Claude":"克劳德"}}"#.as_bytes(),
            &|cmd, params| {
                assert_eq!(cmd, "tts_pronunciations");
                assert_eq!(params["action"], "merge");
                assert_eq!(params["scope"], "project");
                assert_eq!(params["entries"]["Claude"], "克劳德");
                BridgeReply {
                    ok: true,
                    data: json!({"ok": true, "scope": "project", "entries": {"Claude": "克劳德"}}),
                    error: None,
                }
            },
        );
        assert_eq!(set_pron.status_code, 200);

        let create_proj = handle_http_request(
            "POST",
            "/api/project/create",
            r#"{"path":"D:/work/demo.mappie.json","template":"template-blank-studio","openInStudio":false}"#.as_bytes(),
            &|cmd, params| {
                assert_eq!(cmd, "project_create");
                assert_eq!(params["path"], "D:/work/demo.mappie.json");
                assert_eq!(params["openInStudio"], false);
                BridgeReply {
                    ok: true,
                    data: json!({"filePath": "D:/work/demo.mappie.json", "openedInStudio": false}),
                    error: None,
                }
            },
        );
        assert_eq!(create_proj.status_code, 200);
    }

    #[test]
    fn asr_tools_expose_and_forward_prompt_and_hotwords() {
        let tools = mcp_tools_schema();
        for (name, path) in [
            ("media_transcribe", "/api/media/transcribe"),
            ("media_analyze_talking_head", "/api/media/analyze-talking-head"),
        ] {
            let tool = tools.as_array().unwrap().iter().find(|t| t["name"] == name).unwrap();
            let props = &tool["inputSchema"]["properties"];
            assert_eq!(props["prompt"]["type"], "string");
            assert_eq!(props["hotwords"]["items"]["type"], "string");
            let check = |cmd: &str, params: Value| {
                assert_eq!(cmd, name);
                assert_eq!(params["prompt"], "短片 ASR");
                assert_eq!(params["hotwords"], json!(["敏宝", "自护力"]));
                BridgeReply { ok: true, data: json!({}), error: None }
            };
            let url = format!("{path}?path=test.wav&prompt=短片+ASR&hotwords=敏宝%2C自护力");
            assert_eq!(handle_http_request("GET", &url, &[], &check).status_code, 200);
            let body = r#"{"path":"test.wav","prompt":"短片 ASR","hotwords":["敏宝","自护力"]}"#;
            assert_eq!(handle_http_request("POST", path, body.as_bytes(), &check).status_code, 200);
        }
    }

    #[test]
    fn dispatches_visual_index_and_talking_head_rest_routes() {
        let visual = handle_http_request(
            "POST",
            "/api/media/visual-index",
            br#"{"path":"D:/raw/talk.mp4","profile":"talking-head","windowSec":24}"#,
            &|cmd, params| {
                assert_eq!(cmd, "media_index_visual");
                assert_eq!(params["path"], "D:/raw/talk.mp4");
                assert_eq!(params["profile"], "talking-head");
                BridgeReply {
                    ok: true,
                    data: json!({"ok": true, "windowCount": 3}),
                    error: None,
                }
            },
        );
        assert_eq!(visual.status_code, 200);

        let fused = handle_http_request(
            "POST",
            "/api/media/analyze-talking-head",
            br#"{"path":"D:/raw/talk.mp4","includeVisual":true}"#,
            &|cmd, params| {
                assert_eq!(cmd, "media_analyze_talking_head");
                assert_eq!(params["path"], "D:/raw/talk.mp4");
                assert_eq!(params["includeVisual"], true);
                BridgeReply {
                    ok: true,
                    data: json!({"ok": true, "asrAvailable": true}),
                    error: None,
                }
            },
        );
        assert_eq!(fused.status_code, 200);
    }

    #[test]
    fn dispatches_recording_handoff_and_import_rest_routes() {
        let handoff = handle_http_request(
            "POST",
            "/api/recordings/handoff",
            br#"{"bundleId":"rec-1","bundlePath":"D:/rec/bundle.json","durationSec":12.5}"#,
            &|cmd, params| {
                assert_eq!(cmd, "recording_handoff");
                assert_eq!(params["bundleId"], "rec-1");
                BridgeReply {
                    ok: true,
                    data: json!({ "received": true, "bundleId": "rec-1" }),
                    error: None,
                }
            },
        );
        assert_eq!(handoff.status_code, 200);
        let h_body: Value = serde_json::from_slice(&handoff.body).unwrap();
        assert_eq!(h_body["received"], true);

        let imp = handle_http_request(
            "POST",
            "/api/recordings/import",
            br#"{"bundlePath":"D:/rec/bundle.json","autoZoom":true}"#,
            &|cmd, params| {
                assert_eq!(cmd, "recording_import_bundle");
                assert_eq!(params["bundlePath"], "D:/rec/bundle.json");
                BridgeReply {
                    ok: true,
                    data: json!({ "projectId": "rec-1", "durationSec": 12.5 }),
                    error: None,
                }
            },
        );
        assert_eq!(imp.status_code, 200);
    }

    #[test]
    fn dispatches_export_video_and_status_rest_routes() {
        let out = handle_http_request(
            "POST",
            "/api/export/video",
            br#"{"width":1280,"fps":30,"wait":false}"#,
            &|cmd, params| {
                assert_eq!(cmd, "project_export_video");
                assert_eq!(params["width"], 1280);
                assert_eq!(params["fps"], 30);
                BridgeReply {
                    ok: true,
                    data: json!({ "jobId": "exp-1", "status": "running" }),
                    error: None,
                }
            },
        );
        assert_eq!(out.status_code, 200);
        let body: Value = serde_json::from_slice(&out.body).unwrap();
        assert_eq!(body["jobId"], "exp-1");

        let st = handle_http_request(
            "GET",
            "/api/export/status?jobId=exp-1",
            b"",
            &|cmd, params| {
                assert_eq!(cmd, "export_status");
                assert_eq!(params["jobId"], "exp-1");
                BridgeReply {
                    ok: true,
                    data: json!({ "jobId": "exp-1", "status": "done", "percent": 100 }),
                    error: None,
                }
            },
        );
        assert_eq!(st.status_code, 200);
        let st_body: Value = serde_json::from_slice(&st.body).unwrap();
        assert_eq!(st_body["status"], "done");
    }

    #[test]
    fn streams_media_file_with_range_and_rejects_non_media() {
        let dir = std::env::temp_dir().join(format!("pie-media-http-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let mp4_path = dir.join("clip.mp4");
        let txt_path = dir.join("secret.txt");
        let payload = b"0123456789ABCDEF";
        fs::write(&mp4_path, payload).unwrap();
        fs::write(&txt_path, b"secret").unwrap();

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let srv = thread::spawn(move || {
            for _ in 0..3 {
                let (stream, _) = listener.accept().unwrap();
                serve_connection(stream, |_cmd, _p| BridgeReply {
                    ok: true,
                    data: json!({}),
                    error: None,
                });
            }
        });

        let mp4_encoded = mp4_path.to_string_lossy().replace(' ', "%20");
        let txt_encoded = txt_path.to_string_lossy().replace(' ', "%20");

        let mut s1 = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        let req1 = format!(
            "GET /api/media/file?path={mp4_encoded} HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=2-7\r\nConnection: close\r\n\r\n"
        );
        s1.write_all(req1.as_bytes()).unwrap();
        let mut resp1 = Vec::new();
        s1.read_to_end(&mut resp1).unwrap();
        let split1 = resp1.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let hdr1 = std::str::from_utf8(&resp1[..split1]).unwrap();
        let body1 = &resp1[split1 + 4..];
        assert!(hdr1.contains("206 Partial Content"));
        assert!(hdr1.contains("Content-Range: bytes 2-7/16"));
        assert!(hdr1.contains("Accept-Ranges: bytes"));
        assert!(hdr1.contains("Access-Control-Allow-Origin: *"));
        assert_eq!(body1, b"234567");

        let mut s2 = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        let req2 = format!(
            "GET /api/media/file?path={txt_encoded} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"
        );
        s2.write_all(req2.as_bytes()).unwrap();
        let mut resp2 = String::new();
        s2.read_to_string(&mut resp2).unwrap();
        assert!(resp2.contains("403 Forbidden"));

        let mut s3 = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        let req3 = format!(
            "GET /api/media/file?path={mp4_encoded} HTTP/1.1\r\nHost: 127.0.0.1\r\nRange: bytes=99-120\r\nConnection: close\r\n\r\n"
        );
        s3.write_all(req3.as_bytes()).unwrap();
        let mut resp3 = String::new();
        s3.read_to_string(&mut resp3).unwrap();
        assert!(resp3.contains("416 Range Not Satisfiable"));

        srv.join().unwrap();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn serves_scene3d_model_and_script_mime_types() {
        assert_eq!(media_mime_for_path(Path::new("model.glb")), Some("model/gltf-binary"));
        assert_eq!(media_mime_for_path(Path::new("model.gltf")), Some("model/gltf+json"));
        assert_eq!(media_mime_for_path(Path::new("scene.mjs")), Some("application/javascript; charset=utf-8"));
        assert_eq!(media_mime_for_path(Path::new("scene.js")), Some("application/javascript; charset=utf-8"));
        assert_eq!(media_mime_for_path(Path::new("secret.txt")), None);
    }

    #[test]
    fn dispatches_health_refresh_query_param() {
        let out = handle_http_request("GET", "/api/health?refresh=1", b"", &|cmd, params| {
            assert_eq!(cmd, "studio_health");
            assert_eq!(params["refresh"], true);
            BridgeReply {
                ok: true,
                data: json!({
                    "ok": true,
                    "environment": {
                        "ffmpeg": { "available": true, "preferredEncoder": "h264_nvenc" }
                    }
                }),
                error: None,
            }
        });
        assert_eq!(out.status_code, 200);
        let body: Value = serde_json::from_slice(&out.body).unwrap();
        assert_eq!(body["environment"]["ffmpeg"]["available"], true);
    }

    #[test]
    fn dispatches_media_probe_rest_route() {
        let out = handle_http_request(
            "GET",
            "/api/media/probe?path=D%3A%2Ffootage%2Fclip.mp4",
            b"",
            &|cmd, params| {
                assert_eq!(cmd, "media_probe");
                assert_eq!(params["path"], "D:/footage/clip.mp4");
                BridgeReply {
                    ok: true,
                    data: json!({ "exists": true, "durationSec": 6.0 }),
                    error: None,
                }
            },
        );
        assert_eq!(out.status_code, 200);
        let body: Value = serde_json::from_slice(&out.body).unwrap();
        assert_eq!(body["exists"], true);
    }

    #[test]
    fn dispatches_music_beats_rest_route() {
        let out = handle_http_request(
            "GET",
            "/api/media/beats?path=D%3A%2Fbgm%2Fsong.mp3&apply=true&minBpm=90",
            b"",
            &|cmd, params| {
                assert_eq!(cmd, "media_analyze_beats");
                assert_eq!(params["path"], "D:/bgm/song.mp3");
                assert_eq!(params["apply"], true);
                assert_eq!(params["minBpm"], 90.0);
                BridgeReply {
                    ok: true,
                    data: json!({ "bpm": 128.0, "beats": [0.5, 0.97] }),
                    error: None,
                }
            },
        );
        assert_eq!(out.status_code, 200);
        let body: Value = serde_json::from_slice(&out.body).unwrap();
        assert_eq!(body["bpm"], 128.0);
    }

    #[test]
    fn http_roundtrip_serves_rest_png_and_mcp_tool_call() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();

        let srv = thread::spawn(move || {
            for _ in 0..2 {
                let (stream, _) = listener.accept().unwrap();
                serve_connection(stream, |cmd, _params| {
                    if cmd == "render_frame_at" {
                        BridgeReply {
                            ok: true,
                            data: json!({
                                "mimeType": "image/png",
                                "base64": "iVBORw0KGgo=",
                                "width": 1280,
                                "height": 720
                            }),
                            error: None,
                        }
                    } else {
                        BridgeReply {
                            ok: true,
                            data: json!({ "count": 1, "notes": [{ "id": "r-001" }] }),
                            error: None,
                        }
                    }
                });
            }
        });

        let mut s1 = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        s1.write_all(b"GET /api/frame?t=10&format=png HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n")
            .unwrap();
        let mut resp1 = Vec::new();
        s1.read_to_end(&mut resp1).unwrap();
        let split_pos = resp1.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let hdr1 = std::str::from_utf8(&resp1[..split_pos]).unwrap();
        let body1 = &resp1[split_pos + 4..];
        assert!(hdr1.contains("200 OK"));
        assert!(hdr1.contains("image/png"));
        assert_eq!(&body1[0..8], &[137, 80, 78, 71, 13, 10, 26, 10]);

        let mut s2 = TcpStream::connect(format!("127.0.0.1:{port}")).unwrap();
        let rpc_body = br#"{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"review_list_notes","arguments":{"status":"open"}}}"#;
        let req2 = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            rpc_body.len()
        );
        s2.write_all(req2.as_bytes()).unwrap();
        s2.write_all(rpc_body).unwrap();
        let mut resp2 = String::new();
        s2.read_to_string(&mut resp2).unwrap();
        assert!(resp2.contains("200 OK"));
        assert!(resp2.contains("r-001"));

        srv.join().unwrap();
    }

    #[test]
    fn exposes_and_invokes_dynamic_plugin_tools_via_mcp_and_rest() {
        let noop = |_cmd: &str, _p: Value| BridgeReply {
            ok: true,
            data: json!({ "ok": true }),
            error: None,
        };
        let list_plugins = || {
            vec![crate::plugins::PluginAgentTool {
                plugin_id: "beat-lab".to_string(),
                name: "analyze_beats".to_string(),
                mcp_name: "plugin__beat_lab__analyze_beats".to_string(),
                description: "Detect audio beat timestamps".to_string(),
                input_schema: json!({
                    "type": "object",
                    "properties": { "path": { "type": "string" } },
                    "required": ["path"]
                }),
                endpoint: None,
                method: "POST".to_string(),
                timeout_secs: 60,
                source: "live".to_string(),
                running: true,
            }]
        };
        let invoke_plugin = |target: &str, explicit: Option<&str>, args: Value| -> Result<Value, String> {
            match explicit {
                None => {
                    assert_eq!(target, "plugin__beat_lab__analyze_beats");
                    Ok(json!({ "ok": true, "bpm": 124, "path": args["path"] }))
                }
                Some(tname) => {
                    assert_eq!(target, "beat-lab");
                    assert_eq!(tname, "analyze_beats");
                    Ok(json!({ "ok": true, "bpm": 124, "via": "rest" }))
                }
            }
        };

        let list_out = handle_http_request_with_plugins(
            "POST",
            "/mcp",
            br#"{"jsonrpc":"2.0","id":11,"method":"tools/list"}"#,
            &noop,
            &list_plugins,
            &invoke_plugin,
            true,
        );
        assert_eq!(list_out.status_code, 200);
        let list_val: Value = serde_json::from_slice(&list_out.body).unwrap();
        let tools = list_val["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 41);
        assert!(tools.iter().any(|t| t["name"] == "plugin__beat_lab__analyze_beats"));

        let call_out = handle_http_request_with_plugins(
            "POST",
            "/mcp",
            br#"{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"plugin__beat_lab__analyze_beats","arguments":{"path":"bgm.wav"}}}"#,
            &noop,
            &list_plugins,
            &invoke_plugin,
            true,
        );
        assert_eq!(call_out.status_code, 200);
        let call_val: Value = serde_json::from_slice(&call_out.body).unwrap();
        assert_eq!(call_val["result"]["structuredContent"]["bpm"], 124);
        let text = call_val["result"]["content"][0]["text"].as_str().unwrap();
        assert!(text.contains("\"bpm\": 124"));
        assert!(text.contains("bgm.wav"));

        let rest_list = handle_http_request_with_plugins(
            "GET",
            "/api/plugins/tools",
            b"",
            &noop,
            &list_plugins,
            &invoke_plugin,
            false,
        );
        assert_eq!(rest_list.status_code, 200);
        let rest_list_val: Value = serde_json::from_slice(&rest_list.body).unwrap();
        assert_eq!(rest_list_val["count"], 1);

        let rest_call = handle_http_request_with_plugins(
            "POST",
            "/api/plugins/beat-lab/tools/analyze_beats",
            br#"{"path":"bgm.wav"}"#,
            &noop,
            &list_plugins,
            &invoke_plugin,
            false,
        );
        assert_eq!(rest_call.status_code, 200);
        let rest_call_val: Value = serde_json::from_slice(&rest_call.body).unwrap();
        assert_eq!(rest_call_val["via"], "rest");
    }

    #[test]
    fn diagnoses_non_utf8_and_invalid_json_bodies_clearly() {
        let noop = |_cmd: &str, _p: Value| BridgeReply {
            ok: true,
            data: json!({ "ok": true }),
            error: None,
        };

        // 1. GBK-encoded Chinese path bytes: {"path":"E:/测试.mappie.json"} where 测试 = \xb2\xe2\xca\xd4
        let mut gbk_body = br#"{"path":"E:/"#.to_vec();
        gbk_body.extend_from_slice(&[0xb2, 0xe2, 0xca, 0xd4]);
        gbk_body.extend_from_slice(br#".mappie.json"}"#);

        let gbk_out = handle_http_request("POST", "/api/project/open", &gbk_body, &noop);
        assert_eq!(gbk_out.status_code, 400);
        let gbk_val: Value = serde_json::from_slice(&gbk_out.body).unwrap();
        assert_eq!(gbk_val["errorCode"], "INVALID_UTF8_BODY");
        assert!(gbk_val["error"].as_str().unwrap().contains("UTF-8"));

        // 2. Unescaped Windows backslash JSON: {"path":"C:\中文\a.json"}
        let bad_json = r#"{"path":"C:\中文\a.json"}"#.as_bytes();
        let json_out_err = handle_http_request("POST", "/api/project/open", bad_json, &noop);
        assert_eq!(json_out_err.status_code, 400);
        let json_val: Value = serde_json::from_slice(&json_out_err.body).unwrap();
        assert_eq!(json_val["errorCode"], "INVALID_JSON_BODY");

        // 3. Valid UTF-8 Chinese path in POST body & GET query string
        let ok_post = handle_http_request(
            "POST",
            "/api/project/open",
            r#"{"path":"E:/视频/工程.mappie.json"}"#.as_bytes(),
            &|cmd, params| {
                assert_eq!(cmd, "project_open_file");
                assert_eq!(params["path"], "E:/视频/工程.mappie.json");
                BridgeReply {
                    ok: true,
                    data: json!({ "ok": true }),
                    error: None,
                }
            },
        );
        assert_eq!(ok_post.status_code, 200);

        let ok_get = handle_http_request(
            "GET",
            "/api/media/probe?path=E%3A%2F%E8%A7%86%E9%A2%91%2F%E6%B5%8B%E8%AF%95.mp4",
            b"",
            &|cmd, params| {
                assert_eq!(cmd, "media_probe");
                assert_eq!(params["path"], "E:/视频/测试.mp4");
                BridgeReply {
                    ok: true,
                    data: json!({ "exists": true }),
                    error: None,
                }
            },
        );
        assert_eq!(ok_get.status_code, 200);
    }

    #[test]
    fn exposes_task_center_and_export_queue_mcp_and_rest_routes() {
        let tools = mcp_tools_schema();
        let arr = tools.as_array().unwrap();
        for expected in [
            "export_list_jobs",
            "export_retry_job",
            "tasks_list",
            "tasks_status",
            "tasks_cancel",
            "tasks_retry",
            "tasks_config",
        ] {
            assert!(
                arr.iter().any(|t| t["name"] == expected),
                "missing MCP tool: {expected}"
            );
        }

        let noop = |_: &str, _: Value| BridgeReply {
            ok: true,
            data: json!({}),
            error: None,
        };

        let jobs_out = handle_http_request("GET", "/api/export/jobs", b"", &noop);
        assert_eq!(jobs_out.status_code, 200);
        let jobs_val: Value = serde_json::from_slice(&jobs_out.body).unwrap();
        assert!(jobs_val["jobs"].is_array());
        assert!(jobs_val["summary"].is_object());

        let tasks_out = handle_http_request("GET", "/api/tasks", b"", &noop);
        assert_eq!(tasks_out.status_code, 200);
        let tasks_val: Value = serde_json::from_slice(&tasks_out.body).unwrap();
        assert!(tasks_val["tasks"].is_array());

        let cfg_post = handle_http_request(
            "POST",
            "/api/tasks/config",
            br#"{"maxConcurrentExports":2,"maxConcurrentAi":3}"#,
            &noop,
        );
        assert_eq!(cfg_post.status_code, 200);
        let cfg_val: Value = serde_json::from_slice(&cfg_post.body).unwrap();
        assert_eq!(cfg_val["maxConcurrentExports"], 2);
        assert_eq!(cfg_val["maxConcurrentAi"], 3);

        // Reset back to default 1 / 2
        let _ = handle_http_request(
            "POST",
            "/api/tasks/config",
            br#"{"maxConcurrentExports":1,"maxConcurrentAi":2}"#,
            &noop,
        );

        // Verify projectPath query forwarding on GET /api/frame and GET /api/project/context
        let frame_out = handle_http_request(
            "GET",
            "/api/frame?t=3.5&projectPath=%2Ftmp%2Fother.mappie.json",
            b"",
            &|cmd, params| {
                assert_eq!(cmd, "render_frame_at");
                assert_eq!(params["projectPath"], "/tmp/other.mappie.json");
                BridgeReply {
                    ok: true,
                    data: json!({ "width": 1280 }),
                    error: None,
                }
            },
        );
        assert_eq!(frame_out.status_code, 200);
    }
}
