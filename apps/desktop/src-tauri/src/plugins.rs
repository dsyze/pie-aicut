use crate::assets::{is_safe_segment, pie_home_dir, sha256_file_hex, sha256_hex};
use bzip2_rs::DecoderReader as Bz2DecoderReader;
use flate2::read::{DeflateDecoder, GzDecoder};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{self, File};
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::net::TcpListener;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

const MAX_PLUGIN_EXTRACTED_BYTES: usize = 1024 * 1024 * 1024; // 1 GiB
const ZERO_SHA256: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub const RECORDER_STATUS_EVENT: &str = "pie-aicut://recorder-status";
pub const RECORDING_READY_EVENT: &str = "pie-aicut://recording-ready";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRegistryConfig {
    pub id: String,
    pub name: String,
    pub url: String,
    pub kind: String, // "official" | "community"
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginAgentTool {
    pub plugin_id: String,
    pub name: String,
    pub mcp_name: String,
    pub description: String,
    pub input_schema: Value,
    pub endpoint: Option<String>,
    pub method: String,
    pub timeout_secs: u64,
    pub source: String,
    pub running: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRuntimeStatus {
    pub plugin_id: String,
    pub running: bool,
    pub pid: Option<u32>,
    pub port: Option<u16>,
    pub url: Option<String>,
    pub state: Option<String>,
    pub obs_version: Option<String>,
    pub started_at_ms: Option<u64>,
    pub last_error: Option<String>,
    #[serde(default)]
    pub agent_tools: Vec<PluginAgentTool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPluginMeta {
    pub plugin_id: String,
    pub version: String,
    pub sha256: String,
    pub entrypoint: String,
    pub source: String,
    pub trust_level: String,
    pub installed_at_ms: u64,
    pub manifest: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledDiskPlugin {
    pub plugin_id: String,
    pub version: String,
    pub sha256: String,
    pub entrypoint: String,
    pub source: String,
    pub trust_level: String,
    pub installed_at_ms: u64,
    pub local_path: String,
    pub entrypoint_path: String,
    pub entrypoint_exists: bool,
    pub manifest: Value,
    pub runtime: PluginRuntimeStatus,
    #[serde(default)]
    pub agent_tools: Vec<PluginAgentTool>,
}

struct RunningPlugin {
    plugin_id: String,
    child: Child,
    pid: u32,
    port: u16,
    token: String,
    started_at_ms: u64,
    state: String,
    obs_version: Option<String>,
    last_error: Option<String>,
    discovered_tools: Vec<PluginAgentTool>,
    stop_flag: Arc<AtomicBool>,
}

static RUNTIME_PROCESSES: OnceLock<Mutex<HashMap<String, RunningPlugin>>> = OnceLock::new();
static TOKEN_SEQ: AtomicU64 = AtomicU64::new(1);

fn runtime_map() -> &'static Mutex<HashMap<String, RunningPlugin>> {
    RUNTIME_PROCESSES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn plugins_root_in(base: &Path) -> PathBuf {
    base.join("plugins")
}

fn registries_file_in(base: &Path) -> PathBuf {
    base.join("plugin-registries.json")
}

pub fn is_valid_non_zero_sha256(s: &str) -> bool {
    let norm = s.trim().to_ascii_lowercase();
    norm.len() == 64
        && norm.bytes().all(|b| b.is_ascii_hexdigit())
        && norm != ZERO_SHA256
}

fn current_platform_aliases() -> Vec<&'static str> {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        vec!["windows-x86_64", "windows-x64", "win32-x64"]
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        vec!["darwin-aarch64", "macos-arm64", "macos-aarch64"]
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        vec!["darwin-x86_64", "macos-x64", "macos-x86_64"]
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        vec!["linux-x86_64", "linux-x64"]
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        vec!["linux-aarch64", "linux-arm64"]
    }
    #[cfg(not(any(
        all(target_os = "windows", target_arch = "x86_64"),
        all(target_os = "macos", target_arch = "aarch64"),
        all(target_os = "macos", target_arch = "x86_64"),
        all(target_os = "linux", target_arch = "x86_64"),
        all(target_os = "linux", target_arch = "aarch64"),
    )))]
    {
        vec![]
    }
}

pub fn sanitize_relative_path(raw: &str) -> Result<Option<PathBuf>, String> {
    let normalized = raw.replace('\\', "/");
    let trimmed = normalized.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.starts_with('/') {
        return Err(format!("归档包含绝对路径条目: {raw}"));
    }
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        return Err(format!("归档包含盘符路径条目: {raw}"));
    }
    if trimmed.contains('\0') {
        return Err(format!("归档包含空字节路径条目: {raw}"));
    }

    let mut rel = PathBuf::new();
    for part in trimmed.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return Err(format!("归档包含非法路径穿越条目: {raw}"));
        }
        if part.chars().any(|c| c.is_control()) {
            return Err(format!("归档包含非法控制字符路径: {raw}"));
        }
        rel.push(part);
    }
    if rel.as_os_str().is_empty() {
        Ok(None)
    } else {
        Ok(Some(rel))
    }
}

pub fn extract_zip_archive_preserving_paths(
    zip_path: &Path,
    target_dir: &Path,
    max_extracted_bytes: usize,
    cancel: &AtomicBool,
) -> Result<Vec<PathBuf>, String> {
    const EOCD_SIG: [u8; 4] = [0x50, 0x4b, 0x05, 0x06];
    const CD_SIG: [u8; 4] = [0x50, 0x4b, 0x01, 0x02];
    const LFH_SIG: [u8; 4] = [0x50, 0x4b, 0x03, 0x04];

    if cancel.load(Ordering::Relaxed) {
        return Err("DOWNLOAD_CANCELLED".to_string());
    }

    let mut file = File::open(zip_path).map_err(|e| format!("打开 ZIP 归档失败: {e}"))?;
    let file_len = file
        .metadata()
        .map_err(|e| format!("读取 ZIP 大小失败: {e}"))?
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
        return Err("暂不支持 ZIP64 归档或中央目录损坏".to_string());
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
        let version_made_by = u16::from_le_bytes([cd_buf[pos + 4], cd_buf[pos + 5]]);
        let method = u16::from_le_bytes([cd_buf[pos + 10], cd_buf[pos + 11]]);
        let comp_size = u32::from_le_bytes([
            cd_buf[pos + 20],
            cd_buf[pos + 21],
            cd_buf[pos + 22],
            cd_buf[pos + 23],
        ]) as u64;
        let name_len = u16::from_le_bytes([cd_buf[pos + 28], cd_buf[pos + 29]]) as usize;
        let extra_len = u16::from_le_bytes([cd_buf[pos + 30], cd_buf[pos + 31]]) as usize;
        let comment_len = u16::from_le_bytes([cd_buf[pos + 32], cd_buf[pos + 33]]) as usize;
        let ext_attrs = u32::from_le_bytes([
            cd_buf[pos + 38],
            cd_buf[pos + 39],
            cd_buf[pos + 40],
            cd_buf[pos + 41],
        ]);
        let lfh_offset = u32::from_le_bytes([
            cd_buf[pos + 42],
            cd_buf[pos + 43],
            cd_buf[pos + 44],
            cd_buf[pos + 45],
        ]) as u64;

        if pos + 46 + name_len > cd_buf.len() {
            return Err("ZIP 文件名越界".to_string());
        }
        let raw_name = std::str::from_utf8(&cd_buf[pos + 46..pos + 46 + name_len])
            .map_err(|_| "ZIP 文件名非 UTF-8".to_string())?;
        pos += 46 + name_len + extra_len + comment_len;

        let Some(rel_path) = sanitize_relative_path(raw_name)? else {
            continue;
        };

        if raw_name.ends_with('/') || raw_name.ends_with('\\') {
            fs::create_dir_all(target_dir.join(&rel_path))
                .map_err(|e| format!("创建目录失败 {raw_name}: {e}"))?;
            continue;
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

        let out_path = target_dir.join(&rel_path);
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
        }

        file.seek(SeekFrom::Start(data_start))
            .map_err(|e| format!("定位 ZIP 数据段失败: {e}"))?;

        let out_file = File::create(&out_path)
            .map_err(|e| format!("创建解压文件 {raw_name} 失败: {e}"))?;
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
                        .map_err(|e| format!("读取 ZIP 条目 {raw_name} 失败: {e}"))?;
                    if n == 0 {
                        break Ok(());
                    }
                    total_written = total_written.saturating_add(n);
                    if total_written > max_extracted_bytes {
                        break Err("ZIP 解压总大小超过安全上限".to_string());
                    }
                    writer
                        .write_all(&copy_buf[..n])
                        .map_err(|e| format!("写入解压文件 {raw_name} 失败: {e}"))?;
                }
            }
            8 => {
                let bounded = (&mut file).take(comp_size);
                let mut dec = DeflateDecoder::new(bounded);
                loop {
                    if cancel.load(Ordering::Relaxed) {
                        break Err("DOWNLOAD_CANCELLED".to_string());
                    }
                    let n = dec
                        .read(&mut copy_buf)
                        .map_err(|e| format!("解压 ZIP 条目 {raw_name} 失败: {e}"))?;
                    if n == 0 {
                        break Ok(());
                    }
                    total_written = total_written.saturating_add(n);
                    if total_written > max_extracted_bytes {
                        break Err("ZIP 解压总大小超过安全上限".to_string());
                    }
                    writer
                        .write_all(&copy_buf[..n])
                        .map_err(|e| format!("写入解压文件 {raw_name} 失败: {e}"))?;
                }
            }
            other => Err(format!("不支持的 ZIP 压缩方式 {other}: {raw_name}")),
        };

        if let Err(err) = stream_res {
            drop(writer);
            let _ = fs::remove_file(&out_path);
            return Err(err);
        }

        writer
            .flush()
            .map_err(|e| format!("刷新解压文件 {raw_name} 失败: {e}"))?;
        drop(writer);

        #[cfg(unix)]
        {
            if (version_made_by >> 8) == 3 {
                let mode = (ext_attrs >> 16) & 0o777;
                if mode != 0 {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(mode));
                }
            }
        }
        #[cfg(not(unix))]
        let _ = (version_made_by, ext_attrs);

        extracted_paths.push(out_path);
    }

    if extracted_paths.is_empty() {
        return Err("ZIP 归档中没有可解压的有效文件".to_string());
    }
    Ok(extracted_paths)
}

fn parse_tar_octal_or_base256(field: &[u8]) -> Result<u64, String> {
    if !field.is_empty() && (field[0] & 0x80) != 0 {
        let mut acc: u64 = (field[0] & 0x7f) as u64;
        for &b in &field[1..] {
            acc = (acc << 8) | (b as u64);
        }
        return Ok(acc);
    }
    let s = std::str::from_utf8(field)
        .map_err(|_| "TAR 头数字字段非 UTF-8".to_string())?
        .trim_matches(|c: char| c == '\0' || c == ' ');
    if s.is_empty() {
        return Ok(0);
    }
    u64::from_str_radix(s, 8).map_err(|e| format!("TAR 头八进制解析失败 '{s}': {e}"))
}

fn parse_tar_cstr(bytes: &[u8]) -> String {
    let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
    String::from_utf8_lossy(&bytes[..end]).to_string()
}

fn verify_tar_checksum(hdr: &[u8; 512]) -> bool {
    let Ok(expected) = parse_tar_octal_or_base256(&hdr[148..156]) else {
        return false;
    };
    let mut unsigned_sum: u64 = 0;
    let mut signed_sum: i64 = 0;
    for (idx, &b) in hdr.iter().enumerate() {
        let eff = if (148..156).contains(&idx) { b' ' } else { b };
        unsigned_sum += eff as u64;
        signed_sum += (eff as i8) as i64;
    }
    unsigned_sum == expected || (signed_sum >= 0 && signed_sum as u64 == expected)
}

fn parse_pax_records(data: &[u8]) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let text = String::from_utf8_lossy(data);
    for line in text.lines() {
        let Some((_len_part, kv)) = line.split_once(' ') else {
            continue;
        };
        if let Some((k, v)) = kv.split_once('=') {
            out.insert(k.to_string(), v.to_string());
        }
    }
    out
}

fn read_exact_or_eof<R: Read>(r: &mut R, buf: &mut [u8]) -> Result<bool, String> {
    let mut filled = 0;
    while filled < buf.len() {
        let n = r
            .read(&mut buf[filled..])
            .map_err(|e| format!("读取 TAR 流失败: {e}"))?;
        if n == 0 {
            if filled == 0 {
                return Ok(false);
            }
            return Err("TAR 归档在块中间意外截断".to_string());
        }
        filled += n;
    }
    Ok(true)
}

fn discard_tar_bytes<R: Read>(r: &mut R, mut count: u64, cancel: &AtomicBool) -> Result<(), String> {
    let mut buf = [0u8; 8192];
    while count > 0 {
        if cancel.load(Ordering::Relaxed) {
            return Err("DOWNLOAD_CANCELLED".to_string());
        }
        let want = (count as usize).min(buf.len());
        let n = r
            .read(&mut buf[..want])
            .map_err(|e| format!("读取 TAR 数据段失败: {e}"))?;
        if n == 0 {
            return Err("TAR 归档提前结束".to_string());
        }
        count -= n as u64;
    }
    Ok(())
}

fn is_symlink_target_within_root(rel_entry: &Path, link_target: &str) -> bool {
    let normalized = link_target.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains('\0') {
        return false;
    }
    let bytes = normalized.as_bytes();
    if bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic() {
        return false;
    }
    let mut depth: i32 = rel_entry
        .parent()
        .map(|p| p.components().filter(|c| matches!(c, Component::Normal(_))).count() as i32)
        .unwrap_or(0);
    for part in normalized.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            depth -= 1;
            if depth < 0 {
                return false;
            }
        } else {
            depth += 1;
        }
    }
    true
}

pub fn extract_tar_reader_to_dir<R: Read>(
    mut reader: R,
    target_dir: &Path,
    max_extracted_bytes: usize,
    cancel: &AtomicBool,
) -> Result<Vec<PathBuf>, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("DOWNLOAD_CANCELLED".to_string());
    }

    fs::create_dir_all(target_dir).map_err(|e| format!("创建解压目录失败: {e}"))?;

    let mut hdr = [0u8; 512];
    let mut total_written = 0usize;
    let mut extracted_paths = Vec::new();
    let mut copy_buf = [0u8; 64 * 1024];

    let mut next_long_name: Option<String> = None;
    let mut next_long_link: Option<String> = None;
    let mut next_pax: HashMap<String, String> = HashMap::new();

    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("DOWNLOAD_CANCELLED".to_string());
        }
        if !read_exact_or_eof(&mut reader, &mut hdr)? {
            break;
        }
        if hdr.iter().all(|&b| b == 0) {
            break;
        }
        if !verify_tar_checksum(&hdr) {
            return Err("TAR 头校验和无效（归档可能已损坏）".to_string());
        }

        let typeflag = hdr[156];
        let size = parse_tar_octal_or_base256(&hdr[124..136])?;
        let mode = parse_tar_octal_or_base256(&hdr[100..108])? as u32;
        let padding = (512 - (size % 512)) % 512;

        if typeflag == b'L' || typeflag == b'K' || typeflag == b'x' || typeflag == b'g' {
            if size > 1024 * 1024 {
                return Err("TAR 扩展头过大".to_string());
            }
            let mut ext_buf = vec![0u8; size as usize];
            if !read_exact_or_eof(&mut reader, &mut ext_buf)? {
                return Err("TAR 扩展头被截断".to_string());
            }
            discard_tar_bytes(&mut reader, padding, cancel)?;
            match typeflag {
                b'L' => {
                    next_long_name = Some(
                        String::from_utf8_lossy(&ext_buf)
                            .trim_end_matches('\0')
                            .to_string(),
                    );
                }
                b'K' => {
                    next_long_link = Some(
                        String::from_utf8_lossy(&ext_buf)
                            .trim_end_matches('\0')
                            .to_string(),
                    );
                }
                b'x' => {
                    next_pax = parse_pax_records(&ext_buf);
                }
                _ => {}
            }
            continue;
        }

        let raw_name = if let Some(p) = next_pax.remove("path") {
            p
        } else if let Some(ln) = next_long_name.take() {
            ln
        } else {
            let name_part = parse_tar_cstr(&hdr[0..100]);
            let prefix_part = parse_tar_cstr(&hdr[345..500]);
            if prefix_part.is_empty() {
                name_part
            } else {
                format!("{prefix_part}/{name_part}")
            }
        };

        let link_target = next_pax
            .remove("linkpath")
            .or_else(|| next_long_link.take())
            .unwrap_or_else(|| parse_tar_cstr(&hdr[157..257]));
        next_pax.clear();

        let Some(rel_path) = sanitize_relative_path(&raw_name)? else {
            discard_tar_bytes(&mut reader, size + padding, cancel)?;
            continue;
        };

        match typeflag {
            b'5' => {
                fs::create_dir_all(target_dir.join(&rel_path))
                    .map_err(|e| format!("创建 TAR 目录失败 {raw_name}: {e}"))?;
                discard_tar_bytes(&mut reader, size + padding, cancel)?;
            }
            b'2' => {
                discard_tar_bytes(&mut reader, size + padding, cancel)?;
                if !is_symlink_target_within_root(&rel_path, &link_target) {
                    return Err(format!("TAR 符号链接越界: {raw_name} -> {link_target}"));
                }
                let out_path = target_dir.join(&rel_path);
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
                }
                #[cfg(unix)]
                {
                    let _ = fs::remove_file(&out_path);
                    std::os::unix::fs::symlink(&link_target, &out_path)
                        .map_err(|e| format!("创建符号链接失败 {raw_name}: {e}"))?;
                }
                extracted_paths.push(out_path);
            }
            b'0' | b'\0' | b'7' => {
                let out_path = target_dir.join(&rel_path);
                if let Some(parent) = out_path.parent() {
                    fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
                }
                let out_file = File::create(&out_path)
                    .map_err(|e| format!("创建 TAR 解压文件 {raw_name} 失败: {e}"))?;
                let mut writer = BufWriter::new(out_file);
                let mut remaining = size;
                while remaining > 0 {
                    if cancel.load(Ordering::Relaxed) {
                        drop(writer);
                        let _ = fs::remove_file(&out_path);
                        return Err("DOWNLOAD_CANCELLED".to_string());
                    }
                    let want = (remaining as usize).min(copy_buf.len());
                    let n = reader
                        .read(&mut copy_buf[..want])
                        .map_err(|e| format!("解压 TAR 条目 {raw_name} 失败: {e}"))?;
                    if n == 0 {
                        drop(writer);
                        let _ = fs::remove_file(&out_path);
                        return Err(format!("TAR 条目 {raw_name} 内容被截断"));
                    }
                    total_written = total_written.saturating_add(n);
                    if total_written > max_extracted_bytes {
                        drop(writer);
                        let _ = fs::remove_file(&out_path);
                        return Err("TAR 解压总大小超过安全上限".to_string());
                    }
                    writer
                        .write_all(&copy_buf[..n])
                        .map_err(|e| format!("写入 TAR 解压文件 {raw_name} 失败: {e}"))?;
                    remaining -= n as u64;
                }
                writer
                    .flush()
                    .map_err(|e| format!("刷新 TAR 解压文件 {raw_name} 失败: {e}"))?;
                drop(writer);
                discard_tar_bytes(&mut reader, padding, cancel)?;

                #[cfg(unix)]
                {
                    let perm_mode = mode & 0o777;
                    if perm_mode != 0 {
                        use std::os::unix::fs::PermissionsExt;
                        let _ = fs::set_permissions(&out_path, fs::Permissions::from_mode(perm_mode));
                    }
                }
                #[cfg(not(unix))]
                let _ = mode;

                extracted_paths.push(out_path);
            }
            _ => {
                discard_tar_bytes(&mut reader, size + padding, cancel)?;
            }
        }
    }

    if extracted_paths.is_empty() {
        return Err("TAR 归档中没有可解压的有效文件".to_string());
    }
    Ok(extracted_paths)
}

pub fn extract_tar_gz_file_to_dir(
    archive_path: &Path,
    target_dir: &Path,
    max_extracted_bytes: usize,
    cancel: &AtomicBool,
) -> Result<Vec<PathBuf>, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("DOWNLOAD_CANCELLED".to_string());
    }
    let file = File::open(archive_path).map_err(|e| format!("打开 .tar.gz 归档失败: {e}"))?;
    let gz = GzDecoder::new(BufReader::new(file));
    extract_tar_reader_to_dir(gz, target_dir, max_extracted_bytes, cancel)
}

pub fn extract_tar_bz2_file_to_dir(
    archive_path: &Path,
    target_dir: &Path,
    max_extracted_bytes: usize,
    cancel: &AtomicBool,
) -> Result<Vec<PathBuf>, String> {
    if cancel.load(Ordering::Relaxed) {
        return Err("DOWNLOAD_CANCELLED".to_string());
    }
    let file = File::open(archive_path).map_err(|e| format!("打开 .tar.bz2 归档失败: {e}"))?;
    let bz = Bz2DecoderReader::new(BufReader::new(file));
    extract_tar_reader_to_dir(bz, target_dir, max_extracted_bytes, cancel)
}

fn is_valid_tool_name(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() || trimmed.len() > 48 {
        return false;
    }
    let bytes = trimmed.as_bytes();
    bytes[0].is_ascii_alphanumeric()
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'_' || *b == b'-')
}

pub fn build_plugin_mcp_tool_name(plugin_id: &str, tool_name: &str) -> Option<String> {
    if !is_safe_segment(plugin_id) || !is_valid_tool_name(tool_name) {
        return None;
    }
    let norm_id: String = plugin_id
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c == '-' { '_' } else { c })
        .collect();
    Some(format!("plugin__{norm_id}__{}", tool_name.trim()))
}

fn sanitize_plugin_tool_endpoint(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if !trimmed.starts_with("/api/")
        || trimmed.contains("..")
        || trimmed.contains('\\')
        || trimmed
            .chars()
            .any(|c| c.is_whitespace() || c.is_control())
    {
        return None;
    }
    Some(trimmed.to_string())
}

pub fn parse_agent_tools_from_value(
    plugin_id: &str,
    raw: &Value,
    source: &str,
    running: bool,
) -> Vec<PluginAgentTool> {
    let Some(items) = raw
        .as_array()
        .or_else(|| raw.get("tools").and_then(|v| v.as_array()))
    else {
        return Vec::new();
    };

    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for item in items {
        let Some(name_raw) = item.get("name").and_then(|v| v.as_str()).map(str::trim) else {
            continue;
        };
        let Some(mcp_name) = build_plugin_mcp_tool_name(plugin_id, name_raw) else {
            continue;
        };

        let endpoint = match item.get("endpoint") {
            Some(Value::String(s)) if !s.trim().is_empty() => {
                let Some(safe_ep) = sanitize_plugin_tool_endpoint(s) else {
                    continue;
                };
                Some(safe_ep)
            }
            Some(Value::Null) | None => None,
            Some(_) => continue,
        };

        if !seen.insert(mcp_name.clone()) {
            continue;
        }

        let description = item
            .get("description")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Invoke {name_raw} on plugin {plugin_id}"));

        let input_schema = match item.get("inputSchema") {
            Some(schema) if schema.is_object() => schema.clone(),
            _ => json!({ "type": "object", "properties": {} }),
        };

        let method = match item.get("method").and_then(|v| v.as_str()) {
            Some(m) if m.trim().eq_ignore_ascii_case("GET") => "GET".to_string(),
            _ => "POST".to_string(),
        };

        let timeout_secs = item
            .get("timeoutSecs")
            .and_then(|v| v.as_u64())
            .unwrap_or(60)
            .clamp(5, 300);

        out.push(PluginAgentTool {
            plugin_id: plugin_id.to_string(),
            name: name_raw.to_string(),
            mcp_name,
            description,
            input_schema,
            endpoint,
            method,
            timeout_secs,
            source: source.to_string(),
            running,
        });
    }
    out
}

fn merge_plugin_agent_tools(
    plugin_id: &str,
    manifest: &Value,
    live: Option<&[PluginAgentTool]>,
    running: bool,
) -> Vec<PluginAgentTool> {
    let manifest_tools = manifest
        .get("agentTools")
        .map(|v| parse_agent_tools_from_value(plugin_id, v, "manifest", running))
        .unwrap_or_default();

    let mut by_mcp: HashMap<String, PluginAgentTool> = HashMap::new();
    for tool in manifest_tools {
        by_mcp.insert(tool.mcp_name.clone(), tool);
    }
    if let Some(live_tools) = live {
        for tool in live_tools {
            by_mcp.insert(tool.mcp_name.clone(), tool.clone());
        }
    }
    let mut merged: Vec<PluginAgentTool> = by_mcp.into_values().collect();
    merged.sort_by(|a, b| a.mcp_name.cmp(&b.mcp_name));
    merged
}

fn resolve_entrypoint_from_manifest(manifest: &Value) -> Result<PathBuf, String> {
    if let Some(ep) = manifest.get("entrypoint").and_then(|v| v.as_str()) {
        if let Some(rel) = sanitize_relative_path(ep)? {
            return Ok(rel);
        }
    }
    if let Some(platforms) = manifest.get("platforms").and_then(|v| v.as_object()) {
        for alias in current_platform_aliases() {
            if let Some(ep) = platforms
                .get(alias)
                .and_then(|p| p.get("entrypoint"))
                .and_then(|v| v.as_str())
            {
                if let Some(rel) = sanitize_relative_path(ep)? {
                    return Ok(rel);
                }
            }
        }
        for fallback_key in ["any", "noarch"] {
            if let Some(ep) = platforms
                .get(fallback_key)
                .and_then(|p| p.get("entrypoint"))
                .and_then(|v| v.as_str())
            {
                if let Some(rel) = sanitize_relative_path(ep)? {
                    return Ok(rel);
                }
            }
        }
        // Fallback: if single platform entry exists (e.g. generic/integration script)
        if platforms.len() == 1 {
            if let Some(ep) = platforms
                .values()
                .next()
                .and_then(|p| p.get("entrypoint"))
                .and_then(|v| v.as_str())
            {
                if let Some(rel) = sanitize_relative_path(ep)? {
                    return Ok(rel);
                }
            }
        }
    }
    Err("插件清单缺少适用于当前操作系统的 entrypoint 声明".to_string())
}

fn resolve_runtime_hint_from_manifest(manifest: &Value) -> Option<String> {
    if let Some(platforms) = manifest.get("platforms").and_then(|v| v.as_object()) {
        for alias in current_platform_aliases() {
            if let Some(rt) = platforms
                .get(alias)
                .and_then(|p| p.get("runtime"))
                .and_then(|v| v.as_str())
            {
                let trimmed = rt.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_ascii_lowercase());
                }
            }
        }
        for fallback_key in ["any", "noarch"] {
            if let Some(rt) = platforms
                .get(fallback_key)
                .and_then(|p| p.get("runtime"))
                .and_then(|v| v.as_str())
            {
                let trimmed = rt.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_ascii_lowercase());
                }
            }
        }
        if platforms.len() == 1 {
            if let Some(rt) = platforms
                .values()
                .next()
                .and_then(|p| p.get("runtime"))
                .and_then(|v| v.as_str())
            {
                let trimmed = rt.trim();
                if !trimmed.is_empty() {
                    return Some(trimmed.to_ascii_lowercase());
                }
            }
        }
    }
    manifest
        .get("runtime")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty())
}

fn probe_program_available(bin: &str, check_arg: &str) -> bool {
    let mut cmd = Command::new(bin);
    cmd.arg(check_arg)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.status().map(|st| st.success()).unwrap_or(false)
}

fn build_plugin_command(entry_path: &Path, runtime_hint: Option<&str>) -> Command {
    let ext = entry_path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let hint = runtime_hint.unwrap_or("").trim().to_ascii_lowercase();

    if hint == "node" || matches!(ext.as_str(), "mjs" | "js" | "cjs") {
        let mut cmd = Command::new("node");
        cmd.arg(entry_path);
        return cmd;
    }

    if hint == "python" || ext == "py" {
        #[cfg(target_os = "windows")]
        {
            if probe_program_available("python", "--version") {
                let mut cmd = Command::new("python");
                cmd.arg(entry_path);
                return cmd;
            }
            if probe_program_available("python3", "--version") {
                let mut cmd = Command::new("python3");
                cmd.arg(entry_path);
                return cmd;
            }
            if probe_program_available("py", "-3") {
                let mut cmd = Command::new("py");
                cmd.arg("-3").arg(entry_path);
                return cmd;
            }
            let mut cmd = Command::new("python");
            cmd.arg(entry_path);
            return cmd;
        }
        #[cfg(not(target_os = "windows"))]
        {
            let bin = if probe_program_available("python3", "--version") {
                "python3"
            } else {
                "python"
            };
            let mut cmd = Command::new(bin);
            cmd.arg(entry_path);
            return cmd;
        }
    }

    #[cfg(target_os = "windows")]
    if matches!(ext.as_str(), "cmd" | "bat") {
        let mut cmd = Command::new("cmd.exe");
        cmd.args(["/C", &entry_path.to_string_lossy()]);
        return cmd;
    }

    #[cfg(unix)]
    if ext == "sh" {
        let mut cmd = Command::new("sh");
        cmd.arg(entry_path);
        return cmd;
    }

    Command::new(entry_path)
}

fn maybe_unwrap_single_top_dir(staging_dir: &Path, expected_rel: &Path) -> Result<(), String> {
    if staging_dir.join(expected_rel).exists() {
        return Ok(());
    }
    let entries: Vec<PathBuf> = fs::read_dir(staging_dir)
        .map_err(|e| format!("读取解压暂存目录失败: {e}"))?
        .filter_map(|e| e.ok().map(|ent| ent.path()))
        .collect();
    if entries.len() != 1 || !entries[0].is_dir() {
        return Ok(());
    }
    let inner = &entries[0];
    if !inner.join(expected_rel).exists() {
        return Ok(());
    }
    let inner_name = inner
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "__unwrap__".to_string());
    let temp_hold = staging_dir.join(format!(".__unwrap_{}_{}", inner_name, now_ms()));
    fs::rename(inner, &temp_hold).map_err(|e| format!("重命名顶层目录失败: {e}"))?;
    for child in fs::read_dir(&temp_hold).map_err(|e| format!("读取内层目录失败: {e}"))? {
        let child = child.map_err(|e| format!("枚举内层目录失败: {e}"))?;
        let dest = staging_dir.join(child.file_name());
        fs::rename(child.path(), &dest).map_err(|e| format!("提升插件文件层级失败: {e}"))?;
    }
    let _ = fs::remove_dir_all(&temp_hold);
    Ok(())
}

fn replace_dir_safely(staging_dir: &Path, target_dir: &Path) -> Result<(), String> {
    if let Some(parent) = target_dir.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建插件根目录失败: {e}"))?;
    }
    let backup_dir = target_dir.with_file_name(format!(
        ".backup-{}-{}",
        target_dir.file_name().and_then(|n| n.to_str()).unwrap_or("plugin"),
        now_ms()
    ));
    let had_existing = target_dir.exists();
    if had_existing {
        fs::rename(target_dir, &backup_dir)
            .map_err(|e| format!("备份旧版插件目录失败（请先停止运行中的插件进程）: {e}"))?;
    }
    if let Err(err) = fs::rename(staging_dir, target_dir) {
        if had_existing && backup_dir.exists() {
            let _ = fs::rename(&backup_dir, target_dir);
        }
        return Err(format!("安装插件到目标目录失败: {err}"));
    }
    if backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }
    Ok(())
}

pub fn install_plugin_archive_into_dir_in(
    base_dir: &Path,
    plugin_id: &str,
    version: &str,
    archive_path: &Path,
    archive_format: &str,
    verified_sha256: &str,
    manifest: &Value,
    source: &str,
    trust_level: &str,
    cancel: &AtomicBool,
) -> Result<InstalledDiskPlugin, String> {
    if !is_safe_segment(plugin_id) {
        return Err(format!("非法的插件 ID: {plugin_id}"));
    }
    if !is_valid_non_zero_sha256(verified_sha256) {
        return Err("插件安装要求有效的非全零 64 位 SHA-256 校验值".to_string());
    }

    let entrypoint_rel = resolve_entrypoint_from_manifest(manifest)?;
    let entrypoint_str = entrypoint_rel.to_string_lossy().replace('\\', "/");

    let plugins_root = plugins_root_in(base_dir);
    fs::create_dir_all(&plugins_root).map_err(|e| format!("创建插件根目录失败: {e}"))?;
    let staging_dir = plugins_root.join(format!(".staging-{plugin_id}-{}", now_ms()));
    let _ = fs::remove_dir_all(&staging_dir);

    let extract_res = if archive_format.eq_ignore_ascii_case("tar.gz")
        || archive_format.eq_ignore_ascii_case("tgz")
    {
        extract_tar_gz_file_to_dir(archive_path, &staging_dir, MAX_PLUGIN_EXTRACTED_BYTES, cancel)
    } else {
        extract_zip_archive_preserving_paths(
            archive_path,
            &staging_dir,
            MAX_PLUGIN_EXTRACTED_BYTES,
            cancel,
        )
    };
    if let Err(err) = extract_res {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(err);
    }

    if let Err(err) = maybe_unwrap_single_top_dir(&staging_dir, &entrypoint_rel) {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(err);
    }

    let staged_entry = staging_dir.join(&entrypoint_rel);
    if !staged_entry.is_file() {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(format!(
            "插件包缺少预期可执行入口文件: {entrypoint_str}"
        ));
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = fs::metadata(&staged_entry) {
            let mut perms = meta.permissions();
            perms.set_mode(0o755);
            let _ = fs::set_permissions(&staged_entry, perms);
        }
    }

    let installed_at_ms = now_ms();
    let meta = InstalledPluginMeta {
        plugin_id: plugin_id.to_string(),
        version: version.trim().to_string(),
        sha256: verified_sha256.trim().to_ascii_lowercase(),
        entrypoint: entrypoint_str.clone(),
        source: source.to_string(),
        trust_level: trust_level.to_string(),
        installed_at_ms,
        manifest: manifest.clone(),
    };

    let meta_json = serde_json::to_string_pretty(&meta)
        .map_err(|e| format!("序列化 installed.json 失败: {e}"))?;
    if let Err(e) = fs::write(staging_dir.join("installed.json"), meta_json) {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(format!("写入 installed.json 失败: {e}"));
    }
    if !staging_dir.join("plugin.json").exists() {
        if let Ok(m_raw) = serde_json::to_string_pretty(manifest) {
            let _ = fs::write(staging_dir.join("plugin.json"), m_raw);
        }
    }

    // Stop any running instance of this plugin before swapping directory (prevents Windows file locks).
    let _ = stop_plugin_internal(plugin_id);

    let target_dir = plugins_root.join(plugin_id);
    if let Err(err) = replace_dir_safely(&staging_dir, &target_dir) {
        let _ = fs::remove_dir_all(&staging_dir);
        return Err(err);
    }

    let final_entry = target_dir.join(&entrypoint_rel);
    let runtime = get_runtime_status_for(plugin_id);
    let agent_tools = merge_plugin_agent_tools(
        plugin_id,
        manifest,
        Some(&runtime.agent_tools),
        runtime.running,
    );
    Ok(InstalledDiskPlugin {
        plugin_id: plugin_id.to_string(),
        version: meta.version,
        sha256: meta.sha256,
        entrypoint: entrypoint_str,
        source: meta.source,
        trust_level: meta.trust_level,
        installed_at_ms,
        local_path: target_dir.to_string_lossy().to_string(),
        entrypoint_path: final_entry.to_string_lossy().to_string(),
        entrypoint_exists: final_entry.is_file(),
        manifest: manifest.clone(),
        runtime,
        agent_tools,
    })
}

pub fn list_installed_plugins_in(base_dir: &Path) -> Result<Vec<InstalledDiskPlugin>, String> {
    let root = plugins_root_in(base_dir);
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for entry in fs::read_dir(&root).map_err(|e| format!("读取插件目录失败: {e}"))? {
        let Ok(entry) = entry else { continue };
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let dir_name = entry.file_name().to_string_lossy().to_string();
        if dir_name.starts_with('.') || !is_safe_segment(&dir_name) {
            continue;
        }
        let installed_path = path.join("installed.json");
        let plugin_json_path = path.join("plugin.json");

        if installed_path.is_file() {
            let Ok(raw) = fs::read_to_string(&installed_path) else {
                continue;
            };
            let Ok(meta) = serde_json::from_str::<InstalledPluginMeta>(&raw) else {
                continue;
            };
            let entry_rel = sanitize_relative_path(&meta.entrypoint)
                .ok()
                .flatten()
                .unwrap_or_else(|| PathBuf::from(&meta.entrypoint));
            let entry_abs = path.join(&entry_rel);
            let runtime = get_runtime_status_for(&meta.plugin_id);
            let agent_tools = merge_plugin_agent_tools(
                &meta.plugin_id,
                &meta.manifest,
                Some(&runtime.agent_tools),
                runtime.running,
            );
            out.push(InstalledDiskPlugin {
                plugin_id: meta.plugin_id,
                version: meta.version,
                sha256: meta.sha256,
                entrypoint: meta.entrypoint,
                source: meta.source,
                trust_level: meta.trust_level,
                installed_at_ms: meta.installed_at_ms,
                local_path: path.to_string_lossy().to_string(),
                entrypoint_path: entry_abs.to_string_lossy().to_string(),
                entrypoint_exists: entry_abs.is_file(),
                manifest: meta.manifest,
                runtime,
                agent_tools,
            });
        } else if plugin_json_path.is_file() {
            let Ok(raw) = fs::read_to_string(&plugin_json_path) else {
                continue;
            };
            let Ok(manifest) = serde_json::from_str::<Value>(&raw) else {
                continue;
            };
            let plugin_id = manifest
                .get("id")
                .and_then(|v| v.as_str())
                .unwrap_or(&dir_name)
                .to_string();
            let version = manifest
                .get("version")
                .and_then(|v| v.as_str())
                .unwrap_or("0.0.0")
                .to_string();
            let entry_rel = resolve_entrypoint_from_manifest(&manifest).unwrap_or_default();
            let entry_abs = path.join(&entry_rel);
            let runtime = get_runtime_status_for(&plugin_id);
            let agent_tools = merge_plugin_agent_tools(
                &plugin_id,
                &manifest,
                Some(&runtime.agent_tools),
                runtime.running,
            );
            out.push(InstalledDiskPlugin {
                plugin_id,
                version,
                sha256: String::new(),
                entrypoint: entry_rel.to_string_lossy().replace('\\', "/"),
                source: "local".to_string(),
                trust_level: "community".to_string(),
                installed_at_ms: 0,
                local_path: path.to_string_lossy().to_string(),
                entrypoint_path: entry_abs.to_string_lossy().to_string(),
                entrypoint_exists: !entry_rel.as_os_str().is_empty() && entry_abs.is_file(),
                manifest,
                runtime,
                agent_tools,
            });
        }
    }
    out.sort_by(|a, b| a.plugin_id.cmp(&b.plugin_id));
    Ok(out)
}

fn find_plugin_json_in_dir(staging_dir: &Path) -> Option<PathBuf> {
    let root_pj = staging_dir.join("plugin.json");
    if root_pj.is_file() {
        return Some(root_pj);
    }
    let entries: Vec<PathBuf> = fs::read_dir(staging_dir)
        .ok()?
        .filter_map(|e| e.ok().map(|ent| ent.path()))
        .collect();
    if entries.len() == 1 && entries[0].is_dir() {
        let nested = entries[0].join("plugin.json");
        if nested.is_file() {
            return Some(nested);
        }
    }
    None
}

pub fn import_plugin_archive_in(
    base_dir: &Path,
    archive_path: &Path,
) -> Result<InstalledDiskPlugin, String> {
    if !archive_path.is_file() {
        return Err(format!("离线插件包不存在: {}", archive_path.display()));
    }
    let name_lower = archive_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let archive_format = if name_lower.ends_with(".tar.gz") || name_lower.ends_with(".tgz") {
        "tar.gz"
    } else if name_lower.ends_with(".zip") {
        "zip"
    } else {
        return Err("仅支持导入 .zip 或 .tar.gz / .tgz 格式插件包".to_string());
    };

    let cancel = AtomicBool::new(false);
    let actual_sha = sha256_file_hex(archive_path, &cancel)?;

    let plugins_root = plugins_root_in(base_dir);
    fs::create_dir_all(&plugins_root).map_err(|e| format!("创建插件目录失败: {e}"))?;
    let probe_dir = plugins_root.join(format!(".probe-import-{}", now_ms()));
    let _ = fs::remove_dir_all(&probe_dir);

    let extract_res = if archive_format == "tar.gz" {
        extract_tar_gz_file_to_dir(archive_path, &probe_dir, MAX_PLUGIN_EXTRACTED_BYTES, &cancel)
    } else {
        extract_zip_archive_preserving_paths(
            archive_path,
            &probe_dir,
            MAX_PLUGIN_EXTRACTED_BYTES,
            &cancel,
        )
    };
    if let Err(err) = extract_res {
        let _ = fs::remove_dir_all(&probe_dir);
        return Err(err);
    }

    let pj_path = find_plugin_json_in_dir(&probe_dir);
    let manifest_res = match pj_path {
        Some(p) => fs::read_to_string(&p)
            .map_err(|e| format!("读取包内 plugin.json 失败: {e}"))
            .and_then(|raw| {
                serde_json::from_str::<Value>(&raw)
                    .map_err(|e| format!("解析包内 plugin.json 失败: {e}"))
            }),
        None => Err("离线插件包中缺少 plugin.json 清单文件".to_string()),
    };
    let _ = fs::remove_dir_all(&probe_dir);
    let manifest = manifest_res?;

    let plugin_id = manifest
        .get("id")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "plugin.json 缺少 id 字段".to_string())?
        .trim()
        .to_string();
    let version = manifest
        .get("version")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "plugin.json 缺少 version 字段".to_string())?
        .trim()
        .to_string();
    let trust = manifest
        .get("trustLevel")
        .and_then(|v| v.as_str())
        .unwrap_or("community");

    install_plugin_archive_into_dir_in(
        base_dir,
        &plugin_id,
        &version,
        archive_path,
        archive_format,
        &actual_sha,
        &manifest,
        "local-import",
        trust,
        &cancel,
    )
}

pub fn uninstall_plugin_in(base_dir: &Path, plugin_id: &str) -> Result<(), String> {
    if !is_safe_segment(plugin_id) {
        return Err(format!("非法的插件 ID: {plugin_id}"));
    }
    let _ = stop_plugin_internal(plugin_id);
    let dir = plugins_root_in(base_dir).join(plugin_id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("删除插件目录失败: {e}"))?;
    }
    Ok(())
}

// ── Companion Runtime Management (Phase 4) ────────────────────────────────────

fn generate_random_token_hex() -> String {
    let mut seed = Vec::with_capacity(128);
    let seq = TOKEN_SEQ.fetch_add(1, Ordering::Relaxed);
    seed.extend_from_slice(&seq.to_le_bytes());
    seed.extend_from_slice(&std::process::id().to_le_bytes());
    seed.extend_from_slice(&now_ms().to_le_bytes());
    // std::collections::hash_map::RandomState uses OS CSPRNG under the hood.
    for _ in 0..4 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write(&seed);
        seed.extend_from_slice(&h.finish().to_le_bytes());
    }
    #[cfg(unix)]
    if let Ok(mut f) = File::open("/dev/urandom") {
        let mut buf = [0u8; 32];
        if f.read_exact(&mut buf).is_ok() {
            seed.extend_from_slice(&buf);
        }
    }
    sha256_hex(&seed)
}

fn allocate_loopback_port(preferred: Option<u16>) -> Result<u16, String> {
    if let Some(p) = preferred {
        if (1024..=65535).contains(&p) {
            if let Ok(listener) = TcpListener::bind(("127.0.0.1", p)) {
                return listener
                    .local_addr()
                    .map(|a| a.port())
                    .map_err(|e| format!("获取本地端口失败: {e}"));
            }
        }
    }
    let listener = TcpListener::bind(("127.0.0.1", 0))
        .map_err(|e| format!("分配本地环回端口失败: {e}"))?;
    listener
        .local_addr()
        .map(|a| a.port())
        .map_err(|e| format!("获取动态端口失败: {e}"))
}

fn default_status(plugin_id: &str) -> PluginRuntimeStatus {
    PluginRuntimeStatus {
        plugin_id: plugin_id.to_string(),
        running: false,
        pid: None,
        port: None,
        url: None,
        state: None,
        obs_version: None,
        started_at_ms: None,
        last_error: None,
        agent_tools: Vec::new(),
    }
}

fn refresh_exit_state(proc_entry: &mut RunningPlugin) -> bool {
    match proc_entry.child.try_wait() {
        Ok(Some(_exit_status)) => {
            proc_entry.stop_flag.store(true, Ordering::Relaxed);
            false
        }
        Ok(None) => true,
        Err(_) => false,
    }
}

pub fn get_runtime_status_for(plugin_id: &str) -> PluginRuntimeStatus {
    let Ok(mut guard) = runtime_map().lock() else {
        return default_status(plugin_id);
    };
    let Some(entry) = guard.get_mut(plugin_id) else {
        return default_status(plugin_id);
    };
    if !refresh_exit_state(entry) {
        let last_err = entry.last_error.clone();
        guard.remove(plugin_id);
        let mut st = default_status(plugin_id);
        st.last_error = last_err;
        return st;
    }
    PluginRuntimeStatus {
        plugin_id: entry.plugin_id.clone(),
        running: true,
        pid: Some(entry.pid),
        port: Some(entry.port),
        url: Some(format!("http://127.0.0.1:{}", entry.port)),
        state: Some(entry.state.clone()),
        obs_version: entry.obs_version.clone(),
        started_at_ms: Some(entry.started_at_ms),
        last_error: entry.last_error.clone(),
        agent_tools: entry.discovered_tools.clone(),
    }
}

pub fn list_all_runtime_statuses() -> Vec<PluginRuntimeStatus> {
    let Ok(mut guard) = runtime_map().lock() else {
        return Vec::new();
    };
    let mut dead = Vec::new();
    let mut out = Vec::new();
    for (id, entry) in guard.iter_mut() {
        if !refresh_exit_state(entry) {
            dead.push(id.clone());
        } else {
            out.push(PluginRuntimeStatus {
                plugin_id: entry.plugin_id.clone(),
                running: true,
                pid: Some(entry.pid),
                port: Some(entry.port),
                url: Some(format!("http://127.0.0.1:{}", entry.port)),
                state: Some(entry.state.clone()),
                obs_version: entry.obs_version.clone(),
                started_at_ms: Some(entry.started_at_ms),
                last_error: entry.last_error.clone(),
                agent_tools: entry.discovered_tools.clone(),
            });
        }
    }
    for id in dead {
        guard.remove(&id);
    }
    out
}

pub fn stop_plugin_internal(plugin_id: &str) -> Result<PluginRuntimeStatus, String> {
    let removed = {
        let Ok(mut guard) = runtime_map().lock() else {
            return Ok(default_status(plugin_id));
        };
        guard.remove(plugin_id)
    };
    let Some(mut entry) = removed else {
        return Ok(default_status(plugin_id));
    };

    entry.stop_flag.store(true, Ordering::Relaxed);
    let url = format!("http://127.0.0.1:{}/api/shutdown", entry.port);
    let auth = format!("Bearer {}", entry.token);
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(500))
        .timeout(Duration::from_millis(1500))
        .build();
    let _ = agent
        .post(&url)
        .set("Authorization", &auth)
        .set("Content-Type", "application/json")
        .send_string("{}");

    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        match entry.child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(50));
            }
            _ => {
                let _ = entry.child.kill();
                let _ = entry.child.wait();
                break;
            }
        }
    }
    Ok(default_status(plugin_id))
}

pub fn shutdown_all_plugins() {
    let ids: Vec<String> = {
        let Ok(guard) = runtime_map().lock() else {
            return;
        };
        guard.keys().cloned().collect()
    };
    for id in ids {
        let _ = stop_plugin_internal(&id);
    }
}

fn spawn_sse_status_listener<R: tauri::Runtime>(
    app: AppHandle<R>,
    plugin_id: String,
    port: u16,
    token: String,
    stop_flag: Arc<AtomicBool>,
) {
    let _ = thread::Builder::new()
        .name(format!("pie-plugin-sse-{plugin_id}"))
        .spawn(move || {
            let stream_url = format!("http://127.0.0.1:{port}/api/events/stream");
            let auth = format!("Bearer {token}");
            let agent = ureq::AgentBuilder::new()
                .timeout_connect(Duration::from_secs(2))
                .timeout_read(Duration::from_secs(5))
                .build();

            while !stop_flag.load(Ordering::Relaxed) {
                let Ok(resp) = agent.get(&stream_url).set("Authorization", &auth).call() else {
                    if stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    thread::sleep(Duration::from_millis(400));
                    continue;
                };
                let reader = BufReader::new(resp.into_reader());
                let mut cur_event = String::from("message");
                for line in reader.lines() {
                    if stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let Ok(line) = line else { break };
                    if line.is_empty() {
                        cur_event = String::from("message");
                        continue;
                    }
                    if let Some(ev) = line.strip_prefix("event:") {
                        cur_event = ev.trim().to_string();
                    } else if let Some(data) = line.strip_prefix("data:") {
                        let raw = data.trim();
                        if let Ok(val) = serde_json::from_str::<Value>(raw) {
                            if cur_event == "status" {
                                if let Some(st) = val.get("state").and_then(|v| v.as_str()) {
                                    if let Ok(mut guard) = runtime_map().lock() {
                                        if let Some(entry) = guard.get_mut(&plugin_id) {
                                            entry.state = st.to_string();
                                        }
                                    }
                                }
                                let _ = app.emit(
                                    RECORDER_STATUS_EVENT,
                                    json!({ "pluginId": plugin_id, "status": val }),
                                );
                            } else if cur_event == "recording_ready" {
                                let _ = app.emit(
                                    RECORDING_READY_EVENT,
                                    json!({ "pluginId": plugin_id, "bundle": val }),
                                );
                            }
                        }
                    }
                }
                if !stop_flag.load(Ordering::Relaxed) {
                    thread::sleep(Duration::from_millis(300));
                }
            }
        });
}

// ── Tauri Commands ────────────────────────────────────────────────────────────

#[tauri::command]
pub fn plugins_get_root_dir() -> String {
    plugins_root_in(&pie_home_dir()).to_string_lossy().to_string()
}

#[tauri::command]
pub fn plugins_default_recording_dir() -> String {
    let home = std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    #[cfg(target_os = "macos")]
    let base = home.join("Movies");
    #[cfg(not(target_os = "macos"))]
    let base = home.join("Videos");
    base.join("Pie AICut Recordings")
        .to_string_lossy()
        .to_string()
}

// Scans every plugin folder + manifest; keep it off the main thread (sync commands block all windows).
#[tauri::command]
pub async fn plugins_list_installed() -> Result<Vec<InstalledDiskPlugin>, String> {
    tauri::async_runtime::spawn_blocking(|| list_installed_plugins_in(&pie_home_dir()))
        .await
        .map_err(|e| format!("扫描已安装插件线程异常: {e}"))?
}

#[tauri::command]
pub fn plugins_list_registries() -> Result<Vec<PluginRegistryConfig>, String> {
    let path = registries_file_in(&pie_home_dir());
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取插件源列表失败: {e}"))?;
    let regs = serde_json::from_str::<Vec<PluginRegistryConfig>>(&raw)
        .map_err(|e| format!("解析插件源列表失败: {e}"))?;
    Ok(regs)
}

#[tauri::command]
pub fn plugins_save_registries(
    registries: Vec<PluginRegistryConfig>,
) -> Result<Vec<PluginRegistryConfig>, String> {
    let home = pie_home_dir();
    fs::create_dir_all(&home).map_err(|e| format!("创建目录失败: {e}"))?;
    let path = registries_file_in(&home);
    let raw = serde_json::to_string_pretty(&registries)
        .map_err(|e| format!("序列化插件源失败: {e}"))?;
    fs::write(&path, raw).map_err(|e| format!("保存插件源失败: {e}"))?;
    Ok(registries)
}

#[tauri::command]
pub async fn plugins_fetch_registry(url: String) -> Result<Value, String> {
    let trimmed = url.trim().to_string();
    if !trimmed.starts_with("https://")
        && !trimmed.starts_with("http://127.0.0.1")
        && !trimmed.starts_with("http://localhost")
    {
        return Err("仅允许通过 HTTPS 或本地环回地址拉取插件源".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(8))
            .timeout(Duration::from_secs(15))
            .build();
        let resp = agent
            .get(&trimmed)
            .call()
            .map_err(|e| format!("拉取插件源失败: {e}"))?;
        let text = resp
            .into_string()
            .map_err(|e| format!("读取插件源响应失败: {e}"))?;
        let clean = text.trim_start_matches('\u{feff}');
        let mut doc = serde_json::from_str::<Value>(clean)
            .map_err(|e| format!("解析插件源 JSON 失败: {e}"))?;

        // Resolve nested manifestUrl entries if this is a plugins.index.json file.
        if let Some(arr) = doc.get_mut("plugins").and_then(|v| v.as_array_mut()) {
            for item in arr.iter_mut() {
                if item.get("platforms").and_then(|v| v.as_object()).is_some() {
                    continue;
                }
                let Some(m_url) = item.get("manifestUrl").and_then(|v| v.as_str()).map(|s| s.to_string()) else {
                    continue;
                };
                if !m_url.starts_with("https://")
                    && !m_url.starts_with("http://127.0.0.1")
                    && !m_url.starts_with("http://localhost")
                {
                    continue;
                }
                if let Ok(m_resp) = agent.get(&m_url).call() {
                    if let Ok(m_txt) = m_resp.into_string() {
                        if let Ok(m_json) = serde_json::from_str::<Value>(m_txt.trim_start_matches('\u{feff}')) {
                            *item = m_json;
                        }
                    }
                }
            }
        }
        Ok(doc)
    })
    .await
    .map_err(|e| format!("拉取插件源线程异常: {e}"))?
}

#[tauri::command]
pub async fn plugins_import_archive(archive_path: String) -> Result<InstalledDiskPlugin, String> {
    let trimmed = archive_path.trim().to_string();
    if trimmed.is_empty() {
        return Err("离线插件包路径不能为空".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        import_plugin_archive_in(&pie_home_dir(), Path::new(&trimmed))
    })
    .await
    .map_err(|e| format!("导入离线插件线程异常: {e}"))?
}

#[tauri::command]
pub async fn plugins_uninstall(plugin_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || uninstall_plugin_in(&pie_home_dir(), &plugin_id))
        .await
        .map_err(|e| format!("卸载插件线程异常: {e}"))?
}

fn plugin_start_sync_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn probe_plugin_live_tools(plugin_id: &str, port: u16, token: &str) -> Vec<PluginAgentTool> {
    let url = format!("http://127.0.0.1:{port}/api/tools");
    let auth = format!("Bearer {token}");
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(800))
        .timeout(Duration::from_secs(2))
        .build();
    let Ok(resp) = agent.get(&url).set("Authorization", &auth).call() else {
        return Vec::new();
    };
    let Ok(txt) = resp.into_string() else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<Value>(&txt) else {
        return Vec::new();
    };
    parse_agent_tools_from_value(plugin_id, &val, "live", true)
}

fn resolve_plugin_runtime_root(plugin_local_path: &Path, entry_path: &Path) -> PathBuf {
    // On macOS, `.app` bundles place `Contents/Frameworks`, `Contents/PlugIns`, and
    // `Contents/Resources/data` relative to `Contents/MacOS/<bin>` rather than the outer
    // plugin install directory.
    if let Some(macos_dir) = entry_path.parent() {
        if macos_dir.file_name().and_then(|n| n.to_str()) == Some("MacOS") {
            if let Some(contents_dir) = macos_dir.parent() {
                if contents_dir.file_name().and_then(|n| n.to_str()) == Some("Contents") {
                    return macos_dir.to_path_buf();
                }
            }
        }
    }
    plugin_local_path.to_path_buf()
}

#[cfg(target_os = "macos")]
fn prepare_macos_plugin_bundle(entry_path: &Path) {
    let Some(macos_dir) = entry_path.parent() else {
        return;
    };
    if macos_dir.file_name().and_then(|n| n.to_str()) != Some("MacOS") {
        return;
    }
    let Some(contents_dir) = macos_dir.parent() else {
        return;
    };
    if contents_dir.file_name().and_then(|n| n.to_str()) != Some("Contents") {
        return;
    }
    if let Some(app_bundle_dir) = contents_dir.parent() {
        let _ = Command::new("xattr")
            .args(["-dr", "com.apple.quarantine"])
            .arg(app_bundle_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    // libobs `os_dlopen("libobs-metal")` on macOS resolves to `libobs-metal.so`
    // when no extension is specified, while `.app/Contents/Frameworks` ships `.dylib`.
    let frameworks_dir = contents_dir.join("Frameworks");
    if frameworks_dir.is_dir() {
        for stem in ["libobs-metal", "libobs-opengl"] {
            let dylib_name = format!("{stem}.dylib");
            let so_path = frameworks_dir.join(format!("{stem}.so"));
            if frameworks_dir.join(&dylib_name).exists() && !so_path.exists() {
                let _ = std::os::unix::fs::symlink(&dylib_name, &so_path);
            }
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn prepare_macos_plugin_bundle(_entry_path: &Path) {}

pub fn start_plugin_blocking<R: tauri::Runtime>(
    app: Option<AppHandle<R>>,
    base_dir: &Path,
    plugin_id: &str,
) -> Result<PluginRuntimeStatus, String> {
    if !is_safe_segment(plugin_id) {
        return Err(format!("非法的插件 ID: {plugin_id}"));
    }
    let _start_guard = plugin_start_sync_lock()
        .lock()
        .map_err(|_| "plugin startup lock poisoned".to_string())?;

    let existing = get_runtime_status_for(plugin_id);
    if existing.running {
        return Ok(existing);
    }

    let installed_list = list_installed_plugins_in(base_dir)?;
    let plugin = installed_list
        .into_iter()
        .find(|p| p.plugin_id == plugin_id)
        .ok_or_else(|| format!("插件未安装: {plugin_id}"))?;
    if !plugin.entrypoint_exists {
        return Err(format!("插件可执行入口不存在: {}", plugin.entrypoint_path));
    }

    let preferred_port = plugin
        .manifest
        .get("protocol")
        .and_then(|p| p.get("defaultPort"))
        .and_then(|v| v.as_u64())
        .and_then(|v| u16::try_from(v).ok());
    let port = allocate_loopback_port(preferred_port)?;
    let token = generate_random_token_hex();
    let parent_pid = std::process::id();
    let bridge_file = base_dir.join("bridge.json");
    let entry_path = PathBuf::from(&plugin.entrypoint_path);
    prepare_macos_plugin_bundle(&entry_path);
    let runtime_root = resolve_plugin_runtime_root(Path::new(&plugin.local_path), &entry_path);
    let runtime_hint = resolve_runtime_hint_from_manifest(&plugin.manifest);

    let mut cmd = build_plugin_command(&entry_path, runtime_hint.as_deref());
    cmd.arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(port.to_string())
        .arg("--token")
        .arg(&token)
        .arg("--parent-pid")
        .arg(parent_pid.to_string())
        .arg("--bridge-file")
        .arg(&bridge_file)
        .arg("--runtime-root")
        .arg(&runtime_root)
        .current_dir(&runtime_root)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动插件进程 {plugin_id} 失败: {e}"))?;
    let pid = child.id();

    let stderr_tail: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    if let Some(stderr) = child.stderr.take() {
        let tail_ref = Arc::clone(&stderr_tail);
        let _ = thread::Builder::new()
            .name(format!("pie-plugin-stderr-{plugin_id}"))
            .spawn(move || {
                let reader = BufReader::new(stderr);
                for line in reader.lines().map_while(Result::ok) {
                    let trimmed = line.trim().to_string();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(mut buf) = tail_ref.lock() {
                        if buf.len() >= 24 {
                            buf.remove(0);
                        }
                        buf.push(trimmed);
                    }
                }
            });
    }

    let format_stderr_tail = || -> String {
        let Ok(buf) = stderr_tail.lock() else {
            return String::new();
        };
        if buf.is_empty() {
            String::new()
        } else {
            format!("\nstderr: {}", buf.join(" | "))
        }
    };

    let health_url = format!("http://127.0.0.1:{port}/api/health");
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_millis(500))
        .timeout(Duration::from_millis(800))
        .build();
    let deadline = Instant::now() + Duration::from_secs(45);
    let mut ready_health: Option<Value> = None;

    while Instant::now() < deadline {
        if let Ok(Some(exit_st)) = child.try_wait() {
            thread::sleep(Duration::from_millis(40));
            return Err(format!("插件进程启动后提前退出 ({exit_st}){}", format_stderr_tail()));
        }
        if let Ok(resp) = agent.get(&health_url).call() {
            if let Ok(txt) = resp.into_string() {
                if let Ok(val) = serde_json::from_str::<Value>(&txt) {
                    ready_health = Some(val);
                    break;
                }
            }
        }
        thread::sleep(Duration::from_millis(120));
    }

    let Some(health_json) = ready_health else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(format!(
            "等待插件 {plugin_id} 健康检查超时 (45s){}",
            format_stderr_tail()
        ));
    };

    let obs_version = health_json
        .get("obsVersion")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let state = health_json
        .get("state")
        .and_then(|v| v.as_str())
        .unwrap_or("idle")
        .to_string();
    let started_at_ms = now_ms();
    let stop_flag = Arc::new(AtomicBool::new(false));
    let discovered_tools = probe_plugin_live_tools(plugin_id, port, &token);
    let merged_tools =
        merge_plugin_agent_tools(plugin_id, &plugin.manifest, Some(&discovered_tools), true);

    {
        let mut guard = runtime_map()
            .lock()
            .map_err(|_| "runtime state lock poisoned".to_string())?;
        guard.insert(
            plugin_id.to_string(),
            RunningPlugin {
                plugin_id: plugin_id.to_string(),
                child,
                pid,
                port,
                token: token.clone(),
                started_at_ms,
                state: state.clone(),
                obs_version: obs_version.clone(),
                last_error: None,
                discovered_tools,
                stop_flag: Arc::clone(&stop_flag),
            },
        );
    }

    if let Some(app_handle) = app {
        spawn_sse_status_listener(
            app_handle,
            plugin_id.to_string(),
            port,
            token,
            stop_flag,
        );
    }

    Ok(PluginRuntimeStatus {
        plugin_id: plugin_id.to_string(),
        running: true,
        pid: Some(pid),
        port: Some(port),
        url: Some(format!("http://127.0.0.1:{port}")),
        state: Some(state),
        obs_version,
        started_at_ms: Some(started_at_ms),
        last_error: None,
        agent_tools: merged_tools,
    })
}

#[tauri::command]
pub async fn plugins_start(app: AppHandle, plugin_id: String) -> Result<PluginRuntimeStatus, String> {
    if !is_safe_segment(&plugin_id) {
        return Err(format!("非法的插件 ID: {plugin_id}"));
    }
    tauri::async_runtime::spawn_blocking(move || {
        start_plugin_blocking(Some(app), &pie_home_dir(), &plugin_id)
    })
    .await
    .map_err(|e| format!("启动插件线程异常: {e}"))?
}

pub fn list_exposed_agent_tools_in(base_dir: &Path) -> Vec<PluginAgentTool> {
    let mut by_mcp: HashMap<String, PluginAgentTool> = HashMap::new();
    if let Ok(plugins) = list_installed_plugins_in(base_dir) {
        for plugin in plugins {
            for tool in plugin.agent_tools {
                by_mcp.insert(tool.mcp_name.clone(), tool);
            }
        }
    }
    let mut out: Vec<PluginAgentTool> = by_mcp.into_values().collect();
    out.sort_by(|a, b| a.mcp_name.cmp(&b.mcp_name));
    out
}

pub fn invoke_plugin_agent_tool_in<R: tauri::Runtime>(
    app: Option<AppHandle<R>>,
    base_dir: &Path,
    target: &str,
    explicit_tool_name: Option<&str>,
    args: Value,
) -> Result<Value, String> {
    let find_tool = |tools: Vec<PluginAgentTool>| -> Option<PluginAgentTool> {
        match explicit_tool_name {
            Some(tname) => tools
                .into_iter()
                .find(|t| t.plugin_id == target && t.name == tname),
            None => tools.into_iter().find(|t| t.mcp_name == target),
        }
    };

    let mut matched = find_tool(list_exposed_agent_tools_in(base_dir)).ok_or_else(|| {
        match explicit_tool_name {
            Some(tname) => format!("未找到插件工具: {target}/{tname}"),
            None => format!("未找到插件 MCP 工具: {target}"),
        }
    })?;

    if !get_runtime_status_for(&matched.plugin_id).running {
        start_plugin_blocking(app, base_dir, &matched.plugin_id)?;
        if let Some(updated) = find_tool(list_exposed_agent_tools_in(base_dir)) {
            matched = updated;
        }
    }

    let (port, token) = {
        let mut guard = runtime_map()
            .lock()
            .map_err(|_| "runtime state lock poisoned".to_string())?;
        let entry = guard
            .get_mut(&matched.plugin_id)
            .ok_or_else(|| format!("插件进程未运行: {}", matched.plugin_id))?;
        if !refresh_exit_state(entry) {
            guard.remove(&matched.plugin_id);
            return Err(format!("插件进程已退出: {}", matched.plugin_id));
        }
        (entry.port, entry.token.clone())
    };

    let endpoint = matched
        .endpoint
        .clone()
        .unwrap_or_else(|| "/api/tools/call".to_string());
    let url = format!("http://127.0.0.1:{port}{endpoint}");
    let auth = format!("Bearer {token}");
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(3))
        .timeout(Duration::from_secs(matched.timeout_secs))
        .build();

    let resp_res = if matched.endpoint.is_some() && matched.method.eq_ignore_ascii_case("GET") {
        agent.get(&url).set("Authorization", &auth).call()
    } else {
        let payload = if matched.endpoint.is_some() {
            args
        } else {
            json!({
                "name": matched.name,
                "arguments": args,
            })
        };
        let body_str = serde_json::to_string(&payload)
            .map_err(|e| format!("序列化插件工具参数失败: {e}"))?;
        agent
            .post(&url)
            .set("Authorization", &auth)
            .set("Content-Type", "application/json")
            .send_string(&body_str)
    };

    let resp = match resp_res {
        Ok(r) => r,
        Err(ureq::Error::Status(code, err_resp)) => {
            let text = err_resp.into_string().unwrap_or_default();
            return Err(format!("插件工具返回 HTTP {code}: {text}"));
        }
        Err(e) => return Err(format!("调用插件工具失败: {e}")),
    };
    let text = resp
        .into_string()
        .map_err(|e| format!("读取插件工具响应失败: {e}"))?;
    serde_json::from_str::<Value>(&text)
        .map_err(|e| format!("解析插件工具 JSON 响应失败: {e}"))
}

#[tauri::command]
pub async fn plugins_list_agent_tools() -> Vec<PluginAgentTool> {
    tauri::async_runtime::spawn_blocking(|| list_exposed_agent_tools_in(&pie_home_dir()))
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn plugins_stop(plugin_id: String) -> Result<PluginRuntimeStatus, String> {
    if !is_safe_segment(&plugin_id) {
        return Err(format!("非法的插件 ID: {plugin_id}"));
    }
    tauri::async_runtime::spawn_blocking(move || stop_plugin_internal(&plugin_id))
        .await
        .map_err(|e| format!("停止插件线程异常: {e}"))?
}

#[tauri::command]
pub fn plugins_runtime_status(plugin_id: Option<String>) -> Result<Vec<PluginRuntimeStatus>, String> {
    if let Some(id) = plugin_id {
        if !is_safe_segment(&id) {
            return Err(format!("非法的插件 ID: {id}"));
        }
        return Ok(vec![get_runtime_status_for(&id)]);
    }
    Ok(list_all_runtime_statuses())
}

#[tauri::command]
pub async fn plugins_ipc_call(
    plugin_id: String,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    if !is_safe_segment(&plugin_id) {
        return Err(format!("非法的插件 ID: {plugin_id}"));
    }
    let clean_path = path.trim().to_string();
    if !clean_path.starts_with("/api/") || clean_path.contains("..") {
        return Err(format!("仅允许访问插件 /api/* 端点: {clean_path}"));
    }
    let clean_method = method.trim().to_ascii_uppercase();
    if clean_method != "GET" && clean_method != "POST" {
        return Err(format!("不支持的插件 IPC 方法: {clean_method}"));
    }

    let (port, token) = {
        let mut guard = runtime_map()
            .lock()
            .map_err(|_| "runtime state lock poisoned".to_string())?;
        let entry = guard
            .get_mut(&plugin_id)
            .ok_or_else(|| format!("插件进程未运行: {plugin_id}"))?;
        if !refresh_exit_state(entry) {
            guard.remove(&plugin_id);
            return Err(format!("插件进程已退出: {plugin_id}"));
        }
        (entry.port, entry.token.clone())
    };

    tauri::async_runtime::spawn_blocking(move || {
        let url = format!("http://127.0.0.1:{port}{clean_path}");
        let auth = format!("Bearer {token}");
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(3))
            .timeout(Duration::from_secs(20))
            .build();

        let resp_res = if clean_method == "GET" {
            agent.get(&url).set("Authorization", &auth).call()
        } else {
            let body_str = serde_json::to_string(&body.unwrap_or_else(|| json!({})))
                .map_err(|e| format!("序列化请求体失败: {e}"))?;
            agent
                .post(&url)
                .set("Authorization", &auth)
                .set("Content-Type", "application/json")
                .send_string(&body_str)
        };

        let resp = match resp_res {
            Ok(r) => r,
            Err(ureq::Error::Status(code, err_resp)) => {
                let text = err_resp.into_string().unwrap_or_default();
                return Err(format!("插件 IPC 返回 HTTP {code}: {text}"));
            }
            Err(e) => return Err(format!("插件 IPC 调用失败: {e}")),
        };
        let text = resp
            .into_string()
            .map_err(|e| format!("读取插件响应失败: {e}"))?;
        serde_json::from_str::<Value>(&text)
            .map_err(|e| format!("解析插件 JSON 响应失败: {e}"))
    })
    .await
    .map_err(|e| format!("插件 IPC 线程异常: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::write::GzEncoder;
    use flate2::Compression;

    fn append_tar_entry(out: &mut Vec<u8>, name: &str, content: &[u8], mode: u32, typeflag: u8) {
        let mut hdr = [0u8; 512];
        let name_bytes = name.as_bytes();
        assert!(name_bytes.len() <= 100);
        hdr[..name_bytes.len()].copy_from_slice(name_bytes);
        let mode_str = format!("{mode:07o}\0");
        hdr[100..108].copy_from_slice(mode_str.as_bytes());
        hdr[108..116].copy_from_slice(b"0000000\0");
        hdr[116..124].copy_from_slice(b"0000000\0");
        let size_str = format!("{:011o}\0", content.len());
        hdr[124..136].copy_from_slice(size_str.as_bytes());
        hdr[136..148].copy_from_slice(b"00000000000\0");
        hdr[148..156].fill(b' ');
        hdr[156] = typeflag;
        hdr[257..263].copy_from_slice(b"ustar\0");
        hdr[263..265].copy_from_slice(b"00");

        let cksum: u32 = hdr.iter().map(|&b| b as u32).sum();
        let cksum_str = format!("{cksum:06o}\0 ");
        hdr[148..156].copy_from_slice(cksum_str.as_bytes());

        out.extend_from_slice(&hdr);
        if !content.is_empty() {
            out.extend_from_slice(content);
            let rem = content.len() % 512;
            if rem != 0 {
                out.resize(out.len() + (512 - rem), 0);
            }
        }
    }

    fn build_tar_gz(entries: &[(&str, &[u8], u32, u8)]) -> Vec<u8> {
        let mut tar = Vec::new();
        for (name, content, mode, tf) in entries {
            append_tar_entry(&mut tar, name, content, *mode, *tf);
        }
        tar.resize(tar.len() + 1024, 0);
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        gz.write_all(&tar).unwrap();
        gz.finish().unwrap()
    }

    fn build_zip_with_paths(entries: &[(&str, &[u8])]) -> Vec<u8> {
        use flate2::write::DeflateEncoder;
        let mut data = Vec::new();
        let mut cd = Vec::new();
        for (name, content) in entries {
            let lfh_offset = data.len() as u32;
            let mut enc = DeflateEncoder::new(Vec::new(), Compression::default());
            enc.write_all(content).unwrap();
            let payload = enc.finish().unwrap();
            let comp_size = payload.len() as u32;
            let uncomp_size = content.len() as u32;
            let nb = name.as_bytes();
            let nl = nb.len() as u16;

            data.extend_from_slice(&[0x50, 0x4b, 0x03, 0x04]);
            data.extend_from_slice(&20u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&8u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(&0u32.to_le_bytes());
            data.extend_from_slice(&comp_size.to_le_bytes());
            data.extend_from_slice(&uncomp_size.to_le_bytes());
            data.extend_from_slice(&nl.to_le_bytes());
            data.extend_from_slice(&0u16.to_le_bytes());
            data.extend_from_slice(nb);
            data.extend_from_slice(&payload);

            cd.extend_from_slice(&[0x50, 0x4b, 0x01, 0x02]);
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&20u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&8u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&comp_size.to_le_bytes());
            cd.extend_from_slice(&uncomp_size.to_le_bytes());
            cd.extend_from_slice(&nl.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&0u32.to_le_bytes());
            cd.extend_from_slice(&lfh_offset.to_le_bytes());
            cd.extend_from_slice(nb);
        }
        let cd_offset = data.len() as u32;
        let cd_size = cd.len() as u32;
        data.extend_from_slice(&cd);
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
    fn extracts_tar_gz_and_rejects_tar_slip() {
        let tmp = std::env::temp_dir().join(format!("pie-plugin-tar-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let good_tgz = tmp.join("good.tar.gz");
        let tgz_bytes = build_tar_gz(&[
            ("PieRecorder.app/Contents/MacOS/", b"", 0o755, b'5'),
            ("PieRecorder.app/Contents/MacOS/pie-recorder", b"ELF-OR-MACHO", 0o755, b'0'),
            ("plugin.json", br#"{"id":"pie-recorder"}"#, 0o644, b'0'),
        ]);
        fs::write(&good_tgz, &tgz_bytes).unwrap();

        let out_dir = tmp.join("extracted");
        let cancel = AtomicBool::new(false);
        let files = extract_tar_gz_file_to_dir(&good_tgz, &out_dir, 10 * 1024 * 1024, &cancel).unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(
            fs::read(out_dir.join("PieRecorder.app/Contents/MacOS/pie-recorder")).unwrap(),
            b"ELF-OR-MACHO"
        );

        let evil_tgz = tmp.join("evil.tar.gz");
        let evil_bytes = build_tar_gz(&[("../escaped.txt", b"pwn", 0o644, b'0')]);
        fs::write(&evil_tgz, &evil_bytes).unwrap();
        let err = extract_tar_gz_file_to_dir(&evil_tgz, &tmp.join("evil-out"), 1024 * 1024, &cancel).unwrap_err();
        assert!(err.contains("路径穿越"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn imports_offline_zip_lists_and_uninstalls_plugin() {
        let tmp = std::env::temp_dir().join(format!("pie-plugin-import-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let manifest_json = json!({
            "schemaVersion": 1,
            "id": "demo-plugin",
            "name": "Demo Plugin",
            "version": "0.2.1",
            "kind": "recorder",
            "trustLevel": "official",
            "license": "GPL-3.0-or-later",
            "minPieAicutVersion": "0.5.0",
            "capabilities": ["screen-capture-cursorless"],
            "protocol": { "transport": "http-jsonrpc+sse", "apiVersion": "1.0", "defaultPort": 17431 },
            "platforms": {
                "windows-x64": { "entrypoint": "bin/demo.exe", "archiveUrl": "https://example.com/a.zip", "sha256": "a".repeat(64), "sizeBytes": 123 },
                "macos-arm64": { "entrypoint": "bin/demo", "archiveUrl": "https://example.com/a.tar.gz", "sha256": "a".repeat(64), "sizeBytes": 123 },
                "macos-x64": { "entrypoint": "bin/demo", "archiveUrl": "https://example.com/a.tar.gz", "sha256": "a".repeat(64), "sizeBytes": 123 },
                "linux-x64": { "entrypoint": "bin/demo", "archiveUrl": "https://example.com/a.tar.gz", "sha256": "a".repeat(64), "sizeBytes": 123 }
            }
        });
        let manifest_str = serde_json::to_string_pretty(&manifest_json).unwrap();
        let entry_path = if cfg!(target_os = "windows") {
            "demo-plugin/bin/demo.exe"
        } else {
            "demo-plugin/bin/demo"
        };
        let zip_bytes = build_zip_with_paths(&[
            ("demo-plugin/plugin.json", manifest_str.as_bytes()),
            (entry_path, b"BINARY-STUB"),
        ]);
        let zip_path = tmp.join("demo-plugin.zip");
        fs::write(&zip_path, &zip_bytes).unwrap();

        let base_home = tmp.join("pie-home");
        let installed = import_plugin_archive_in(&base_home, &zip_path).unwrap();
        assert_eq!(installed.plugin_id, "demo-plugin");
        assert_eq!(installed.version, "0.2.1");
        assert!(installed.entrypoint_exists);
        assert_eq!(installed.source, "local-import");
        assert!(is_valid_non_zero_sha256(&installed.sha256));

        let listed = list_installed_plugins_in(&base_home).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].plugin_id, "demo-plugin");

        uninstall_plugin_in(&base_home, "demo-plugin").unwrap();
        assert!(list_installed_plugins_in(&base_home).unwrap().is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn parses_and_namespaces_plugin_agent_tools() {
        let raw = json!({
            "tools": [
                {
                    "name": "analyze_beats",
                    "description": "Detect audio beat timestamps",
                    "inputSchema": {
                        "type": "object",
                        "properties": { "path": { "type": "string" } },
                        "required": ["path"]
                    },
                    "timeoutSecs": 90
                },
                {
                    "name": "bad tool name!",
                    "description": "Should be ignored"
                },
                {
                    "name": "unsafe_ep",
                    "endpoint": "/etc/passwd",
                    "description": "Unsafe path traversal/non-api endpoint should be skipped"
                },
                {
                    "name": "custom_ep",
                    "endpoint": "/api/beats/custom",
                    "method": "GET"
                }
            ]
        });

        let parsed = parse_agent_tools_from_value("beat-lab", &raw, "live", true);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].mcp_name, "plugin__beat_lab__analyze_beats");
        assert_eq!(parsed[0].method, "POST");
        assert_eq!(parsed[0].timeout_secs, 90);
        assert_eq!(parsed[1].mcp_name, "plugin__beat_lab__custom_ep");
        assert_eq!(parsed[1].endpoint.as_deref(), Some("/api/beats/custom"));
        assert_eq!(parsed[1].method, "GET");

        let manifest = json!({
            "agentTools": [
                { "name": "analyze_beats", "description": "Old manifest description" },
                { "name": "export_markers", "description": "Manifest-only tool" }
            ]
        });
        let merged = merge_plugin_agent_tools("beat-lab", &manifest, Some(&parsed), true);
        assert_eq!(merged.len(), 3);
        let overridden = merged.iter().find(|t| t.name == "analyze_beats").unwrap();
        assert_eq!(overridden.source, "live");
        assert_eq!(overridden.description, "Detect audio beat timestamps");
        assert!(merged.iter().any(|t| t.mcp_name == "plugin__beat_lab__export_markers"));
    }

    #[test]
    fn invokes_running_plugin_agent_tool_over_authenticated_loopback_ipc() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let token = "test-secret-token-123".to_string();
        let expected_auth = format!("Bearer {token}");

        let srv_handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut req_line = String::new();
            reader.read_line(&mut req_line).unwrap();
            assert!(req_line.starts_with("POST /api/tools/call"));

            let mut content_len = 0usize;
            let mut got_auth = String::new();
            let mut header = String::new();
            while reader.read_line(&mut header).unwrap() > 0 {
                let t = header.trim_end_matches(&['\r', '\n'][..]);
                if t.is_empty() {
                    break;
                }
                if let Some((k, v)) = t.split_once(':') {
                    if k.trim().eq_ignore_ascii_case("content-length") {
                        content_len = v.trim().parse().unwrap_or(0);
                    } else if k.trim().eq_ignore_ascii_case("authorization") {
                        got_auth = v.trim().to_string();
                    }
                }
                header.clear();
            }
            assert_eq!(got_auth, expected_auth);

            let mut body_buf = vec![0u8; content_len];
            reader.read_exact(&mut body_buf).unwrap();
            let payload: Value = serde_json::from_slice(&body_buf).unwrap();
            assert_eq!(payload["name"], "ping_echo");
            assert_eq!(payload["arguments"]["msg"], "hello");

            let resp_json = json!({ "ok": true, "echo": "hello" }).to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                resp_json.len(),
                resp_json
            );
            stream.write_all(resp.as_bytes()).unwrap();
            stream.flush().unwrap();
        });

        let plugin_id = format!("ipc-test-{}", std::process::id());
        let tmp = std::env::temp_dir().join(format!("pie-ipc-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        let plugin_dir = plugins_root_in(&tmp).join(&plugin_id);
        fs::create_dir_all(&plugin_dir).unwrap();
        let entry_file = plugin_dir.join("server.mjs");
        fs::write(&entry_file, "console.log('stub')").unwrap();
        let pj = json!({
            "schemaVersion": 1,
            "id": plugin_id,
            "name": "IPC Test",
            "version": "0.1.0",
            "platforms": { "any": { "entrypoint": "server.mjs", "runtime": "node" } },
            "agentTools": [{ "name": "ping_echo", "description": "Echo tool" }]
        });
        fs::write(plugin_dir.join("plugin.json"), pj.to_string()).unwrap();

        // Keep an idle dummy child process via ping/cmd/sleep? Instead spawn current test binary or echo?
        // Actually `Command::new("node")` might fail if node isn't used — instead use `powershell` / `sleep` cross-platform!
        let mut child_cmd = if cfg!(target_os = "windows") {
            let mut c = Command::new("cmd.exe");
            c.args(["/C", "ping", "-n", "10", "127.0.0.1"]);
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                c.creation_flags(0x0800_0000);
            }
            c
        } else {
            let mut c = Command::new("sleep");
            c.arg("5");
            c
        };
        let child = child_cmd
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let pid = child.id();

        {
            let mut guard = runtime_map().lock().unwrap();
            guard.insert(
                plugin_id.clone(),
                RunningPlugin {
                    plugin_id: plugin_id.clone(),
                    child,
                    pid,
                    port,
                    token,
                    started_at_ms: now_ms(),
                    state: "idle".to_string(),
                    obs_version: None,
                    last_error: None,
                    discovered_tools: Vec::new(),
                    stop_flag: Arc::new(AtomicBool::new(false)),
                },
            );
        }

        let mcp_name = build_plugin_mcp_tool_name(&plugin_id, "ping_echo").unwrap();
        let out = invoke_plugin_agent_tool_in::<tauri::Wry>(
            None,
            &tmp,
            &mcp_name,
            None,
            json!({ "msg": "hello" }),
        )
        .unwrap();
        assert_eq!(out["ok"], true);
        assert_eq!(out["echo"], "hello");

        if let Some(mut entry) = runtime_map().lock().unwrap().remove(&plugin_id) {
            let _ = entry.child.kill();
            let _ = entry.child.wait();
        }
        srv_handle.join().unwrap();
        let _ = fs::remove_dir_all(&tmp);
    }
}
