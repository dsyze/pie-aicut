use serde::Serialize;
use std::fs;
use std::path::PathBuf;
use std::time::UNIX_EPOCH;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedProjectBundle {
    pub project_json: String,
    pub territories_geojson: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSyncPaths {
    pub project_path: String,
    pub notes_path: String,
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
pub fn get_file_mtime(path: String) -> Result<u64, String> {
    let p = std::path::Path::new(&path);
    if !p.exists() {
        return Ok(0);
    }
    let meta = fs::metadata(p).map_err(|e| format!("Metadata failed ({path}): {e}"))?;
    let modified = meta.modified().map_err(|e| format!("Modified failed ({path}): {e}"))?;
    let ms = modified
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    Ok(ms)
}

#[tauri::command]
pub fn resolve_workspace_review_paths(project_id: String) -> Result<WorkspaceSyncPaths, String> {
    if project_id.to_ascii_lowercase().contains("xinhai") {
        let candidates = [
            PathBuf::from("examples/xinhai-imported"),
            PathBuf::from("../../examples/xinhai-imported"),
            PathBuf::from("../../../examples/xinhai-imported"),
        ];
        for dir in candidates {
            if dir.join("project.mappie.json").is_file() {
                let abs_dir = fs::canonicalize(&dir).unwrap_or(dir);
                return Ok(WorkspaceSyncPaths {
                    project_path: abs_dir.join("project.mappie.json").to_string_lossy().to_string(),
                    notes_path: abs_dir.join("review.notes.json").to_string_lossy().to_string(),
                });
            }
        }
    }

    let safe_id: String = project_id
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let final_id = if safe_id.is_empty() { "project".to_string() } else { safe_id };
    let cwd = std::env::current_dir().unwrap_or_else(|_| std::env::temp_dir());
    let base_root = if cwd.ends_with("src-tauri") {
        cwd.parent().and_then(|p| p.parent()).unwrap_or(&cwd).to_path_buf()
    } else if cwd.ends_with("desktop") {
        cwd.parent().and_then(|p| p.parent()).unwrap_or(&cwd).to_path_buf()
    } else {
        cwd
    };
    // When launched as a bundled macOS .app from Finder, cwd can be `/` (read-only).
    // Only write under `<repo>/out/review` when running inside a writable dev workspace;
    // otherwise fall back to `~/.pie-aicut/workspaces`.
    let review_dir = if base_root.join("package.json").is_file() {
        base_root.join("out").join("review")
    } else {
        let home = std::env::var_os("USERPROFILE")
            .or_else(|| std::env::var_os("HOME"))
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        home.join(".pie-aicut").join("workspaces")
    };
    Ok(WorkspaceSyncPaths {
        project_path: review_dir.join(format!("{final_id}.mappie.json")).to_string_lossy().to_string(),
        notes_path: review_dir.join(format!("{final_id}.review.notes.json")).to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub fn load_xinhai_sample() -> Result<LoadedProjectBundle, String> {
    let candidates = [
        PathBuf::from("examples/xinhai-imported"),
        PathBuf::from("../../examples/xinhai-imported"),
        PathBuf::from("../../../examples/xinhai-imported"),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn get_file_mtime_returns_zero_for_missing_and_nonzero_for_existing() {
        let missing = std::env::temp_dir().join("mappie-nonexistent-file-check-12345.json");
        let _ = fs::remove_file(&missing);
        assert_eq!(get_file_mtime(missing.to_string_lossy().to_string()).unwrap(), 0);

        let existing = std::env::temp_dir().join("mappie-mtime-existing-check.txt");
        fs::write(&existing, "hello").unwrap();
        let mtime = get_file_mtime(existing.to_string_lossy().to_string()).unwrap();
        let _ = fs::remove_file(&existing);
        assert!(mtime > 0);
    }
}
