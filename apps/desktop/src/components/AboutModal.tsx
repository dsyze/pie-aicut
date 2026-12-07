import { useEffect } from "react";
import { Cpu, ExternalLink, Globe, Radio, Scale, ShieldCheck, X } from "lucide-react";
import type { EnvironmentIssue, EnvironmentIssueId } from "../editor/environment-issues";
import { useI18n } from "../i18n";
import { isMacOS, isTauriRuntime, openExternalUrl, type BridgeInfo } from "../tauri-bridge";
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
  onClose: () => void;
}

const APP_VERSION = "0.1.0";
const REPO_URL = "https://github.com/dsyze/pie-aicut";

export function AboutModal(props: AboutModalProps) {
  const { locale, setLocale, t } = useI18n();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [props]);

  const runtimeLabel = isTauriRuntime()
    ? isMacOS()
      ? "macOS Desktop (Tauri v2)"
      : "Windows / Linux Desktop (Tauri v2)"
    : t("Web 预览模式 (Vite)", "Web Preview Mode (Vite)");

  const ffmpegIssue = props.envIssues.find(
    (item) => item.id === "ffmpeg-missing" || item.id === "ffprobe-missing",
  );

  return (
    <div
      data-testid="about-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) props.onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
    >
      <div className="relative w-full max-w-md overflow-hidden rounded-3xl border border-white/[0.1] bg-[#1a1b1d] text-[#e3e3e3] shadow-[0_24px_80px_rgba(0,0,0,0.65)]">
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

        <div className="relative px-6 pt-7 pb-6">
          {/* Brand Header */}
          <div className="flex items-center gap-4">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-[#19162d] ring-1 ring-white/[0.14] shadow-[0_8px_24px_rgba(142,107,255,0.25)]">
              <PieLogo className="h-9 w-9" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-semibold tracking-tight text-white">Pie AICut</h2>
                <span className="rounded-full border border-white/[0.1] bg-[#242628] px-2 py-0.5 font-mono text-[11px] text-[#a8c7fa]">
                  v{APP_VERSION}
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
          <div className="mt-6 grid grid-cols-2 gap-2.5 text-xs">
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

          {/* Language Selector */}
          <div className="mt-4 flex items-center justify-between rounded-2xl border border-white/[0.06] bg-[#131314] px-3.5 py-2.5">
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
          <div className="mt-5 flex items-center justify-between border-t border-white/[0.07] pt-4">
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
