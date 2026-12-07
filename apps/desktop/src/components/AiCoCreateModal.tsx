import { useState } from "react";
import type { MappieProject } from "@mappie/schema";
import { CheckCircle2, Copy, Sparkles, Upload, Wrench, X, AlertTriangle } from "lucide-react";
import {
  AI_CO_CREATE_PROMPT_TEMPLATE,
  diagnoseAndRepairProjectJson,
  type AiRepairResult,
} from "../editor/ai-project-repair";
import { useI18n } from "../i18n";

interface AiCoCreateModalProps {
  onLoadProject: (project: MappieProject) => void;
  onClose: () => void;
}

const SAMPLE_BROKEN_AI_JSON = `好的！这是为你生成的《赤壁之战》初稿 JSON：
\`\`\`json
{
  "meta": { "title": "赤壁之战（AI 初稿示例）" },
  "factions": {
    "wei": { "name": "曹魏南下军", "fill": "8a7f68" },
    "sunliu": { "name": "孙刘联军", "fill": "3f9a8c" }
  },
  "places": [
    { "id": "chibi", "name": "赤壁", "lon": 113.9, "lat": 29.85, "tier": "battle" },
    { "id": "jiangling", "name": "江陵", "lon": 112.19, "lat": 30.35, "tier": "major" },
    { "id": "xiakou", "name": "夏口", "lon": 114.27, "lat": 30.58, "tier": "major" }
  ],
  "routes": [
    {
      "id": "r_cao",
      "kind": "attack",
      "faction": "wei",
      "waypoints": [[112.19, 30.35], [113.2, 30.05], [113.9, 29.85]],
      "widthPx": 5
    }
  ],
  "scenes": [
    {
      "title": "曹军沿江东下",
      "yearLabel": "208",
      "dateLabel": "建安十三年冬",
      "voice": {
        "durationSec": 10,
        "narration": "建安十三年冬，曹操统率大军自江陵沿江东下，与孙刘联军隔江对峙于赤壁。",
        "captions": [{ "text": "建安十三年冬，曹操统率大军自江陵沿江东下", "start": 0.2, "end": 9.2 }]
      },
      "camera": [
        { "at": { "pct": 0 }, "center": [113.2, 30.2], "widthKm": 1400, "pitchDeg": 0, "bearingDeg": 0, "ease": "easeInOutCubic" },
        { "at": { "pct": 1 }, "center": [113.9, 29.85], "widthKm": 850, "pitchDeg": 12, "bearingDeg": 0, "ease": "easeInOutCubic" }
      ],
      "routeEvents": [{ "routeId": "r_cao", "from": { "pct": 0.1 }, "to": { "pct": 0.85 } }],
      "visiblePlaces": ["jiangling", "chibi", "xiakou"]
    }
  ]
}
\`\`\``;

export function AiCoCreateModal(props: AiCoCreateModalProps) {
  const { t } = useI18n();
  const [tab, setTab] = useState<"repair" | "prompt">("repair");
  const [rawInput, setRawInput] = useState("");
  const [result, setResult] = useState<AiRepairResult | null>(null);
  const [copied, setCopied] = useState(false);

  const handleDiagnose = (textOverride?: string) => {
    const src = textOverride ?? rawInput;
    if (!src.trim()) return;
    setResult(diagnoseAndRepairProjectJson(src));
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(AI_CO_CREATE_PROMPT_TEMPLATE);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDropFile = async (file: File) => {
    const text = await file.text();
    setRawInput(text);
    setResult(diagnoseAndRepairProjectJson(text));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6 backdrop-blur-sm">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-white/15 bg-[#121923] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-[#e8c87a]" />
            <h2 className="text-sm font-bold text-white">
              {t("AI 协创中心 · 提示词模板 & JSON 自动修复向导", "AI Co-Create · Prompt Template & JSON Repair Wizard")}
            </h2>
            <span className="rounded bg-[#e8c87a]/15 px-2 py-0.5 font-mono text-[10px] text-[#e8c87a]">
              schema v1
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setTab("repair")}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                tab === "repair" ? "bg-[#3f9a8c] text-[#0b1218]" : "bg-white/5 text-[#cbd5e1] hover:bg-white/10"
              }`}
            >
              {t("JSON 校验与修复", "Validate & Repair JSON")}
            </button>
            <button
              onClick={() => setTab("prompt")}
              className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                tab === "prompt" ? "bg-[#3f9a8c] text-[#0b1218]" : "bg-white/5 text-[#cbd5e1] hover:bg-white/10"
              }`}
            >
              {t("AI 提示词模板", "Prompt Template")}
            </button>
            <button
              onClick={props.onClose}
              className="rounded-md p-1 text-[#94a3b8] hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {tab === "prompt" ? (
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-5">
            <div className="flex items-center justify-between text-xs text-[#cbd5e1]">
              <span>
                {t(
                  "将下方提示词发给 DeepSeek / Claude / Gemini / GPT，再把回复整段粘贴到“JSON 校验与修复”标签页即可一键生成可编辑工程。",
                  "Send this prompt to Claude / Gemini / GPT / DeepSeek, then paste the JSON reply into 'Validate & Repair JSON' to load an editable project.",
                )}
              </span>
              <button
                onClick={() => void handleCopyPrompt()}
                className="flex shrink-0 items-center gap-1.5 rounded-md bg-[#3f9a8c] px-3 py-1.5 text-xs font-semibold text-[#0b1218] hover:bg-[#4eb3a3]"
              >
                <Copy className="h-3.5 w-3.5" />
                {copied ? t("已复制提示词", "Copied") : t("一键复制提示词", "Copy Prompt")}
              </button>
            </div>
            <pre className="flex-1 overflow-auto rounded-lg border border-white/10 bg-[#0b1017] p-4 font-mono text-[11px] leading-relaxed text-[#e2e8f0]">
              {AI_CO_CREATE_PROMPT_TEMPLATE}
            </pre>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-5">
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file) void handleDropFile(file);
              }}
              className="flex flex-col gap-2"
            >
              <div className="flex items-center justify-between text-xs text-[#94a3b8]">
                <span>
                  {t(
                    "直接粘贴外部 AI 的回复（支持自动剥离 Markdown 代码块）或拖入 `.mappie.json` 文件：",
                    "Paste any AI reply (Markdown code fences are stripped automatically) or drop a `.mappie.json` file:",
                  )}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setRawInput(SAMPLE_BROKEN_AI_JSON);
                      handleDiagnose(SAMPLE_BROKEN_AI_JSON);
                    }}
                    className="rounded border border-[#e8c87a]/40 bg-[#e8c87a]/10 px-2.5 py-1 text-[11px] text-[#e8c87a] hover:bg-[#e8c87a]/20"
                  >
                    {t("填入《赤壁之战》AI 残缺示例", "Load Broken Sample")}
                  </button>
                  <label className="flex cursor-pointer items-center gap-1 rounded border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] text-[#cbd5e1] hover:bg-white/10">
                    <Upload className="h-3 w-3" /> 选择文件
                    <input
                      type="file"
                      accept=".json,.mappie.json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleDropFile(f);
                      }}
                    />
                  </label>
                </div>
              </div>
              <textarea
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                rows={9}
                placeholder='在此粘贴 AI 生成的 JSON，或拖放 .mappie.json 文件...'
                className="w-full rounded-lg border border-white/15 bg-[#0b1017] p-3 font-mono text-xs text-[#e2e8f0] outline-none focus:border-[#3f9a8c]"
              />
            </div>

            <div className="flex items-center justify-between">
              <button
                onClick={() => handleDiagnose()}
                disabled={!rawInput.trim()}
                className="flex items-center gap-1.5 rounded-md bg-[#e8c87a] px-3.5 py-1.5 text-xs font-semibold text-[#0b1218] hover:bg-[#f2d68d] disabled:opacity-40"
              >
                <Wrench className="h-3.5 w-3.5" /> 诊断并自动修复
              </button>

              {result?.ok && result.project && (
                <button
                  onClick={() => {
                    props.onLoadProject(result.project!);
                    props.onClose();
                  }}
                  className="flex items-center gap-1.5 rounded-md bg-[#3f9a8c] px-4 py-1.5 text-xs font-semibold text-[#0b1218] hover:bg-[#4eb3a3]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> 立即载入到画布（{result.project.scenes.length} 场）
                </button>
              )}
            </div>

            {result && (
              <div className="rounded-lg border border-white/10 bg-[#0d131c] p-3.5 text-xs">
                <div className="mb-2 flex items-center gap-2 font-semibold">
                  {result.ok ? (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-[#4ade80]" />
                      <span className="text-[#4ade80]">校验通过！工程已修复并可安全载入</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="h-4 w-4 text-[#f87171]" />
                      <span className="text-[#f87171]">仍存在 {result.errors.length} 项结构错误</span>
                    </>
                  )}
                </div>

                {result.repairs.length > 0 && (
                  <div className="mb-2 space-y-1">
                    <div className="text-[11px] font-medium text-[#e8c87a]">自动修复项（{result.repairs.length}）：</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-[#cbd5e1]">
                      {result.repairs.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {result.errors.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-medium text-[#f87171]">需人工检查错误：</div>
                    <ul className="list-disc space-y-0.5 pl-4 font-mono text-[11px] text-[#fca5a5]">
                      {result.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
