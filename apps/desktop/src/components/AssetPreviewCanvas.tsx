import { useEffect, useRef, useState } from "react";
import { resolveAssetStoreUrl } from "../editor/font-loader";
import { useI18n } from "../i18n";
import {
  applyFocusEffectsInPlace,
  applyMotionTransitionInPlace,
  FRAME_BEAT_EFFECT_IDS,
  isMotionTransition,
  renderFlashes,
  drawFramedMediaSource,
  drawVectorIcon,
  evaluateMediaMotion,
  renderBackgroundEffects,
  renderMotionGraphicsLayer,
  renderPostEffects,
  renderSceneTransitionOverlay,
  type ActiveMotionCard,
  type WaterGeoPack,
} from "@mappie/engine";
import {
  createProjectFromTemplate,
  resolveThemeTokens,
  type AssetRecord,
  type MappieProject,
  type MediaContinuousKind,
  type MediaMask,
  type MediaTransitionKind,
  type MotionCardItem,
  type TemplateLocale,
  type ThemeTokens,
} from "@mappie/schema";

let cachedAsiaWaterPack: WaterGeoPack | null = null;
let asiaWaterPackPromise: Promise<WaterGeoPack | null> | null = null;

function ensureAsiaWaterPack(): Promise<WaterGeoPack | null> {
  if (cachedAsiaWaterPack) return Promise.resolve(cachedAsiaWaterPack);
  if (!asiaWaterPackPromise) {
    asiaWaterPackPromise = fetch("/geodata/asia-water.json")
      .then((r) => (r.ok ? (r.json() as Promise<WaterGeoPack>) : null))
      .then((data) => {
        cachedAsiaWaterPack = data;
        return data;
      })
      .catch(() => null);
  }
  return asiaWaterPackPromise;
}

interface AssetPreviewCanvasProps {
  asset: AssetRecord;
  params?: Record<string, unknown>;
  playing?: boolean;
  /** Render immediately on mount instead of waiting for IntersectionObserver (for above-the-fold cards). */
  eager?: boolean;
  /** Manual progress override in [0, 1] (used when scrubbing inside the preview modal). */
  progressOverride?: number | null;
  /** Optional callback receiving live playback progress in [0, 1] while `playing` is true. */
  onProgressChange?: (progress: number) => void;
  /** Optional Before/After split position in [0, 1] for effect assets. */
  splitCompare?: number | null;
  width?: number;
  height?: number;
  className?: string;
}

function getDefaultParams(asset: AssetRecord): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (asset.paramsSchema) {
    for (const [k, def] of Object.entries(asset.paramsSchema)) {
      out[k] = def.default;
    }
  }
  return out;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

/** Stylized cinematic sample scene used as clean input for transition & post-effect previews. */
function drawSampleScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  variant: "A" | "B",
  timeSec: number,
) {
  const s = w / 640;
  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (variant === "A") {
    grad.addColorStop(0, "#101b2d");
    grad.addColorStop(0.55, "#192d47");
    grad.addColorStop(1, "#0f1722");
  } else {
    grad.addColorStop(0, "#1e1633");
    grad.addColorStop(0.55, "#2b2149");
    grad.addColorStop(1, "#121622");
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Soft cinematic glow orb
  const orbX = variant === "A" ? w * (0.28 + Math.sin(timeSec * 0.9) * 0.03) : w * 0.72;
  const orbY = h * 0.36;
  const orb = ctx.createRadialGradient(orbX, orbY, 4 * s, orbX, orbY, w * 0.42);
  if (variant === "A") {
    orb.addColorStop(0, "rgba(168, 199, 250, 0.34)");
    orb.addColorStop(0.5, "rgba(63, 154, 140, 0.14)");
    orb.addColorStop(1, "rgba(0, 0, 0, 0)");
  } else {
    orb.addColorStop(0, "rgba(215, 174, 251, 0.36)");
    orb.addColorStop(0.5, "rgba(232, 200, 122, 0.14)");
    orb.addColorStop(1, "rgba(0, 0, 0, 0)");
  }
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, w, h);

  // Stylized terrain/horizon silhouette for clear contrast under color/grain/vignette filters
  ctx.beginPath();
  ctx.moveTo(0, h);
  for (let i = 0; i <= 16; i++) {
    const px = (i / 16) * w;
    const wave =
      variant === "A"
        ? Math.sin(i * 0.65) * 28 * s + Math.cos(i * 1.2) * 14 * s
        : Math.cos(i * 0.58) * 30 * s + Math.sin(i * 1.1) * 12 * s;
    ctx.lineTo(px, h * 0.68 - wave);
  }
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fillStyle = variant === "A" ? "rgba(9, 14, 22, 0.75)" : "rgba(16, 12, 26, 0.76)";
  ctx.fill();

  // Sample editorial card badge (positioned below top-left badge zone)
  const cardW = 240 * s;
  const cardH = 84 * s;
  const cx = variant === "A" ? 36 * s : w - cardW - 36 * s;
  const cy = 64 * s;
  drawRoundedRect(ctx, cx, cy, cardW, cardH, 12 * s);
  ctx.fillStyle = "rgba(17, 22, 32, 0.76)";
  ctx.fill();
  ctx.strokeStyle = variant === "A" ? "rgba(168, 199, 250, 0.45)" : "rgba(215, 174, 251, 0.45)";
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();

  ctx.fillStyle = variant === "A" ? "#a8c7fa" : "#d7aefb";
  ctx.fillRect(cx + 16 * s, cy + 18 * s, 32 * s, 3.5 * s);
  ctx.font = `700 ${Math.round(18 * s)}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "#f1f5f9";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(variant === "A" ? "SCENE 01" : "SCENE 02", cx + 16 * s, cy + 30 * s);
  ctx.font = `500 ${Math.round(12 * s)}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "#9aa0a6";
  ctx.fillText(variant === "A" ? "开场画面 · 原始镜头" : "切入画面 · 下一场次", cx + 16 * s, cy + 56 * s);

  // Subtle bottom caption mock
  ctx.font = `600 ${Math.round(14 * s)}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "rgba(248, 250, 252, 0.9)";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  ctx.fillText(
    variant === "A" ? "Pie AICut 实时引擎预览画面" : "下一场次无缝衔接示例",
    w * 0.5,
    h - 18 * s,
  );
}

function buildSampleMotionCard(assetId: string): MotionCardItem {
  const base = {
    id: `preview-${assetId}`,
    accentColor: "#a8c7fa",
    backdropDim: 0,
    from: { pct: 0 },
    to: { pct: 1 },
  };
  const editorial = buildEditorialSampleCard(assetId);
  if (editorial) return editorial;
  if (assetId === "motion-title-hero") {
    return {
      ...base,
      template: "title-hero",
      title: "为什么需要多模态剪辑引擎？",
      subtitle: "确定性 WebGPU 渲染 · 零抖动预览",
      items: [],
      anchor: "center",
      accentColor: "#e8c87a",
    };
  }
  if (assetId === "motion-formula-callout") {
    return {
      ...base,
      template: "formula-callout",
      title: "核心缩放点积注意力公式",
      subtitle: "Vaswani et al.",
      body: "Attention(Q,K,V) = softmax(QKᵀ / √d_k) V",
      items: [
        { label: "Q · Kᵀ", detail: "相似度打分" },
        { label: "÷ √d_k", detail: "稳定方差" },
        { label: "× V", detail: "上下文聚合" },
      ],
      anchor: "center",
      accentColor: "#e8c87a",
    };
  }
  if (assetId === "motion-metric-bars") {
    return {
      ...base,
      template: "metric-bars",
      title: "GPU 并行吞吐对比（kTok/s）",
      items: [
        { label: "RNN 串行", value: 18 },
        { label: "CNN 局部", value: 52 },
        { label: "Attention 全局", value: 96, highlight: true },
      ],
      anchor: "center",
      accentColor: "#3f9a8c",
    };
  }
  if (assetId === "motion-code-card") {
    return {
      ...base,
      template: "code-card",
      title: "kernel.ts",
      body: [
        "const scores = matmul(Q, transpose(K));",
        "const scaled = mulScalar(scores, 1 / Math.sqrt(dk));",
        "return matmul(softmax(scaled), V);",
      ].join("\n"),
      items: [],
      anchor: "center",
      accentColor: "#86d0c2",
    };
  }
  return {
    ...base,
    template: "flow-steps",
    title: "实时计算流水线",
    subtitle: "分步高亮动效",
    items: [
      { label: "1. 输入", detail: "词元向量" },
      { label: "2. 投影", detail: "Q / K / V" },
      { label: "3. 权重", detail: "Softmax" },
      { label: "4. 输出", detail: "全局语义" },
    ],
    anchor: "center",
    accentColor: "#86d0c2",
  };
}

/** Representative sample content for wave-1 editorial motion components. */
function buildEditorialSampleCard(assetId: string): MotionCardItem | null {
  const base = { id: `preview-${assetId}`, title: "", backdropDim: 0, from: { pct: 0 }, to: { pct: 1 }, items: [] };
  switch (assetId) {
    case "motion-chapter-card":
      return { ...base, template: "chapter-card", kicker: "第一章 · 01", title: "风起武昌", subtitle: "一声枪响改写两千年帝制的走向", anchor: "center" };
    case "motion-lower-third":
      return { ...base, template: "lower-third", kicker: "受访者", title: "张明远 · 历史学者", subtitle: "近代史研究所 研究员", anchor: "lower-third" };
    case "motion-quote-highlight":
      return {
        ...base,
        template: "quote-highlight",
        body: "世界潮流，浩浩荡荡，顺之则昌，逆之则亡。",
        kicker: "孙中山",
        items: [{ label: "浩浩荡荡" }, { label: "顺之则昌" }],
        anchor: "center",
      };
    case "motion-kpi-counter":
      return {
        ...base,
        template: "kpi-counter",
        title: "2024 年关键指标",
        items: [
          { label: "拿铁均价", value: 32.5, unit: "元", detail: "+18.4%" },
          { label: "门店数", value: 21800, unit: "家", detail: "+6,200", highlight: true },
          { label: "毛利率", value: 61.2, unit: "%", detail: "−3.1 pct" },
        ],
        anchor: "center",
      };
    case "motion-compare-split":
      return {
        ...base,
        template: "compare-split",
        title: "RNN vs Transformer",
        columns: ["RNN", "Transformer"],
        items: [
          { label: "逐步递推", side: "left" },
          { label: "最长路径 O(n)", side: "left" },
          { label: "全序列并算", side: "right" },
          { label: "最长路径 O(1)", side: "right", highlight: true },
        ],
        anchor: "center",
      };
    case "motion-timeline-axis":
      return {
        ...base,
        template: "timeline-axis",
        title: "辛亥百日",
        items: [
          { label: "10.10", detail: "武昌首义", highlight: true },
          { label: "10.22", detail: "湘陕响应" },
          { label: "1.1", detail: "民国成立", highlight: true },
          { label: "2.12", detail: "清帝退位" },
        ],
        anchor: "center",
      };
    case "motion-line-chart":
      return {
        ...base,
        template: "line-chart",
        title: "拿铁均价走势",
        unit: "元",
        items: [
          { label: "2018", value: 26 },
          { label: "2019", value: 27.4 },
          { label: "2020", value: 27.6 },
          { label: "2021", value: 28.9 },
          { label: "2022", value: 31.2, highlight: true, detail: "原料大涨" },
          { label: "2023", value: 31.9 },
          { label: "2024", value: 32.5 },
        ],
        anchor: "center",
      };
    case "motion-callout-spotlight":
      return {
        ...base,
        template: "callout-spotlight",
        kicker: "细节放大",
        icon: "target",
        title: "核心镜头焦点区",
        subtitle: "四周自动压暗并拉出折线说明，适合实拍与软件演示",
        target: [0.33, 0.45],
        targetRadius: 0.13,
        backdropDim: 0.52,
        items: [
          { label: "焦点坐标", detail: "0.33, 0.45", highlight: true },
          { label: "追踪误差", detail: "< 1 px" },
        ],
        anchor: "center",
      };
    case "motion-bullet-list":
      return {
        ...base,
        template: "bullet-list",
        kicker: "核心结论",
        title: "Agent 原生剪辑三大优势",
        listStyle: "check",
        items: [
          { label: "零素材拷贝", detail: "直读工作目录实拍 MP4 与音频", highlight: true },
          { label: "确定性渲染", detail: "WebGPU 预览与导出完全同帧" },
          { label: "原子补丁撤销", detail: "每次改片自动进入 Ctrl+Z 栈" },
        ],
        anchor: "center",
      };
    case "motion-donut-chart":
      return {
        ...base,
        template: "donut-chart",
        kicker: "结构占比",
        title: "推理算力成本分布",
        unit: "万美元",
        items: [
          { label: "GPU 算力", value: 54, highlight: true, detail: "集群租赁" },
          { label: "高速存储", value: 22, detail: "权重缓存" },
          { label: "网络带宽", value: 15 },
          { label: "运维监控", value: 9 },
        ],
        anchor: "center",
      };
    case "motion-data-table":
      return {
        ...base,
        template: "data-table",
        kicker: "实测横评",
        title: "多渲染管线性能对比",
        columns: ["方案", "单帧耗时", "显存占用", "加速比"],
        items: [
          { label: "CPU 软解", cells: ["48.2 ms", "1.2 GB", "1.0×"] },
          { label: "WebGL 2D", cells: ["14.6 ms", "0.8 GB", "+3.3×"] },
          { label: "WebGPU 管线", cells: ["3.1 ms", "0.4 GB", "+15.5×"], highlight: true },
        ],
        anchor: "center",
      };
    case "motion-keystroke-badge":
      return {
        ...base,
        template: "keystroke-badge",
        kicker: "VS Code",
        title: "打开命令面板",
        items: [{ label: "Ctrl" }, { label: "Shift" }, { label: "P" }],
        anchor: "center",
      };
    case "motion-cursor-click":
      return {
        ...base,
        template: "cursor-click",
        points: [
          { x: 0.22, y: 0.7 },
          { x: 0.5, y: 0.42, click: true, label: "点击「运行」" },
          { x: 0.76, y: 0.62, click: true },
        ],
        anchor: "center",
      };
    case "motion-pen-annotate":
      return {
        ...base,
        template: "pen-annotate",
        penShape: "circle",
        points: [
          { x: 0.36, y: 0.38 },
          { x: 0.64, y: 0.6 },
        ],
        title: "重点！",
        anchor: "center",
      };
    case "motion-kinetic-type":
      return buildKineticTypeSample({ ...base, accentColor: "#a8c7fa" }, "word-slam");
    case "motion-kinetic-callout":
      return {
        ...base,
        template: "kinetic-callout",
        kicker: "关键拐点",
        title: "算力成本骤降 90%",
        subtitle: "专为实拍 MP4 设计的无底框高对比大字",
        anchor: "center",
      };
    default:
      return null;
  }
}

/** Representative sample for each `kinetic-type` mode (asset library preview). */
function buildKineticTypeSample(
  base: { id: string; accentColor: string; backdropDim: number; from: { pct: number }; to: { pct: number } },
  mode: string,
): MotionCardItem {
  const common = { ...base, template: "kinetic-type" as const, anchor: "center" as const };
  switch (mode) {
    case "stagger":
      return { ...common, kineticMode: "stagger", title: "让 AI 看得见画面", subtitle: "Pie AICut · 本地 WebGPU 审片", items: [{ label: "看得见" }] };
    case "swap":
      return {
        ...common,
        kineticMode: "swap",
        title: "让 AI",
        items: [{ label: "审片" }, { label: "改片" }, { label: "配音" }, { label: "导出" }],
      };
    case "hero-number":
      return { ...common, kineticMode: "hero-number", kicker: "MCP TOOLS", title: "", unit: "项", items: [{ label: "本地 MCP + REST 工具", value: 32 }] };
    case "mask":
      return { ...common, kineticMode: "mask", backdrop: "canvas", title: "PIE\nAICUT", subtitle: "镂空大字 · 结尾穿字转场", items: [] };
    default:
      return {
        ...common,
        kineticMode: "word-slam",
        backdrop: "alternate",
        title: "",
        items: [{ label: "快切" }, { label: "卡点" }, { label: "爆字", highlight: true }, { label: "发布会" }],
      };
  }
}

/** Template previews follow the UI language (set by the mounted preview components). */
let previewTemplateLocale: TemplateLocale = "zh";
const templateProjectCache = new Map<string, MappieProject | null>();
function getTemplateProject(assetId: string): MappieProject | null {
  const key = `${previewTemplateLocale}:${assetId}`;
  if (!templateProjectCache.has(key)) {
    let project: MappieProject | null = null;
    try {
      project = createProjectFromTemplate(assetId, { locale: previewTemplateLocale });
    } catch {
      project = null;
    }
    templateProjectCache.set(key, project);
  }
  return templateProjectCache.get(key) ?? null;
}

let cachedSamplePhotoCanvas: HTMLCanvasElement | null = null;
function getSamplePhotoCanvas(): HTMLCanvasElement | null {
  if (cachedSamplePhotoCanvas) return cachedSamplePhotoCanvas;
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 400;
  const g = c.getContext("2d");
  if (!g) return null;

  // Scenic studio product/landscape backdrop with crisp focal subject so pan/zoom/mask are obvious
  const bg = g.createLinearGradient(0, 0, 640, 400);
  bg.addColorStop(0, "#10233f");
  bg.addColorStop(0.55, "#1f3a60");
  bg.addColorStop(1, "#33224a");
  g.fillStyle = bg;
  g.fillRect(0, 0, 640, 400);

  // Subtle architectural grid
  g.strokeStyle = "rgba(168, 199, 250, 0.14)";
  g.lineWidth = 1;
  for (let x = 32; x < 640; x += 48) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 400);
    g.stroke();
  }
  for (let y = 32; y < 400; y += 48) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(640, y);
    g.stroke();
  }

  // Glowing horizon & focal mountain/product silhouette
  const glow = g.createRadialGradient(340, 155, 10, 340, 155, 190);
  glow.addColorStop(0, "rgba(246, 201, 69, 0.65)");
  glow.addColorStop(0.45, "rgba(168, 199, 250, 0.22)");
  glow.addColorStop(1, "rgba(168, 199, 250, 0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, 640, 400);

  // Layered silhouettes
  g.fillStyle = "#16263d";
  g.beginPath();
  g.moveTo(0, 400);
  g.lineTo(0, 275);
  g.lineTo(155, 185);
  g.lineTo(295, 255);
  g.lineTo(445, 150);
  g.lineTo(640, 240);
  g.lineTo(640, 400);
  g.closePath();
  g.fill();

  // Foreground focal lens ring & subject marker
  g.strokeStyle = "#a8c7fa";
  g.lineWidth = 4;
  g.beginPath();
  g.arc(320, 196, 62, 0, Math.PI * 2);
  g.stroke();
  g.fillStyle = "rgba(168, 199, 250, 0.22)";
  g.fill();

  g.fillStyle = "#f4efe6";
  g.font = `700 26px "Noto Sans SC", "Microsoft YaHei", sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText("MEDIA CLIP", 320, 188);
  g.font = `600 13px monospace`;
  g.fillStyle = "#a8c7fa";
  g.fillText("VIDEO / IMAGE LAYER", 320, 214);

  cachedSamplePhotoCanvas = c;
  return c;
}

let cachedSampleScrollCanvas: HTMLCanvasElement | null = null;
function getSampleScrollCanvas(): HTMLCanvasElement | null {
  if (cachedSampleScrollCanvas) return cachedSampleScrollCanvas;
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 480;
  c.height = 1040;
  const g = c.getContext("2d");
  if (!g) return null;

  g.fillStyle = "#f8fafc";
  g.fillRect(0, 0, 480, 1040);
  g.fillStyle = "#0f172a";
  g.fillRect(0, 0, 480, 74);
  g.fillStyle = "#f8fafc";
  g.font = `700 18px "Noto Sans SC", sans-serif`;
  g.textAlign = "left";
  g.textBaseline = "middle";
  g.fillText("Pie AICut · 长文档规格书", 24, 38);

  const items = [
    ["01 · 背景与目标", "零素材拷贝直读工作目录实拍与图文"],
    ["02 · 统一动效核", "出入场 + 持续运镜 + 关键词关键帧"],
    ["03 · 透明抠图支持", "PNG 沿透明轮廓自动投射柔和阴影"],
    ["04 · 长图滚屏模式", "fit='scroll-y' 全程平滑自动滚动"],
    ["05 · 局部遮罩滤镜", "圆角/圆形遮罩 + 虚化亮度独立控制"],
    ["06 · 确定性同帧", "WebGPU 预览与 FFmpeg 导出逐帧一致"],
  ];
  items.forEach(([title, desc], idx) => {
    const y = 96 + idx * 152;
    g.fillStyle = idx % 2 === 1 ? "#e0f2fe" : "#ffffff";
    g.strokeStyle = "#cbd5e1";
    g.lineWidth = 2;
    drawRoundedRect(g, 22, y, 436, 130, 12);
    g.fill();
    g.stroke();
    g.fillStyle = "#0369a1";
    g.font = `700 18px "Noto Sans SC", monospace`;
    g.fillText(title!, 40, y + 44);
    g.fillStyle = "#334155";
    g.font = `500 14px "Noto Sans SC", sans-serif`;
    g.fillText(desc!, 40, y + 84);
  });

  cachedSampleScrollCanvas = c;
  return c;
}

function drawMediaMotionPreview(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  assetId: string,
  params: Record<string, unknown>,
  progress: number,
  timeSec: number,
): boolean {
  if (
    assetId !== "motion-media-entrance" &&
    assetId !== "motion-media-camera" &&
    assetId !== "motion-media-scroll" &&
    assetId !== "motion-media-punchin"
  ) {
    return false;
  }

  ctx.fillStyle = "#131314";
  ctx.fillRect(0, 0, w, h);
  renderBackgroundEffects(
    ctx,
    w,
    h,
    [{ asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.16, spacing: 36 } }],
    timeSec,
  );

  const s = w / 640;
  const photo = getSamplePhotoCanvas();
  const scrollDoc = getSampleScrollCanvas();
  const dur = 4.0;
  const elapsed = Math.max(0, Math.min(dur, progress * dur));

  let badgeText = "";
  if (assetId === "motion-media-entrance") {
    const enterKind = (typeof params.enter === "string" ? params.enter : "pop") as MediaTransitionKind;
    const mask = (typeof params.mask === "string" ? params.mask : "rounded") as MediaMask;
    const boxW = mask === "circle" ? Math.round(h * 0.66) : Math.round(w * 0.64);
    const boxH = mask === "circle" ? boxW : Math.round(h * 0.64);
    const baseRect = { x: Math.round((w - boxW) / 2), y: Math.round((h - boxH) / 2), width: boxW, height: boxH };
    const pose = evaluateMediaMotion({
      elapsedSec: elapsed,
      durationSec: dur,
      baseRect,
      canvasW: w,
      canvasH: h,
      isFullscreen: false,
      baseOpacity: 1,
      enter: { kind: enterKind, durationSec: 0.85 },
      exit: { kind: "fade", durationSec: 0.45 },
    });
    drawFramedMediaSource(ctx, photo, photo?.width ?? 0, photo?.height ?? 0, pose, w, h, {
      fit: "cover",
      isFullscreen: false,
      mask,
      radius: mask === "rounded" ? 18 : 0,
      shadow: true,
      borderColor: "theme-accent",
      borderWidth: 3,
    });
    badgeText = `enter: ${enterKind} · mask: ${mask}`;
  } else if (assetId === "motion-media-camera") {
    const motionKind = (typeof params.motion === "string" ? params.motion : "ken-burns-in") as MediaContinuousKind;
    const intensity = typeof params.intensity === "number" ? params.intensity : 1;
    const isFloat = motionKind === "float" || motionKind === "pulse";
    const boxW = Math.round(w * (isFloat ? 0.58 : 0.72));
    const boxH = Math.round(h * (isFloat ? 0.62 : 0.72));
    const baseRect = { x: Math.round((w - boxW) / 2), y: Math.round((h - boxH) / 2), width: boxW, height: boxH };
    const pose = evaluateMediaMotion({
      elapsedSec: elapsed,
      durationSec: dur,
      baseRect,
      canvasW: w,
      canvasH: h,
      isFullscreen: false,
      baseOpacity: 1,
      fadeSec: 0,
      motion: { kind: motionKind, intensity, speed: 1.2 },
    });
    drawFramedMediaSource(ctx, photo, photo?.width ?? 0, photo?.height ?? 0, pose, w, h, {
      fit: "cover",
      isFullscreen: false,
      radius: 16,
      shadow: true,
      borderColor: "theme-accent",
      borderWidth: 2.5,
    });
    badgeText = `motion: ${motionKind} · ×${intensity.toFixed(1)}`;
  } else if (assetId === "motion-media-scroll") {
    const radius = typeof params.radius === "number" ? params.radius : 16;
    const enterKind = (typeof params.enter === "string" ? params.enter : "wipe-up") as MediaTransitionKind;
    const boxW = Math.round(w * 0.62);
    const boxH = Math.round(h * 0.78);
    const baseRect = { x: Math.round((w - boxW) / 2), y: Math.round((h - boxH) / 2), width: boxW, height: boxH };
    const pose = evaluateMediaMotion({
      elapsedSec: elapsed,
      durationSec: dur,
      baseRect,
      canvasW: w,
      canvasH: h,
      isFullscreen: false,
      baseOpacity: 1,
      enter: { kind: enterKind, durationSec: 0.65 },
      exit: "none",
    });
    drawFramedMediaSource(ctx, scrollDoc, scrollDoc?.width ?? 0, scrollDoc?.height ?? 0, pose, w, h, {
      fit: "scroll-y",
      isFullscreen: false,
      radius,
      shadow: true,
      borderColor: "theme-accent",
      borderWidth: 2.5,
    });
    badgeText = `fit: scroll-y · enter: ${enterKind}`;
  } else {
    const peakScale = typeof params.scale === "number" ? params.scale : 1.26;
    const blurBg = typeof params.blurBg === "number" ? params.blurBg : 0;
    const baseRect = { x: 0, y: 0, width: w, height: h };
    const pose = evaluateMediaMotion({
      elapsedSec: elapsed,
      durationSec: dur,
      baseRect,
      canvasW: w,
      canvasH: h,
      isFullscreen: true,
      baseOpacity: 1,
      fadeSec: 0,
      baseBlurPx: blurBg,
      keyframes: [
        { at: { sec: 0 }, scale: 1, y: 0 },
        { at: { sec: 1.0 }, scale: 1, y: 0 },
        { at: { sec: 1.45 }, scale: peakScale, y: -0.04, ease: "easeOutCubic" },
        { at: { sec: 3.1 }, scale: peakScale, y: -0.04 },
        { at: { sec: 3.65 }, scale: 1, y: 0, ease: "easeInOutCubic" },
      ],
    });
    drawFramedMediaSource(ctx, photo, photo?.width ?? 0, photo?.height ?? 0, pose, w, h, {
      fit: "cover",
      isFullscreen: true,
    });
    const punched = elapsed >= 1.25 && elapsed <= 3.3;
    badgeText = punched ? `KEYWORD PUNCH-IN · ${peakScale.toFixed(2)}×` : "KEYFRAME · 1.00×";
  }

  if (badgeText) {
    ctx.save();
    ctx.font = `600 ${Math.max(10, Math.round(11 * s))}px monospace`;
    const tw = ctx.measureText(badgeText).width + 18 * s;
    const bh = 22 * s;
    const bx = 12 * s;
    const by = h - bh - 10 * s;
    drawRoundedRect(ctx, bx, by, tw, bh, 11 * s);
    ctx.fillStyle = "rgba(13, 17, 23, 0.82)";
    ctx.fill();
    ctx.strokeStyle = "rgba(168, 199, 250, 0.35)";
    ctx.lineWidth = 1 * s;
    ctx.stroke();
    ctx.fillStyle = "#a8c7fa";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(badgeText, bx + 9 * s, by + bh / 2);
    ctx.restore();
  }
  return true;
}

/** Render one representative motion card of an official preset template using its real theme & effects. */
function drawPresetTemplatePreview(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  project: MappieProject,
  p: number,
): void {
  const theme = resolveThemeTokens(project.theme, project.themeOverrides);
  const scene = project.scenes[Math.min(1, project.scenes.length - 1)]!;
  const card = scene.motionCards?.[0];
  const portrait = project.meta.aspect === "9:16";
  ctx.fillStyle = portrait ? "#0b0b0c" : theme.canvas;
  ctx.fillRect(0, 0, w, h);
  const fw = portrait ? Math.round((h * 9) / 16) : w;
  const ox = portrait ? Math.round((w - fw) / 2) : 0;
  ctx.save();
  ctx.translate(ox, 0);
  ctx.beginPath();
  ctx.rect(0, 0, fw, h);
  ctx.clip();
  ctx.fillStyle = theme.canvas;
  ctx.fillRect(0, 0, fw, h);
  const effects = [...(project.effects ?? []), ...(scene.effects ?? [])].filter(
    (fx) => !fx.asset.includes("film-grain") && !fx.asset.includes("warm-vintage"),
  );
  renderBackgroundEffects(ctx, fw, h, effects, p * 4);
  if (card) {
    renderMotionGraphicsLayer(
      ctx,
      fw,
      h,
      [{ card: { ...card, backdropDim: 0 }, progress: Math.max(0.05, p), opacity: 1, elapsedSec: 0.6 + p * 4.4, durationSec: 6 }],
      theme,
    );
  }
  ctx.restore();
}

function drawThemeTokensPreview(ctx: CanvasRenderingContext2D, w: number, h: number, theme: ThemeTokens, p: number) {
  const s = w / 640;
  ctx.fillStyle = theme.canvas;
  ctx.fillRect(0, 0, w, h);
  if (theme.canvasGlow) {
    const g = ctx.createRadialGradient(w * 0.8, h * 0.2, 0, w * 0.8, h * 0.2, w * 0.7);
    g.addColorStop(0, `rgba(${theme.canvasGlow}, 0.16)`);
    g.addColorStop(1, `rgba(${theme.canvasGlow}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }
  // Headline specimen
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = theme.accent;
  ctx.fillRect(34 * s, 34 * s, 36 * s, 4 * s);
  ctx.font = `${theme.displayWeight} ${Math.round(34 * s)}px ${theme.fontDisplay}`;
  ctx.fillStyle = theme.text;
  ctx.fillText(theme.name, 34 * s, 50 * s, w * 0.6);
  ctx.font = `500 ${Math.round(13 * s)}px ${theme.fontSans}`;
  ctx.fillStyle = theme.textMuted;
  ctx.fillText("标题 · 正文 · 注释  Aa 0123", 34 * s, 98 * s, w * 0.6);
  // Swatches
  const sw = [theme.accent, theme.accent2, theme.positive, theme.negative, theme.text];
  sw.forEach((c, i) => {
    ctx.beginPath();
    ctx.arc(46 * s + i * 30 * s, 140 * s, 10 * s, 0, Math.PI * 2);
    ctx.fillStyle = c;
    ctx.fill();
    ctx.strokeStyle = theme.hairline;
    ctx.lineWidth = 1;
    ctx.stroke();
  });
  // Live KPI card in the theme
  const card: MotionCardItem = {
    id: "theme-kpi",
    template: "kpi-counter",
    title: "",
    items: [{ label: "关键指标", value: 86.4, unit: "%", detail: "+12.5%", highlight: true }],
    anchor: "bottom-right",
    backdropDim: 0,
    from: { pct: 0 },
    to: { pct: 1 },
  };
  renderMotionGraphicsLayer(ctx, w, h, [{ card, progress: p, opacity: 1, elapsedSec: 0.8 + p * 4, durationSec: 6 }], theme);
}

function drawGeoPackPreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p: number) {
  const s = w / 640;
  // Deep oceanic slate backdrop
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#0b1624");
  bg.addColorStop(1, "#0d1b2c");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle lat/lon graticule
  ctx.strokeStyle = "rgba(168, 199, 250, 0.07)";
  ctx.lineWidth = 1 * s;
  for (let x = 0; x < w; x += 54 * s) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y < h; y += 54 * s) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Real East Asia coastlines, lakes & major rivers from /geodata/asia-water.json
  const lonMin = 72;
  const lonMax = 142;
  const latMin = 15;
  const latMax = 55;
  const projX = (lon: number) => ((lon - lonMin) / (lonMax - lonMin)) * w;
  const projY = (lat: number) => ((latMax - lat) / (latMax - latMin)) * h;

  const waterPack = cachedAsiaWaterPack;
  if (waterPack) {
    // 1. Landmasses
    ctx.save();
    ctx.fillStyle = "#1f3533";
    ctx.strokeStyle = "rgba(129, 201, 149, 0.45)";
    ctx.lineWidth = 1.1 * s;
    for (const poly of waterPack.land) {
      ctx.beginPath();
      for (const ring of poly) {
        if (ring.length < 3) continue;
        const step = ring.length > 260 ? 3 : ring.length > 90 ? 2 : 1;
        for (let i = 0; i < ring.length; i += step) {
          const [lon, lat] = ring[i]!;
          const px = projX(lon!);
          const py = projY(lat!);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      ctx.fill("evenodd");
      ctx.stroke();
    }
    ctx.restore();

    // 2. Major rivers (Yangtze, Yellow, Pearl, Amur, etc.)
    ctx.save();
    ctx.strokeStyle = "rgba(104, 181, 212, 0.58)";
    ctx.lineWidth = 1.15 * s;
    for (const rv of waterPack.rivers) {
      if (rv.sr > 5 || rv.coords.length < 2) continue;
      ctx.beginPath();
      rv.coords.forEach(([lon, lat], idx) => {
        const px = projX(lon!);
        const py = projY(lat!);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    ctx.restore();

    // 3. Major inland lakes
    ctx.save();
    ctx.fillStyle = "#0e2236";
    for (const poly of waterPack.lakes) {
      ctx.beginPath();
      for (const ring of poly) {
        if (ring.length < 3) continue;
        ring.forEach(([lon, lat], idx) => {
          const px = projX(lon!);
          const py = projY(lat!);
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
      }
      ctx.fill();
    }
    ctx.restore();
  }

  // Historical route arc (Wuhan -> Nanjing -> Beijing)
  const wuhan: [number, number] = [projX(114.3), projY(30.6)];
  const nanjing: [number, number] = [projX(118.8), projY(32.06)];
  const beijing: [number, number] = [projX(116.4), projY(39.9)];

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(wuhan[0], wuhan[1]);
  ctx.quadraticCurveTo((wuhan[0] + nanjing[0]) * 0.5, wuhan[1] - 12 * s, nanjing[0], nanjing[1]);
  ctx.quadraticCurveTo(nanjing[0] + 10 * s, (nanjing[1] + beijing[1]) * 0.5, beijing[0], beijing[1]);
  ctx.strokeStyle = "#e8c87a";
  ctx.lineWidth = 2.0 * s;
  ctx.setLineDash([6 * s, 4 * s]);
  ctx.lineDashOffset = -p * 28 * s;
  ctx.stroke();
  ctx.setLineDash([]);

  for (const [cx, cy] of [wuhan, nanjing, beijing]) {
    ctx.beginPath();
    ctx.arc(cx, cy, 3.6 * s, 0, Math.PI * 2);
    ctx.fillStyle = "#fdd663";
    ctx.fill();
    ctx.strokeStyle = "#0b1624";
    ctx.lineWidth = 1.4 * s;
    ctx.stroke();
  }
  ctx.restore();

  // Coordinate tag placed safely in bottom-left (never collides with top-left badges)
  ctx.font = `600 ${Math.round(11 * s)}px monospace`;
  ctx.fillStyle = "rgba(129, 201, 149, 0.9)";
  ctx.textAlign = "left";
  ctx.textBaseline = "bottom";
  ctx.fillText(
    asset.id.includes("east-asia") || asset.id.includes("map") || asset.id.includes("xinhai")
      ? "LAEA · 105°E 35°N · 4K DEM"
      : "GEOPACK · NATURAL EARTH",
    16 * s,
    h - 14 * s,
  );
}

function drawThemePreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p = 0.7) {
  const tokens = resolveThemeTokens(asset.uri);
  if (tokens.id !== "default" && asset.source === "official") {
    drawThemeTokensPreview(ctx, w, h, tokens, p);
    return;
  }
  const s = w / 640;
  const isParchment = asset.id.includes("parchment");
  const bg = isParchment ? "#221c15" : "#131314";
  const surface = isParchment ? "#32291f" : "#1e1f20";
  const text = isParchment ? "#f4ead5" : "#e3e3e3";
  const swatches = isParchment
    ? ["#e8c87a", "#c98a5b", "#6f8a6e", "#a94a42", "#f4ead5"]
    : ["#4285f4", "#9b72cb", "#d96570", "#81c995", "#a8c7fa"];

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  drawRoundedRect(ctx, 28 * s, 26 * s, w - 56 * s, h - 52 * s, 18 * s);
  ctx.fillStyle = surface;
  ctx.fill();
  ctx.strokeStyle = isParchment ? "rgba(232,200,122,0.22)" : "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1.5 * s;
  ctx.stroke();

  ctx.font = `700 ${Math.round(24 * s)}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = text;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(asset.name, 52 * s, 52 * s);

  ctx.font = `500 ${Math.round(13 * s)}px monospace`;
  ctx.fillStyle = isParchment ? "#cbbca2" : "#9aa0a6";
  ctx.fillText(isParchment ? "SERIF · WARM ANTIQUE PALETTE" : "SANS · GEMINI DARK SURFACE", 52 * s, 88 * s);

  const swW = (w - 104 * s - 4 * 12 * s) / 5;
  swatches.forEach((col, i) => {
    const sx = 52 * s + i * (swW + 12 * s);
    drawRoundedRect(ctx, sx, 134 * s, swW, 130 * s, 12 * s);
    ctx.fillStyle = col;
    ctx.fill();
  });
}

function drawTemplatePreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p: number) {
  const s = w / 640;
  const preset = asset.source === "official" && asset.id.startsWith("template-") ? getTemplateProject(asset.id) : null;
  if (preset && preset.theme) {
    drawPresetTemplatePreview(ctx, w, h, preset, p);
    return;
  }
  if (asset.id.includes("map") || asset.id.includes("xinhai")) {
    drawGeoPackPreview(ctx, w, h, asset, p);
    return;
  }
  ctx.fillStyle = "#131314";
  ctx.fillRect(0, 0, w, h);

  if (asset.id.includes("ai-science")) {
    renderBackgroundEffects(
      ctx,
      w,
      h,
      [{ asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.22, spacing: 36 } }],
      p * 3,
    );
    const active: ActiveMotionCard[] = [
      { card: buildSampleMotionCard("motion-flow-steps"), progress: Math.max(0.4, p), opacity: 1 },
    ];
    renderMotionGraphicsLayer(ctx, w, h, active);
    return;
  }

  // Blank Studio Canvas preview
  ctx.strokeStyle = "rgba(168, 199, 250, 0.14)";
  ctx.lineWidth = 1.5 * s;
  ctx.setLineDash([6 * s, 6 * s]);
  drawRoundedRect(ctx, 40 * s, 32 * s, w - 80 * s, h - 64 * s, 16 * s);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = `600 ${Math.round(18 * s)}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  ctx.fillStyle = "#c4c7c5";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("16:9 纯暗色画布 · 0 地图瓦片", w * 0.5, h * 0.46);
  ctx.font = `500 ${Math.round(12 * s)}px monospace`;
  ctx.fillStyle = "#8e918f";
  ctx.fillText("map.enabled = false · READY FOR AI AGENT", w * 0.5, h * 0.57);
}

const ICONPACK_SHOWCASE = [
  "cpu",
  "trending-up",
  "solid-star",
  "rocket",
  "landmark",
  "solid-shield",
  "brain",
  "solid-bolt",
  "globe",
  "solid-trophy",
  "sparkles",
  "solid-flame",
];

function drawFontPreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p: number) {
  const s = w / 640;
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, "#14161a");
  bg.addColorStop(1, "#1c1f26");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(168, 199, 250, 0.06)";
  ctx.lineWidth = 1 * s;
  for (let x = 40 * s; x < w; x += 56 * s) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  const family = asset.fontFamily || "Noto Sans SC";
  const isMono = asset.tags.includes("mono");
  const isLatinOnly = asset.tags.includes("latin") || isMono;
  const fallbackStack = isMono
    ? `"JetBrains Mono", "Cascadia Code", monospace`
    : asset.tags.includes("serif")
      ? `"Noto Serif SC", "Songti SC", serif`
      : `"Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
  const fontStack = `"${family}", ${fallbackStack}`;

  const heroText = isMono ? "const elev = (R*256+G) - 32768;" : isLatinOnly ? "AaBbCc · 1911–2026" : "山河岁月 · 1911";
  const subText = isMono
    ? "0123456789 · fn render_relief() -> Vec<u8>"
    : isLatinOnly
      ? "0123456789 · Quantitative Map Graphics"
      : "Pie AICut 2026 · 历史叙事与高精度排版";

  const pulse = 0.88 + 0.12 * Math.sin(p * Math.PI * 2);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = `rgba(244, 240, 232, ${pulse.toFixed(3)})`;
  ctx.font = `700 ${Math.round((isMono ? 27 : 44) * s)}px ${fontStack}`;
  ctx.fillText(heroText, w * 0.5, h * 0.42);

  ctx.fillStyle = "#a8c7fa";
  ctx.font = `500 ${Math.round(16 * s)}px ${fontStack}`;
  ctx.fillText(subText, w * 0.5, h * 0.62);

  const badgeText = `${family} · ${asset.weightRange ? `W${asset.weightRange}` : "WOFF2"} · ${asset.installed ? "INSTALLED" : asset.license}`;
  ctx.font = `600 ${Math.round(11.5 * s)}px monospace`;
  ctx.fillStyle = asset.installed ? "#81c995" : "#9aa0a6";
  ctx.textBaseline = "bottom";
  ctx.fillText(badgeText.toUpperCase(), w * 0.5, h - 18 * s);
}

function drawMediaPlaceholderPreview(ctx: CanvasRenderingContext2D, w: number, h: number, asset: AssetRecord, p: number) {
  const s = w / 640;
  ctx.fillStyle = "#131314";
  ctx.fillRect(0, 0, w, h);

  if (asset.id === "iconpack-builtin-svg") {
    const cols = 4;
    const rows = 3;
    const gap = 14 * s;
    const cellW = 104 * s;
    const cellH = 74 * s;
    const gridW = cols * cellW + (cols - 1) * gap;
    const gridH = rows * cellH + (rows - 1) * gap;
    const gx = (w - gridW) * 0.5;
    const gy = (h - gridH) * 0.45;
    const activeIdx = Math.floor(p * ICONPACK_SHOWCASE.length) % ICONPACK_SHOWCASE.length;

    ICONPACK_SHOWCASE.forEach((iconId, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = gx + col * (cellW + gap);
      const y = gy + row * (cellH + gap);
      const isActive = idx === activeIdx;
      drawRoundedRect(ctx, x, y, cellW, cellH, 12 * s);
      ctx.fillStyle = isActive ? "rgba(168, 199, 250, 0.16)" : "#1e1f20";
      ctx.fill();
      ctx.strokeStyle = isActive ? "rgba(168, 199, 250, 0.65)" : "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = Math.max(1, 1.2 * s);
      ctx.stroke();

      const iconSz = 30 * s;
      drawVectorIcon(ctx, iconId, x + (cellW - iconSz) * 0.5, y + (cellH - iconSz) * 0.5, iconSz, {
        color: isActive ? "#a8c7fa" : iconId.startsWith("solid-") ? "#f6c945" : "#e3e3e3",
        strokeWidth: 2,
      });
    });

    ctx.font = `600 ${Math.round(13 * s)}px monospace`;
    ctx.fillStyle = "#9aa0a6";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText("1,641 SVG ICONS · LUCIDE + CC0", w * 0.5, h - 16 * s);
    return;
  }

  // Subtle waveform bars
  const isBgm = asset.id.startsWith("bgm-");
  const bars = 32;
  const gap = 7 * s;
  const barW = (w - 96 * s - gap * (bars - 1)) / bars;
  for (let i = 0; i < bars; i++) {
    const wave = Math.sin(i * 0.48 + p * Math.PI * 2) * 0.5 + 0.5;
    const harmonic = Math.cos(i * 0.21 - p * Math.PI * 4) * 0.35 + 0.35;
    const amp = 0.2 + 0.72 * Math.min(1, wave * 0.65 + harmonic * 0.45);
    const bh = amp * 124 * s;
    const bx = 48 * s + i * (barW + gap);
    const by = h * 0.48 - bh * 0.5;
    drawRoundedRect(ctx, bx, by, barW, bh, 4 * s);
    if (isBgm) {
      ctx.fillStyle = i % 4 === 0 ? "#e8c87a" : i % 2 === 0 ? "rgba(232, 200, 122, 0.55)" : "rgba(168, 199, 250, 0.32)";
    } else {
      ctx.fillStyle = i % 3 === 0 ? "#a8c7fa" : "rgba(168, 199, 250, 0.38)";
    }
    ctx.fill();
  }
  ctx.font = `600 ${Math.round(13 * s)}px monospace`;
  ctx.fillStyle = isBgm ? "#e8c87a" : "#9aa0a6";
  ctx.textAlign = "center";
  ctx.textBaseline = "bottom";
  const durStr =
    asset.durationSec && asset.durationSec > 0
      ? ` · ${Math.floor(asset.durationSec / 60)}:${String(Math.round(asset.durationSec % 60)).padStart(2, "0")}`
      : "";
  ctx.fillText(
    asset.id === "sfxpack-builtin-dsp"
      ? "85 DETERMINISTIC DSP SFX · CC0-1.0"
      : isBgm
        ? `BGM · ${asset.license}${durStr}${asset.bpm ? ` · ${asset.bpm} BPM` : ""}`
        : asset.name,
    w * 0.5,
    h - 18 * s,
  );
}

function renderAssetFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  asset: AssetRecord,
  mergedParams: Record<string, unknown>,
  progress: number,
  timeSec: number,
  splitCompare: number | null,
) {
  ctx.clearRect(0, 0, w, h);

  if (asset.kind === "transition") {
    const p = Math.max(0, Math.min(1, progress));
    if (isMotionTransition(asset.uri)) {
      // Real-motion transitions re-project each side of the cut.
      const tr = { asset: asset.uri, params: mergedParams };
      drawSampleScene(ctx, w, h, p < 0.5 ? "A" : "B", timeSec);
      applyMotionTransitionInPlace(ctx, w, h, tr, p < 0.5 ? "out" : "in", p < 0.5 ? p * 2 : (p - 0.5) * 2);
      return;
    }
    const isCrossfade = asset.id === "transition-crossfade";
    if (isCrossfade) {
      // Blend Scene A and Scene B directly so Crossfade is unmistakably distinct from Dip-to-Black
      drawSampleScene(ctx, w, h, "A", timeSec);
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, p));
      drawSampleScene(ctx, w, h, "B", timeSec);
      ctx.restore();
      return;
    }
    if (p < 0.5) {
      drawSampleScene(ctx, w, h, "A", timeSec);
      renderSceneTransitionOverlay(
        ctx,
        w,
        h,
        { asset: asset.uri, durationSec: 0.6, params: mergedParams },
        "out",
        p * 2,
        timeSec,
      );
    } else {
      drawSampleScene(ctx, w, h, "B", timeSec);
      renderSceneTransitionOverlay(
        ctx,
        w,
        h,
        { asset: asset.uri, durationSec: 0.6, params: mergedParams },
        "in",
        (p - 0.5) * 2,
        timeSec,
      );
    }
    return;
  }

  if (asset.kind === "effect") {
    const isBgEffect =
      asset.id === "effect-tech-grid" || asset.id === "effect-paper-texture" || asset.id === "effect-aurora-gradient";
    const drawBase = () => {
      if (isBgEffect) {
        ctx.fillStyle = "#131314";
        ctx.fillRect(0, 0, w, h);
      } else {
        drawSampleScene(ctx, w, h, "A", timeSec);
      }
    };
    const drawEffected = () => {
      if (isBgEffect) {
        ctx.fillStyle = "#131314";
        ctx.fillRect(0, 0, w, h);
        renderBackgroundEffects(
          ctx,
          w,
          h,
          [{ asset: asset.uri, enabled: true, params: mergedParams }],
          timeSec,
        );
        // Subtle focal frame so grid contrast is clear
        const s = w / 640;
        drawRoundedRect(ctx, w * 0.24, h * 0.34, w * 0.52, h * 0.32, 12 * s);
        ctx.fillStyle = "rgba(17, 22, 32, 0.72)";
        ctx.fill();
        ctx.strokeStyle = "rgba(168, 199, 250, 0.35)";
        ctx.lineWidth = 1.5 * s;
        ctx.stroke();
        ctx.font = `600 ${Math.round(15 * s)}px "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;
        ctx.fillStyle = "#e3e3e3";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(
          asset.id === "effect-tech-grid" ? "极客科技网格背景层" : asset.id === "effect-paper-texture" ? "纸张纹理底" : "极光渐变底",
          w * 0.5,
          h * 0.5,
        );
      } else {
        drawSampleScene(ctx, w, h, "A", timeSec);
        if (asset.id === "effect-flash") {
          // Beat flash: loop one hit every 0.9s.
          const local = ((timeSec % 0.9) + 0.9) % 0.9;
          renderFlashes(ctx, w, h, [
            { item: { asset: asset.uri, enabled: true, params: mergedParams }, elapsedSec: local, remainSec: 0.9 - local },
          ]);
        } else if (FRAME_BEAT_EFFECT_IDS.has(asset.id)) {
          const cycle = 0.9;
          const local = ((timeSec % cycle) + cycle) % cycle;
          applyFocusEffectsInPlace(ctx, w, h, [
            {
              item: { asset: asset.uri, enabled: true, params: mergedParams },
              id: asset.id,
              elapsedSec: local,
              remainSec: (asset.id === "effect-strobe" ? 0.5 : cycle) - local,
              durationSec: asset.id === "effect-strobe" ? 0.5 : cycle,
            },
          ]);
        } else if (asset.id === "effect-magnifier" || asset.id === "effect-focus-zoom") {
          // Frame-level focus effects: loop a 3s window over the live sample scene.
          const cycle = 3;
          const local = ((timeSec % cycle) + cycle) % cycle;
          applyFocusEffectsInPlace(ctx, w, h, [
            {
              item: { asset: asset.uri, enabled: true, params: mergedParams },
              id: asset.id,
              elapsedSec: local,
              remainSec: cycle - local,
              durationSec: cycle,
            },
          ]);
        } else {
          renderPostEffects(
            ctx,
            w,
            h,
            [{ asset: asset.uri, enabled: true, params: mergedParams }],
            timeSec,
          );
        }
      }
    };

    if (splitCompare !== null && splitCompare >= 0 && splitCompare <= 1) {
      const splitX = Math.round(w * splitCompare);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, h);
      ctx.clip();
      drawBase();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, w - splitX, h);
      ctx.clip();
      drawEffected();
      ctx.restore();

      // Split line + labels
      const s = w / 640;
      ctx.strokeStyle = "#a8c7fa";
      ctx.lineWidth = 2 * s;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, h);
      ctx.stroke();

      ctx.font = `600 ${Math.round(11 * s)}px "Noto Sans SC", sans-serif`;
      ctx.fillStyle = "rgba(19, 19, 20, 0.78)";
      drawRoundedRect(ctx, 12 * s, 12 * s, 54 * s, 22 * s, 11 * s);
      ctx.fill();
      drawRoundedRect(ctx, w - 68 * s, 12 * s, 56 * s, 22 * s, 11 * s);
      ctx.fill();
      ctx.fillStyle = "#c4c7c5";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("原画面", 39 * s, 23 * s);
      ctx.fillStyle = "#a8c7fa";
      ctx.fillText("特效后", w - 40 * s, 23 * s);
    } else {
      drawEffected();
    }
    return;
  }

  if (asset.kind === "motion") {
    if (drawMediaMotionPreview(ctx, w, h, asset.id, mergedParams, progress, timeSec)) {
      return;
    }
    if (
      asset.id === "motion-callout-spotlight" ||
      asset.id === "motion-kinetic-callout" ||
      (asset.id === "motion-kinetic-type" && (mergedParams.kineticMode === "mask" || !mergedParams.kineticMode))
    ) {
      drawSampleScene(ctx, w, h, "A", timeSec);
    } else {
      ctx.fillStyle = "#131314";
      ctx.fillRect(0, 0, w, h);
      renderBackgroundEffects(
        ctx,
        w,
        h,
        [{ asset: "asset://official/effect-tech-grid", enabled: true, params: { opacity: 0.14, spacing: 40 } }],
        timeSec,
      );
    }
    let card = buildSampleMotionCard(asset.id);
    if (asset.id === "motion-kinetic-type") {
      const mode = typeof mergedParams.kineticMode === "string" ? mergedParams.kineticMode : "word-slam";
      card = buildKineticTypeSample({ id: card.id, accentColor: "#a8c7fa", backdropDim: 0, from: { pct: 0 }, to: { pct: 1 } }, mode);
      if (typeof mergedParams.backdrop === "string" && mergedParams.backdrop && mode !== "word-slam") {
        card.backdrop = mergedParams.backdrop as MotionCardItem["backdrop"];
      }
      if (typeof mergedParams.tempo === "number") card.tempo = mergedParams.tempo;
    }
    if (typeof mergedParams.accentColor === "string" && mergedParams.accentColor) {
      card.accentColor = mergedParams.accentColor;
    }
    renderMotionGraphicsLayer(ctx, w, h, [{ card, progress: Math.max(0.05, progress), opacity: 1 }]);
    return;
  }

  if (asset.kind === "geopack") {
    drawGeoPackPreview(ctx, w, h, asset, progress);
    return;
  }

  if (asset.kind === "theme") {
    drawThemePreview(ctx, w, h, asset, progress);
    return;
  }

  if (asset.kind === "template") {
    drawTemplatePreview(ctx, w, h, asset, progress);
    return;
  }

  if (asset.kind === "font") {
    drawFontPreview(ctx, w, h, asset, progress);
    return;
  }

  drawMediaPlaceholderPreview(ctx, w, h, asset, progress);
}

export function AssetPreviewCanvas({
  asset,
  params,
  playing = false,
  eager = false,
  progressOverride = null,
  onProgressChange,
  splitCompare = null,
  width = 384,
  height = 216,
  className = "",
}: AssetPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const { locale } = useI18n();
  previewTemplateLocale = locale;
  const onProgressChangeRef = useRef(onProgressChange);
  onProgressChangeRef.current = onProgressChange;
  const [geoReady, setGeoReady] = useState<boolean>(() => Boolean(cachedAsiaWaterPack));
  const [hasEnteredViewport, setHasEnteredViewport] = useState<boolean>(
    () => eager || typeof IntersectionObserver === "undefined" || playing || progressOverride !== null,
  );

  const needsGeoPack =
    asset.kind === "geopack" ||
    (asset.kind === "template" && (asset.id.includes("map") || asset.id.includes("xinhai")));

  useEffect(() => {
    if (hasEnteredViewport || playing || progressOverride !== null) {
      if (!hasEnteredViewport) setHasEnteredViewport(true);
      return;
    }
    const el = canvasRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setHasEnteredViewport(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setHasEnteredViewport(true);
          obs.disconnect();
        }
      },
      { rootMargin: "240px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasEnteredViewport, playing, progressOverride]);

  useEffect(() => {
    if (!needsGeoPack || cachedAsiaWaterPack || !hasEnteredViewport) return;
    let alive = true;
    void ensureAsiaWaterPack().then((pack) => {
      if (alive && pack) setGeoReady(true);
    });
    return () => {
      alive = false;
    };
  }, [needsGeoPack, hasEnteredViewport]);

  const resolvedPreviewUrl =
    asset.previewUrl ||
    (asset.id === "geopack-china-cycles-8k"
      ? "/geodata/china-cycles-8k-preview.webp"
      : asset.kind === "geopack" && asset.installed && asset.entry && /\.(webp|png|jpe?g)$/i.test(asset.entry)
        ? resolveAssetStoreUrl(`${asset.uri}/${asset.entry}`)
        : undefined);

  const isVideoUrl = Boolean(resolvedPreviewUrl && /\.(mp4|webm)(\?|$)/i.test(resolvedPreviewUrl));
  const isImageUrl = Boolean(resolvedPreviewUrl && !isVideoUrl);

  useEffect(() => {
    if (isImageUrl || isVideoUrl) return;
    if (!hasEnteredViewport && !playing && progressOverride === null) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const mergedParams = { ...getDefaultParams(asset), ...(params ?? {}) };
    const defaultRestProgress =
      asset.kind === "transition"
        ? asset.id === "transition-crossfade"
          ? 0.5
          : 0.28
        : asset.kind === "motion"
          ? 0.72
          : 0.35;

    if (progressOverride !== null && progressOverride !== undefined) {
      renderAssetFrame(ctx, width, height, asset, mergedParams, progressOverride, progressOverride * 2.4, splitCompare);
      return;
    }

    if (!playing) {
      renderAssetFrame(ctx, width, height, asset, mergedParams, defaultRestProgress, 1.2, splitCompare);
      return;
    }

    let rafId = 0;
    const t0 = performance.now();
    const cycleMs = asset.kind === "transition" ? 1800 : 2800;
    let lastReportMs = 0;

    const tick = (now: number) => {
      const elapsedSec = (now - t0) / 1000;
      const p = ((now - t0) % cycleMs) / cycleMs;
      renderAssetFrame(ctx, width, height, asset, mergedParams, p, elapsedSec, splitCompare);
      if (onProgressChangeRef.current && now - lastReportMs >= 32) {
        lastReportMs = now;
        onProgressChangeRef.current(p);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [asset, params, playing, progressOverride, splitCompare, width, height, isImageUrl, isVideoUrl, geoReady, hasEnteredViewport, locale]);

  if (isVideoUrl && resolvedPreviewUrl) {
    return (
      <video
        src={resolvedPreviewUrl}
        muted
        loop
        playsInline
        autoPlay={playing}
        className={`h-full w-full object-cover ${className}`}
      />
    );
  }

  if (isImageUrl && resolvedPreviewUrl) {
    return (
      <img
        src={resolvedPreviewUrl}
        alt={asset.name}
        className={`h-full w-full object-cover ${className}`}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={`block h-full w-full ${className}`}
    />
  );
}
