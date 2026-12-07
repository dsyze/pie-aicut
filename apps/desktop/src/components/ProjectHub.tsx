import { useRef } from "react";
import {
  BookOpen,
  Check,
  Clapperboard,
  Clock,
  Copy,
  Film,
  FolderOpen,
  Globe2,
  Layers,
  Map,
  Radio,
  Smartphone,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
import type { RecentProjectEntry } from "../editor/recent-projects";
import type { SampleKey } from "../editor/types";
import { useI18n } from "../i18n";
import { GeminiSparkle } from "./GeminiSparkle";

interface ProjectHubProps {
  recentProjects: RecentProjectEntry[];
  bridgePort: number;
  contractUrl: string;
  copiedConnectPrompt: boolean;
  onCopyConnectPrompt: () => void;
  onSelectTemplate: (key: SampleKey) => void;
  onOpenRecent: (entry: RecentProjectEntry) => void;
  onRemoveRecent: (id: string) => void;
  onImportJsonFile: (rawText: string) => void;
  onOpenBridgeModal: () => void;
  getOpenNoteCount: (projectId: string) => number;
}

const TEMPLATES: Array<{
  key: SampleKey;
  testId: string;
  title: [string, string];
  tag: [string, string];
  desc: [string, string];
  iconBg: string;
  iconColor: string;
  Icon: typeof Layers;
}> = [
  {
    key: "blank-studio",
    testId: "hub-template-blank-studio",
    title: ["空白视频画布", "Blank Video Canvas"],
    tag: ["秒开 · 无地图", "Instant · No Map"],
    desc: [
      "纯暗色画布，零瓦片加载，直接交给 AI 通过端口推入脚本、动效或实拍。",
      "Clean dark canvas with zero map-tile overhead, ready for AI agents to push scripts, motion graphics, or footage.",
    ],
    iconBg: "bg-[#004a77]/70",
    iconColor: "text-[#a8c7fa]",
    Icon: Layers,
  },
  {
    key: "ai-science",
    testId: "hub-template-ai-science",
    title: ["AI 科普动效模板", "AI Science Explainer"],
    tag: ["秒开 · 无地图", "Instant · No Map"],
    desc: [
      "纯科技网格画布，内置流程图、公式高亮、柱状图、代码卡片与转场特效。",
      "Tech-grid canvas featuring flow steps, formula callouts, metric bars, typewriter code cards, and transitions.",
    ],
    iconBg: "bg-[#3c2754]/80",
    iconColor: "text-[#d7aefb]",
    Icon: Sparkles,
  },
  {
    key: "starter",
    testId: "hub-template-map-starter",
    title: ["历史地图基础模板", "Historical Map Starter"],
    tag: ["4K WebGPU 地形", "4K WebGPU Terrain"],
    desc: [
      "真实 Terrarium 卫星高程、实时 3D 山体阴影与镜头运镜起步模板。",
      "Real Terrarium DEM elevation, live 3D hillshade & soft shadows, and smooth camera push starter.",
    ],
    iconBg: "bg-[#133226]/90",
    iconColor: "text-[#81c995]",
    Icon: Map,
  },
  {
    key: "xinhai",
    testId: "hub-template-xinhai",
    title: ["《辛亥革命》39 场", "Xinhai Revolution (39 Scenes)"],
    tag: ["完整基准工程", "Full Benchmark"],
    desc: [
      "27 省动态疆域扩散、29 条行军路线与 7 张历史老照片画中画示例。",
      "27-province territory ripples, 29 animated routes, and 7 archival photo PiP cards.",
    ],
    iconBg: "bg-[#3a2a12]/90",
    iconColor: "text-[#fdd663]",
    Icon: Globe2,
  },
  {
    key: "history-documentary",
    testId: "hub-template-history-documentary",
    title: ["历史纪录片", "History Documentary"],
    tag: ["官方预设 · 暗金", "Official · Noir Gold"],
    desc: [
      "章节过场、地点身份条、事件时间轴与引文高亮，水墨转场 + 2.35:1 遮幅。",
      "Chapter slate, location lower-third, timeline axis, pull quote, ink-wash transition & 2.35:1 letterbox.",
    ],
    iconBg: "bg-[#2b2214]/90",
    iconColor: "text-[#c9a45c]",
    Icon: Clapperboard,
  },
  {
    key: "data-explainer",
    testId: "hub-template-data-explainer",
    title: ["财经数据解读", "Finance & Data Explainer"],
    tag: ["官方预设 · 纸白", "Official · Paper Light"],
    desc: [
      "编辑室纸白主题：KPI 大数字、带标注折线趋势与双栏对比。",
      "Editorial paper light theme: rolling KPI counters, annotated trend line chart, and split comparison.",
    ],
    iconBg: "bg-[#3b1d18]/90",
    iconColor: "text-[#f28b82]",
    Icon: TrendingUp,
  },
  {
    key: "paper-breakdown",
    testId: "hub-template-paper-breakdown",
    title: ["论文拆解", "Paper Breakdown"],
    tag: ["官方预设 · 黑板", "Official · Blackboard"],
    desc: [
      "黑板学术蓝：摘要荧光笔精读、公式拆解与方法对比，极光背景。",
      "Blackboard academic blue: highlighter abstract reading, formula callout, comparison & aurora backdrop.",
    ],
    iconBg: "bg-[#12303a]/90",
    iconColor: "text-[#58c4dd]",
    Icon: BookOpen,
  },
  {
    key: "vertical-knowledge",
    testId: "hub-template-vertical-knowledge",
    title: ["9:16 竖屏知识", "9:16 Vertical Shorts"],
    tag: ["官方预设 · 竖屏", "Official · Portrait"],
    desc: [
      "瑞士极简：3 秒钩子、大数字与竖向对比，已避让短视频安全区。",
      "Swiss minimal portrait: 3-second hook, hero KPI, vertical split comparison & mobile safe-zone fit.",
    ],
    iconBg: "bg-[#3a1215]/90",
    iconColor: "text-[#ff6b72]",
    Icon: Smartphone,
  },
];

function formatDuration(sec: number, isEn: boolean): string {
  const m = Math.floor(sec / 60);
  const s = Math.round(sec % 60);
  if (m <= 0) return `${s}s`;
  return isEn ? `${m}m ${String(s).padStart(2, "0")}s` : `${m}分${String(s).padStart(2, "0")}秒`;
}

function formatRelativeTime(iso: string, isEn: boolean): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return isEn ? "Just now" : "刚刚";
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return isEn ? `${mins}m ago` : `${mins} 分钟前`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return isEn ? `${hrs}h ago` : `${hrs} 小时前`;
  }
  const days = Math.floor(diffSec / 86400);
  return isEn ? `${days}d ago` : `${days} 天前`;
}

export function ProjectHub(props: ProjectHubProps) {
  const { isEn, t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  return (
    <div
      data-testid="project-hub"
      className="flex flex-1 flex-col overflow-y-auto bg-[#131314] px-6 py-10 text-[#e3e3e3]"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,.mappie.json,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void f.text().then(props.onImportJsonFile);
          e.target.value = "";
        }}
      />

      <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-10 py-4">
        {/* Gemini-style Greeting Hero */}
        <section className="space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-[#1e1f20] px-3.5 py-1.5 text-xs text-[#9aa0a6]">
            <GeminiSparkle className="h-4 w-4" />
            <span>{t("AI 驱动视频审片台", "Agent-Native WebGPU Video Studio")}</span>
            <span className="text-[#5f6368]">·</span>
            <button
              onClick={props.onOpenBridgeModal}
              className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#c4c7c5] hover:text-[#e3e3e3]"
            >
              <Radio className="h-3 w-3 text-[#8e918f]" />
              {t(`本地端口 :${props.bridgePort}`, `Local Port :${props.bridgePort}`)}
            </button>
          </div>

          <h1 className="text-4xl font-semibold tracking-tight sm:text-[44px] sm:leading-[1.15]">
            <span className="gemini-gradient-text">
              {t("你好，准备剪点什么？", "What are we cutting today?")}
            </span>
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-[#9aa0a6]">
            {t(
              "视频工程与音视频素材由你或 AI Agent 在各自工作目录独立管理，Pie AICut 只按路径直读渲染、绝不拷贝囤积媒体。",
              "Projects and media stay inside your own (or your AI agent's) working directory. Pie AICut reads directly by path for 60fps WebGPU review and never copies or hoards media.",
            )}
          </p>

          {/* Primary Hero CTA: Copy Prompt to Local AI Agent */}
          <div
            data-testid="hub-hero-connect-bar"
            className="mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#8E6BFF]/30 bg-gradient-to-r from-[#1a1f2e] via-[#1e1f26] to-[#241b28] px-5 py-4 shadow-[0_8px_32px_rgba(66,133,244,0.12)]"
          >
            <div className="flex min-w-0 flex-1 items-center gap-3.5">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#131314]/80 ring-1 ring-white/[0.1]">
                <GeminiSparkle className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#f1f3f4]">
                  {t("复制提示词给本地 AI 即可开始协作", "Copy the connect prompt for your local AI Agent")}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#9aa0a6]">
                  <span>{t("自动携带当前运行端口与实时接口契约", "Includes live local port & self-describing API contract")}</span>
                  <span className="text-[#5f6368]">·</span>
                  <button
                    type="button"
                    onClick={props.onOpenBridgeModal}
                    className="truncate font-mono text-[11px] text-[#c4c7c5] underline decoration-white/20 underline-offset-2 transition hover:text-white"
                  >
                    {props.contractUrl}
                  </button>
                </div>
              </div>
            </div>

            <button
              type="button"
              data-testid="hub-copy-agent-prompt"
              onClick={props.onCopyConnectPrompt}
              className="flex shrink-0 items-center gap-2 rounded-full bg-gradient-to-r from-[#4285F4] via-[#8E6BFF] to-[#EB6A9A] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_0_20px_rgba(142,107,255,0.34)] transition hover:brightness-110"
            >
              {props.copiedConnectPrompt ? (
                <>
                  <Check className="h-4 w-4" />
                  <span>{t("已复制，发给本地 AI 即可", "Copied — paste to your AI Agent")}</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>{t("复制提示词给本地 AI 协作", "Copy AI Agent Prompt")}</span>
                </>
              )}
            </button>
          </div>
        </section>

        {/* Templates Section */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-medium tracking-wider text-[#9aa0a6] uppercase">
              {t("从模板开始", "Start from a Template")}
            </h2>
            <span className="text-xs text-[#8e918f]">
              {t("支持随时返回大厅切换项目", "Switch projects anytime from the Hub")}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
            {TEMPLATES.map(({ key, testId, title, tag, desc, iconBg, iconColor, Icon }) => (
              <button
                key={key}
                data-testid={testId}
                onClick={() => props.onSelectTemplate(key)}
                className="group flex flex-col justify-between rounded-2xl border border-white/[0.06] bg-[#1e1f20] p-4 text-left transition duration-150 hover:border-[#a8c7fa]/35 hover:bg-[#282a2c]"
              >
                <div>
                  <div className="mb-3.5 flex items-center justify-between gap-2">
                    <div className={`flex h-10 w-10 items-center justify-center rounded-full ${iconBg} ${iconColor}`}>
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="rounded-full bg-[#131314] px-2.5 py-0.5 text-[10px] font-medium text-[#c4c7c5]">
                      {t(tag[0], tag[1])}
                    </span>
                  </div>
                  <div className="text-sm font-medium text-[#e3e3e3] group-hover:text-white">
                    {t(title[0], title[1])}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#9aa0a6]">
                    {t(desc[0], desc[1])}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* Recent Projects Section (with secondary Open Local Project action) */}
        <section className="space-y-3.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-medium tracking-wider text-[#9aa0a6] uppercase">
              {t("最近项目", "Recent Projects")}
              {props.recentProjects.length > 0 ? ` (${props.recentProjects.length})` : ""}
            </h2>
            <button
              type="button"
              data-testid="hub-open-local"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-full border border-white/[0.08] bg-[#1e1f20] px-3 py-1 text-xs font-medium text-[#c4c7c5] transition hover:border-white/[0.16] hover:bg-[#282a2c] hover:text-[#e3e3e3]"
            >
              <FolderOpen className="h-3.5 w-3.5 text-[#9aa0a6]" />
              {t("打开本地项目", "Open Local Project")}
            </button>
          </div>

          {props.recentProjects.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {props.recentProjects.map((item) => {
                const openNotes = props.getOpenNoteCount(item.id);
                return (
                  <div
                    key={item.id}
                    data-testid={`hub-recent-${item.id}`}
                    onClick={() => props.onOpenRecent(item)}
                    className="group flex cursor-pointer flex-col justify-between rounded-2xl border border-white/[0.06] bg-[#1e1f20] p-4 transition duration-150 hover:border-[#a8c7fa]/35 hover:bg-[#282a2c]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-[#e3e3e3] group-hover:text-white">
                          {item.title}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-[#9aa0a6]">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#131314] px-2 py-0.5 text-[10px] text-[#c4c7c5]">
                            {item.mapEnabled ? t("地图工程", "Map Project") : t("纯画布", "Canvas")}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Film className="h-3 w-3" /> {t(`${item.sceneCount} 场`, `${item.sceneCount} scenes`)}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" /> {formatDuration(item.durationSec, isEn)}
                          </span>
                        </div>
                        {item.filePath && (
                          <div
                            className="mt-1.5 truncate font-mono text-[10px] text-[#6e7275]"
                            title={item.filePath}
                          >
                            {item.filePath}
                          </div>
                        )}
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onRemoveRecent(item.id);
                        }}
                        title={t("从最近列表移除", "Remove from recents")}
                        className="rounded-full p-1.5 text-[#8e918f] opacity-0 transition hover:bg-[#311817] hover:text-[#f28b82] group-hover:opacity-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="mt-3.5 flex items-center justify-between border-t border-white/[0.06] pt-2.5 text-[11px]">
                      <span className="text-[#8e918f]">{formatRelativeTime(item.updatedAt, isEn)}</span>
                      {openNotes > 0 ? (
                        <span className="rounded-full bg-[#2b220d] px-2 py-0.5 font-medium text-[#fdd663]">
                          {t(`待改 ${openNotes} 条`, `${openNotes} open`)}
                        </span>
                      ) : (
                        <span className="text-[#a8c7fa]">{t("继续审片 →", "Continue review →")}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
