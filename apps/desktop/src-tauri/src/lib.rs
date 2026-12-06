mod audio_mix;
mod audio_qc;
mod export;
mod ffmpeg;
mod project_io;
mod tiles;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("mappie-tile", |ctx, request, responder| {
            tiles::handle_tile_request_async(ctx.app_handle().clone(), request, responder);
        })
        .invoke_handler(tauri::generate_handler![
            ffmpeg::probe_ffmpeg,
            export::export_start,
            export::export_finish,
            export::export_cancel,
            audio_mix::mix_audio_and_mux,
            audio_qc::analyze_audio_qc,
            project_io::read_text_file,
            project_io::write_text_file,
            project_io::get_file_mtime,
            project_io::resolve_workspace_review_paths,
            project_io::load_xinhai_sample,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MapPie Studio");
}
