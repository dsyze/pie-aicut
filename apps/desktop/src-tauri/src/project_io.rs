use serde::Serialize;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedProjectBundle {
    pub project_json: String,
    pub territories_geojson: Option<String>,
}

#[tauri::command]
pub fn read_text_file(path: String) -> Result<String, String> {
    fs::read_to_string(&path).map_err(|e| format!("Read failed ({path}): {e}"))
}

#[tauri::command]
pub fn write_text_file(path: String, content: String) -> Result<(), String> {
    if let Some(parent) = std::path::Path::new(&path).parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&path, content).map_err(|e| format!("Write failed ({path}): {e}"))
}

#[tauri::command]
pub fn load_xinhai_sample() -> Result<LoadedProjectBundle, String> {
    let candidates = [
        PathBuf::from("examples/xinhai-imported"),
        PathBuf::from("../../examples/xinhai-imported"),
        PathBuf::from("E:/mappie-studio/examples/xinhai-imported"),
    ];
    for dir in candidates {
        let p = dir.join("project.mappie.json");
        if p.is_file() {
            let project_json = fs::read_to_string(&p).map_err(|e| e.to_string())?;
            let geo_path = dir.join("geo").join("territories.geojson");
            let territories_geojson = fs::read_to_string(&geo_path).ok();
            return Ok(LoadedProjectBundle {
                project_json,
                territories_geojson,
            });
        }
    }
    Err("Imported Xinhai example not found; run `pnpm import:xinhai` first.".into())
}
