//! Dedicated background WebView render workers for Pie AICut.
//!
//! Each worker runs an isolated `MappieEngine` + WebGPU context in its own tiny,
//! click-through, non-focused, taskbar-hidden WebView window so:
//! 1. Full MP4 exports run in the background without blocking main-window editing,
//!    timeline scrubbing, live playback, or project switching ("edit while exporting").
//! 2. External `projectPath` visual inspections (`render_frame_at`, `render_strip`,
//!    `render_preview_clip`, `layout_dump`) execute in `render-worker-inspect` without
//!    switching the active Studio project or colliding with ongoing exports.
//! 3. Keeping the tiny transparent window visible helps the compositor present video frames.
//!    On macOS, the worker also opts out of WKWebView's inactive scheduling policy.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::Duration;
use tauri::{
    window::Color, AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder,
};

pub const RENDER_WORKER_INSPECT_ID: &str = "render-worker-inspect";
pub const RENDER_WORKER_EXPORT_EVENT: &str = "pie-aicut://render-worker-export";
pub const RENDER_WORKER_CANCEL_EVENT: &str = "pie-aicut://render-worker-cancel";
pub const RENDER_WORKER_INSPECT_EVENT: &str = "pie-aicut://render-worker-inspect";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderWorkerInspectRequest {
    pub request_id: String,
    pub worker_id: String,
    pub command: String,
    pub payload: Value,
}

#[derive(Debug, Clone)]
pub struct RenderWorkerInspectReply {
    pub ok: bool,
    pub data: Value,
    pub error: Option<String>,
}

struct WorkerRegistry {
    ready_workers: HashSet<String>,
    ready_waiters: HashMap<String, Vec<mpsc::Sender<()>>>,
}

static WORKER_REG: OnceLock<Mutex<WorkerRegistry>> = OnceLock::new();
static INSPECT_PENDING: OnceLock<Mutex<HashMap<String, mpsc::Sender<RenderWorkerInspectReply>>>> =
    OnceLock::new();
static NEXT_INSPECT_REQ: AtomicU64 = AtomicU64::new(1);

fn registry() -> &'static Mutex<WorkerRegistry> {
    WORKER_REG.get_or_init(|| {
        Mutex::new(WorkerRegistry {
            ready_workers: HashSet::new(),
            ready_waiters: HashMap::new(),
        })
    })
}

fn inspect_pending() -> &'static Mutex<HashMap<String, mpsc::Sender<RenderWorkerInspectReply>>> {
    INSPECT_PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn export_worker_id_for_slot(slot_index: usize) -> String {
    let clamped = slot_index.clamp(1, 3);
    format!("render-worker-{clamped}")
}

pub fn is_valid_worker_id(worker_id: &str) -> bool {
    matches!(
        worker_id,
        "render-worker-1" | "render-worker-2" | "render-worker-3" | "render-worker-inspect"
    )
}

fn compute_corner_position<R: tauri::Runtime>(app: &AppHandle<R>) -> (f64, f64) {
    if let Ok(Some(monitor)) = app.primary_monitor() {
        let scale = monitor.scale_factor().max(1.0);
        let size = monitor.size();
        let pos = monitor.position();
        let x = (pos.x as f64 / scale) + (size.width as f64 / scale) - 10.0;
        let y = (pos.y as f64 / scale) + (size.height as f64 / scale) - 10.0;
        return (x.max(0.0), y.max(0.0));
    }
    (0.0, 0.0)
}

/// Ensure the requested render worker WebView window exists and has completed its engine handshake.
pub fn ensure_render_worker_ready<R: tauri::Runtime>(
    app: &AppHandle<R>,
    worker_id: &str,
    timeout: Duration,
) -> Result<(), String> {
    if !is_valid_worker_id(worker_id) {
        return Err(format!("Unsupported render worker id: {worker_id}"));
    }

    // Fast path: already created and marked ready
    if app.get_webview_window(worker_id).is_some() {
        let is_ready = registry()
            .lock()
            .map(|g| g.ready_workers.contains(worker_id))
            .unwrap_or(false);
        if is_ready {
            return Ok(());
        }
    } else if let Ok(mut g) = registry().lock() {
        g.ready_workers.remove(worker_id);
    }

    let (tx, rx) = mpsc::channel::<()>();
    {
        let mut g = registry()
            .lock()
            .map_err(|_| "Render worker registry poisoned")?;
        if g.ready_workers.contains(worker_id) && app.get_webview_window(worker_id).is_some() {
            return Ok(());
        }
        g.ready_waiters
            .entry(worker_id.to_string())
            .or_default()
            .push(tx);
    }

    if app.get_webview_window(worker_id).is_none() {
        let (x, y) = compute_corner_position(app);
        let url_str = format!("index.html?mode=render-worker&workerId={worker_id}");
        let builder = WebviewWindowBuilder::new(app, worker_id, WebviewUrl::App(url_str.into()))
            .title(format!("Pie AICut {worker_id}"))
            .inner_size(8.0, 8.0)
            .position(x, y)
            .decorations(false)
            .transparent(true)
            .background_color(Color(0, 0, 0, 0))
            .skip_taskbar(true)
            .resizable(false)
            .shadow(false)
            .focused(false)
            .visible(true);
        let builder = if cfg!(target_os = "macos") {
            // An unobtrusive worker can still be scheduled as inactive by WebKit.
            builder
                .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        } else {
            builder
        };

        let win = builder
            .build()
            .map_err(|e| format!("Failed to spawn render worker {worker_id}: {e}"))?;
        let _ = win.set_ignore_cursor_events(true);

        // Clean up ready flag if the worker window is ever closed externally
        let wid = worker_id.to_string();
        win.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                if let Ok(mut g) = registry().lock() {
                    g.ready_workers.remove(&wid);
                    g.ready_waiters.remove(&wid);
                }
                if wid != RENDER_WORKER_INSPECT_ID {
                    crate::tasks::global_task_manager().worker_destroyed(&wid);
                }
            }
        });
    }

    rx.recv_timeout(timeout)
        .map_err(|_| format!("Timed out waiting for background render worker '{worker_id}' to initialize"))
}

/// Dispatch an off-screen inspection command (`render_frame_at`, `render_strip`,
/// `render_preview_clip`, `layout_dump`) to `render-worker-inspect`.
pub fn dispatch_inspect_job<R: tauri::Runtime>(
    app: &AppHandle<R>,
    command: &str,
    payload: Value,
    timeout: Duration,
) -> Result<Value, String> {
    ensure_render_worker_ready(app, RENDER_WORKER_INSPECT_ID, Duration::from_secs(20))?;

    let seq = NEXT_INSPECT_REQ.fetch_add(1, Ordering::Relaxed);
    let request_id = format!("rwi-{}-{seq}", std::process::id());
    let (tx, rx) = mpsc::channel::<RenderWorkerInspectReply>();
    {
        let mut map = inspect_pending()
            .lock()
            .map_err(|_| "Inspect pending map poisoned")?;
        map.insert(request_id.clone(), tx);
    }

    let req = RenderWorkerInspectRequest {
        request_id: request_id.clone(),
        worker_id: RENDER_WORKER_INSPECT_ID.to_string(),
        command: command.to_string(),
        payload,
    };

    if let Err(err) = app.emit_to(RENDER_WORKER_INSPECT_ID, RENDER_WORKER_INSPECT_EVENT, req) {
        if let Ok(mut map) = inspect_pending().lock() {
            map.remove(&request_id);
        }
        return Err(format!("Failed to dispatch inspect request to render worker: {err}"));
    }

    match rx.recv_timeout(timeout) {
        Ok(reply) => {
            if reply.ok {
                Ok(reply.data)
            } else {
                Err(reply
                    .error
                    .unwrap_or_else(|| "Render worker inspect command failed".to_string()))
            }
        }
        Err(_) => {
            if let Ok(mut map) = inspect_pending().lock() {
                map.remove(&request_id);
            }
            Err(format!("Render worker inspect '{command}' timed out"))
        }
    }
}

pub fn close_all_render_workers<R: tauri::Runtime>(app: &AppHandle<R>) {
    crate::tasks::global_task_manager().shutdown_exports();
    for label in [
        "render-worker-1",
        "render-worker-2",
        "render-worker-3",
        RENDER_WORKER_INSPECT_ID,
    ] {
        if let Some(win) = app.get_webview_window(label) {
            let _ = win.close();
        }
    }
    if let Ok(mut g) = registry().lock() {
        g.ready_workers.clear();
        g.ready_waiters.clear();
    }
}

#[tauri::command]
pub fn render_worker_ready(worker_id: String) -> Result<(), String> {
    let waiters = {
        let mut g = registry()
            .lock()
            .map_err(|_| "Render worker registry poisoned")?;
        g.ready_workers.insert(worker_id.clone());
        g.ready_waiters.remove(&worker_id).unwrap_or_default()
    };
    for tx in waiters {
        let _ = tx.send(());
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderWorkerInspectResponsePayload {
    pub request_id: String,
    pub ok: bool,
    pub data: Value,
    pub error: Option<String>,
}

#[tauri::command]
pub fn render_worker_inspect_respond(
    payload: RenderWorkerInspectResponsePayload,
) -> Result<(), String> {
    let sender = {
        let mut map = inspect_pending()
            .lock()
            .map_err(|_| "Inspect pending map poisoned")?;
        map.remove(&payload.request_id)
    };
    if let Some(tx) = sender {
        let _ = tx.send(RenderWorkerInspectReply {
            ok: payload.ok,
            data: payload.data,
            error: payload.error,
        });
    }
    Ok(())
}

#[tauri::command]
pub async fn render_worker_dispatch_inspect(
    app: AppHandle,
    command: String,
    payload: Value,
) -> Result<Value, String> {
    let timeout_secs = match command.as_str() {
        "render_preview_clip" => 120,
        "render_strip" => 60,
        _ => 45,
    };
    tauri::async_runtime::spawn_blocking(move || {
        dispatch_inspect_job(&app, &command, payload, Duration::from_secs(timeout_secs))
    })
    .await
    .map_err(|e| format!("render_worker_dispatch_inspect failed: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_worker_ids_and_slots() {
        assert_eq!(export_worker_id_for_slot(0), "render-worker-1");
        assert_eq!(export_worker_id_for_slot(1), "render-worker-1");
        assert_eq!(export_worker_id_for_slot(2), "render-worker-2");
        assert_eq!(export_worker_id_for_slot(99), "render-worker-3");
        assert!(is_valid_worker_id("render-worker-1"));
        assert!(is_valid_worker_id("render-worker-inspect"));
        assert!(!is_valid_worker_id("arbitrary-window"));
    }
}
