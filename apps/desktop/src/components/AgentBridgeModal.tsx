import { useState } from "react";
import { Activity, Check, Copy, Sparkles, X } from "lucide-react";
import type { BridgeActivityEntry } from "../editor/agent-bridge";
import type { EnvironmentIssue, EnvironmentIssueId } from "../editor/environment-issues";
import { useI18n, type Locale } from "../i18n";
import { isMacOS, type BridgeInfo } from "../tauri-bridge";
import { EnvironmentNotice } from "./EnvironmentNotice";

export function buildAgentConnectPrompt(
  info: Pick<BridgeInfo, "url" | "mcpUrl" | "contractUrl">,
  locale: Locale = "en",
): string {
  if (locale === "en") {
    return [
      "You are collaborating with a locally running Pie AICut studio to edit video.",
      `First fetch ${info.contractUrl} to read the live API contract for this build, then use ${info.url} (REST ${info.url}/api/* or MCP ${info.mcpUrl}) to list open review notes, inspect rendered frames/clips/audio, patch the project, and mark notes resolved — no manual copy-pasting needed.`,
    ].join("\n");
  }
  return [
    "你正在与本机运行的 Pie AICut 协作剪辑视频。",
    `请先访问 ${info.contractUrl} 读取当前版本的完整接口契约，再直接通过 ${info.url}（REST ${info.url}/api/* 或 MCP ${info.mcpUrl}）查看待改审片备注、拉取实时画面、修改工程并标记待验收，无需我手动复制备注。`,
  ].join("\n");
}

interface AgentBridgeModalProps {
  bridgeInfo: BridgeInfo;
  activities: BridgeActivityEntry[];
  envIssues?: EnvironmentIssue[];
  recheckingEnv?: boolean;
  onRecheckEnv?: () => Promise<void> | void;
  onOpenEnvModal?: (issueId?: EnvironmentIssueId) => void;
  onClose: () => void;
}

export function AgentBridgeModal(props: AgentBridgeModalProps) {
  const { locale, t } = useI18n();
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const connectPrompt = buildAgentConnectPrompt(props.bridgeInfo, locale);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      setCopiedId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm">
      <div
        data-testid="agent-bridge-modal"
        className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl border border-white/[0.1] bg-[#1e1f20] shadow-2xl"
      >
        {/* Header: Calm neutral chrome + subtle live dot */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-3">
            <h2 className="text-sm font-semibold text-[#e3e3e3]">{t("本地 AI 协作端口", "Local AI Bridge")}</h2>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#282a2c] px-2.5 py-0.5 font-mono text-[11px] text-[#c4c7c5]">
              <span
                className={`h-2 w-2 rounded-full ${
                  props.bridgeInfo.running ? "bg-[#81c995]" : "bg-[#8e918f]"
                }`}
              />
              {props.bridgeInfo.running
                ? t(`运行中 · :${props.bridgeInfo.port}`, `Live · :${props.bridgeInfo.port}`)
                : t("未启动", "Stopped")}
            </span>
          </div>
          <button
            onClick={props.onClose}
            className="rounded-full p-1.5 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {props.envIssues && props.envIssues.length > 0 && (
          <div className="border-b border-white/[0.06] bg-[#161718] px-6 py-3">
            <EnvironmentNotice
              variant="inline"
              compact
              issues={props.envIssues}
              rechecking={props.recheckingEnv}
              onRecheck={props.onRecheckEnv}
              onOpenModal={
                props.onOpenEnvModal
                  ? (id) => {
                      props.onClose();
                      props.onOpenEnvModal?.(id);
                    }
                  : undefined
              }
              testId="bridge-modal-env-notice"
            />
          </div>
        )}

        <div className="grid flex-1 grid-cols-12 gap-4 overflow-y-auto p-6">
          {/* Left Column */}
          <div className="col-span-6 flex flex-col gap-3.5">
            {/* Primary Vibrant Focal Card: One-click Copy Prompt for Local AI Agent */}
            <div className="rounded-2xl border border-[#4285f4]/40 bg-gradient-to-b from-[#1a2234] via-[#171b24] to-[#131314] p-4 shadow-[0_0_28px_rgba(66,133,244,0.12)]">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#e3e3e3]">
                <Sparkles className="h-3.5 w-3.5 text-[#a8c7fa]" />
                <span>{t("复制这段提示词给本地 AI Agent", "Copy this prompt to your local AI Agent")}</span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#9aa0a6]">
                {t(
                  "提示词包含当前实时契约端点与运行端口，新对话发送一次即可开始协作，后续无需再复制备注。",
                  "Includes the live contract URL and port. Send once in any new AI chat to start collaborating directly.",
                )}
              </p>

              <div className="mt-3 rounded-xl border border-white/[0.08] bg-[#131314]/90 p-3 text-[11px] leading-relaxed text-[#e3e3e3] select-all">
                {connectPrompt}
              </div>

              <button
                data-testid="modal-copy-agent-prompt"
                onClick={() => void copyText("prompt", connectPrompt)}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-full bg-gradient-to-r from-[#4285F4] via-[#8E6BFF] to-[#EB6A9A] px-4 py-2 text-xs font-semibold text-white shadow-[0_4px_18px_rgba(142,107,255,0.35)] transition hover:brightness-110"
              >
                {copiedId === "prompt" ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> {t("已复制到系统剪贴板，直接粘贴给 AI Agent 即可开始协作", "Copied to clipboard — paste directly to your AI Agent")}
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" /> {t("点击这里复制提示词到系统剪贴板，粘贴给 AI Agent 即可协作", "Click to copy prompt to clipboard, then paste to your AI Agent")}
                  </>
                )}
              </button>
            </div>

            {/* Secondary Calm Monochrome Reference Info */}
            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#9aa0a6]">{t("端点与运行信息", "Endpoints & Runtime")}</span>
                <span className="font-mono text-[10px] text-[#6e7275]">127.0.0.1 Loopback</span>
              </div>

              <div className="mt-3 space-y-2 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[#6e7275]">{t("实时契约", "Contract")}</span>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[#c4c7c5]" title={props.bridgeInfo.contractUrl}>
                      {props.bridgeInfo.contractUrl}
                    </span>
                    <button
                      onClick={() => void copyText("contract", props.bridgeInfo.contractUrl)}
                      title={t("复制契约 URL", "Copy contract URL")}
                      className="shrink-0 rounded-full p-1 text-[#6e7275] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                    >
                      {copiedId === "contract" ? <Check className="h-3 w-3 text-[#81c995]" /> : <Copy className="h-3 w-3" />}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[#6e7275]">{t("REST 接口", "REST API")}</span>
                  <span className="truncate text-[#c4c7c5]">{props.bridgeInfo.url}/api/*</span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[#6e7275]">{t("MCP 端点", "MCP Endpoint")}</span>
                  <span className="truncate text-[#c4c7c5]">{props.bridgeInfo.mcpUrl}</span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[#6e7275]">{t("发现文件", "Discovery")}</span>
                  <span className="truncate text-[#8e918f]" title={props.bridgeInfo.discoveryPath}>
                    {props.bridgeInfo.discoveryPath}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Right Column: Calm Neutral Live AI Call Log */}
          <div className="col-span-6 flex flex-col rounded-2xl border border-white/[0.06] bg-[#131314] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#c4c7c5]">
                <Activity className="h-3.5 w-3.5 text-[#8e918f]" /> {t("实时 AI 通信日志", "Live AI Activity")} ({props.activities.length})
              </span>
              <span className="text-[10px] text-[#6e7275]">
                {t(`修改自动进 ${isMacOS() ? "⌘Z" : "Ctrl+Z"} 撤销栈`, `Edits push to ${isMacOS() ? "⌘Z" : "Ctrl+Z"} undo`)}
              </span>
            </div>

            {props.activities.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-2xl border border-dashed border-white/[0.08] p-5 text-center text-xs leading-relaxed text-[#6e7275]">
                {t(
                  "尚无外部 Agent 调用记录。把左侧提示词发给本地 AI 后，每次读取备注、拉取截图与改片修改均在此实时留痕。",
                  "No external agent calls yet. Paste the prompt on the left into your AI agent — every note lookup, frame render, and patch will appear here live.",
                )}
              </div>
            ) : (
              <div className="max-h-[380px] space-y-2 overflow-y-auto pr-1">
                {props.activities.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-2.5 text-[11px] ${
                      item.ok
                        ? "border-white/[0.06] bg-[#1e1f20]"
                        : "border-[#f28b82]/30 bg-[#311817]/40"
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <span className={item.ok ? "font-medium text-[#e3e3e3]" : "font-medium text-[#f28b82]"}>
                        {item.command}
                      </span>
                      <span className="text-[#6e7275]">{item.timestamp}</span>
                    </div>
                    <div className="mt-1 text-[#9aa0a6]">{item.summary}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
