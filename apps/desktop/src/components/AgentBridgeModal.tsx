import { useState } from "react";
import { Activity, Check, Copy, FileText, Radio, X } from "lucide-react";
import type { BridgeActivityEntry } from "../editor/agent-bridge";
import type { BridgeInfo } from "../tauri-bridge";
import { GeminiSparkle } from "./GeminiSparkle";

interface AgentBridgeModalProps {
  bridgeInfo: BridgeInfo;
  activities: BridgeActivityEntry[];
  onClose: () => void;
}

const CAPABILITY_TAGS = [
  "读待改备注",
  "带红框实时帧渲染",
  "分镜联系表",
  "原子改片 (Ctrl+Z)",
  "标绿待验",
  "多音字/碰撞质检",
];

export function AgentBridgeModal(props: AgentBridgeModalProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1600);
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
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <GeminiSparkle className="h-4 w-4" />
            <h2 className="text-sm font-semibold text-[#e3e3e3]">本地 AI 端口 & 接口契约</h2>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0f291e] px-2.5 py-0.5 font-mono text-[10px] font-medium text-[#81c995]">
              <Radio className="h-2.5 w-2.5" />
              在线 · {props.bridgeInfo.url}
            </span>
          </div>
          <button
            onClick={props.onClose}
            className="rounded-full p-1.5 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-12 gap-4 overflow-y-auto p-6">
          {/* Left: Runtime Environment + Fixed Contract Locations */}
          <div className="col-span-6 flex flex-col gap-3.5">
            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[#81c995]">运行环境与本地端口</span>
                <span className="font-mono text-[10px] text-[#8e918f]">127.0.0.1 Loopback</span>
              </div>
              <div className="mt-3 space-y-2 font-mono text-[11px] text-[#c4c7c5]">
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[#8e918f]">REST API</span>
                  <span className="truncate text-[#a8c7fa]">{props.bridgeInfo.url}/api/*</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[#8e918f]">MCP 地址</span>
                  <span className="truncate text-[#d7aefb]">{props.bridgeInfo.mcpUrl}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[#8e918f]">发现文件</span>
                  <span className="truncate text-[#c4c7c5]" title={props.bridgeInfo.discoveryPath}>
                    {props.bridgeInfo.discoveryPath}
                  </span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#a8c7fa]/20 bg-[#131314] p-4 text-xs">
              <div className="flex items-center gap-1.5 font-medium text-[#a8c7fa]">
                <FileText className="h-3.5 w-3.5" />
                <span>固定接口契约文档（AI 直接读取）</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#9aa0a6]">
                无需来回复制备注。AI 读取以下固定契约与 <code className="text-[#e3e3e3]">bridge.json</code> 即可自主查看待改备注、拉取实时画面、打补丁改片并标绿待验。
              </p>

              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#1e1f20] px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[10px] text-[#8e918f]">本机固定路径</div>
                    <div
                      className="truncate font-mono text-[11px] text-[#e3e3e3]"
                      title={props.bridgeInfo.contractPath}
                    >
                      {props.bridgeInfo.contractPath}
                    </div>
                  </div>
                  <button
                    onClick={() => void copyText("path", props.bridgeInfo.contractPath)}
                    title="复制契约文件路径"
                    className="shrink-0 rounded-full p-1.5 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                  >
                    {copiedId === "path" ? <Check className="h-3.5 w-3.5 text-[#81c995]" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#1e1f20] px-3 py-2">
                  <div className="min-w-0">
                    <div className="text-[10px] text-[#8e918f]">HTTP 契约端点 (Markdown)</div>
                    <div
                      className="truncate font-mono text-[11px] text-[#a8c7fa]"
                      title={props.bridgeInfo.contractUrl}
                    >
                      GET {props.bridgeInfo.contractUrl}
                    </div>
                  </div>
                  <button
                    onClick={() => void copyText("url", props.bridgeInfo.contractUrl)}
                    title="复制契约接口 URL"
                    className="shrink-0 rounded-full p-1.5 text-[#9aa0a6] transition hover:bg-[#282a2c] hover:text-[#e3e3e3]"
                  >
                    {copiedId === "url" ? <Check className="h-3.5 w-3.5 text-[#81c995]" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.06] bg-[#131314] p-4 text-xs">
              <div className="mb-2.5 text-[11px] font-medium text-[#c4c7c5]">端口开放能力</div>
              <div className="flex flex-wrap gap-1.5">
                {CAPABILITY_TAGS.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-[#282a2c] px-2.5 py-1 text-[10px] text-[#e3e3e3]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Right: Live AI Call Log */}
          <div className="col-span-6 flex flex-col rounded-2xl border border-white/[0.06] bg-[#131314] p-4">
            <div className="mb-3 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#e3e3e3]">
                <Activity className="h-3.5 w-3.5 text-[#a8c7fa]" /> 实时 AI 通信日志 ({props.activities.length})
              </span>
              <span className="text-[10px] text-[#8e918f]">修改自动进 Ctrl+Z 撤销栈</span>
            </div>

            {props.activities.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded-2xl border border-dashed border-white/[0.08] p-5 text-center text-xs leading-relaxed text-[#8e918f]">
                尚无外部 Agent 调用记录。
                <br />
                AI 连接本地端口后，每次读取备注、拉取截图与改片修改都会实时记录于此。
              </div>
            ) : (
              <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
                {props.activities.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-2.5 text-[11px] ${
                      item.ok
                        ? "border-white/[0.06] bg-[#1e1f20]"
                        : "border-[#f28b82]/30 bg-[#311817]/50"
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <span className={item.ok ? "font-semibold text-[#a8c7fa]" : "font-semibold text-[#f28b82]"}>
                        {item.command}
                      </span>
                      <span className="text-[#8e918f]">{item.timestamp}</span>
                    </div>
                    <div className="mt-1 text-[#c4c7c5]">{item.summary}</div>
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
