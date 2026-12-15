// The MCP tool catalogue in agent_bridge.rs is one large `json!` literal.
#![recursion_limit = "256"]

mod agent_bridge;
mod assets;
mod audio_mix;
mod audio_qc;
mod beats;
mod downloads;
mod export;
mod ffmpeg;
mod inspect_media;
mod keep_awake;
mod local_ai;
mod media_proxy;
mod plugins;
mod project_io;
mod recorder_window;
mod render_worker;
mod tasks;
mod tiles;
mod transcribe;
mod updater;

#[cfg(target_os = "macos")]
fn setup_macos_menu(app: &tauri::App) -> tauri::Result<()> {
    use tauri::menu::{Menu, PredefinedMenuItem, Submenu};

    let handle = app.handle();
    let app_submenu = Submenu::with_items(
        handle,
        "Pie AICut",
        true,
        &[
            &PredefinedMenuItem::about(handle, Some("关于 Pie AICut"), None)?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::services(handle, None)?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::hide(handle, None)?,
            &PredefinedMenuItem::hide_others(handle, None)?,
            &PredefinedMenuItem::show_all(handle, None)?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::quit(handle, None)?,
        ],
    )?;

    let edit_submenu = Submenu::with_items(
        handle,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(handle, None)?,
            &PredefinedMenuItem::redo(handle, None)?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::cut(handle, None)?,
            &PredefinedMenuItem::copy(handle, None)?,
            &PredefinedMenuItem::paste(handle, None)?,
            &PredefinedMenuItem::select_all(handle, None)?,
        ],
    )?;

    let window_submenu = Submenu::with_items(
        handle,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(handle, None)?,
            &PredefinedMenuItem::maximize(handle, None)?,
            &PredefinedMenuItem::fullscreen(handle, None)?,
            &PredefinedMenuItem::separator(handle)?,
            &PredefinedMenuItem::close_window(handle, None)?,
        ],
    )?;

    let menu = Menu::with_items(handle, &[&app_submenu, &edit_submenu, &window_submenu])?;
    app.set_menu(menu)?;
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct HubRuntimeInfo {
    version: String,
    os: String,
    arch: String,
    offline_env: bool,
    api_base_override: Option<String>,
}

#[tauri::command]
fn get_hub_runtime_info() -> HubRuntimeInfo {
    let offline_env = std::env::var("PIE_AICUT_OFFLINE")
        .ok()
        .map(|v| {
            let trimmed = v.trim().to_ascii_lowercase();
            matches!(trimmed.as_str(), "1" | "true" | "yes" | "on")
        })
        .unwrap_or(false);
    let api_base_override = std::env::var("PIE_AICUT_HUB_URL")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| v.starts_with("http://") || v.starts_with("https://"));

    HubRuntimeInfo {
        version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        offline_env,
        api_base_override,
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("https://") || trimmed.starts_with("http://")) {
        return Err("Only http(s) URLs are allowed".into());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open URL: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn reveal_in_explorer(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Empty path".into());
    }
    let p = std::path::Path::new(trimmed);
    let target = if p.exists() {
        p.to_path_buf()
    } else if let Some(parent) = p.parent().filter(|par| par.exists()) {
        parent.to_path_buf()
    } else {
        return Err(format!("Path does not exist: {trimmed}"));
    };
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let mut win_path = target.to_string_lossy().replace('/', "\\");
        if let Some(stripped) = win_path.strip_prefix(r"\\?\") {
            win_path = stripped.to_string();
        }
        let mut cmd = std::process::Command::new("explorer.exe");
        if target.is_dir() {
            cmd.arg(&win_path);
        } else {
            // explorer.exe rejects `"/select,C:\path with spaces"` (which Rust's `.arg()` produces
            // when a single arg contains spaces). Passing `/select,"<path>"` via `raw_arg` ensures
            // Explorer opens the exact folder and highlights the file instead of falling back to Documents.
            let safe_path = win_path.replace('"', "");
            cmd.raw_arg(format!("/select,\"{safe_path}\""));
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to reveal in Explorer: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if target.is_dir() {
            cmd.arg(&target);
        } else {
            cmd.args(["-R"]).arg(&target);
        }
        cmd.spawn()
            .map_err(|e| format!("Failed to reveal in Finder: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        let dir = if target.is_dir() {
            target.as_path()
        } else {
            target.parent().unwrap_or(target.as_path())
        };
        std::process::Command::new("xdg-open")
            .arg(dir)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
fn open_local_path(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Empty path".into());
    }
    let p = std::path::Path::new(trimmed);
    if !p.is_file() {
        return Err(format!("File does not exist: {trimmed}"));
    }
    #[cfg(target_os = "windows")]
    {
        let win_path = trimmed.replace('/', "\\");
        std::process::Command::new("explorer.exe")
            .arg(&win_path)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(trimmed)
            .spawn()
            .map_err(|e| format!("Failed to open file: {e}"))?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            #[cfg(target_os = "macos")]
            setup_macos_menu(app)?;
            downloads::init_download_manager(app.handle().clone());
            tasks::init_task_manager(app.handle().clone());
            agent_bridge::start_agent_bridge(app.handle().clone());
            Ok(())
        })
        .register_asynchronous_uri_scheme_protocol("mappie-tile", |ctx, request, responder| {
            tiles::handle_tile_request_async(ctx.app_handle().clone(), request, responder);
        })
        .invoke_handler(tauri::generate_handler![
            get_hub_runtime_info,
            open_external_url,
            reveal_in_explorer,
            open_local_path,
            updater::updater_check,
            updater::updater_install_and_restart,
            updater::updater_restart,
            downloads::downloads_list,
            downloads::downloads_enqueue_asset,
            downloads::downloads_enqueue_plugin,
            downloads::downloads_enqueue_app_update,
            downloads::downloads_enqueue_ffmpeg,
            downloads::downloads_enqueue_file,
            downloads::downloads_cancel,
            downloads::downloads_retry,
            downloads::downloads_remove,
            downloads::downloads_clear_finished,
            plugins::plugins_get_root_dir,
            plugins::plugins_default_recording_dir,
            plugins::plugins_list_installed,
            plugins::plugins_list_registries,
            plugins::plugins_save_registries,
            plugins::plugins_fetch_registry,
            plugins::plugins_import_archive,
            plugins::plugins_uninstall,
            plugins::plugins_start,
            plugins::plugins_stop,
            plugins::plugins_runtime_status,
            plugins::plugins_ipc_call,
            plugins::plugins_list_agent_tools,
            recorder_window::recorder_bar_open,
            recorder_window::recorder_bar_close,
            recorder_window::recorder_bar_resize,
            recorder_window::recorder_bar_minimize_main,
            recorder_window::recorder_bar_restore_main,
            recorder_window::recorder_bar_request_import,
            recorder_window::recorder_bar_open_plugins,
            recorder_window::pick_directory,
            ffmpeg::probe_ffmpeg,
            export::export_start,
            export::export_finish,
            export::export_cancel,
            export::export_default_output_path,
            render_worker::render_worker_ready,
            render_worker::render_worker_inspect_respond,
            render_worker::render_worker_dispatch_inspect,
            tasks::tasks_list,
            tasks::tasks_get,
            tasks::tasks_get_config,
            tasks::tasks_set_config,
            tasks::tasks_enqueue_export,
            tasks::tasks_wait_for,
            tasks::tasks_report_export_progress,
            tasks::tasks_complete_export,
            tasks::tasks_fail_export,
            tasks::tasks_cancel,
            tasks::tasks_retry,
            tasks::tasks_remove,
            tasks::tasks_clear_finished,
            tasks::tasks_enqueue_ai,
            audio_mix::mix_audio_and_mux,
            audio_qc::analyze_audio_qc,
            audio_qc::detect_audio_silences,
            beats::analyze_music_beats,
            media_proxy::ensure_video_proxy,
            transcribe::probe_asr,
            transcribe::transcribe_media,
            local_ai::local_ai_status,
            local_ai::local_ai_save_config,
            local_ai::local_ai_download_runtime,
            local_ai::local_ai_download_model,
            local_ai::local_ai_delete_model,
            local_ai::local_ai_start_vlm,
            local_ai::local_ai_stop_vlm,
            local_ai::media_index_visual,
            local_ai::media_analyze_talking_head,
            local_ai::local_ai_tts_list_voices,
            local_ai::media_synthesize_voice,
            local_ai::local_ai_get_pronunciations,
            local_ai::local_ai_save_pronunciations,
            project_io::read_text_file,
            project_io::create_project_file,
            project_io::write_text_file,
            project_io::get_file_mtime,
            project_io::check_media_files_exist,
            project_io::pick_media_file,
            project_io::resolve_workspace_review_paths,
            project_io::load_xinhai_sample,
            agent_bridge::get_bridge_info,
            agent_bridge::agent_bridge_respond,
            assets::assets_scan_installed,
            assets::assets_get_root_dir,
            assets::assets_list_registries,
            assets::assets_save_registries,
            assets::assets_fetch_registry,
            assets::assets_create_local,
            assets::assets_install_remote,
            assets::assets_delete_installed,
            assets::assets_read_motion_bundle,
            assets::assets_list_code_trust,
            assets::assets_set_code_trust,
            inspect_media::inspect_write_scratch_base64,
            inspect_media::materialize_sfx_wav,
            inspect_media::inspect_probe_media,
            inspect_media::inspect_render_audio_clip,
            inspect_media::inspect_encode_preview_clip,
            inspect_media::inspect_audio_tracks_qc,
            audio_mix::qc::inspect_audio_mix_qc,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Pie AICut")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                recorder_window::stop_global_hotkeys();
                render_worker::close_all_render_workers(app_handle);
                export::export_cancel_all();
                local_ai::stop_vlm_server();
                plugins::shutdown_all_plugins();
            }
        });
}
