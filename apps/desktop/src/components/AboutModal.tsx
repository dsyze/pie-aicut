import { useEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowUpCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  Radio,
  RefreshCw,
  Scale,
  ShieldCheck,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import type { EnvironmentIssue, EnvironmentIssueId } from "../editor/environment-issues";
import {
  bucketFromInstallHash,
  getInstallHash,
  isHubOfflineEffective,
  type BootstrapData,
  type HubPreferences,
  type TelemetryPingPayload,
  type UpdateChannelSetting,
} from "../editor/hub-client";
import { useI18n } from "../i18n";
import {
  installNativeAppUpdate,
  isMacOS,
  isTauriRuntime,
  listenAppUpdateProgress,
  openExternalUrl,
  openLocalPath,
  restartAppAfterUpdate,
  revealInExplorer,
  type AppUpdateProgressEventDto,
  type BridgeInfo,
  type HubRuntimeInfoDto,
} from "../tauri-bridge";
import { enqueueAppUpdateDownload, useDownloadByKey } from "../editor/download-manager";
import { DownloadActionButton } from "./DownloadCenter";
import { EnvironmentNotice } from "./EnvironmentNotice";
import { PieLogo } from "./PieLogo";

interface AboutModalProps {
  bridgeInfo: BridgeInfo;
  encoderLabel: string;
  envIssues: EnvironmentIssue[];
  recheckingEnv?: boolean;
  onRecheckEnv?: (issueId?: EnvironmentIssueId) => Promise<void> | void;
  onOpenEnvModal: (issueId?: EnvironmentIssueId) => void;
  onOpenBridgeModal: () => void;
  // DeskFamiliar Hub update & privacy settings
  hubRuntime: HubRuntimeInfoDto;
  hubPrefs: HubPreferences;
  hubBootstrap: BootstrapData | null;
  hubChecking: boolean;
  hubCheckFailed: boolean;
  telemetryPreview: TelemetryPingPayload | null;
  onUpdateHubPrefs: (patch: Partial<HubPreferences>) => void;
  onCheckUpdatesNow: () => void;
  onClose: () => void;
}

const REPO_URL = "https://github.com/dsyze/pie-aicut";

function formatFileSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function AboutModal(props: AboutModalProps) {
  const { locale, setLocale, t } = useI18n();
  const [showPayloadPreview, setShowPayloadPreview] = useState(false);
  const [nativeProgress, setNativeProgress] = useState<AppUpdateProgressEventDto | null>(null);
  const [nativeInstalling, setNativeInstalling] = useState(false);
  const [nativeError, setNativeError] = useState<string | null>(null);
  const [preferManualInstaller, setPreferManualInstaller] = useState(false);

  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void listenAppUpdateProgress((ev) => {
      if (cancelled) return;
      setNativeProgress(ev);
      if (ev.phase === "error") {
        setNativeInstalling(false);
        setNativeError(ev.message ?? "Native update failed");
      } else if (ev.phase === "ready" || ev.phase === "up-to-date") {
        setNativeInstalling(false);
      }
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const runtimeLabel = isTauriRuntime()
    ? isMacOS()
      ? "macOS Desktop (Tauri v2)"
      : "Windows / Linux Desktop (Tauri v2)"
    : t("Web 预览模式 (Vite)", "Web Preview Mode (Vite)");

  const ffmpegIssue = props.envIssues.find(
    (item) => item.id === "ffmpeg-missing" || item.id === "ffprobe-missing",
  );

  const effectiveOffline = isHubOfflineEffective(props.hubPrefs, props.hubRuntime.offlineEnv);
  const latest = props.hubBootstrap?.latest_release ?? null;
  const updateTask = useDownloadByKey(latest ? `app-update:${latest.version}` : null);
  const hasUpdate = Boolean(props.hubBootstrap?.has_update && latest);
  const artifact = latest?.artifact;
  const fallbackDownloadUrls = artifact
    ? [artifact.primary_url, artifact.mirror_url].filter(
        (u): u is string => Boolean(u && u.trim() && u !== artifact.preferred_url),
      )
    : [];
  const fallbackDownloadUrl =
    artifact && artifact.primary_url !== artifact.preferred_url
      ? artifact.primary_url
      : artifact && artifact.mirror_url && artifact.mirror_url !== artifact.preferred_url
        ? artifact.mirror_url
        : null;
  const fallbackDownloadLabel =
    fallbackDownloadUrl && artifact && fallbackDownloadUrl === artifact.primary_url
      ? t("GitHub 备用源", "GitHub Fallback")
      : t("镜像备用源", "Mirror Fallback");
  const sizeLabel = formatFileSize(artifact?.file_size);
  const showNativeUpdater = Boolean(artifact?.updater_ready) && !preferManualInstaller;

  async function handleNativeUpgrade() {
    if (nativeInstalling || !latest) return;
    setNativeError(null);
    setPreferManualInstaller(false);
    setNativeInstalling(true);
    setNativeProgress({
      phase: "checking",
      version: latest.version,
      downloadedBytes: 0,
      totalBytes: artifact?.file_size ?? null,
      percent: null,
      message: t("正在检查签名更新包...", "Checking signed update..."),
      usingFallback: false,
    });
    try {
      const channel = props.hubPrefs.updateChannel === "off" ? "stable" : props.hubPrefs.updateChannel;
      const bucket = props.hubPrefs.telemetryEnabled
        ? bucketFromInstallHash(await getInstallHash())
        : undefined;
      const res = await installNativeAppUpdate({
        channel,
        lang: locale,
        bucket,
        autoRestart: true,
      });
      if (!res.installed) {
        setNativeError(
          res.message ||
            t("暂无可用的应用内签名更新，可改用完整安装包。", "No signed in-app update available; try the full installer."),
        );
      }
    } catch (err) {
      setNativeError(err instanceof Error ? err.message : String(err));
    } finally {
      setNativeInstalling(false);
    }
  }

  const channelOptions: Array<{ value: UpdateChannelSetting; label: string }> = [
    { value: "stable", label: t("正式版", "Stable") },
    { value: "patch", label: t("仅补丁", "Patch") },
    { value: "beta", label: t("测试版", "Beta") },
    { value: "off", label: t("不检查", "Off") },
  ];

  return (
    <div
      data-testid="about-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <div className="relative flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-white/[0.1] bg-[#1a1b1d] text-[#e3e3e3] shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
        {/* Subtle top brand glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 h-48 w-80 -translate-x-1/2 rounded-full bg-gradient-to-r from-[#4285F4]/25 via-[#8E6BFF]/25 to-[#EB6A9A]/25 blur-3xl"
        />

        {/* Close Button */}
        <button
          type="button"
          data-testid="btn-about-close"
          onClick={props.onClose}
          title={t("关闭", "Close")}
          className="absolute top-4 right-4 z-10 flex h-8 w-8 items-center justify-center rounded-full text-[#9aa0a6] transition hover:bg-white/[0.08] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="relative overflow-y-auto px-6 pt-7 pb-6">
          {/* Brand Header */}
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#19162d] ring-1 ring-white/[0.14] shadow-[0_8px_24px_rgba(142,107,255,0.25)]">
              <PieLogo className="h-9 w-9" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-semibold tracking-tight text-white">Pie AICut</h2>
                <span className="rounded-full border border-white/[0.1] bg-[#242628] px-2 py-0.5 font-mono text-[11px] text-[#a8c7fa]">
                  v{props.hubRuntime.version}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#9aa0a6]">
                {t(
                  "面向 AI Agent 时代的开源原生 WebGPU 视频审片与渲染客户端",
                  "Open-source, Agent-native WebGPU desktop studio for AI-driven video editing & review",
                )}
              </p>
            </div>
          </div>

          {/* Info Grid */}
          <div className="mt-5 grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[#8e918f]">
                <Cpu className="h-3.5 w-3.5 text-[#a8c7fa]" />
                <span>{t("视频编码器", "Video Encoder")}</span>
              </div>
              {ffmpegIssue ? (
                <button
                  type="button"
                  onClick={() => {
                    props.onClose();
                    props.onOpenEnvModal(ffmpegIssue.id);
                  }}
                  className="mt-1 truncate font-mono text-[12px] font-medium text-[#f28b82] underline decoration-[#f28b82]/40 underline-offset-2 hover:text-[#f6aea9]"
                >
                  {ffmpegIssue.badgeLabel}
                </button>
              ) : (
                <div className="mt-1 truncate font-mono text-[12px] font-medium text-[#e3e3e3]">
                  {props.encoderLabel}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[#8e918f]">
                <Radio className="h-3.5 w-3.5 text-[#81c995]" />
                <span>{t("本地 AI 端口", "Local AI Port")}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  props.onClose();
                  props.onOpenBridgeModal();
                }}
                className="mt-1 truncate font-mono text-[12px] font-medium text-[#81c995] underline decoration-[#81c995]/30 underline-offset-2 hover:text-[#a8dab5]"
              >
                127.0.0.1:{props.bridgeInfo.port}
              </button>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[#8e918f]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#d7aefb]" />
                <span>{t("运行环境", "Runtime")}</span>
              </div>
              <div className="mt-1 truncate text-[12px] font-medium text-[#e3e3e3]">{runtimeLabel}</div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-[#8e918f]">
                <Scale className="h-3.5 w-3.5 text-[#fdd663]" />
                <span>{t("开源协议", "License")}</span>
              </div>
              <div className="mt-1 truncate font-mono text-[12px] font-medium text-[#e3e3e3]">
                GPL-3.0-or-later
              </div>
            </div>
          </div>

          {props.envIssues.length > 0 && (
            <EnvironmentNotice
              variant="inline"
              compact
              issues={props.envIssues}
              rechecking={props.recheckingEnv}
              onRecheck={props.onRecheckEnv}
              onOpenModal={(id) => {
                props.onClose();
                props.onOpenEnvModal(id);
              }}
              className="mt-3"
              testId="about-env-notice-inline"
            />
          )}

          {/* Updates & Network (Godot 4.3+ style) */}
          <div
            data-testid="hub-settings-section"
            className="mt-4 space-y-3 rounded-2xl border border-white/[0.07] bg-[#131314] p-3.5 text-xs"
          >
            {/* Update Status Header */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-[#e3e3e3]">
                {hasUpdate ? (
                  <ArrowUpCircle className="h-4 w-4 text-[#81c995]" />
                ) : effectiveOffline ? (
                  <WifiOff className="h-4 w-4 text-[#9aa0a6]" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-[#a8c7fa]" />
                )}
                <span>{t("更新与联网设置", "Updates & Network")}</span>
              </div>
              <button
                type="button"
                data-testid="btn-hub-check-updates"
                disabled={effectiveOffline || props.hubChecking}
                onClick={props.onCheckUpdatesNow}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#1e1f20] px-2.5 py-1 text-[11px] font-medium text-[#c4c7c5] transition hover:border-white/[0.2] hover:bg-[#282a2c] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                <RefreshCw className={`h-3 w-3 ${props.hubChecking ? "animate-spin" : ""}`} />
                <span>{props.hubChecking ? t("检查中...", "Checking...") : t("检查更新", "Check Now")}</span>
              </button>
            </div>

            {/* Update Result Box */}
            {hasUpdate && latest ? (
              <div
                data-testid="hub-update-available-card"
                className={`rounded-xl border p-3 ${
                  props.hubBootstrap?.update_level === "required"
                    ? "border-[#f28b82]/35 bg-[#311817]/55"
                    : "border-[#81c995]/30 bg-[#14261c]/70"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-white">v{latest.version}</span>
                    <span className="rounded-full bg-white/[0.08] px-2 py-0.5 text-[10px] text-[#c4c7c5]">
                      {latest.channel}
                    </span>
                    {props.hubBootstrap?.update_level === "required" && (
                      <span className="rounded-full bg-[#f28b82]/20 px-2 py-0.5 text-[10px] font-medium text-[#f28b82]">
                        {t("建议立即升级", "Required")}
                      </span>
                    )}
                  </div>
                  {sizeLabel && <span className="font-mono text-[10px] text-[#9aa0a6]">{sizeLabel}</span>}
                </div>
                {latest.notes && (
                  <p className="mt-1.5 line-clamp-3 whitespace-pre-line text-[11px] leading-relaxed text-[#d2d5d3]">
                    {latest.notes}
                  </p>
                )}
                <div className="mt-2.5 space-y-2">
                  {artifact?.preferred_url && isTauriRuntime() ? (
                    <>
                      {showNativeUpdater ? (
                        <div className="space-y-2">
                          <button
                            type="button"
                            data-testid="btn-hub-native-upgrade"
                            disabled={nativeInstalling}
                            onClick={() => {
                              if (nativeProgress?.phase === "ready") {
                                void restartAppAfterUpdate();
                              } else {
                                void handleNativeUpgrade();
                              }
                            }}
                            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#81c995] px-3 py-2 text-xs font-semibold text-[#0b2314] transition hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-75"
                          >
                            {nativeInstalling ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <ArrowUpCircle className="h-3.5 w-3.5" />
                            )}
                            <span>
                              {nativeProgress?.phase === "ready"
                                ? t("安装完成 · 立即重启", "Ready · Restart Now")
                                : nativeInstalling
                                  ? nativeProgress?.phase === "verifying"
                                    ? t("下载完成，正在验证加密签名...", "Verifying cryptographic signature...")
                                    : nativeProgress?.phase === "installing"
                                      ? t("正在应用更新...", "Installing update...")
                                      : nativeProgress?.phase === "downloading"
                                        ? t(
                                            `正在下载更新${nativeProgress.percent != null ? ` ${Math.round(nativeProgress.percent)}%` : "..."}`,
                                            `Downloading update${nativeProgress.percent != null ? ` ${Math.round(nativeProgress.percent)}%` : "..."}`,
                                          )
                                        : t("正在获取签名更新清单...", "Fetching signed update manifest...")
                                  : t(
                                      `一键升级 v${latest.version} 并重启${sizeLabel ? ` · ${sizeLabel}` : ""}`,
                                      `Upgrade to v${latest.version} & Restart${sizeLabel ? ` · ${sizeLabel}` : ""}`,
                                    )}
                            </span>
                          </button>

                          {nativeProgress && (nativeInstalling || nativeProgress.phase === "ready") && (
                            <div className="space-y-1 rounded-lg border border-white/[0.08] bg-black/25 px-2.5 py-2">
                              <div className="flex items-center justify-between gap-2 text-[10px] text-[#c4c7c5]">
                                <span className="truncate">
                                  {nativeProgress.message ||
                                    t("正在准备应用内更新...", "Preparing in-app update...")}
                                </span>
                                <span className="shrink-0 font-mono text-[#9aa0a6]">
                                  {nativeProgress.totalBytes
                                    ? `${formatFileSize(nativeProgress.downloadedBytes) ?? "0 KB"} / ${formatFileSize(nativeProgress.totalBytes) ?? ""}`
                                    : nativeProgress.downloadedBytes > 0
                                      ? formatFileSize(nativeProgress.downloadedBytes)
                                      : nativeProgress.percent != null
                                        ? `${Math.round(nativeProgress.percent)}%`
                                        : ""}
                                </span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                                <div
                                  className="h-full rounded-full bg-[#81c995] transition-all duration-150"
                                  style={{
                                    width: `${Math.max(4, Math.min(100, Math.round(nativeProgress.percent ?? 15)))}%`,
                                  }}
                                />
                              </div>
                              {nativeProgress.usingFallback && (
                                <div className="text-[10px] text-[#fbbc04]">
                                  {t("镜像源不可用，已自动切换为主下载源", "Mirror unavailable — switched to primary source")}
                                </div>
                              )}
                            </div>
                          )}

                          {nativeError && (
                            <div className="rounded-lg border border-[#f28b82]/35 bg-[#311817]/60 px-2.5 py-2 text-[11px] text-[#f6aea8]">
                              <div className="leading-relaxed">{nativeError}</div>
                              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                                <button
                                  type="button"
                                  onClick={() => void handleNativeUpgrade()}
                                  className="font-medium text-white underline-offset-2 hover:underline"
                                >
                                  {t("重试一键升级", "Retry In-App Upgrade")}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPreferManualInstaller(true)}
                                  className="font-medium text-[#81c995] underline-offset-2 hover:underline"
                                >
                                  {t("改用完整安装包下载", "Use Full Installer Instead")}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <DownloadActionButton
                          variant="banner"
                          testId="btn-hub-download-preferred"
                          task={updateTask}
                          idleLabel={t("下载安装包", "Download Update")}
                          idleHint={sizeLabel}
                          completedLabel={t(
                            `v${latest.version} 安装包已就绪`,
                            `v${latest.version} installer ready`,
                          )}
                          openLabel={t("运行安装", "Install")}
                          onStart={() =>
                            enqueueAppUpdateDownload({
                              version: latest.version,
                              title: `Pie AICut v${latest.version}`,
                              url: artifact.preferred_url,
                              fallbackUrls: fallbackDownloadUrls,
                              expectedSha256: artifact.sha256 ?? undefined,
                              fileSize: artifact.file_size ?? undefined,
                            })
                          }
                          onOpenCompleted={(task) => {
                            if (task.openPath) void openLocalPath(task.openPath);
                          }}
                          onRevealCompleted={(task) => {
                            if (task.destPath) void revealInExplorer(task.destPath);
                          }}
                        />
                      )}
                      <div className="flex flex-wrap items-center gap-3 text-[11px]">
                        {artifact.updater_ready && !preferManualInstaller && (
                          <button
                            type="button"
                            onClick={() => setPreferManualInstaller(true)}
                            className="inline-flex items-center gap-1 text-[#9aa0a6] transition hover:text-white"
                          >
                            <span>{t("下载完整安装包", "Download Full Installer")}</span>
                          </button>
                        )}
                        {artifact.updater_ready && preferManualInstaller && (
                          <button
                            type="button"
                            onClick={() => setPreferManualInstaller(false)}
                            className="inline-flex items-center gap-1 text-[#81c995] transition hover:text-white"
                          >
                            <span>{t("返回一键升级", "Back to In-App Upgrade")}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void openExternalUrl(artifact.preferred_url)}
                          className="inline-flex items-center gap-1 text-[#9aa0a6] transition hover:text-white"
                        >
                          <span>{t("浏览器下载", "Browser Download")}</span>
                          <ExternalLink className="h-3 w-3" />
                        </button>
                        {fallbackDownloadUrl && (
                          <button
                            type="button"
                            onClick={() => void openExternalUrl(fallbackDownloadUrl)}
                            className="inline-flex items-center gap-1 text-[#9aa0a6] transition hover:text-white"
                          >
                            <span>{fallbackDownloadLabel}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                        {latest.release_page_url && (
                          <button
                            type="button"
                            onClick={() => void openExternalUrl(latest.release_page_url!)}
                            className="inline-flex items-center gap-1 text-[#a8c7fa] hover:text-white"
                          >
                            <span>{t("更新日志", "Release Notes")}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      {artifact?.preferred_url && (
                        <button
                          type="button"
                          data-testid="btn-hub-download-preferred"
                          onClick={() => void openExternalUrl(artifact.preferred_url)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#81c995] px-3 py-1 text-[11px] font-semibold text-[#0b2314] transition hover:brightness-105"
                        >
                          <Download className="h-3 w-3" />
                          <span>{t("下载安装包", "Download Update")}</span>
                        </button>
                      )}
                      {fallbackDownloadUrl && (
                        <button
                          type="button"
                          onClick={() => void openExternalUrl(fallbackDownloadUrl)}
                          className="inline-flex items-center gap-1 rounded-full border border-white/[0.12] bg-white/[0.05] px-2.5 py-1 text-[11px] text-[#d2d5d3] transition hover:bg-white/[0.1] hover:text-white"
                        >
                          <span>{fallbackDownloadLabel}</span>
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                      {latest.release_page_url && (
                        <button
                          type="button"
                          onClick={() => void openExternalUrl(latest.release_page_url!)}
                          className="inline-flex items-center gap-1 text-[11px] text-[#a8c7fa] hover:text-white"
                        >
                          <span>{t("更新日志", "Release Notes")}</span>
                          <ExternalLink className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-[#9aa0a6]">
                {effectiveOffline
                  ? props.hubRuntime.offlineEnv
                    ? t(
                        "已通过环境变量 PIE_AICUT_OFFLINE=1 强制进入完全离线模式（零外联）。",
                        "Forced offline via PIE_AICUT_OFFLINE=1 (zero outbound requests).",
                      )
                    : t(
                        "当前处于完全离线模式，不会发起任何更新检查或统计请求。",
                        "Offline mode active — no update checks or telemetry requests are sent.",
                      )
                  : props.hubCheckFailed
                    ? t(
                        "无法连接更新服务器，已静默忽略，不影响本地剪辑。",
                        "Could not reach update server; ignored silently.",
                      )
                    : props.hubBootstrap
                      ? t(
                          `已是最新${props.hubPrefs.updateChannel === "beta" ? "测试" : ""}版本 (v${props.hubRuntime.version})。`,
                          `You are up to date (v${props.hubRuntime.version}).`,
                        )
                      : props.hubPrefs.updateChannel === "off"
                        ? t(
                            "已关闭自动检查更新，可随时点击右侧按钮手动检查。",
                            "Automatic update checks are off. Click Check Now anytime.",
                          )
                        : t(
                            "启动后将异步检查新版本与公告，不阻塞编辑器启动。",
                            "Updates & notices are checked asynchronously after launch.",
                          )}
              </div>
            )}

            {/* Network Mode */}
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
              <div className="flex items-center gap-1.5 text-[#c4c7c5]">
                {effectiveOffline ? (
                  <WifiOff className="h-3.5 w-3.5 text-[#9aa0a6]" />
                ) : (
                  <Wifi className="h-3.5 w-3.5 text-[#a8c7fa]" />
                )}
                <span>{t("联网模式", "Network Mode")}</span>
                {props.hubRuntime.offlineEnv && (
                  <span className="rounded bg-[#2b220d] px-1.5 py-0.5 font-mono text-[10px] text-[#fdd663]">
                    ENV
                  </span>
                )}
              </div>
              <div className="flex items-center rounded-full border border-white/[0.08] bg-[#1e1f20] p-0.5 text-[11px]">
                <button
                  type="button"
                  data-testid="hub-network-online"
                  disabled={props.hubRuntime.offlineEnv}
                  onClick={() => props.onUpdateHubPrefs({ networkMode: "online" })}
                  className={`rounded-full px-2.5 py-0.5 font-medium transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    !effectiveOffline
                      ? "bg-[#2b2d30] text-white"
                      : "text-[#8e918f] hover:text-[#e3e3e3]"
                  }`}
                >
                  {t("在线（更新与公告）", "Online")}
                </button>
                <button
                  type="button"
                  data-testid="hub-network-offline"
                  onClick={() => props.onUpdateHubPrefs({ networkMode: "offline" })}
                  className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                    effectiveOffline
                      ? "bg-[#2b2d30] text-white"
                      : "text-[#8e918f] hover:text-[#e3e3e3]"
                  }`}
                >
                  {t("完全离线", "Offline")}
                </button>
              </div>
            </div>

            {/* Update Channel */}
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.06] pt-2.5">
              <span className="text-[#c4c7c5]">{t("更新通道", "Update Channel")}</span>
              <div className="flex items-center rounded-full border border-white/[0.08] bg-[#1e1f20] p-0.5 text-[11px]">
                {channelOptions.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`hub-channel-${opt.value}`}
                    onClick={() => props.onUpdateHubPrefs({ updateChannel: opt.value })}
                    className={`rounded-full px-2 py-0.5 font-medium transition ${
                      props.hubPrefs.updateChannel === opt.value
                        ? "bg-[#2b2d30] text-white"
                        : "text-[#8e918f] hover:text-[#e3e3e3]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Anonymous Telemetry Toggle + Plaintext Payload Preview */}
            <div className="border-t border-white/[0.06] pt-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[#c4c7c5]">
                  <Activity className="h-3.5 w-3.5 text-[#81c995]" />
                  <span>{t("匿名技术统计", "Anonymous Telemetry")}</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={props.hubPrefs.telemetryEnabled}
                  data-testid="hub-telemetry-toggle"
                  onClick={() =>
                    props.onUpdateHubPrefs({ telemetryEnabled: !props.hubPrefs.telemetryEnabled })
                  }
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition ${
                    props.hubPrefs.telemetryEnabled
                      ? "border-[#81c995]/50 bg-[#1f3b28]"
                      : "border-white/[0.12] bg-[#1e1f20]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
                      props.hubPrefs.telemetryEnabled
                        ? "translate-x-4 bg-[#81c995]"
                        : "translate-x-0.5 bg-[#8e918f]"
                    }`}
                  />
                </button>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#8e918f]">
                {t(
                  "仅发送本地随机 UUID 哈希与渲染器/编码器等技术指标，不含任何路径、工程名或个人信息；关闭后仍可正常检查更新。",
                  "Sends only a SHA-256 hash of a random local UUID plus renderer/encoder capability flags — never file paths, project names, or personal data. Update checks still work when off.",
                )}
              </p>
              <button
                type="button"
                data-testid="btn-toggle-telemetry-preview"
                onClick={() => setShowPayloadPreview((v) => !v)}
                className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[#a8c7fa] hover:text-white"
              >
                {showPayloadPreview ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
                <span>{t("查看上报字段明文", "Inspect exact payload JSON")}</span>
              </button>
              {showPayloadPreview && props.telemetryPreview && (
                <pre
                  data-testid="hub-telemetry-preview-json"
                  className="mt-2 max-h-40 overflow-auto rounded-xl border border-white/[0.07] bg-[#0e0f10] p-2.5 font-mono text-[10.5px] leading-relaxed text-[#b4b7bc]"
                >
                  {JSON.stringify(props.telemetryPreview, null, 2)}
                </pre>
              )}
            </div>
          </div>

          {/* Language Selector */}
          <div className="mt-3 flex items-center justify-between rounded-2xl border border-white/[0.06] bg-[#131314] px-3.5 py-2.5">
            <div className="flex items-center gap-2 text-xs text-[#c4c7c5]">
              <Globe className="h-3.5 w-3.5 text-[#a8c7fa]" />
              <span>{t("界面语言", "Interface Language")}</span>
            </div>
            <div className="flex items-center rounded-full border border-white/[0.08] bg-[#1e1f20] p-0.5 text-[11px]">
              <button
                type="button"
                data-testid="about-lang-en"
                onClick={() => setLocale("en")}
                className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                  locale === "en" ? "bg-[#2b2d30] text-white" : "text-[#8e918f] hover:text-[#e3e3e3]"
                }`}
              >
                English
              </button>
              <button
                type="button"
                data-testid="about-lang-zh"
                onClick={() => setLocale("zh")}
                className={`rounded-full px-2.5 py-0.5 font-medium transition ${
                  locale === "zh" ? "bg-[#2b2d30] text-white" : "text-[#8e918f] hover:text-[#e3e3e3]"
                }`}
              >
                简体中文
              </button>
            </div>
          </div>

          {/* Core Philosophy Note */}
          <p className="mt-4 text-[11px] leading-relaxed text-[#8e918f]">
            {t(
              "采用与 Blender 相同的 GPLv3+ 协议：你用 Pie AICut 创作的视频作品与通过本地端口协作的外部 AI Agent 均完全自由、无任何传染限制。",
              "Licensed under GPLv3+ (same model as Blender): videos you produce and external AI agents communicating over the local HTTP/MCP port are completely free from copyleft restrictions.",
            )}
          </p>

          {/* Footer Actions */}
          <div className="mt-4 flex items-center justify-between border-t border-white/[0.07] pt-4">
            <button
              type="button"
              data-testid="btn-about-github"
              onClick={() => void openExternalUrl(REPO_URL)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#a8c7fa] transition hover:text-white"
            >
              <span>GitHub · dsyze/pie-aicut</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={props.onClose}
              className="rounded-full bg-[#282a2c] px-4 py-1.5 text-xs font-medium text-[#e3e3e3] transition hover:bg-[#333537]"
            >
              {t("关闭", "Done")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
