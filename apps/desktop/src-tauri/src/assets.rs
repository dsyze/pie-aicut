use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistrySourceConfig {
    pub id: String,
    pub name: String,
    pub url: String,
    pub kind: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledDiskAsset {
    pub source: String,
    pub namespace: Option<String>,
    pub uri: String,
    pub local_path: String,
    pub manifest: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetFilePayload {
    pub name: String,
    pub content: String,
}

/// Fast FIPS 180-4 SHA-256 hex digest (compiled with opt-level=3 even in dev builds).
pub fn sha256_hex(data: &[u8]) -> String {
    use sha2::Digest;
    let digest = sha2::Sha256::digest(data);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

fn pie_home_dir() -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    home.join(".pie-aicut")
}

fn assets_root_in(base: &Path) -> PathBuf {
    base.join("assets")
}

fn registries_file_in(base: &Path) -> PathBuf {
    base.join("registries.json")
}

pub fn is_safe_segment(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 80
        && !s.contains("..")
        && !s.contains('/')
        && !s.contains('\\')
        && !s.contains('\0')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn strip_asset_version(seg: &str) -> &str {
    seg.split_once('@').map(|(head, _)| head).unwrap_or(seg)
}

fn read_asset_entry_file(dir: &Path) -> Option<PathBuf> {
    let manifest_path = dir.join("asset.json");
    let raw = fs::read_to_string(&manifest_path).ok()?;
    let val = serde_json::from_str::<Value>(&raw).ok()?;
    let entry = val.get("entry").and_then(|v| v.as_str())?;
    if !is_safe_segment(entry) {
        return None;
    }
    let file_path = dir.join(entry);
    file_path.is_file().then_some(file_path)
}

/// Resolves `asset://<source>/...` URIs to installed local disk paths under `~/.pie-aicut/assets/`.
/// Supports both explicit entry filenames (`asset://official/<id>/<file>`) and manifest-resolved
/// URIs (`asset://official/<id>` or `asset://community/<ns>/<id>`), plus optional `@version`.
pub fn resolve_asset_uri_to_disk_path_in(base: &Path, raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    let rest = trimmed
        .get(..8)
        .filter(|prefix| prefix.eq_ignore_ascii_case("asset://"))
        .map(|_| &trimmed[8..])?;
    let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() < 2 || parts.len() > 4 {
        return None;
    }
    let source = parts[0].to_ascii_lowercase();
    if source != "official" && source != "local" && source != "community" {
        return None;
    }
    let root = assets_root_in(base).join(&source);
    match parts.len() {
        2 => {
            let id = strip_asset_version(parts[1]);
            if !is_safe_segment(id) {
                return None;
            }
            read_asset_entry_file(&root.join(id))
        }
        3 => {
            let seg1 = strip_asset_version(parts[1]);
            if !is_safe_segment(seg1) {
                return None;
            }
            let seg2_raw = parts[2];
            if is_safe_segment(seg2_raw) {
                let direct_file = root.join(seg1).join(seg2_raw);
                if direct_file.is_file() {
                    return Some(direct_file);
                }
            }
            if source == "community" {
                let id = strip_asset_version(seg2_raw);
                if is_safe_segment(parts[1]) && is_safe_segment(id) {
                    return read_asset_entry_file(&root.join(parts[1]).join(id));
                }
            }
            None
        }
        4 => {
            if source != "community" {
                return None;
            }
            let ns = parts[1];
            let id = strip_asset_version(parts[2]);
            let file = parts[3];
            if !is_safe_segment(ns) || !is_safe_segment(id) || !is_safe_segment(file) {
                return None;
            }
            let candidate = root.join(ns).join(id).join(file);
            candidate.is_file().then_some(candidate)
        }
        _ => None,
    }
}

pub fn resolve_asset_uri_to_disk_path(raw: &str) -> Option<PathBuf> {
    resolve_asset_uri_to_disk_path_in(&pie_home_dir(), raw)
}

fn scan_dir_manifests(
    dir: &Path,
    source: &str,
    namespace: Option<&str>,
    out: &mut Vec<InstalledDiskAsset>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let manifest_path = p.join("asset.json");
        if manifest_path.is_file() {
            if let Ok(raw) = fs::read_to_string(&manifest_path) {
                if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                    let id = val
                        .get("id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string())
                        .unwrap_or_else(|| entry.file_name().to_string_lossy().to_string());
                    let uri = match namespace {
                        Some(ns) => format!("asset://{source}/{ns}/{id}"),
                        None => format!("asset://{source}/{id}"),
                    };
                    out.push(InstalledDiskAsset {
                        source: source.to_string(),
                        namespace: namespace.map(|s| s.to_string()),
                        uri,
                        local_path: p.to_string_lossy().to_string(),
                        manifest: val,
                    });
                }
            }
        } else if source == "community" && namespace.is_none() {
            let ns = entry.file_name().to_string_lossy().to_string();
            scan_dir_manifests(&p, "community", Some(&ns), out);
        }
    }
}

pub fn scan_installed_in(base: &Path) -> Vec<InstalledDiskAsset> {
    let root = assets_root_in(base);
    let mut list = Vec::new();
    scan_dir_manifests(&root.join("official"), "official", None, &mut list);
    scan_dir_manifests(&root.join("local"), "local", None, &mut list);
    scan_dir_manifests(&root.join("community"), "community", None, &mut list);
    list
}

pub fn create_local_asset_in(
    base: &Path,
    mut manifest: Value,
    files: Vec<AssetFilePayload>,
) -> Result<InstalledDiskAsset, String> {
    let id = manifest
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "manifest 缺少 id".to_string())?
        .to_string();
    if !is_safe_segment(&id) {
        return Err(format!("非法的资产 ID: {id}"));
    }

    let dir = assets_root_in(base).join("local").join(&id);
    fs::create_dir_all(&dir).map_err(|e| format!("创建本地资产目录失败: {e}"))?;

    for f in &files {
        if !is_safe_segment(&f.name) {
            return Err(format!("非法的资产文件名: {}", f.name));
        }
        fs::write(dir.join(&f.name), f.content.as_bytes())
            .map_err(|e| format!("写入资产文件 {} 失败: {e}", f.name))?;
    }

    let raw_bytes = serde_json::to_vec_pretty(&manifest).unwrap_or_default();
    let digest = sha256_hex(&raw_bytes);
    if let Some(obj) = manifest.as_object_mut() {
        obj.entry("schemaVersion".to_string()).or_insert_with(|| json!(1));
        obj.insert("sha256".to_string(), json!(digest));
    }

    let pretty = serde_json::to_string_pretty(&manifest)
        .map_err(|e| format!("序列化 asset.json 失败: {e}"))?;
    fs::write(dir.join("asset.json"), format!("{pretty}\n"))
        .map_err(|e| format!("写入 asset.json 失败: {e}"))?;

    Ok(InstalledDiskAsset {
        source: "local".to_string(),
        namespace: None,
        uri: format!("asset://local/{id}"),
        local_path: dir.to_string_lossy().to_string(),
        manifest,
    })
}

pub fn delete_installed_in(
    base: &Path,
    source: &str,
    id: &str,
    namespace: Option<&str>,
) -> Result<(), String> {
    if source != "official" && source != "local" && source != "community" {
        return Err(format!("不支持的资产来源: {source}"));
    }
    if !is_safe_segment(id) {
        return Err(format!("非法的资产 ID: {id}"));
    }
    let mut dir = assets_root_in(base).join(source);
    if let Some(ns) = namespace {
        if !is_safe_segment(ns) {
            return Err(format!("非法的命名空间: {ns}"));
        }
        dir = dir.join(ns);
    }
    dir = dir.join(id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除资产目录失败: {e}"))?;
    }
    Ok(())
}

pub fn default_registries() -> Vec<RegistrySourceConfig> {
    vec![RegistrySourceConfig {
        id: "pie-official".to_string(),
        name: "Pie AICut 官方源".to_string(),
        url: "https://raw.githubusercontent.com/dsyze/pie-aicut-assets/main/registry/index.json".to_string(),
        kind: "official".to_string(),
        enabled: true,
    }]
}

pub fn load_registries_in(base: &Path) -> Vec<RegistrySourceConfig> {
    let p = registries_file_in(base);
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(mut list) = serde_json::from_str::<Vec<RegistrySourceConfig>>(&raw) {
            if !list.is_empty() {
                let mut migrated = false;
                for item in &mut list {
                    if item.id == "pie-official"
                        && item.url.contains("dsyze/mappie-studio/main/registry/index.json")
                    {
                        item.url = "https://raw.githubusercontent.com/dsyze/pie-aicut-assets/main/registry/index.json".to_string();
                        migrated = true;
                    }
                }
                if migrated {
                    let _ = save_registries_in(base, &list);
                }
                return list;
            }
        }
    }
    default_registries()
}

pub fn save_registries_in(base: &Path, list: &[RegistrySourceConfig]) -> Result<(), String> {
    fs::create_dir_all(base).map_err(|e| format!("创建配置目录失败: {e}"))?;
    let text = serde_json::to_string_pretty(list).map_err(|e| e.to_string())?;
    fs::write(registries_file_in(base), format!("{text}\n"))
        .map_err(|e| format!("写入 registries.json 失败: {e}"))
}

#[tauri::command]
pub fn assets_scan_installed() -> Vec<InstalledDiskAsset> {
    scan_installed_in(&pie_home_dir())
}

#[tauri::command]
pub fn assets_get_root_dir() -> String {
    let root = assets_root_in(&pie_home_dir());
    let _ = fs::create_dir_all(root.join("local"));
    root.to_string_lossy().to_string()
}

#[tauri::command]
pub fn assets_list_registries() -> Vec<RegistrySourceConfig> {
    load_registries_in(&pie_home_dir())
}

#[tauri::command]
pub fn assets_save_registries(registries: Vec<RegistrySourceConfig>) -> Result<Vec<RegistrySourceConfig>, String> {
    for r in &registries {
        if !is_safe_segment(&r.id) {
            return Err(format!("非法的源 ID: {}", r.id));
        }
    }
    save_registries_in(&pie_home_dir(), &registries)?;
    Ok(registries)
}

#[tauri::command]
pub async fn assets_fetch_registry(url: String) -> Result<Value, String> {
    if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1") && !url.starts_with("http://localhost") {
        return Err("仅允许通过 HTTPS 或本地环回地址拉取社区源 registry.json".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(8))
            .timeout(Duration::from_secs(15))
            .build();
        let resp = agent
            .get(&url)
            .call()
            .map_err(|e| format!("拉取源索引失败: {e}"))?;
        let text = resp
            .into_string()
            .map_err(|e| format!("读取源响应失败: {e}"))?;
        let clean = text.trim_start_matches('\u{feff}');
        serde_json::from_str::<Value>(clean).map_err(|e| format!("解析 registry.json 失败: {e}"))
    })
    .await
    .map_err(|e| format!("拉取源索引线程异常: {e}"))?
}

#[tauri::command]
pub fn assets_create_local(
    manifest: Value,
    files: Option<Vec<AssetFilePayload>>,
) -> Result<InstalledDiskAsset, String> {
    create_local_asset_in(&pie_home_dir(), manifest, files.unwrap_or_default())
}

/// Safely extracts a flat ZIP archive (supporting STORE=0 and DEFLATE=8) into `target_dir`.
/// Rejects path traversal (`..`, absolute paths, nested slashes) and caps total extracted size.
pub fn extract_zip_to_dir(bytes: &[u8], target_dir: &Path) -> Result<usize, String> {
    const EOCD_SIG: [u8; 4] = [0x50, 0x4b, 0x05, 0x06];
    const CD_SIG: [u8; 4] = [0x50, 0x4b, 0x01, 0x02];
    const LFH_SIG: [u8; 4] = [0x50, 0x4b, 0x03, 0x04];
    const MAX_EXTRACTED_BYTES: usize = 256 * 1024 * 1024;

    if bytes.len() < 22 {
        return Err("无效的 ZIP 归档（文件过小）".to_string());
    }
    let search_start = bytes.len().saturating_sub(65_557);
    let mut eocd_pos = None;
    for i in (search_start..=bytes.len() - 22).rev() {
        if bytes[i..i + 4] == EOCD_SIG {
            eocd_pos = Some(i);
            break;
        }
    }
    let eocd = eocd_pos.ok_or_else(|| "无效的 ZIP 归档（未找到 EOCD）".to_string())?;
    let entry_count = u16::from_le_bytes([bytes[eocd + 10], bytes[eocd + 11]]) as usize;
    let cd_size = u32::from_le_bytes([
        bytes[eocd + 12],
        bytes[eocd + 13],
        bytes[eocd + 14],
        bytes[eocd + 15],
    ]) as usize;
    let cd_offset = u32::from_le_bytes([
        bytes[eocd + 16],
        bytes[eocd + 17],
        bytes[eocd + 18],
        bytes[eocd + 19],
    ]) as usize;
    if cd_offset.saturating_add(cd_size) > bytes.len() {
        return Err("无效的 ZIP 归档（中央目录越界）".to_string());
    }

    let mut pos = cd_offset;
    let mut total_written = 0usize;
    let mut extracted_files = 0usize;
    for _ in 0..entry_count {
        if pos + 46 > bytes.len() || bytes[pos..pos + 4] != CD_SIG {
            return Err("无效的 ZIP 中央目录条目".to_string());
        }
        let method = u16::from_le_bytes([bytes[pos + 10], bytes[pos + 11]]);
        let comp_size = u32::from_le_bytes([
            bytes[pos + 20],
            bytes[pos + 21],
            bytes[pos + 22],
            bytes[pos + 23],
        ]) as usize;
        let name_len = u16::from_le_bytes([bytes[pos + 28], bytes[pos + 29]]) as usize;
        let extra_len = u16::from_le_bytes([bytes[pos + 30], bytes[pos + 31]]) as usize;
        let comment_len = u16::from_le_bytes([bytes[pos + 32], bytes[pos + 33]]) as usize;
        let lfh_offset = u32::from_le_bytes([
            bytes[pos + 42],
            bytes[pos + 43],
            bytes[pos + 44],
            bytes[pos + 45],
        ]) as usize;

        if pos + 46 + name_len > bytes.len() {
            return Err("ZIP 文件名越界".to_string());
        }
        let raw_name = std::str::from_utf8(&bytes[pos + 46..pos + 46 + name_len])
            .map_err(|_| "ZIP 文件名非 UTF-8".to_string())?;
        pos += 46 + name_len + extra_len + comment_len;

        if raw_name.ends_with('/') {
            continue;
        }
        let clean_name = raw_name.rsplit('/').next().unwrap_or(raw_name);
        if !is_safe_segment(clean_name) || raw_name.contains("..") {
            return Err(format!("ZIP 包含非法路径条目: {raw_name}"));
        }
        if lfh_offset + 30 > bytes.len() || bytes[lfh_offset..lfh_offset + 4] != LFH_SIG {
            return Err(format!("ZIP 条目头损坏: {raw_name}"));
        }
        let lfh_name_len = u16::from_le_bytes([bytes[lfh_offset + 26], bytes[lfh_offset + 27]]) as usize;
        let lfh_extra_len = u16::from_le_bytes([bytes[lfh_offset + 28], bytes[lfh_offset + 29]]) as usize;
        let data_start = lfh_offset + 30 + lfh_name_len + lfh_extra_len;
        let data_end = data_start.saturating_add(comp_size);
        if data_end > bytes.len() {
            return Err(format!("ZIP 数据段越界: {raw_name}"));
        }
        let slice = &bytes[data_start..data_end];
        let payload: Vec<u8> = match method {
            0 => slice.to_vec(),
            8 => {
                use std::io::Read;
                let dec = flate2::read::DeflateDecoder::new(slice);
                let mut out = Vec::new();
                dec.take((MAX_EXTRACTED_BYTES - total_written + 1) as u64)
                    .read_to_end(&mut out)
                    .map_err(|e| format!("解压 ZIP 条目 {clean_name} 失败: {e}"))?;
                out
            }
            other => return Err(format!("不支持的 ZIP 压缩方式 {other}: {clean_name}")),
        };
        total_written = total_written.saturating_add(payload.len());
        if total_written > MAX_EXTRACTED_BYTES {
            return Err("ZIP 解压总大小超过 256 MB 安全上限".to_string());
        }
        fs::write(target_dir.join(clean_name), &payload)
            .map_err(|e| format!("写入解压文件 {clean_name} 失败: {e}"))?;
        extracted_files += 1;
    }
    if extracted_files == 0 {
        return Err("ZIP 归档中没有可解压的有效文件".to_string());
    }
    Ok(extracted_files)
}

#[tauri::command]
pub async fn assets_install_remote(
    source: String,
    namespace: Option<String>,
    mut manifest: Value,
    download_url: Option<String>,
    expected_sha256: Option<String>,
) -> Result<InstalledDiskAsset, String> {
    if source != "official" && source != "community" {
        return Err(format!("安装目标来源仅支持 official 或 community，收到: {source}"));
    }
    let id = manifest
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "manifest 缺少 id".to_string())?
        .to_string();
    if !is_safe_segment(&id) {
        return Err(format!("非法的资产 ID: {id}"));
    }
    if let Some(ref ns) = namespace {
        if !is_safe_segment(ns) {
            return Err(format!("非法的命名空间: {ns}"));
        }
    }

    tauri::async_runtime::spawn_blocking(move || {
        let mut target_dir = assets_root_in(&pie_home_dir()).join(&source);
        if let Some(ref ns) = namespace {
            target_dir = target_dir.join(ns);
        }
        target_dir = target_dir.join(&id);
        fs::create_dir_all(&target_dir).map_err(|e| format!("创建安装目录失败: {e}"))?;

        if let Some(url) = download_url.filter(|u| !u.trim().is_empty()) {
            if !url.starts_with("https://") && !url.starts_with("http://127.0.0.1") && !url.starts_with("http://localhost") {
                return Err("仅允许从 HTTPS 或本地环回地址下载资产".to_string());
            }
            let agent = ureq::AgentBuilder::new()
                .timeout_connect(Duration::from_secs(15))
                .timeout(Duration::from_secs(120))
                .build();
            let resp = agent
                .get(&url)
                .call()
                .map_err(|e| format!("下载资产负载失败: {e}"))?;
            let mut bytes = Vec::new();
            use std::io::Read;
            resp.into_reader()
                .take(128 * 1024 * 1024)
                .read_to_end(&mut bytes)
                .map_err(|e| format!("读取下载字节流失败: {e}"))?;

            let actual_hash = sha256_hex(&bytes);
            if let Some(expected) = expected_sha256.filter(|s| !s.trim().is_empty()) {
                if !actual_hash.eq_ignore_ascii_case(expected.trim()) {
                    return Err(format!(
                        "SHA-256 校验失败: 期望 {expected}, 实际 {actual_hash}"
                    ));
                }
            }
            let is_zip = url.to_ascii_lowercase().ends_with(".zip")
                || bytes.starts_with(&[0x50, 0x4b, 0x03, 0x04]);
            if is_zip {
                extract_zip_to_dir(&bytes, &target_dir)?;
            } else {
                let entry_name = manifest
                    .get("entry")
                    .and_then(|v| v.as_str())
                    .filter(|s| is_safe_segment(s))
                    .unwrap_or("payload.bin");
                fs::write(target_dir.join(entry_name), &bytes)
                    .map_err(|e| format!("写入下载文件失败: {e}"))?;
            }
            if let Some(obj) = manifest.as_object_mut() {
                obj.insert("sha256".to_string(), json!(actual_hash));
            }
        }

        let pretty = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
        fs::write(target_dir.join("asset.json"), format!("{pretty}\n"))
            .map_err(|e| format!("写入 asset.json 失败: {e}"))?;

        let uri = match &namespace {
            Some(ns) => format!("asset://{source}/{ns}/{id}"),
            None => format!("asset://{source}/{id}"),
        };
        Ok(InstalledDiskAsset {
            source,
            namespace,
            uri,
            local_path: target_dir.to_string_lossy().to_string(),
            manifest,
        })
    })
    .await
    .map_err(|e| format!("安装资产线程异常: {e}"))?
}

#[tauri::command]
pub fn assets_delete_installed(
    source: String,
    id: String,
    namespace: Option<String>,
) -> Result<(), String> {
    delete_installed_in(&pie_home_dir(), &source, &id, namespace.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_matches_nist_abc_vector() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn rejects_path_traversal_segments() {
        assert!(is_safe_segment("my-effect_1.0"));
        assert!(!is_safe_segment("../evil"));
        assert!(!is_safe_segment("a/b"));
        assert!(!is_safe_segment(""));
    }

    #[test]
    fn creates_scans_and_deletes_local_asset_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("pie-aicut-assets-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        let manifest = json!({
            "id": "custom-glow",
            "kind": "effect",
            "name": "自定义柔光",
            "version": "1.0.0",
            "license": "GPL-3.0-or-later",
            "entry": "shader.wgsl"
        });
        let created = create_local_asset_in(
            &tmp,
            manifest,
            vec![AssetFilePayload {
                name: "shader.wgsl".to_string(),
                content: "// test shader\n".to_string(),
            }],
        )
        .expect("create local asset");
        assert_eq!(created.uri, "asset://local/custom-glow");

        let scanned = scan_installed_in(&tmp);
        assert_eq!(scanned.len(), 1);
        assert_eq!(scanned[0].uri, "asset://local/custom-glow");

        delete_installed_in(&tmp, "local", "custom-glow", None).expect("delete local asset");
        assert!(scan_installed_in(&tmp).is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn resolves_asset_uri_to_installed_disk_path_and_blocks_traversal() {
        let tmp = std::env::temp_dir().join(format!("pie-aicut-uri-resolve-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        let official_dir = assets_root_in(&tmp).join("official").join("bgm-test");
        fs::create_dir_all(&official_dir).unwrap();
        let mp3 = official_dir.join("track.mp3");
        fs::write(&mp3, b"ID3test").unwrap();
        fs::write(
            official_dir.join("asset.json"),
            r#"{"id":"bgm-test","kind":"media","entry":"track.mp3"}"#,
        )
        .unwrap();

        assert_eq!(
            resolve_asset_uri_to_disk_path_in(&tmp, "asset://official/bgm-test"),
            Some(mp3.clone())
        );
        assert_eq!(
            resolve_asset_uri_to_disk_path_in(&tmp, "asset://official/bgm-test@1.0.0"),
            Some(mp3.clone())
        );
        assert_eq!(
            resolve_asset_uri_to_disk_path_in(&tmp, "asset://official/bgm-test/track.mp3"),
            Some(mp3.clone())
        );

        let comm_dir = assets_root_in(&tmp).join("community").join("acme").join("font-x");
        fs::create_dir_all(&comm_dir).unwrap();
        let woff2 = comm_dir.join("font.woff2");
        fs::write(&woff2, b"wOF2").unwrap();
        fs::write(
            comm_dir.join("asset.json"),
            r#"{"id":"font-x","kind":"font","entry":"font.woff2"}"#,
        )
        .unwrap();

        assert_eq!(
            resolve_asset_uri_to_disk_path_in(&tmp, "asset://community/acme/font-x"),
            Some(woff2.clone())
        );
        assert_eq!(
            resolve_asset_uri_to_disk_path_in(&tmp, "asset://community/acme/font-x/font.woff2"),
            Some(woff2)
        );

        assert_eq!(
            resolve_asset_uri_to_disk_path_in(&tmp, "asset://official/../etc/passwd"),
            None
        );
        assert_eq!(
            resolve_asset_uri_to_disk_path_in(&tmp, "asset://official/missing-id"),
            None
        );

        let _ = fs::remove_dir_all(&tmp);
    }
}
