import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowUpCircle,
  BookOpen,
  Check,
  Copy,
  FolderKanban,
  Globe,
  Minus,
  Package,
  Puzzle,
  Square,
  X,
} from "lucide-react";
import type { EnvironmentIssue, EnvironmentIssueId } from "../editor/environment-issues";
import type { UpdateLevel } from "../editor/hub-client";
import { useI18n } from "../i18n";
import { isMacOS, isTauriRuntime, type BridgeInfo } from "../tauri-bridge";
import { DownloadTitleBarTrigger } from "./DownloadCenter";
import { TaskCenterTitleBarTrigger } from "./TaskCenter";
import { EnvironmentNotice } from "./EnvironmentNotice";
import { PieLogo } from "./PieLogo";

interface TitleBarProps {
  view: "hub" | "studio";
  hubTab: "projects" | "assets" | "plugins";
  onOpenAbout: () => void;
  onSelectHubTab: (tab: "projects" | "assets" | "plugins") => void;
  onBackToHub: () => void;
  pluginUpdateCount?: number;
  runningPluginCount?: number;
  // Studio context
  projectTitle: string;
  projectFilePath?: string;
  mapEnabled: boolean;
  totalDurationSec: number;
  workspaceMode: "review" | "edit";
  openNoteCount: number;
  resolvedNoteCount: number;
  // Global AI connect bar
  bridgeInfo: BridgeInfo;
  bridgeActivityCount: number;
  copiedConnectPrompt: boolean;
  onOpenBridgeModal: () => void;
  onCopyConnectPrompt: () => void;
  // Unified environment notices
  envIssues: EnvironmentIssue[];
  onOpenEnvModal: (issueId?: EnvironmentIssueId) => void;
  // Optional Hub update indicator
  hubUpdateVersion?: string | null;
  hubUpdateLevel?: UpdateLevel;
  onOpenAudioQc?: () => void;
}

function formatCompactDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m <= 0) return `${rem}s`;
  return `${m}m${String(rem).padStart(2, "0")}s`;
}

export function TitleBar(props: TitleBarProps) {
  const { locale, toggleLocale, t } = useI18n();
  const inDesktop = isTauriRuntime();
  const macDesktop = inDesktop && isMacOS();
  const [isMaximized, setIsMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    if (!inDesktop) return;
    let disposed = false;
    let unlistenResize: (() => void) | null = null;
    let resizeDebounceTimer: number | null = null;

    const syncWindowState = async (win: Awaited<ReturnType<typeof import("@tauri-apps/api/window")["getCurrentWindow"]>>) => {
      try {
        const [maxed, full] = await Promise.all([
          win.isMaximized(),
          macDesktop ? win.isFullscreen() : Promise.resolve(false),
        ]);
        if (!disposed) {
          setIsMaximized(maxed);
          setIsFullscreen(full);
        }
      } catch {
        // ignore transient state errors
      }
    };

    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        if (disposed) return;
        const win = getCurrentWindow();
        await syncWindowState(win);
        if (disposed) return;
        const unlisten = await win.onResized(() => {
          if (disposed) return;
          if (resizeDebounceTimer !== null) window.clearTimeout(resizeDebounceTimer);
          resizeDebounceTimer = window.setTimeout(() => {
            resizeDebounceTimer = null;
            if (!disposed) void syncWindowState(win);
          }, 100);
        });
        if (disposed) {
          unlisten();
          return;
        }
        unlistenResize = unlisten;
      } catch {
        // Ignore if window API unavailable
      }
    })();

    return () => {
      disposed = true;
      if (resizeDebounceTimer !== null) {
        window.clearTimeout(resizeDebounceTimer);
        resizeDebounceTimer = null;
      }
      if (unlistenResize) unlistenResize();
    };
  }, [inDesktop, macDesktop]);

  const handleMinimize = async () => {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  };

  const handleToggleMaximize = async () => {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      await win.toggleMaximize();
      setIsMaximized(await win.isMaximized());
    } catch {
      // ignore
    }
  };

  const handleClose = async () => {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().close();
    } catch {
      // ignore
    }
  };

  const projectTooltip = props.projectFilePath
    ? `${props.projectTitle}\n${props.projectFilePath}`
    : props.projectTitle;

  return (
    <header
      data-testid="app-titlebar"
      data-tauri-drag-region
      onDoubleClick={(e) => {
        if (!inDesktop) return;
        const target = e.target as HTMLElement | null;
        if (target?.closest("button, a, input")) return;
        void handleToggleMaximize();
      }}
      className={`grid h-12 shrink-0 select-none grid-cols-[1fr_auto_1fr] items-center border-b border-white/[0.07] bg-[#131314] text-[#e3e3e3] ${
        macDesktop && !isFullscreen ? "pl-[80px]" : "pl-3.5"
      }`}
    >
      {/* Left Zone: Brand Monogram Badge (opens About) + Back Nav */}
      <div data-tauri-drag-region className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          data-testid="btn-about-logo"
          onClick={props.onOpenAbout}
          title={t("关于 Pie AICut", "About Pie AICut")}
          className="group flex shrink-0 items-center gap-2 rounded-xl py-1 pr-2 text-left transition hover:opacity-95"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] bg-[#19162d] ring-1 ring-white/[0.12] transition group-hover:ring-white/[0.22]">
            <PieLogo className="h-[19px] w-[19px]" />
          </span>
          <span className="flex items-baseline gap-0.5 text-[14px] tracking-tight">
            <span className="font-semibold text-[#f1f3f4]">Pie</span>
            <span className="font-medium text-[#b4b7bc]">AICut</span>
          </span>
        </button>

        {props.view === "studio" && (
          <>
            <span className="h-3.5 w-px shrink-0 bg-white/[0.1]" aria-hidden="true" />
            <button
              type="button"
              data-testid="btn-back-hub"
              onClick={props.onBackToHub}
              title={t("返回项目列表", "Back to Projects")}
              aria-label={t("返回项目列表", "Back to Projects")}
              className="group flex shrink-0 items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#1b1c1e] px-3 py-1 text-[12px] font-medium text-[#d2d5d3] transition hover:border-white/[0.18] hover:bg-[#282a2c] hover:text-white active:scale-[0.98]"
            >
              <ArrowLeft className="h-3.5 w-3.5 text-[#9aa0a6] transition-transform group-hover:-translate-x-0.5 group-hover:text-white" />
              <span>{t("返回项目", "Projects")}</span>
            </button>
          </>
        )}
      </div>

      {/* Center Zone: Geometrically Centered Context Slot */}
      <div className="flex items-center justify-center px-2">
        {props.view === "hub" ? (
          <div className="flex items-center gap-1 rounded-full border border-white/[0.14] bg-[#1e2024] p-1 text-xs shadow-[0_2px_12px_rgba(0,0,0,0.45)]">
            <button
              type="button"
              data-testid="hub-tab-projects"
              onClick={() => props.onSelectHubTab("projects")}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1 text-[12.5px] transition-all ${
                props.hubTab === "projects"
                  ? "bg-[#a8c7fa] font-semibold text-[#062e6f] shadow-[0_0_14px_rgba(168,199,250,0.35)]"
                  : "font-medium text-[#c4c7c5] hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              <FolderKanban className="h-3.5 w-3.5" /> {t("项目", "Projects")}
            </button>
            <button
              type="button"
              data-testid="hub-tab-assets"
              onClick={() => props.onSelectHubTab("assets")}
              className={`flex items-center gap-1.5 rounded-full px-4 py-1 text-[12.5px] transition-all ${
                props.hubTab === "assets"
                  ? "bg-[#a8c7fa] font-semibold text-[#062e6f] shadow-[0_0_14px_rgba(168,199,250,0.35)]"
                  : "font-medium text-[#c4c7c5] hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              <Package className="h-3.5 w-3.5" /> {t("资产库", "Assets")}
            </button>
            <button
              type="button"
              data-testid="hub-tab-plugins"
              onClick={() => props.onSelectHubTab("plugins")}
              className={`relative flex items-center gap-1.5 rounded-full px-4 py-1 text-[12.5px] transition-all ${
                props.hubTab === "plugins"
                  ? "bg-[#a8c7fa] font-semibold text-[#062e6f] shadow-[0_0_14px_rgba(168,199,250,0.35)]"
                  : "font-medium text-[#c4c7c5] hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              <Puzzle className="h-3.5 w-3.5" />
              <span>{t("插件", "Plugins")}</span>
              {(props.runningPluginCount ?? 0) > 0 && (
                <span
                  title={t("有插件伴侣进程正在运行", "Companion plugin running")}
                  className="h-2 w-2 rounded-full bg-[#81c995] shadow-[0_0_6px_rgba(129,201,149,0.8)]"
                />
              )}
              {(props.pluginUpdateCount ?? 0) > 0 && (
                <span
                  title={t(`${props.pluginUpdateCount} 个插件可更新`, `${props.pluginUpdateCount} plugin updates`)}
                  className={`rounded-full px-1.5 py-0 text-[10px] font-semibold ${
                    props.hubTab === "plugins"
                      ? "bg-[#062e6f] text-[#a8c7fa]"
                      : "bg-[#4285F4]/25 text-[#a8c7fa]"
                  }`}
                >
                  {props.pluginUpdateCount}
                </span>
              )}
            </button>
          </div>
        ) : (
          <div
            data-tauri-drag-region
            title={projectTooltip}
            className="flex max-w-[420px] items-center gap-2 rounded-full border border-white/[0.06] bg-[#1b1c1e]/90 px-3.5 py-1 text-[11px]"
          >
            <span className="truncate font-medium text-[#e3e3e3]">{props.projectTitle}</span>
            <span className="h-3 w-px shrink-0 bg-white/[0.1]" aria-hidden="true" />
            <span className="shrink-0 text-[#8e918f]">
              {props.mapEnabled ? t("4K 地图", "4K Map") : t("纯画布", "Canvas")} · {formatCompactDuration(props.totalDurationSec)}
            </span>
            {props.openNoteCount > 0 && (
              <span className="shrink-0 rounded-full bg-[#2b220d] px-1.5 py-0.5 text-[10px] font-medium text-[#fdd663]">
                {t(`待改 ${props.openNoteCount}`, `${props.openNoteCount} Open`)}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Right Zone: Review Toggle + Language Switcher + Brand-Synced AI Connect Pill + Native Window Controls */}
      <div
        data-tauri-drag-region
        className={`flex items-center justify-end gap-2 ${inDesktop && !macDesktop ? "pr-0" : "pr-3.5"}`}
      >
        <TaskCenterTitleBarTrigger />
        <DownloadTitleBarTrigger />

        {props.hubUpdateVersion && (
          <button
            type="button"
            data-testid="titlebar-hub-update-pill"
            onClick={props.onOpenAbout}
            title={t(
              `发现新版本 v${props.hubUpdateVersion}，点击查看更新详情`,
              `New version v${props.hubUpdateVersion} available — click for details`,
            )}
            className={`flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
              props.hubUpdateLevel === "required"
                ? "border-[#f28b82]/45 bg-[#311817]/90 text-[#f28b82] hover:bg-[#3e1e1c]"
                : "border-[#81c995]/35 bg-[#16271d]/90 text-[#81c995] hover:border-[#81c995]/60 hover:bg-[#1e3627]"
            }`}
          >
            <ArrowUpCircle className="h-3 w-3" />
            <span className="font-mono">v{props.hubUpdateVersion}</span>
          </button>
        )}

        <EnvironmentNotice
          variant="pill"
          issues={props.envIssues}
          onOpenModal={props.onOpenEnvModal}
          testId="titlebar-env-notice-pill"
        />

        {props.view === "studio" && props.onOpenAudioQc && (
          <button
            type="button"
            data-testid="btn-open-audio-qc"
            onClick={props.onOpenAudioQc}
            title={t("多音字与 TTS 发音词典 · STFT 音频质检", "Polyphones, TTS Pronunciation Dictionary & Audio QC")}
            className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.08] bg-[#1b1c1e] px-2.5 py-1 text-[11px] font-medium text-[#c4c7c5] transition hover:border-white/[0.18] hover:bg-[#282a2c] hover:text-white"
          >
            <BookOpen className="h-3 w-3 text-[#fdd663]" />
            <span>{t("发音质检", "Pronunciation QC")}</span>
          </button>
        )}

        <button
          type="button"
          data-testid="btn-toggle-locale"
          onClick={toggleLocale}
          title={t("切换为 English", "Switch to 简体中文")}
          className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.08] bg-[#1b1c1e] px-2.5 py-1 text-[11px] font-medium text-[#c4c7c5] transition hover:border-white/[0.18] hover:bg-[#282a2c] hover:text-white"
        >
          <Globe className="h-3 w-3 text-[#9aa0a6]" />
          <span>{locale === "en" ? "EN" : "中文"}</span>
        </button>

        {/* Global Persistent AI Status + Brand-Synced Gradient Connect CTA */}
        <div
          data-testid="global-ai-connect-bar"
          className="flex shrink-0 items-center gap-1 rounded-full border border-white/[0.1] bg-[#1b1c1e] p-0.5 pl-1"
        >
          <button
            type="button"
            data-testid="btn-bridge-modal"
            onClick={props.onOpenBridgeModal}
            aria-label={t(
              `本地 AI 服务运行中（:${props.bridgeInfo.port}）`,
              `Local AI bridge live on :${props.bridgeInfo.port}`,
            )}
            title={t(
              `本地 AI 端口 :${props.bridgeInfo.port} 运行中，点击查看端点详情与实时日志`,
              `Local AI bridge live on :${props.bridgeInfo.port} — click for endpoints & live log`,
            )}
            className="flex items-center gap-1 rounded-full p-1.5 text-[11px] text-[#c4c7c5] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
          >
            <span className="relative flex h-2 w-2 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#81c995] opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-[#81c995]" />
            </span>
            {props.bridgeActivityCount > 0 && (
              <span className="rounded-full bg-[#282a2c] px-1.5 py-0.5 font-mono text-[10px] text-[#9aa0a6]">
                {props.bridgeActivityCount}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="btn-copy-agent-prompt"
            onClick={props.onCopyConnectPrompt}
            title={t(
              "点击这里即可复制提示词到系统剪贴板，然后直接粘贴给 AI Agent 即可开始协作",
              "Click here to copy the prompt to your system clipboard, then paste it directly to your AI Agent to start collaborating",
            )}
            className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium transition ${
              props.bridgeActivityCount > 0
                ? "bg-[#282a2c] text-[#c4c7c5] hover:bg-[#333537] hover:text-white"
                : "bg-gradient-to-r from-[#4285F4] via-[#8E6BFF] to-[#EB6A9A] font-semibold text-white shadow-[0_0_14px_rgba(142,107,255,0.22)] hover:brightness-110"
            }`}
          >
            {props.copiedConnectPrompt ? (
              <>
                <Check className="h-3 w-3 text-[#81c995]" />
                <span>
                  {props.bridgeActivityCount > 0
                    ? t("已复制", "Copied")
                    : t("已复制连接指令", "Guide Copied")}
                </span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" />
                <span>
                  {props.bridgeActivityCount > 0
                    ? t("AI 已连接", "AI Connected")
                    : t("复制 AI 连接指令", "Copy AI Guide")}
                </span>
              </>
            )}
          </button>
        </div>

        {/* Native Frameless Window Controls (Windows / Linux Desktop Tauri only; macOS uses native traffic lights) */}
        {inDesktop && !macDesktop && (
          <div className="ml-1 flex h-12 shrink-0 items-center border-l border-white/[0.08]">
            <button
              type="button"
              data-testid="win-btn-minimize"
              onClick={() => void handleMinimize()}
              title={t("最小化", "Minimize")}
              className="flex h-12 w-11 items-center justify-center text-[#9aa0a6] transition hover:bg-white/[0.06] hover:text-[#e3e3e3]"
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              data-testid="win-btn-maximize"
              onClick={() => void handleToggleMaximize()}
              title={isMaximized ? t("还原窗口", "Restore") : t("最大化", "Maximize")}
              className="flex h-12 w-11 items-center justify-center text-[#9aa0a6] transition hover:bg-white/[0.06] hover:text-[#e3e3e3]"
            >
              {isMaximized ? (
                <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.2">
                  <rect x="2" y="3.5" width="6.5" height="6.5" rx="0.8" />
                  <path d="M4 3.5V2.3c0-.44.36-.8.8-.8H9.7c.44 0 .8.36.8.8v4.9c0 .44-.36.8-.8.8H8.5" />
                </svg>
              ) : (
                <Square className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              data-testid="win-btn-close"
              onClick={() => void handleClose()}
              title={t("关闭", "Close")}
              className="flex h-12 w-11 items-center justify-center text-[#9aa0a6] transition hover:bg-[#c42b1c] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
