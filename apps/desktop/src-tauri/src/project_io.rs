use crate::assets::{pie_home_dir, resolve_asset_uri_to_disk_path_in};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MediaFileCheckItem {
    pub raw: String,
    pub resolved_path: Option<String>,
    pub exists: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mtime_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
}

fn stat_file_fingerprint(path: &Path) -> (bool, Option<u64>, Option<u64>) {
    match fs::metadata(path) {
        Ok(meta) if meta.is_file() => {
            let mtime_ms = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as u64);
            (true, mtime_ms, Some(meta.len()))
        }
        _ => (false, None, None),
    }
}

pub fn check_media_files_exist_in(base: &Path, paths: Vec<String>) -> Vec<MediaFileCheckItem> {
    paths
        .into_iter()
        .map(|raw| {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return MediaFileCheckItem {
                    raw,
                    resolved_path: None,
                    exists: false,
                    mtime_ms: None,
                    size_bytes: None,
                };
            }
            if trimmed.get(..8).is_some_and(|p| p.eq_ignore_ascii_case("asset://")) {
                if let Some(disk_path) = resolve_asset_uri_to_disk_path_in(base, trimmed) {
                    let (exists, mtime_ms, size_bytes) = stat_file_fingerprint(&disk_path);
                    return MediaFileCheckItem {
                        raw,
                        resolved_path: Some(disk_path.to_string_lossy().to_string()),
                        exists,
                        mtime_ms,
                        size_bytes,
                    };
                }
                return MediaFileCheckItem {
                    raw,
                    resolved_path: None,
                    exists: false,
                    mtime_ms: None,
                    size_bytes: None,
                };
            }
            let resolved = trimmed.to_string();
            let (exists, mtime_ms, size_bytes) = stat_file_fingerprint(Path::new(&resolved));
            MediaFileCheckItem {
                raw,
                resolved_path: Some(resolved),
                exists,
                mtime_ms,
                size_bytes,
            }
        })
        .collect()
}

// File-system commands below run on the blocking pool instead of the main thread: sync Tauri
// commands execute on the main thread, so a large project file or a slow/network/cloud-synced
// drive would otherwise freeze every window while the stat/read/write completes.
#[tauri::command]
pub async fn check_media_files_exist(paths: Vec<String>) -> Result<Vec<MediaFileCheckItem>, String> {
    tauri::async_runtime::spawn_blocking(move || check_media_files_exist_in(&pie_home_dir(), paths))
        .await
        .map_err(|e| format!("检查媒体文件线程异常: {e}"))
}

#[tauri::command]
pub async fn pick_media_file(
    initial_dir: Option<String>,
    kind: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || pick_media_file_blocking(initial_dir, kind))
        .await
        .map_err(|e| format!("打开文件选择器失败: {e}"))?
}

fn pick_media_file_blocking(
    initial_dir: Option<String>,
    kind: Option<String>,
) -> Result<Option<String>, String> {
    let resolved_init_dir = initial_dir.and_then(|raw| {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return None;
        }
        let p = PathBuf::from(trimmed);
        if p.is_dir() {
            Some(p.to_string_lossy().to_string())
        } else {
            p.parent()
                .filter(|parent| parent.is_dir())
                .map(|parent| parent.to_string_lossy().to_string())
        }
    });

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let filter = match kind.as_deref() {
            Some("video") => {
                "视频文件 (*.mp4;*.mov;*.mkv;*.webm;*.avi)|*.mp4;*.mov;*.mkv;*.webm;*.avi|所有文件 (*.*)|*.*"
            }
            Some("audio") => {
                "音频文件 (*.wav;*.mp3;*.m4a;*.ogg;*.flac;*.aac)|*.wav;*.mp3;*.m4a;*.ogg;*.flac;*.aac|所有文件 (*.*)|*.*"
            }
            Some("image") => {
                "图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif)|*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif|所有文件 (*.*)|*.*"
            }
            Some("model3d") => {
                "3D 模型 (*.glb;*.gltf)|*.glb;*.gltf|所有文件 (*.*)|*.*"
            }
            Some("script3d") => {
                "3D 场景脚本 (*.mjs;*.js)|*.mjs;*.js|所有文件 (*.*)|*.*"
            }
            Some("archive") => {
                "插件压缩包 (*.zip;*.tar.gz;*.tgz)|*.zip;*.tar.gz;*.tgz|所有文件 (*.*)|*.*"
            }
            _ => "所有文件 (*.*)|*.*",
        };
        let init_escaped = resolved_init_dir.unwrap_or_default().replace('\'', "''");
        let filter_escaped = filter.replace('\'', "''");
        let script = format!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
             Add-Type -AssemblyName System.Windows.Forms; \
             $dlg = New-Object System.Windows.Forms.OpenFileDialog; \
             $dlg.Title = '选择替换素材文件'; \
             $dlg.Filter = '{filter_escaped}'; \
             if ('{init_escaped}' -and (Test-Path -LiteralPath '{init_escaped}' -PathType Container)) {{ $dlg.InitialDirectory = '{init_escaped}' }}; \
             if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ [Console]::Out.Write($dlg.FileName) }}"
        );
        let out = std::process::Command::new("powershell.exe")
            .args(["-NoProfile", "-STA", "-Command", &script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("启动文件选择器失败: {e}"))?;
        if !out.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        return Ok(Some(chosen));
    }
    #[cfg(target_os = "macos")]
    {
        let _ = (resolved_init_dir, kind);
        let out = std::process::Command::new("osascript")
            .args(["-e", "POSIX path of (choose file with prompt \"选择替换素材文件\")"])
            .output()
            .map_err(|e| format!("启动文件选择器失败: {e}"))?;
        if !out.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        return Ok(Some(chosen));
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (resolved_init_dir, kind);
        let out = std::process::Command::new("zenity")
            .args(["--file-selection", "--title=选择替换素材文件"])
            .output()
            .map_err(|e| format!("启动文件选择器失败: {e}"))?;
        if !out.status.success() {
            return Ok(None);
        }
        let chosen = String::from_utf8_lossy(&out.stdout).trim().to_string();
        if chosen.is_empty() {
            return Ok(None);
        }
        Ok(Some(chosen))
    }
}

#[tauri::command]
pub async fn read_text_file(path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        fs::read_to_string(&path).map_err(|e| format!("Read failed ({path}): {e}"))
    })
    .await
    .map_err(|e| format!("read_text_file task failed: {e}"))?
}

/// Writes a UTF-8 file, failing if it already exists unless `overwrite` is true.
/// Returns the written path string without touching any open project state in the UI.
#[tauri::command]
pub async fn create_project_file(
    path: String,
    content: String,
    overwrite: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || create_project_file_sync(&path, &content, overwrite))
        .await
        .map_err(|e| format!("create_project_file task failed: {e}"))?
}

fn create_project_file_sync(path: &str, content: &str, overwrite: bool) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("目标工程路径不能为空".to_string());
    }
    let p = Path::new(trimmed);
    if !overwrite && p.exists() {
        return Err(format!(
            "目标工程文件已存在: {trimmed}（如需覆盖请传 overwrite: true）"
        ));
    }
    if let Some(parent) = p.parent().filter(|parent| !parent.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败 ({trimmed}): {e}"))?;
    }
    fs::write(p, content).map_err(|e| format!("写入工程文件失败 ({trimmed}): {e}"))?;
    Ok(trimmed.to_string())
}

/// Writes the file and returns its new mtime (ms), so callers can record their own write without a
/// second round-trip that the hot-reload watcher could race against.
#[tauri::command]
pub async fn write_text_file(path: String, content: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if let Some(parent) = Path::new(&path).parent() {
            let _ = fs::create_dir_all(parent);
        }
        fs::write(&path, content).map_err(|e| format!("Write failed ({path}): {e}"))?;
        file_mtime_ms(&path)
    })
    .await
    .map_err(|e| format!("write_text_file task failed: {e}"))?
}

#[tauri::command]
pub async fn get_file_mtime(path: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || file_mtime_ms(&path))
        .await
        .map_err(|e| format!("get_file_mtime task failed: {e}"))?
}

fn file_mtime_ms(path: &str) -> Result<u64, String> {
    let p = Path::new(path);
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
pub async fn load_xinhai_sample() -> Result<LoadedProjectBundle, String> {
    tauri::async_runtime::spawn_blocking(load_xinhai_sample_blocking)
        .await
        .map_err(|e| format!("load_xinhai_sample task failed: {e}"))?
}

fn load_xinhai_sample_blocking() -> Result<LoadedProjectBundle, String> {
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
        assert_eq!(file_mtime_ms(&missing.to_string_lossy()).unwrap(), 0);

        let existing = std::env::temp_dir().join("mappie-mtime-existing-check.txt");
        fs::write(&existing, "hello").unwrap();
        let mtime = file_mtime_ms(&existing.to_string_lossy()).unwrap();
        let _ = fs::remove_file(&existing);
        assert!(mtime > 0);
    }

    #[test]
    fn checks_media_files_and_asset_uris_existence() {
        let base = std::env::temp_dir().join(format!(
            "mappie-media-check-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&base);
        let local_asset_dir = base.join("assets").join("local").join("demo-voice");
        fs::create_dir_all(&local_asset_dir).unwrap();

        let existing_file = base.join("clip.mp4");
        fs::write(&existing_file, b"mp4").unwrap();
        let asset_file = local_asset_dir.join("line1.wav");
        fs::write(&asset_file, b"riff").unwrap();
        let missing_file = base.join("missing.wav");

        let res = check_media_files_exist_in(
            &base,
            vec![
                existing_file.to_string_lossy().to_string(),
                missing_file.to_string_lossy().to_string(),
                "asset://local/demo-voice/line1.wav".to_string(),
                "asset://local/not-installed".to_string(),
                "".to_string(),
            ],
        );

        assert_eq!(res.len(), 5);
        assert!(res[0].exists);
        assert_eq!(res[0].size_bytes, Some(3));
        assert!(res[0].mtime_ms.is_some());
        assert!(!res[1].exists);
        assert_eq!(res[1].size_bytes, None);
        assert!(res[2].exists);
        assert_eq!(res[2].size_bytes, Some(4));
        assert_eq!(
            res[2].resolved_path.as_deref(),
            Some(asset_file.to_string_lossy().as_ref())
        );
        assert!(!res[3].exists);
        assert_eq!(res[3].resolved_path, None);
        assert!(!res[4].exists);

        // Overwriting same path with different bytes must change size_bytes fingerprint
        fs::write(&existing_file, b"mp4-updated-content").unwrap();
        let after = check_media_files_exist_in(&base, vec![existing_file.to_string_lossy().to_string()]);
        assert_eq!(after[0].size_bytes, Some(19));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn creates_project_file_without_overwriting_unless_requested() {
        let base = std::env::temp_dir().join(format!("mappie-create-proj-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let target = base.join("nested").join("demo.mappie.json");
        let target_str = target.to_string_lossy().to_string();

        let written = create_project_file_sync(&target_str, "{\"v\":1}", false).unwrap();
        assert_eq!(written, target_str);
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":1}");

        let err = create_project_file_sync(&target_str, "{\"v\":2}", false).unwrap_err();
        assert!(err.contains("已存在"));
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":1}");

        create_project_file_sync(&target_str, "{\"v\":2}", true).unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"v\":2}");

        let _ = fs::remove_dir_all(&base);
    }
}
