import { z } from "zod";

export const AssetKindSchema = z.enum([
  "template",
  "geopack",
  "motion",
  "transition",
  "effect",
  "media",
  "theme",
]);
export type AssetKind = z.infer<typeof AssetKindSchema>;

export const AssetSourceSchema = z.enum(["official", "local", "community"]);
export type AssetSource = z.infer<typeof AssetSourceSchema>;

export const AssetParamDefSchema = z.object({
  type: z.enum(["number", "string", "boolean", "color", "select"]),
  label: z.string().min(1),
  default: z.union([z.number(), z.string(), z.boolean()]),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().optional(),
  options: z.array(z.string()).optional(),
});
export type AssetParamDef = z.infer<typeof AssetParamDefSchema>;

export const AssetManifestSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9][a-z0-9._-]*$/i, "Asset id must be alphanumeric with . _ -"),
  kind: AssetKindSchema,
  name: z.string().min(1),
  version: z.string().min(1).default("1.0.0"),
  description: z.string().default(""),
  author: z.string().default("Community"),
  license: z.string().default("GPL-3.0-or-later"),
  attribution: z.string().optional(),
  entry: z.string().optional(),
  tags: z.array(z.string()).default([]),
  trustLevel: z.enum(["builtin", "data", "community-code"]).default("data"),
  paramsSchema: z.record(z.string(), AssetParamDefSchema).optional(),
  previewUrl: z.string().optional(),
  sha256: z.string().optional(),
  downloadUrl: z.string().optional(),
});
export type AssetManifest = z.infer<typeof AssetManifestSchema>;

export const AssetRecordSchema = AssetManifestSchema.extend({
  source: AssetSourceSchema,
  uri: z.string().min(1),
  installed: z.boolean().default(true),
  builtin: z.boolean().default(false),
  registryId: z.string().optional(),
  localPath: z.string().optional(),
});
export type AssetRecord = z.infer<typeof AssetRecordSchema>;

export const RegistrySourceConfigSchema = z.object({
  id: z
    .string()
    .min(1)
    .regex(/^[a-z0-9][a-z0-9._-]*$/i),
  name: z.string().min(1),
  url: z.string().url(),
  kind: z.enum(["official", "community"]).default("community"),
  enabled: z.boolean().default(true),
});
export type RegistrySourceConfig = z.infer<typeof RegistrySourceConfigSchema>;

export const RegistryIndexSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  registryId: z.string().min(1),
  name: z.string().min(1),
  description: z.string().default(""),
  updatedAt: z.string().optional(),
  assets: z.array(AssetManifestSchema).default([]),
});
export type RegistryIndex = z.infer<typeof RegistryIndexSchema>;

export interface ParsedAssetUri {
  source: AssetSource;
  namespace?: string;
  id: string;
  version?: string;
}

export function parseAssetUri(uri: string): ParsedAssetUri | null {
  const m = uri.trim().match(/^asset:\/\/(official|local|community)\/([a-z0-9._/-]+?)(?:@([a-z0-9._-]+))?$/i);
  if (!m) return null;
  const source = m[1]!.toLowerCase() as AssetSource;
  const rawPath = m[2]!;
  const version = m[3];
  const parts = rawPath.split("/").filter(Boolean);
  if (parts.length === 0) return null;
  if (parts.length >= 2) {
    return { source, namespace: parts[0], id: parts.slice(1).join("/"), version };
  }
  return { source, id: parts[0]!, version };
}

export function buildAssetUri(source: AssetSource, id: string, namespace?: string): string {
  return namespace ? `asset://${source}/${namespace}/${id}` : `asset://${source}/${id}`;
}

/**
 * Built-in Official Asset Catalog shipped with Pie AICut core (transitions, effects, motion, geopacks, themes, templates).
 */
export const BUILTIN_OFFICIAL_ASSETS: readonly AssetRecord[] = [
  // Transitions
  {
    schemaVersion: 1,
    id: "transition-crossfade",
    kind: "transition",
    name: "平滑叠化 (Crossfade)",
    version: "1.0.0",
    description: "场次之间柔和淡入淡出过渡，适用于绝大多数叙事与科普场景。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["fade", "dissolve", "classic"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-crossfade",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-fade-black",
    kind: "transition",
    name: "淡黑转场 (Dip to Black)",
    version: "1.0.0",
    description: "画面先沉入深黑再淡出到下一场，适合章节大段落切换。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["black", "chapter", "documentary"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-fade-black",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-fade-white",
    kind: "transition",
    name: "闪白转场 (Flash White)",
    version: "1.0.0",
    description: "高光闪白切场，适合回忆闪回或高能转折瞬间。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["flash", "white", "impact"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-fade-white",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-slide-left",
    kind: "transition",
    name: "向左推入 (Slide Left)",
    version: "1.0.0",
    description: "横向平滑推拉切镜，常用于科普步骤与时间线推进。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["slide", "push", "motion"],
    trustLevel: "builtin",
    paramsSchema: {},
    source: "official",
    uri: "asset://official/transition-slide-left",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-wipe-left",
    kind: "transition",
    name: "横向擦除 (Wipe Left)",
    version: "1.0.0",
    description: "带发光扫线的横向擦除转场，适合前后对比演示。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["wipe", "compare", "science"],
    trustLevel: "builtin",
    paramsSchema: {
      accentColor: { type: "color", label: "扫线颜色", default: "#a8c7fa" },
    },
    source: "official",
    uri: "asset://official/transition-wipe-left",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-zoom-fade",
    kind: "transition",
    name: "缩放推进 (Zoom Fade)",
    version: "1.0.0",
    description: "镜头微幅放大并叠化切入下一场，节奏感更紧凑。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["zoom", "punch", "dynamic"],
    trustLevel: "builtin",
    paramsSchema: {
      scale: { type: "number", label: "推进幅度", default: 0.14, min: 0.04, max: 0.4, step: 0.02 },
    },
    source: "official",
    uri: "asset://official/transition-zoom-fade",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "transition-glitch-cut",
    kind: "transition",
    name: "故障闪切 (Glitch Cut)",
    version: "1.0.0",
    description: "RGB 色偏与切片抖动瞬切，适合科技、AI 与赛博题材。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["glitch", "tech", "cyber"],
    trustLevel: "builtin",
    paramsSchema: {
      intensity: { type: "number", label: "抖动强度", default: 0.7, min: 0.1, max: 1.0, step: 0.1 },
    },
    source: "official",
    uri: "asset://official/transition-glitch-cut",
    installed: true,
    builtin: true,
  },

  // Effects & Grading
  {
    schemaVersion: 1,
    id: "effect-vignette",
    kind: "effect",
    name: "电影暗角 (Vignette)",
    version: "1.0.0",
    description: "柔和四周压暗，聚拢观众视觉焦点至画面中心。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["vignette", "cinematic", "grading"],
    trustLevel: "builtin",
    paramsSchema: {
      strength: { type: "number", label: "暗角强度", default: 0.38, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-vignette",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-tech-grid",
    kind: "effect",
    name: "极客科技网格背景 (Tech Grid)",
    version: "1.0.0",
    description: "为纯暗色无地图画布叠加细腻点阵网格与微光氛围，适合 AI 与技术科普。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["grid", "tech", "ai", "background"],
    trustLevel: "builtin",
    paramsSchema: {
      opacity: { type: "number", label: "网格透明度", default: 0.16, min: 0.02, max: 0.6, step: 0.02 },
      spacing: { type: "number", label: "网格间距(px)", default: 56, min: 24, max: 120, step: 4 },
      color: { type: "color", label: "网格色调", default: "#a8c7fa" },
    },
    source: "official",
    uri: "asset://official/effect-tech-grid",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-film-grain",
    kind: "effect",
    name: "确定性胶片颗粒 (Film Grain)",
    version: "1.0.0",
    description: "基于帧时间确定性生成的细腻胶片噪点，预览与导出完全一致。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["grain", "film", "documentary"],
    trustLevel: "builtin",
    paramsSchema: {
      intensity: { type: "number", label: "颗粒强度", default: 0.22, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-film-grain",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-warm-vintage",
    kind: "effect",
    name: "历史胶片暖调 (Warm Vintage)",
    version: "1.0.0",
    description: "为近代史或档案画面增添柔和暖棕胶片色温与轻暗角。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["vintage", "warm", "history", "lut"],
    trustLevel: "builtin",
    paramsSchema: {
      amount: { type: "number", label: "色调浓度", default: 0.3, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-warm-vintage",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "effect-rgb-glitch",
    kind: "effect",
    name: "赛博色差扫描线 (RGB Glitch)",
    version: "1.0.0",
    description: "模拟 CRT 扫描线与局部青红边缘色散。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["glitch", "crt", "scanline"],
    trustLevel: "builtin",
    paramsSchema: {
      amount: { type: "number", label: "色散强度", default: 0.45, min: 0, max: 1, step: 0.05 },
    },
    source: "official",
    uri: "asset://official/effect-rgb-glitch",
    installed: true,
    builtin: true,
  },

  // Motion Graphics Pack
  {
    schemaVersion: 1,
    id: "motion-science-pack",
    kind: "motion",
    name: "AI 科普五大动效组件包",
    version: "1.0.0",
    description: "包含 title-hero、flow-steps、formula-callout、metric-bars、code-card 五类高可读动效卡片。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["motion", "science", "formula", "code"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/motion-science-pack",
    installed: true,
    builtin: true,
  },

  // Geopack (opt-in map data pack, NOT forced on non-map projects)
  {
    schemaVersion: 1,
    id: "geopack-east-asia",
    kind: "geopack",
    name: "东亚高程与水系地理包",
    version: "1.0.0",
    description: "按需启用的东亚 Terrarium 高程预设、Natural Earth 岸线湖泊掩码与南海附图组件。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    attribution: "Natural Earth (Public Domain) · Mapzen Terrarium DEM",
    tags: ["map", "east-asia", "dem", "history"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/geopack-east-asia",
    installed: true,
    builtin: true,
  },

  // Templates
  {
    schemaVersion: 1,
    id: "template-blank-studio",
    kind: "template",
    name: "空白通用画布模板",
    version: "1.0.0",
    description: "纯暗色无地图 1080p 画布，0 瓦片毫秒级启动，适合 AI 从零构建任何视频。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["blank", "general", "fast"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/template-blank-studio",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "template-ai-science",
    kind: "template",
    name: "AI 科普动效演示模板",
    version: "1.0.0",
    description: "无地图纯科技网格画布，内置流程图、公式、柱状图、代码卡片与转场特效演示。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["ai", "science", "motion", "transitions"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/template-ai-science",
    installed: true,
    builtin: true,
  },

  // Themes
  {
    schemaVersion: 1,
    id: "theme-gemini-obsidian",
    kind: "theme",
    name: "Gemini 极客暗调主题",
    version: "1.0.0",
    description: "黑曜石底色 #131314 + 柔蓝强调色 #a8c7fa，适合 AI 与技术科普视频。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["gemini", "dark", "tech"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/theme-gemini-obsidian",
    installed: true,
    builtin: true,
  },
  {
    schemaVersion: 1,
    id: "theme-parchment-antique",
    kind: "theme",
    name: "羊皮纸古图主题",
    version: "1.0.0",
    description: "暖羊皮纸与墨棕晕渲配色，适合古代史与地理纪录片。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["parchment", "history", "antique"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/theme-parchment-antique",
    installed: true,
    builtin: true,
  },

  // ───────────────────────── Official Presets · Wave 1 & Wave 2 ─────────────────────────
  ...OFFICIAL_PRESETS_WAVE1(),
  ...OFFICIAL_PRESETS_WAVE2(),
];

function official(
  kind: AssetKind,
  id: string,
  name: string,
  description: string,
  tags: string[],
  paramsSchema: Record<string, AssetParamDef> = {},
  entry?: string,
): AssetRecord {
  return {
    schemaVersion: 1,
    id,
    kind,
    name,
    version: "1.0.0",
    description,
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags,
    trustLevel: "builtin",
    paramsSchema,
    entry,
    source: "official",
    uri: `asset://official/${id}`,
    installed: true,
    builtin: true,
  };
}

/**
 * Wave 1 official presets: 7 editorial motion components, 4 themes, 4 project templates,
 * 3 transitions and 3 effects. Descriptions spell out field mapping so AI agents can
 * author cards directly from `assets_list` without reading source code.
 */
function OFFICIAL_PRESETS_WAVE1(): AssetRecord[] {
  const ACCENT_PARAM: Record<string, AssetParamDef> = {
    accentColor: { type: "color", label: "强调色（留空跟随主题）", default: "" },
  };
  return [
    // Motion · Editorial pack (card.template = entry)
    official(
      "motion",
      "motion-chapter-card",
      "章节过场卡 (Chapter Card)",
      "全屏章节标题页：kicker=章节号（如「第一章 · 01」，数字会放大成背景水印），title=章节名（遮罩逐行上升），subtitle=导语。anchor=center 为全屏版；其他锚点为紧凑章节角标。",
      ["chapter", "title", "slate", "editorial"],
      ACCENT_PARAM,
      "chapter-card",
    ),
    official(
      "motion",
      "motion-lower-third",
      "人物/地点身份条 (Lower Third)",
      "左下角身份条：title=姓名/地名，subtitle=头衔/坐标，kicker=顶部小标签（如「受访者」「地点」）。强调色竖条先生长，面板随后擦入。",
      ["lower-third", "name", "speaker", "documentary"],
      ACCENT_PARAM,
      "lower-third",
    ),
    official(
      "motion",
      "motion-quote-highlight",
      "引文荧光笔高亮 (Quote Highlight)",
      "引用/文献/摘要卡：body=引文正文（自动中英文换行），items[].label=需要荧光笔划出的原文片段（按出现顺序依次扫过），kicker=出处署名，title=小标题（如 ABSTRACT），footnote=来源。",
      ["quote", "highlight", "paper", "history"],
      ACCENT_PARAM,
      "quote-highlight",
    ),
    official(
      "motion",
      "motion-kpi-counter",
      "大数字滚动 KPI (KPI Counter)",
      "1–4 个关键数字滚动计数：items[].label=指标名，value=数值（小数位自动保持），unit=单位（可放在卡片或单项上），detail=涨跌说明（以 +/− 开头自动着色并加 ▲▼），highlight=主角数字。单项时为超大英雄数字；竖屏自动纵向堆叠。",
      ["kpi", "number", "data", "finance"],
      ACCENT_PARAM,
      "kpi-counter",
    ),
    official(
      "motion",
      "motion-compare-split",
      "双栏对比 VS (Compare Split)",
      "A/B 双栏对比：columns=[左栏标题, 右栏标题]，items[].side=left|right 指定归属（不填则前一半左、后一半右），label=要点，detail=说明，value+unit=可选数值，highlight=重点行。竖屏自动上下排布。",
      ["compare", "versus", "split", "explainer"],
      ACCENT_PARAM,
      "compare-split",
    ),
    official(
      "motion",
      "motion-timeline-axis",
      "事件时间轴 (Timeline Axis)",
      "按时间依次点亮的事件轴：items[].label=时间（年份/日期），detail=事件描述，highlight=关键节点（带呼吸光环）。横屏为水平轴，竖屏自动切换为垂直轴；点亮节奏随卡片时长自适应。",
      ["timeline", "history", "events", "chronology"],
      ACCENT_PARAM,
      "timeline-axis",
    ),
    official(
      "motion",
      "motion-line-chart",
      "动态折线趋势 (Line Chart)",
      "单序列趋势图：items[].label=横轴刻度，value=数值，highlight+detail=标注气泡；unit=单位，footnote=数据来源。单调三次曲线绘制（不过冲），自动计算整齐刻度与面积渐变。",
      ["chart", "line", "trend", "data"],
      ACCENT_PARAM,
      "line-chart",
    ),

    // Themes
    official(
      "theme",
      "theme-editorial-paper",
      "编辑室纸白主题",
      "暖白纸张底 #f3efe6 + 墨黑衬线标题 + 编辑红强调 #d6402b，Vox / 经济学人式数据解读风格。建议搭配 effect-paper-texture。",
      ["light", "editorial", "paper", "data"],
    ),
    official(
      "theme",
      "theme-documentary-noir",
      "纪录片暗金主题",
      "近黑底 + 古金 #c9a45c 细描边 + 衬线大标题，几乎直角卡片，适合历史与人文纪录片。建议搭配暖调、胶片颗粒、暗角与遮幅。",
      ["dark", "documentary", "history", "gold"],
    ),
    official(
      "theme",
      "theme-blackboard-math",
      "黑板学术蓝主题",
      "黑板深灰底 + 数学蓝 #58c4dd / 粉笔黄 #f4d35e 双强调色 + 衬线标题，适合论文拆解、数学与理工科普。",
      ["dark", "academic", "math", "science"],
    ),
    official(
      "theme",
      "theme-swiss-mono",
      "瑞士极简主题",
      "纯白底 + 黑色粗体无衬线 + 瑞士红 #e30613，零圆角零阴影的国际主义排版，适合竖屏知识与品牌短视频。",
      ["light", "swiss", "minimal", "vertical"],
    ),

    // Templates
    official(
      "template",
      "template-history-documentary",
      "历史纪录片模板",
      "东亚 DEM 地图 + 纪录片暗金主题：章节过场 → 地点身份条推镜 → 事件时间轴 → 引文高亮，含水墨晕染转场与 2.35:1 遮幅。",
      ["history", "documentary", "map", "timeline"],
    ),
    official(
      "template",
      "template-data-explainer",
      "财经数据解读模板",
      "编辑室纸白主题 + 纸张纹理：章节开篇 → KPI 大数字 → 折线趋势（带标注）→ 双栏对比，所有数字均为可替换示例数据。",
      ["data", "finance", "editorial", "chart"],
    ),
    official(
      "template",
      "template-paper-breakdown",
      "论文拆解模板",
      "黑板学术蓝主题 + 极光背景：论文封面 → 摘要荧光笔精读 → 核心公式拆解 → 方法对比。",
      ["paper", "academic", "ai", "formula"],
    ),
    official(
      "template",
      "template-vertical-knowledge",
      "9:16 竖屏知识模板",
      "1080×1920 瑞士极简主题：3 秒钩子 → 大数字 → 英雄数字 → 竖向对比，全程上推转场，布局已避让抖音/快手安全区。",
      ["vertical", "9:16", "short-video", "knowledge"],
    ),

    // Transitions
    official(
      "transition",
      "transition-whip-pan",
      "甩镜模糊 (Whip Pan)",
      "高速甩镜的方向性运动拖影，在切点达到峰值，适合快节奏段落衔接。",
      ["whip", "motion-blur", "fast", "energy"],
      { direction: { type: "select", label: "甩动方向", default: "left", options: ["left", "right"] } },
    ),
    official(
      "transition",
      "transition-slide-up",
      "向上推入 (Slide Up)",
      "画面自下而上推入并带强调色切线，竖屏短视频的标准翻页节奏。",
      ["slide", "vertical", "9:16", "push"],
      { accentColor: { type: "color", label: "切线颜色", default: "#e30613" } },
    ),
    official(
      "transition",
      "transition-ink-wash",
      "水墨晕染 (Ink Wash)",
      "多点有机墨团晕开直至满屏，再从墨色中化出下一场，适合历史、国风与章节切换。",
      ["ink", "organic", "history", "chinese"],
      { inkColor: { type: "color", label: "墨色", default: "#0d0b09" } },
    ),

    // Effects
    official(
      "effect",
      "effect-paper-texture",
      "纸张纹理底 (Paper Texture)",
      "确定性静态纸张底纹（细齿噪点 + 纤维 + 暖色边缘），为无地图画布提供印刷质感；地图工程可调低 opacity 作为罩纹。",
      ["paper", "texture", "background", "editorial"],
      {
        tone: { type: "color", label: "纸色", default: "#f3efe6" },
        grain: { type: "number", label: "纹理强度", default: 0.5, min: 0, max: 1, step: 0.05 },
        opacity: { type: "number", label: "不透明度", default: 1, min: 0, max: 1, step: 0.05 },
      },
    ),
    official(
      "effect",
      "effect-aurora-gradient",
      "极光渐变底 (Aurora Gradient)",
      "三团缓慢漂移的柔光色晕，替代单调纯色背景；按帧时间确定性计算，预览与导出一致。",
      ["aurora", "gradient", "background", "ambient"],
      {
        colorA: { type: "color", label: "色晕 A", default: "#4285f4" },
        colorB: { type: "color", label: "色晕 B", default: "#9b72cb" },
        colorC: { type: "color", label: "色晕 C", default: "#d96570" },
        intensity: { type: "number", label: "强度", default: 0.55, min: 0, max: 1, step: 0.05 },
        speed: { type: "number", label: "漂移速度", default: 0.12, min: 0, max: 1, step: 0.02 },
      },
    ),
    official(
      "effect",
      "effect-letterbox",
      "电影遮幅 (Letterbox)",
      "上下黑边遮幅至宽银幕比例；字幕绘制在遮幅之上，保证可读。竖屏工程自动忽略。",
      ["letterbox", "cinematic", "widescreen", "documentary"],
      {
        ratio: { type: "select", label: "画幅比例", default: "2.35:1", options: ["2.35:1", "2.39:1", "2:1", "1.85:1"] },
        color: { type: "color", label: "遮幅颜色", default: "#000000" },
      },
    ),

    // Built-in SVG Vector Icon Library (searchable via icons_search / GET /api/icons)
    official(
      "media",
      "iconpack-builtin-svg",
      "内置矢量图标库 (1,641 枚 SVG)",
      "包含 1,593 枚 Lucide 线性图标（ISC）与 48 枚 CC0 实心徽章图标，自动跟随主题色并支持同步 Path2D 渲染。AI 请调用 icons_search / GET /api/icons 按中英文关键词按需检索，再将图标 ID 填入动效卡片 `icon` 或场景 `iconStickers`。",
      ["svg", "icon", "vector", "lucide", "cc0", "sticker", "badge"],
    ),

    // Built-in Procedural DSP SFX Library (searchable via sfx_search / GET /api/sfx)
    official(
      "media",
      "sfxpack-builtin-dsp",
      "内置确定性音效库 (42 组 DSP SFX)",
      "包含 42 组覆盖转场、动效 UI、提示强调、纪录片历史与财经数据的 CC0-1.0 程序化合成音效，零体积膨胀且预览与导出一致。AI 请调用 sfx_search / GET /api/sfx 检索后填入卡片/贴纸/转场 `sfx` 或场景 `sfxEvents`（支持字幕关键词对齐）。",
      ["sfx", "audio", "sound", "whoosh", "pop", "drum", "cc0", "dsp"],
    ),
  ];
}

/**
 * Wave 2 official presets: 5 orthogonal motion components closing real-shot MP4 callouts,
 * structured takeaways, composition charts, multi-column benchmarks, and frameless kinetic emphasis.
 */
function OFFICIAL_PRESETS_WAVE2(): AssetRecord[] {
  const ACCENT_PARAM: Record<string, AssetParamDef> = {
    accentColor: { type: "color", label: "强调色（留空跟随主题）", default: "" },
  };
  return [
    official(
      "motion",
      "motion-callout-spotlight",
      "画面聚光灯标注 (Callout Spotlight)",
      "实拍/录屏/地图细节指哪打哪：target=[x,y] 归一化焦点坐标（0..1），targetRadius=聚光圈半径（0.02..0.45，默认 0.09），title=标注主标题，subtitle/body=说明，kicker=角标，items=1–3 条紧凑参数，backdropDim=四周压暗（默认 0.44）。自动避让画布边界拉出折线说明卡。",
      ["spotlight", "callout", "annotation", "video", "pointer", "real-shot"],
      ACCENT_PARAM,
      "callout-spotlight",
    ),
    official(
      "motion",
      "motion-bullet-list",
      "要点清单揭晓 (Bullet List)",
      "1–6 条核心要点逐条揭晓：title=标题，kicker=眉标，listStyle=numbered|check|bullet（默认 numbered），items[].label=要点，detail=补充说明，icon=可选矢量图标，highlight=强调该条，footnote=来源。适合口播总结、干货清单与复盘。",
      ["list", "bullet", "checklist", "takeaways", "summary"],
      ACCENT_PARAM,
      "bullet-list",
    ),
    official(
      "motion",
      "motion-donut-chart",
      "环形占比图 (Donut Chart)",
      "结构占比分布环图（2–7 项）：items[].label=分类名，value=数值（自动计算百分比），highlight=突出外移并居中展示该项占比，detail=补充标签；unit=数值单位，footnote=来源。横屏左右排布，竖屏自动上下排布。",
      ["chart", "donut", "pie", "share", "proportion", "data"],
      ACCENT_PARAM,
      "donut-chart",
    ),
    official(
      "motion",
      "motion-data-table",
      "多列对比表 (Data Table)",
      "2–6 列多维数据/参数横评表：columns=[列1标题, 列2标题, ...]，items[].label=首列行名，cells=[列2值, 列3值, ...]（也兼容 detail 用 `|` 分隔），highlight=高亮最优/目标行，icon=可选行图标，footnote=数据来源。适合论文消融实验、多模型横评与财报对比。",
      ["table", "benchmark", "matrix", "paper", "finance", "compare"],
      ACCENT_PARAM,
      "data-table",
    ),
    official(
      "motion",
      "motion-kinetic-callout",
      "无底框实拍爆字 (Kinetic Callout)",
      "专为实拍 MP4 与竖屏口播设计的无底框大字强调：kicker=顶部强调色药丸标签，title=2–12 字强冲击关键词（带遮罩弹入+手绘强调底线），subtitle=轻量半透明副标题条，icon=可选图标。anchor 支持任意角落/居中且自动对齐，不遮挡人物主体。",
      ["kinetic", "typography", "video", "real-shot", "vertical", "emphasis"],
      ACCENT_PARAM,
      "kinetic-callout",
    ),
    official(
      "motion",
      "motion-media-entrance",
      "素材出入场动效 (Media Entrance)",
      "适用于 videoClips 与 imageClips（PNG 抠图/截图/实拍）的统一出入场动效：enter/exit 支持 pop、slide-up/down/left/right、zoom-in/out、wipe-left/right/up、tilt-in、fade；支持 rounded/circle 遮罩与轮廓阴影。",
      ["media", "video", "image", "png", "enter", "exit", "pop", "wipe", "mask"],
      {
        enter: {
          type: "select",
          label: "入场动效",
          default: "pop",
          options: ["pop", "slide-up", "slide-left", "zoom-in", "wipe-left", "wipe-up", "tilt-in", "fade"],
        },
        mask: {
          type: "select",
          label: "遮罩形状",
          default: "rounded",
          options: ["rounded", "circle", "rect"],
        },
      },
    ),
    official(
      "motion",
      "motion-media-camera",
      "素材持续运镜 (Media Motion)",
      "适用于实拍视频与图片素材的持续确定性运镜：motion 支持 ken-burns-in/out（缓慢推拉）、pan-left/right/up/down（平移）、float（抠图悬浮）、handheld（微幅手持呼吸）、pulse（轻脉动），预览与导出严格同帧。",
      ["media", "camera", "ken-burns", "float", "handheld", "pan", "pulse", "video", "image"],
      {
        motion: {
          type: "select",
          label: "持续动态",
          default: "ken-burns-in",
          options: ["ken-burns-in", "ken-burns-out", "pan-left", "pan-right", "float", "handheld", "pulse"],
        },
        intensity: { type: "number", label: "动效强度", default: 1, min: 0.2, max: 2, step: 0.1 },
      },
    ),
    official(
      "motion",
      "motion-media-scroll",
      "长图自动滚屏 (Scroll-Y)",
      "适用于 imageClips（网页、代码、论文、规格书长截图）：设置 fit='scroll-y' 即可在片段时长内从上到下平滑滚屏展示，支持圆角、主题色描边、阴影与 wipe-up/slide-up 入场。",
      ["media", "image", "scroll", "screenshot", "webpage", "document"],
      {
        radius: { type: "number", label: "圆角半径", default: 16, min: 0, max: 36, step: 2 },
        enter: {
          type: "select",
          label: "入场方式",
          default: "wipe-up",
          options: ["wipe-up", "slide-up", "fade", "none"],
        },
      },
    ),
    official(
      "motion",
      "motion-media-punchin",
      "关键词急推关键帧 (Keyframes Punch-in)",
      "适用于实拍口播与演示录屏：通过 keyframes 数组在指定 sec / pct 或字幕 keyword 节点做平滑缩放、位移、旋转与局部虚化（如在金句处 0.25s 急推至 1.26×）。",
      ["media", "keyframes", "punch-in", "zoom", "video", "real-shot", "keyword"],
      {
        scale: { type: "number", label: "推进倍率", default: 1.26, min: 1.1, max: 1.5, step: 0.02 },
        blurBg: { type: "number", label: "局部虚化(px)", default: 0, min: 0, max: 16, step: 1 },
      },
    ),
  ];
}
