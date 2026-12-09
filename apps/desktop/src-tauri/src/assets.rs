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
    #[serde(default)]
    pub base64: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrustedCodeEntry {
    pub uri: String,
    pub sha256: String,
    pub status: String, // "approved" | "rejected"
    pub updated_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct TrustedCodeStore {
    #[serde(default)]
    entries: std::collections::BTreeMap<String, TrustedCodeEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MotionAssetBundleDto {
    pub uri: String,
    pub source: String,
    pub id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub namespace: Option<String>,
    pub manifest: Value,
    pub entry_name: String,
    pub entry_content: String,
    pub entry_sha256: String,
    pub trust_level: String,
    pub code_approved: bool,
    pub trust_status: String, // "not-required" | "pending" | "approved" | "rejected" | "hash-mismatch"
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

/// Streaming FIPS 180-4 SHA-256 hex digest over a file on disk, checking `cancel` between 64 KB chunks.
pub fn sha256_file_hex(
    path: &Path,
    cancel: &std::sync::atomic::AtomicBool,
) -> Result<String, String> {
    use sha2::Digest;
    use std::io::Read;
    use std::sync::atomic::Ordering;

    let mut file =
        fs::File::open(path).map_err(|e| format!("打开待校验文件失败: {e}"))?;
    let mut hasher = sha2::Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("DOWNLOAD_CANCELLED".to_string());
        }
        let n = file
            .read(&mut buf)
            .map_err(|e| format!("读取待校验文件失败: {e}"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    let digest = hasher.finalize();
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    Ok(out)
}

pub(crate) fn pie_home_dir() -> PathBuf {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    home.join(".pie-aicut")
}

pub(crate) fn assets_root_in(base: &Path) -> PathBuf {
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

    const MAX_LOCAL_FILE_BYTES: usize = 32 * 1024 * 1024;
    for f in &files {
        if !is_safe_segment(&f.name) {
            return Err(format!("非法的资产文件名: {}", f.name));
        }
        if f.base64 {
            let bytes = crate::agent_bridge::decode_base64(&f.content)
                .map_err(|e| format!("解码资产文件 {} 的 Base64 失败: {e}", f.name))?;
            if bytes.len() > MAX_LOCAL_FILE_BYTES {
                return Err(format!("资产文件 {} 超过 32 MB 大小上限", f.name));
            }
            fs::write(dir.join(&f.name), &bytes)
                .map_err(|e| format!("写入资产文件 {} 失败: {e}", f.name))?;
        } else {
            fs::write(dir.join(&f.name), f.content.as_bytes())
                .map_err(|e| format!("写入资产文件 {} 失败: {e}", f.name))?;
        }
    }

    let raw_bytes = serde_json::to_vec_pretty(&manifest).unwrap_or_default();
    let digest = sha256_hex(&raw_bytes);
    if let Some(obj) = manifest.as_object_mut() {
        obj.entry("schemaVersion".to_string()).or_insert_with(|| json!(1));
        if let Some(tl) = obj.get("trustLevel").and_then(|v| v.as_str()) {
            if tl != "data" && tl != "community-code" && tl != "builtin" {
                return Err(format!("不支持的资产 trustLevel: {tl}"));
            }
        } else {
            obj.insert("trustLevel".to_string(), json!("data"));
        }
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

pub const HUB_OFFICIAL_ASSETS_URL: &str =
    "https://api.deskfamiliar.com/v1/apps/pie-aicut/assets/registries/pie-official.json";

pub fn default_registries() -> Vec<RegistrySourceConfig> {
    vec![RegistrySourceConfig {
        id: "pie-official".to_string(),
        name: "Pie AICut 官方源".to_string(),
        url: HUB_OFFICIAL_ASSETS_URL.to_string(),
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
                        && (item.url.contains("dsyze/mappie-studio/main/registry/index.json")
                            || item.url.contains("dsyze/pie-aicut-assets/main/registry/index.json"))
                    {
                        item.url = HUB_OFFICIAL_ASSETS_URL.to_string();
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

// Directory scans, base64 decoding and recursive deletes must not run on the main thread
// (sync Tauri commands do, freezing every window), so these hop onto the blocking pool.
#[tauri::command]
pub async fn assets_scan_installed() -> Result<Vec<InstalledDiskAsset>, String> {
    tauri::async_runtime::spawn_blocking(|| scan_installed_in(&pie_home_dir()))
        .await
        .map_err(|e| format!("扫描已安装资产线程异常: {e}"))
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
pub async fn assets_create_local(
    manifest: Value,
    files: Option<Vec<AssetFilePayload>>,
) -> Result<InstalledDiskAsset, String> {
    tauri::async_runtime::spawn_blocking(move || {
        create_local_asset_in(&pie_home_dir(), manifest, files.unwrap_or_default())
    })
    .await
    .map_err(|e| format!("创建本地资产线程异常: {e}"))?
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

/// Disk-streaming ZIP extractor (STORE=0 and DEFLATE=8) that avoids loading large archives into memory.
/// Supports optional flat filename allow-list (`only_filenames`), rejects path traversal, and enforces `max_extracted_bytes`.
pub fn extract_zip_file_to_dir(
    zip_path: &Path,
    target_dir: &Path,
    only_filenames: Option<&[&str]>,
    max_extracted_bytes: usize,
    cancel: &std::sync::atomic::AtomicBool,
) -> Result<Vec<PathBuf>, String> {
    use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
    use std::sync::atomic::Ordering;

    const EOCD_SIG: [u8; 4] = [0x50, 0x4b, 0x05, 0x06];
    const CD_SIG: [u8; 4] = [0x50, 0x4b, 0x01, 0x02];
    const LFH_SIG: [u8; 4] = [0x50, 0x4b, 0x03, 0x04];

    if cancel.load(Ordering::Relaxed) {
        return Err("DOWNLOAD_CANCELLED".to_string());
    }

    let mut file =
        fs::File::open(zip_path).map_err(|e| format!("打开 ZIP 归档失败: {e}"))?;
    let file_len = file
        .metadata()
        .map_err(|e| format!("读取 ZIP 文件大小失败: {e}"))?
        .len();
    if file_len < 22 {
        return Err("无效的 ZIP 归档（文件过小）".to_string());
    }

    let tail_len = file_len.min(65_557);
    let tail_start = file_len - tail_len;
    file.seek(SeekFrom::Start(tail_start))
        .map_err(|e| format!("定位 ZIP 尾部失败: {e}"))?;
    let mut tail = vec![0u8; tail_len as usize];
    file.read_exact(&mut tail)
        .map_err(|e| format!("读取 ZIP 尾部失败: {e}"))?;

    let mut eocd_exact = None;
    let mut eocd_any = None;
    for i in (0..=tail.len() - 22).rev() {
        if tail[i..i + 4] == EOCD_SIG {
            let comment_len = u16::from_le_bytes([tail[i + 20], tail[i + 21]]) as usize;
            if i + 22 + comment_len == tail.len() {
                eocd_exact = Some(i);
                break;
            }
            if eocd_any.is_none() {
                eocd_any = Some(i);
            }
        }
    }
    let eocd = eocd_exact
        .or(eocd_any)
        .ok_or_else(|| "无效的 ZIP 归档（未找到 EOCD）".to_string())?;

    let entry_count_u16 = u16::from_le_bytes([tail[eocd + 10], tail[eocd + 11]]);
    let cd_size_u32 = u32::from_le_bytes([
        tail[eocd + 12],
        tail[eocd + 13],
        tail[eocd + 14],
        tail[eocd + 15],
    ]);
    let cd_offset_u32 = u32::from_le_bytes([
        tail[eocd + 16],
        tail[eocd + 17],
        tail[eocd + 18],
        tail[eocd + 19],
    ]);
    if entry_count_u16 == 0xFFFF || cd_size_u32 == 0xFFFF_FFFF || cd_offset_u32 == 0xFFFF_FFFF {
        return Err("不支持 ZIP64 归档或中央目录损坏".to_string());
    }
    let entry_count = entry_count_u16 as usize;
    let cd_size = cd_size_u32 as usize;
    let cd_offset = cd_offset_u32 as u64;
    if cd_offset.saturating_add(cd_size as u64) > file_len {
        return Err("无效的 ZIP 归档（中央目录越界）".to_string());
    }

    file.seek(SeekFrom::Start(cd_offset))
        .map_err(|e| format!("定位 ZIP 中央目录失败: {e}"))?;
    let mut cd_buf = vec![0u8; cd_size];
    file.read_exact(&mut cd_buf)
        .map_err(|e| format!("读取 ZIP 中央目录失败: {e}"))?;

    fs::create_dir_all(target_dir).map_err(|e| format!("创建解压目录失败: {e}"))?;

    let mut pos = 0usize;
    let mut total_written = 0usize;
    let mut extracted_paths = Vec::new();
    let mut copy_buf = [0u8; 64 * 1024];

    for _ in 0..entry_count {
        if cancel.load(Ordering::Relaxed) {
            return Err("DOWNLOAD_CANCELLED".to_string());
        }
        if pos + 46 > cd_buf.len() || cd_buf[pos..pos + 4] != CD_SIG {
            return Err("无效的 ZIP 中央目录条目".to_string());
        }
        let method = u16::from_le_bytes([cd_buf[pos + 10], cd_buf[pos + 11]]);
        let comp_size_u32 = u32::from_le_bytes([
            cd_buf[pos + 20],
            cd_buf[pos + 21],
            cd_buf[pos + 22],
            cd_buf[pos + 23],
        ]);
        let name_len = u16::from_le_bytes([cd_buf[pos + 28], cd_buf[pos + 29]]) as usize;
        let extra_len = u16::from_le_bytes([cd_buf[pos + 30], cd_buf[pos + 31]]) as usize;
        let comment_len = u16::from_le_bytes([cd_buf[pos + 32], cd_buf[pos + 33]]) as usize;
        let lfh_offset_u32 = u32::from_le_bytes([
            cd_buf[pos + 42],
            cd_buf[pos + 43],
            cd_buf[pos + 44],
            cd_buf[pos + 45],
        ]);

        if pos + 46 + name_len > cd_buf.len() {
            return Err("ZIP 文件名越界".to_string());
        }
        let raw_name = std::str::from_utf8(&cd_buf[pos + 46..pos + 46 + name_len])
            .map_err(|_| "ZIP 文件名非 UTF-8".to_string())?;
        pos += 46 + name_len + extra_len + comment_len;

        if comp_size_u32 == 0xFFFF_FFFF || lfh_offset_u32 == 0xFFFF_FFFF {
            return Err(format!("不支持 ZIP64 条目: {raw_name}"));
        }
        let comp_size = comp_size_u32 as u64;
        let lfh_offset = lfh_offset_u32 as u64;

        if raw_name.ends_with('/') || raw_name.ends_with('\\') {
            continue;
        }
        if raw_name.contains("..") {
            return Err(format!("ZIP 包含非法路径条目: {raw_name}"));
        }

        let clean_name = raw_name.rsplit(['/', '\\']).next().unwrap_or(raw_name);
        if let Some(allowed) = only_filenames {
            if !allowed.iter().any(|name| clean_name.eq_ignore_ascii_case(name)) {
                continue;
            }
        }
        if !is_safe_segment(clean_name) {
            return Err(format!("ZIP 包含非法文件名条目: {raw_name}"));
        }

        if lfh_offset.saturating_add(30) > file_len {
            return Err(format!("ZIP 条目头越界: {raw_name}"));
        }
        file.seek(SeekFrom::Start(lfh_offset))
            .map_err(|e| format!("定位 ZIP 条目头失败: {e}"))?;
        let mut lfh = [0u8; 30];
        file.read_exact(&mut lfh)
            .map_err(|e| format!("读取 ZIP 条目头失败: {e}"))?;
        if lfh[0..4] != LFH_SIG {
            return Err(format!("ZIP 条目头损坏: {raw_name}"));
        }
        let lfh_name_len = u16::from_le_bytes([lfh[26], lfh[27]]) as u64;
        let lfh_extra_len = u16::from_le_bytes([lfh[28], lfh[29]]) as u64;
        let data_start = lfh_offset + 30 + lfh_name_len + lfh_extra_len;
        if data_start.saturating_add(comp_size) > file_len {
            return Err(format!("ZIP 数据段越界: {raw_name}"));
        }

        file.seek(SeekFrom::Start(data_start))
            .map_err(|e| format!("定位 ZIP 数据段失败: {e}"))?;

        let out_path = target_dir.join(clean_name);
        let out_file = fs::File::create(&out_path)
            .map_err(|e| format!("创建解压文件 {clean_name} 失败: {e}"))?;
        let mut writer = BufWriter::new(out_file);

        let stream_res: Result<(), String> = match method {
            0 => {
                let mut bounded = (&mut file).take(comp_size);
                loop {
                    if cancel.load(Ordering::Relaxed) {
                        break Err("DOWNLOAD_CANCELLED".to_string());
                    }
                    let n = bounded
                        .read(&mut copy_buf)
                        .map_err(|e| format!("读取 ZIP 条目 {clean_name} 失败: {e}"))?;
                    if n == 0 {
                        break Ok(());
                    }
                    total_written = total_written.saturating_add(n);
                    if total_written > max_extracted_bytes {
                        break Err("ZIP 解压总大小超过安全上限".to_string());
                    }
                    writer
                        .write_all(&copy_buf[..n])
                        .map_err(|e| format!("写入解压文件 {clean_name} 失败: {e}"))?;
                }
            }
            8 => {
                let bounded = (&mut file).take(comp_size);
                let mut dec = flate2::read::DeflateDecoder::new(bounded);
                loop {
                    if cancel.load(Ordering::Relaxed) {
                        break Err("DOWNLOAD_CANCELLED".to_string());
                    }
                    let n = dec
                        .read(&mut copy_buf)
                        .map_err(|e| format!("解压 ZIP 条目 {clean_name} 失败: {e}"))?;
                    if n == 0 {
                        break Ok(());
                    }
                    total_written = total_written.saturating_add(n);
                    if total_written > max_extracted_bytes {
                        break Err("ZIP 解压总大小超过安全上限".to_string());
                    }
                    writer
                        .write_all(&copy_buf[..n])
                        .map_err(|e| format!("写入解压文件 {clean_name} 失败: {e}"))?;
                }
            }
            other => Err(format!("不支持的 ZIP 压缩方式 {other}: {clean_name}")),
        };

        if let Err(err) = stream_res {
            drop(writer);
            let _ = fs::remove_file(&out_path);
            return Err(err);
        }

        writer
            .flush()
            .map_err(|e| format!("刷新解压文件 {clean_name} 失败: {e}"))?;
        extracted_paths.push(out_path);
    }

    if extracted_paths.is_empty() {
        return Err("ZIP 归档中没有可解压的有效文件".to_string());
    }
    Ok(extracted_paths)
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
pub async fn assets_delete_installed(
    source: String,
    id: String,
    namespace: Option<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        delete_installed_in(&pie_home_dir(), &source, &id, namespace.as_deref())
    })
    .await
    .map_err(|e| format!("删除资产线程异常: {e}"))?
}

fn trusted_code_file_in(base: &Path) -> PathBuf {
    base.join("trusted-code-assets.json")
}

fn load_trusted_code_store_in(base: &Path) -> TrustedCodeStore {
    let p = trusted_code_file_in(base);
    if let Ok(raw) = fs::read_to_string(&p) {
        if let Ok(store) = serde_json::from_str::<TrustedCodeStore>(&raw) {
            return store;
        }
    }
    TrustedCodeStore::default()
}

fn save_trusted_code_store_in(base: &Path, store: &TrustedCodeStore) -> Result<(), String> {
    let p = trusted_code_file_in(base);
    if let Some(parent) = p.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建代码签名信任目录失败: {e}"))?;
    }
    let pretty = serde_json::to_string_pretty(store).map_err(|e| e.to_string())?;
    fs::write(&p, format!("{pretty}\n")).map_err(|e| format!("保存代码签名信任表失败: {e}"))
}

fn parse_motion_asset_uri(uri: &str) -> Result<(String, Option<String>, String, String), String> {
    let trimmed = uri.trim();
    let rest = trimmed
        .strip_prefix("asset://")
        .ok_or_else(|| format!("非法资产 URI: {uri}"))?;
    let parts: Vec<&str> = rest.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() < 2 || parts.len() > 3 {
        return Err(format!("不支持的动效资产 URI 结构: {uri}"));
    }
    let source = parts[0].to_ascii_lowercase();
    if source == "local" || source == "official" {
        if parts.len() != 2 {
            return Err(format!("资产 URI 段数错误: {uri}"));
        }
        let id = parts[1].split('@').next().unwrap_or(parts[1]);
        if !is_safe_segment(id) {
            return Err(format!("非法资产 ID: {id}"));
        }
        let canonical = format!("asset://{source}/{id}");
        return Ok((source, None, id.to_string(), canonical));
    }
    if source == "community" {
        if parts.len() != 3 {
            return Err(format!("community 资产需包含命名空间: {uri}"));
        }
        let ns = parts[1];
        let id = parts[2].split('@').next().unwrap_or(parts[2]);
        if !is_safe_segment(ns) || !is_safe_segment(id) {
            return Err(format!("非法社区资产路径: {uri}"));
        }
        let canonical = format!("asset://community/{ns}/{id}");
        return Ok((source, Some(ns.to_string()), id.to_string(), canonical));
    }
    Err(format!("不支持的资产来源: {source}"))
}

pub fn assets_read_motion_bundle_in(base: &Path, uri: &str) -> Result<MotionAssetBundleDto, String> {
    let (source, namespace, id, canonical_uri) = parse_motion_asset_uri(uri)?;
    let mut dir = assets_root_in(base).join(&source);
    if let Some(ref ns) = namespace {
        dir = dir.join(ns);
    }
    dir = dir.join(&id);
    if !dir.is_dir() {
        return Err(format!("本地资产尚未安装或目录不存在: {canonical_uri}"));
    }

    let manifest_raw = fs::read_to_string(dir.join("asset.json"))
        .map_err(|e| format!("读取资产清单 asset.json 失败 ({canonical_uri}): {e}"))?;
    let manifest: Value = serde_json::from_str(&manifest_raw)
        .map_err(|e| format!("解析 asset.json 失败 ({canonical_uri}): {e}"))?;

    let entry_name = manifest
        .get("entry")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("自定义动效资产缺少 entry 文件定义: {canonical_uri}"))?
        .to_string();
    if !is_safe_segment(&entry_name) {
        return Err(format!("非法的动效入口文件名: {entry_name}"));
    }
    let entry_path = dir.join(&entry_name);
    let meta = fs::metadata(&entry_path)
        .map_err(|e| format!("无法读取入口文件 {entry_name} ({canonical_uri}): {e}"))?;
    if !meta.is_file() {
        return Err(format!("入口文件不存在: {entry_name}"));
    }
    if meta.len() > 2 * 1024 * 1024 {
        return Err(format!("自定义动效入口文件超过 2 MB 上限: {entry_name}"));
    }
    let bytes = fs::read(&entry_path)
        .map_err(|e| format!("读取入口文件 {entry_name} 失败: {e}"))?;
    let entry_sha256 = sha256_hex(&bytes);
    let entry_content = String::from_utf8(bytes)
        .map_err(|e| format!("入口文件 {entry_name} 不是合法 UTF-8 文本: {e}"))?;

    let trust_level = manifest
        .get("trustLevel")
        .and_then(|v| v.as_str())
        .unwrap_or("data")
        .to_string();

    let (code_approved, trust_status) = if trust_level == "community-code" {
        let store = load_trusted_code_store_in(base);
        match store.entries.get(&canonical_uri) {
            None => (false, "pending".to_string()),
            Some(entry) if !entry.sha256.eq_ignore_ascii_case(&entry_sha256) => {
                (false, "hash-mismatch".to_string())
            }
            Some(entry) if entry.status == "approved" => (true, "approved".to_string()),
            Some(_) => (false, "rejected".to_string()),
        }
    } else {
        (true, "not-required".to_string())
    };

    Ok(MotionAssetBundleDto {
        uri: canonical_uri,
        source,
        id,
        namespace,
        manifest,
        entry_name,
        entry_content,
        entry_sha256,
        trust_level,
        code_approved,
        trust_status,
    })
}

pub fn assets_list_code_trust_in(base: &Path) -> Vec<TrustedCodeEntry> {
    load_trusted_code_store_in(base)
        .entries
        .into_values()
        .collect()
}

pub fn assets_set_code_trust_in(
    base: &Path,
    uri: &str,
    expected_sha256: &str,
    approved: bool,
) -> Result<TrustedCodeEntry, String> {
    let bundle = assets_read_motion_bundle_in(base, uri)?;
    if bundle.trust_level != "community-code" {
        return Err(format!(
            "资产 {} 的 trustLevel 为 {}，无需代码信任授权",
            bundle.uri, bundle.trust_level
        ));
    }
    let exp = expected_sha256.trim();
    if exp.is_empty() || !bundle.entry_sha256.eq_ignore_ascii_case(exp) {
        return Err(format!(
            "SHA-256 校验不匹配（当前磁盘文件: {}，请求摘要: {}），文件可能已变更，请重新审阅后再授权。",
            bundle.entry_sha256, exp
        ));
    }
    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    let asset_name = bundle
        .manifest
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let entry = TrustedCodeEntry {
        uri: bundle.uri.clone(),
        sha256: bundle.entry_sha256,
        status: if approved {
            "approved".to_string()
        } else {
            "rejected".to_string()
        },
        updated_at_ms: now_ms,
        asset_name,
    };
    let mut store = load_trusted_code_store_in(base);
    store.entries.insert(bundle.uri, entry.clone());
    save_trusted_code_store_in(base, &store)?;
    Ok(entry)
}

pub fn assets_summarize_code_trust_in(base: &Path) -> Value {
    let trusted = assets_list_code_trust_in(base);
    let installed = scan_installed_in(base);
    let mut code_assets = Vec::new();
    for asset in installed {
        let kind = asset.manifest.get("kind").and_then(|v| v.as_str()).unwrap_or("");
        let tl = asset
            .manifest
            .get("trustLevel")
            .and_then(|v| v.as_str())
            .unwrap_or("data");
        if kind != "motion" && tl != "community-code" {
            continue;
        }
        if tl != "community-code" {
            continue;
        }
        match assets_read_motion_bundle_in(base, &asset.uri) {
            Ok(b) => {
                code_assets.push(json!({
                    "uri": b.uri,
                    "name": b.manifest.get("name").and_then(|v| v.as_str()).unwrap_or(&b.id),
                    "trustLevel": b.trust_level,
                    "entryName": b.entry_name,
                    "entrySha256": b.entry_sha256,
                    "codeApproved": b.code_approved,
                    "trustStatus": b.trust_status,
                }));
            }
            Err(err) => {
                code_assets.push(json!({
                    "uri": asset.uri,
                    "trustLevel": tl,
                    "codeApproved": false,
                    "trustStatus": "error",
                    "error": err,
                }));
            }
        }
    }
    json!({
        "ok": true,
        "trustedEntries": trusted,
        "codeAssets": code_assets,
    })
}

#[tauri::command]
pub async fn assets_read_motion_bundle(uri: String) -> Result<MotionAssetBundleDto, String> {
    tauri::async_runtime::spawn_blocking(move || assets_read_motion_bundle_in(&pie_home_dir(), &uri))
        .await
        .map_err(|e| format!("读取动效资产包线程异常: {e}"))?
}

#[tauri::command]
pub async fn assets_list_code_trust() -> Result<Vec<TrustedCodeEntry>, String> {
    Ok(assets_list_code_trust_in(&pie_home_dir()))
}

#[tauri::command]
pub async fn assets_set_code_trust(
    uri: String,
    sha256: String,
    approved: bool,
) -> Result<TrustedCodeEntry, String> {
    tauri::async_runtime::spawn_blocking(move || {
        assets_set_code_trust_in(&pie_home_dir(), &uri, &sha256, approved)
    })
    .await
    .map_err(|e| format!("更新代码资产信任状态线程异常: {e}"))?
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
                base64: false,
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
    fn creates_local_binary_base64_sfx_and_resolves_uri() {
        let tmp = std::env::temp_dir().join(format!("pie-aicut-local-sfx-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        // Minimal valid RIFF/WAVE header bytes encoded as Base64 ("UklGRg==")
        let manifest = json!({
            "id": "sfx-test",
            "kind": "media",
            "name": "本地测试音效",
            "version": "1.0.0",
            "license": "User Local",
            "entry": "audio.wav",
            "tags": ["sfx", "local-sfx", "foley"]
        });
        let created = create_local_asset_in(
            &tmp,
            manifest,
            vec![AssetFilePayload {
                name: "audio.wav".to_string(),
                content: "UklGRg==".to_string(),
                base64: true,
            }],
        )
        .expect("create binary local sfx");
        assert_eq!(created.uri, "asset://local/sfx-test");

        let resolved = resolve_asset_uri_to_disk_path_in(&tmp, "asset://local/sfx-test")
            .expect("resolve local sfx uri");
        assert_eq!(fs::read(&resolved).unwrap(), b"RIFF");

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

    fn build_test_zip(entries: &[(&str, &[u8], bool)]) -> Vec<u8> {
        use flate2::write::DeflateEncoder;
        use flate2::Compression;
        use std::io::Write;

        let mut data = Vec::new();
        let mut cd = Vec::new();

        for (name, content, compress) in entries {
            let lfh_offset = data.len() as u32;
            let payload: Vec<u8> = if *compress {
                let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
                enc.write_all(content).unwrap();
                enc.finish().unwrap()
            } else {
                content.to_vec()
            };
            let method: u16 = if *compress { 8 } else { 0 };
            let comp_size = payload.len() as u32;
            let uncomp_size = content.len() as u32;
            let name_bytes = name.as_bytes();
            let name_len = name_bytes.len() as u16;

            // Local file header
            data.extend_from_slice(&[0x50, 0x4b, 0x03, 0x04]);
            data.extend_from_slice(&20u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&method.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u32.to_le_bytes());
            data.extend_from_slice(&comp_size.to_le_bytes());
            data.extend_from_slice(&uncomp_size.to_le_bytes());
            data.extend_from_slice(&name_len.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(name_bytes);
            data.extend_from_slice(&payload);

            // Central directory record
            cd.extend_from_slice(&[0x50, 0x4b, 0x01, 0x02]);
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&method.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&comp_size.to_le_bytes());
            cd.extend_from_slice(&uncomp_size.to_le_bytes());
            cd.extend_from_slice(&name_len.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&lfh_offset.to_le_bytes());
            cd.extend_from_slice(name_bytes);
        }

        let cd_offset = data.len() as u32;
        let cd_size = cd.len() as u32;
        data.extend_from_slice(&cd);

        // EOCD
        data.extend_from_slice(&[0x50, 0x4b, 0x05, 0x06]);
        data.extend_from_slice(&0u16.to_le_bytes());
        data.extend_from_slice(&0u16.to_le_bytes());
        data.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        data.extend_from_slice(&(entries.len() as u16).to_le_bytes());
        data.extend_from_slice(&cd_size.to_le_bytes());
        data.extend_from_slice(&cd_offset.to_le_bytes());
        data.extend_from_slice(&0u16.to_le_bytes());
        data
    }

    #[test]
    fn streams_sha256_and_extracts_zip_file_with_filters_and_safety() {
        use std::sync::atomic::AtomicBool;

        let tmp = std::env::temp_dir().join(format!("pie-aicut-stream-zip-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let abc_path = tmp.join("abc.bin");
        fs::write(&abc_path, b"abc").unwrap();
        let cancel = AtomicBool::new(false);
        assert_eq!(
            sha256_file_hex(&abc_path, &cancel).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        cancel.store(true, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(sha256_file_hex(&abc_path, &cancel).unwrap_err(), "DOWNLOAD_CANCELLED");

        let zip_bytes = build_test_zip(&[
            ("pkg/bin/", b"", false),
            ("pkg/bin/ffmpeg.exe", b"FFMPEG-BIN", true),
            ("pkg/doc/readme with space.txt", b"ignored doc", false),
        ]);
        let zip_path = tmp.join("bundle.zip");
        fs::write(&zip_path, &zip_bytes).unwrap();

        let out_dir = tmp.join("out");
        let cancel_ok = AtomicBool::new(false);
        let extracted = extract_zip_file_to_dir(
            &zip_path,
            &out_dir,
            Some(&["ffmpeg.exe"]),
            1024 * 1024,
            &cancel_ok,
        )
        .unwrap();
        assert_eq!(extracted, vec![out_dir.join("ffmpeg.exe")]);
        assert_eq!(fs::read(out_dir.join("ffmpeg.exe")).unwrap(), b"FFMPEG-BIN");
        assert!(!out_dir.join("readme with space.txt").exists());

        let evil_zip = build_test_zip(&[("pkg/../evil.txt", b"bad", false)]);
        let evil_path = tmp.join("evil.zip");
        fs::write(&evil_path, &evil_zip).unwrap();
        assert!(extract_zip_file_to_dir(&evil_path, &out_dir, None, 1024 * 1024, &cancel_ok).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn reads_motion_bundles_and_enforces_sha256_code_trust() {
        let tmp = std::env::temp_dir().join(format!("pie-aicut-motion-trust-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);

        // Track A (data) requires no approval
        create_local_asset_in(
            &tmp,
            json!({
                "id": "custom-bars",
                "kind": "motion",
                "name": "Custom Bars",
                "version": "1.0.0",
                "license": "MIT",
                "trustLevel": "data",
                "entry": "motion-spec.json"
            }),
            vec![AssetFilePayload {
                name: "motion-spec.json".to_string(),
                content: r#"{"schemaVersion":1,"kind":"declarative-motion","nodes":[]}"#.to_string(),
                base64: false,
            }],
        )
        .unwrap();
        let data_bundle = assets_read_motion_bundle_in(&tmp, "asset://local/custom-bars").unwrap();
        assert_eq!(data_bundle.trust_level, "data");
        assert!(data_bundle.code_approved);
        assert_eq!(data_bundle.trust_status, "not-required");

        // Track B (community-code) starts pending and never auto-trusts
        create_local_asset_in(
            &tmp,
            json!({
                "id": "scripted-chart",
                "kind": "motion",
                "name": "Scripted Chart",
                "version": "1.0.0",
                "license": "MIT",
                "trustLevel": "community-code",
                "entry": "card.mjs"
            }),
            vec![AssetFilePayload {
                name: "card.mjs".to_string(),
                content: "export function measure() { return { width: 400, height: 200 }; }".to_string(),
                base64: false,
            }],
        )
        .unwrap();

        let pending = assets_read_motion_bundle_in(&tmp, "asset://local/scripted-chart").unwrap();
        assert_eq!(pending.trust_level, "community-code");
        assert!(!pending.code_approved);
        assert_eq!(pending.trust_status, "pending");

        // Wrong SHA-256 must fail approval
        assert!(assets_set_code_trust_in(&tmp, "asset://local/scripted-chart", "deadbeef", true).is_err());

        // Matching SHA-256 approves cleanly
        let approved_entry = assets_set_code_trust_in(
            &tmp,
            "asset://local/scripted-chart",
            &pending.entry_sha256,
            true,
        )
        .unwrap();
        assert_eq!(approved_entry.status, "approved");

        let approved_bundle = assets_read_motion_bundle_in(&tmp, "asset://local/scripted-chart").unwrap();
        assert!(approved_bundle.code_approved);
        assert_eq!(approved_bundle.trust_status, "approved");

        // Tampering entry file on disk invalidates trust automatically
        let entry_disk = assets_root_in(&tmp).join("local").join("scripted-chart").join("card.mjs");
        fs::write(&entry_disk, "export function measure() { return { width: 999, height: 200 }; }").unwrap();
        let tampered = assets_read_motion_bundle_in(&tmp, "asset://local/scripted-chart").unwrap();
        assert!(!tampered.code_approved);
        assert_eq!(tampered.trust_status, "hash-mismatch");

        let _ = fs::remove_dir_all(&tmp);
    }
}
