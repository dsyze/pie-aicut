import { z } from "zod";
import { DEFAULT_THEME_TOKENS, OFFICIAL_THEME_TOKENS } from "./themes.js";
import { OFFICIAL_TEXT_STYLES } from "./text-style.js";

export const AssetKindSchema = z.enum([
  "template",
  "geopack",
  "motion",
  "textStyle",
  "transition",
  "effect",
  "media",
  "theme",
  "font",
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
  fallbackUrls: z.array(z.string().url()).optional(),
  fontFamily: z.string().optional(),
  weightRange: z.string().optional(),
  durationSec: z.number().positive().optional(),
  mood: z.string().optional(),
  bpm: z.number().positive().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
  sfxCategory: z.string().optional(),
  defaultVolume: z.number().min(0).max(2).optional(),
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

const CARD_COMMON_PARAMS: Record<string, AssetParamDef> = {
  accentColor: { type: "color", label: "强调色（留空跟随主题）", default: "" },
  scale: { type: "number", label: "单卡缩放倍率", default: 1, min: 0.6, max: 1.6, step: 0.05 },
};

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

  ...OFFICIAL_TEXT_STYLES.map(({ id, name, description }) =>
    official("textStyle", id, name, description, ["text", "talking-head", "口播", "花字", "字幕"]),
  ),

  // Motion Graphics Pack (legacy bundle summary + 5 individual self-documented card templates)
  {
    schemaVersion: 1,
    id: "motion-science-pack",
    kind: "motion",
    name: "AI 科普五大动效组件包",
    version: "1.0.0",
    description: "包含 title-hero、flow-steps、formula-callout、metric-bars、code-card 五类高可读动效卡片（各模板独立字段见对应 motion-title-hero / motion-formula-callout / motion-code-card / motion-flow-steps / motion-metric-bars）。",
    author: "Pie AICut Official",
    license: "GPL-3.0-or-later",
    tags: ["motion", "science", "formula", "code"],
    trustLevel: "builtin",
    source: "official",
    uri: "asset://official/motion-science-pack",
    installed: true,
    builtin: true,
  },
  official(
    "motion",
    "motion-title-hero",
    "开场主题主卡 (Title Hero)",
    "开场或重点概念大标题卡：title=主标题（最多一行自动缩字适应宽度），subtitle=副标题（可选），icon=可选左侧矢量图标 ID（来自 icons_search），anchor=锚点，accentColor=顶部色条与图标强调色，scale=单卡缩放倍率（0.6–1.6）。",
    ["motion", "science", "title", "hero"],
    CARD_COMMON_PARAMS,
    "title-hero",
  ),
  official(
    "motion",
    "motion-formula-callout",
    "公式拆解卡 (Formula Callout)",
    "居中高亮公式与变量拆解：title=卡片标题，subtitle=右上角出处/论文标签（可选），body=核心公式文本（居中大号等宽字体），items[].label=子项/变量符号，items[].detail=子项解释（底部分栏逐项滑入），scale=单卡缩放倍率。",
    ["motion", "science", "formula", "math", "paper"],
    CARD_COMMON_PARAMS,
    "formula-callout",
  ),
  official(
    "motion",
    "motion-code-card",
    "代码打字机卡片 (Code Card)",
    "macOS 窗口风代码展示卡（逐字符打字机揭示+行号）：title=顶部窗口文件名（默认 snippet.ts），body=多行代码字符串（用 \\n 换行），anchor=锚点，accentColor=边框强调色，scale=单卡缩放倍率。",
    ["motion", "science", "code", "snippet", "typewriter"],
    CARD_COMMON_PARAMS,
    "code-card",
  ),
  official(
    "motion",
    "motion-flow-steps",
    "步骤流程图 (Flow Steps)",
    "横向多步流程图（随卡片进度依次高亮节点与连线箭头）：title=主标题，subtitle=副标题（可选），items[].label=步骤名，items[].detail=步骤说明（可选），items[].icon=可选步骤矢量图标 ID，scale=单卡缩放倍率。",
    ["motion", "science", "flow", "steps", "pipeline"],
    CARD_COMMON_PARAMS,
    "flow-steps",
  ),
  official(
    "motion",
    "motion-metric-bars",
    "横向柱状对比条 (Metric Bars)",
    "紧凑横向柱状对比卡（数字递增+进度条增长）：title=图表标题，items[].label=条目名，items[].value=数值（决定条形长度比例），items[].highlight=是否用主题强调色高亮，items[].icon=可选条目图标 ID，scale=单卡缩放倍率。",
    ["motion", "science", "chart", "bars", "metrics"],
    CARD_COMMON_PARAMS,
    "metric-bars",
  ),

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
  official(
    "theme",
    "theme-gemini-obsidian",
    "Gemini 极客暗调主题",
    "黑曜石底色 #131314 + 柔蓝强调色 #a8c7fa，适合 AI 与技术科普视频。可通过 project.themeOverrides 局部覆盖下述 paramsSchema 令牌。",
    ["gemini", "dark", "tech"],
    themeParamsSchema("theme-gemini-obsidian"),
  ),
  official(
    "theme",
    "theme-parchment-antique",
    "羊皮纸古图主题",
    "暖羊皮纸与墨棕晕渲配色，适合古代史与地理纪录片。可通过 project.themeOverrides 局部覆盖下述 paramsSchema 令牌。",
    ["parchment", "history", "antique"],
    themeParamsSchema("theme-parchment-antique"),
  ),

  // ───────────────────────── Official Presets · Wave 1 & Wave 2 ─────────────────────────
  ...OFFICIAL_PRESETS_WAVE1(),
  ...OFFICIAL_PRESETS_WAVE2(),
  ...OFFICIAL_COURSE_FOCUS_KIT(),
  ...OFFICIAL_FAST_CUT_KIT(),
];

function themeParamsSchema(themeId: string): Record<string, AssetParamDef> {
  const tok = OFFICIAL_THEME_TOKENS[themeId] ?? DEFAULT_THEME_TOKENS;
  return {
    canvas: { type: "color", label: "无地图画布底色", default: tok.canvas },
    surface: { type: "string", label: "卡片主背景 (rgba/hex)", default: tok.surface },
    text: { type: "color", label: "主文字色", default: tok.text },
    accent: { type: "color", label: "主强调色", default: tok.accent },
    accent2: { type: "color", label: "次强调色", default: tok.accent2 },
    radius: { type: "number", label: "卡片圆角 (1080p px)", default: tok.radius, min: 0, max: 36, step: 1 },
    borderWidth: { type: "number", label: "卡片描边宽度 (1080p px)", default: tok.borderWidth, min: 0, max: 6, step: 0.5 },
    cardScale: { type: "number", label: "全局卡片尺寸倍率", default: tok.cardScale, min: 0.7, max: 1.5, step: 0.05 },
    fontScale: { type: "number", label: "卡片内字号倍率", default: tok.fontScale, min: 0.75, max: 1.5, step: 0.05 },
    captionScale: { type: "number", label: "底部字幕字号倍率", default: tok.captionScale, min: 0.7, max: 1.6, step: 0.05 },
    fontDisplay: { type: "string", label: "标题显示字体栈", default: tok.fontDisplay },
    quoteFont: { type: "select", label: "引文字体风格", default: tok.quoteFont, options: ["serif", "sans"] },
  };
}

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
  const ACCENT_PARAM = CARD_COMMON_PARAMS;
  return [
    // Motion · Editorial pack (card.template = entry)
    official(
      "motion",
      "motion-chapter-card",
      "章节过场卡 (Chapter Card)",
      "全屏章节标题页：kicker=章节号（如「第一章 · 01」，数字会放大成背景水印），title=章节名（遮罩逐行上升），subtitle=导语。anchor=center 时省略/0 默认 0.96 遮罩，传 backdropDim(0.05..0.9) 可精确控制半透明遮罩透出底图（params.backdropOpacity=0 可全透明）；非 center 锚点为紧凑章节角标并自动避让 2.35:1 遮幅黑边。",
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
      themeParamsSchema("theme-editorial-paper"),
    ),
    official(
      "theme",
      "theme-documentary-noir",
      "纪录片暗金主题",
      "近黑底 + 古金 #c9a45c 细描边 + 衬线大标题，几乎直角卡片，适合历史与人文纪录片。建议搭配暖调、胶片颗粒、暗角与遮幅。",
      ["dark", "documentary", "history", "gold"],
      themeParamsSchema("theme-documentary-noir"),
    ),
    official(
      "theme",
      "theme-blackboard-math",
      "黑板学术蓝主题",
      "黑板深灰底 + 数学蓝 #58c4dd / 粉笔黄 #f4d35e 双强调色 + 衬线标题，适合论文拆解、数学与理工科普。",
      ["dark", "academic", "math", "science"],
      themeParamsSchema("theme-blackboard-math"),
    ),
    official(
      "theme",
      "theme-swiss-mono",
      "瑞士极简主题",
      "纯白底 + 黑色粗体无衬线 + 瑞士红 #e30613，零圆角零阴影的国际主义排版，适合竖屏知识与品牌短视频。",
      ["light", "swiss", "minimal", "vertical"],
      themeParamsSchema("theme-swiss-mono"),
    ),
    official(
      "theme",
      "theme-apple-keynote",
      "Apple 发布会亮白主题",
      "浅灰白底 #f5f5f7 + 纯白大圆角卡片（22px）+ 柔和弥散阴影 + Apple 系统蓝 #0071e3，适合产品发布、软件录屏演示与科技评测。",
      ["light", "apple", "keynote", "product", "tutorial", "clean"],
      themeParamsSchema("theme-apple-keynote"),
    ),
    official(
      "theme",
      "theme-apple-pro-dark",
      "Apple Pro 暗黑主题",
      "纯黑底 #000000 + 深钛灰卡片 #1d1d1f + 亮蓝 #2997ff / 极光紫点缀 + 大圆角高对比白字，适合 AI/硬件发布会与深色 IDE 代码演示。",
      ["dark", "apple", "pro", "keynote", "tech", "code"],
      themeParamsSchema("theme-apple-pro-dark"),
    ),
    official(
      "theme",
      "theme-linear-midnight",
      "Linear 极客暗夜主题",
      "极暗底 #09090b + 1px 细高光描边 + 紫蓝微光（#818cf8 / #c084fc），适合开发者工具、SaaS 录屏与系统架构讲解。",
      ["dark", "linear", "saas", "developer", "modern", "tech"],
      themeParamsSchema("theme-linear-midnight"),
    ),
    official(
      "theme",
      "theme-notion-warm",
      "Notion 暖白笔记主题",
      "暖白底 #fbfbfa + 柔和暖灰卡片 #f3f2ee + 珊瑚红与淡黄荧光笔标记，适合知识口播、读书笔记与方法论分享。",
      ["light", "notion", "notes", "knowledge", "warm", "talking-head"],
      themeParamsSchema("theme-notion-warm"),
    ),
    official(
      "theme",
      "theme-vox-journal",
      "Vox 信息图杂志主题",
      "暖米报刊底 #f7f4eb + 炭黑超粗标题 + 标志性亮黄 #f4d03f 荧光笔与硬朗小圆角，适合科普、商业故事与数据新闻。",
      ["light", "vox", "journal", "explainer", "infographic", "data"],
      themeParamsSchema("theme-vox-journal"),
    ),
    official(
      "theme",
      "theme-cyber-neon",
      "霓虹数据科技主题",
      "深靛底 #070b18 + 霓虹青 #00f0ff / 玫红 #ff2e93 高饱和对比，适合短视频开场钩子、性能跑分对比与 AI 热点快讯。",
      ["dark", "cyber", "neon", "benchmark", "shorts", "ai"],
      themeParamsSchema("theme-cyber-neon"),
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
      "内置确定性音效库 (84 组 DSP SFX)",
      "包含 84 组覆盖转场、动效 UI、提示强调、纪录片历史、财经数据、科技故障、口播综艺与拟音质感的 CC0-1.0 程序化合成音效，零体积膨胀且预览与导出一致。AI 请调用 sfx_search / GET /api/sfx 检索后填入卡片/贴纸/转场 `sfx` 或场景 `sfxEvents`（支持字幕关键词对齐）。",
      ["sfx", "audio", "sound", "whoosh", "pop", "drum", "glitch", "comedy", "foley", "cc0", "dsp"],
    ),
  ];
}

/**
 * Wave 2 official presets: 5 orthogonal motion components closing real-shot MP4 callouts,
 * structured takeaways, composition charts, multi-column benchmarks, and frameless kinetic emphasis.
 */
/**
 * Course Focus Kit: frame-level lenses + tutorial annotations for screen recordings, code and
 * paper walkthroughs. All coordinates are normalized frame coords (0..1), matching `regionBox`
 * and `layout_dump` normBoxes so agents can aim precisely.
 */
function OFFICIAL_COURSE_FOCUS_KIT(): AssetRecord[] {
  return [
    official(
      "effect",
      "effect-magnifier",
      "放大镜 (Magnifier)",
      "画面级放大镜：对完整合成帧（地图/动效卡/代码/录屏/实拍）采样放大。放在 scene.effects 并用 from/to 控制出现时段。params：x,y=放大点（0..1），zoom=倍率（默认 2），radius=镜片半径（占短边比例，默认 0.16），toX/toY=可选平滑移动到的新位置，lensX/lensY=可选「细节气泡」模式（镜片显示在别处并拉出引导线），shape=circle|rounded，label=镜片下方说明，borderColor=镜框色。字幕始终不被放大。",
      ["magnifier", "zoom", "lens", "course", "tutorial", "focus"],
      {
        x: { type: "number", label: "放大点 X", default: 0.38, min: 0, max: 1, step: 0.01 },
        y: { type: "number", label: "放大点 Y", default: 0.42, min: 0, max: 1, step: 0.01 },
        toX: { type: "number", label: "移动到 X", default: 0.62, min: 0, max: 1, step: 0.01 },
        toY: { type: "number", label: "移动到 Y", default: 0.55, min: 0, max: 1, step: 0.01 },
        zoom: { type: "number", label: "放大倍率", default: 2, min: 1.2, max: 5, step: 0.1 },
        radius: { type: "number", label: "镜片半径", default: 0.16, min: 0.06, max: 0.4, step: 0.01 },
        shape: { type: "select", label: "镜片形状", default: "circle", options: ["circle", "rounded"] },
        borderColor: { type: "color", label: "镜框颜色", default: "#ffffff" },
      },
    ),
    official(
      "effect",
      "effect-focus-zoom",
      "局部推镜 (Focus Zoom)",
      "Screen Studio 式画面级推近：在 from/to 时段内整幅画面丝滑放大到 (x,y)，讲完自动缓动拉回。params：x,y=焦点（0..1），zoom=倍率（默认 1.8），easeSec=推拉时长（默认 0.6s），toX/toY=放大保持期间平移跟随（如跟着光标）。自动防止露出画面边界，字幕与遮幅保持不动。",
      ["zoom", "focus", "screen-recording", "course", "tutorial", "push-in"],
      {
        x: { type: "number", label: "焦点 X", default: 0.62, min: 0, max: 1, step: 0.01 },
        y: { type: "number", label: "焦点 Y", default: 0.4, min: 0, max: 1, step: 0.01 },
        zoom: { type: "number", label: "推进倍率", default: 1.8, min: 1.1, max: 4, step: 0.1 },
        easeSec: { type: "number", label: "推拉时长(s)", default: 0.6, min: 0.2, max: 2, step: 0.1 },
      },
    ),
    official(
      "motion",
      "motion-keystroke-badge",
      "快捷键徽章 (Keystroke Badge)",
      "软件/编程教程快捷键提示：items[].label=按键（如 Ctrl / Shift / P；cmd/shift/option/enter 等自动换成 ⌘ ⇧ ⌥ ↵ 符号），title=动作说明（如「打开命令面板」），kicker=软件名。键帽依次弹出后整体「按下」并点亮强调色；默认底部居中，竖屏自动堆叠。",
      ["keystroke", "shortcut", "keyboard", "tutorial", "software", "course"],
      CARD_COMMON_PARAMS,
      "keystroke-badge",
    ),
    official(
      "motion",
      "motion-cursor-click",
      "光标点击演示 (Cursor Click)",
      "动画鼠标按 points 顺序平滑划过：points[].x/y=归一化坐标（0..1），click=到达时是否点击（默认 true，带双层涟漪与按压缩放），label=停留时的气泡提示。时间自动按卡片时长均分，带淡色轨迹虚线。常与 effect-focus-zoom 的 toX/toY 搭配做镜头跟随。",
      ["cursor", "click", "mouse", "tutorial", "screen-recording", "course"],
      {
        accentColor: { type: "color", label: "涟漪颜色（留空跟随主题）", default: "" },
        scale: { type: "number", label: "单卡缩放倍率", default: 1, min: 0.6, max: 1.6, step: 0.05 },
      },
      "cursor-click",
    ),
    official(
      "motion",
      "motion-pen-annotate",
      "手绘标注笔 (Pen Annotate)",
      "老师红笔式手绘标注，笔画逐步勾勒：penShape=circle|box|underline|arrow|check|cross；circle/box 用 points[0..1] 作为对角（或 target+targetRadius），underline/arrow 用 points[0]→points[1]，check/cross 用 points[0] 为中心；title=手写风批注文字（箭头时写在箭尾）。默认使用主题警示色。",
      ["pen", "annotate", "marker", "circle", "arrow", "underline", "course"],
      {
        accentColor: { type: "color", label: "笔迹颜色（留空跟随主题）", default: "" },
        scale: { type: "number", label: "单卡缩放倍率", default: 1, min: 0.6, max: 1.6, step: 0.05 },
      },
      "pen-annotate",
    ),
    official(
      "template",
      "template-course-tutorial",
      "课程教程模板",
      "技术课程 / 软件教程示范：章节开场 → 代码卡 + 局部推镜 + 光标点击 → 放大镜细节气泡 + 手绘圈画 → 快捷键徽章，展示课程聚焦套件的完整用法。",
      ["course", "tutorial", "code", "screen-recording", "education"],
    ),
    official(
      "template",
      "template-talking-head",
      "实拍口播精剪模板（含去 NG 流程）",
      "真人实拍 / 口播长片精剪示例模板：展示 3 秒钩子、三路预处理去 NG（保留最后一遍顺畅 Take）、1.15× 景别推镜藏剪口、B-roll/大数字盖剪口与音频质检交付全流程。",
      ["talking-head", "real-shot", "ng-cut", "jump-cut", "vlog", "podcast", "aroll"],
    ),
  ];
}

/**
 * Fast-cut / keynote kit: kinetic typography, beat effects and real-motion transitions. Everything can be
 * placed on music beats (`{ beat: n }` anchors after `media_analyze_beats`) or on spoken words
 * (caption `words` + keyword anchors), and generated in bulk with the `kinetic_sequence` patch op.
 */
function OFFICIAL_FAST_CUT_KIT(): AssetRecord[] {
  return [
    official(
      "motion",
      "motion-kinetic-type",
      "快切发布会大字 (Kinetic Type)",
      "发布会 / 快切节奏大字组件，kineticMode 选择形态：word-slam=一拍一词全屏爆字（items[].label 逐个硬切，items[].at 可锚定 sec / 字幕关键词 / { beat: n } 节拍，未填则均分卡片时长；highlight=强调色；detail=词下小字）· stagger=标题逐字/逐词错落上浮（items[].label 为需要强调色的片段）· swap=title 为固定前缀、items[].label 轮换替换词（「更快 → 更强 → 更薄」）· hero-number=巨型数字滚动（items[].value + unit，label 为说明；多项时依次切换并从上一值滚动）· mask=巨型镂空字（底色铺满、画面从字里透出，结尾自动穿字转场）。backdrop=none|canvas|accent|invert|alternate 控制全屏底色（alternate 黑白逐词反转）；tempo 加速内部动画；enter/exit 可设 cut 硬切。",
      ["kinetic", "typography", "keynote", "fast-cut", "word-slam", "beat", "launch", "reels"],
      {
        ...CARD_COMMON_PARAMS,
        kineticMode: {
          type: "select",
          label: "形态",
          default: "word-slam",
          options: ["word-slam", "stagger", "swap", "hero-number", "mask"],
        },
        backdrop: {
          type: "select",
          label: "全屏底色",
          default: "none",
          options: ["none", "canvas", "accent", "invert", "alternate"],
        },
        tempo: { type: "number", label: "动画速度倍率", default: 1, min: 0.25, max: 4, step: 0.25 },
      },
      "kinetic-type",
    ),
    // Real-motion transitions (re-project the actual frame on both sides of the cut)
    official(
      "transition",
      "transition-zoom-through",
      "穿梭推镜 (Zoom Through)",
      "真实画面级穿梭：上一镜头加速放大 + 径向模糊 + 中心光晕冲向切点，下一镜头从放大状态带模糊回落。适合发布会章节切换与快切高潮。durationSec 建议 0.3–0.6。",
      ["zoom", "punch", "fast-cut", "keynote", "motion-blur", "energy"],
      {
        amount: { type: "number", label: "放大幅度", default: 3.2, min: 0.5, max: 8, step: 0.1 },
        flash: { type: "number", label: "光晕强度", default: 0.55, min: 0, max: 1, step: 0.05 },
      },
    ),
    official(
      "transition",
      "transition-whip-blur",
      "真甩镜 (Whip Blur)",
      "画面本身沿方向高速甩出并带方向运动模糊（空隙由环绕画面填充），下一镜头从反方向甩入减速，切点处模糊最强，读作一次连续运镜。适合快切与 vlog 节奏衔接。",
      ["whip", "motion-blur", "fast-cut", "pan", "energy"],
      {
        direction: { type: "select", label: "甩动方向", default: "left", options: ["left", "right", "up", "down"] },
        flash: { type: "number", label: "切点提亮", default: 0.18, min: 0, max: 1, step: 0.05 },
      },
    ),
    official(
      "transition",
      "transition-spin-blur",
      "旋转甩切 (Spin Blur)",
      "画面带旋转运动模糊与轻推进甩出，下一镜头反向旋入回正，适合动感快剪与产品多角度切换。",
      ["spin", "rotate", "motion-blur", "fast-cut", "dynamic"],
      {
        direction: { type: "select", label: "旋转方向", default: "cw", options: ["cw", "ccw"] },
        degrees: { type: "number", label: "旋转角度", default: 32, min: 5, max: 180, step: 1 },
      },
    ),
    official(
      "transition",
      "transition-flash-cut",
      "闪白硬切 (Flash Cut)",
      "把硬切藏进一次闪白：切点前快速曝亮、切点后迅速回落，并带轻微推进。发布会「砰」一下换镜头的经典手法，durationSec 建议 0.12–0.3。",
      ["flash", "cut", "keynote", "impact", "fast-cut"],
      {
        flash: { type: "number", label: "闪白强度", default: 0.95, min: 0, max: 1, step: 0.05 },
        flashColor: { type: "color", label: "闪光颜色", default: "#ffffff" },
      },
    ),
    // Beat effects (scene.effects with from/to windows, typically on `{ beat: n }`)
    official(
      "effect",
      "effect-flash",
      "卡点闪光 (Beat Flash)",
      "在 from 时刻闪一下并快速衰减（覆盖字幕与转场之上）。params：intensity=峰值（默认 0.85），decaySec=衰减时长（默认 0.22），color=#rrggbb 或 theme-accent。放在 scene.effects 并用 from={ beat: n } 精确卡点；to 留空默认 0.4s。",
      ["flash", "beat", "hit", "fast-cut", "keynote"],
      {
        intensity: { type: "number", label: "闪光强度", default: 0.85, min: 0, max: 1, step: 0.05 },
        decaySec: { type: "number", label: "衰减时长(s)", default: 0.22, min: 0.02, max: 3, step: 0.02 },
        color: { type: "color", label: "闪光颜色", default: "#ffffff" },
      },
    ),
    official(
      "effect",
      "effect-shake",
      "卡点震屏 (Camera Shake)",
      "画面级震屏：对完整合成帧做确定性抖动（字幕不抖），默认在 from→to 窗口内衰减。params：amplitude=幅度（1080p px，默认 18），frequency=频率 Hz（默认 16），rotationDeg=旋转抖动（默认 0.8），mode=decay|sustain。",
      ["shake", "impact", "beat", "fast-cut", "bass-drop"],
      {
        amplitude: { type: "number", label: "幅度(px)", default: 18, min: 0, max: 120, step: 1 },
        frequency: { type: "number", label: "频率(Hz)", default: 16, min: 1, max: 40, step: 1 },
        rotationDeg: { type: "number", label: "旋转抖动(°)", default: 0.8, min: 0, max: 10, step: 0.1 },
        mode: { type: "select", label: "包络", default: "decay", options: ["decay", "sustain"] },
      },
    ),
    official(
      "effect",
      "effect-zoom-punch",
      "卡点急推 (Zoom Punch)",
      "画面级瞬时推近再回弹：from 时刻 attackSec 内冲到 amount 倍，releaseSec 内回落（hold>0 时保持在该比例直到窗口结束）。params：amount（默认 1.15），x,y=焦点（0..1），attackSec（0.05），releaseSec（0.35），hold（0..1）。与 effect-focus-zoom 可叠加。",
      ["zoom", "punch", "beat", "fast-cut", "push-in"],
      {
        amount: { type: "number", label: "推进倍率", default: 1.15, min: 1, max: 3, step: 0.01 },
        x: { type: "number", label: "焦点 X", default: 0.5, min: 0, max: 1, step: 0.01 },
        y: { type: "number", label: "焦点 Y", default: 0.5, min: 0, max: 1, step: 0.01 },
        releaseSec: { type: "number", label: "回弹时长(s)", default: 0.35, min: 0.02, max: 4, step: 0.01 },
        hold: { type: "number", label: "保持比例", default: 0, min: 0, max: 1, step: 0.05 },
      },
    ),
    official(
      "effect",
      "effect-strobe",
      "频闪反色 (Strobe)",
      "在窗口内按 rateHz 频闪：mode=invert 反色 / flash 闪白 / black 黑闪，duty=亮相占空比。适合高潮段落、倒计时与炸点，建议窗口 ≤ 0.6s。",
      ["strobe", "invert", "flash", "beat", "drop"],
      {
        mode: { type: "select", label: "频闪方式", default: "invert", options: ["invert", "flash", "black"] },
        rateHz: { type: "number", label: "频率(Hz)", default: 12, min: 1, max: 30, step: 1 },
        duty: { type: "number", label: "占空比", default: 0.5, min: 0.1, max: 0.9, step: 0.05 },
      },
    ),
    official(
      "template",
      "template-fast-cut-launch",
      "快切发布会模板：如何使用 Pie AICut",
      "16:9 Apple Pro 暗黑发布会快切示例：一拍一词爆字钩子 → 镂空大字穿梭揭幕 → 轮换词 → 巨型数字 → 3 步上手快切 → 能力清单 → 收尾。全片锚定 BGM 节拍网格（{ beat: n }），演示 kinetic-type 五种形态、卡点闪光/震屏/急推/频闪、真甩镜/穿梭/闪白转场与卡拉 OK 逐词字幕。",
      ["fast-cut", "keynote", "launch", "beat", "kinetic", "tutorial", "product"],
    ),
  ];
}

function OFFICIAL_PRESETS_WAVE2(): AssetRecord[] {
  const ACCENT_PARAM = CARD_COMMON_PARAMS;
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

// Use the artist's catalog title and ISRC. Light Thought var 1 has a legacy "var 3" ID3 tag.
const lifestyleBgm = [
  {
    id: "bgm-km-light-thought-var-1", title: "Light Thought var 1", isrc: "USUAN1200006",
    name: "轻声讲述 · Light Thought var 1", description: "轻柔电钢琴，适合人声较密的讲述和家庭日常。",
    mood: "温馨", bpm: 133, tags: ["bgm", "audio", "lifestyle", "cc-by", "温馨", "电钢琴", "口播", "日常", "母婴"],
    entry: "light-thought-var-1.mp3", durationSec: 162.48, sizeBytes: 6501471,
    sha256: "648957823d64878102177d5af952135da6f0d675e41adca5c1003333c2c9ce97",
  },
  {
    id: "bgm-km-laid-back-guitars", title: "Laid Back Guitars", isrc: "USUAN1100181",
    name: "午后双吉他 · Laid Back Guitars", description: "两把吉他交织，适合舒缓的生活分享或亲子故事。",
    mood: "温馨", bpm: 85, tags: ["bgm", "audio", "lifestyle", "cc-by", "温馨", "舒缓", "双吉他", "生活", "母婴"],
    entry: "laid-back-guitars.mp3", durationSec: 244.07, sizeBytes: 3906145,
    sha256: "98e25c4618daf6bd6193e4f9dcbc005f6867cf0ba600fac44cca64ddb9a1d450",
  },
  {
    id: "bgm-km-montauk-point", title: "Montauk Point", isrc: "USUAN1400013",
    name: "海岸日常 · Montauk Point", description: "吉他、贝斯与鼓铺出轻松节奏，适合生活记录和外景过场。",
    mood: "轻松", bpm: 118, tags: ["bgm", "audio", "lifestyle", "cc-by", "轻松", "吉他", "生活", "日常", "贝斯"],
    entry: "montauk-point.mp3", durationSec: 219.72, sizeBytes: 8790864,
    sha256: "bba425149807011f6a9cfd1db38bb06cab3d0e82e8a1d9ecaf280f71e5fc2b1b",
  },
  {
    id: "bgm-km-carefree", title: "Carefree", isrc: "USUAN1400037",
    name: "无忧时光 · Carefree", description: "尤克里里与马林巴交替，适合亲子片段和轻快的产品演示。",
    mood: "轻快", bpm: 96, tags: ["bgm", "audio", "lifestyle", "cc-by", "轻快", "尤克里里", "生活", "亲子", "美妆"],
    entry: "carefree.mp3", durationSec: 205.14, sizeBytes: 6566713,
    sha256: "8433b770a630d9b1594fd484442c677907ece899a4d149954cd2e74fd733e311",
  },
  {
    id: "bgm-km-life-of-riley", title: "Life of Riley", isrc: "USUAN1400054",
    name: "闲适生活 · Life of Riley", description: "明亮轻松的流行节奏，适合日常好物和美妆口播。",
    mood: "轻松", bpm: 102, tags: ["bgm", "audio", "lifestyle", "cc-by", "轻松", "日常", "生活", "美妆", "轻快"],
    entry: "life-of-riley.mp3", durationSec: 235.36, sizeBytes: 7533831,
    sha256: "1916f05cd1860949f9241e17966d334c39852b531329e4a05802720bb154c564",
  },
  {
    id: "bgm-km-cheery-monday", title: "Cheery Monday", isrc: "USUAN1700065",
    name: "明快周一 · Cheery Monday", description: "钢琴与拍手节奏鲜明，适合短开场、步骤和节奏转场。",
    mood: "欢快", bpm: 102, tags: ["bgm", "audio", "lifestyle", "cc-by", "欢快", "钢琴", "轻快", "美妆", "拍手"],
    entry: "cheery-monday.mp3", durationSec: 80.22, sizeBytes: 2569352,
    sha256: "841afe54871ec09fc0655ab4009222027c1679e17f653f82540dca4e98ebec3e",
  },
].map<AssetRecord>(({ title, isrc, ...track }) => ({
  ...track,
  schemaVersion: 1, kind: "media", version: "1.0.0",
  author: "Kevin MacLeod (incompetech.com)", license: "CC-BY-4.0",
  attribution: `"${title}" by Kevin MacLeod (https://incompetech.com/music/royalty-free/index.html?isrc=${isrc}) · CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/)`,
  downloadUrl: `https://incompetech.com/music/royalty-free/mp3-royaltyfree/${encodeURIComponent(title)}.mp3`,
  trustLevel: "data", source: "official", uri: `asset://official/${track.id}`, installed: false, builtin: false,
}));

const talkingHeadStickers: AssetRecord[] = [
  {
    id: "sticker-variety-sweat-drops",
    name: "综艺汗珠 · Sweat Drops",
    description: "扁平手绘综艺贴纸：三滴蓝汗珠，适合尴尬、无语、吐槽反应。",
    entry: "sticker-variety-sweat-drops.png",
    sizeBytes: 140319,
    sha256: "d63f66de24c4539caba4beebc5bfc6d9abfc759033863b1e0401755142a1ced1",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "sweat", "awkward", "汗珠", "无语", "尴尬", "综艺", "口播"],
  },
  {
    id: "sticker-variety-double-bang",
    name: "综艺双感叹号 · !!",
    description: "扁平手绘综艺贴纸：红黄双感叹号，适合重点强调、震惊、反转瞬间。",
    entry: "sticker-variety-double-bang.png",
    sizeBytes: 200551,
    sha256: "513ee9db1e1a40e8913449524f5be10043850b20731118ff4323e7269c4e9ebd",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "exclamation", "emphasis", "感叹号", "重点", "震惊", "综艺", "口播"],
  },
  {
    id: "sticker-variety-curved-arrow",
    name: "综艺弯曲箭头 · Curved Arrow",
    description: "扁平手绘综艺贴纸：橙色弯曲箭头，适合指向画中画、产品细节或重点文案。",
    entry: "sticker-variety-curved-arrow.png",
    sizeBytes: 125743,
    sha256: "7c323b4568bc3d99d77871d51200a95c24575846f42174c0d94d4f9bd5f76358",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "arrow", "pointer", "箭头", "指向", "引导", "综艺", "口播"],
  },
  {
    id: "sticker-variety-thumbs-up",
    name: "综艺点赞 · Thumbs Up",
    description: "扁平手绘综艺贴纸：点赞大拇指配星芒，适合好物推荐、实测好评与认同。",
    entry: "sticker-variety-thumbs-up.png",
    sizeBytes: 217786,
    sha256: "d0e23a8a9e6d3ba88f37b68932ee55462e7ee54cbdcc66666dc3e4d7fd22d127",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "thumbs-up", "like", "点赞", "推荐", "好评", "综艺", "口播"],
  },
  {
    id: "sticker-variety-question-mark",
    name: "综艺困惑问号 · ?!",
    description: "扁平手绘综艺贴纸：紫蓝撞色 ?! 问号感叹号，适合疑惑、反问与剧情反转。",
    entry: "sticker-variety-question-mark.png",
    sizeBytes: 216643,
    sha256: "d21ff74460898ab958c108875d979e4cc6d24a90a6c3f268c9fa19e69df36d74",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "question", "confused", "问号", "疑惑", "反转", "综艺", "口播"],
  },
  {
    id: "sticker-variety-fire",
    name: "综艺小火苗 · Fire",
    description: "扁平手绘综艺贴纸：红橙黄层次火焰，适合高能干货、爆款热点与情绪升温。",
    entry: "sticker-variety-fire.png",
    sizeBytes: 214978,
    sha256: "6809f4ae7c4a8c1383789739e6a843e6ded673af35a6019bfa2e293334b11e6c",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "fire", "hot", "火焰", "热门", "高能", "干货", "综艺", "口播"],
  },
  {
    id: "sticker-variety-crown",
    name: "综艺小皇冠 · Crown",
    description: "扁平手绘综艺贴纸：金色三尖小皇冠，适合 Top 1 榜单、冠军单品与强烈推荐。",
    entry: "sticker-variety-crown.png",
    sizeBytes: 175212,
    sha256: "a5d9d80e32253737f7f9f99ab90766ffac8830f0b9dac77955c9e8747f708740",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "crown", "top", "皇冠", "第一", "冠军", "推荐", "综艺", "口播"],
  },
  {
    id: "sticker-variety-heart",
    name: "综艺红心 · Heart",
    description: "扁平手绘综艺贴纸：草莓粉饱满红心，适合种草、喜欢与温暖瞬间。",
    entry: "sticker-variety-heart.png",
    sizeBytes: 174958,
    sha256: "45c344afb633243bde2ccf6062ce4ad3c29de18c245448b713cef1917b6126a7",
    tags: ["sticker", "talking-head", "variety", "hand-drawn", "heart", "love", "爱心", "喜欢", "种草", "综艺", "口播"],
  },
  {
    id: "sticker-3d-sweat-drops",
    name: "3D软胶汗珠 · Sweat Drops",
    description: "轻 3D 磨砂软胶贴纸：三滴蓝汗珠，无白边悬浮立体质感，适合精致生活/母婴/测评口播。",
    entry: "sticker-3d-sweat-drops.png",
    sizeBytes: 136723,
    sha256: "cd536f0b7b93a9b4105e17880457db0f6bbb62a8d3c48586c514c042cd45d98f",
    tags: ["sticker", "talking-head", "3d", "soft-3d", "clay", "sweat", "awkward", "汗珠", "无语", "尴尬", "软胶", "口播"],
  },
  {
    id: "sticker-3d-double-bang",
    name: "3D软胶双感叹号 · !!",
    description: "轻 3D 磨砂软胶贴纸：红黄双感叹号，无白边悬浮立体质感，适合重点提示与节奏强调。",
    entry: "sticker-3d-double-bang.png",
    sizeBytes: 156265,
    sha256: "49708d46f3e2d42650a3b9d1b15e31709ca105ab9a7bfd792970f49c02a36430",
    tags: ["sticker", "talking-head", "3d", "soft-3d", "clay", "exclamation", "emphasis", "感叹号", "重点", "震惊", "软胶", "口播"],
  },
  {
    id: "sticker-3d-curved-arrow",
    name: "3D软胶弯曲箭头 · Curved Arrow",
    description: "轻 3D 磨砂软胶贴纸：橙色弯曲箭头，无白边悬浮立体质感，适合画中画与产品细节引导。",
    entry: "sticker-3d-curved-arrow.png",
    sizeBytes: 121378,
    sha256: "0a333358d39ec5d6572b9d3c1587dffc89c7598336c365a6fd978f04adf3235c",
    tags: ["sticker", "talking-head", "3d", "soft-3d", "clay", "arrow", "pointer", "箭头", "指向", "引导", "软胶", "口播"],
  },
  {
    id: "sticker-3d-thumbs-up",
    name: "3D软胶点赞 · Thumbs Up",
    description: "轻 3D 磨砂软胶贴纸：点赞手势配金星，无白边悬浮立体质感，适合实测推荐与好评。",
    entry: "sticker-3d-thumbs-up.png",
    sizeBytes: 179572,
    sha256: "ab1584c36374d1b852ae11799f2e7cc0463e4cadeb74a4edf50b02fdb5ffe393",
    tags: ["sticker", "talking-head", "3d", "soft-3d", "clay", "thumbs-up", "like", "点赞", "推荐", "好评", "软胶", "口播"],
  },
].map<AssetRecord>((item) => ({
  ...item,
  schemaVersion: 1,
  kind: "media",
  version: "1.0.0",
  author: "Pie AICut Official",
  license: "CC0-1.0",
  downloadUrl: `https://github.com/dsyze/pie-aicut-assets/releases/download/stickers-v1.0.0/${item.entry}`,
  trustLevel: "data",
  source: "official",
  uri: `asset://official/${item.id}`,
  installed: false,
  builtin: false,
}));

/** Official catalog of downloadable fonts and music, including original files hosted by the composer. */
export const DOWNLOADABLE_OFFICIAL_ASSETS: readonly AssetRecord[] = [
  // Open-source SIL OFL 1.1 Fonts (WOFF2)
  {
    schemaVersion: 1,
    id: "font-noto-serif-sc",
    kind: "font",
    name: "思源宋体 Noto Serif SC（全字重）",
    version: "2.003",
    description:
      "Google/Adobe 开源思源宋体可变字体（SIL OFL 1.1），覆盖 200–900 全字重，历史纪录片标题、年份大字、地图地名与古籍引文首选。",
    author: "Google & Adobe",
    license: "SIL OFL 1.1",
    attribution: "Noto Serif SC — Copyright Google LLC & Adobe (SIL Open Font License 1.1)",
    entry: "NotoSerifSC-VF.woff2",
    fontFamily: "Noto Serif SC",
    weightRange: "200 900",
    sizeBytes: 11032584,
    tags: ["font", "serif", "chinese", "documentary", "history", "ofl", "variable"],
    trustLevel: "data",
    sha256: "4bf055173dff156b29805d679572a2a4bd692808fc05d1171b0c0fbd16dcd5e5",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/NotoSerifSC-VF.woff2",
    source: "official",
    uri: "asset://official/font-noto-serif-sc",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "font-noto-sans-sc",
    kind: "font",
    name: "思源黑体 Noto Sans SC（全字重）",
    version: "2.004",
    description:
      "Google/Adobe 开源思源黑体可变字体（SIL OFL 1.1），覆盖 100–900 全字重，高可读字幕、现代科普卡片与数据图表主力无衬线字体。",
    author: "Google & Adobe",
    license: "SIL OFL 1.1",
    attribution: "Noto Sans SC — Copyright Google LLC & Adobe (SIL Open Font License 1.1)",
    entry: "NotoSansSC-VF.woff2",
    fontFamily: "Noto Sans SC",
    weightRange: "100 900",
    sizeBytes: 7782212,
    tags: ["font", "sans", "chinese", "subtitle", "science", "ofl", "variable"],
    trustLevel: "data",
    sha256: "9b48ddded962c7e380be9efb188e39d94ed5acb523ead248cfaa477245a38192",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/NotoSansSC-VF.woff2",
    source: "official",
    uri: "asset://official/font-noto-sans-sc",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "font-lxgw-wenkai",
    kind: "font",
    name: "霞鹜文楷 LXGW WenKai",
    version: "1.530",
    description:
      "开源温润楷体（SIL OFL 1.1），Medium 字重屏幕清晰度极佳，适合历史旁白引文、书信批注、文化人文专题字幕。",
    author: "LXGW (落霞孤鹜)",
    license: "SIL OFL 1.1",
    attribution: "LXGW WenKai — Copyright LXGW (SIL Open Font License 1.1)",
    entry: "LXGWWenKai-Medium.woff2",
    fontFamily: "LXGW WenKai",
    weightRange: "400 700",
    sizeBytes: 9147036,
    tags: ["font", "kai", "chinese", "calligraphy", "quote", "history", "ofl"],
    trustLevel: "data",
    sha256: "68eadd532095f7e1dc6065006ddbfab25506374d77d007d9ceacd701666e96a0",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/LXGWWenKai-Medium.woff2",
    source: "official",
    uri: "asset://official/font-lxgw-wenkai",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "font-smiley-sans",
    kind: "font",
    name: "得意黑 Smiley Sans",
    version: "2.0.1",
    description:
      "人文与几何感兼备的窄长斜体美术黑体（SIL OFL 1.1），非常适合视频封面标题、重点标签、动效强调卡片与节奏字幕。",
    author: "Atelier Anchor (ooo.ooo)",
    license: "SIL OFL 1.1",
    attribution: "Smiley Sans — Copyright Atelier Anchor (SIL Open Font License 1.1)",
    entry: "SmileySans-Oblique.woff2",
    fontFamily: "Smiley Sans",
    weightRange: "400 700",
    sizeBytes: 1150924,
    tags: ["font", "display", "chinese", "title", "cover", "motion", "ofl"],
    trustLevel: "data",
    sha256: "731f22973349404b15a88a99ef3b5dd4104c0965c23b7e485c1f11e84fea99e2",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/SmileySans-Oblique.woff2",
    source: "official",
    uri: "asset://official/font-smiley-sans",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "font-inter",
    kind: "font",
    name: "Inter（现代英文与数字可变字体）",
    version: "4.1.0",
    description:
      "极简瑞士风拉丁无衬线可变字体（SIL OFL 1.1），专为屏幕高清晰数字、英文副标题、KPI 计数器和科技信息图表设计。",
    author: "Rasmus Andersson",
    license: "SIL OFL 1.1",
    attribution: "Inter — Copyright The Inter Project Authors (SIL Open Font License 1.1)",
    entry: "InterVariable.woff2",
    fontFamily: "Inter",
    weightRange: "100 900",
    sizeBytes: 352240,
    tags: ["font", "sans", "latin", "numbers", "swiss", "tech", "ofl", "variable"],
    trustLevel: "data",
    sha256: "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/InterVariable.woff2",
    source: "official",
    uri: "asset://official/font-inter",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "font-jetbrains-mono",
    kind: "font",
    name: "JetBrains Mono（代码与数据等宽字体）",
    version: "2.304",
    description:
      "开源等宽可变字体（SIL OFL 1.1），专为代码卡片、技术公式、时间码与高精度数据表格排版优化。",
    author: "JetBrains",
    license: "SIL OFL 1.1",
    attribution: "JetBrains Mono — Copyright JetBrains s.r.o. (SIL Open Font License 1.1)",
    entry: "JetBrainsMono-VF.woff2",
    fontFamily: "JetBrains Mono",
    weightRange: "100 800",
    sizeBytes: 113512,
    tags: ["font", "mono", "code", "formula", "tech", "ofl", "variable"],
    trustLevel: "data",
    sha256: "6a4d7c06d894f6094988b7c6ede8afacaa37d5fbff518d0b7da99b107301e644",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/fonts-ofl-v1.0.0/JetBrainsMono-VF.woff2",
    source: "official",
    uri: "asset://official/font-jetbrains-mono",
    installed: false,
    builtin: false,
  },
  // Documentary & Epic BGM (CC-BY 4.0)
  {
    schemaVersion: 1,
    id: "bgm-km-impact-prelude",
    kind: "media",
    name: "史诗开篇 · Impact Prelude",
    version: "1.0.0",
    description:
      "宏大沉稳的弦乐与铜管开篇铺底（3:23），适合历史纪录片片头、宏观地理总览与时代背景引入。",
    author: "Kevin MacLeod (incompetech.com)",
    license: "CC-BY-4.0",
    attribution:
      '"Impact Prelude" Kevin MacLeod (incompetech.com) — Licensed under Creative Commons: By Attribution 4.0 License (http://creativecommons.org/licenses/by/4.0/)',
    entry: "impact-prelude.mp3",
    durationSec: 203.02,
    sizeBytes: 4060934,
    tags: ["bgm", "audio", "epic", "documentary", "history", "intro", "cc-by"],
    trustLevel: "data",
    sha256: "ec35cb928dd8f6e971a053f099a21c5ffaa196cb7cb9b0608a3bcfb95004fdb4",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/impact-prelude.mp3",
    source: "official",
    uri: "asset://official/bgm-km-impact-prelude",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "bgm-km-impact-andante",
    kind: "media",
    name: "行板叙事 · Impact Andante",
    version: "1.0.0",
    description:
      "克制有节奏感的中速叙事铺底（2:49），不抢人声，非常适合历史推演、战略地图讲解与深度科普。",
    author: "Kevin MacLeod (incompetech.com)",
    license: "CC-BY-4.0",
    attribution:
      '"Impact Andante" Kevin MacLeod (incompetech.com) — Licensed under Creative Commons: By Attribution 4.0 License (http://creativecommons.org/licenses/by/4.0/)',
    entry: "impact-andante.mp3",
    durationSec: 168.89,
    sizeBytes: 3378374,
    tags: ["bgm", "audio", "documentary", "narration", "history", "science", "cc-by"],
    trustLevel: "data",
    sha256: "62cbf65daea15005c1d90db6338769345b020b0571f1a95dab47f6ef2042adf4",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/impact-andante.mp3",
    source: "official",
    uri: "asset://official/bgm-km-impact-andante",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "bgm-km-crossing-the-chasm",
    kind: "media",
    name: "暗流涌动 · Crossing the Chasm",
    version: "1.0.0",
    description:
      "低沉弦乐与悬念脉冲氛围（3:17），适合危机酝酿、重大历史转折前夜、地缘冲突与深度调查。",
    author: "Kevin MacLeod (incompetech.com)",
    license: "CC-BY-4.0",
    attribution:
      '"Crossing the Chasm" Kevin MacLeod (incompetech.com) — Licensed under Creative Commons: By Attribution 4.0 License (http://creativecommons.org/licenses/by/4.0/)',
    entry: "crossing-the-chasm.mp3",
    durationSec: 196.9,
    sizeBytes: 3938538,
    tags: ["bgm", "audio", "tension", "suspense", "turning-point", "history", "cc-by"],
    trustLevel: "data",
    sha256: "a45be47735662e46de3c10d6c5e8a7ad5d5ecd0609fdfed8bf99443679893ce1",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/crossing-the-chasm.mp3",
    source: "official",
    uri: "asset://official/bgm-km-crossing-the-chasm",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "bgm-km-five-armies",
    kind: "media",
    name: "大军推进 · Five Armies",
    version: "1.0.0",
    description:
      "雄壮战鼓与紧张推进弦乐（2:36），适合战役交锋、行军路线动画爆发点与高潮章节。",
    author: "Kevin MacLeod (incompetech.com)",
    license: "CC-BY-4.0",
    attribution:
      '"Five Armies" Kevin MacLeod (incompetech.com) — Licensed under Creative Commons: By Attribution 4.0 License (http://creativecommons.org/licenses/by/4.0/)',
    entry: "five-armies.mp3",
    durationSec: 155.88,
    sizeBytes: 3118211,
    tags: ["bgm", "audio", "battle", "war", "drums", "epic", "history", "cc-by"],
    trustLevel: "data",
    sha256: "aa45e9c312011bc77ef0607c1f33adb7e73ae0a1cc5d866647e5e6eef1e72d25",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/five-armies.mp3",
    source: "official",
    uri: "asset://official/bgm-km-five-armies",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "bgm-km-dark-times",
    kind: "media",
    name: "苍凉回响 · Dark Times",
    version: "1.0.0",
    description:
      "低回悲壮的大提琴与钢琴（3:04），适合战乱哀思、史料宣读、反思章节与人物命运段落。",
    author: "Kevin MacLeod (incompetech.com)",
    license: "CC-BY-4.0",
    attribution:
      '"Dark Times" Kevin MacLeod (incompetech.com) — Licensed under Creative Commons: By Attribution 4.0 License (http://creativecommons.org/licenses/by/4.0/)',
    entry: "dark-times.mp3",
    durationSec: 183.72,
    sizeBytes: 3675010,
    tags: ["bgm", "audio", "somber", "emotional", "history", "documentary", "cc-by"],
    trustLevel: "data",
    sha256: "cd6e0bff706fdc6fa5935c20c4c271b43300ad7335ac19dfac2054f520568617",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/dark-times.mp3",
    source: "official",
    uri: "asset://official/bgm-km-dark-times",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "bgm-km-heroic-age",
    kind: "media",
    name: "时代新章 · Heroic Age",
    version: "1.0.0",
    description:
      "昂扬明朗的凯旋管弦乐（1:37），适合胜利转折、科技突破揭晓与视频片尾升华总结。",
    author: "Kevin MacLeod (incompetech.com)",
    license: "CC-BY-4.0",
    attribution:
      '"Heroic Age" Kevin MacLeod (incompetech.com) — Licensed under Creative Commons: By Attribution 4.0 License (http://creativecommons.org/licenses/by/4.0/)',
    entry: "heroic-age.mp3",
    durationSec: 97.49,
    sizeBytes: 1950370,
    tags: ["bgm", "audio", "heroic", "uplifting", "outro", "science", "history", "cc-by"],
    trustLevel: "data",
    sha256: "149cde92f910f1c9009ccedde33a43d7056423b16b6fbd8589f084fb71241523",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/heroic-age.mp3",
    source: "official",
    uri: "asset://official/bgm-km-heroic-age",
    installed: false,
    builtin: false,
  },
  {
    schemaVersion: 1,
    id: "bgm-km-crusade-heavy-industry",
    kind: "media",
    name: "重工史诗 · Crusade - Heavy Industry",
    version: "1.0.0",
    description:
      "厚重紧凑的工业管弦与推进鼓点（4:00），张力持久且不遮蔽人声，适合历史纪录片主线、战争推演、商业调查与长篇叙事铺底。",
    author: "Kevin MacLeod (incompetech.com)",
    license: "CC-BY-4.0",
    attribution:
      '"Crusade - Heavy Industry" Kevin MacLeod (incompetech.com) — Licensed under Creative Commons: By Attribution 4.0 License (http://creativecommons.org/licenses/by/4.0/)',
    entry: "crusade-heavy-industry.mp3",
    durationSec: 240.02,
    sizeBytes: 4801434,
    tags: ["bgm", "audio", "epic", "documentary", "history", "industrial", "tension", "cc-by"],
    trustLevel: "data",
    sha256: "2bc8c255ac99f33f2a93eb0aa4510fbf1219e7f2a6e431bd51f88e50f79aba3e",
    downloadUrl:
      "https://github.com/dsyze/pie-aicut-assets/releases/download/bgm-cc-by-v1.0.0/crusade-heavy-industry.mp3",
    source: "official",
    uri: "asset://official/bgm-km-crusade-heavy-industry",
    installed: false,
    builtin: false,
  },
  ...lifestyleBgm,
  ...talkingHeadStickers,
];

export const ExprOrNumberSchema = z.union([z.number().finite(), z.string().min(1)]);
export const BoolOrExprSchema = z.union([z.boolean(), z.string().min(1)]);

export type DeclarativeMotionNode =
  | {
      type: "box";
      when?: boolean | string;
      x?: number | string;
      y?: number | string;
      width?: number | string;
      height?: number | string;
      radius?: number | string;
      fill?: string;
      fillOpacity?: number | string;
      stroke?: string;
      strokeWidth?: number | string;
      strokeOpacity?: number | string;
      shadow?: boolean;
      opacity?: number | string;
    }
  | {
      type: "rect";
      when?: boolean | string;
      x?: number | string;
      y?: number | string;
      width: number | string;
      height: number | string;
      radius?: number | string;
      fill?: string;
      fillOpacity?: number | string;
      stroke?: string;
      strokeWidth?: number | string;
      opacity?: number | string;
    }
  | {
      type: "circle";
      when?: boolean | string;
      cx: number | string;
      cy: number | string;
      r: number | string;
      fill?: string;
      fillOpacity?: number | string;
      stroke?: string;
      strokeWidth?: number | string;
      opacity?: number | string;
    }
  | {
      type: "line";
      when?: boolean | string;
      x1: number | string;
      y1: number | string;
      x2: number | string;
      y2: number | string;
      stroke?: string;
      strokeWidth?: number | string;
      lineCap?: "butt" | "round" | "square";
      dash?: number[];
      opacity?: number | string;
    }
  | {
      type: "path";
      when?: boolean | string;
      d: string;
      x?: number | string;
      y?: number | string;
      scale?: number | string;
      fill?: string;
      stroke?: string;
      strokeWidth?: number | string;
      opacity?: number | string;
    }
  | {
      type: "text";
      when?: boolean | string;
      x: number | string;
      y: number | string;
      content: string;
      fontSize?: number | string;
      fontWeight?: number | string;
      fontFamily?: "sans" | "mono" | "serif";
      align?: "left" | "center" | "right";
      baseline?: "top" | "middle" | "bottom" | "alphabetic";
      color?: string;
      fill?: string;
      fillOpacity?: number | string;
      maxWidth?: number | string;
      opacity?: number | string;
    }
  | {
      type: "icon";
      when?: boolean | string;
      icon: string;
      x: number | string;
      y: number | string;
      size?: number | string;
      color?: string;
      strokeWidth?: number | string;
      drawProgress?: number | string;
      opacity?: number | string;
    }
  | {
      type: "group";
      when?: boolean | string;
      x?: number | string;
      y?: number | string;
      scale?: number | string;
      opacity?: number | string;
      children: DeclarativeMotionNode[];
    }
  | {
      type: "repeat";
      when?: boolean | string;
      opacity?: number | string;
      from?: string;
      as?: string;
      indexAs?: string;
      startX?: number | string;
      startY?: number | string;
      stepX?: number | string;
      stepY?: number | string;
      children: DeclarativeMotionNode[];
    };

export const DeclarativeMotionNodeSchema: z.ZodType<DeclarativeMotionNode> = z.lazy(() =>
  z.discriminatedUnion("type", [
    z
      .object({
        type: z.literal("box"),
        when: BoolOrExprSchema.optional(),
        x: ExprOrNumberSchema.optional(),
        y: ExprOrNumberSchema.optional(),
        width: ExprOrNumberSchema.optional(),
        height: ExprOrNumberSchema.optional(),
        radius: ExprOrNumberSchema.optional(),
        fill: z.string().optional(),
        fillOpacity: ExprOrNumberSchema.optional(),
        stroke: z.string().optional(),
        strokeWidth: ExprOrNumberSchema.optional(),
        strokeOpacity: ExprOrNumberSchema.optional(),
        shadow: z.boolean().optional(),
        opacity: ExprOrNumberSchema.optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("rect"),
        when: BoolOrExprSchema.optional(),
        x: ExprOrNumberSchema.optional(),
        y: ExprOrNumberSchema.optional(),
        width: ExprOrNumberSchema,
        height: ExprOrNumberSchema,
        radius: ExprOrNumberSchema.optional(),
        fill: z.string().optional(),
        fillOpacity: ExprOrNumberSchema.optional(),
        stroke: z.string().optional(),
        strokeWidth: ExprOrNumberSchema.optional(),
        opacity: ExprOrNumberSchema.optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("circle"),
        when: BoolOrExprSchema.optional(),
        cx: ExprOrNumberSchema,
        cy: ExprOrNumberSchema,
        r: ExprOrNumberSchema,
        fill: z.string().optional(),
        fillOpacity: ExprOrNumberSchema.optional(),
        stroke: z.string().optional(),
        strokeWidth: ExprOrNumberSchema.optional(),
        opacity: ExprOrNumberSchema.optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("line"),
        when: BoolOrExprSchema.optional(),
        x1: ExprOrNumberSchema,
        y1: ExprOrNumberSchema,
        x2: ExprOrNumberSchema,
        y2: ExprOrNumberSchema,
        stroke: z.string().optional(),
        strokeWidth: ExprOrNumberSchema.optional(),
        lineCap: z.enum(["butt", "round", "square"]).optional(),
        dash: z.array(z.number().nonnegative()).max(8).optional(),
        opacity: ExprOrNumberSchema.optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("path"),
        when: BoolOrExprSchema.optional(),
        d: z.string().min(1),
        x: ExprOrNumberSchema.optional(),
        y: ExprOrNumberSchema.optional(),
        scale: ExprOrNumberSchema.optional(),
        fill: z.string().optional(),
        stroke: z.string().optional(),
        strokeWidth: ExprOrNumberSchema.optional(),
        opacity: ExprOrNumberSchema.optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("text"),
        when: BoolOrExprSchema.optional(),
        x: ExprOrNumberSchema,
        y: ExprOrNumberSchema,
        content: z.string(),
        fontSize: ExprOrNumberSchema.optional(),
        fontWeight: ExprOrNumberSchema.optional(),
        fontFamily: z.enum(["sans", "mono", "serif"]).optional(),
        align: z.enum(["left", "center", "right"]).optional(),
        baseline: z.enum(["top", "middle", "bottom", "alphabetic"]).optional(),
        color: z.string().optional(),
        fill: z.string().optional(),
        fillOpacity: ExprOrNumberSchema.optional(),
        maxWidth: ExprOrNumberSchema.optional(),
        opacity: ExprOrNumberSchema.optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("icon"),
        when: BoolOrExprSchema.optional(),
        icon: z.string().min(1),
        x: ExprOrNumberSchema,
        y: ExprOrNumberSchema,
        size: ExprOrNumberSchema.optional(),
        color: z.string().optional(),
        strokeWidth: ExprOrNumberSchema.optional(),
        drawProgress: ExprOrNumberSchema.optional(),
        opacity: ExprOrNumberSchema.optional(),
      })
      .strict(),
    z
      .object({
        type: z.literal("group"),
        when: BoolOrExprSchema.optional(),
        x: ExprOrNumberSchema.optional(),
        y: ExprOrNumberSchema.optional(),
        scale: ExprOrNumberSchema.optional(),
        opacity: ExprOrNumberSchema.optional(),
        children: z.array(DeclarativeMotionNodeSchema).max(200),
      })
      .strict(),
    z
      .object({
        type: z.literal("repeat"),
        when: BoolOrExprSchema.optional(),
        opacity: ExprOrNumberSchema.optional(),
        from: z.string().optional(),
        as: z.string().optional(),
        indexAs: z.string().optional(),
        startX: ExprOrNumberSchema.optional(),
        startY: ExprOrNumberSchema.optional(),
        stepX: ExprOrNumberSchema.optional(),
        stepY: ExprOrNumberSchema.optional(),
        children: z.array(DeclarativeMotionNodeSchema).max(200),
      })
      .strict(),
  ]),
);

export const DeclarativeMotionSpecSchema = z
  .object({
    schemaVersion: z.literal(1).default(1),
    kind: z.literal("declarative-motion").default("declarative-motion"),
    width: ExprOrNumberSchema.default(680),
    height: ExprOrNumberSchema.default(340),
    padding: z.number().min(0).max(160).default(24),
    clip: z.boolean().default(false),
    background: z.enum(["card", "none", "glass"]).default("card"),
    stroke: z.string().optional(),
    nodes: z.array(DeclarativeMotionNodeSchema).max(200),
  })
  .strict();
export type DeclarativeMotionSpec = z.infer<typeof DeclarativeMotionSpecSchema>;

export const DECLARATIVE_NODE_ALLOWED_KEYS: Record<DeclarativeMotionNode["type"] | "$root", readonly string[]> = {
  $root: ["schemaVersion", "kind", "width", "height", "padding", "clip", "background", "stroke", "nodes"],
  box: [
    "type",
    "when",
    "x",
    "y",
    "width",
    "height",
    "radius",
    "fill",
    "fillOpacity",
    "stroke",
    "strokeWidth",
    "strokeOpacity",
    "shadow",
    "opacity",
  ],
  rect: [
    "type",
    "when",
    "x",
    "y",
    "width",
    "height",
    "radius",
    "fill",
    "fillOpacity",
    "stroke",
    "strokeWidth",
    "opacity",
  ],
  circle: ["type", "when", "cx", "cy", "r", "fill", "fillOpacity", "stroke", "strokeWidth", "opacity"],
  line: ["type", "when", "x1", "y1", "x2", "y2", "stroke", "strokeWidth", "lineCap", "dash", "opacity"],
  path: ["type", "when", "d", "x", "y", "scale", "fill", "stroke", "strokeWidth", "opacity"],
  text: [
    "type",
    "when",
    "x",
    "y",
    "content",
    "fontSize",
    "fontWeight",
    "fontFamily",
    "align",
    "baseline",
    "color",
    "fill",
    "fillOpacity",
    "maxWidth",
    "opacity",
  ],
  icon: ["type", "when", "icon", "x", "y", "size", "color", "strokeWidth", "drawProgress", "opacity"],
  group: ["type", "when", "x", "y", "scale", "opacity", "children"],
  repeat: ["type", "when", "opacity", "from", "as", "indexAs", "startX", "startY", "stepX", "stepY", "children"],
};

const DECLARATIVE_KEY_SUGGESTIONS: Record<string, Record<string, string>> = {
  $root: {
    w: "width",
    h: "height",
    elements: "nodes",
    children: "nodes",
  },
  box: {
    r: "radius",
    w: "width",
    h: "height",
    lineWidth: "strokeWidth",
  },
  rect: {
    r: "radius",
    w: "width",
    h: "height",
    lineWidth: "strokeWidth",
  },
  circle: {
    x: "cx",
    y: "cy",
    radius: "r",
    lineWidth: "strokeWidth",
  },
  line: {
    color: "stroke",
    width: "strokeWidth",
    lineWidth: "strokeWidth",
  },
  path: {
    path: "d",
    lineWidth: "strokeWidth",
  },
  text: {
    size: "fontSize",
    text: "content",
    value: "content",
    weight: "fontWeight",
    family: "fontFamily",
    font: "fontFamily",
    textAlign: "align",
    textBaseline: "baseline",
  },
  icon: {
    name: "icon",
    id: "icon",
    fill: "color",
  },
  repeat: {
    items: "from",
    each: "from",
    source: "from",
    data: "from",
    list: "from",
    nodes: "children",
    template: "children",
    body: "children",
    x: "startX",
    y: "startY",
    dx: "stepX",
    gapX: "stepX",
    dy: "stepY",
    gapY: "stepY",
    itemAs: "as",
  },
};

function readAtPath(root: unknown, path: readonly (string | number)[]): unknown {
  let cur: unknown = root;
  for (const seg of path) {
    if (cur === null || cur === undefined) return undefined;
    if (typeof seg === "number" && Array.isArray(cur)) {
      cur = cur[seg];
    } else if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[String(seg)];
    } else {
      return undefined;
    }
  }
  return cur;
}

function formatIssuePath(path: readonly (string | number)[]): string {
  if (path.length === 0) return "<root>";
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else {
      out += out ? `.${seg}` : seg;
    }
  }
  return out;
}

/** Formats declarative-motion Zod validation issues into actionable field/suggestion messages. */
export function formatDeclarativeMotionZodError(err: z.ZodError, rawData?: unknown): string {
  const parts: string[] = [];
  for (const issue of err.issues.slice(0, 8)) {
    const pathStr = formatIssuePath(issue.path);
    const targetVal = rawData !== undefined ? readAtPath(rawData, issue.path) : undefined;
    const nodeType =
      issue.path.length === 0
        ? "$root"
        : targetVal && typeof targetVal === "object" && typeof (targetVal as Record<string, unknown>).type === "string"
          ? String((targetVal as Record<string, unknown>).type)
          : undefined;
    const typeTag = nodeType && nodeType !== "$root" ? ` (type="${nodeType}")` : "";

    if (issue.code === "unrecognized_keys") {
      const suggestions = nodeType ? DECLARATIVE_KEY_SUGGESTIONS[nodeType] : undefined;
      const keyHints = issue.keys.map((k) => {
        const sug = suggestions?.[k];
        return sug ? `"${k}" (请改为 "${sug}")` : `"${k}"`;
      });
      const allowed =
        nodeType && nodeType in DECLARATIVE_NODE_ALLOWED_KEYS
          ? DECLARATIVE_NODE_ALLOWED_KEYS[nodeType as keyof typeof DECLARATIVE_NODE_ALLOWED_KEYS]
          : undefined;
      parts.push(
        `${pathStr}${typeTag} 存在未识别字段: ${keyHints.join(", ")}${
          allowed ? `；允许字段: [${allowed.join(", ")}]` : ""
        }`,
      );
    } else {
      parts.push(`${pathStr}${typeTag}: ${issue.message}`);
    }
  }
  if (err.issues.length > 8) {
    parts.push(`…另有 ${err.issues.length - 8} 处校验错误`);
  }
  return parts.join(" | ");
}

/** Strictly parses and validates a declarative `motion-spec.json` spec, throwing actionable diagnostics on unknown keys or invalid fields. */
export function parseDeclarativeMotionSpecStrict(raw: unknown): DeclarativeMotionSpec {
  let data: unknown;
  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw) as unknown;
    } catch (err) {
      throw new Error(
        `声明式动效 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    data = raw;
  }

  const parsed = DeclarativeMotionSpecSchema.safeParse(data);
  if (!parsed.success) {
    throw new Error(formatDeclarativeMotionZodError(parsed.error, data));
  }
  return parsed.data;
}
