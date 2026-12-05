use std::fs;
use std::io::Read;
use std::path::PathBuf;
use tauri::http::{header, Response, StatusCode};
use tauri::Manager;

/// Serves Terrarium elevation PNG tiles via `mappie-tile://localhost/terrarium/{z}/{x}/{y}.png`
/// backed by persistent local disk cache to avoid repeated S3 fetches.
pub fn handle_tile_request<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    request: tauri::http::Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    let path = request.uri().path().trim_start_matches('/');
    let parts: Vec<&str> = path.split('/').collect();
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

    let remote_url = format!("https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png");
    match ureq::get(&remote_url).call() {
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
