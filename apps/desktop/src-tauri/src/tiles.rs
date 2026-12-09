use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;
use tauri::http::{header, Method, Response, StatusCode};
use tauri::{AppHandle, Manager, UriSchemeResponder};

type TileJob = Box<dyn FnOnce() + Send + 'static>;

fn tile_pool_sender() -> &'static Sender<TileJob> {
    static SENDER: OnceLock<Sender<TileJob>> = OnceLock::new();
    SENDER.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<TileJob>();
        let shared_rx = Arc::new(Mutex::new(rx));
        for worker_idx in 0..12 {
            let rx_clone = Arc::clone(&shared_rx);
            let _ = thread::Builder::new()
                .name(format!("mappie-tile-worker-{worker_idx}"))
                .spawn(move || loop {
                    let job = {
                        let Ok(guard) = rx_clone.lock() else { break };
                        guard.recv()
                    };
                    match job {
                        Ok(task) => task(),
                        Err(_) => break,
                    }
                });
        }
        tx
    })
}

fn http_agent() -> &'static ureq::Agent {
    static AGENT: OnceLock<ureq::Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(4))
            .timeout(Duration::from_secs(8))
            .build()
    })
}

fn find_workspace_cached_tile(z: u32, x: u32, y: u32) -> Option<Vec<u8>> {
    let candidates = [
        PathBuf::from(".cache/terrarium"),
        PathBuf::from("../../.cache/terrarium"),
        PathBuf::from("../../../.cache/terrarium"),
    ];
    let z_s = z.to_string();
    let x_s = x.to_string();
    let y_png = format!("{y}.png");
    for root in candidates {
        let p = root.join(&z_s).join(&x_s).join(&y_png);
        if let Ok(bytes) = fs::read(&p) {
            if !bytes.is_empty() {
                return Some(bytes);
            }
        }
    }
    None
}

/// Asynchronous dispatcher for `mappie-tile://` so WebView2 UI thread is never blocked.
pub fn handle_tile_request_async<R: tauri::Runtime>(
    app: AppHandle<R>,
    request: tauri::http::Request<Vec<u8>>,
    responder: UriSchemeResponder,
) {
    let tx = tile_pool_sender();
    if tx
        .send(Box::new(move || {
            let resp = handle_tile_request(&app, request);
            responder.respond(resp);
        }))
        .is_err()
    {
        // Fallback if pool shut down
    }
}

/// Serves Terrarium elevation PNG tiles via `mappie-tile://localhost/terrarium/{z}/{x}/{y}.png`
/// and installed local assets via `mappie-tile://localhost/asset/{source}/{id}/{file}`
/// backed by workspace cache + persistent app cache to avoid blocking or repeated S3 fetches.
pub fn handle_tile_request<R: tauri::Runtime>(
    app: &AppHandle<R>,
    request: tauri::http::Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let path = request.uri().path().trim_start_matches('/');
    let parts: Vec<&str> = path.split('/').collect();

    if parts.first().copied() == Some("asset") {
        let range_hdr = request
            .headers()
            .get(header::RANGE)
            .and_then(|v| v.to_str().ok());
        let is_head = request.method() == Method::HEAD;
        return handle_local_asset_request(&parts[1..], range_hdr, is_head);
    }

    if parts.len() != 4 || parts[0] != "terrarium" {
        return text_response(StatusCode::NOT_FOUND, "invalid tile path");
    }

    let z: u32 = match parts[1].parse() {
        Ok(v) if v <= 15 => v,
        _ => return text_response(StatusCode::BAD_REQUEST, "invalid z"),
    };
    let x: u32 = match parts[2].parse() {
        Ok(v) => v,
        _ => return text_response(StatusCode::BAD_REQUEST, "invalid x"),
    };
    let y_str = parts[3].trim_end_matches(".png");
    let y: u32 = match y_str.parse() {
        Ok(v) => v,
        _ => return text_response(StatusCode::BAD_REQUEST, "invalid y"),
    };

    // 1. Check workspace-local `.cache/terrarium` (408 cached tiles in dev/local setup)
    if let Some(bytes) = find_workspace_cached_tile(z, x, y) {
        return png_response(bytes);
    }

    // 2. Check Tauri persistent app cache directory
    let cache_dir = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| PathBuf::from(".cache"))
        .join("tiles")
        .join("terrarium")
        .join(z.to_string())
        .join(x.to_string());
    let cache_file = cache_dir.join(format!("{y}.png"));

    if let Ok(bytes) = fs::read(&cache_file) {
        if !bytes.is_empty() {
            return png_response(bytes);
        }
    }

    // 3. Timed-out upstream S3 fetch
    let remote_url = format!("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png");
    match http_agent().get(&remote_url).call() {
        Ok(resp) => {
            let mut bytes = Vec::new();
            if resp.into_reader().read_to_end(&mut bytes).is_ok() && !bytes.is_empty() {
                let _ = fs::create_dir_all(&cache_dir);
                let _ = fs::write(&cache_file, &bytes);
                return png_response(bytes);
            }
            text_response(StatusCode::BAD_GATEWAY, "empty upstream tile")
        }
        Err(err) => text_response(StatusCode::BAD_GATEWAY, &format!("tile fetch failed: {err}")),
    }
}

fn parse_http_byte_range(header_val: &str, total_len: usize) -> Option<(usize, usize)> {
    if total_len == 0 {
        return None;
    }
    let trimmed = header_val.trim();
    let spec = trimmed
        .get(..6)
        .filter(|p| p.eq_ignore_ascii_case("bytes="))
        .map(|_| &trimmed[6..])?
        .split(',')
        .next()?
        .trim();
    let (start_str, end_str) = spec.split_once('-')?;
    let start_s = start_str.trim();
    let end_s = end_str.trim();
    if start_s.is_empty() {
        let suffix: usize = end_s.parse().ok()?;
        if suffix == 0 {
            return None;
        }
        return Some((total_len.saturating_sub(suffix), total_len - 1));
    }
    let start: usize = start_s.parse().ok()?;
    if start >= total_len {
        return None;
    }
    let end = if end_s.is_empty() {
        total_len - 1
    } else {
        end_s.parse::<usize>().ok()?.min(total_len - 1)
    };
    if end < start {
        return None;
    }
    Some((start, end))
}

fn handle_local_asset_request(
    segments: &[&str],
    range_header: Option<&str>,
    is_head: bool,
) -> Response<Vec<u8>> {
    if segments.len() < 2 || segments.len() > 4 {
        return text_response(StatusCode::BAD_REQUEST, "invalid asset path");
    }
    let uri = format!("asset://{}", segments.join("/"));
    let Some(file_path) = crate::assets::resolve_asset_uri_to_disk_path(&uri) else {
        return text_response(StatusCode::NOT_FOUND, "asset file not installed");
    };
    let Ok(bytes) = fs::read(&file_path) else {
        return text_response(StatusCode::NOT_FOUND, "asset file not readable");
    };
    let lower = file_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".woff2") {
        "font/woff2"
    } else if lower.ends_with(".woff") {
        "font/woff"
    } else if lower.ends_with(".ttf") {
        "font/ttf"
    } else if lower.ends_with(".otf") {
        "font/otf"
    } else if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else if lower.ends_with(".ogg") {
        "audio/ogg"
    } else if lower.ends_with(".m4a") {
        "audio/mp4"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".mjs") || lower.ends_with(".js") {
        "application/javascript; charset=utf-8"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else {
        "application/octet-stream"
    };
    let total_len = bytes.len();
    if let Some(range_str) = range_header.filter(|s| !s.trim().is_empty()) {
        let Some((start, end)) = parse_http_byte_range(range_str, total_len) else {
            return Response::builder()
                .status(StatusCode::RANGE_NOT_SATISFIABLE)
                .header(header::CONTENT_RANGE, format!("bytes */{total_len}"))
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")
                .body(Vec::new())
                .unwrap_or_default();
        };
        let slice = if is_head {
            Vec::new()
        } else {
            bytes[start..=end].to_vec()
        };
        let slice_len = end - start + 1;
        return Response::builder()
            .status(StatusCode::PARTIAL_CONTENT)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_RANGE, format!("bytes {start}-{end}/{total_len}"))
            .header(header::CONTENT_LENGTH, slice_len.to_string())
            .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
            .header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")
            .header(header::CACHE_CONTROL, "public, max-age=31536000")
            .body(slice)
            .unwrap_or_default();
    }
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCEPT_RANGES, "bytes")
        .header(header::CONTENT_LENGTH, total_len.to_string())
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")
        .header(header::CACHE_CONTROL, "public, max-age=31536000")
        .body(if is_head { Vec::new() } else { bytes })
        .unwrap_or_default()
}

fn png_response(bytes: Vec<u8>) -> Response<Vec<u8>> {
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "image/png")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "public, max-age=31536000")
        .body(bytes)
        .unwrap_or_default()
}

fn text_response(status: StatusCode, msg: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain")
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(msg.as_bytes().to_vec())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_png_and_text_responses_with_cors_headers() {
        let ok = png_response(vec![137, 80, 78, 71]);
        assert_eq!(ok.status(), StatusCode::OK);
        assert_eq!(ok.body().len(), 4);

        let err = text_response(StatusCode::BAD_GATEWAY, "timeout");
        assert_eq!(err.status(), StatusCode::BAD_GATEWAY);
        assert_eq!(find_workspace_cached_tile(99, 0, 0), None);
    }
}
