import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  Clock,
  Copy,
  Film,
  FolderOpen,
  FolderSearch,
  Globe2,
  Layers,
  MoreHorizontal,
  Pin,
  PinOff,
  Play,
  Radio,
  Smartphone,
  GraduationCap,
  Scissors,
  Sparkles,
  Trash2,
  TrendingUp,
  Video,
} from "lucide-react";
import type { EnvironmentIssue, EnvironmentIssueId } from "../editor/environment-issues";
import type { RecentProjectEntry } from "../editor/recent-projects";
import type { SampleKey } from "../editor/types";
import { useI18n } from "../i18n";
import { revealInExplorer } from "../tauri-bridge";
import { EnvironmentNotice } from "./EnvironmentNotice";
import { GeminiSparkle } from "./GeminiSparkle";

interface ProjectHubProps {
  recentProjects: RecentProjectEntry[];
  bridgePort: number;
  contractUrl: string;
  copiedConnectPrompt: boolean;
  onCopyConnectPrompt: () => void;
  onSelectTemplate: (key: SampleKey) => void;
  onOpenRecent: (entry: RecentProjectEntry) => void;
  onTogglePinRecent: (id: string) => void;
  onRemoveRecent: (id: string) => void;
  onImportJsonFile: (rawText: string) => void;
  onOpenBridgeModal: () => void;
  getOpenNoteCount: (projectId: string) => number;
  envIssues?: EnvironmentIssue[];
  recheckingEnv?: boolean;
  onRecheckEnv?: () => Promise<void> | void;
  onOpenEnvModal?: (issueId?: EnvironmentIssueId) => void;
  onOpenRecorder?: () => void;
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
    title: ["AI 科普动效示例模板", "AI Science Example"],
    tag: ["全能有声 · DSP 音效", "Full Audio · DSP SFX"],
    desc: [
      "科技网格 + 流程图、公式、柱状图、打字机代码、快捷键、矢量图标徽章与 DSP 音效节拍。",
      "Tech grid with flow steps, formulas, bars, typewriter code, keystrokes, SVG icon badges & DSP SFX.",
    ],
    iconBg: "bg-[#3c2754]/80",
    iconColor: "text-[#d7aefb]",
    Icon: Sparkles,
  },
  {
    key: "xinhai",
    testId: "hub-template-xinhai",
    title: ["历史地图示例模板：辛亥革命", "Historical Map Example: Xinhai (39 Scenes)"],
    tag: ["历史地图套件 · 有声", "Map Kit · Voiced"],
    desc: [
      "Cycles 8K 底图 + 39 场完整人声配音与配乐：语义避让运镜、补注卡片、金色涟漪与 27 省动态疆域。",
      "Cycles 8K terrain + 39 voiced scenes & BGM: semantic framing, aside notes, golden ripples & 27 provinces.",
    ],
    iconBg: "bg-[#3a2a12]/90",
    iconColor: "text-[#fdd663]",
    Icon: Globe2,
  },
  {
    key: "data-explainer",
    testId: "hub-template-data-explainer",
    title: ["财经数据解读示例模板", "Finance & Data Example"],
    tag: ["5 场纸白 · 图表+推镜", "5 Scenes · Charts + Zoom"],
    desc: [
      "纸张纹理主题：KPI 圈画、甜甜圈成本拆解、折线拐点局部推镜、双栏对比、大字金句与 DSP 音效。",
      "Paper light theme: KPI pen circle, donut cost breakdown, focus-zoom trend line, split compare & SFX.",
    ],
    iconBg: "bg-[#3b1d18]/90",
    iconColor: "text-[#f28b82]",
    Icon: TrendingUp,
  },
  {
    key: "paper-breakdown",
    testId: "hub-template-paper-breakdown",
    title: ["论文拆解示例模板", "Paper Breakdown Example"],
    tag: ["5 场黑板 · 公式+数据表", "5 Scenes · Math + Table"],
    desc: [
      "极光黑板蓝：导读身份条、荧光笔摘要、公式局部推镜与手绘下划线、WMT 消融数据表与对比。",
      "Aurora blackboard: lower-third intro, highlighted abstract, zoomed equation, WMT table & compare.",
    ],
    iconBg: "bg-[#12303a]/90",
    iconColor: "text-[#58c4dd]",
    Icon: BookOpen,
  },
  {
    key: "vertical-knowledge",
    testId: "hub-template-vertical-knowledge",
    title: ["9:16 竖屏知识示例模板", "9:16 Vertical Knowledge Example"],
    tag: ["5 场竖屏 · 卡点音效", "5 Scenes · Rhythmic SFX"],
    desc: [
      "瑞士极简：3 秒无底框大字钩子、手绘红框波长、四次方爆发 KPI、正午/日落图标对比与总结清单。",
      "Swiss minimal portrait: kinetic hook, pen box, explosive KPI, icon compare & 3-point checklist.",
    ],
    iconBg: "bg-[#3a1215]/90",
    iconColor: "text-[#ff6b72]",
    Icon: Smartphone,
  },
  {
    key: "talking-head",
    testId: "hub-template-talking-head",
    title: ["实拍口播精剪示例模板", "Talking-Head & NG-Cut Example"],
    tag: ["5 场实拍 · 去 NG 流程", "5 Scenes · NG-Cut SOP"],
    desc: [
      "真人实拍/口播推荐工作流：三路预处理去 NG、1.15× 景别推镜藏剪口、B-Roll 盖剪口与交付质检。",
      "Recommended A-roll workflow: transcript NG removal, 1.15× jump-cut zoom, B-roll cover & QC checklist.",
    ],
    iconBg: "bg-[#1a382c]/90",
    iconColor: "text-[#81c995]",
    Icon: Scissors,
  },
  {
    key: "course-tutorial",
    testId: "hub-template-course-tutorial",
    title: ["课程教程示例模板", "Course Tutorial Example"],
    tag: ["5 场聚焦 · 放大镜+实操", "5 Scenes · Lens + Lab"],
    desc: [
      "录屏聚焦套件：代码局部推镜、光标点击、快捷键音效、表格放大镜与手绘红圈、缺失值清洗实操。",
      "Course focus kit: focus zoom, cursor clicks, keystroke SFX, table magnifier, pen circle & lab outro.",
    ],
    iconBg: "bg-[#16324a]/90",
    iconColor: "text-[#8ab4f8]",
    Icon: GraduationCap,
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
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    item: RecentProjectEntry;
    x: number;
    y: number;
  } | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 2200);
  };

  // Clamp context menu inside viewport bounds once measured
  useLayoutEffect(() => {
    if (!contextMenu) return;
    const pad = 12;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = menuRef.current?.getBoundingClientRect();
    const mw = rect?.width ?? 248;
    const mh = rect?.height ?? 280;
    const left = Math.max(pad, Math.min(contextMenu.x, vw - mw - pad));
    const top = Math.max(pad, Math.min(contextMenu.y, vh - mh - pad));
    setMenuPos({ left, top });
  }, [contextMenu]);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [contextMenu]);

  const copyProjectAgentPrompt = async (item: RecentProjectEntry) => {
    const prompt = item.filePath
      ? `请连接本地 Pie AICut（地址 http://127.0.0.1:${props.bridgePort}，接口契约 ${props.contractUrl}），先调用 project_open_file 打开工程 "${item.filePath}"，然后读取待改审片备注并协助继续剪辑「${item.title}」。`
      : `请连接本地 Pie AICut（地址 http://127.0.0.1:${props.bridgePort}，接口契约 ${props.contractUrl}），先读取当前工程上下文与审片备注，协助继续剪辑「${item.title}」。`;
    try {
      await navigator.clipboard.writeText(prompt);
      showToast(t("已复制该项目 AI 协作提示词", "Copied AI prompt for this project"));
    } catch {
      showToast(t("复制失败，请检查剪贴板权限", "Clipboard copy failed"));
    }
  };

  const copyFilePath = async (filePath: string) => {
    try {
      await navigator.clipboard.writeText(filePath);
      showToast(t("已复制工程路径", "Copied project path"));
    } catch {
      showToast(t("复制失败", "Copy failed"));
    }
  };

  const handleRevealInExplorer = async (filePath: string) => {
    try {
      const ok = await revealInExplorer(filePath);
      if (!ok) {
        await navigator.clipboard.writeText(filePath);
        showToast(t("浏览器预览态已复制路径到剪贴板", "Web preview: copied path to clipboard"));
      }
    } catch {
      showToast(t("无法定位该文件，请检查路径是否存在", "File not found on disk"));
    }
  };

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
                  {t("1 步连接你的本地 AI Agent 开始剪片", "Connect your local AI Agent in 1 step")}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#9aa0a6]">
                  <span>
                    {t(
                      "点击右侧按钮即可复制提示词到系统剪贴板，然后直接粘贴给 AI Agent 即可开始协作",
                      "Click the button on the right to copy the prompt to your clipboard, then paste it directly to your AI Agent to start collaborating",
                    )}
                  </span>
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
              title={t(
                "点击这里即可复制提示词到系统剪贴板，然后直接粘贴给 AI Agent 即可开始协作",
                "Click here to copy the prompt to your system clipboard, then paste it directly to your AI Agent to start collaborating",
              )}
              className="flex shrink-0 items-center gap-2 rounded-full bg-gradient-to-r from-[#4285F4] via-[#8E6BFF] to-[#EB6A9A] px-5 py-2.5 text-xs font-semibold text-white shadow-[0_0_20px_rgba(142,107,255,0.34)] transition hover:brightness-110"
            >
              {props.copiedConnectPrompt ? (
                <>
                  <Check className="h-4 w-4" />
                  <span>{t("已复制到剪贴板，直接粘贴给 AI Agent 即可协作", "Copied to clipboard — paste to your AI Agent")}</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  <span>{t("点击复制提示词到剪贴板 · 粘贴给 AI Agent", "Copy Prompt to Clipboard · Paste to AI Agent")}</span>
                </>
              )}
            </button>
          </div>

          {/* Blocking environment issues (e.g., missing FFmpeg) surfaced cleanly on first launch */}
          {(() => {
            const blocking = (props.envIssues ?? []).filter((item) => item.severity === "error");
            if (blocking.length === 0) return null;
            return (
              <EnvironmentNotice
                variant="inline"
                compact
                issues={blocking}
                rechecking={props.recheckingEnv}
                onRecheck={props.onRecheckEnv}
                onOpenModal={props.onOpenEnvModal}
                testId="hub-blocking-env-notice"
              />
            );
          })()}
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
            <div className="flex items-center gap-2">
              {props.onOpenRecorder && (
                <button
                  type="button"
                  data-testid="hub-open-recorder"
                  onClick={props.onOpenRecorder}
                  className="flex items-center gap-1.5 rounded-full border border-[#f28b82]/35 bg-[#2a1716] px-3 py-1 text-xs font-medium text-[#f6d6d3] transition hover:border-[#f28b82]/60 hover:bg-[#381d1b]"
                >
                  <Video className="h-3.5 w-3.5 text-[#f28b82]" />
                  {t("屏幕录制", "Record")}
                </button>
              )}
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
          </div>

          {props.recentProjects.length > 0 && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {props.recentProjects.map((item) => {
                const openNotes = props.getOpenNoteCount(item.id);
                const isMenuOpen = contextMenu?.item.id === item.id;
                return (
                  <div
                    key={item.id}
                    data-testid={`hub-recent-${item.id}`}
                    onClick={() => props.onOpenRecent(item)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setContextMenu({ item, x: e.clientX, y: e.clientY });
                    }}
                    className={`group flex cursor-pointer flex-col justify-between rounded-2xl border p-4 transition duration-150 ${
                      isMenuOpen
                        ? "border-[#a8c7fa]/60 bg-[#282a2c] ring-1 ring-[#a8c7fa]/25"
                        : "border-white/[0.06] bg-[#1e1f20] hover:border-[#a8c7fa]/35 hover:bg-[#282a2c]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          {item.pinned && (
                            <Pin
                              className="h-3.5 w-3.5 shrink-0 text-[#fdd663]"
                              aria-label={t("已置顶", "Pinned")}
                            />
                          )}
                          <div className="truncate text-sm font-medium text-[#e3e3e3] group-hover:text-white">
                            {item.title}
                          </div>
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
                        type="button"
                        data-testid={`hub-recent-menu-btn-${item.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          const rect = e.currentTarget.getBoundingClientRect();
                          setContextMenu({ item, x: rect.right - 220, y: rect.bottom + 6 });
                        }}
                        title={t("更多操作（也可右键点击卡片）", "More actions (or right-click card)")}
                        className={`rounded-full p-1.5 text-[#8e918f] transition hover:bg-white/[0.08] hover:text-[#e3e3e3] ${
                          isMenuOpen ? "bg-white/[0.08] text-[#e3e3e3] opacity-100" : "opacity-0 group-hover:opacity-100"
                        }`}
                      >
                        <MoreHorizontal className="h-4 w-4" />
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

      {/* Recent Project Context Menu */}
      {contextMenu && (
        <div
          ref={menuRef}
          role="menu"
          data-testid="hub-recent-context-menu"
          style={{ left: menuPos.left, top: menuPos.top }}
          onContextMenu={(e) => e.preventDefault()}
          className="fixed z-50 w-60 overflow-hidden rounded-2xl border border-white/[0.1] bg-[#1e1f20]/95 p-1.5 text-[13px] text-[#e3e3e3] shadow-[0_18px_48px_rgba(0,0,0,0.58)] backdrop-blur-xl"
        >
          {/* Context header */}
          <div className="mb-1 flex items-center justify-between gap-2 border-b border-white/[0.06] px-2.5 py-2">
            <span className="truncate text-xs font-semibold text-[#f1f3f4]">{contextMenu.item.title}</span>
            <span className="shrink-0 rounded-full bg-[#131314] px-2 py-0.5 text-[10px] text-[#9aa0a6]">
              {contextMenu.item.pointerKind === "file"
                ? t("本地工程", "Local")
                : contextMenu.item.pointerKind === "sample"
                  ? t("官方模板", "Template")
                  : t("临时会话", "Session")}
            </span>
          </div>

          {/* Group 1: Open & Pin */}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = contextMenu.item;
              setContextMenu(null);
              props.onOpenRecent(target);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left font-medium text-[#c2e7ff] transition hover:bg-[#004a77]/45"
          >
            <Play className="h-4 w-4 shrink-0 text-[#a8c7fa]" />
            <span>{t("打开审片", "Open in Studio")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = contextMenu.item.id;
              const wasPinned = Boolean(contextMenu.item.pinned);
              setContextMenu(null);
              props.onTogglePinRecent(id);
              showToast(
                wasPinned
                  ? t("已取消置顶", "Unpinned project")
                  : t("已置顶到最近项目首位", "Pinned to top"),
              );
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[#e3e3e3] transition hover:bg-white/[0.08]"
          >
            {contextMenu.item.pinned ? (
              <>
                <PinOff className="h-4 w-4 shrink-0 text-[#fdd663]" />
                <span>{t("取消置顶", "Unpin Project")}</span>
              </>
            ) : (
              <>
                <Pin className="h-4 w-4 shrink-0 text-[#9aa0a6]" />
                <span>{t("置顶项目", "Pin to Top")}</span>
              </>
            )}
          </button>

          {/* Group 2: AI Collaboration & File Location */}
          <div className="my-1 border-t border-white/[0.06]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const target = contextMenu.item;
              setContextMenu(null);
              void copyProjectAgentPrompt(target);
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[#e3e3e3] transition hover:bg-white/[0.08]"
          >
            <Sparkles className="h-4 w-4 shrink-0 text-[#a8c7fa]" />
            <span>{t("复制 AI 协作提示词", "Copy AI Agent Prompt")}</span>
          </button>

          {contextMenu.item.filePath && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const fp = contextMenu.item.filePath!;
                  setContextMenu(null);
                  void handleRevealInExplorer(fp);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[#e3e3e3] transition hover:bg-white/[0.08]"
              >
                <FolderSearch className="h-4 w-4 shrink-0 text-[#9aa0a6]" />
                <span>{t("在资源管理器中显示", "Reveal in Explorer")}</span>
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const fp = contextMenu.item.filePath!;
                  setContextMenu(null);
                  void copyFilePath(fp);
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[#e3e3e3] transition hover:bg-white/[0.08]"
              >
                <Copy className="h-4 w-4 shrink-0 text-[#9aa0a6]" />
                <span>{t("复制工程路径", "Copy File Path")}</span>
              </button>
            </>
          )}

          {/* Group 3: Remove bookmark (non-destructive) */}
          <div className="my-1 border-t border-white/[0.06]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const id = contextMenu.item.id;
              setContextMenu(null);
              props.onRemoveRecent(id);
            }}
            className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[#f28b82] transition hover:bg-[#311817]"
          >
            <span className="flex items-center gap-2.5">
              <Trash2 className="h-4 w-4 shrink-0" />
              <span>{t("从最近列表移除", "Remove from Recents")}</span>
            </span>
          </button>
        </div>
      )}

      {/* Lightweight Action Feedback Toast */}
      {toastMsg && (
        <div className="pointer-events-none fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full border border-white/[0.1] bg-[#1e1f20]/95 px-4 py-2 text-xs font-medium text-[#e3e3e3] shadow-2xl backdrop-blur-md">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
