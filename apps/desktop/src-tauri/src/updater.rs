use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Url};
use tauri_plugin_updater::UpdaterExt;

const DEFAULT_HUB_API_BASE: &str = "https://api.deskfamiliar.com";
const PROGRESS_EVENT_NAME: &str = "pie-aicut://app-update-progress";

static UPDATER_BUSY: AtomicBool = AtomicBool::new(false);

struct BusyGuard;

impl BusyGuard {
    fn acquire() -> Result<Self, String> {
        if UPDATER_BUSY
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("应用内升级正在进行中，请勿重复触发".to_string());
        }
        Ok(Self)
    }
}

impl Drop for BusyGuard {
    fn drop(&mut self) {
        UPDATER_BUSY.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateProgressEvent {
    pub phase: String,
    pub version: Option<String>,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
    pub message: Option<String>,
    pub using_fallback: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterCheckResult {
    pub available: bool,
    pub current_version: String,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub download_url: Option<String>,
    pub pub_date: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterInstallResult {
    pub installed: bool,
    pub current_version: String,
    pub target_version: Option<String>,
    pub will_restart: bool,
    pub used_fallback: bool,
    pub message: String,
}

fn is_offline_env_enabled() -> bool {
    std::env::var("PIE_AICUT_OFFLINE")
        .ok()
        .map(|v| {
            let trimmed = v.trim().to_ascii_lowercase();
            matches!(trimmed.as_str(), "1" | "true" | "yes" | "on")
        })
        .unwrap_or(false)
}

fn resolve_hub_base_url() -> String {
    std::env::var("PIE_AICUT_HUB_URL")
        .ok()
        .map(|v| v.trim().trim_end_matches('/').to_string())
        .filter(|v| v.starts_with("http://") || v.starts_with("https://"))
        .unwrap_or_else(|| DEFAULT_HUB_API_BASE.to_string())
}

pub fn normalize_updater_channel(raw: Option<&str>) -> Result<String, String> {
    let cleaned = raw.unwrap_or("stable").trim().to_ascii_lowercase();
    match cleaned.as_str() {
        "" | "stable" => Ok("stable".to_string()),
        "patch" | "beta" | "auto" => Ok(cleaned),
        "off" => Err("已关闭更新检查，请先在设置中启用更新通道".to_string()),
        other => Err(format!("不支持的更新通道: {other}")),
    }
}

fn normalize_updater_os(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "windows" | "win" | "win32" | "win64" => Ok("windows"),
        "macos" | "darwin" | "osx" | "mac" => Ok("darwin"),
        "linux" => Ok("linux"),
        other => Err(format!("不支持的操作系统: {other}")),
    }
}

fn normalize_updater_arch(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "x86_64" | "x64" | "amd64" => Ok("x86_64"),
        "aarch64" | "arm64" => Ok("aarch64"),
        other => Err(format!("不支持的 CPU 架构: {other}")),
    }
}

fn normalize_lang(raw: Option<&str>) -> &'static str {
    let low = raw.unwrap_or("zh-CN").trim().to_ascii_lowercase();
    if low.starts_with("zh") {
        "zh-CN"
    } else {
        "en"
    }
}

pub fn resolve_updater_url(
    base_url: &str,
    os: &str,
    arch: &str,
    current_version: &str,
    channel: &str,
    lang: &str,
    bucket: Option<u32>,
    prefer_primary: bool,
) -> Result<Url, String> {
    let clean_base = base_url.trim().trim_end_matches('/');
    if !(clean_base.starts_with("http://") || clean_base.starts_with("https://")) {
        return Err(format!("无效的 Hub 地址: {base_url}"));
    }
    let target_os = normalize_updater_os(os)?;
    let target_arch = normalize_updater_arch(arch)?;
    let norm_channel = normalize_updater_channel(Some(channel))?;
    let clean_version = current_version.trim().trim_start_matches(['v', 'V']);
    if clean_version.is_empty() {
        return Err("当前版本号为空".to_string());
    }
    let norm_lang = normalize_lang(Some(lang));

    let raw_url = format!(
        "{clean_base}/v1/apps/pie-aicut/updater/{target_os}/{target_arch}/{clean_version}"
    );
    let mut url = Url::parse(&raw_url).map_err(|e| format!("构造更新地址失败: {e}"))?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs.append_pair("channel", &norm_channel);
        pairs.append_pair("lang", norm_lang);
        if let Some(b) = bucket {
            pairs.append_pair("bucket", &(b % 100).to_string());
        }
        if prefer_primary {
            pairs.append_pair("prefer_primary", "true");
        }
    }
    Ok(url)
}

fn emit_progress(app: &AppHandle, event: AppUpdateProgressEvent) {
    let _ = app.emit(PROGRESS_EVENT_NAME, event);
}

fn shutdown_background_helpers() {
    crate::recorder_window::stop_global_hotkeys();
    crate::local_ai::stop_vlm_server();
    crate::plugins::shutdown_all_plugins();
}

async fn check_with_endpoint(
    app: &AppHandle,
    endpoint: Url,
) -> Result<Option<tauri_plugin_updater::Update>, String> {
    let builder = app
        .updater_builder()
        .timeout(Duration::from_secs(60))
        .endpoints(vec![endpoint])
        .map_err(|e| format!("配置应用内更新地址失败: {e}"))?;
    let updater = builder
        .build()
        .map_err(|e| format!("初始化应用内更新器失败: {e}"))?;
    updater
        .check()
        .await
        .map_err(|e| format!("检查签名更新清单失败: {e}"))
}

async fn download_update_with_progress(
    app: &AppHandle,
    update: &tauri_plugin_updater::Update,
    version: &str,
    using_fallback: bool,
) -> Result<Vec<u8>, String> {
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let app_for_chunk = app.clone();
    let app_for_finish = app.clone();
    let version_chunk = version.to_string();
    let version_finish = version.to_string();

    emit_progress(
        app,
        AppUpdateProgressEvent {
            phase: "downloading".to_string(),
            version: Some(version.to_string()),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(0.0),
            message: Some(if using_fallback {
                "正在从主下载源拉取签名更新包...".to_string()
            } else {
                "正在下载签名更新包...".to_string()
            }),
            using_fallback,
        },
    );

    update
        .download(
            move |chunk_len, content_length| {
                downloaded = downloaded.saturating_add(chunk_len as u64);
                let now = Instant::now();
                if now.duration_since(last_emit) >= Duration::from_millis(80)
                    || content_length.is_some_and(|total| downloaded >= total)
                {
                    last_emit = now;
                    let percent = content_length
                        .filter(|t| *t > 0)
                        .map(|t| ((downloaded as f64 / t as f64) * 100.0).min(100.0));
                    emit_progress(
                        &app_for_chunk,
                        AppUpdateProgressEvent {
                            phase: "downloading".to_string(),
                            version: Some(version_chunk.clone()),
                            downloaded_bytes: downloaded,
                            total_bytes: content_length,
                            percent,
                            message: None,
                            using_fallback,
                        },
                    );
                }
            },
            move || {
                emit_progress(
                    &app_for_finish,
                    AppUpdateProgressEvent {
                        phase: "verifying".to_string(),
                        version: Some(version_finish.clone()),
                        downloaded_bytes: 0,
                        total_bytes: None,
                        percent: Some(100.0),
                        message: Some("下载完成，正在校验 Minisign 加密签名...".to_string()),
                        using_fallback,
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("下载或校验签名更新包失败: {e}"))
}

#[tauri::command]
pub async fn updater_check(
    app: AppHandle,
    channel: Option<String>,
    lang: Option<String>,
    bucket: Option<u32>,
    prefer_primary: Option<bool>,
) -> Result<UpdaterCheckResult, String> {
    if is_offline_env_enabled() {
        return Err("当前处于离线模式 (PIE_AICUT_OFFLINE)".to_string());
    }
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let norm_channel = normalize_updater_channel(channel.as_deref())?;
    let endpoint = resolve_updater_url(
        &resolve_hub_base_url(),
        std::env::consts::OS,
        std::env::consts::ARCH,
        &current_version,
        &norm_channel,
        lang.as_deref().unwrap_or("zh-CN"),
        bucket,
        prefer_primary.unwrap_or(false),
    )?;

    let maybe_update = check_with_endpoint(&app, endpoint).await?;
    Ok(match maybe_update {
        Some(up) => UpdaterCheckResult {
            available: true,
            current_version,
            version: Some(up.version.clone()),
            notes: up.body.clone(),
            download_url: Some(up.download_url.to_string()),
            pub_date: up.date.map(|d| d.to_string()),
        },
        None => UpdaterCheckResult {
            available: false,
            current_version,
            version: None,
            notes: None,
            download_url: None,
            pub_date: None,
        },
    })
}

#[tauri::command]
pub async fn updater_install_and_restart(
    app: AppHandle,
    channel: Option<String>,
    lang: Option<String>,
    bucket: Option<u32>,
    auto_restart: Option<bool>,
) -> Result<UpdaterInstallResult, String> {
    if is_offline_env_enabled() {
        return Err("当前处于离线模式 (PIE_AICUT_OFFLINE)，无法执行在线热更新".to_string());
    }
    let _busy = BusyGuard::acquire()?;
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let norm_channel = normalize_updater_channel(channel.as_deref())?;
    let lang_str = normalize_lang(lang.as_deref());
    let base_url = resolve_hub_base_url();

    emit_progress(
        &app,
        AppUpdateProgressEvent {
            phase: "checking".to_string(),
            version: None,
            downloaded_bytes: 0,
            total_bytes: None,
            percent: None,
            message: Some("正在向 DeskFamiliar Hub 获取签名更新清单...".to_string()),
            using_fallback: false,
        },
    );

    let primary_endpoint = resolve_updater_url(
        &base_url,
        std::env::consts::OS,
        std::env::consts::ARCH,
        &current_version,
        &norm_channel,
        lang_str,
        bucket,
        false,
    )?;

    let first_update = match check_with_endpoint(&app, primary_endpoint).await {
        Ok(Some(up)) => up,
        Ok(None) => {
            emit_progress(
                &app,
                AppUpdateProgressEvent {
                    phase: "up-to-date".to_string(),
                    version: Some(current_version.clone()),
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: Some(100.0),
                    message: Some("当前版本无可用签名更新".to_string()),
                    using_fallback: false,
                },
            );
            return Ok(UpdaterInstallResult {
                installed: false,
                current_version,
                target_version: None,
                will_restart: false,
                used_fallback: false,
                message: "当前暂无可用应用内签名更新".to_string(),
            });
        }
        Err(err) => {
            emit_progress(
                &app,
                AppUpdateProgressEvent {
                    phase: "error".to_string(),
                    version: None,
                    downloaded_bytes: 0,
                    total_bytes: None,
                    percent: None,
                    message: Some(err.clone()),
                    using_fallback: false,
                },
            );
            return Err(err);
        }
    };

    let target_version = first_update.version.clone();
    let mut chosen_update = first_update;
    let mut used_fallback = false;

    let bytes = match download_update_with_progress(&app, &chosen_update, &target_version, false).await {
        Ok(b) => b,
        Err(first_err) => {
            // Try direct primary source if mirror failed or returned transient error
            let fallback_endpoint = resolve_updater_url(
                &base_url,
                std::env::consts::OS,
                std::env::consts::ARCH,
                &current_version,
                &norm_channel,
                lang_str,
                bucket,
                true,
            )?;
            let second_opt = check_with_endpoint(&app, fallback_endpoint).await.ok().flatten();
            match second_opt {
                Some(fallback_up) if fallback_up.download_url != chosen_update.download_url => {
                    used_fallback = true;
                    chosen_update = fallback_up;
                    emit_progress(
                        &app,
                        AppUpdateProgressEvent {
                            phase: "downloading".to_string(),
                            version: Some(target_version.clone()),
                            downloaded_bytes: 0,
                            total_bytes: None,
                            percent: Some(0.0),
                            message: Some("镜像源失败，正在自动切换至主源重试...".to_string()),
                            using_fallback: true,
                        },
                    );
                    match download_update_with_progress(&app, &chosen_update, &target_version, true).await {
                        Ok(b) => b,
                        Err(second_err) => {
                            emit_progress(
                                &app,
                                AppUpdateProgressEvent {
                                    phase: "error".to_string(),
                                    version: Some(target_version.clone()),
                                    downloaded_bytes: 0,
                                    total_bytes: None,
                                    percent: None,
                                    message: Some(second_err.clone()),
                                    using_fallback: true,
                                },
                            );
                            return Err(second_err);
                        }
                    }
                }
                _ => {
                    emit_progress(
                        &app,
                        AppUpdateProgressEvent {
                            phase: "error".to_string(),
                            version: Some(target_version.clone()),
                            downloaded_bytes: 0,
                            total_bytes: None,
                            percent: None,
                            message: Some(first_err.clone()),
                            using_fallback: false,
                        },
                    );
                    return Err(first_err);
                }
            }
        }
    };

    emit_progress(
        &app,
        AppUpdateProgressEvent {
            phase: "installing".to_string(),
            version: Some(target_version.clone()),
            downloaded_bytes: bytes.len() as u64,
            total_bytes: Some(bytes.len() as u64),
            percent: Some(100.0),
            message: Some("正在校验签名并安装更新...".to_string()),
            using_fallback: used_fallback,
        },
    );

    // Ensure companion processes / VLM / hotkeys exit cleanly before replacing the binary.
    shutdown_background_helpers();

    if let Err(e) = chosen_update.install(bytes) {
        let msg = format!("验签或安装更新失败: {e}");
        emit_progress(
            &app,
            AppUpdateProgressEvent {
                phase: "error".to_string(),
                version: Some(target_version.clone()),
                downloaded_bytes: 0,
                total_bytes: None,
                percent: None,
                message: Some(msg.clone()),
                using_fallback: used_fallback,
            },
        );
        return Err(msg);
    }

    let should_restart = auto_restart.unwrap_or(true);
    emit_progress(
        &app,
        AppUpdateProgressEvent {
            phase: "ready".to_string(),
            version: Some(target_version.clone()),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(100.0),
            message: Some(if should_restart {
                format!("v{target_version} 安装完成，正在重启应用...")
            } else {
                format!("v{target_version} 安装完成，请重启应用生效")
            }),
            using_fallback: used_fallback,
        },
    );

    if should_restart {
        let app_clone = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(350));
            app_clone.restart();
        });
    }

    Ok(UpdaterInstallResult {
        installed: true,
        current_version,
        target_version: Some(target_version),
        will_restart: should_restart,
        used_fallback,
        message: "更新已校验并安装".to_string(),
    })
}

#[tauri::command]
pub fn updater_restart(app: AppHandle) {
    shutdown_background_helpers();
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_resolved_updater_url_with_channel_lang_bucket_and_failover() {
        let cn_url = resolve_updater_url(
            "https://api.deskfamiliar.com/",
            "macos",
            "aarch64",
            "v0.1.0",
            "beta",
            "zh-CN",
            Some(142),
            false,
        )
        .expect("url should build");
        assert_eq!(
            cn_url.as_str(),
            "https://api.deskfamiliar.com/v1/apps/pie-aicut/updater/darwin/aarch64/0.1.0?channel=beta&lang=zh-CN&bucket=42"
        );

        let fallback_url = resolve_updater_url(
            "https://api.deskfamiliar.com",
            "windows",
            "x86_64",
            "0.1.0",
            "patch",
            "en-US",
            None,
            true,
        )
        .expect("fallback url should build");
        assert_eq!(
            fallback_url.as_str(),
            "https://api.deskfamiliar.com/v1/apps/pie-aicut/updater/windows/x86_64/0.1.0?channel=patch&lang=en&prefer_primary=true"
        );
    }

    #[test]
    fn normalizes_updater_channel_and_rejects_off() {
        assert_eq!(normalize_updater_channel(None).unwrap(), "stable");
        assert_eq!(normalize_updater_channel(Some("  PATCH ")).unwrap(), "patch");
        assert_eq!(normalize_updater_channel(Some("beta")).unwrap(), "beta");
        assert_eq!(normalize_updater_channel(Some("auto")).unwrap(), "auto");
        assert!(normalize_updater_channel(Some("off")).is_err());
        assert!(normalize_updater_channel(Some("nightly")).is_err());
    }
}
