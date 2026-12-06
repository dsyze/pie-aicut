import { useState } from "react";
import { Activity, Check, Copy, Radio, Terminal, X } from "lucide-react";
import type { BridgeActivityEntry } from "../editor/agent-bridge";
import type { BridgeInfo } from "../tauri-bridge";

interface AgentBridgeModalProps {
  bridgeInfo: BridgeInfo;
  activities: BridgeActivityEntry[];
  onClose: () => void;
}

export function AgentBridgeModal(props: AgentBridgeModalProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        "mappie-studio": {
          url: props.bridgeInfo.mcpUrl,
        },
      },
    },
    null,
    2,
  );

  const agentPrompt = `请连接正在运行的 MapPie Studio 本地接口：
- MCP 服务地址：${props.bridgeInfo.mcpUrl}
- 或 REST 接口基址：${props.bridgeInfo.url}

请按以下步骤自主处理审片意见：
1. 调用 review_list_notes（GET ${props.bridgeInfo.url}/api/review/notes?status=open）读取全部待改备注；
2. 对带时间戳与画布框选的备注，调用 render_frame_at（GET ${props.bridgeInfo.url}/api/frame?t=...&noteId=...&format=png）直接查看实时画面；
3. 调用 project_get_context 检查对应场次配置，并通过 project_apply_patch（POST ${props.bridgeInfo.url}/api/project/patch）写入最小修改；
4. 再次调用 render_frame_at 或 qc_check 确认画面无碰撞，然后调用 review_mark_resolved 标绿待我验收。`;

  const curlSnippet = `curl -s "${props.bridgeInfo.url}/api/health"
curl -s "${props.bridgeInfo.url}/api/review/notes?status=open"
curl -s "${props.bridgeInfo.url}/api/frame?t=10&format=png" -o frame.png`;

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
      <div
        data-testid="agent-bridge-modal"
        className="flex max-h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#121923] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Radio className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">本地 Agent 直连网桥 & 内置 MCP Server</h2>
            <span className="rounded bg-emerald-500/20 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
              在线 · {props.bridgeInfo.url}
            </span>
          </div>
          <button
            onClick={props.onClose}
            className="rounded-md p-1 text-[#94a3b8] hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid flex-1 grid-cols-12 gap-4 overflow-y-auto p-5">
          {/* Left: Connection Cards */}
          <div className="col-span-7 flex flex-col gap-3">
            <div className="rounded-lg border border-emerald-500/25 bg-[#0d141c] p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-300">端口直连与自动发现信息</span>
                <span className="font-mono text-[10px] text-[#94a3b8]">127.0.0.1 Loopback Only</span>
              </div>
              <div className="mt-2 space-y-1 font-mono text-[11px] text-[#cbd5e1]">
                <div>MCP Endpoint : <span className="text-[#e8c87a]">{props.bridgeInfo.mcpUrl}</span></div>
                <div>REST API     : <span className="text-[#86d0c2]">{props.bridgeInfo.url}/api/*</span></div>
                <div>Discovery    : <span className="text-[#94a3b8]">{props.bridgeInfo.discoveryPath}</span></div>
              </div>
            </div>

            <div className="rounded-lg border border-white/10 bg-[#0d131c] p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-semibold text-[#e8c87a]">1. MCP 客户端配置（Claude Code / Cursor / Antigravity）</span>
                <button
                  onClick={() => void copyText("mcp", mcpSnippet)}
                  className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[11px] text-[#cbd5e1] hover:bg-white/15"
                >
                  {copiedId === "mcp" ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                  {copiedId === "mcp" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="overflow-auto rounded bg-[#090d14] p-2.5 font-mono text-[11px] text-[#e2e8f0]">
                {mcpSnippet}
              </pre>
            </div>

            <div className="rounded-lg border border-white/10 bg-[#0d131c] p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-semibold text-[#e8c87a]">2. 一句话指派 AI 自动改片</span>
                <button
                  onClick={() => void copyText("prompt", agentPrompt)}
                  className="flex items-center gap-1 rounded bg-[#3f9a8c] px-2.5 py-0.5 text-[11px] font-semibold text-[#0b1218] hover:bg-[#4eb3a3]"
                >
                  {copiedId === "prompt" ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                  {copiedId === "prompt" ? "已复制" : "复制指令"}
                </button>
              </div>
              <pre className="max-h-36 overflow-auto rounded bg-[#090d14] p-2.5 font-mono text-[10px] leading-relaxed text-[#cbd5e1] whitespace-pre-wrap">
                {agentPrompt}
              </pre>
            </div>

            <div className="rounded-lg border border-white/10 bg-[#0d131c] p-3">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="flex items-center gap-1 font-semibold text-[#86d0c2]">
                  <Terminal className="h-3.5 w-3.5" /> 3. REST / curl 快速测试
                </span>
                <button
                  onClick={() => void copyText("curl", curlSnippet)}
                  className="flex items-center gap-1 rounded bg-white/10 px-2 py-0.5 text-[11px] text-[#cbd5e1] hover:bg-white/15"
                >
                  {copiedId === "curl" ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                  {copiedId === "curl" ? "已复制" : "复制"}
                </button>
              </div>
              <pre className="overflow-auto rounded bg-[#090d14] p-2.5 font-mono text-[10px] text-[#94a3b8]">
                {curlSnippet}
              </pre>
            </div>
          </div>

          {/* Right: Live AI Call Log */}
          <div className="col-span-5 flex flex-col rounded-lg border border-white/10 bg-[#0d131c] p-3.5">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-bold text-[#e8c87a]">
                <Activity className="h-3.5 w-3.5" /> 实时 AI 通信日志 ({props.activities.length})
              </span>
              <span className="text-[10px] text-[#64748b]">修改自动进 Ctrl+Z 撤销栈</span>
            </div>

            {props.activities.length === 0 ? (
              <div className="flex flex-1 items-center justify-center rounded border border-dashed border-white/10 p-4 text-center text-xs leading-relaxed text-[#64748b]">
                尚无外部 Agent 调用记录。
                <br />
                连接后每次读写备注、拉取帧截图与改片修改均在此实时留痕。
              </div>
            ) : (
              <div className="max-h-[460px] space-y-2 overflow-y-auto pr-1">
                {props.activities.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded border p-2 text-[11px] ${
                      item.ok
                        ? "border-emerald-500/20 bg-[#090d14]"
                        : "border-red-500/30 bg-red-950/20"
                    }`}
                  >
                    <div className="flex items-center justify-between font-mono text-[10px]">
                      <span className={item.ok ? "font-bold text-[#86d0c2]" : "font-bold text-red-300"}>
                        {item.command}
                      </span>
                      <span className="text-[#64748b]">{item.timestamp}</span>
                    </div>
                    <div className="mt-1 text-[#cbd5e1]">{item.summary}</div>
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
